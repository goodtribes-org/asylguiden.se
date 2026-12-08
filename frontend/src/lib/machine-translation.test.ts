import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldShowMachineNotice } from "./machine-translation.ts";

test("a machine translation nobody has reviewed shows the notice", () => {
  assert.equal(shouldShowMachineNotice({ machineTranslated: true }), true);
  assert.equal(shouldShowMachineNotice({ machineTranslated: true, humanReviewed: false }), true);
  assert.equal(shouldShowMachineNotice({ machineTranslated: true, humanReviewed: null }), true);
});

test("a reviewed machine translation does not", () => {
  assert.equal(shouldShowMachineNotice({ machineTranslated: true, humanReviewed: true }), false);
});

test("hand-written content never does, whatever humanReviewed says", () => {
  assert.equal(shouldShowMachineNotice({}), false);
  assert.equal(shouldShowMachineNotice({ machineTranslated: false }), false);
  assert.equal(shouldShowMachineNotice({ machineTranslated: null, humanReviewed: false }), false);
});
