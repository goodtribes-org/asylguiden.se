import { createKeyedLimiter, type BucketOptions, type KeyedLimiter } from "../rate-limit.ts";

/**
 * Abuse protection for /api/chat (#29): who may call, how often, and how many
 * tokens one conversation may spend. Decision: beslutslogg #18.
 *
 * Three limits, because the people this site is for often share a network
 * address (asylum housing, libraries, mobile CGNAT) — a strict per-IP limit
 * would shut out a whole building:
 *   - per SESSION (a random, HttpOnly, browser-session cookie): the tight limit
 *     on normal use;
 *   - per IP: generous, only against obvious scripting;
 *   - per IP for requests WITHOUT a session cookie: a real browser sends the
 *     cookie from its second request on, so many cookieless requests from one
 *     address are a script, not a household. Tighter than the IP limit.
 *
 * A block is always a temporary 429 with Retry-After, never a silent 403: no one
 * should conclude the service has shut them out for good. The only 403 is for a
 * browser posting from ANOTHER site's page (Origin mismatch) — that is someone
 * embedding our endpoint as a free LLM, not a reader.
 *
 * Everything here is in this process's memory: nothing is written anywhere,
 * nothing is logged, and keys (IP, session id) are dropped once their bucket has
 * refilled. With N replicas the limits are N times as generous; a restart
 * forgets them. Accepted — shared state means Redis, a new service.
 */

/** Tight: about four questions a minute after a burst of eight. */
export const SESSION_LIMIT: BucketOptions = { capacity: 8, refillPerSecond: 1 / 15 };
/** Generous: thirty a minute per address, after a burst of sixty. */
export const IP_LIMIT: BucketOptions = { capacity: 60, refillPerSecond: 1 / 2 };
/** Cookieless requests per address: six a minute after a burst of twenty. */
export const NEW_SESSION_LIMIT: BucketOptions = { capacity: 20, refillPerSecond: 1 / 10 };

/** Default per-conversation budget, in budget tokens (see `budgetTokens`). */
export const DEFAULT_CONVERSATION_BUDGET = 150_000;
/** A conversation idle this long is forgotten (and its budget with it). */
export const BUDGET_IDLE_MS = 6 * 60 * 60 * 1000;

export const SESSION_COOKIE = "chat_sid";
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** CHAT_CONVERSATION_TOKEN_BUDGET, or the default. */
export function conversationBudget(): number {
  const n = Number(process.env.CHAT_CONVERSATION_TOKEN_BUDGET);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_CONVERSATION_BUDGET;
}

/**
 * The client address. Traefik overwrites X-Forwarded-For from untrusted
 * clients, so the first entry is the address Traefik saw.
 */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function readSessionId(request: Request): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  for (const part of cookies.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const value = rest.join("=");
      return SESSION_ID.test(value) ? value : null;
    }
  }
  return null;
}

/**
 * A browser on another site posting to us. Requests with no Origin (curl,
 * server-to-server) are left to the rate limits; this only catches pages that
 * embed the endpoint.
 */
function foreignOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host !== host.split(",")[0].trim();
  } catch {
    return true;
  }
}

/**
 * Usage from one API response, weighted roughly like the bill: uncached input,
 * cache writes and output count fully; cache READS cost a tenth, so they count a
 * tenth — otherwise the cached system prompt (and #26's tool list) would eat
 * the budget without costing much. Counted on actual usage, never on message
 * count: a refusal before any output costs nothing, one mid-answer costs what
 * was streamed (#29 finding C).
 */
export function budgetTokens(usage: {
  inputTokens?: number;
  outputTokens?: number;
  cacheCreationInputTokens?: number | null;
  cacheReadInputTokens?: number | null;
}): number {
  return (
    (usage.inputTokens ?? 0) +
    (usage.outputTokens ?? 0) +
    (usage.cacheCreationInputTokens ?? 0) +
    Math.ceil((usage.cacheReadInputTokens ?? 0) / 10)
  );
}

export type Admission =
  | { ok: true; sessionId: string; newSession: boolean }
  | {
      ok: false;
      status: 403 | 429;
      code: "forbidden_origin" | "rate_limited";
      retryAfterSec?: number;
      /** Which limit hit — for the metadata log. */
      limit: "origin" | "session" | "ip" | "new_session";
      sessionId?: string;
      newSession?: boolean;
    };

export interface ChatProtection {
  /** Before the body is read: origin and rate limits. Spends one token per limit when admitted. */
  admit(request: Request, now?: number): Admission;
  /** Budget tokens left for this conversation (never below 0). */
  remaining(conversationKey: string, now?: number): number;
  /** Add one response's usage; returns what is left. */
  charge(conversationKey: string, tokens: number, now?: number): number;
  /** The Set-Cookie value for a new session. */
  sessionCookie(sessionId: string, request: Request): string;
}

export interface ProtectionOptions {
  session?: BucketOptions;
  ip?: BucketOptions;
  newSession?: BucketOptions;
  budget?: () => number;
  newId?: () => string;
  maxConversations?: number;
}

export function createChatProtection(opts: ProtectionOptions = {}): ChatProtection {
  const session: KeyedLimiter = createKeyedLimiter(opts.session ?? SESSION_LIMIT);
  const ip: KeyedLimiter = createKeyedLimiter(opts.ip ?? IP_LIMIT);
  const anon: KeyedLimiter = createKeyedLimiter(opts.newSession ?? NEW_SESSION_LIMIT);
  const budget = opts.budget ?? conversationBudget;
  const newId = opts.newId ?? (() => crypto.randomUUID());
  const maxConversations = opts.maxConversations ?? 50_000;
  const spent = new Map<string, { used: number; seenAt: number }>();

  function used(key: string, now: number): number {
    const entry = spent.get(key);
    if (!entry) return 0;
    if (now - entry.seenAt > BUDGET_IDLE_MS) {
      spent.delete(key);
      return 0;
    }
    return entry.used;
  }

  return {
    admit(request, now = Date.now()) {
      if (foreignOrigin(request)) {
        return { ok: false, status: 403, code: "forbidden_origin", limit: "origin" };
      }
      const existing = readSessionId(request);
      const sessionId = existing ?? newId();
      const newSession = existing === null;
      const addr = clientIp(request);

      // Check every limit first and spend only when all pass, so a request
      // refused by one limit does not drain the others.
      const checks: [KeyedLimiter, string, "session" | "ip" | "new_session"][] = [
        [ip, addr, "ip"],
        newSession ? [anon, addr, "new_session"] : [session, sessionId, "session"],
      ];
      for (const [limiter, key, limit] of checks) {
        const r = limiter.peek(key, now);
        if (!r.allowed) {
          return { ok: false, status: 429, code: "rate_limited", retryAfterSec: r.retryAfterSec, limit, sessionId, newSession };
        }
      }
      for (const [limiter, key] of checks) limiter.take(key, now);
      // A new session's first request also counts against its own bucket.
      if (newSession) session.take(sessionId, now);
      return { ok: true, sessionId, newSession };
    },

    remaining(key, now = Date.now()) {
      return Math.max(0, budget() - used(key, now));
    },

    charge(key, tokens, now = Date.now()) {
      const total = used(key, now) + Math.max(0, tokens);
      spent.delete(key);
      spent.set(key, { used: total, seenAt: now });
      if (spent.size > maxConversations) {
        const oldest = spent.keys().next().value;
        if (oldest !== undefined) spent.delete(oldest);
      }
      return Math.max(0, budget() - total);
    },

    sessionCookie(sessionId, request) {
      const https =
        request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" ||
        new URL(request.url).protocol === "https:";
      // No Max-Age: a browser-session cookie, gone when the browser closes.
      // Path-scoped so it is sent only to the chat endpoint.
      return `${SESSION_COOKIE}=${sessionId}; Path=/api/chat; HttpOnly; SameSite=Strict${https ? "; Secure" : ""}`;
    },
  };
}
