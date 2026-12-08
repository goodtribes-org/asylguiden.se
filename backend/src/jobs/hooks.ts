import type { Core } from '@strapi/strapi';
import { afterCommit } from '../search/sync';
import { cancelJobs, requestJobs, type JobRequest } from './queue';

/**
 * Publish hooks (#12): queue translation and indexing work when content is
 * published, and its withdrawal when it is unpublished or deleted.
 *
 * Document Service middleware, not `lifecycles.ts`. Query Engine lifecycles
 * fire per database row: a draft save is an `afterUpdate` too, and a publish
 * is a delete plus a create of rows — "was this just published?" cannot be
 * told reliably from there, and the queue would fill with draft saves. At the
 * document level the actions say it directly. Checked against Strapi 5.36:
 *
 *  - `publish` — admin's Publish button, bulk publish, releases;
 *  - `create` / `update` with `status: 'published'` — the REST API's
 *    `?status=published` and scripts. These publish through the repository's
 *    internal publish, which does NOT pass the `publish` middleware, so they
 *    are matched here explicitly;
 *  - `unpublish`, `delete`;
 *  - a plain `update` (Save in admin) is a draft and queues nothing.
 *
 * Guarantees (#12 criterion 5): nothing here can fail or slow the editor's
 * save. The rows are written after the transaction commits, without the save
 * waiting for them, and any error is caught and logged with ids only — never
 * content text.
 */

/**
 * Types whose publication queues jobs. One list, so adding a type is one line.
 *
 * `community-tip` is deliberately absent: tips are user-submitted, personal
 * data is only partly masked at submission, and sending them to a translation
 * model is a privacy decision of its own (#35/#36). Search already follows
 * tips through src/search/sync.ts.
 */
export const JOB_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'api::guide.guide',
  'api::concept.concept',
  'api::authority.authority',
  'api::article.article',
]);

/**
 * Swedish is the source language (beslutslogg 1). Only a published Swedish
 * version asks for translation; the translation consumer fans out to the other
 * locales itself. Queuing `translate` for every published locale would turn
 * one publish into N × M translations — and publishing a machine translation
 * would ask for that translation to be translated again.
 */
export const SOURCE_LOCALE = 'sv';

type Change = 'published' | 'withdrawn';

/** Locales touched by a document-service action's result, deduplicated. */
function localesOf(result: any): string[] {
  const entries: any[] = Array.isArray(result?.entries) ? result.entries : result ? [result] : [];
  return [...new Set(entries.map((entry) => entry?.locale ?? ''))];
}

/** What a document-service call means for the queue, or null for "nothing". */
function changeFor(
  action: string,
  params: any,
  result: any,
): { change: Change; documentId: string; locales: string[] } | null {
  let change: Change | null = null;
  if (action === 'publish') change = 'published';
  else if ((action === 'create' || action === 'update') && params?.status === 'published') {
    change = 'published';
  } else if (action === 'unpublish' || action === 'delete') change = 'withdrawn';
  if (!change) return null;

  const documentId: string | undefined = result?.documentId ?? params?.documentId;
  const locales = localesOf(result);
  if (!documentId || locales.length === 0) return null;
  return { change, documentId, locales };
}

async function queueChange(
  strapi: Core.Strapi,
  uid: string,
  change: Change,
  documentId: string,
  locales: string[],
): Promise<void> {
  const jobs: JobRequest[] = [];
  for (const locale of locales) {
    if (change === 'published') {
      jobs.push({ contentType: uid, documentId, locale, jobType: 'index' });
      if (locale === SOURCE_LOCALE) {
        jobs.push({ contentType: uid, documentId, locale, jobType: 'translate' });
      }
      // Published again before a pending withdrawal ran: the withdrawal is moot.
      await cancelJobs(strapi, documentId, locale, ['deindex']);
    } else {
      jobs.push({ contentType: uid, documentId, locale, jobType: 'deindex' });
      // Nothing left to translate or embed for a withdrawn version.
      await cancelJobs(strapi, documentId, locale, ['translate', 'index']);
    }
  }
  await requestJobs(strapi, jobs);
  strapi.log.debug(
    `[jobs] ${change}: ${uid} ${documentId} [${locales.join(',')}] → ${jobs
      .map((job) => `${job.jobType}:${job.locale}`)
      .join(' ')}`,
  );
}

/**
 * Queue `change` once the surrounding transaction has committed — a rolled-back
 * publish queues nothing — and without the caller waiting for it.
 */
function queueAfterCommit(
  strapi: Core.Strapi,
  uid: string,
  change: Change,
  documentId: string,
  locales: string[],
): void {
  afterCommit(strapi, () => {
    queueChange(strapi, uid, change, documentId, locales).catch((error) => {
      // A job row holds ids only, so a database error about it cannot quote
      // content text; it is still cut short so a log line stays a log line.
      strapi.log.error(
        `[jobs] could not queue ${change} of ${uid} ${documentId} [${locales.join(',')}]: ` +
          `${String(error?.message ?? error).slice(0, 300)} — the content change itself ` +
          `succeeded; publish again to queue it`,
      );
    });
  });
}

export function registerPublishJobHooks(strapi: Core.Strapi): void {
  strapi.documents.use(async (context, next) => {
    if (!JOB_CONTENT_TYPES.has(context.uid)) return next();

    const result = await next();

    try {
      const found = changeFor(context.action, context.params, result);
      if (found) {
        queueAfterCommit(strapi, context.uid, found.change, found.documentId, found.locales);
      }
    } catch (error) {
      strapi.log.error(
        `[jobs] could not inspect ${context.action} of ${context.uid}: ${(error as Error)?.name}`,
      );
    }

    return result;
  });
}
