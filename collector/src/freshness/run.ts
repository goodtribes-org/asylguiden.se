import axios, { type AxiosInstance } from 'axios';
import { logger } from '../logger';
import { strapiClient } from '../strapi/client';
import type { FreshnessSource, SourceOutcome, SourceResultPayload } from '../strapi/types';
import { ScrapeError } from '../utils/errors';
import { isAllowed, limiterFor } from '../utils/robots';
import { withRetry } from '../utils/retry';
import { USER_AGENT } from '../utils/user-agent';
import { classifySource, monitorableUrl } from './classify';
import { hasMeaningfulChange, normalizeHtml } from './normalize';
import { sourcesResponseSchema } from './schema';

/**
 * The freshness monitor (#17): check every source URL our content cites and
 * report what changed.
 *
 *  1. Ask Strapi for the sources — deduplicated there, Swedish rows only, so a
 *     page cited in seven locales is fetched once, not seven times.
 *  2. Per URL: classify it. Dataset APIs and unusable URLs are reported as
 *     `excluded` with the reason and never fetched. Web pages are fetched
 *     through the one shared fetch path (robots.txt, per-host rate limit,
 *     identifiable user agent), normalised and compared with the stored text.
 *  3. Ask Strapi to recompute staleness ("not verified for N days").
 *
 * Strapi decides what to flag; this job only reports. It never writes
 * `lastVerifiedAt` or `verified` — nothing it sends can.
 *
 * Logs URL, status, outcome and a hash prefix — never page text.
 */

const SOURCES_PATH = '/api/review-items/sources';
const RESULT_PATH = '/api/review-items/source-result';
const STALENESS_PATH = '/api/review-items/recompute-staleness';

/** Kept in step with MAX_TEXT in backend/src/review/sources.ts. */
export const MAX_TEXT = 200_000;

const FETCH_TIMEOUT_MS = 20_000;

/** What fetching one page produced, before comparison. */
export type FetchResult =
  | { ok: true; httpStatus: number; text: string; hash: string }
  | { ok: false; outcome: 'unreachable' | 'disallowed' | 'excluded'; reason: string; httpStatus?: number };

export interface FreshnessDeps {
  strapi: Pick<AxiosInstance, 'get' | 'post'>;
  fetchPage: (url: string) => Promise<FetchResult>;
}

class TransientHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/**
 * Fetch one page the way every outbound request from this project is made.
 * Network errors, timeouts and 5xx are retried; 404/410 and other non-2xx are
 * not — a missing page does not come back by asking again.
 */
export async function fetchPage(url: string): Promise<FetchResult> {
  if (!(await isAllowed(url))) {
    return { ok: false, outcome: 'disallowed', reason: 'disallowed by robots.txt' };
  }
  const limiter = await limiterFor(url);

  try {
    const response = await withRetry(
      async () => {
        await limiter.acquire();
        const res = await axios.get<string>(url, {
          timeout: FETCH_TIMEOUT_MS,
          headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
          responseType: 'text',
          maxRedirects: 5,
          validateStatus: () => true,
        });
        if (res.status >= 500) throw new TransientHttpError(res.status);
        return res;
      },
      `freshness ${url}`,
    );

    if (response.status !== 200) {
      return {
        ok: false,
        outcome: 'unreachable',
        reason: `HTTP ${response.status}`,
        httpStatus: response.status,
      };
    }
    if (typeof response.data !== 'string') {
      return { ok: false, outcome: 'unreachable', reason: 'response was not text', httpStatus: 200 };
    }

    const { text, hash } = normalizeHtml(response.data);
    if (text.length === 0) {
      // A page whose content is rendered by script normalises to nothing.
      // Comparing "" with "" forever would report it as watched when it is not.
      return {
        ok: false,
        outcome: 'excluded',
        reason: 'no text in the static HTML (rendered by script?)',
        httpStatus: 200,
      };
    }
    return { ok: true, httpStatus: 200, text: text.slice(0, MAX_TEXT), hash };
  } catch (err) {
    if (err instanceof TransientHttpError) {
      return { ok: false, outcome: 'unreachable', reason: err.message, httpStatus: err.status };
    }
    const code = (err as { code?: string }).code;
    return {
      ok: false,
      outcome: 'unreachable',
      reason: code === 'ECONNABORTED' ? 'timeout' : `network error${code ? ` ${code}` : ''}`,
    };
  }
}

/**
 * Compare a fetched page with the stored baseline.
 *
 * `unchanged` covers edits below the change threshold too; Strapi then keeps
 * the old baseline, so small edits cannot creep past the threshold one night
 * at a time.
 */
export function compare(stored: FreshnessSource, current: { text: string; hash: string }): SourceOutcome {
  if (stored.text === null) return 'first-seen';
  if (stored.hash === current.hash) return 'unchanged';
  return hasMeaningfulChange(stored.text, current.text) ? 'changed' : 'unchanged';
}

/**
 * Strapi calls with errors reduced to method, path and status. An axios error
 * carries the request config — the API token header included — and must not
 * reach the log.
 */
async function call<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const status = (err as { response?: { status?: number } }).response?.status;
    throw new Error(`Strapi ${label} failed${status ? ` with HTTP ${status}` : ''}`);
  }
}

export interface FreshnessSummary {
  sources: number;
  byOutcome: Record<string, number>;
  byKind: Record<string, number>;
}

export async function runFreshness(
  deps: FreshnessDeps = { strapi: strapiClient, fetchPage },
): Promise<FreshnessSummary> {
  const response = await call(`GET ${SOURCES_PATH}`, () => deps.strapi.get(SOURCES_PATH));
  const { data: sources } = sourcesResponseSchema.parse(response.data);

  const byOutcome: Record<string, number> = {};
  const byKind: Record<string, number> = {};
  // Two stored URLs that differ only in our synthetic dedup parameters are
  // one page to the host: fetch it once.
  const fetched = new Map<string, Promise<FetchResult>>();
  const seen = new Set<string>();
  let htmlPages = 0;
  let htmlUnreachable = 0;

  for (const source of sources) {
    if (seen.has(source.url)) continue;
    seen.add(source.url);

    const { kind, reason } = classifySource(source.url);
    byKind[kind] = (byKind[kind] ?? 0) + 1;

    let payload: SourceResultPayload;
    if (kind !== 'html-page') {
      payload = { url: source.url, kind, outcome: 'excluded', reason };
    } else {
      htmlPages += 1;
      const target = monitorableUrl(source.url);
      let pending = fetched.get(target);
      if (!pending) {
        pending = deps.fetchPage(target);
        fetched.set(target, pending);
      }
      const result = await pending;
      if (result.ok) {
        const outcome = compare(source, result);
        payload = {
          url: source.url,
          kind,
          outcome,
          reason: outcome === 'changed' ? 'main content changed' : 'fetched',
          httpStatus: result.httpStatus,
          hash: result.hash,
          text: result.text,
        };
      } else {
        if (result.outcome === 'unreachable') htmlUnreachable += 1;
        payload = {
          url: source.url,
          kind,
          outcome: result.outcome,
          reason: result.reason,
          ...(result.httpStatus !== undefined ? { httpStatus: result.httpStatus } : {}),
        };
      }
    }

    byOutcome[payload.outcome] = (byOutcome[payload.outcome] ?? 0) + 1;
    logger.info(
      {
        url: source.url,
        kind,
        outcome: payload.outcome,
        httpStatus: payload.httpStatus,
        hash: payload.hash?.slice(0, 12),
      },
      'Source checked',
    );
    await call(`POST ${RESULT_PATH}`, () => deps.strapi.post(RESULT_PATH, { data: payload }));
  }

  // Staleness does not depend on the network, so it runs even when every
  // page was unreachable.
  const staleness = await call(`POST ${STALENESS_PATH}`, () => deps.strapi.post(STALENESS_PATH, {}));

  const summary: FreshnessSummary = { sources: seen.size, byOutcome, byKind };
  logger.info(
    { event: 'freshness_run', ...summary, staleness: (staleness.data as { data?: unknown })?.data },
    'Freshness check finished',
  );

  if (htmlPages > 0 && htmlUnreachable === htmlPages) {
    // Every page failing at once is far more likely our network than every
    // authority going down together. Fail the run so collector-run shows it.
    throw new ScrapeError('every monitored page was unreachable', { htmlPages });
  }

  return summary;
}
