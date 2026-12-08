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
 *  5. Live sync of every type in SEARCHABLE_CONTENT_TYPES (#78). The plugin's
 *     own hooks fail on unpublish in Strapi 5 and leave the entry searchable,
 *     so they are switched off (src/extensions/meilisearch) and every write is
 *     synced here, after the transaction commits: delete the document's
 *     entries from the index, then re-add whatever is still published.
 *  6. A reconcile on boot that removes documents whose entry is no longer
 *     published — what leaked while the plugin's hooks were in charge.
 *
 * Nothing here may stop Strapi from booting or block a content write: every
 * entry point catches and logs.
 */

const GUIDE_UID = 'api::guide.guide';
const TIP_UID = 'api::community-tip.community-tip';
const ALL_UIDS = Object.values(SEARCHABLE_CONTENT_TYPES).map((type) => type.uid);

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
async function syncGuideSteps(strapi: Core.Strapi, creds: Credentials, documentId: string) {
  // Delete-by-filter (Meilisearch ≥ 1.2). Enqueued before the add below, and
  // Meilisearch processes one index's tasks in order.
  await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
    filter: `contentType = "step" AND parentDocumentId = "${quoted(documentId)}"`,
  });

  const guides = await strapi.documents(GUIDE_UID).findMany({
    filters: { documentId },
    locale: '*',
    status: 'published',
    populate: GUIDE_STEP_POPULATE,
  } as any);
  await writeStepDocuments(strapi, creds, guides);
}

/** A value safe to put between double quotes in a Meilisearch filter. */
function quoted(value: string): string {
  return value.replace(/["\\]/g, '');
}

/**
 * Replace the search documents of one entry of a SEARCHABLE_CONTENT_TYPES type
 * (every locale) with what is currently published (#78). Delete first, always:
 * an unpublished or deleted entry must leave the index even though nothing
 * replaces it. Re-adding goes through the plugin, so the documents are exactly
 * what a full index produces (same ids, transform and private-field stripping).
 * A guide's step documents are replaced along with it.
 */
async function syncEntry(strapi: Core.Strapi, uid: string, documentId: string): Promise<void> {
  const creds = await credentials(strapi);
  if (!creds) return;
  // Follow the plugin: a type nobody has put in the index is not synced. Boot
  // (ensureSearchIndex) indexes every type that is missing.
  if (!(await indexedContentTypes(strapi)).includes(uid)) return;

  const { model, type } = searchableType(uid);
  await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete`, {
    filter: `contentType = "${model}" AND documentId = "${quoted(documentId)}"`,
  });

  const entries = await strapi.documents(uid as any).findMany({
    filters: { documentId },
    locale: '*',
    status: 'published',
    populate: type.populate,
  } as any);
  if (entries.length > 0) {
    await strapi
      .plugin('meilisearch')
      .service('meilisearch')
      .addEntriesToMeilisearch({ contentType: uid, entries });
  }

  if (uid === GUIDE_UID) await syncGuideSteps(strapi, creds, documentId);
}

/**
 * The SEARCHABLE_CONTENT_TYPES entry for a uid. Its key is the model name,
 * which is also the `contentType` its transformer writes — the delete filters
 * rely on that.
 */
function searchableType(uid: string) {
  const [model, type] = Object.entries(SEARCHABLE_CONTENT_TYPES).find(
    ([, candidate]) => candidate.uid === uid,
  )!;
  return { model, type };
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
    filter: `contentType = "community-tip" AND documentId = "${quoted(documentId)}"`,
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
export function afterCommit(strapi: Core.Strapi, fn: () => void): void {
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

/**
 * Subscribe `sync` to every write of `uid`, run per document after commit.
 *
 * A publish deletes the old published row and creates a new one; an unpublish
 * deletes the published row(s). Bulk deletes carry only a `where`, so the
 * affected documentIds are captured before the rows are gone.
 */
function subscribeSync(
  strapi: Core.Strapi,
  uid: string,
  sync: (strapi: Core.Strapi, documentId: string) => Promise<void>,
): void {
  const queue = (documentId: string | undefined) => queueSync(strapi, uid, documentId, sync);
  strapi.db.lifecycles.subscribe({
    models: [uid],
    async beforeDelete(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where, uid);
    },
    async beforeDeleteMany(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where, uid);
    },
    async beforeUpdateMany(event: any) {
      event.state.documentIds = await documentIdsFor(strapi, event.params?.where, uid);
    },
    afterCreate(event: any) {
      queue(event.result?.documentId);
    },
    async afterCreateMany(event: any) {
      // Only row ids come back; documentIds have to be looked up.
      const ids = event.result?.ids ?? [];
      if (ids.length === 0) return;
      for (const id of await documentIdsFor(strapi, { id: { $in: ids } }, uid)) queue(id);
    },
    afterUpdate(event: any) {
      queue(event.result?.documentId);
    },
    afterUpdateMany(event: any) {
      for (const id of event.state?.documentIds ?? []) queue(id);
    },
    afterDelete(event: any) {
      for (const id of event.state?.documentIds ?? [event.result?.documentId]) queue(id);
    },
    afterDeleteMany(event: any) {
      for (const id of event.state?.documentIds ?? []) queue(id);
    },
  } as any);
}

/**
 * Keep the search documents of every SEARCHABLE_CONTENT_TYPES type — and the
 * step documents of guides — in step with writes (#20, #78).
 */
export function subscribeSearchSync(strapi: Core.Strapi): void {
  for (const uid of ALL_UIDS) {
    subscribeSync(strapi, uid, (strapi, documentId) => syncEntry(strapi, uid, documentId));
  }
}

/**
 * Re-sync one entry after a write that bypassed its lifecycles — the
 * freshness monitor (#17) updates `shared.provenance` rows directly, which no
 * content-type subscription sees, while the index carries verificationStatus.
 * A no-op for types that are not searchable.
 */
export function resyncSearchEntry(strapi: Core.Strapi, uid: string, documentId: string): void {
  if (!ALL_UIDS.includes(uid)) return;
  queueSync(strapi, uid, documentId, (strapi, id) => syncEntry(strapi, uid, id));
}

/** Keep community tip documents in step with tip writes (#36). */
export function subscribeCommunityTipSync(strapi: Core.Strapi): void {
  subscribeSync(strapi, TIP_UID, syncCommunityTip);
}

async function documentIdsFor(
  strapi: Core.Strapi,
  where: unknown,
  uid: string,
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

/**
 * Rebuild the whole search index from Strapi. Documents of unpublished or
 * deleted content are removed; with `fresh`, the whole index is deleted first.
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
  if (!fresh) {
    const removed = await removeUnpublishedDocuments(strapi, creds);
    strapi.log.info(`[search] removed ${removed} document(s) of unpublished content`);
  }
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

/** Every document matching `filter`, with only `fields`. */
async function indexedDocuments(
  creds: Credentials,
  filter: string,
  fields: string[],
): Promise<any[]> {
  const documents: any[] = [];
  const limit = 1000;
  for (let offset = 0; ; offset += limit) {
    const query = new URLSearchParams({
      filter,
      fields: fields.join(','),
      limit: String(limit),
      offset: String(offset),
    });
    const page = await meili(creds, 'GET', `/indexes/${SEARCH_INDEX}/documents?${query}`);
    documents.push(...(page?.results ?? []));
    if ((page?.results?.length ?? 0) < limit) return documents;
  }
}

/** `documentId:locale` of every published row of `uid` matching `where`. */
async function publishedKeys(
  strapi: Core.Strapi,
  uid: string,
  where: Record<string, unknown> = {},
): Promise<Set<string>> {
  const rows = await strapi.db.query(uid as any).findMany({
    where: { ...where, publishedAt: { $notNull: true } },
    select: ['documentId', 'locale'],
  } as any);
  return new Set(rows.map((row: any) => `${row.documentId}:${row.locale}`));
}

/**
 * Delete every document whose entry is no longer published (#78): plugin
 * documents of unpublished or deleted rows — which the plugin's own hooks
 * left behind on unpublish — and step and tip documents of guides and tips
 * that are no longer live. Returns how many were removed.
 *
 * The index is read before the database for each kind: a document added after
 * the index read is never looked at, and a row published before the database
 * read is kept, so a write racing this pass cannot lose its document.
 */
async function removeUnpublishedDocuments(
  strapi: Core.Strapi,
  creds: Credentials,
): Promise<number> {
  const stale: string[] = [];

  for (const [model, type] of Object.entries(SEARCHABLE_CONTENT_TYPES)) {
    const documents = await indexedDocuments(creds, `contentType = "${model}"`, [
      '_meilisearch_id',
      'id',
    ]);
    if (documents.length === 0) continue;
    // The plugin's documents carry the row id, and a published row's id changes
    // on every publish — so a row id that is not a published row is stale.
    const rows = await strapi.db.query(type.uid as any).findMany({
      where: { publishedAt: { $notNull: true } },
      select: ['id'],
    } as any);
    const live = new Set(rows.map((row: any) => String(row.id)));
    for (const doc of documents) {
      if (!live.has(String(doc.id))) stale.push(doc._meilisearch_id);
    }
  }

  const steps = await indexedDocuments(creds, 'contentType = "step"', [
    '_meilisearch_id',
    'parentDocumentId',
    'locale',
  ]);
  if (steps.length > 0) {
    const live = await publishedKeys(strapi, GUIDE_UID);
    for (const doc of steps) {
      if (!live.has(`${doc.parentDocumentId}:${doc.locale}`)) stale.push(doc._meilisearch_id);
    }
  }

  const tips = await indexedDocuments(creds, 'contentType = "community-tip"', [
    '_meilisearch_id',
    'documentId',
    'locale',
  ]);
  if (tips.length > 0) {
    const live = await publishedKeys(strapi, TIP_UID, { moderationStatus: 'approved' });
    for (const doc of tips) {
      if (!live.has(`${doc.documentId}:${doc.locale}`)) stale.push(doc._meilisearch_id);
    }
  }

  if (stale.length > 0) {
    await meili(creds, 'POST', `/indexes/${SEARCH_INDEX}/documents/delete-batch`, stale);
  }
  return stale.length;
}

function settingsDiffer(live: Record<string, unknown>): boolean {
  // Meilisearch returns filterableAttributes and stopWords as sets, in its own
  // order, so compare those sorted. It also hands stop words back Unicode-
  // decomposed ("är" as a + combining diaeresis), which never equals the
  // composed literal in the code — without NFC every boot would re-apply the
  // settings and re-index everything. Order matters only for searchableAttributes.
  const UNORDERED = ['filterableAttributes', 'stopWords'];
  const normalise = (key: string, value: unknown) =>
    UNORDERED.includes(key) && Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? v.normalize('NFC') : v)).sort()
      : value;
  return Object.entries(SEARCH_SETTINGS).some(
    ([key, wanted]) =>
      JSON.stringify(normalise(key, live?.[key])) !== JSON.stringify(normalise(key, wanted)),
  );
}

/**
 * Boot-time check: make the index match the code.
 *
 *  - index missing, or a searchable type not yet indexed → index those types;
 *  - settings drifted from SEARCH_SETTINGS → re-apply them;
 *  - documents of content that is no longer published → remove them (#78).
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
      // A new index holds nothing stale.
      if (!exists) {
        await reindexCommunityTips(strapi, creds);
        return;
      }
    } else {
      const live = await meili(creds, 'GET', `/indexes/${SEARCH_INDEX}/settings`);
      if (settingsDiffer(live)) {
        await meili(creds, 'PATCH', `/indexes/${SEARCH_INDEX}/settings`, SEARCH_SETTINGS);
        strapi.log.info(`[search] index settings re-applied from code`);
      }
    }

    const removed = await removeUnpublishedDocuments(strapi, creds);
    if (removed > 0) {
      strapi.log.info(`[search] removed ${removed} document(s) of unpublished content`);
    }
  })().catch((error) => {
    strapi.log.error(`[search] could not ensure the search index: ${error.message}`);
  });
}
