import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";

/**
 * Web app manifest per locale (#113): /<locale>/manifest.webmanifest, linked
 * from the locale layout. One manifest per language, so an installed app
 * opens in the language it was installed from, with its name in that language
 * and the right writing direction (ar and fa are right-to-left).
 *
 * `start_url` is the bare locale; the middleware sends it on to the reader's
 * country, and offline the service worker shows the newest saved home page.
 */

export const dynamic = "force-static";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!(routing.locales as readonly string[]).includes(locale)) {
    return new Response("Not found", { status: 404 });
  }
  const t = await getTranslations({ locale, namespace: "common" });

  const manifest = {
    id: `/${locale}`,
    name: t("siteName"),
    short_name: t("siteName"),
    description: t("siteDescription"),
    lang: locale,
    dir: ["ar", "fa"].includes(locale) ? "rtl" : "ltr",
    start_url: `/${locale}`,
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1d4ed8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };

  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
  });
}
