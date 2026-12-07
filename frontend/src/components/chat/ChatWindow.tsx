"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { SendHorizontal, Square, Trash2 } from "lucide-react";
import { useChat, type Announcement } from "@/hooks/useChat";
import { MAX_MESSAGE_CHARS } from "@/lib/chat/client";
import { Message } from "./Message";
import { SuggestedQuestions, type LifeAreaOption } from "./SuggestedQuestions";
import { ChatUnavailable } from "./ChatUnavailable";

/** Within this many pixels of the bottom counts as "reading the newest text". */
const STICK_TO_BOTTOM_PX = 120;

/**
 * The chat (#28): message list, starter questions, composer.
 *
 * Accessibility: the streaming text is NOT a live region — one that changes on
 * every token makes a screen reader restart over and over. A separate polite
 * status says "answer coming" on send and reads the finished answer once.
 */
export function ChatWindow({
  locale,
  country,
  isRTL,
  areas,
}: {
  locale: string;
  country: string;
  isRTL: boolean;
  areas: LifeAreaOption[];
}) {
  const t = useTranslations("chat");
  const { items, busy, featureOff, announcement, send, retry, stop, clear } = useChat({ locale, country });
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);

  // Follow the answer only while the reader is at the end of the conversation;
  // scrolling up to re-read must not be yanked back down by every new token.
  // "The end" is the last message just above the sticky composer — not the
  // page bottom, which is the footer.
  useEffect(() => {
    const onScroll = () => {
      nearBottom.current = overflowBelow(endRef.current, formRef.current) <= STICK_TO_BOTTOM_PX;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (items.length && nearBottom.current) {
      const below = overflowBelow(endRef.current, formRef.current);
      if (below > 0) window.scrollBy({ top: below });
    }
  }, [items]);

  function submit(text: string) {
    if (send(text)) {
      setDraft("");
      nearBottom.current = true;
    }
    // Back to the box, also after a click on Send or a starter question.
    inputRef.current?.focus();
  }

  function onDelete() {
    if (!window.confirm(t("deleteConfirm"))) return;
    clear();
    setDraft("");
    inputRef.current?.focus();
  }

  if (featureOff) return <ChatUnavailable base={`/${locale}/${country}`} />;

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {announce(announcement, t)}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
        <p className="min-w-0 flex-1">{t("privacy")}</p>
        <button
          type="button"
          onClick={onDelete}
          disabled={items.length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-gray-400 bg-white px-3 py-1.5 font-medium text-gray-800 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50"
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
          {t("deleteHistory")}
        </button>
      </div>

      {items.length === 0 ? (
        <SuggestedQuestions areas={areas} onPick={submit} disabled={busy} />
      ) : (
        <ol aria-label={t("conversation")} className="flex flex-col gap-4">
          {items.map((item, i) => (
            <Message key={item.id} item={item} isRTL={isRTL} isLast={i === items.length - 1} onRetry={retry} />
          ))}
        </ol>
      )}
      <div ref={endRef} />

      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
        className="sticky bottom-0 mt-6 border-t border-gray-200 bg-white py-3"
      >
        <label htmlFor="chat-input" className="sr-only">
          {t("inputLabel")}
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="chat-input"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter is a new line; never mid-IME composition.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(draft);
              }
            }}
            rows={2}
            maxLength={MAX_MESSAGE_CHARS}
            dir="auto"
            placeholder={t("placeholder")}
            aria-describedby="chat-disclaimer"
            className="min-h-[3rem] flex-1 resize-y rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          {busy ? (
            <button
              type="button"
              onClick={stop}
              className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-lg border border-gray-400 bg-white px-4 font-medium text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
              <Square aria-hidden="true" className="h-4 w-4" />
              {t("stop")}
            </button>
          ) : (
            <button
              type="submit"
              disabled={!draft.trim()}
              className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-lg bg-primary-600 px-4 font-medium text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:opacity-50"
            >
              {/* The arrow points in the reading direction: mirrored in RTL. */}
              <SendHorizontal aria-hidden="true" className="h-5 w-5 rtl:-scale-x-100" />
              {t("send")}
            </button>
          )}
        </div>
        <p id="chat-disclaimer" className="mt-2 text-xs text-gray-600">
          {t("disclaimer")}
        </p>
      </form>
    </>
  );
}

/** How far the end of the conversation is below the top of the composer, in px. */
function overflowBelow(end: HTMLElement | null, composer: HTMLElement | null): number {
  if (!end) return 0;
  return end.getBoundingClientRect().bottom - (window.innerHeight - (composer?.offsetHeight ?? 0));
}

function announce(a: Announcement, t: ReturnType<typeof useTranslations<"chat">>): string {
  switch (a?.kind) {
    case "coming":
      return t("answerComing");
    case "answer":
      return a.text;
    case "refused":
      return t("refusal");
    case "error":
      return t(`errors.${a.key}`);
    case "deleted":
      return t("historyDeleted");
    default:
      return "";
  }
}
