/** Tests for /api/chat abuse protection (#29). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetTokens, clientIp, conversationBudget, createChatProtection, DEFAULT_CONVERSATION_BUDGET } from "./protection.ts";

let n = 0;
const ids = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function req(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/chat", { method: "POST", headers });
}

function withSession(sid: string, ip = "198.51.100.7"): Request {
  return req({ cookie: `other=1; chat_sid=${sid}`, "x-forwarded-for": `${ip}, 10.0.0.1` });
}

test("the client address is the first X-Forwarded-For entry", () => {
  assert.equal(clientIp(req({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" })), "198.51.100.7");
  assert.equal(clientIp(req()), "unknown");
});

test("a shared IP does not lock out normal use: many sessions behind one address", () => {
  const p = createChatProtection({ newId: ids });
  // 25 people in one building, each asking 2 questions in quick succession.
  const sessions = Array.from({ length: 25 }, ids);
  for (const sid of sessions) {
    for (let q = 0; q < 2; q++) {
      const a = p.admit(withSession(sid), 0);
      assert.equal(a.ok, true, `session ${sid} question ${q}`);
    }
  }
});

test("one session is limited long before its address is", () => {
  const p = createChatProtection({ newId: ids });
  const sid = ids();
  let admitted = 0;
  for (let i = 0; i < 20; i++) if (p.admit(withSession(sid), 0).ok) admitted++;
  assert.equal(admitted, 8);
  const refused = p.admit(withSession(sid), 0);
  assert.equal(refused.ok, false);
  if (!refused.ok) {
    assert.equal(refused.status, 429);
    assert.equal(refused.limit, "session");
    assert.ok((refused.retryAfterSec ?? 0) > 0);
  }
  // Another session on the same address is unaffected.
  assert.equal(p.admit(withSession(ids()), 0).ok, true);
});

test("obvious automation — many cookieless requests from one address — is blocked, temporarily", () => {
  const p = createChatProtection({ newId: ids });
  const script = () => req({ "x-forwarded-for": "203.0.113.9" });
  let admitted = 0;
  for (let i = 0; i < 100; i++) if (p.admit(script(), 0).ok) admitted++;
  assert.equal(admitted, 20);
  const r = p.admit(script(), 0);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.limit, "new_session");
  // A browser that kept its cookie on the same address still gets through …
  assert.equal(p.admit(withSession(ids(), "203.0.113.9"), 0).ok, true);
  // … and the block lifts by itself.
  assert.equal(p.admit(script(), 60_000).ok, true);
});

test("the per-IP limit stops a script rotating cookies", () => {
  const p = createChatProtection({ newId: ids });
  let admitted = 0;
  for (let i = 0; i < 200; i++) if (p.admit(withSession(ids(), "192.0.2.50"), 0).ok) admitted++;
  assert.equal(admitted, 60);
});

test("a refused request does not drain the other limits", () => {
  const p = createChatProtection({ newId: ids, ip: { capacity: 2, refillPerSecond: 1 / 60 } });
  const sid = ids();
  assert.equal(p.admit(withSession(sid, "192.0.2.1"), 0).ok, true);
  assert.equal(p.admit(withSession(sid, "192.0.2.1"), 0).ok, true);
  for (let i = 0; i < 10; i++) assert.equal(p.admit(withSession(sid, "192.0.2.1"), 0).ok, false);
  // Same session from another address: its own bucket still has 6 of 8 left.
  let admitted = 0;
  for (let i = 0; i < 10; i++) if (p.admit(withSession(sid, "192.0.2.2"), 0).ok) admitted++;
  assert.equal(admitted, 2); // the new address's IP bucket (capacity 2) is what stops it
});

test("a malformed session cookie counts as no session", () => {
  const p = createChatProtection({ newId: ids });
  const a = p.admit(req({ cookie: "chat_sid=<script>" }), 0);
  assert.ok(a.ok && a.newSession);
});

test("only a cross-site Origin is refused", () => {
  const p = createChatProtection({ newId: ids });
  const own = p.admit(req({ origin: "https://asylguiden.se", host: "asylguiden.se" }), 0);
  assert.equal(own.ok, true);
  const proxied = p.admit(
    req({ origin: "https://asylguiden.se", host: "frontend:3000", "x-forwarded-host": "asylguiden.se" }),
    0,
  );
  assert.equal(proxied.ok, true);
  const foreign = p.admit(req({ origin: "https://example.org", host: "asylguiden.se" }), 0);
  assert.ok(!foreign.ok && foreign.status === 403);
  assert.equal(p.admit(req(), 0).ok, true, "no Origin (curl) is left to the rate limits");
});

test("budget tokens weight cache reads at a tenth", () => {
  assert.equal(
    budgetTokens({ inputTokens: 100, outputTokens: 50, cacheCreationInputTokens: 10, cacheReadInputTokens: 1000 }),
    260,
  );
  assert.equal(budgetTokens({}), 0);
});

test("the budget is per key, expires when idle, and comes from the environment", () => {
  const p = createChatProtection({ budget: () => 1000 });
  assert.equal(p.remaining("a", 0), 1000);
  assert.equal(p.charge("a", 600, 0), 400);
  assert.equal(p.charge("a", 600, 1), 0);
  assert.equal(p.remaining("a", 2), 0);
  assert.equal(p.remaining("b", 2), 1000);
  assert.equal(p.remaining("a", 7 * 60 * 60 * 1000), 1000);

  const saved = process.env.CHAT_CONVERSATION_TOKEN_BUDGET;
  try {
    process.env.CHAT_CONVERSATION_TOKEN_BUDGET = "5000";
    assert.equal(conversationBudget(), 5000);
    process.env.CHAT_CONVERSATION_TOKEN_BUDGET = "nonsense";
    assert.equal(conversationBudget(), DEFAULT_CONVERSATION_BUDGET);
  } finally {
    if (saved === undefined) delete process.env.CHAT_CONVERSATION_TOKEN_BUDGET;
    else process.env.CHAT_CONVERSATION_TOKEN_BUDGET = saved;
  }
});
