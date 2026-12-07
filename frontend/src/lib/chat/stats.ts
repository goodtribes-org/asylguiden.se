/**
 * Anonymous chat statistics (#29): how many answers were refused, and how many
 * messages touched an emergency topic, per DAY and CATEGORY. Nothing else.
 *
 * No text, no locale, no country, no session, no IP, no time finer than a day.
 * "Anonymous" fails quietly when a counter is too fine-grained — an emergency hit
 * in a small language during one hour can point to one person — so the shape is
 * fixed here and the category is a closed vocabulary (beslutslogg #18).
 * Stored in the frontend's own database by `stats-db.ts`.
 */

export type ChatStatKind = "refusal" | "emergency_topic";

export type ChatStatRecorder = (kind: ChatStatKind, category: string) => void;

/**
 * A category as it may be stored: an API enum or one of our topic names.
 * Anything else becomes "other", so free text can never become a category.
 */
export function statCategory(value: string | null | undefined): string {
  if (!value) return "unknown";
  return /^[a-z][a-z0-9_]{0,39}$/.test(value) ? value : "other";
}

/** The UTC day a statistic is counted on, as YYYY-MM-DD. */
export function statDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}
