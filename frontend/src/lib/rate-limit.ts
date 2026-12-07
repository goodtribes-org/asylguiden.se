/**
 * Keyed token buckets for INCOMING requests (#29).
 *
 * The collector's `utils/rate-limiter.ts` paces our own outgoing calls with one
 * bucket; an incoming limit needs one bucket per caller (per session, per IP),
 * so this keeps a map of them. A bucket that has refilled to capacity holds no
 * information, so it is dropped — the map only holds callers that are actually
 * spending.
 *
 * State lives in this process only. With N frontend replicas a caller gets up
 * to N times the limit, and a restart forgets every bucket. That is accepted
 * (beslutslogg #18): shared state would mean Redis, which is a new service.
 * No imports, so it runs unchanged under `node --test`.
 */

export interface BucketOptions {
  /** Requests allowed in a burst — the bucket's size. */
  capacity: number;
  /** Tokens added back per second. */
  refillPerSecond: number;
  /** Upper bound on tracked keys; the least recently used are evicted past it. */
  maxKeys?: number;
}

export interface TakeResult {
  allowed: boolean;
  /** Whole seconds until one token is available again; 0 when allowed. */
  retryAfterSec: number;
}

export interface KeyedLimiter {
  /** Would `take` succeed? Does not spend anything. */
  peek(key: string, now?: number): TakeResult;
  /** Spend one token if there is one. */
  take(key: string, now?: number): TakeResult;
  /** Number of keys currently tracked (for tests). */
  size(): number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export function createKeyedLimiter({ capacity, refillPerSecond, maxKeys = 50_000 }: BucketOptions): KeyedLimiter {
  const buckets = new Map<string, Bucket>();

  function current(key: string, now: number): Bucket {
    const b = buckets.get(key);
    if (!b) return { tokens: capacity, updatedAt: now };
    const elapsed = Math.max(0, now - b.updatedAt) / 1000;
    return { tokens: Math.min(capacity, b.tokens + elapsed * refillPerSecond), updatedAt: now };
  }

  function result(tokens: number): TakeResult {
    if (tokens >= 1) return { allowed: true, retryAfterSec: 0 };
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((1 - tokens) / refillPerSecond)) };
  }

  function store(key: string, b: Bucket) {
    buckets.delete(key); // re-insert: Map order is then least recently used first
    if (b.tokens >= capacity) return;
    buckets.set(key, b);
    if (buckets.size > maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
  }

  return {
    peek(key, now = Date.now()) {
      return result(current(key, now).tokens);
    },
    take(key, now = Date.now()) {
      const b = current(key, now);
      const r = result(b.tokens);
      if (r.allowed) b.tokens -= 1;
      store(key, b);
      return r;
    },
    size() {
      return buckets.size;
    },
  };
}
