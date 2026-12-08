/** Tests for the site-search log line (#39): metadata only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { logLocale, searchLogLine, type SearchCallRecord } from "./search-log.ts";

test("the line carries counts and closed sets only — never the query", () => {
  const record = {
    outcome: "ok",
    locale: "ar",
    hits: 0,
    page: 1,
    latencyMs: 12,
    // Fields a careless future change might add:
    query: "mitt personnummer 19800101-1234",
    ip: "198.51.100.7",
  } as unknown as SearchCallRecord;
  const line = searchLogLine(record);
  assert.ok(line.startsWith("[search] "));
  const out = JSON.parse(line.slice("[search] ".length));
  assert.deepEqual(out, { event: "search_call", outcome: "ok", locale: "ar", hits: 0, page: 1, latencyMs: 12 });
  for (const leak of ["19800101", "personnummer", "198.51.100.7"]) assert.ok(!line.includes(leak), leak);
});

test("a locale outside the site's set is logged as null", () => {
  assert.equal(logLocale("sv"), "sv");
  assert.equal(logLocale("xx"), null);
  assert.equal(logLocale("hur får jag personnummer"), null);
  assert.equal(logLocale(null), null);
});

test("an error class that is not a plain identifier is dropped", () => {
  const ok = searchLogLine({ outcome: "error", locale: "sv", hits: null, page: 1, latencyMs: 3, errorClass: "MeiliSearchApiError" });
  assert.match(ok, /"errorClass":"MeiliSearchApiError"/);
  const bad = searchLogLine({ outcome: "error", locale: "sv", hits: null, page: 1, latencyMs: 3, errorClass: "no hits for personnummer 1234" });
  assert.ok(!bad.includes("errorClass"));
});
