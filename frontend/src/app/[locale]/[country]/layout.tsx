import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getActiveCountryCodes } from "@/lib/strapi";
import { countryDisplayName, countryPath, isCountryCode } from "@/lib/countries";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string; country: string }>;
};

/**
 * Locales × active countries only. Every country added multiplies the number
 * of statically built pages, so inactive ones are rendered on demand (and then
 * only to say they are not covered yet).
 */
export async function generateStaticParams() {
  const countries = await getActiveCountryCodes();
  return countries.map((country) => ({ country }));
}

export default async function CountryLayout({ children, params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);

  // A segment that is not a country code at all (e.g. a mistyped route) is a
  // plain 404. Real country codes are handled below.
  if (!isCountryCode(country)) {
    notFound();
  }

  const activeCountries = await getActiveCountryCodes();

  // A country the site does not publish for yet is a real state, not an error:
  // say so plainly and point to what exists, rather than rendering empty lists
  // that look like a broken site.
  if (!activeCountries.includes(country)) {
    return (
      <CountryNotCovered locale={locale} country={country} activeCountries={activeCountries} />
    );
  }

  return children;
}

function CountryNotCovered({
  locale,
  country,
  activeCountries,
}: {
  locale: string;
  country: string;
  activeCountries: string[];
}) {
  const t = useTranslations("country");
  const name = countryDisplayName(country, locale);

  return (
    <main className="max-w-2xl mx-auto px-4 py-16 text-center">
      <h1 className="text-3xl font-bold mb-4">{t("notCoveredTitle", { country: name })}</h1>
      <p className="text-gray-600 mb-8">{t("notCoveredBody", { country: name })}</p>
      <ul className="flex flex-wrap justify-center gap-3">
        {activeCountries.map((code) => (
          <li key={code}>
            <Link
              href={countryPath(locale, code)}
              className="inline-block rounded-lg bg-primary-600 px-5 py-2.5 text-white font-medium hover:bg-primary-700 transition-colors"
            >
              {countryDisplayName(code, locale)}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
