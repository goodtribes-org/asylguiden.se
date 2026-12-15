import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { Inter, Noto_Sans_Arabic, Noto_Sans_Ethiopic } from "next/font/google";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CountryEmergencyBanner } from "@/components/layout/CountryNotices";
import { OfflineSupport } from "@/components/layout/OfflineSupport";
import { getActiveCountryCodes, getCountryNotices } from "@/lib/strapi";
import { countryDisplayName } from "@/lib/countries";
import "../globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

// Arabic and Ethiopic are not preloaded (#40). A preload is fetched on every
// page whatever its language, so a Swedish reader on 3G paid for both scripts
// up front. Without it, the @font-face rules are still on every page but carry
// a unicode-range, so the browser downloads a script's font only when text in
// that script is actually on the page. `display: "swap"` means the text shows
// in a system font meanwhile, never invisible.
const notoArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-noto-arabic",
  display: "swap",
  preload: false,
});

const notoEthiopic = Noto_Sans_Ethiopic({
  subsets: ["ethiopic"],
  variable: "--font-noto-ethiopic",
  display: "swap",
  preload: false,
});

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

// Installable app (#113): the manifest is per locale, so an installed app
// keeps its language, name and writing direction.
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common" });
  return {
    manifest: `/${locale}/manifest.webmanifest`,
    icons: { apple: "/icons/apple-touch-icon.png" },
    appleWebApp: { capable: true, title: t("siteName"), statusBarStyle: "default" },
  };
}

export const viewport: Viewport = {
  themeColor: "#1d4ed8",
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as typeof routing.locales[number])) {
    notFound();
  }

  setRequestLocale(locale);

  const messages = await getMessages();
  const t = await getTranslations("common");
  // Named in the reader's language, resolved here rather than in the browser.
  const countries = (await getActiveCountryCodes()).map((code) => ({
    code,
    name: countryDisplayName(code, locale),
  }));
  // On every page, not only the homepage: readers arrive on articles and
  // guides from search, and an urgent notice has to reach them there too.
  // Per country (#79): this layout has no country segment, so every active
  // country's banner and numbers come along and the client picks the URL's.
  const notices = await getCountryNotices(locale);
  // Persian is right-to-left too, not only Arabic.
  const isRTL = ["ar", "fa"].includes(locale);
  const dir = isRTL ? "rtl" : "ltr";

  // Every font variable is declared on every page, deliberately.
  // globals.css builds --font-sans as a stack referencing all of them; a
  // var() that cannot be substituted makes the whole custom property invalid
  // at computed-value time, so defining only one of them (as this did before)
  // left --font-sans invalid and dropped the page to a browser default.
  // Which script actually renders is decided by the stack order, not by which
  // variable happens to exist.
  const fontClass = `${inter.variable} ${notoArabic.variable} ${notoEthiopic.variable} font-sans`;

  return (
    <html lang={locale} dir={dir}>
      <body className={`${fontClass} antialiased bg-white text-gray-900`}>
        <NextIntlClientProvider messages={messages}>
          {/* First focusable element: lets keyboard and switch users jump
              past the header on every page (WCAG 2.4.1). */}
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-primary-700 focus:shadow-lg focus:ring-2 focus:ring-primary-500"
          >
            {t("skipToContent")}
          </a>
          <CountryEmergencyBanner notices={notices} />
          <Header countries={countries} />
          {/* "Offline – saved copy from <date>" when the service worker answered (#113). */}
          <OfflineSupport />
          <div id="main-content" tabIndex={-1} className="min-h-screen focus:outline-none">
            {children}
          </div>
          <Footer notices={notices} />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
