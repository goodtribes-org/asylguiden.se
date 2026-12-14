import type Anthropic from '@anthropic-ai/sdk';
import type { Logger } from 'pino';
import { buildRequest, classifyResult, parseCustomId, type Outcome, type Usage } from './batch';
import type { Config, TargetLocale } from './config';
import { SOURCE_LOCALE } from './config';
import {
  buildLocaleData,
  emptyRelations,
  extractUnits,
  linkTargets,
  relationPopulate,
  sharedData,
  sharedPopulate,
  sourceHash,
  sourcePopulate,
  TYPE_SPECS,
  type Links,
  type TypeSpec,
  type Unit,
} from './content';
import { buildSystemPrompt, BASE_TERMS, normaliseTerms } from './prompt';
import { BATCH_CLAIM_PREFIX, type Job, type Queue } from './queue';
import { isHumanOwned, StrapiError, type Doc, type StrapiApi } from './strapi';

/**
 * One run of the worker (a CronJob tick):
 *
 *  1. collect — for every batch named in a job claim: if it has ended, stream
 *     its results, write each translation back as a draft and finish the job;
 *  2. submit — claim due translate jobs, read the published Swedish source,
 *     skip what is unchanged or human-owned, and submit one Message Batch.
 *
 * Logs carry job ids, document ids, locales, counts, token usage and status —
 * never content text, never an API answer.
 */

/** The part of the SDK the worker uses; tests pass a mock. */
export interface BatchApi {
  messages: {
    batches: {
      create(params: Anthropic.Messages.BatchCreateParams): Promise<Anthropic.Messages.MessageBatch>;
      retrieve(id: string): Promise<Anthropic.Messages.MessageBatch>;
      results(id: string): Promise<AsyncIterable<Anthropic.Messages.MessageBatchIndividualResponse>>;
    };
  };
}

export interface Deps {
  config: Config;
  queue: Queue;
  strapi: StrapiApi;
  /** Absent in a dry run: nothing may call the API then. */
  anthropic?: BatchApi;
  logger: Logger;
  runId: string;
}

export interface RunSummary {
  collected: { batches: number; written: number; skipped: number; retried: number; failed: number };
  submitted: { jobs: number; requests: number; batchId: string | null; unchanged: number; cancelled: number };
  usage: Usage;
}

const zeroUsage = (): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  thinkingTokens: 0,
});

function addUsage(total: Usage, u?: Usage): void {
  if (!u) return;
  total.inputTokens += u.inputTokens;
  total.outputTokens += u.outputTokens;
  total.cacheReadTokens += u.cacheReadTokens;
  total.cacheWriteTokens += u.cacheWriteTokens;
  total.thinkingTokens += u.thinkingTokens;
}

function errorCode(error: unknown): string {
  if (error instanceof StrapiError) return `strapi_${error.op.replace(/\s+/g, '_')}:${error.status}`;
  const e = error as { status?: number; name?: string };
  if (typeof e?.status === 'number') return `api:${e.status}`;
  return e?.name ?? 'error';
}

export async function runOnce(deps: Deps): Promise<RunSummary> {
  const summary: RunSummary = {
    collected: { batches: 0, written: 0, skipped: 0, retried: 0, failed: 0 },
    submitted: { jobs: 0, requests: 0, batchId: null, unchanged: 0, cancelled: 0 },
    usage: zeroUsage(),
  };
  const locales = deps.config.TRANSLATOR_TARGET_LOCALES as TargetLocale[];

  if (deps.config.TRANSLATOR_DRY_RUN) {
    await dryRun(deps, locales);
    return summary;
  }
  if (!deps.anthropic) throw new Error('no Anthropic client outside dry run');

  await collect(deps, deps.anthropic, locales, summary);
  await submit(deps, deps.anthropic, locales, summary);

  deps.logger.info({ event: 'run_done', ...summary }, 'translator run finished');
  return summary;
}

// ---------------------------------------------------------------------------
// 1. collect

async function collect(deps: Deps, api: BatchApi, locales: TargetLocale[], summary: RunSummary): Promise<void> {
  const { queue, logger } = deps;
  const claims = await queue.batchClaims();
  const byBatch = new Map<string, Job[]>();
  for (const job of claims) {
    const batchId = job.claimedBy!.slice(BATCH_CLAIM_PREFIX.length);
    byBatch.set(batchId, [...(byBatch.get(batchId) ?? []), job]);
  }

  for (const [batchId, jobs] of byBatch) {
    let batch: Anthropic.Messages.MessageBatch;
    try {
      batch = await api.messages.batches.retrieve(batchId);
    } catch (error) {
      const code = errorCode(error);
      logger.warn({ event: 'batch_retrieve_failed', batchId, error: code }, 'could not read batch');
      // A batch the API no longer knows will never end: give the jobs back.
      if (code === 'api:404') for (const job of jobs) await retryOrRelease(deps, job, 'batch_not_found');
      continue;
    }
    if (batch.processing_status !== 'ended') {
      logger.info({ event: 'batch_pending', batchId, status: batch.processing_status, jobs: jobs.length }, 'batch not ended yet');
      continue;
    }
    summary.collected.batches += 1;

    // Results arrive in any order: key them by custom_id, never by position.
    const results = new Map<string, Map<TargetLocale, Anthropic.Messages.MessageBatchIndividualResponse>>();
    try {
      for await (const response of await api.messages.batches.results(batchId)) {
        const key = parseCustomId(response.custom_id);
        if (!key) {
          logger.warn({ event: 'unknown_custom_id', batchId }, 'result with an unknown custom_id ignored');
          continue;
        }
        const perDoc = results.get(key.documentId) ?? new Map();
        perDoc.set(key.locale, response);
        results.set(key.documentId, perDoc);
      }
    } catch (error) {
      logger.warn({ event: 'batch_results_failed', batchId, error: errorCode(error) }, 'could not read results; next run tries again');
      continue;
    }

    for (const job of jobs) {
      // One bad document never stops the others (#15 criterion 5).
      try {
        await finishJob(deps, job, results.get(job.documentId) ?? new Map(), locales, summary);
      } catch (error) {
        logger.error({ event: 'job_error', jobId: job.id, documentId: job.documentId, error: errorCode(error) }, 'job failed');
        await retryOrRelease(deps, job, errorCode(error));
        summary.collected.retried += 1;
      }
    }
    logger.info({ event: 'batch_collected', batchId, jobs: jobs.length, counts: batch.request_counts }, 'batch collected');
  }
}

async function retryOrRelease(deps: Deps, job: Job, reason: string): Promise<void> {
  if (job.status === 'running') await deps.queue.retry(job, reason, deps.config.TRANSLATOR_MAX_ATTEMPTS);
  else await deps.queue.release(job);
}

async function finishJob(
  deps: Deps,
  job: Job,
  results: Map<TargetLocale, Anthropic.Messages.MessageBatchIndividualResponse>,
  locales: TargetLocale[],
  summary: RunSummary,
): Promise<void> {
  const { queue, strapi, logger } = deps;
  const log = { jobId: job.id, documentId: job.documentId };

  // Published again (or withdrawn) while the batch ran: this answer is for an
  // old version. Drop it; the fresh request is picked up on its own.
  if (job.status !== 'running') {
    logger.info({ event: 'job_superseded', ...log, status: job.status }, 'job asked for again mid-batch; result discarded');
    await queue.release(job);
    return;
  }

  const spec = TYPE_SPECS[job.contentType];
  if (!spec) {
    await queue.fail(job, `unsupported_type`);
    return;
  }
  // Contract rule 2: still published? The source is re-read, not taken from the request.
  const source = await strapi.getPublished(spec.path, job.documentId, SOURCE_LOCALE, sourcePopulate(spec));
  if (!source) {
    await queue.cancel(job, 'source_unpublished');
    logger.info({ event: 'job_cancelled', ...log, reason: 'source_unpublished' }, 'source no longer published');
    return;
  }
  const units = extractUnits(source, spec);
  const hash = sourceHash(source, spec, locales);

  const retries: string[] = [];
  const failures: string[] = [];
  for (const locale of locales) {
    const versions = await strapi.getVersions(spec.path, job.documentId, locale, relationPopulate(spec));
    // Re-checked here: an editor may have reviewed the locale during the batch.
    if (isHumanOwned(versions)) {
      summary.collected.skipped += 1;
      logger.info({ event: 'locale_skipped', ...log, locale, reason: 'human_owned' }, 'locale left alone');
      continue;
    }
    const response = results.get(locale);
    if (!response) {
      retries.push(`${locale}:missing`);
      continue;
    }
    const outcome: Outcome = classifyResult(response, units);
    addUsage(summary.usage, outcome.usage);
    logger.info(
      { event: 'result', ...log, locale, outcome: outcome.kind, reason: outcome.kind === 'ok' ? undefined : outcome.reason, usage: outcome.usage },
      'batch result',
    );
    if (outcome.kind === 'retry') {
      retries.push(`${locale}:${outcome.reason}`);
      continue;
    }
    if (outcome.kind === 'fail') {
      failures.push(`${locale}:${outcome.reason}`);
      continue;
    }
    try {
      const target = versions.draft ?? versions.published;
      // A new locale gets the sv draft's shared fields (beslutslogg 30).
      const svDraft = target ? null : ((await strapi.getDraft(spec.path, job.documentId, SOURCE_LOCALE, sharedPopulate(spec))) ?? source);
      const links = await resolveLinks(strapi, source, spec, locale, target, svDraft);
      const shared = svDraft ? sharedData(svDraft, spec, links) : { data: {} };
      if ('missing' in shared) {
        logger.info(
          { event: 'locale_waiting', ...log, locale, field: shared.missing.field, relatedDocumentId: shared.missing.documentId },
          'related document has no version in this locale yet; locale not created',
        );
        retries.push(`${locale}:shared_link_missing`);
        continue;
      }
      const { data, omitted } = buildLocaleData(source, spec, outcome.translations, links);
      Object.assign(data, shared.data);
      for (const o of omitted) {
        logger.info(
          { event: 'relation_omitted', ...log, locale, field: o.field, relatedDocumentId: o.documentId },
          'related document has no version in this locale; link left out',
        );
      }
      await strapi.writeDraft(spec.path, job.documentId, locale, data);
      summary.collected.written += 1;
      logger.info(
        {
          event: 'locale_written',
          ...log,
          locale,
          units: units.length,
          steps: Array.isArray(data.steps) ? data.steps.length : undefined,
          relationsSet: spec.relations.filter((r) => r.field in data).map((r) => r.field),
          omitted: omitted.length,
        },
        'draft written',
      );
    } catch (error) {
      retries.push(`${locale}:${errorCode(error)}`);
    }
  }

  if (failures.length > 0) {
    // Written locales stay written; the job waits for a human.
    await queue.fail(job, [...failures, ...retries].join(';'));
    summary.collected.failed += 1;
  } else if (retries.length > 0) {
    await queue.retry(job, retries.join(';'), deps.config.TRANSLATOR_MAX_ATTEMPTS);
    summary.collected.retried += 1;
  } else {
    await queue.done(job, hash);
  }
}

/**
 * Which relations to fill on the target (those it has none of — all of them
 * for a new locale) and which linked documents have a version in `locale`.
 */
async function resolveLinks(
  strapi: StrapiApi,
  source: Doc,
  spec: TypeSpec,
  locale: string,
  target: Doc | null,
  svDraft: Doc | null,
): Promise<Links> {
  const fill = emptyRelations(target, spec);
  const found = new Map<string, Set<string>>();
  for (const [path, ids] of linkTargets(source, spec, fill, svDraft)) found.set(path, await strapi.existing(path, locale, ids));
  return { locale, fill, exists: (path, documentId) => found.get(path)?.has(documentId) ?? false };
}

// ---------------------------------------------------------------------------
// 2. submit

interface Prepared {
  job: Job;
  requests: Anthropic.Messages.BatchCreateParams.Request[];
  hash: string;
}

/** Read one job's source and build its requests; null when nothing is to be sent. */
async function prepareJob(
  deps: Deps,
  job: Job,
  system: string,
  locales: TargetLocale[],
): Promise<
  | { kind: 'send'; prepared: Prepared; units: Unit[] }
  | { kind: 'unchanged' | 'human_owned' | 'empty'; hash: string }
  | { kind: 'unpublished' | 'unsupported' }
> {
  const spec = TYPE_SPECS[job.contentType];
  if (!spec) return { kind: 'unsupported' };
  const source = await deps.strapi.getPublished(spec.path, job.documentId, SOURCE_LOCALE, sourcePopulate(spec));
  if (!source) return { kind: 'unpublished' };
  const hash = sourceHash(source, spec, locales);
  if (job.sourceHash === hash) return { kind: 'unchanged', hash };
  const units = extractUnits(source, spec);
  if (units.length === 0) return { kind: 'empty', hash };

  const requests: Anthropic.Messages.BatchCreateParams.Request[] = [];
  for (const locale of locales) {
    const versions = await deps.strapi.getVersions(spec.path, job.documentId, locale);
    if (isHumanOwned(versions)) {
      deps.logger.info({ event: 'locale_skipped', jobId: job.id, documentId: job.documentId, locale, reason: 'human_owned' }, 'locale left alone');
      continue;
    }
    requests.push(buildRequest(deps.config, system, job.documentId, locale, units));
  }
  if (requests.length === 0) return { kind: 'human_owned', hash };
  return { kind: 'send', prepared: { job, requests, hash }, units };
}

async function buildSystem(deps: Deps): Promise<{ system: string; terms: number }> {
  const terms = normaliseTerms([...BASE_TERMS, ...(await deps.strapi.listTerms())]);
  return { system: buildSystemPrompt(terms), terms: terms.length };
}

async function submit(deps: Deps, api: BatchApi, locales: TargetLocale[], summary: RunSummary): Promise<void> {
  const { config, queue, logger } = deps;
  const jobs = await queue.claim(
    config.TRANSLATOR_MAX_JOBS,
    deps.runId,
    config.TRANSLATOR_CLAIM_LEASE_MINUTES,
    config.TRANSLATOR_BATCH_LEASE_HOURS,
  );
  if (jobs.length === 0) {
    logger.info({ event: 'no_jobs' }, 'nothing to translate');
    return;
  }

  let system: string;
  try {
    const built = await buildSystem(deps);
    system = built.system;
    logger.info({ event: 'prompt_built', terms: built.terms, systemChars: system.length }, 'system prompt built');
  } catch (error) {
    for (const job of jobs) await queue.retry(job, `terms:${errorCode(error)}`, config.TRANSLATOR_MAX_ATTEMPTS);
    logger.error({ event: 'terms_failed', error: errorCode(error) }, 'could not build the term list');
    return;
  }

  const toSend: Prepared[] = [];
  for (const job of jobs) {
    const log = { jobId: job.id, documentId: job.documentId };
    try {
      const result = await prepareJob(deps, job, system, locales);
      switch (result.kind) {
        case 'send':
          toSend.push(result.prepared);
          break;
        case 'unchanged':
        case 'human_owned':
        case 'empty':
          await queue.done(job, result.hash);
          summary.submitted.unchanged += 1;
          logger.info({ event: 'job_skipped', ...log, reason: result.kind }, 'nothing to translate');
          break;
        case 'unpublished':
          await queue.cancel(job, 'source_unpublished');
          summary.submitted.cancelled += 1;
          break;
        case 'unsupported':
          await queue.fail(job, 'unsupported_type');
          break;
      }
    } catch (error) {
      logger.error({ event: 'prepare_failed', ...log, error: errorCode(error) }, 'could not prepare job');
      await queue.retry(job, errorCode(error), config.TRANSLATOR_MAX_ATTEMPTS);
    }
  }
  if (toSend.length === 0) return;

  const requests = toSend.flatMap((p) => p.requests);
  let batch: Anthropic.Messages.MessageBatch;
  try {
    batch = await api.messages.batches.create({ requests });
  } catch (error) {
    const code = `batch_create:${errorCode(error)}`;
    logger.error({ event: 'batch_create_failed', jobs: toSend.length, error: code }, 'batch not created');
    for (const p of toSend) await queue.retry(p.job, code, config.TRANSLATOR_MAX_ATTEMPTS);
    return;
  }

  const attached = new Set(await queue.attachBatch(toSend.map((p) => p.job), batch.id));
  // Not attached = asked for again while this run prepared it. Its results
  // will be ignored; clear the run's claim so the fresh request runs.
  for (const p of toSend) if (!attached.has(p.job.id)) await queue.release(p.job);
  summary.submitted = {
    ...summary.submitted,
    jobs: attached.size,
    requests: requests.length,
    batchId: batch.id,
  };
  logger.info(
    {
      event: 'batch_submitted',
      batchId: batch.id,
      jobs: toSend.map((p) => ({ jobId: p.job.id, documentId: p.job.documentId, attached: attached.has(p.job.id) })),
      requests: requests.length,
      model: config.TRANSLATOR_MODEL,
      locales,
    },
    'batch submitted',
  );
}

// ---------------------------------------------------------------------------
// dry run

async function dryRun(deps: Deps, locales: TargetLocale[]): Promise<void> {
  const { config, queue, logger } = deps;
  const inFlight = await queue.batchClaims();
  const jobs = await queue.peek(config.TRANSLATOR_MAX_JOBS, config.TRANSLATOR_CLAIM_LEASE_MINUTES, config.TRANSLATOR_BATCH_LEASE_HOURS);
  const { system, terms } = await buildSystem(deps);
  let requests = 0;
  let userChars = 0;
  for (const job of jobs) {
    const result = await prepareJob(deps, job, system, locales);
    if (result.kind === 'send') {
      requests += result.prepared.requests.length;
      for (const r of result.prepared.requests) {
        const content = r.params.messages[0].content;
        userChars += typeof content === 'string' ? content.length : 0;
      }
      logger.info(
        { event: 'dry_run_job', jobId: job.id, documentId: job.documentId, units: result.units.length, requests: result.prepared.requests.length },
        'would translate',
      );
    } else {
      logger.info({ event: 'dry_run_job', jobId: job.id, documentId: job.documentId, skip: result.kind }, 'would skip');
    }
  }
  logger.info(
    {
      event: 'dry_run_done',
      inFlightJobs: inFlight.length,
      jobs: jobs.length,
      requests,
      terms,
      systemChars: system.length,
      userChars,
      model: config.TRANSLATOR_MODEL,
      locales,
    },
    'dry run: nothing sent, nothing written',
  );
}
