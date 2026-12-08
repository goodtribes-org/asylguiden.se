import axios from 'axios';
import { isAllowed, limiterFor } from './robots';
import { withRetry } from './retry';
import { USER_AGENT } from './user-agent';

/**
 * The one way this project fetches a web page from an authority's site.
 *
 * Used by the freshness monitor (#17) and the guide collectors (#14), so both
 * obey the same robots.txt rules (wildcards included), share one per-host rate
 * limit (`Crawl-delay`, else one request every 2 s) and present the same
 * identifiable user agent. A second copy of this would mean two crawl rates
 * against the same authority.
 *
 * Network errors, timeouts and 5xx are retried; 404/410 and other non-2xx are
 * not — a missing page does not come back by asking again.
 *
 * Returns the raw HTML; what to do with it is the caller's business. Logs
 * nothing, so no caller can end up logging page text through it.
 */

const FETCH_TIMEOUT_MS = 20_000;

export type FetchHtmlResult =
  | { ok: true; httpStatus: number; html: string }
  | { ok: false; outcome: 'unreachable' | 'disallowed'; reason: string; httpStatus?: number };

class TransientHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export async function fetchHtml(url: string): Promise<FetchHtmlResult> {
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
      `fetch ${url}`,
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
    return { ok: true, httpStatus: 200, html: response.data };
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
