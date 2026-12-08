'use strict';

/**
 * The content job queue (#12): one row per (documentId, locale, jobType),
 * written by src/jobs/ when content is published, unpublished or deleted, and
 * read by consumers that do not exist yet (translation #15/#16, embeddings
 * #19). See src/jobs/queue.ts for what each column means to a consumer.
 *
 * A plain table, not a content type: this is operational data, and a content
 * type would put it in the admin menu where no editor has anything to do. Strapi
 * leaves tables it never tracked alone during schema sync.
 *
 * Runs at startup, before bootstrap(). It must never throw on a database that
 * already has the table — a failing migration stops the backend from booting —
 * so it only creates what is missing.
 */
const TABLE = 'content_jobs';

module.exports = {
  async up(knex, db) {
    const schemaName = db && typeof db.getSchemaName === 'function' ? db.getSchemaName() : undefined;
    const schema = () => (schemaName ? knex.schema.withSchema(schemaName) : knex.schema);

    if (await schema().hasTable(TABLE)) return;

    await schema().createTable(TABLE, (table) => {
      table.increments('id').primary();
      table.string('document_id', 255).notNullable();
      // '' for a type without i18n: NULL would defeat the unique key below,
      // since NULLs never collide.
      table.string('locale', 32).notNullable().defaultTo('');
      table.string('job_type', 32).notNullable();
      table.string('content_type', 255).notNullable();
      // pending | running | done | failed | cancelled
      table.string('status', 16).notNullable().defaultTo('pending');
      table.integer('attempts').notNullable().defaultTo(0);
      // Never content text: an error class/code and a short message only.
      table.text('last_error');
      // When the job was last asked for. A consumer finishing a job compares it
      // with the value it claimed; if it moved, the content was published again
      // mid-run and the job goes back to pending instead of done.
      table.timestamp('requested_at', { useTz: true }).notNullable();
      // Earliest time a consumer may pick the job up (retry backoff). NULL = now.
      table.timestamp('run_after', { useTz: true });
      table.timestamp('claimed_at', { useTz: true });
      table.string('claimed_by', 255);
      table.timestamp('completed_at', { useTz: true });
      // Hash of the source a consumer last processed, so an unchanged
      // republish can be skipped without paying for a second translation.
      table.string('source_hash', 64);
      table.timestamp('created_at', { useTz: true }).notNullable();
      table.timestamp('updated_at', { useTz: true }).notNullable();

      // The idempotency key (#12 criterion 3). The database enforces it, so two
      // concurrent publishes of the same document cannot both insert.
      table.unique(['document_id', 'locale', 'job_type'], {
        indexName: 'content_jobs_document_locale_job_unique',
      });
      table.index(['status', 'run_after'], 'content_jobs_status_run_after_idx');
    });
  },
};
