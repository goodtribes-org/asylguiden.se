import { test } from "node:test";
import assert from "node:assert/strict";
import { showsMachineTranslationBadge } from "./search-hit-badges.ts";

test("a machine-translated hit gets the translation badge", () => {
  assert.equal(showsMachineTranslationBadge({ machineTranslated: true }), true);
  assert.equal(showsMachineTranslationBadge({ machineTranslated: true, verificationStatus: "verified" }), true);
  assert.equal(showsMachineTranslationBadge({ machineTranslated: true, verificationStatus: "community" }), true);
});

test("never twice: a machine-draft status badge already says it", () => {
  assert.equal(
    showsMachineTranslationBadge({ machineTranslated: true, verificationStatus: "machine-draft" }),
    false,
  );
});

test("a hit that is not machine translated gets no translation badge", () => {
  assert.equal(showsMachineTranslationBadge({}), false);
  assert.equal(showsMachineTranslationBadge({ machineTranslated: false, verificationStatus: "verified" }), false);
  assert.equal(showsMachineTranslationBadge({ machineTranslated: null }), false);
});
