/**
 * Fixed-window rate limiter keyed per caller (per token).
 *
 * `collector/src/utils/rate-limiter.ts` is one global bucket that *waits* — right
 * for outgoing calls to a third-party API. Incoming requests must not wait; they
 * get a 429 with Retry-After, and each token has its own window so one consumer
 * cannot exhaust another's budget.
 *
 * State is in process memory. With N replicas the effective limit is N x max.
 * That is a deliberate choice for a single-replica internal service; shared state
 * (e.g. Redis) would be a new service and needs its own approval.
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Whole seconds until the caller's window resets (for Retry-After). */
  retryAfterSec: number;
}

interface Window {
  start: number;
  count: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  hit(key: string): RateLimitResult {
    const now = this.now();
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    const retryAfterSec = Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000));
    if (w.count >= this.max) {
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    w.count++;
    return { allowed: true, remaining: this.max - w.count, retryAfterSec };
  }

  /** Drop expired windows so the map cannot grow without bound. */
  sweep(): void {
    const now = this.now();
    for (const [key, w] of this.windows) {
      if (now - w.start >= this.windowMs) this.windows.delete(key);
    }
  }
}
