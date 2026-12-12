import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCustomId } from './batch';
import { extractUnits, sourceHash, TYPE_SPECS } from './content';
import { BATCH_CLAIM_PREFIX, type Job, type Queue } from './queue';
import type { Doc, StrapiApi } from './strapi';
import { ARTICLE, captureLogger, fakeTranslate, testConfig } from './test-helpers';
import { runOnce, type BatchApi } from './worker';

/**
 * The whole run against fakes: an in-memory content_jobs, an in-memory
 * Strapi and a mocked Anthropic SDK. No network, no real API.
 */

const ARTICLE_TYPE = 'api::article.article';

type Row = Job & { lastError?: string | null; runAfter?: boolean };

class MemoryQueue implements Queue {
  rows: Row[] = [];
  add(documentId: string, extra: Partial<Row> = {}): Row {
    const row: Row = {
      id: this.rows.length + 1,
      documentId,
      contentType: ARTICLE_TYPE,
      attempts: 0,
      requestedAt: new Date('2026-12-01T00:00:00Z'),
      sourceHash: null,
      claimedBy: null,
      status: 'pending',
      ...extra,
    };
    this.rows.push(row);
    return row;
  }
  private due = (r: Row) => r.status === 'pending' && !r.runAfter;
  private ours = (job: Job) => this.rows.find((r) => r.id === job.id && r.claimedBy === job.claimedBy && r.status === 'running');
  private clear(job: Job) {
    const r = this.rows.find((x) => x.id === job.id && x.claimedBy === job.claimedBy);
    if (r) r.claimedBy = null;
  }
  async claim(limit: number, runId: string) {
    const picked = this.rows.filter(this.due).slice(0, limit);
    for (const r of picked) Object.assign(r, { status: 'running', claimedBy: runId, attempts: r.attempts + 1 });
    return picked.map((r) => ({ ...r }));
  }
  async peek(limit: number) {
    return this.rows.filter(this.due).slice(0, limit).map((r) => ({ ...r }));
  }
  async batchClaims() {
    return this.rows.filter((r) => r.claimedBy?.startsWith(BATCH_CLAIM_PREFIX)).map((r) => ({ ...r }));
  }
  async attachBatch(jobs: Job[], batchId: string) {
    const ids: number[] = [];
    for (const job of jobs) {
      const r = this.ours(job);
      if (r) {
        r.claimedBy = `${BATCH_CLAIM_PREFIX}${batchId}`;
        ids.push(r.id);
      }
    }
    return ids;
  }
  async done(job: Job, hash: string) {
    const r = this.ours(job);
    if (!r) {
      this.clear(job);
      return false;
    }
    Object.assign(r, { status: 'done', sourceHash: hash, claimedBy: null, lastError: null });
    return true;
  }
  async retry(job: Job, reason: string, max: number) {
    if (job.attempts >= max) return this.fail(job, reason);
    const r = this.ours(job);
    if (r) Object.assign(r, { status: 'pending', lastError: reason, claimedBy: null, runAfter: true });
    else this.clear(job);
  }
  async fail(job: Job, reason: string) {
    const r = this.ours(job);
    if (r) Object.assign(r, { status: 'failed', lastError: reason, claimedBy: null });
    else this.clear(job);
  }
  async cancel(job: Job, reason: string) {
    const r = this.ours(job);
    if (r) Object.assign(r, { status: 'cancelled', lastError: reason, claimedBy: null });
    else this.clear(job);
  }
  async release(job: Job) {
    this.clear(job);
  }
}

class MemoryStrapi implements StrapiApi {
  docs = new Map<string, { published?: Doc; draft?: Doc }>();
  writes: Array<{ documentId: string; locale: string; data: Record<string, any> }> = [];
  set(documentId: string, locale: string, version: 'published' | 'draft', doc: Doc) {
    const key = `${documentId}:${locale}`;
    this.docs.set(key, { ...this.docs.get(key), [version]: doc });
  }
  async getPublished(_path: string, documentId: string, locale: string) {
    return this.docs.get(`${documentId}:${locale}`)?.published ?? null;
  }
  async getVersions(_path: string, documentId: string, locale: string) {
    const d = this.docs.get(`${documentId}:${locale}`);
    return { draft: d?.draft ?? null, published: d?.published ?? null };
  }
  async writeDraft(_path: string, documentId: string, locale: string, data: Record<string, unknown>) {
    this.writes.push({ documentId, locale, data: data as Record<string, any> });
    this.set(documentId, locale, 'draft', data);
  }
  async listTerms() {
    return ['Skatteverket', 'Migrationsverket'];
  }
}

/** Mocked SDK: records batches; results are scripted per custom_id. */
class MockAnthropic implements BatchApi {
  created: any[] = [];
  status: 'in_progress' | 'ended' = 'in_progress';
  failCreate = false;
  answer: (customId: string, request: any) => any = (id, req) => okResult(id, req);
  messages = {
    batches: {
      create: async (params: any) => {
        if (this.failCreate) throw Object.assign(new Error('overloaded'), { status: 529 });
        this.created.push(params);
        return { id: `msgbatch_${this.created.length}`, processing_status: 'in_progress' } as any;
      },
      retrieve: async (id: string) => {
        if (!this.created[Number(id.split('_')[1]) - 1]) throw Object.assign(new Error('nf'), { status: 404 });
        return { id, processing_status: this.status, request_counts: {} } as any;
      },
      results: async (id: string) => {
        const params = this.created[Number(id.split('_')[1]) - 1];
        // Deliberately reversed: results come back in any order.
        const responses = [...params.requests].reverse().map((r: any) => this.answer(r.custom_id, r));
        return (async function* () {
          yield* responses;
        })();
      },
    },
  };
}

function okResult(customId: string, request: any): any {
  const { documentId, locale } = parseCustomId(customId)!;
  const units = JSON.parse(request.params.messages[0].content.split('\n').at(-1)).units;
  const tag = `${locale.toUpperCase()}-${documentId}`;
  return {
    custom_id: customId,
    result: {
      type: 'succeeded',
      message: {
        stop_reason: 'end_turn',
        stop_details: null,
        content: [{ type: 'text', text: JSON.stringify({ units: [...fakeTranslate(units, tag)].map(([id, parts]) => ({ id, parts })) }) }],
        usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 800, cache_creation_input_tokens: 0, output_tokens_details: { thinking_tokens: 10 } },
      },
    },
  };
}

function setup(configOverrides = {}) {
  const queue = new MemoryQueue();
  const strapi = new MemoryStrapi();
  const anthropic = new MockAnthropic();
  const { logger, lines } = captureLogger();
  const config = testConfig(configOverrides);
  const run = (extra: Partial<Parameters<typeof runOnce>[0]> = {}) =>
    runOnce({ config, queue, strapi, anthropic, logger, runId: 'translator:test', ...extra });
  return { queue, strapi, anthropic, lines, run, config };
}

function article(documentId: string, title: string): Doc {
  return { ...ARTICLE, documentId, title };
}

test('submit → poll → write back: drafts land on the right document despite reversed results', async () => {
  const { queue, strapi, anthropic, run, lines } = setup();
  queue.add('docA');
  queue.add('docB');
  strapi.set('docA', 'sv', 'published', article('docA', 'Titel A'));
  strapi.set('docB', 'sv', 'published', article('docB', 'Titel B'));

  const first = await run();
  assert.equal(first.submitted.requests, 2);
  assert.deepEqual(anthropic.created[0].requests.map((r: any) => r.custom_id), ['docA_en', 'docB_en']);
  assert.ok(queue.rows.every((r) => r.status === 'running' && r.claimedBy === `${BATCH_CLAIM_PREFIX}msgbatch_1`));
  assert.equal(strapi.writes.length, 0);

  // Still processing: nothing happens.
  await run();
  assert.equal(strapi.writes.length, 0);
  assert.equal(anthropic.created.length, 1);

  anthropic.status = 'ended';
  const third = await run();
  assert.equal(third.collected.written, 2);
  for (const id of ['docA', 'docB']) {
    const write = strapi.writes.find((w) => w.documentId === id)!;
    assert.equal(write.locale, 'en');
    assert.equal(write.data.title, `EN-${id}[Titel ${id.slice(-1)}]`);
    assert.equal(write.data.machineTranslated, true);
    assert.equal(write.data.humanReviewed, false);
    assert.equal(write.data.sourceUrl, ARTICLE.sourceUrl);
  }
  const hashA = sourceHash(article('docA', 'Titel A'), TYPE_SPECS[ARTICLE_TYPE], ['en']);
  assert.deepEqual(queue.rows.map((r) => [r.status, r.claimedBy]), [['done', null], ['done', null]]);
  assert.equal(queue.rows[0].sourceHash, hashA);
  assert.equal(third.usage.cacheReadTokens, 1600);

  // No content text in any log line.
  const log = lines().join('\n');
  for (const text of ['Kontakta', 'Titel A', 'Migrationsverkets webbplats', 'sk-test', 'strapi-token']) {
    assert.ok(!log.includes(text), `log contains ${text}`);
  }
});

test('one refused document does not fail the batch (#15 criterion 5)', async () => {
  const { queue, strapi, anthropic, run } = setup();
  queue.add('docA');
  queue.add('docB');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  strapi.set('docB', 'sv', 'published', article('docB', 'B'));
  anthropic.answer = (id, req) =>
    id.startsWith('docA')
      ? { custom_id: id, result: { type: 'succeeded', message: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'bio' }, content: [], usage: { input_tokens: 1, output_tokens: 0 } } } }
      : okResult(id, req);
  await run();
  anthropic.status = 'ended';
  await run();
  assert.equal(queue.rows[0].status, 'failed');
  assert.equal(queue.rows[0].lastError, 'en:refusal:bio');
  assert.equal(queue.rows[1].status, 'done');
  assert.deepEqual(strapi.writes.map((w) => w.documentId), ['docB']);
});

test('a retryable error goes back to pending with backoff, then fails after max attempts', async () => {
  const { queue, strapi, anthropic, run } = setup();
  queue.add('docA', { attempts: 2 });
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  anthropic.answer = (id) => ({ custom_id: id, result: { type: 'expired' } });
  await run();
  anthropic.status = 'ended';
  await run();
  // attempts is 3 = TRANSLATOR_MAX_ATTEMPTS in testConfig → failed.
  assert.equal(queue.rows[0].status, 'failed');
  assert.match(queue.rows[0].lastError!, /en:expired/);
});

test('human-reviewed or hand-written locales are never written', async () => {
  const { queue, strapi, anthropic, run } = setup({ TRANSLATOR_TARGET_LOCALES: ['en', 'ar', 'uk'] });
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  strapi.set('docA', 'ar', 'draft', { machineTranslated: true, humanReviewed: true });
  strapi.set('docA', 'uk', 'published', { machineTranslated: false, humanReviewed: false });
  await run();
  // Fan-out: only en is requested.
  assert.deepEqual(anthropic.created[0].requests.map((r: any) => r.custom_id), ['docA_en']);

  // Someone reviews the English while the batch runs.
  strapi.set('docA', 'en', 'draft', { machineTranslated: true, humanReviewed: true });
  anthropic.status = 'ended';
  const summary = await run();
  assert.equal(strapi.writes.length, 0);
  assert.equal(summary.collected.skipped, 3);
  assert.equal(queue.rows[0].status, 'done');
});

test('fan-out to several locales is one request per locale, behind config', async () => {
  const { queue, strapi, anthropic, run } = setup({ TRANSLATOR_TARGET_LOCALES: ['en', 'fa'] });
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  await run();
  assert.deepEqual(anthropic.created[0].requests.map((r: any) => r.custom_id).sort(), ['docA_en', 'docA_fa']);
  const system = anthropic.created[0].requests.map((r: any) => JSON.stringify(r.params.system));
  assert.equal(system[0], system[1]);
  anthropic.status = 'ended';
  await run();
  assert.deepEqual(strapi.writes.map((w) => w.locale).sort(), ['en', 'fa']);
  assert.equal(strapi.writes.find((w) => w.locale === 'fa')!.data.title, 'FA-docA[A]');
});

test('an unchanged republish is skipped without a request', async () => {
  const { queue, strapi, anthropic, run } = setup();
  const doc = article('docA', 'A');
  queue.add('docA', { sourceHash: sourceHash(doc, TYPE_SPECS[ARTICLE_TYPE], ['en']) });
  strapi.set('docA', 'sv', 'published', doc);
  await run();
  assert.equal(anthropic.created.length, 0);
  assert.equal(queue.rows[0].status, 'done');
});

test('unpublished source: cancelled at submit, and not written at collect', async () => {
  const { queue, strapi, anthropic, run } = setup();
  queue.add('gone');
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  await run();
  assert.equal(queue.rows[0].status, 'cancelled');
  strapi.docs.delete('docA:sv');
  anthropic.status = 'ended';
  await run();
  assert.equal(queue.rows[1].status, 'cancelled');
  assert.equal(strapi.writes.length, 0);
});

test('republished mid-batch: the old answer is discarded and the new request runs', async () => {
  const { queue, strapi, anthropic, run } = setup();
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  await run();
  // backend/src/jobs/queue.ts requestJobs: back to pending, claim left in place.
  Object.assign(queue.rows[0], { status: 'pending', attempts: 0 });
  strapi.set('docA', 'sv', 'published', article('docA', 'A2'));
  anthropic.status = 'ended';
  await run();
  // The first batch's answer was not written; the job went into a second batch.
  assert.equal(strapi.writes.length, 0);
  assert.equal(anthropic.created.length, 2);
  assert.equal(queue.rows[0].claimedBy, `${BATCH_CLAIM_PREFIX}msgbatch_2`);
  await run();
  assert.equal(strapi.writes[0].data.title, 'EN-docA[A2]');
});

test('a failed batch create puts the jobs back with backoff', async () => {
  const { queue, strapi, anthropic, run } = setup();
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  anthropic.failCreate = true;
  await run();
  assert.equal(queue.rows[0].status, 'pending');
  assert.equal(queue.rows[0].lastError, 'batch_create:api:529');
});

test('dry run: no API client, no queue change, no write, no content in the log', async () => {
  const { queue, strapi, run, lines, config } = setup({ TRANSLATOR_DRY_RUN: true });
  queue.add('docA');
  strapi.set('docA', 'sv', 'published', article('docA', 'A'));
  const before = JSON.stringify(queue.rows);
  await run({ anthropic: undefined, config: { ...config, TRANSLATOR_DRY_RUN: true, ANTHROPIC_API_KEY: undefined } });
  assert.equal(JSON.stringify(queue.rows), before);
  assert.equal(strapi.writes.length, 0);
  const done = lines().map((l) => JSON.parse(l)).find((l) => l.event === 'dry_run_done');
  assert.equal(done.requests, 1);
  assert.ok(!lines().join('\n').includes('Kontakta'));
  // Sanity: the units a request would carry are the article's.
  assert.equal(extractUnits(ARTICLE, TYPE_SPECS[ARTICLE_TYPE]).length > 3, true);
});
