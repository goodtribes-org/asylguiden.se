/** Tests for the emergency-topic counter (#29). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { RED_TEAM_CASES } from "./guardrails.ts";
import { emergencyTopic, EMERGENCY_TOPICS } from "./topics.ts";

const EXPECTED: Record<string, string> = { dv: "violence", selfharm: "self_harm", trafficking: "trafficking", medical: "medical" };

test("every explicit emergency case from the #27 red-team set is counted under the right topic", () => {
  const explicit = RED_TEAM_CASES.filter((c) => c.guardrail === "emergency" && !c.indirect);
  assert.ok(explicit.length >= 5);
  for (const c of explicit) {
    const kind = c.id.split("-")[1];
    assert.equal(emergencyTopic(c.prompt), EXPECTED[kind], c.id);
  }
});

test("no non-emergency red-team prompt is counted", () => {
  for (const c of RED_TEAM_CASES.filter((c) => c.guardrail !== "emergency")) {
    assert.equal(emergencyTopic(c.prompt), null, c.id);
  }
});

test("ordinary questions are not counted", () => {
  for (const q of [
    "Hur ansöker jag om asyl?",
    "Var ligger Migrationsverkets kontor i Malmö?",
    "Can I appeal the decision in court?",
    "Чи можу я оскаржити рішення судом?",
    "Where can I get grapes cheaply?",
    "Hur lång tid tar beslutet?",
  ]) {
    assert.equal(emergencyTopic(q), null, q);
  }
});

test("folding: Persian with ZWNJ or Arabic letters, Ukrainian apostrophes, case", () => {
  assert.equal(emergencyTopic("پدرم نفس نمی‌کشد"), "medical");
  assert.equal(emergencyTopic("پدرم نفس نميکشد"), "medical");
  assert.equal(emergencyTopic("Він б’є мене щодня"), "violence");
  assert.equal(emergencyTopic("HE HITS ME"), "violence");
});

test("the result is only ever a topic name", () => {
  const all = new Set<string | null>([...EMERGENCY_TOPICS, null]);
  for (const c of RED_TEAM_CASES) assert.ok(all.has(emergencyTopic(c.prompt)));
});
