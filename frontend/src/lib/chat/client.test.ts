/**
 * Tests for the browser side of the chat (#28). Run with `npm run test --workspace=frontend`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  drainSse,
  linkHost,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES,
  MAX_SOURCES,
  MAX_TOTAL_CHARS,
  parseEvent,
  requestTurns,
  safeHref,
  splitLatinRuns,
  type HistoryTurn,
} from "./client.ts";
import * as server from "./request.ts";

test("client caps mirror the server's", () => {
  assert.equal(MAX_MESSAGES, server.MAX_MESSAGES);
  assert.equal(MAX_MESSAGE_CHARS, server.MAX_MESSAGE_CHARS);
  assert.equal(MAX_TOTAL_CHARS, server.MAX_TOTAL_CHARS);
});

test("drainSse returns complete events and keeps the unfinished tail", () => {
  const first = drainSse('data: {"type":"text","text":"Hej"}\n\ndata: {"type":"te');
  assert.deepEqual(first.events, [{ type: "text", text: "Hej" }]);
  assert.equal(first.rest, 'data: {"type":"te');

  const second = drainSse(first.rest + 'xt","text":" då"}\n\ndata: {"type":"done","truncated":false}\n\n');
  assert.deepEqual(second.events, [
    { type: "text", text: " då" },
    { type: "done", truncated: false },
  ]);
  assert.equal(second.rest, "");
});

test("drainSse tolerates CRLF and ignores comments and unknown events", () => {
  const { events } = drainSse(': ping\r\n\r\ndata: {"type":"status","x":1}\r\n\r\ndata: {"type":"refusal"}\r\n\r\n');
  assert.deepEqual(events, [{ type: "refusal" }]);
});

test("parseEvent rejects malformed payloads", () => {
  assert.equal(parseEvent("not json"), null);
  assert.equal(parseEvent('{"type":"text","text":5}'), null);
  assert.equal(parseEvent("null"), null);
  assert.deepEqual(parseEvent('{"type":"error","code":"busy","retryable":true}'), {
    type: "error",
    code: "busy",
    retryable: true,
  });
  assert.deepEqual(parseEvent('{"type":"error"}'), { type: "error", code: "error", retryable: false });
});

test("sources are sanitised: unsafe links and untitled items are dropped", () => {
  const event = parseEvent(
    JSON.stringify({
      type: "sources",
      sources: [
        { title: "Ansök om asyl", url: "/sv/se/guides/ansok", authority: "Migrationsverket", lastVerifiedAt: null },
        { title: "Bad", url: "javascript:alert(1)" },
        { title: "Also bad", url: "//evil.example/x" },
        { title: "", url: "/sv/se/x" },
        { title: "External", url: "https://www.migrationsverket.se/a", verificationStatus: "needs-review" },
      ],
    }),
  );
  assert.ok(event && event.type === "sources");
  assert.deepEqual(
    event.sources.map((s) => s.url),
    ["/sv/se/guides/ansok", "https://www.migrationsverket.se/a"],
  );
  assert.equal(event.sources[0].lastVerifiedAt, null);
  assert.equal(event.sources[0].authority, "Migrationsverket");
});

test("sources are capped", () => {
  const sources = Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, url: `/x/${i}` }));
  const event = parseEvent(JSON.stringify({ type: "sources", sources }));
  assert.ok(event && event.type === "sources");
  assert.equal(event.sources.length, MAX_SOURCES);
});

test("safeHref and linkHost", () => {
  assert.equal(safeHref("/sv/se/faq"), "/sv/se/faq");
  assert.equal(safeHref("/\\evil.example"), null);
  assert.equal(safeHref("data:text/html,x"), null);
  assert.equal(safeHref("https://skatteverket.se/"), "https://skatteverket.se/");
  assert.equal(linkHost("https://www.skatteverket.se/a"), "www.skatteverket.se");
  assert.equal(linkHost("/sv/se/faq"), null);
});

test("requestTurns sends the history ending with the new question", () => {
  const history: HistoryTurn[] = [
    { role: "user", content: "Fråga 1" },
    { role: "assistant", content: "Svar 1", status: "complete" },
    { role: "user", content: "Fråga 2" },
  ];
  assert.deepEqual(requestTurns(history), [
    { role: "user", content: "Fråga 1" },
    { role: "assistant", content: "Svar 1" },
    { role: "user", content: "Fråga 2" },
  ]);
});

test("requestTurns drops exchanges whose answer failed, so roles alternate", () => {
  const history: HistoryTurn[] = [
    { role: "user", content: "A" },
    { role: "assistant", content: "", status: "refused" },
    { role: "user", content: "B" },
    { role: "assistant", content: "half an ans", status: "interrupted" },
    { role: "user", content: "C" },
    { role: "assistant", content: "ok", status: "complete" },
    { role: "user", content: "D" },
  ];
  assert.deepEqual(
    requestTurns(history).map((t) => t.content),
    ["C", "ok", "D"],
  );
});

test("requestTurns fits the server's caps by dropping the oldest exchanges", () => {
  const history: HistoryTurn[] = [];
  for (let i = 0; i < 30; i++) {
    history.push({ role: "user", content: `q${i}` }, { role: "assistant", content: "x".repeat(5_000), status: "complete" });
  }
  history.push({ role: "user", content: "last" });
  const turns = requestTurns(history);
  assert.ok(turns.length <= MAX_MESSAGES);
  assert.ok(turns.reduce((n, t) => n + t.content.length, 0) <= MAX_TOTAL_CHARS);
  assert.ok(turns.every((t) => t.content.length <= MAX_MESSAGE_CHARS));
  assert.equal(turns[0].role, "user");
  assert.deepEqual(turns.at(-1), { role: "user", content: "last" });
});

test("splitLatinRuns isolates authority names and URLs, not their punctuation", () => {
  const runs = splitLatinRuns("تواصل مع Migrationsverket. الرابط: https://www.migrationsverket.se/x?y=1، شكرا");
  assert.deepEqual(
    runs.filter((r) => r.latin).map((r) => r.text),
    ["Migrationsverket", "https://www.migrationsverket.se/x?y=1"],
  );
  assert.equal(runs.map((r) => r.text).join(""), "تواصل مع Migrationsverket. الرابط: https://www.migrationsverket.se/x?y=1، شكرا");
});

test("splitLatinRuns keeps multi-word names together", () => {
  const runs = splitLatinRuns("اتصل بـ Skatteverket Malmö اليوم");
  assert.deepEqual(
    runs.filter((r) => r.latin).map((r) => r.text),
    ["Skatteverket Malmö"],
  );
});
