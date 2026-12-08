import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";

/**
 * Privacy policy (#29) — what happens to what people write in the chat — and
 * the anonymous usage statistics (#41).
 *
 * The text lives in messages/*.json (`privacy.*`) so it exists in every
 * locale; decisions and technical detail are in docs/beslutslogg.md #20 and
 * #23, docs/ops/chatt-integritet.md and docs/ops/anvandningsstatistik.md. Change the text there and here together: a
 * policy that drifts from what the code does is worse than none.
 *
 * Not country-scoped, like the account pages: /<locale>/privacy.
 */

type Props = {
  params: Promise<{ locale: string }>;
};

/** Locales whose policy text was written by a fluent author; the rest show the machine-draft notice. */
const REVIEWED_LOCALES = new Set(["sv", "en"]);

const SECTIONS = [
  ["sentHeading", "sent"],
  ["storedHeading", "stored"],
  ["historyHeading", "history"],
  ["logsHeading", "logs"],
  ["limitsHeading", "limits"],
  ["statsHeading", "stats"],
  ["adviceHeading", "advice"],
] as const;

const USAGE_SECTIONS = [
  ["usageCountedHeading", "usageCounted"],
  ["usageSearchHeading", "usageSearch"],
  ["usageNeverHeading", "usageNever"],
  ["usageOptOutHeading", "usageOptOut"],
] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "privacy" });
  return { title: t("title") };
}

export default async function PrivacyPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <PrivacyContent locale={locale} />;
}

function PrivacyContent({ locale }: { locale: string }) {
  const t = useTranslations();

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[{ label: t("common.home"), href: `/${locale}` }, { label: t("privacy.title") }]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-2">{t("privacy.title")}</h1>
      <p className="text-gray-600 mb-6">{t("privacy.intro")}</p>

      {!REVIEWED_LOCALES.has(locale) && (
        <p className="mb-6 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>{t("trust.machineDraft.label")}.</strong> {t("trust.machineDraft.meaning")}
        </p>
      )}

      <p className="mb-8 rounded-md border border-red-200 bg-red-50 px-4 py-3 font-semibold text-red-900">
        {t("privacy.emergency")}
      </p>

      <section aria-labelledby="privacy-chat">
        <h2 id="privacy-chat" className="text-2xl font-semibold mb-4">
          {t("privacy.chatHeading")}
        </h2>
        <div className="space-y-6">
          {SECTIONS.map(([heading, body]) => (
            <div key={heading}>
              <h3 className="text-lg font-semibold mb-1">{t(`privacy.${heading}`)}</h3>
              <p className="text-gray-700 leading-relaxed">{t(`privacy.${body}`)}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="privacy-usage" className="mt-12">
        <h2 id="privacy-usage" className="text-2xl font-semibold mb-4">
          {t("privacy.usageHeading")}
        </h2>
        <p className="text-gray-700 leading-relaxed mb-6">{t("privacy.usageIntro")}</p>
        <div className="space-y-6">
          {USAGE_SECTIONS.map(([heading, body]) => (
            <div key={heading}>
              <h3 className="text-lg font-semibold mb-1">{t(`privacy.${heading}`)}</h3>
              <p className="text-gray-700 leading-relaxed">{t(`privacy.${body}`)}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
