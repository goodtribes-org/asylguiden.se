import { test } from "node:test";
import assert from "node:assert/strict";
import { dateLocale, formatDate, formatVerifiedAt } from "./dates.ts";

const MIDDAY = "2026-03-15T12:00:00Z";

test("Persian dates are Gregorian, with Persian digits", () => {
  const formatted = formatVerifiedAt(MIDDAY, "fa");
  assert.ok(formatted);
  assert.match(formatted, /۲۰۲۶/, `expected the Gregorian year in Persian digits, got ${formatted}`);
  assert.match(formatted, /۱۵/);
  assert.doesNotMatch(formatted, /۱۴۰۴|اسفند/, "must not be the Persian solar calendar");
  assert.doesNotMatch(formatted, /2026/, "digits stay the locale's own");
});

test("every locale resolves to the Gregorian calendar", () => {
  for (const locale of ["sv", "en", "ar", "fa", "ti", "so", "uk", "ar-SA"]) {
    const calendar = new Intl.DateTimeFormat(dateLocale(locale)).resolvedOptions().calendar;
    assert.equal(calendar, "gregory", locale);
  }
});

test("an explicit extension is left alone", () => {
  assert.equal(dateLocale("fa-u-ca-persian"), "fa-u-ca-persian");
});

test("Swedish output is unchanged", () => {
  assert.equal(formatVerifiedAt(MIDDAY, "sv"), "15 mars 2026");
  assert.equal(formatDate(MIDDAY, "sv"), "15 mars 2026");
});

test("a missing or broken date is null, never 'Invalid Date'", () => {
  assert.equal(formatVerifiedAt(undefined, "fa"), null);
  assert.equal(formatVerifiedAt("not a date", "fa"), null);
});
