import type { Pool } from 'pg';

/**
 * The `content_jobs` consumer side (#12, docs/ops/innehallsjobb.md "Kontrakt
 * för den som bygger konsumenten"). Only `translate` jobs; `index`/`deindex`
 * belong to #19.
 *
 * A job goes through two claims. First `claimed_by = translator:<runId>` while
 * one run reads the content and builds the batch; then, once the batch exists,
 * `claimed_by = translator:batch:<batchId>`. That second form is the only state
 * the worker keeps: a later run finds in-flight batches by it, so the worker
 * can be a CronJob with nothing on disk.
 *
 * Every finishing write is conditional on `claimed_by` still being ours and
 * `status` still `running`. A republish mid-run sets the row back to `pending`
 * (backend/src/jobs/queue.ts), so the condition fails, the claim is just
 * cleared, and the fresh request is picked up on a later run. Nothing here
 * ever writes content text: `last_error` is a short code.
 */

export const BATCH_CLAIM_PREFIX = 'translator:batch:';

export interface Job {
  id: number;
  documentId: string;
  contentType: string;
  attempts: number;
  requestedAt: Date;
  sourceHash: string | null;
  claimedBy: string | null;
  status: string;
}

export interface Queue {
  /** Take up to `limit` translate jobs: pending and due, or stale claims. */
  claim(limit: number, runId: string, claimLeaseMinutes: number, batchLeaseHours: number): Promise<Job[]>;
  /** The same selection, read-only (dry run). */
  peek(limit: number, claimLeaseMinutes: number, batchLeaseHours: number): Promise<Job[]>;
  /** Jobs whose claim names a batch, whatever their status. */
  batchClaims(): Promise<Job[]>;
  /** Hand the run's claim over to the batch. Returns the ids still ours. */
  attachBatch(jobs: Job[], batchId: string): Promise<number[]>;
  done(job: Job, sourceHash: string): Promise<boolean>;
  retry(job: Job, reason: string, maxAttempts: number): Promise<void>;
  fail(job: Job, reason: string): Promise<void>;
  cancel(job: Job, reason: string): Promise<void>;
  release(job: Job): Promise<void>;
}

const COLUMNS = `id, document_id, content_type, attempts, requested_at, source_hash, claimed_by, status`;

function toJob(row: any): Job {
  return {
    id: Number(row.id),
    documentId: row.document_id,
    contentType: row.content_type,
    attempts: Number(row.attempts),
    requestedAt: row.requested_at instanceof Date ? row.requested_at : new Date(row.requested_at),
    sourceHash: row.source_hash ?? null,
    claimedBy: row.claimed_by ?? null,
    status: row.status,
  };
}

/** Pending and due, or `running` with a claim older than its lease (contract rule 5). */
const CANDIDATES = `
  SELECT id FROM content_jobs
  WHERE job_type = 'translate'
    AND (
      (status = 'pending' AND (run_after IS NULL OR run_after <= now()))
      OR (status = 'running' AND claimed_by LIKE '${BATCH_CLAIM_PREFIX}%'
          AND claimed_at < now() - make_interval(hours => $3::int))
      OR (status = 'running' AND (claimed_by IS NULL OR claimed_by NOT LIKE '${BATCH_CLAIM_PREFIX}%')
          AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => $2::int)))
    )
  ORDER BY requested_at
  LIMIT $1`;

/** Backoff before attempt n+1: 15 min, 30, 60, … capped at 12 h. */
export function backoffMinutes(attempts: number): number {
  return Math.min(15 * 2 ** Math.max(0, attempts - 1), 12 * 60);
}

/** last_error is short and code-like; never free text from an API answer. */
export function shortReason(reason: string): string {
  return reason.replace(/[^\w:;,.=/ -]/g, '?').slice(0, 300);
}

export function createQueue(pool: Pool): Queue {
  // The row must still be ours and still running for a finishing write.
  const OURS = `id = $1 AND claimed_by = $2 AND status = 'running'`;

  async function clearClaim(job: Job): Promise<void> {
    await pool.query(
      `UPDATE content_jobs SET claimed_at = NULL, claimed_by = NULL, updated_at = now()
       WHERE id = $1 AND claimed_by = $2`,
      [job.id, job.claimedBy],
    );
  }

  return {
    async claim(limit, runId, claimLeaseMinutes, batchLeaseHours) {
      const { rows } = await pool.query(
        `UPDATE content_jobs
         SET status = 'running', claimed_at = now(), claimed_by = $4,
             attempts = attempts + 1, updated_at = now()
         WHERE id IN (${CANDIDATES} FOR UPDATE SKIP LOCKED)
         RETURNING ${COLUMNS}`,
        [limit, claimLeaseMinutes, batchLeaseHours, runId],
      );
      return rows.map(toJob);
    },

    async peek(limit, claimLeaseMinutes, batchLeaseHours) {
      const { rows } = await pool.query(
        `SELECT ${COLUMNS} FROM content_jobs WHERE id IN (${CANDIDATES}) ORDER BY requested_at`,
        [limit, claimLeaseMinutes, batchLeaseHours],
      );
      return rows.map(toJob);
    },

    async batchClaims() {
      const { rows } = await pool.query(
        `SELECT ${COLUMNS} FROM content_jobs
         WHERE job_type = 'translate' AND claimed_by LIKE '${BATCH_CLAIM_PREFIX}%'
         ORDER BY id`,
      );
      return rows.map(toJob);
    },

    async attachBatch(jobs, batchId) {
      if (jobs.length === 0) return [];
      const runId = jobs[0].claimedBy;
      const { rows } = await pool.query(
        `UPDATE content_jobs SET claimed_by = $3, claimed_at = now(), updated_at = now()
         WHERE id = ANY($1::int[]) AND claimed_by = $2 AND status = 'running'
         RETURNING id`,
        [jobs.map((j) => j.id), runId, `${BATCH_CLAIM_PREFIX}${batchId}`],
      );
      return rows.map((r) => Number(r.id));
    },

    async done(job, sourceHash) {
      // Contract rule 3: only if requested_at has not moved since the claim.
      const res = await pool.query(
        `UPDATE content_jobs
         SET status = 'done', completed_at = now(), source_hash = $3, last_error = NULL,
             run_after = NULL, claimed_at = NULL, claimed_by = NULL, updated_at = now()
         WHERE ${OURS}
           AND date_trunc('milliseconds', requested_at) = date_trunc('milliseconds', $4::timestamptz)`,
        [job.id, job.claimedBy, sourceHash, job.requestedAt],
      );
      if (res.rowCount === 0) {
        // Asked for again mid-run: back to pending so the new request runs.
        await pool.query(
          `UPDATE content_jobs SET status = 'pending', claimed_at = NULL, claimed_by = NULL, updated_at = now()
           WHERE ${OURS}`,
          [job.id, job.claimedBy],
        );
        await clearClaim(job);
        return false;
      }
      return true;
    },

    async retry(job, reason, maxAttempts) {
      if (job.attempts >= maxAttempts) {
        await this.fail(job, `${reason} (after ${job.attempts} attempts)`);
        return;
      }
      await pool.query(
        `UPDATE content_jobs
         SET status = 'pending', last_error = $3, run_after = now() + make_interval(mins => $4::int),
             claimed_at = NULL, claimed_by = NULL, updated_at = now()
         WHERE ${OURS}`,
        [job.id, job.claimedBy, shortReason(reason), backoffMinutes(job.attempts)],
      );
      await clearClaim(job);
    },

    async fail(job, reason) {
      await pool.query(
        `UPDATE content_jobs
         SET status = 'failed', last_error = $3, claimed_at = NULL, claimed_by = NULL, updated_at = now()
         WHERE ${OURS}`,
        [job.id, job.claimedBy, shortReason(reason)],
      );
      await clearClaim(job);
    },

    async cancel(job, reason) {
      await pool.query(
        `UPDATE content_jobs
         SET status = 'cancelled', last_error = $3, claimed_at = NULL, claimed_by = NULL, updated_at = now()
         WHERE ${OURS}`,
        [job.id, job.claimedBy, shortReason(reason)],
      );
      await clearClaim(job);
    },

    release: clearClaim,
  };
}
