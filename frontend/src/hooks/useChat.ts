"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { drainSse, MAX_MESSAGE_CHARS, requestTurns, type ChatSource } from "@/lib/chat/client";

/**
 * Conversation state and the /api/chat stream for the chat page (#28).
 *
 * Privacy: the conversation lives in this tab only — React state plus
 * sessionStorage, so a reload or a visit to a guide does not lose it, and
 * closing the tab does. Nothing is sent anywhere except the request itself,
 * and nothing here logs or measures what someone writes.
 */

export type ChatStatus = "streaming" | "complete" | "interrupted" | "refused" | "failed";

/** Message keys under `chat.errors` — never raw server text. */
export type ChatErrorKey = "busy" | "tooLong" | "network" | "failed" | "unavailable" | "stopped";

export interface ChatItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: ChatStatus;
  sources?: ChatSource[];
  truncated?: boolean;
  error?: ChatErrorKey;
  retryable?: boolean;
}

/** What the polite live region should say; the streaming text itself is not live. */
export type Announcement =
  | { kind: "coming" }
  | { kind: "answer"; text: string }
  | { kind: "refused" }
  | { kind: "error"; key: ChatErrorKey }
  | { kind: "deleted" }
  | null;

const STORAGE_KEY = "asylguiden.chat.v1";
/** Abort reason when the reader deletes the history mid-answer: nothing to report. */
const CLEARED = "cleared";

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadStored(): ChatItem[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is ChatItem =>
          !!m && typeof m === "object" && (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
      )
      // A stream cannot survive a reload; what arrived stays, marked as cut off.
      .map((m) => (m.status === "streaming" ? { ...m, status: "interrupted" as const, retryable: true } : m));
  } catch {
    return [];
  }
}

function store(items: ChatItem[]) {
  try {
    if (items.length) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage full or blocked (private mode): the chat still works, it just
    // does not survive a reload.
  }
}

/** Map a non-200 response to what the reader is told. */
function classifyStatus(status: number, body: { error?: unknown; retryable?: unknown }) {
  if (status === 503 && body.error === "unavailable" && body.retryable === false) {
    return { key: "unavailable" as const, retryable: false, featureOff: true };
  }
  if (status === 429 || body.error === "busy") return { key: "busy" as const, retryable: true, featureOff: false };
  if (status === 413 || status === 400) return { key: "tooLong" as const, retryable: false, featureOff: false };
  if (body.error === "misconfigured") return { key: "unavailable" as const, retryable: false, featureOff: false };
  return { key: "failed" as const, retryable: body.retryable === true || status >= 500, featureOff: false };
}

export function useChat({ locale, country }: { locale: string; country: string }) {
  // Rendered client-only (see ChatLoader), so reading storage here is safe.
  const [items, setItems] = useState<ChatItem[]>(loadStored);
  const [announcement, setAnnouncement] = useState<Announcement>(null);
  const [featureOff, setFeatureOff] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const busy = items.some((m) => m.status === "streaming");

  useEffect(() => {
    if (!busy) store(items);
  }, [items, busy]);

  // Leaving the page stops the stream: nobody pays for tokens nobody reads.
  useEffect(() => () => abortRef.current?.abort(), []);

  const update = useCallback((id: string, change: (m: ChatItem) => ChatItem) => {
    setItems((prev) => prev.map((m) => (m.id === id ? change(m) : m)));
  }, []);

  const run = useCallback(
    async (history: ChatItem[], answerId: string) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setAnnouncement({ kind: "coming" });

      const fail = (key: ChatErrorKey, retryable: boolean) => {
        if (controller.signal.reason === CLEARED) return;
        // Whatever already arrived stays on screen; only the status changes.
        update(answerId, (m) => ({
          ...m,
          status: m.content ? "interrupted" : "failed",
          error: key,
          retryable,
        }));
        setAnnouncement({ kind: "error", key });
      };

      let response: Response;
      try {
        response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: requestTurns(history), locale, country }),
          signal: controller.signal,
        });
      } catch {
        fail(controller.signal.aborted ? "stopped" : "network", true);
        return;
      }

      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        const c = classifyStatus(response.status, body);
        if (c.featureOff) setFeatureOff(true);
        fail(c.key, c.retryable);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rest = "";
      let text = "";
      let finished = false;

      try {
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          const drained = drainSse(rest + decoder.decode(value, { stream: true }));
          rest = drained.rest;
          for (const event of drained.events) {
            if (event.type === "text") {
              text += event.text;
              const snapshot = text;
              update(answerId, (m) => ({ ...m, content: snapshot }));
            } else if (event.type === "sources") {
              update(answerId, (m) => ({ ...m, sources: event.sources }));
            } else if (event.type === "done") {
              finished = true;
              update(answerId, (m) => ({ ...m, status: "complete", truncated: event.truncated }));
              setAnnouncement({ kind: "answer", text });
            } else if (event.type === "refusal") {
              // Per the route's contract: drop any partial text and show our own message.
              finished = true;
              update(answerId, (m) => ({ ...m, content: "", sources: undefined, status: "refused" }));
              setAnnouncement({ kind: "refused" });
            } else if (event.type === "error") {
              finished = true;
              fail(event.code === "busy" ? "busy" : "failed", event.retryable);
            }
          }
        }
      } catch {
        fail(controller.signal.aborted ? "stopped" : "network", true);
        return;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }

      // The connection closed without saying the answer was finished — on a
      // weak mobile network that is the common case. Keep what arrived.
      if (!finished) fail("network", true);
    },
    [locale, country, update],
  );

  const send = useCallback(
    (raw: string) => {
      const content = raw.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!content || busy || featureOff) return false;
      const question: ChatItem = { id: newId(), role: "user", content, status: "complete" };
      const answer: ChatItem = { id: newId(), role: "assistant", content: "", status: "streaming" };
      const history = [...items, question];
      setItems([...history, answer]);
      void run(history, answer.id);
      return true;
    },
    [items, busy, featureOff, run],
  );

  /** Ask the last question again, replacing the failed or cut-off answer. */
  const retry = useCallback(() => {
    if (busy) return;
    const last = items.at(-1);
    if (last?.role !== "assistant" || last.status === "complete") return;
    const history = items.slice(0, -1);
    const answer: ChatItem = { id: newId(), role: "assistant", content: "", status: "streaming" };
    setItems([...history, answer]);
    void run(history, answer.id);
  }, [items, busy, run]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const clear = useCallback(() => {
    abortRef.current?.abort(CLEARED);
    abortRef.current = null;
    setItems([]);
    store([]);
    setAnnouncement({ kind: "deleted" });
  }, []);

  return { items, busy, featureOff, announcement, send, retry, stop, clear };
}
