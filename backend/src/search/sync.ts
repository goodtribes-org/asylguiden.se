import type { Core } from '@strapi/strapi';
import {
  GUIDE_STEP_POPULATE,
  SEARCHABLE_CONTENT_TYPES,
  SEARCH_INDEX,
  SEARCH_SETTINGS,
  stepDocuments,
} from './documents';

/**
 * Index maintenance that strapi-plugin-meilisearch cannot do on its own (#20).
 *
 *  1. Guide steps. The plugin indexes one document per entry; a step is a
 *     component, so per-step documents are written here, alongside the
 *     plugin's own, into the same index.
 *  2. First-time indexing. The plugin only applies settings and indexes a type
 *     when someone ticks it in admin. On a fresh Meilisearch volume (or after
 *     the index name changes) that meant search was empty until a human
 *     remembered. `ensureSearchIndex` does it at boot instead.
 *  3. A full reindex runnable from the command line (`npm run search:reindex`).
 *
 * Nothing here may stop Strapi from booting or block a content write: every
 * entry point catches and logs.
 */

const GUIDE_UID = 'api::guide.guide';

type Credentials = { host: string; apiKey: string };

function pluginStore(strapi: Core.Strapi) {
  return strapi.plugin('meilisearch')?.service('store');
}

async function credentials(strapi: Core.Strapi): Promise<Credentials | null> {
  const store = pluginStore(strapi);
  if (!store) return null;
  const { host, apiKey } = await store.getCredentials();
  return host ? { host: host.replace(/\/+$/, ''), apiKey: apiKey || '' } : null;
}

async function indexedContentTypes(strapi: Core.Strapi): Promise<string[]> {
  return (await pluginStore(strapi)?.getIndexedContentTypes()) ?? [];
}

/**
 * Minimal Meilisearch REST call. Plain fetch rather than a second client
 * dependency; the plugin does not expose its own.
 */
async function meili(
  creds: Credentials,
  method: string,
  path: string,
  body?: unknown,
): Promise<any> {
  const response = await fetch(`${creds.host}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(creds.apiKey ? { Authorization: `Bearer ${creds.apiKey}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(
      `Meilisearch ${method} ${path} → ${response.status}: ${json?.message ?? text}`,
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return json;
}

async function writeStepDocuments(strapi: Core.Strapi, creds: Credentials, guides: any[]) {
  const documents = guides.flatMap((guide) => stepDocuments(guide));
  if (documents.length === 0) return 0;
  await meili(
    creds,
    'POST',
    `/indexes/${SEARCH_INDEX}/documents?primaryKey=_meilisearch_id`,
    documents,
  );
  return documents.length;
}

/**
 * Replace the step documents of one guide (every locale) with what is
 * currently published. Drafts are never indexed — an unpublished guide simply
 * ends up with no step documents.
 */
async function syncGuideSteps(strapi: Core.Strapi, documentId: string): Promise<void> {
  const creds = await credentials(strapi);
  if (!creds) return;
  // Follow the plugin: if nobody has guides in the index, do not add steps.
  if (!(await indexedContentTypes(strapi)).includes(GUIDE_UID)) return;

  // Delete-by-filter (Meilisearch ≥ 1.2). Enqueued before the add below, and
  // Meilisearch processes one index's tasks in order.
  await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
    filter: `contentType = "step" AND parentDocumentId = "${documentId.replace(/"/g, '')}"`,
  });

  const guides = await strapi.documents(GUIDE_UID).findMany({
    filters: { documentId },
    locale: '*',
    status: 'published',
    populate: GUIDE_STEP_POPULATE,
  } as any);
  await writeStepDocuments(strapi, creds, guides);
}

// A publish is a delete of the old published row plus a create of the new one,
// so two syncs for the same guide fire back to back. Chain them per guide so
// the second never interleaves with the first.
const pending = new Map<string, Promise<void>>();

function queueGuideSync(strapi: Core.Strapi, documentId: string | undefined) {
  if (!documentId) return;
  const previous = pending.get(documentId) ?? Promise.resolve();
  const next = previous
    .then(() => syncGuideSteps(strapi, documentId))
    .catch((error) => {
      strapi.log.error(`[search] could not sync steps of guide ${documentId}: ${error.message}`);
    })
    .finally(() => {
      if (pending.get(documentId) === next) pending.delete(documentId);
    });
  pending.set(documentId, next);
}

/** Keep step documents in step with guide writes. */
export function subscribeGuideStepSync(strapi: Core.Strapi): void {
  strapi.db.lifecycles.subscribe({
    models: [GUIDE_UID],

    // Bulk deletes carry only a `where`; capture the affected guides before
    // the rows are gone so their step documents can be removed afterwards.
    async beforeDelete(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where);
    },
    async beforeDeleteMany(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where);
    },

    afterCreate(event: any) {
      queueGuideSync(strapi, event.result?.documentId);
    },
    afterUpdate(event: any) {
      queueGuideSync(strapi, event.result?.documentId);
    },
    afterDelete(event: any) {
      for (const id of event.state?.documentIds ?? [event.result?.documentId]) {
        queueGuideSync(strapi, id);
      }
    },
    afterDeleteMany(event: any) {
      for (const id of event.state?.documentIds ?? []) queueGuideSync(strapi, id);
    },
  } as any);
}

async function documentIdsFor(strapi: Core.Strapi, where: unknown): Promise<string[]> {
  try {
    const rows = await strapi.db.query(GUIDE_UID).findMany({ where, select: ['documentId'] } as any);
    return [...new Set(rows.map((row: any) => row.documentId).filter(Boolean))] as string[];
  } catch {
    return [];
  }
}

async function waitForTasks(creds: Credentials, timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  for (;;) {
    const { results } = await meili(
      creds,
      'GET',
      `/tasks?indexUids=${SEARCH_INDEX}&statuses=enqueued,processing&limit=1`,
    );
    if (!results?.length) return;
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for indexing tasks');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function indexExists(creds: Credentials): Promise<boolean> {
  try {
    await meili(creds, 'GET', `/indexes/${SEARCH_INDEX}`);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 404) return false;
    throw error;
  }
}

/**
 * Index the given content types through the plugin — which applies
 * SEARCH_SETTINGS, adds every published entry, records the type as indexed and
 * subscribes its lifecycles — then write guide step documents.
 */
async function indexContentTypes(strapi: Core.Strapi, creds: Credentials, uids: string[]) {
  const meilisearch = strapi.plugin('meilisearch').service('meilisearch');
  for (const uid of uids) {
    await meilisearch.addContentTypeInMeiliSearch({ contentType: uid });
    strapi.log.info(`[search] queued ${uid} for indexing into "${SEARCH_INDEX}"`);
  }

  if (uids.includes(GUIDE_UID)) {
    await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
      filter: 'contentType = "step"',
    });
    const guides = await strapi.documents(GUIDE_UID).findMany({
      locale: '*',
      status: 'published',
      populate: GUIDE_STEP_POPULATE,
      limit: 10000,
    } as any);
    const count = await writeStepDocuments(strapi, creds, guides);
    strapi.log.info(`[search] queued ${count} guide step document(s)`);
  }
}

const ALL_UIDS = Object.values(SEARCHABLE_CONTENT_TYPES).map((type) => type.uid);

/**
 * Rebuild the whole search index from Strapi. With `fresh`, the index is
 * deleted first, so documents of content that no longer exists go too.
 * Resolves once Meilisearch has processed everything.
 */
export async function reindexAll(
  strapi: Core.Strapi,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<{ documents: number; failedTasks: number }> {
  const creds = await credentials(strapi);
  if (!creds) throw new Error('Meilisearch is not configured (MEILI_HOST)');

  const startedAt = new Date().toISOString();
  if (fresh && (await indexExists(creds))) {
    await meili(creds, 'DELETE', `/indexes/${SEARCH_INDEX}`);
    await waitForTasks(creds);
    strapi.log.info(`[search] deleted index "${SEARCH_INDEX}"`);
  }

  await indexContentTypes(strapi, creds, ALL_UIDS);
  await waitForTasks(creds);

  const failed = await meili(
    creds,
    'GET',
    `/tasks?indexUids=${SEARCH_INDEX}&statuses=failed&afterEnqueuedAt=${startedAt}&limit=20`,
  );
  for (const task of failed.results ?? []) {
    strapi.log.error(`[search] task ${task.uid} (${task.type}) failed: ${task.error?.message}`);
  }
  const stats = await meili(creds, 'GET', `/indexes/${SEARCH_INDEX}/stats`);
  return { documents: stats.numberOfDocuments, failedTasks: failed.results?.length ?? 0 };
}

function settingsDiffer(live: Record<string, unknown>): boolean {
  // Meilisearch returns filterableAttributes as a sorted set; order matters
  // only for searchableAttributes.
  const normalise = (key: string, value: unknown) =>
    key === 'filterableAttributes' && Array.isArray(value) ? [...value].sort() : value;
  return Object.entries(SEARCH_SETTINGS).some(
    ([key, wanted]) =>
      JSON.stringify(normalise(key, live?.[key])) !== JSON.stringify(normalise(key, wanted)),
  );
}

/**
 * Boot-time check: make the index match the code.
 *
 *  - index missing, or a searchable type not yet indexed → index those types;
 *  - settings drifted from SEARCH_SETTINGS → re-apply them.
 *
 * Runs in the background so a slow or absent Meilisearch never delays boot.
 */
export function ensureSearchIndex(strapi: Core.Strapi): void {
  (async () => {
    const creds = await credentials(strapi);
    if (!creds) return;

    const exists = await indexExists(creds);
    const indexed = await indexedContentTypes(strapi);
    const missing = exists ? ALL_UIDS.filter((uid) => !indexed.includes(uid)) : ALL_UIDS;

    if (missing.length > 0) {
      strapi.log.info(`[search] indexing ${missing.join(', ')} into "${SEARCH_INDEX}"`);
      await indexContentTypes(strapi, creds, missing);
      return;
    }

    const live = await meili(creds, 'GET', `/indexes/${SEARCH_INDEX}/settings`);
    if (settingsDiffer(live)) {
      await meili(creds, 'PATCH', `/indexes/${SEARCH_INDEX}/settings`, SEARCH_SETTINGS);
      strapi.log.info(`[search] index settings re-applied from code`);
    }
  })().catch((error) => {
    strapi.log.error(`[search] could not ensure the search index: ${error.message}`);
  });
}
