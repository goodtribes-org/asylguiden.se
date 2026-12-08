/**
 * Structured experience reports (#37): the fixed answer lists and the rules
 * that turn individual reports into something safe to show.
 *
 * No imports, so it runs in the browser (the form's options), on the server
 * (aggregation) and under `node --test` unchanged.
 *
 * The rules, and why:
 *  - Nothing is shown for a step below MIN_REPORTS reports, and every number
 *    shown carries its count — "2–4 weeks" from three people is an anecdote,
 *    not data (#37 finding A).
 *  - The SAME minimum applies to every breakdown that is shown, not only to the
 *    total (#37 outline, finding 2). A per-office figure appears only when that
 *    office has MIN_REPORTS reports, and only when the offices left out also add
 *    up to zero or at least MIN_REPORTS — otherwise the step total minus the
 *    shown offices would give the small cell away by subtraction.
 *  - Only the last WINDOW_MONTHS months count: an old figure next to an
 *    official one is worse than none.
 *  - Durations are a fixed list of ranges, never parsed from the guide's own
 *    `estimatedTime` text, which is localized prose (#37 finding C).
 *  - Free text never reaches this module.
 */

export const DURATION_BUCKETS = ["under1w", "1to2w", "2to4w", "1to3m", "3to6m", "6to12m", "over12m"] as const;
export const INTERPRETER_ANSWERS = ["yes", "no", "unknown"] as const;
export const ACCURACY_ANSWERS = ["yes", "partly", "no"] as const;

export type DurationBucket = (typeof DURATION_BUCKETS)[number];
export type InterpreterAnswer = (typeof INTERPRETER_ANSWERS)[number];
export type AccuracyAnswer = (typeof ACCURACY_ANSWERS)[number];

/** Smallest number of reports behind anything that is shown. */
export const MIN_REPORTS = 10;
/** Reports older than this many calendar months (counting this one) are ignored. */
export const WINDOW_MONTHS = 12;
/** "Did not match" reports on one step that flag the guide for review (#17). */
export const REVIEW_FLAG_MIN = 5;
/** Longest office city accepted; real values come from Strapi's office list. */
export const OFFICE_CITY_MAX = 100;

export function isDurationBucket(value: unknown): value is DurationBucket {
  return typeof value === "string" && (DURATION_BUCKETS as readonly string[]).includes(value);
}

export function isInterpreterAnswer(value: unknown): value is InterpreterAnswer {
  return typeof value === "string" && (INTERPRETER_ANSWERS as readonly string[]).includes(value);
}

export function isAccuracyAnswer(value: unknown): value is AccuracyAnswer {
  return typeof value === "string" && (ACCURACY_ANSWERS as readonly string[]).includes(value);
}

/** First day of `date`'s month, UTC — the only time a report keeps. */
export function monthStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/** First month inside the window: this month and the WINDOW_MONTHS - 1 before it. */
export function windowStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (WINDOW_MONTHS - 1), 1));
}

/**
 * The office choices for a step: the distinct cities of its authority's
 * offices (#9). City rather than the office component's row id, which Strapi
 * does not keep stable across edits — and a city is the coarser, safer label.
 */
export function officeCities(offices: Array<{ city?: string | null }> | null | undefined): string[] {
  const seen = new Set<string>();
  for (const office of offices ?? []) {
    const city = office.city?.trim();
    if (city && city.length <= OFFICE_CITY_MAX) seen.add(city);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, "sv"));
}

export interface ReportRow {
  stepKey: string;
  durationBucket: string | null;
  officeCity: string | null;
  interpreter: string | null;
  infoAccurate: string | null;
}

export interface DurationRange {
  /** Lower and upper quartile buckets: where the middle half of reports lie. */
  from: DurationBucket;
  to: DurationBucket;
  n: number;
}

export interface StepSummary {
  /** Reports in the window, whatever they answered. */
  n: number;
  duration: DurationRange | null;
  /** Share answering "yes" among those answering yes or no, rounded to 10. */
  interpreter: { yesPercent: number; n: number } | null;
  /** Only offices that pass the per-breakdown rule; often empty. */
  offices: Array<{ city: string; duration: DurationRange }>;
}

/** Middle half of the reported durations, or null below MIN_REPORTS. */
export function durationRange(buckets: DurationBucket[]): DurationRange | null {
  if (buckets.length < MIN_REPORTS) return null;
  const sorted = buckets.map((b) => DURATION_BUCKETS.indexOf(b)).sort((a, b) => a - b);
  const last = sorted.length - 1;
  return {
    from: DURATION_BUCKETS[sorted[Math.floor(last * 0.25)]],
    to: DURATION_BUCKETS[sorted[Math.ceil(last * 0.75)]],
    n: sorted.length,
  };
}

/** One step's reports (already limited to the window) → what may be shown. */
export function summarizeStep(rows: ReportRow[]): StepSummary | null {
  if (rows.length < MIN_REPORTS) return null;

  const withDuration = rows.filter((r): r is ReportRow & { durationBucket: DurationBucket } =>
    isDurationBucket(r.durationBucket)
  );
  const duration = durationRange(withDuration.map((r) => r.durationBucket));

  const answered = rows.filter((r) => r.interpreter === "yes" || r.interpreter === "no");
  const interpreter =
    answered.length >= MIN_REPORTS
      ? {
          yesPercent: Math.round((answered.filter((r) => r.interpreter === "yes").length / answered.length) * 10) * 10,
          n: answered.length,
        }
      : null;

  // Per-office breakdown, under the rule in the module comment.
  const byCity = new Map<string, DurationBucket[]>();
  for (const r of withDuration) {
    if (!r.officeCity) continue;
    if (!byCity.has(r.officeCity)) byCity.set(r.officeCity, []);
    byCity.get(r.officeCity)!.push(r.durationBucket);
  }
  const qualifying = [...byCity].filter(([, buckets]) => buckets.length >= MIN_REPORTS);
  const shownCount = qualifying.reduce((sum, [, buckets]) => sum + buckets.length, 0);
  const remainder = withDuration.length - shownCount;
  const showOffices =
    duration !== null &&
    qualifying.length > 0 &&
    (remainder === 0 ? qualifying.length >= 2 : remainder >= MIN_REPORTS);
  const offices = showOffices
    ? qualifying
        .map(([city, buckets]) => ({ city, duration: durationRange(buckets)! }))
        .sort((a, b) => a.city.localeCompare(b.city, "sv"))
    : [];

  if (!duration && !interpreter) return null;
  return { n: rows.length, duration, interpreter, offices };
}

/** All reports for one guide (already limited to the window) → summaries by step key. */
export function summarizeReports(rows: ReportRow[]): Record<string, StepSummary> {
  const byStep = new Map<string, ReportRow[]>();
  for (const r of rows) {
    if (!byStep.has(r.stepKey)) byStep.set(r.stepKey, []);
    byStep.get(r.stepKey)!.push(r);
  }
  const result: Record<string, StepSummary> = {};
  for (const [stepKey, stepRows] of byStep) {
    const summary = summarizeStep(stepRows);
    if (summary) result[stepKey] = summary;
  }
  return result;
}

/**
 * Whether a step's "did not match" reports should flag the guide for review
 * (#17). `rows` are the step's reports in the window that were made after the
 * guide was last verified by a human, so a re-verification starts the count
 * again instead of being undone by the same old reports.
 */
export function shouldFlagForReview(rows: Array<{ infoAccurate: string | null }>): boolean {
  return rows.filter((r) => r.infoAccurate === "no").length >= REVIEW_FLAG_MIN;
}
