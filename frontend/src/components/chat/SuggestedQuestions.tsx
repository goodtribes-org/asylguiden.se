import { useTranslations } from "next-intl";

export interface LifeAreaOption {
  id: number;
  name: string;
}

/**
 * Starter questions, one per life area (#28, #11), so an empty box is not a
 * dead end for someone who does not know what to ask.
 *
 * Built from the life areas in the CMS — already translated content — rather
 * than a hand-written list that goes stale as content grows. Only the sentence
 * frame is a UI string.
 */
export function SuggestedQuestions({
  areas,
  onPick,
  disabled,
}: {
  areas: LifeAreaOption[];
  onPick: (question: string) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("chat");
  if (areas.length === 0) return null;

  return (
    <section aria-labelledby="chat-suggestions" className="mt-6">
      <h2 id="chat-suggestions" className="mb-3 text-base font-semibold text-gray-900">
        {t("suggestionsHeading")}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {areas.map((area) => {
          const question = t("suggestion", { area: area.name });
          return (
            <li key={area.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(question)}
                className="rounded-full border border-primary-600 bg-white px-4 py-2 text-start text-sm text-primary-700 hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50"
              >
                {question}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
