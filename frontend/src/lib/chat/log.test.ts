/** Tests for the chat log line's second line of defence (#29). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeRecord, type ChatCallRecord } from "./log.ts";
import { statCategory } from "./stats.ts";

test("only known fields survive, and strings are scrubbed and capped", () => {
  const record = {
    outcome: "upstream_error",
    model: "claude-test",
    latencyMs: 5,
    errorClass: "Error from 19811228-9874 anna@example.com",
    requestId: "req_011CXabc",
    // Fields a careless future change might add:
    message: "Min adress är Storgatan 12",
    ip: "198.51.100.7",
  } as unknown as ChatCallRecord;
  const out = sanitizeRecord(record);
  assert.deepEqual(Object.keys(out).sort(), ["errorClass", "latencyMs", "model", "outcome", "requestId"]);
  const line = JSON.stringify(out);
  for (const leak of ["9874", "anna@example.com", "Storgatan", "198.51.100.7"]) assert.ok(!line.includes(leak), leak);
  assert.equal(out.requestId, "req_011CXabc");
});

test("a request id of an unexpected shape is dropped, not logged", () => {
  const out = sanitizeRecord({ outcome: "completed", model: "m", latencyMs: 1, requestId: "req 811228-9874" });
  assert.equal("requestId" in out, false);
});

test("statistics categories are a closed vocabulary, never free text", () => {
  assert.equal(statCategory("general_harms"), "general_harms");
  assert.equal(statCategory(null), "unknown");
  assert.equal(statCategory("My husband hits me"), "other");
  assert.equal(statCategory("x".repeat(80)), "other");
});
