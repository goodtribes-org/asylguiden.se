import axios from 'axios';
import { logger } from '../logger';
import { RateLimiter } from './rate-limiter';
import { USER_AGENT } from './user-agent';

/**
 * robots.txt fetching, caching and evaluation.
 *
 * Shared by the freshness monitor (#17) and the authority-page collectors
 * (#14) — one module, one fetch path, one identity. Building it twice would
 * mean two sets of rules and two crawl rates against the same authority.
 *
 * Deliberately small: this handles `User-agent`, `Disallow`, `Allow` and
 * `Crawl-delay`, which is the whole of what robots.txt says that matters here.
 * Path patterns follow RFC 9309, wildcards included. It is not a
 * general-purpose parser and does not try to be.
 */

interface RobotsRules {
  /** Path patterns that are disallowed for us (RFC 9309 `*` and `$`). */
  disallow: string[];
  /** Path patterns explicitly allowed, which override a shorter Disallow. */
  allow: string[];
  /** Seconds between requests, if the host asked for one. */
  crawlDelaySeconds?: number;
}

/** One entry per origin, for the lifetime of the process. */
const cache = new Map<string, RobotsRules>();
const limiters = new Map<string, RateLimiter>();

function originOf(url: string): string {
  return new URL(url).origin;
}

/**
 * The product token robots.txt groups are matched against.
 *
 * Matched on the token, not on the whole User-Agent string: that string starts
 * with "Mozilla/5.0", and a group for `User-agent: Mozilla` is not addressed to
 * us.
 */
export function productToken(userAgent = USER_AGENT): string {
  const match = /compatible;\s*([^/;\s]+)/i.exec(userAgent);
  return (match ? match[1] : userAgent).toLowerCase();
}

/**
 * Parse robots.txt, keeping the rules that apply to us.
 *
 * Grouping follows RFC 9309: consecutive `User-agent` lines open ONE group, and
 * the rules after them apply to every agent named. A group applies if one of
 * its agents is `*` or our product token. Rules from groups naming us win over
 * `*` — so a host that singles us out is honoured rather than overridden by
 * the wildcard — and several groups naming the same agent are combined.
 */
export function parseRobots(body: string, userAgent = USER_AGENT): RobotsRules {
  const token = productToken(userAgent);
  const wildcard: RobotsRules = { disallow: [], allow: [] };
  const specific: RobotsRules = { disallow: [], allow: [] };
  let specificSeen = false;

  let groupAgents: string[] = [];
  // True once the current group has had a rule line; the next User-agent line
  // then starts a new group instead of joining this one.
  let inRules = false;
  let applyTo: RobotsRules[] = [];

  const targetsFor = (agents: string[]): RobotsRules[] => {
    if (agents.includes(token)) {
      specificSeen = true;
      return [specific];
    }
    return agents.includes('*') ? [wildcard] : [];
  };

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (inRules) {
        groupAgents = [];
        inRules = false;
      }
      groupAgents.push(value.toLowerCase());
      applyTo = targetsFor(groupAgents);
      continue;
    }

    if (field !== 'disallow' && field !== 'allow' && field !== 'crawl-delay') continue;
    inRules = true;
    if (applyTo.length === 0) continue;

    for (const target of applyTo) {
      if (field === 'disallow' && value) target.disallow.push(value);
      else if (field === 'allow' && value) target.allow.push(value);
      else if (field === 'crawl-delay') {
        const seconds = Number(value);
        if (Number.isFinite(seconds) && seconds > 0) target.crawlDelaySeconds = seconds;
      }
    }
  }

  return specificSeen ? specific : wildcard;
}

/**
 * Compile a robots.txt path pattern (RFC 9309 section 2.2.3).
 *
 * `*` matches any sequence of characters, a trailing `$` anchors the end, and
 * everything else is literal and matched from the start of the path. Authority
 * sites rely on the wildcards — Migrationsverket's rule for any path containing
 * `/flikar/`, Sitevision's `/*.html.printable` and `/*;jsessionid=*` — so a
 * prefix-only match would quietly fetch pages the host asked us not to.
 */
function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}${anchored ? '$' : ''}`);
}

export function matchesRule(pattern: string, path: string): boolean {
  return patternToRegExp(pattern).test(path);
}

/**
 * Whether a path (pathname + search) may be fetched under these rules.
 *
 * Longest matching rule wins, and an equally long `Allow` beats `Disallow` —
 * the standard precedence. Length is the pattern's own length, as RFC 9309
 * specifies.
 */
export function isPathAllowed(rules: RobotsRules, path: string): boolean {
  const longest = (patterns: string[]) =>
    patterns
      .filter((p) => matchesRule(p, path))
      .reduce((max, p) => Math.max(max, p.length), -1);

  const disallowed = longest(rules.disallow);
  if (disallowed < 0) return true;

  return longest(rules.allow) >= disallowed;
}

/**
 * Fetch and cache robots.txt for a URL's origin.
 *
 * Fetched once per origin, not once per page — a run that checks forty pages on
 * one authority must not request its robots.txt forty times.
 *
 * A robots.txt that cannot be fetched is treated as "no restrictions", which is
 * the conventional reading: a 404 means the host published no rules. A network
 * failure is logged, because silently treating an outage as permission is the
 * one case where this default is wrong.
 */
export async function getRobots(url: string): Promise<RobotsRules> {
  const origin = originOf(url);
  const cached = cache.get(origin);
  if (cached) return cached;

  let rules: RobotsRules = { disallow: [], allow: [] };

  try {
    const response = await axios.get<string>(`${origin}/robots.txt`, {
      timeout: 15_000,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain' },
      // Any status is a valid answer here; 404 simply means no rules.
      validateStatus: () => true,
      responseType: 'text',
    });

    if (response.status === 200 && typeof response.data === 'string') {
      rules = parseRobots(response.data);
    } else if (response.status !== 404) {
      logger.warn({ origin, status: response.status }, 'robots.txt not readable, assuming no rules');
    }
  } catch (err) {
    logger.warn({ origin, err }, 'robots.txt fetch failed, assuming no rules');
  }

  cache.set(origin, rules);
  return rules;
}

/**
 * Whether we may fetch this URL. Matched against path and query string, so a
 * rule on `?print=1` or `;jsessionid=` applies as written.
 */
export async function isAllowed(url: string): Promise<boolean> {
  const rules = await getRobots(url);
  const { pathname, search } = new URL(url);
  return isPathAllowed(rules, `${pathname}${search}`);
}

/**
 * A rate limiter for this origin, honouring `Crawl-delay` when the host set one.
 *
 * Defaults to one request every 2 seconds — slower than any collector needs and
 * well below anything that would read as scraping.
 */
export async function limiterFor(url: string, defaultDelaySeconds = 2): Promise<RateLimiter> {
  const origin = originOf(url);
  const existing = limiters.get(origin);
  if (existing) return existing;

  const rules = await getRobots(url);
  const delay = rules.crawlDelaySeconds ?? defaultDelaySeconds;
  const limiter = new RateLimiter(1, Math.round(delay * 1000));
  limiters.set(origin, limiter);
  return limiter;
}

/** Test seam — the caches are process-lifetime by design. */
export function __resetRobotsCache(): void {
  cache.clear();
  limiters.clear();
}
