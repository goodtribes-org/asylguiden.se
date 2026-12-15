import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { WifiOff } from "lucide-react";
import { SavedPages } from "@/components/offline/SavedPages";

/**
 * The offline page (#113). The service worker (public/sw.js) keeps one copy per
 * locale the reader has used and shows it for any page that needs the network
 * — chat, search, login, a guide that was never opened — when there is none.
 *
 * Not country-scoped, like the account pages: /<locale>/offline. Readable
 * without JavaScript; the list of saved pages and "try again" need it.
 */

type Props = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "offline" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function OfflinePage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <OfflineContent locale={locale} />;
}

function OfflineContent({ locale }: { locale: string }) {
  const t = useTranslations();

  return (
    <main className="max-w-2xl mx-auto px-4 py-12">
      <div className="flex items-center gap-3">
        <WifiOff className="h-7 w-7 shrink-0 text-gray-600" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-gray-900">{t("offline.title")}</h1>
      </div>
      <p className="mt-4 text-gray-700">{t("offline.body")}</p>
      <SavedPages />
      <p className="mt-8">
        <Link href={`/${locale}`} className="text-primary-700 underline hover:text-primary-800">
          {t("common.backToHome")}
        </Link>
      </p>
    </main>
  );
}
