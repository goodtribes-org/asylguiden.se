import { test } from "node:test";
import assert from "node:assert/strict";
import { fallbackQueries } from "./search-fallback.ts";

test("drops words from the start, longest suffix first", () => {
  assert.deepEqual(fallbackQueries("skillnad samordningsnummer och personnummer"), [
    "samordningsnummer och personnummer",
    "och personnummer",
    "personnummer",
  ]);
});

test("nothing to retry for a single word or an empty query", () => {
  assert.deepEqual(fallbackQueries("personnummer"), []);
  assert.deepEqual(fallbackQueries("   "), []);
});

test("collapses whitespace", () => {
  assert.deepEqual(fallbackQueries("  hur   blir man  "), ["blir man", "man"]);
});

test("is capped, because each suffix is one more search", () => {
  const long = Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ");
  assert.equal(fallbackQueries(long).length, 8);
  assert.equal(fallbackQueries(long, 2).length, 2);
});
