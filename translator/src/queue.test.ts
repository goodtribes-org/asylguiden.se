import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Pool } from 'pg';
import { backoffMinutes, BATCH_CLAIM_PREFIX, createQueue, shortReason } from './queue';

/**
 * The SQL against a real Postgres. Runs only when TEST_DATABASE_URL is set
 * (e.g. a throwaway `postgres:16-alpine`); the table mirrors
 * backend/database/migrations/2026.12.08T00.00.00.content-jobs.js.
 */
const url = process.env.TEST_DATABASE_URL;

test('backoff doubles and is capped; reasons are short and plain', () => {
  assert.deepEqual([1, 2, 3, 4].map(backoffMinutes), [15, 30, 60, 120]);
  assert.equal(backoffMinutes(20), 720);
  assert.equal(shortReason('x'.repeat(500)).length, 300);
  assert.equal(shortReason('en:refusal:bio\n"quoted"'), 'en:refusal:bio??quoted?');
});

if (url) {
  const pool = new Pool({ connectionString: url });
  const queue = createQueue(pool);

  before(async () => {
    await pool.query(`DROP TABLE IF EXISTS content_jobs`);
    await pool.query(`CREATE TABLE content_jobs (
      id serial PRIMARY KEY, document_id varchar(255) NOT NULL, locale varchar(32) NOT NULL DEFAULT '',
      job_type varchar(32) NOT NULL, content_type varchar(255) NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0, last_error text,
      requested_at timestamptz NOT NULL, run_after timestamptz, claimed_at timestamptz, claimed_by varchar(255),
      completed_at timestamptz, source_hash varchar(64), created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      UNIQUE (document_id, locale, job_type))`);
  });
  after(async () => {
    await pool.query(`DROP TABLE IF EXISTS content_jobs`);
    await pool.end();
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE content_jobs`);
  });

  async function insert(documentId: string, extra: Record<string, unknown> = {}) {
    const row = { document_id: documentId, locale: 'sv', job_type: 'translate', content_type: 'api::guide.guide', ...extra };
    const cols = Object.keys(row);
    await pool.query(
      `INSERT INTO content_jobs (${cols.join(',')}, requested_at, created_at, updated_at)
       VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}, '2026-12-01T10:00:00.123Z', now(), now())`,
      Object.values(row),
    );
  }
  const rows = async () => (await pool.query(`SELECT * FROM content_jobs ORDER BY id`)).rows;

  test('claims only due translate jobs, atomically, and counts the attempt', async () => {
    await insert('a');
    await insert('b', { run_after: new Date(Date.now() + 3600_000) });
    await insert('c', { job_type: 'index' });
    await insert('d', { status: 'done' });
    const [one, two] = await Promise.all([queue.claim(10, 'r1', 30, 26), queue.claim(10, 'r2', 30, 26)]);
    const claimed = [...one, ...two];
    assert.deepEqual(claimed.map((j) => j.documentId), ['a']);
    assert.equal(claimed[0].attempts, 1);
    assert.equal(claimed[0].requestedAt.toISOString(), '2026-12-01T10:00:00.123Z');
  });

  test('stale claims are taken again; a batch claim only after the batch lease', async () => {
    await insert('run', { status: 'running', claimed_by: 'translator:old', claimed_at: new Date(Date.now() - 3600_000) });
    await insert('batchFresh', { status: 'running', claimed_by: `${BATCH_CLAIM_PREFIX}b1`, claimed_at: new Date(Date.now() - 3600_000) });
    await insert('batchOld', { status: 'running', claimed_by: `${BATCH_CLAIM_PREFIX}b2`, claimed_at: new Date(Date.now() - 27 * 3600_000) });
    const peeked = await queue.peek(10, 30, 26);
    assert.deepEqual(peeked.map((j) => j.documentId).sort(), ['batchOld', 'run']);
    assert.equal((await rows()).every((r) => r.claimed_by !== null), true, 'peek must not write');
  });

  test('attach → done is conditional on the claim and on requested_at', async () => {
    await insert('a');
    await insert('b');
    const jobs = await queue.claim(10, 'r1', 30, 26);
    assert.deepEqual((await queue.attachBatch(jobs, 'msgbatch_1')).sort(), jobs.map((j) => j.id).sort());
    const claims = await queue.batchClaims();
    assert.equal(claims.length, 2);

    // b is republished mid-batch (what backend requestJobs does).
    await pool.query(`UPDATE content_jobs SET status = 'pending', requested_at = now(), attempts = 0 WHERE document_id = 'b'`);
    const [a, b] = await queue.batchClaims(); // ORDER BY id
    assert.equal(await queue.done(a, 'h'.repeat(64)), true);
    assert.equal(await queue.done(b, 'h'.repeat(64)), false);
    const [ra, rb] = await rows();
    assert.deepEqual([ra.status, ra.claimed_by, ra.source_hash?.length], ['done', null, 64]);
    assert.deepEqual([rb.status, rb.claimed_by, rb.source_hash], ['pending', null, null]);
  });

  test('retry sets backoff, fail and cancel keep a short reason, all clear the claim', async () => {
    await insert('a');
    await insert('b');
    await insert('c');
    const [a, b, c] = (await queue.claim(10, 'r1', 30, 26)).sort((x, y) => x.id - y.id);
    await queue.retry(a, 'en:expired', 5);
    await queue.fail(b, 'en:refusal:bio');
    await queue.cancel(c, 'source_unpublished');
    const [ra, rb, rc] = await rows();
    assert.equal(ra.status, 'pending');
    assert.ok(new Date(ra.run_after).getTime() > Date.now() + 14 * 60_000);
    assert.deepEqual([rb.status, rb.last_error], ['failed', 'en:refusal:bio']);
    assert.equal(rc.status, 'cancelled');
    assert.ok([ra, rb, rc].every((r) => r.claimed_by === null && r.claimed_at === null));
    // A job at max attempts fails instead of retrying.
    await pool.query(`UPDATE content_jobs SET status = 'pending', run_after = NULL, attempts = 4 WHERE id = $1`, [ra.id]);
    const [again] = await queue.claim(1, 'r2', 30, 26);
    await queue.retry(again, 'en:expired', 5);
    assert.match((await rows())[0].last_error, /after 5 attempts/);
  });
}
