/**
 * How many days a human verification stays fresh, per content type (#17).
 *
 * Read from the environment with a code default, so a threshold can change
 * without a release. 0 means the type is not part of the staleness check at
 * all — neither `stale` nor `never-verified` is raised for it.
 *
 * Only the guide value is a decision (#17 proposed 90 days for process
 * guides). The others are PLACEHOLDERS until there is a product decision:
 * concepts change slowly (365), authority contact details quickly (90), and
 * articles are mostly collector statistics with no human verification, so
 * they are left out (0).
 */
export const THRESHOLD_ENV: Record<string, string> = {
  "api::guide.guide": "FRESHNESS_MAX_AGE_DAYS_GUIDE",
  "api::authority.authority": "FRESHNESS_MAX_AGE_DAYS_AUTHORITY",
  "api::concept.concept": "FRESHNESS_MAX_AGE_DAYS_CONCEPT",
  "api::article.article": "FRESHNESS_MAX_AGE_DAYS_ARTICLE",
};

export const THRESHOLD_DEFAULTS: Record<string, number> = {
  "api::guide.guide": 90,
  "api::authority.authority": 90, // placeholder
  "api::concept.concept": 365, // placeholder
  "api::article.article": 0, // placeholder: not checked
};

/** Days, or 0 for "not checked". An unparseable value falls back to the default. */
export function maxAgeDays(uid: string, env: NodeJS.ProcessEnv = process.env): number {
  const fallback = THRESHOLD_DEFAULTS[uid] ?? 0;
  const name = THRESHOLD_ENV[uid];
  const raw = name ? env[name] : undefined;
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}
