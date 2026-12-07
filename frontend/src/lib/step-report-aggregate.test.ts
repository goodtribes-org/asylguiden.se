/**
 * Tests for the experience report aggregation (#37). Run with
 * `npm run test --workspace=frontend`.
 *
 * The important ones are the small-cell tests: a total above the minimum must
 * never let a breakdown with fewer reports through, directly or by subtraction.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIN_REPORTS,
  REVIEW_FLAG_MIN,
  durationRange,
  monthStart,
  officeCities,
  shouldFlagForReview,
  summarizeReports,
  summarizeStep,
  windowStart,
  type ReportRow,
} from "./step-report-aggregate.ts";

function rows(count: number, overrides: Partial<ReportRow> = {}): ReportRow[] {
  return Array.from({ length: count }, () => ({
    stepKey: "apply",
    durationBucket: "2to4w",
    officeCity: null,
    interpreter: null,
    infoAccurate: null,
    ...overrides,
  }));
}

test("nothing is shown below the minimum — not even '1 person reports'", () => {
  assert.equal(summarizeStep(rows(1)), null);
  assert.equal(summarizeStep(rows(MIN_REPORTS - 1)), null);
  assert.deepEqual(summarizeReports(rows(MIN_REPORTS - 1)), {});
});

test("at the minimum the summary carries its count", () => {
  const summary = summarizeStep(rows(MIN_REPORTS));
  assert.ok(summary);
  assert.equal(summary.n, MIN_REPORTS);
  assert.deepEqual(summary.duration, { from: "2to4w", to: "2to4w", n: MIN_REPORTS });
});

test("duration is the middle half, so one outlier does not move it", () => {
  const range = durationRange([
    "under1w",
    "1to2w",
    "1to2w",
    "2to4w",
    "2to4w",
    "2to4w",
    "2to4w",
    "1to3m",
    "1to3m",
    "over12m",
  ]);
  assert.deepEqual(range, { from: "1to2w", to: "1to3m", n: 10 });
});

test("reports without a duration count toward n but not toward the range", () => {
  const summary = summarizeStep([...rows(MIN_REPORTS - 1), ...rows(5, { durationBucket: null, interpreter: "yes" })]);
  // 14 reports, but only 9 durations: no duration range, and only 5 interpreter answers.
  assert.equal(summary, null);
});

test("a single report from one office is never shown, though the step total is", () => {
  const data = [...rows(MIN_REPORTS * 2, { officeCity: "Stockholm" }), ...rows(1, { officeCity: "Boden", durationBucket: "over12m" })];
  const summary = summarizeStep(data);
  assert.ok(summary);
  assert.equal(summary.n, MIN_REPORTS * 2 + 1);
  // Stockholm alone qualifies, but showing it would reveal Boden's one report
  // by subtraction from the total — so no office is shown at all.
  assert.deepEqual(summary.offices, []);
});

test("offices are shown only when every hidden remainder is itself large enough", () => {
  const data = [
    ...rows(MIN_REPORTS, { officeCity: "Stockholm" }),
    ...rows(MIN_REPORTS, { officeCity: "Göteborg", durationBucket: "1to3m" }),
    ...rows(3, { officeCity: "Boden" }),
    ...rows(MIN_REPORTS - 3, { officeCity: null }),
  ];
  const summary = summarizeStep(data);
  assert.ok(summary);
  assert.deepEqual(
    summary.offices.map((o) => [o.city, o.duration.n]),
    [
      ["Göteborg", MIN_REPORTS],
      ["Stockholm", MIN_REPORTS],
    ]
  );
  assert.ok(!summary.offices.some((o) => o.city === "Boden"));
});

test("one office holding every report adds nothing and is not shown separately", () => {
  const summary = summarizeStep(rows(MIN_REPORTS * 2, { officeCity: "Stockholm" }));
  assert.ok(summary);
  assert.deepEqual(summary.offices, []);
});

test("interpreter share needs the minimum of yes/no answers and is rounded", () => {
  const few = summarizeStep([...rows(MIN_REPORTS, { interpreter: "unknown" }), ...rows(3, { interpreter: "yes" })]);
  assert.ok(few);
  assert.equal(few.interpreter, null);

  const enough = summarizeStep([...rows(7, { interpreter: "yes" }), ...rows(5, { interpreter: "no" })]);
  assert.ok(enough);
  // 7 / 12 = 58 % → 60.
  assert.deepEqual(enough.interpreter, { yesPercent: 60, n: 12 });
});

test("summaries are per step key", () => {
  const data = [...rows(MIN_REPORTS), ...rows(2, { stepKey: "interview" })];
  assert.deepEqual(Object.keys(summarizeReports(data)), ["apply"]);
});

test("review flag needs REVIEW_FLAG_MIN 'no' answers; 'partly' does not count", () => {
  const no = Array.from({ length: REVIEW_FLAG_MIN - 1 }, () => ({ infoAccurate: "no" }));
  assert.equal(shouldFlagForReview([...no, { infoAccurate: "partly" }, { infoAccurate: "partly" }]), false);
  assert.equal(shouldFlagForReview([...no, { infoAccurate: "no" }]), true);
});

test("only the month is kept, and the window is the last twelve months", () => {
  const now = new Date("2026-12-07T15:42:00Z");
  assert.equal(monthStart(now).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(windowStart(now).toISOString(), "2026-01-01T00:00:00.000Z");
});

test("office choices are the distinct cities of the authority's offices", () => {
  assert.deepEqual(officeCities([{ city: "Solna" }, { city: " Malmö " }, { city: "Solna" }, { city: "" }, {}]), [
    "Malmö",
    "Solna",
  ]);
  assert.deepEqual(officeCities(undefined), []);
});
