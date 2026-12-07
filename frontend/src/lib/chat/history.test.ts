/** Tests for the browser-only chat history (#29, for #28's UI). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_HISTORY_KEY, clearConversation, loadConversation, saveConversation, type HistoryStorage } from "./history.ts";
import { chatRequestSchema } from "./request.ts";

function memoryStorage(): HistoryStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

test("save, load, and delete-my-history removes it for good", () => {
  const s = memoryStorage();
  const c = loadConversation(s);
  assert.deepEqual(c.messages, []);
  saveConversation({ ...c, messages: [{ role: "user", content: "Hej" }] }, s);
  assert.equal(loadConversation(s).messages.length, 1);
  assert.equal(loadConversation(s).conversationId, c.conversationId);

  const fresh = clearConversation(s);
  assert.equal(s.data.has(CHAT_HISTORY_KEY), false);
  assert.notEqual(fresh.conversationId, c.conversationId);
  // "After a reload": a new load finds nothing.
  assert.deepEqual(loadConversation(s).messages, []);
});

test("the conversation id is one the server accepts", () => {
  const { conversationId } = loadConversation(memoryStorage());
  const parsed = chatRequestSchema.safeParse({ messages: [{ role: "user", content: "Hej" }], conversationId });
  assert.equal(parsed.success, true);
});

test("broken or blocked storage never throws", () => {
  const throwing: HistoryStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.deepEqual(loadConversation(throwing).messages, []);
  saveConversation(loadConversation(throwing), throwing);
  clearConversation(throwing);

  const garbage = memoryStorage();
  garbage.setItem(CHAT_HISTORY_KEY, "{not json");
  assert.deepEqual(loadConversation(garbage).messages, []);
  garbage.setItem(CHAT_HISTORY_KEY, JSON.stringify({ conversationId: "x", messages: [{ role: "system", content: "x" }] }));
  assert.deepEqual(loadConversation(garbage).messages, []);
  assert.deepEqual(loadConversation(null).messages, []);
});
