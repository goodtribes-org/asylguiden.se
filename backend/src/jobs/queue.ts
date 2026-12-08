import type { Core } from '@strapi/strapi';

/**
 * The content job queue (#12).
 *
 * A row in `content_jobs` (database/migrations/…content-jobs.js) asks for work
 * on one locale of one document: `translate` (#15/#16), `index` — embeddings
 * and vectors (#19); keyword search is already kept in step by
 * src/search/sync.ts — or `deindex`, the same derived data removed again.
 *
 * Writing a job is all this module does. Nothing here calls Claude,
 * Meilisearch or any other network service, and nothing consumes the queue
 * yet — see docs/ops/innehallsjobb.md for the consumer contract.
 *
 * Idempotency is the database's: (document_id, locale, job_type) is unique and
 * every write is an upsert, so publishing the same document twice — or twice
 * at the same moment — leaves one row, asked for again.
 */

export const JOBS_TABLE = 'content_jobs';

export type JobType = 'translate' | 'index' | 'deindex';

export type JobRequest = {
  contentType: string;
  documentId: string;
  locale: string;
  jobType: JobType;
};

function table(strapi: Core.Strapi) {
  return strapi.db.getConnection(JOBS_TABLE);
}

/**
 * Ask for `jobs`: a new row, or the existing row for the same key put back to
 * `pending` with a fresh `requested_at` and its retry state cleared.
 *
 * `claimed_at`/`claimed_by` are left alone on purpose. If a consumer is
 * working on the row right now, it keeps it; because `requested_at` moved, it
 * puts the row back to pending when it finishes instead of marking it done.
 */
export async function requestJobs(strapi: Core.Strapi, jobs: JobRequest[]): Promise<void> {
  // One row per key: Postgres refuses an upsert that touches the same row twice.
  const unique = [
    ...new Map(jobs.map((job) => [`${job.documentId}\u0000${job.locale}\u0000${job.jobType}`, job])).values(),
  ];
  if (unique.length === 0) return;
  const now = new Date();
  const rows = unique.map((job) => ({
    document_id: job.documentId,
    locale: job.locale ?? '',
    job_type: job.jobType,
    content_type: job.contentType,
    status: 'pending',
    attempts: 0,
    requested_at: now,
    created_at: now,
    updated_at: now,
  }));

  await table(strapi)
    .insert(rows)
    .onConflict(['document_id', 'locale', 'job_type'])
    .merge({
      content_type: strapi.db.connection.raw('excluded.content_type'),
      status: 'pending',
      attempts: 0,
      last_error: null,
      run_after: null,
      completed_at: null,
      requested_at: now,
      updated_at: now,
    } as any);
}

/**
 * Withdraw jobs that have not run: `pending`/`failed` rows of the given types
 * for one locale of one document become `cancelled`. Used so that, say, an
 * unpublish does not leave a translation of the withdrawn version waiting.
 * A running job is left to finish; a consumer must check that the content is
 * still published before it writes anything (see the consumer contract).
 */
export async function cancelJobs(
  strapi: Core.Strapi,
  documentId: string,
  locale: string,
  jobTypes: JobType[],
): Promise<void> {
  await table(strapi)
    .where({ document_id: documentId, locale: locale ?? '' })
    .whereIn('job_type', jobTypes)
    .whereIn('status', ['pending', 'failed'])
    .update({ status: 'cancelled', updated_at: new Date() });
}
