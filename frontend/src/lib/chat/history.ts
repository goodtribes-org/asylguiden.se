/**
 * The chat history, kept ONLY in the browser (#29, beslutslogg #20). For #28's UI.
 *
 * The server stores no conversation: the browser sends the whole history with
 * each request and the server forgets it after answering. The history lives in
 * `sessionStorage` — one tab, gone when the tab closes, never shared between
 * tabs or devices. That is the retention policy: nothing on our side, and at
 * most a browser tab on the user's.
 *
 * #28 should:
 *  - `loadConversation()` on mount, `saveConversation()` after each turn;
 *  - send `conversationId` in every POST body (the server's per-conversation
 *    token budget is keyed on it; without it all conversations in a browser
 *    session share one budget);
 *  - wire the "delete my history" button and the "start a new conversation"
 *    button (also shown on `conversationEnded` / `conversation_limit`) to
 *    `clearConversation()`, which deletes the stored history and returns a new,
 *    empty conversation with a fresh id;
 *  - use the strings under `privacy.chat` in messages/*.json.
 *
 * No imports (type-only), safe in a client component. Every storage call is
 * wrapped: private mode, blocked storage or a full quota must never break the
 * chat — the conversation then simply lives in React state only.
 */
import type { ChatTurn } from "./request.ts";

export const CHAT_HISTORY_KEY = "asylguiden.chat.v1";

export interface StoredConversation {
  conversationId: string;
  messages: ChatTurn[];
}

/** The part of the Storage API used here, so tests can pass a Map-backed fake. */
export type HistoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): HistoryStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Plain-http dev hosts have no randomUUID; build a v4 UUID from random bytes.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A new, empty conversation. */
export function newConversation(): StoredConversation {
  return { conversationId: newId(), messages: [] };
}

function isConversation(value: unknown): value is StoredConversation {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.conversationId === "string" &&
    Array.isArray(v.messages) &&
    v.messages.every(
      (m) =>
        m && typeof m === "object" &&
        ((m as ChatTurn).role === "user" || (m as ChatTurn).role === "assistant") &&
        typeof (m as ChatTurn).content === "string",
    )
  );
}

/** The stored conversation, or a new one when there is none (or it is unreadable). */
export function loadConversation(storage: HistoryStorage | null = defaultStorage()): StoredConversation {
  try {
    const raw = storage?.getItem(CHAT_HISTORY_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (isConversation(parsed)) return parsed;
  } catch {
    // unreadable → start over
  }
  return newConversation();
}

export function saveConversation(conversation: StoredConversation, storage: HistoryStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(CHAT_HISTORY_KEY, JSON.stringify(conversation));
  } catch {
    // quota or blocked storage: keep going without persistence
  }
}

/**
 * "Delete my history": removes the stored conversation from this tab and
 * returns a fresh one (new id) for the UI to continue with. There is nothing to
 * delete on the server — it never stored the conversation.
 */
export function clearConversation(storage: HistoryStorage | null = defaultStorage()): StoredConversation {
  try {
    storage?.removeItem(CHAT_HISTORY_KEY);
  } catch {
    // nothing stored, or storage blocked: nothing to delete either way
  }
  return newConversation();
}
