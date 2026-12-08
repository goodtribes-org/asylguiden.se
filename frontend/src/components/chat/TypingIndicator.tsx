import { useTranslations } from "next-intl";

/**
 * Shown from the moment a question is sent until the first words arrive (#28).
 *
 * The model thinks before it answers, and that thinking is not streamed, so
 * the first token can take many seconds; on a slow connection silence reads as
 * a hung app. The text is visible, not only animated dots, so the state is
 * clear without motion and to a screen reader. The dots only move for readers
 * who have not asked for reduced motion.
 */
export function TypingIndicator() {
  const t = useTranslations("chat");
  return (
    <div className="flex items-center gap-2 text-sm text-gray-700">
      <span aria-hidden="true" className="flex gap-1">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="h-2 w-2 rounded-full bg-primary-600 motion-safe:animate-bounce"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
      <span>{t("thinking")}</span>
    </div>
  );
}
