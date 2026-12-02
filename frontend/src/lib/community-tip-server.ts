import { createHmac } from "node:crypto";

/**
 * Server-side helpers for community tip submission (#35) and reports (#36).
 * Never import from a client component.
 */

export const STRAPI_URL = process.env.NEXT_PUBLIC_STRAPI_URL || "http://localhost:1337";

/**
 * A token scoped to `community-tip.create` + `community-tip.report` only, when
 * one is configured; the general server token otherwise. Neither ever reaches
 * the browser.
 */
export function communityTipToken(): string | undefined {
  return process.env.STRAPI_COMMUNITY_TIP_TOKEN || process.env.STRAPI_API_TOKEN;
}

/**
 * The id stored with a tip in Strapi: a keyed one-way hash of the NextAuth user
 * id, not the id itself.
 *
 * The raw id would let anyone with Strapi admin join a tip to the frontend's
 * user table and its e-mail address — a named person in an asylum process
 * criticising an authority. The pseudonym still lets a moderator see that one
 * person sent many tips. It cannot be reversed without the auth secret, and
 * once the account is deleted there is no id left to recompute it from.
 *
 * Returns null when no secret is configured: better to refuse submissions than
 * to store something guessable.
 */
export function contributorPseudonym(userId: string): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const digest = createHmac("sha256", secret).update(`community-tip:${userId}`).digest("hex");
  return `u_${digest.slice(0, 32)}`;
}

/**
 * A deliberately simple in-memory limit: at most `max` submissions per key per
 * window, per frontend process. Not a defence against a distributed attacker —
 * the moderation queue is — but it stops one signed-in account from flooding
 * the queue, without new infrastructure.
 */
export function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();

  return function allow(key: string, now = Date.now()): boolean {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);

    // Keep the map from growing without bound across many users.
    if (hits.size > 10_000) {
      for (const [k, times] of hits) {
        if (times.every((t) => now - t >= windowMs)) hits.delete(k);
      }
    }
    return true;
  };
}
