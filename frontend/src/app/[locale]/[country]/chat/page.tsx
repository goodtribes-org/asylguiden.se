import { connection } from "next/server";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { getLifeAreas } from "@/lib/strapi";
import { isChatConfigured } from "@/lib/chat/config";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { ChatLoader } from "@/components/chat/ChatLoader";
import { ChatUnavailable } from "@/components/chat/ChatUnavailable";
import { countryPath } from "@/lib/countries";

type Props = {
  params: Promise<{ locale: string; country: string }>;
};

/** Starter questions shown on an empty chat; more is a wall on a phone. */
const MAX_SUGGESTIONS = 6;

/**
 * The chat page (#28). Country-scoped like the content it answers from, and
 * the country is sent with each question as context (#27).
 */
export default async function ChatPage({ params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);
  // Whether a key is configured is a runtime fact, not a build-time one: the
  // image is built without it. Render per request.
  await connection();

  const t = await getTranslations();
  const base = countryPath(locale, country);
  const available = isChatConfigured();

  let areas: { id: number; name: string }[] = [];
  if (available) {
    try {
      areas = (await getLifeAreas(locale)).data
        .slice(0, MAX_SUGGESTIONS)
        .map((area) => ({ id: area.id, name: area.name }));
    } catch {
      // Strapi down: the chat still works, just without starter questions.
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 md:py-8">
      <Breadcrumbs items={[{ label: t("common.home"), href: base }, { label: t("chat.title") }]} className="mb-4" />
      <h1 className="mb-2 text-2xl font-bold md:text-3xl">{t("chat.title")}</h1>
      <p className="mb-6 text-gray-700">{t("chat.intro")}</p>

      {available ? (
        <>
          <noscript>
            <p className="rounded-lg border border-gray-300 bg-gray-50 p-4">{t("chat.needsJavaScript")}</p>
          </noscript>
          <ChatLoader locale={locale} country={country} isRTL={["ar", "fa"].includes(locale)} areas={areas} />
        </>
      ) : (
        <ChatUnavailable base={base} />
      )}
    </main>
  );
}
