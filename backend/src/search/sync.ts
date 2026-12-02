import type { Core } from '@strapi/strapi';
import {
  COMMUNITY_TIP_POPULATE,
  communityTipDocuments,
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
 *  4. Community tips (#36): approved, published tips only, and removed the
 *     moment a tip is unpublished (reported or rejected). See
 *     communityTipDocuments for why the plugin does not do this.
 *
 * Nothing here may stop Strapi from booting or block a content write: every
 * entry point catches and logs.
 */

const GUIDE_UID = 'api::guide.guide';
const TIP_UID = 'api::community-tip.community-tip';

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

async function writeCommunityTips(creds: Credentials, tips: any[]) {
  const documents = communityTipDocuments(tips);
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
 * Replace the search documents of one community tip (every locale) with what
 * is currently published AND approved. Delete first, always: an unpublished
 * tip — reported, rejected — must leave the index even though nothing replaces
 * it.
 */
async function syncCommunityTip(strapi: Core.Strapi, documentId: string): Promise<void> {
  const creds = await credentials(strapi);
  if (!creds || !(await indexExists(creds))) return;

  await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
    filter: `contentType = "community-tip" AND documentId = "${documentId.replace(/"/g, '')}"`,
  });

  const tips = await strapi.documents(TIP_UID).findMany({
    filters: { documentId },
    locale: '*',
    status: 'published',
    populate: COMMUNITY_TIP_POPULATE,
  } as any);
  await writeCommunityTips(creds, tips);
}

/** Every community tip, from scratch. Part of a full reindex. */
async function reindexCommunityTips(strapi: Core.Strapi, creds: Credentials): Promise<number> {
  await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
    filter: 'contentType = "community-tip"',
  });
  const tips = await strapi.documents(TIP_UID).findMany({
    locale: '*',
    status: 'published',
    populate: COMMUNITY_TIP_POPULATE,
    limit: 10000,
  } as any);
  return writeCommunityTips(creds, tips);
}

// A publish is a delete of the old published row plus a create of the new one,
// so two syncs for the same document fire back to back. Chain them per
// document so the second never interleaves with the first.
const pending = new Map<string, Promise<void>>();

/**
 * Run `fn` once the current database transaction has committed (or now, if
 * there is none). Lifecycle hooks fire inside the document service's
 * transaction; a sync started there inherits it through AsyncLocalStorage and
 * fails with "Transaction query already complete" when the transaction ends
 * mid-sync — and it would read uncommitted rows besides.
 */
function afterCommit(strapi: Core.Strapi, fn: () => void): void {
  if (!strapi.db.inTransaction()) {
    fn();
    return;
  }
  // Nested: joins the open transaction and only registers the callback.
  strapi.db
    .transaction(async ({ onCommit }) => {
      onCommit(fn);
    })
    .catch((error) => strapi.log.error(`[search] could not defer sync: ${error.message}`));
}

function queueSync(
  strapi: Core.Strapi,
  uid: string,
  documentId: string | undefined,
  sync: (strapi: Core.Strapi, documentId: string) => Promise<void>,
) {
  if (!documentId) return;
  afterCommit(strapi, () => enqueueSync(strapi, uid, documentId, sync));
}

function enqueueSync(
  strapi: Core.Strapi,
  uid: string,
  documentId: string,
  sync: (strapi: Core.Strapi, documentId: string) => Promise<void>,
) {
  const key = `${uid}:${documentId}`;
  const previous = pending.get(key) ?? Promise.resolve();
  const next = previous
    .then(() => sync(strapi, documentId))
    .catch((error) => {
      strapi.log.error(`[search] could not sync ${uid} ${documentId}: ${error.message}`);
    })
    .finally(() => {
      if (pending.get(key) === next) pending.delete(key);
    });
  pending.set(key, next);
}

function queueGuideSync(strapi: Core.Strapi, documentId: string | undefined) {
  queueSync(strapi, GUIDE_UID, documentId, syncGuideSteps);
}

function queueTipSync(strapi: Core.Strapi, documentId: string | undefined) {
  queueSync(strapi, TIP_UID, documentId, syncCommunityTip);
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

/** Keep community tip documents in step with tip writes (#36). */
export function subscribeCommunityTipSync(strapi: Core.Strapi): void {
  strapi.db.lifecycles.subscribe({
    models: [TIP_UID],
    async beforeDelete(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where, TIP_UID);
    },
    async beforeDeleteMany(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where, TIP_UID);
    },
    afterCreate(event: any) {
      queueTipSync(strapi, event.result?.documentId);
    },
    afterUpdate(event: any) {
      queueTipSync(strapi, event.result?.documentId);
    },
    afterDelete(event: any) {
      for (const id of event.state?.documentIds ?? [event.result?.documentId]) {
        queueTipSync(strapi, id);
      }
    },
    afterDeleteMany(event: any) {
      for (const id of event.state?.documentIds ?? []) queueTipSync(strapi, id);
    },
  } as any);
}

async function documentIdsFor(
  strapi: Core.Strapi,
  where: unknown,
  uid: string = GUIDE_UID,
): Promise<string[]> {
  try {
    const rows = await strapi.db.query(uid as any).findMany({ where, select: ['documentId'] } as any);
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
  const tips = await reindexCommunityTips(strapi, creds);
  strapi.log.info(`[search] queued ${tips} community tip document(s)`);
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
      if (!exists) await reindexCommunityTips(strapi, creds);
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
