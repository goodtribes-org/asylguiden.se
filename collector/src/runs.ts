import { ZodError } from 'zod';
import { logger } from './logger';
import { strapiClient } from './strapi/client';
import type { StrapiListResponse } from './strapi/types';
import { ScrapeError } from './utils/errors';

/**
 * Run tracking (#39): one `collector_run` log line per collector run, and the
 * same facts written to Strapi's `collector-run` type, one row per
 * (collector, country).
 *
 * The row is the point. CronJobs are stateless and keep only the last three
 * failed jobs, and a collector that never starts logs nothing at all — so
 * "has SCB run in the last two weeks?" cannot be answered from logs. It can be
 * answered from `lastSuccessAt`.
 *
 * Field names match the chat and MCP logs (`event`, `collector`, `country`,
 * `latencyMs`, `outcome`), so one query works across services.
 */

export type FailureKind = 'validation' | 'scrape' | 'error';

/** The same classification `failureDetail` logs as `kind`. */
export function failureKind(err: unknown): FailureKind {
  if (err instanceof ZodError) return 'validation';
  if (err instanceof ScrapeError) return 'scrape';
  return 'error';
}

// Articles written during the current run. Runs are sequential (one per
// CronJob process, or one after another in runAll), so a module counter is
// enough; trackRun() resets it.
let written = { created: 0, updated: 0 };

/** Called by upsertArticle for every successful write. */
export function countWrite(kind: 'created' | 'updated'): void {
  written[kind] += 1;
}

export interface RunResult {
  collector: string;
  /** ISO-2 code; null for a global (EU-level) source. */
  country: string | null;
  outcome: 'success' | 'failure';
  failureKind?: FailureKind;
  created: number;
  updated: number;
  latencyMs: number;
}

/**
 * Time one collector run, log it and record it. The collector's own error is
 * re-thrown unchanged, so callers keep their existing handling; a failure to
 * record never replaces or hides it.
 */
export async function trackRun(
  collector: string,
  country: string | null,
  run: () => Promise<void>,
): Promise<void> {
  written = { created: 0, updated: 0 };
  const started = Date.now();
  let error: unknown;
  let failed = false;
  try {
    await run();
  } catch (err) {
    failed = true;
    error = err;
  }

  const result: RunResult = {
    collector,
    country,
    outcome: failed ? 'failure' : 'success',
    ...(failed ? { failureKind: failureKind(error) } : {}),
    ...written,
    latencyMs: Date.now() - started,
  };
  logRun(result);
  await recordRun(result, new Date(started + result.latencyMs));

  if (failed) throw error;
}

export function logRun(result: RunResult): void {
  const line = { event: 'collector_run', ...result };
  if (result.outcome === 'failure') logger.warn(line, 'Collector run recorded');
  else logger.info(line, 'Collector run recorded');
}

const RUNS_PATH = '/api/collector-runs';

interface CollectorRunRow {
  documentId: string;
  consecutiveFailures?: number | null;
}

export function runKey(collector: string, country: string | null): string {
  return `${collector}:${country ?? 'global'}`;
}

/** The fields written for a run. Exported for tests. */
export function runFields(result: RunResult, at: Date, previousFailures: number): Record<string, unknown> {
  const iso = at.toISOString();
  const base = {
    key: runKey(result.collector, result.country),
    collector: result.collector,
    country: result.country ?? '',
    lastRunAt: iso,
    lastOutcome: result.outcome,
    lastLatencyMs: result.latencyMs,
  };
  if (result.outcome === 'success') {
    return {
      ...base,
      lastSuccessAt: iso,
      consecutiveFailures: 0,
      lastCreated: result.created,
      lastUpdated: result.updated,
    };
  }
  return {
    ...base,
    lastFailureAt: iso,
    lastFailureKind: result.failureKind,
    consecutiveFailures: previousFailures + 1,
  };
}

/**
 * Upsert the run's row. Best effort: a Strapi that is down is usually why the
 * run failed in the first place, and the log line above already says so.
 * Logged by status only — an axios error carries the request, token header
 * included.
 */
async function recordRun(result: RunResult, at: Date): Promise<void> {
  try {
    const key = runKey(result.collector, result.country);
    const found = await strapiClient.get<StrapiListResponse<CollectorRunRow>>(RUNS_PATH, {
      params: { 'filters[key][$eq]': key, 'pagination[pageSize]': 1 },
    });
    const existing = found.data.data[0];
    const data = runFields(result, at, existing?.consecutiveFailures ?? 0);
    if (existing) await strapiClient.put(`${RUNS_PATH}/${existing.documentId}`, { data });
    else await strapiClient.post(RUNS_PATH, { data });
  } catch (err) {
    const status = (err as { response?: { status?: number } }).response?.status;
    logger.warn(
      {
        event: 'collector_run_record_failed',
        collector: result.collector,
        country: result.country,
        status: status ?? null,
      },
      'Could not record collector run in Strapi',
    );
  }
}
