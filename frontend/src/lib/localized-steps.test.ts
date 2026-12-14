/**
 * Tests for the localized-steps fallback (beslutslogg 28). Run with
 * `npm run test --workspace=frontend`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSteps, stepKeysOf, stepLocales } from "./localized-steps.ts";

const sv = [{ key: "a", title: "Steg A" }, { key: "b", title: "Steg B" }];
const en = [{ key: "a", title: "Step A" }, { key: "b", title: "Step B" }];

test("a locale with its own steps keeps them", () => {
  assert.deepEqual(pickSteps({ steps: en, locale: "en" }, { steps: sv, locale: "sv" }), { steps: en, stepsLocale: "en" });
});

test("a locale without steps falls back to the source locale's, marked as such", () => {
  assert.deepEqual(pickSteps({ steps: [], locale: "en" }, { steps: sv, locale: "sv" }), { steps: sv, stepsLocale: "sv" });
  assert.deepEqual(pickSteps({ steps: null, locale: "en" }, { steps: sv, locale: "sv" }), { steps: sv, stepsLocale: "sv" });
});

test("no source, or a source without steps, leaves the locale's empty steps", () => {
  assert.deepEqual(pickSteps({ steps: [], locale: "en" }, null), { steps: [], stepsLocale: "en" });
  assert.deepEqual(pickSteps({ steps: [], locale: "en" }, { steps: [], locale: "sv" }), { steps: [], stepsLocale: "en" });
});

test("step keys skip missing and empty keys, in order", () => {
  assert.deepEqual(stepKeysOf([{ key: "a" }, { key: "" }, {}, { key: 3 }, { key: "b" }]), ["a", "b"]);
  assert.deepEqual(stepKeysOf(undefined), []);
});

test("the reader's locale is read first, the source only once", () => {
  assert.deepEqual(stepLocales("fa", "sv"), ["fa", "sv"]);
  assert.deepEqual(stepLocales("sv", "sv"), ["sv"]);
});
