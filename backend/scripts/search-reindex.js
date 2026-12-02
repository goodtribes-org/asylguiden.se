#!/usr/bin/env node
/**
 * Rebuild the Meilisearch index from Strapi (#20).
 *
 *   npm run search:reindex              # re-add every published entry + step
 *   npm run search:reindex -- --fresh   # delete the index first, then rebuild
 *
 * Use --fresh after content was deleted while sync was off, or to recover from
 * a wiped Meilisearch volume (#18). Run it where the backend runs, with the
 * same environment (database + MEILI_HOST/MEILI_MASTER_KEY) — in Kubernetes,
 * `kubectl exec` into the backend pod and run it there.
 *
 * Boots Strapi without its HTTP server, rebuilds, waits for Meilisearch to
 * finish, prints the document count and exits non-zero on failure.
 */
const path = require('path');
const { compileStrapi, createStrapi } = require('@strapi/strapi');

async function main() {
  const fresh = process.argv.includes('--fresh');

  // Tells bootstrap() not to start its own background indexing pass.
  process.env.SEARCH_REINDEX_RUNNING = '1';

  const appContext = await compileStrapi();
  const app = await createStrapi(appContext).load();

  let exitCode = 0;
  try {
    const { reindexAll } = require(path.join(appContext.distDir, 'src', 'search', 'sync'));
    const { documents, failedTasks } = await reindexAll(app, { fresh });
    app.log.info(`[search] reindex done: ${documents} document(s) in the index`);
    if (failedTasks > 0) {
      app.log.error(`[search] ${failedTasks} Meilisearch task(s) failed — see above`);
      exitCode = 1;
    }
  } catch (error) {
    app.log.error(`[search] reindex failed: ${error.message}`);
    exitCode = 1;
  }

  await app.destroy();
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
