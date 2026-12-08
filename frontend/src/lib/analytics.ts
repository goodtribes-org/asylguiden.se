/**
 * Privacy-respecting usage statistics (#41, beslutslogg #21).
 *
 * What is counted, and nothing else:
 *  - guide_view   a guide page was opened           subject = guide documentId
 *  - step_view    a guide step scrolled into view   subject = guide documentId, detail = step key
 *  - search       a search was made (results page)  subject = ""
 *  - search_zero  ...and it found nothing           subject = life-area slug | "uncategorized" | "withheld"
 *
 * Each is ONE counter per ISO week, kind, locale, subject and detail — never a
 * row per visit. A table with a row per page view is a tracking dataset no matter
 * what its columns are called; a counter is not.
 *
 * Never stored, read or derived from: the search text itself, IP address, user
 * agent, cookies, the signed-in user, a session, or a time finer than a week.
 * The search text is looked at only in memory, to put the search in a
 * category, and only after `lib/pii.ts` has had a look first: a query with a
 * case number or personnummer in it is counted as "withheld", without category.
 *
 * Steps are counted per step ("step 4 is seen half as often as step 3"), never
 * as a journey: there is no sequence to reconstruct.
 *
 * A browser that sends Do-Not-Track or Global Privacy Control is not counted at
 * all, on either side (`privacySignal`, and the client beacon checks too).
 *
 * No imports outside this directory, so it runs unchanged under `node --test`.
 */

import { detectPii, normalizeDigits } from "./pii.ts";

export const USAGE_KINDS = ["guide_view", "step_view", "search", "search_zero"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** Kept in step with i18n/routing.ts (imported there via next-intl, which tests cannot load). */
export const USAGE_LOCALES = ["sv", "en", "ar", "fa", "ti", "so", "uk"] as const;

/** search_zero subject for a query with personal data in it: counted, never categorised. */
export const WITHHELD = "withheld";
/** search_zero subject when no life area matched. */
export const UNCATEGORIZED = "uncategorized";

export interface UsageRow {
  kind: UsageKind;
  locale: string;
  subject: string;
  detail: string;
}

/** Monday (UTC) of the ISO week `now` falls in, as YYYY-MM-DD. */
export function usageWeek(now: number): string {
  const d = new Date(now);
  const day = d.getUTCDay(); // 0 = Sunday
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((day + 6) % 7));
  return new Date(monday).toISOString().slice(0, 10);
}

export function isUsageLocale(value: unknown): value is (typeof USAGE_LOCALES)[number] {
  return typeof value === "string" && (USAGE_LOCALES as readonly string[]).includes(value);
}

/** Strapi documentId: what guides are identified by everywhere else (lib/saved-items.ts). */
export function isGuideId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{1,64}$/.test(value);
}

/**
 * A guide step key as editors write them ("boka-besok"). Stricter than what
 * Strapi accepts on purpose: the beacon is an open endpoint, and anything
 * that looks like text rather than a slug must not be stored.
 */
export function isStepKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value) &&
    detectPii(value).length === 0
  );
}

/** Life-area slug as stored: a slug, or nothing. */
function isSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
}

/** A minimal Headers-like view, so tests need no Request. */
export interface HeaderSource {
  get(name: string): string | null;
}

/**
 * True when the browser asked not to be tracked (Do-Not-Track, Global Privacy
 * Control) — or when the request is a Next.js prefetch, which nobody looked at.
 */
export function skipCounting(headers: HeaderSource): boolean {
  if (headers.get("dnt") === "1" || headers.get("sec-gpc") === "1") return true;
  if (headers.get("next-router-prefetch") === "1") return true;
  const purpose = headers.get("sec-purpose") ?? headers.get("purpose") ?? "";
  return purpose.includes("prefetch");
}

/**
 * A browser on another site posting to us (same check as the chat, #29).
 * Requests without an Origin are left alone; the route has a global cap.
 */
export function foreignOrigin(headers: HeaderSource): boolean {
  const origin = headers.get("origin");
  if (!origin) return false;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host !== host.split(",")[0].trim();
  } catch {
    return true;
  }
}

export interface LifeArea {
  slug: string;
  /** The area's name and its children's names, in the search's locale. */
  names: string[];
}

function words(text: string): string[] {
  return normalizeDigits(text).toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * The search_zero subject for a search that found nothing. The query is read
 * here, in memory, and never returned or stored.
 *
 *  1. Personal data in the query (#36's detector) → "withheld". Checked FIRST,
 *     so a query with a case number is never categorised, even by its filter.
 *  2. A life-area filter the reader chose → that area.
 *  3. A word in the query that starts with a word (4+ letters) of a life area's
 *     name in that locale — "arbetstillstånd" matches "Arbete" — → that area.
 *  4. Otherwise "uncategorized".
 *
 * Keyword matching undercounts by design: it only finds areas we already have
 * names for. That is the price of not storing the text (beslutslogg #21).
 */
export function zeroHitSubject(query: string, filter: string | undefined, areas: LifeArea[]): string {
  if (detectPii(query).length > 0) return WITHHELD;

  const known = areas.filter((a) => isSlug(a.slug));
  if (filter && known.some((a) => a.slug === filter)) return filter;

  const queryWords = words(query);
  for (const area of known) {
    const nameWords = area.names.flatMap(words).filter((w) => w.length >= 4);
    if (nameWords.some((nw) => queryWords.some((qw) => qw.startsWith(nw)))) return area.slug;
  }
  return UNCATEGORIZED;
}

/** Rows to count for one results-page search. Empty when there is nothing to count. */
export function searchRows(
  query: string,
  locale: string,
  totalHits: number,
  filter: string | undefined,
  areas: LifeArea[],
): UsageRow[] {
  if (!isUsageLocale(locale) || query.trim().length < 2) return [];
  const rows: UsageRow[] = [{ kind: "search", locale, subject: "", detail: "" }];
  if (totalHits === 0) {
    rows.push({ kind: "search_zero", locale, subject: zeroHitSubject(query, filter, areas), detail: "" });
  }
  return rows;
}

/** Most steps one beacon may report; a guide has far fewer. */
export const MAX_STEPS = 60;

/**
 * Rows from the guide-page beacon body `{ locale, guide, view?, steps? }`.
 * Returns null for anything malformed — the whole body is rejected, nothing is
 * partially counted. Unknown fields (a user id, say) are not an error, but
 * nothing outside this list is ever read.
 */
export function beaconRows(body: unknown): UsageRow[] | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { locale, guide, view, steps } = body as Record<string, unknown>;
  if (!isUsageLocale(locale) || !isGuideId(guide)) return null;
  if (view !== undefined && typeof view !== "boolean") return null;
  if (steps !== undefined && (!Array.isArray(steps) || steps.length > MAX_STEPS || !steps.every(isStepKey))) {
    return null;
  }

  const rows: UsageRow[] = [];
  if (view) rows.push({ kind: "guide_view", locale, subject: guide, detail: "" });
  for (const key of new Set((steps as string[] | undefined) ?? [])) {
    rows.push({ kind: "step_view", locale, subject: guide, detail: key });
  }
  return rows;
}
