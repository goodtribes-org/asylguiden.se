import { useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { safeHref, splitLatinRuns } from "@/lib/chat/client";
import type { ChatItem } from "@/hooks/useChat";
import { SourceCard } from "./SourceCard";
import { TypingIndicator } from "./TypingIndicator";

/**
 * Answer text, rendered as plain text — never as HTML, and without a
 * markdown renderer (bundle size on 3G). In RTL locales every Latin run (an
 * authority name, a URL) is isolated in <bdi> so the bidi algorithm cannot
 * move punctuation across it. http(s) URLs become links; React escapes
 * everything else.
 */
function AnswerText({ text, isolate }: { text: string; isolate: boolean }) {
  if (!isolate) return <>{linkify(text)}</>;
  return (
    <>
      {splitLatinRuns(text).map((run, i) =>
        run.latin ? <bdi key={i}>{linkify(run.text)}</bdi> : <span key={i}>{run.text}</span>,
      )}
    </>
  );
}

const URL_PATTERN = /https?:\/\/[^\s<>"'،؛]+[^\s<>"'.,:;!?)\]،؛]/g;

function linkify(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const href = safeHref(match[0]);
    if (!href) continue;
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a key={start} href={href} target="_blank" rel="noopener noreferrer nofollow" className="break-all underline">
        {match[0]}
      </a>,
    );
    last = start + match[0].length;
  }
  if (last === 0) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function Message({
  item,
  isRTL,
  isLast,
  onRetry,
}: {
  item: ChatItem;
  isRTL: boolean;
  isLast: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("chat");
  const mine = item.role === "user";

  return (
    // Logical margins put the reader's own bubble at the inline end in either
    // direction: right in Swedish, left in Arabic.
    <li className={cn("flex flex-col gap-2", mine ? "ms-auto items-end max-w-[85%]" : "me-auto w-full max-w-full")}>
      <span className="sr-only">{mine ? t("youWrote") : t("answer")}</span>
      {mine ? (
        // The reader may type in another script than the page's, so the
        // direction follows the text itself.
        <p dir="auto" className="whitespace-pre-wrap break-words rounded-2xl rounded-ee-sm bg-primary-600 px-4 py-2 text-white">
          {item.content}
        </p>
      ) : (
        <div className="w-full rounded-2xl rounded-es-sm border border-gray-200 bg-gray-50 px-4 py-3">
          {item.status === "streaming" && !item.content && <TypingIndicator />}

          {item.status === "refused" ? (
            <p className="whitespace-pre-wrap">{t("refusal")}</p>
          ) : (
            item.content && (
              <p className="whitespace-pre-wrap break-words leading-relaxed">
                <AnswerText text={item.content} isolate={isRTL} />
              </p>
            )
          )}

          {item.truncated && <p className="mt-2 text-sm text-gray-700">{t("truncated")}</p>}

          {item.error && (
            <div className="mt-2 flex flex-wrap items-center gap-3 rounded-md border border-yellow-700 bg-yellow-50 px-3 py-2 text-sm text-yellow-900">
              <p>
                {item.content && item.error !== "stopped" && <>{t("interrupted")} </>}
                {t(`errors.${item.error}`)}
              </p>
              {isLast && item.retryable && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-md border border-yellow-800 bg-white px-2.5 py-1 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <RotateCcw aria-hidden="true" className="h-4 w-4 rtl:-scale-x-100" />
                  {t("retry")}
                </button>
              )}
            </div>
          )}

          {item.sources && item.sources.length > 0 && (
            <section className="mt-3" aria-label={t("sources")}>
              <h3 className="mb-2 text-sm font-semibold text-gray-800">{t("sources")}</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {item.sources.map((source) => (
                  <SourceCard key={source.url} source={source} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </li>
  );
}
