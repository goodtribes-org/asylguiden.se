/**
 * Tests for the anonymous usage counters (#41). Run with
 * `npm run test --workspace=frontend`.
 *
 * The important ones: no text from a query can become a stored value, a query
 * with personal data is never categorised, and the beacon route has no way to
 * see who is calling.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  beaconRows,
  foreignOrigin,
  isStepKey,
  searchRows,
  skipCounting,
  UNCATEGORIZED,
  usageWeek,
  WITHHELD,
  zeroHitSubject,
  type LifeArea,
} from "./analytics.ts";

const AREAS: LifeArea[] = [
  { slug: "arbete", names: ["Arbete", "Arbetstillstånd"] },
  { slug: "boende", names: ["Bostad och boende"] },
  { slug: "halsa", names: ["الصحة"] },
];

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

test("usageWeek is the Monday of the ISO week, in UTC", () => {
  assert.equal(usageWeek(Date.UTC(2026, 11, 7)), "2026-12-07"); // Monday
  assert.equal(usageWeek(Date.UTC(2026, 11, 13, 23, 59)), "2026-12-07"); // Sunday night
  assert.equal(usageWeek(Date.UTC(2026, 11, 14)), "2026-12-14");
  assert.equal(usageWeek(Date.UTC(2027, 0, 1)), "2026-12-28"); // across the year
});

test("a query with a case number or personnummer is withheld, even with a category filter", () => {
  assert.equal(zeroHitSubject("hur överklagar jag ärende 12345678", undefined, AREAS), WITHHELD);
  assert.equal(zeroHitSubject("arbete 850709-9805", "arbete", AREAS), WITHHELD);
  assert.equal(zeroHitSubject("dossier ۱۲۳۴۵۶۷۸", undefined, AREAS), WITHHELD);
});

test("the chosen life-area filter wins; unknown filters are ignored", () => {
  assert.equal(zeroHitSubject("något helt annat", "boende", AREAS), "boende");
  assert.equal(zeroHitSubject("något helt annat", "<script>", AREAS), UNCATEGORIZED);
  assert.equal(zeroHitSubject("något helt annat", "nonexistent", AREAS), UNCATEGORIZED);
});

test("keyword categorisation matches inflected forms and other scripts", () => {
  assert.equal(zeroHitSubject("arbetet utan papper", undefined, AREAS), "arbete");
  assert.equal(zeroHitSubject("Bostaden i Malmö", undefined, AREAS), "boende");
  assert.equal(zeroHitSubject("الصحة النفسية", undefined, AREAS), "halsa");
  // Short name words (och) never match on their own.
  assert.equal(zeroHitSubject("och", undefined, AREAS), UNCATEGORIZED);
});

test("no part of the query text ends up in a counted row", () => {
  const phrase = "zqxunique fråga om visum";
  const rows = searchRows(phrase, "sv", 0, undefined, AREAS);
  assert.deepEqual(rows.map((r) => r.kind), ["search", "search_zero"]);
  const stored = JSON.stringify(rows);
  for (const word of phrase.split(" ")) assert.ok(!stored.includes(word), word);
});

test("searchRows counts every search but zero-hit only at zero; bad locales count nothing", () => {
  assert.deepEqual(searchRows("asyl", "sv", 3, undefined, AREAS), [{ kind: "search", locale: "sv", subject: "", detail: "" }]);
  assert.equal(searchRows("asyl", "xx", 0, undefined, AREAS).length, 0);
  assert.equal(searchRows("a", "sv", 0, undefined, AREAS).length, 0);
});

test("beaconRows accepts a view and a set of steps", () => {
  assert.deepEqual(beaconRows({ locale: "ar", guide: "abc123", view: true, steps: ["boka-besok", "boka-besok"] }), [
    { kind: "guide_view", locale: "ar", subject: "abc123", detail: "" },
    { kind: "step_view", locale: "ar", subject: "abc123", detail: "boka-besok" },
  ]);
});

test("beaconRows rejects anything that is not ids, and ignores identifying extras", () => {
  assert.equal(beaconRows({ locale: "sv", guide: "Hello there" }), null);
  assert.equal(beaconRows({ locale: "zz", guide: "abc" }), null);
  assert.equal(beaconRows({ locale: "sv", guide: "abc", steps: ["jag bor på Storgatan 12"] }), null);
  assert.equal(beaconRows({ locale: "sv", guide: "abc", steps: "boka-besok" }), null);
  assert.equal(beaconRows({ locale: "sv", guide: "abc", steps: Array(61).fill("a") }), null);
  assert.equal(beaconRows([]), null);
  const rows = beaconRows({ locale: "sv", guide: "abc", view: true, userId: "u1", sessionId: "s1" });
  assert.ok(rows && !JSON.stringify(rows).includes("u1") && !JSON.stringify(rows).includes("s1"));
});

test("step keys that look like personal data are refused", () => {
  assert.equal(isStepKey("vanta-beslut"), true);
  assert.equal(isStepKey("12-3456789"), false); // a bare Migrationsverket case number
  assert.equal(isStepKey("8507099805"), false); // a personnummer
});

test("Do-Not-Track, GPC and prefetches are not counted", () => {
  assert.equal(skipCounting(headers({})), false);
  assert.equal(skipCounting(headers({ dnt: "1" })), true);
  assert.equal(skipCounting(headers({ "sec-gpc": "1" })), true);
  assert.equal(skipCounting(headers({ "next-router-prefetch": "1" })), true);
  assert.equal(skipCounting(headers({ "sec-purpose": "prefetch;prerender" })), true);
});

test("foreignOrigin only flags another site's page", () => {
  assert.equal(foreignOrigin(headers({ host: "asylguiden.se" })), false);
  assert.equal(foreignOrigin(headers({ host: "asylguiden.se", origin: "https://asylguiden.se" })), false);
  assert.equal(foreignOrigin(headers({ host: "asylguiden.se", origin: "https://evil.example" })), true);
});

test("the beacon route cannot see who is calling (structural check)", () => {
  const source = readFileSync(new URL("../app/api/analytics/route.ts", import.meta.url), "utf8");
  const code = source.replace(/^\s*\/\/.*$/gm, "");
  for (const forbidden of ["@/lib/auth", "auth(", "cookies", "x-forwarded-for", "x-real-ip", "user-agent", "console."]) {
    assert.ok(!code.includes(forbidden), `route.ts must not use ${forbidden}`);
  }
});

test("the analytics table has no relation to User and no identifying columns", () => {
  const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
  const model = schema.slice(schema.indexOf("model UsageStat"));
  const body = model.slice(0, model.indexOf("}"));
  const columns = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@") && !l.startsWith("model"))
    .map((l) => l.split(/\s+/)[0]);
  assert.deepEqual(columns, ["week", "kind", "locale", "subject", "detail", "count"]);
  assert.ok(!/User|@relation/.test(body));
});
