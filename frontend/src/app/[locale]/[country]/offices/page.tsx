import { getTranslations, setRequestLocale } from "next-intl/server";
import { Clock, ExternalLink, MapPin, Navigation, Phone } from "lucide-react";
import { getOfficeAuthorities } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { countryDisplayName, countryPath } from "@/lib/countries";
import {
  directionsUrl,
  filterOffices,
  geoUri,
  officeAddressLine,
  officeFilterOptions,
  officeRows,
  telHref,
} from "@/lib/offices";
import { textDirection } from "@/lib/share";

type Props = {
  params: Promise<{ locale: string; country: string }>;
  searchParams: Promise<{ city?: string | string[]; authority?: string | string[] }>;
};

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Office finder (#114): where to go in person, per country. Plain HTML for low
 * bandwidth — no map, no tiles, no script. Filtering is a GET form, so it works
 * without JavaScript and a filtered list is a link that can be shared (guide
 * steps link here with `?authority=<slug>`).
 */
export default async function OfficesPage({ params, searchParams }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();

  const query = await searchParams;
  const city = first(query.city).trim();
  const authority = first(query.authority).trim();

  const base = countryPath(locale, country);
  const all = officeRows(await getOfficeAuthorities(locale, country), locale);
  const { cities, authorities } = officeFilterOptions(all, locale);
  const rows = filterOffices(all, { city, authority });
  // Directions need the address in a form a map app understands; the country's
  // English name geocodes everywhere, whatever language the page is in.
  const countryForAddress = countryDisplayName(country, "en");
  const filtered = Boolean(city || authority);

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[{ label: t("common.home"), href: base }, { label: t("offices.title") }]}
        className="mb-6 print:hidden"
      />

      <h1 className="text-3xl font-bold mb-2">{t("offices.title")}</h1>
      <p className="text-gray-600 mb-6">{t("offices.intro")}</p>

      {all.length > 0 && (
        <form method="get" className="mb-6 flex flex-wrap items-end gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 print:hidden">
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-900">
            {t("offices.city")}
            <select
              name="city"
              defaultValue={city}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900"
            >
              <option value="">{t("offices.anyCity")}</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-900">
            {t("offices.authority")}
            <select
              name="authority"
              defaultValue={authority}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900"
            >
              <option value="">{t("offices.anyAuthority")}</option>
              {authorities.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
          >
            {t("offices.filter")}
          </button>
          {filtered && (
            <a href={`${base}/offices`} className="py-2 text-sm text-primary-700 underline hover:text-primary-800">
              {t("offices.clearFilter")}
            </a>
          )}
        </form>
      )}

      <p role="status" className="mb-4 text-sm text-gray-600">
        {all.length === 0
          ? t("offices.none")
          : rows.length === 0
            ? t("offices.noneForFilter")
            : t("offices.count", { count: rows.length })}
      </p>

      {rows.length > 0 && (
        <ul className="space-y-4">
          {rows.map((row) => {
            const address = officeAddressLine(row);
            const directions = directionsUrl(row, countryForAddress);
            const geo = geoUri(row, countryForAddress);
            const fallback = row.authority.locale && row.authority.locale !== locale ? row.authority.locale : undefined;
            const site = row.authority.website ? hostname(row.authority.website) : null;

            return (
              <li key={row.key} className="rounded-lg border border-gray-200 bg-white p-5 break-inside-avoid">
                <h2 className="text-lg font-semibold text-gray-900">
                  <bdi lang={fallback}>{row.authority.name}</bdi>
                  {row.city && <span className="font-normal text-gray-600"> — <bdi>{row.city}</bdi></span>}
                </h2>
                {row.label && (
                  <p className="text-sm text-gray-700" lang={fallback} dir={fallback ? textDirection(fallback) : undefined}>
                    {row.label}
                  </p>
                )}

                <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  {address && (
                    <div>
                      <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                        <MapPin aria-hidden="true" className="h-4 w-4 text-gray-400" />
                        {t("offices.address")}
                      </dt>
                      {/* Addresses are written in the country's own script. */}
                      <dd className="text-gray-700">
                        <bdi dir="ltr">{address}</bdi>
                      </dd>
                    </div>
                  )}
                  {row.openingHours && (
                    <div>
                      <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                        <Clock aria-hidden="true" className="h-4 w-4 text-gray-400" />
                        {t("offices.openingHours")}
                      </dt>
                      <dd className="text-gray-700" lang={fallback} dir={fallback ? textDirection(fallback) : undefined}>
                        {row.openingHours}
                      </dd>
                    </div>
                  )}
                  {row.authority.phone && (
                    <div>
                      <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                        <Phone aria-hidden="true" className="h-4 w-4 text-gray-400" />
                        {t("offices.phone")}
                      </dt>
                      <dd className="text-gray-700">
                        <a href={telHref(row.authority.phone)} className="hover:underline">
                          <bdi dir="ltr">{row.authority.phone}</bdi>
                        </a>
                      </dd>
                    </div>
                  )}
                  {site && row.authority.website && (
                    <div>
                      <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                        <ExternalLink aria-hidden="true" className="h-4 w-4 text-gray-400 rtl:-scale-x-100" />
                        {t("offices.website")}
                      </dt>
                      <dd>
                        <a
                          href={row.authority.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary-700 underline hover:text-primary-800"
                        >
                          <bdi dir="ltr">{site}</bdi>
                        </a>
                      </dd>
                    </div>
                  )}
                </dl>

                {(row.authority.bookingRequired || row.authority.interpreterAvailable) && (
                  <ul className="mt-3 flex flex-wrap gap-2 text-xs">
                    {row.authority.bookingRequired && (
                      <li className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-900">{t("offices.bookingRequired")}</li>
                    )}
                    {row.authority.interpreterAvailable && (
                      <li className="rounded-full bg-primary-50 px-2.5 py-1 text-primary-800">{t("guide.interpreterAvailable")}</li>
                    )}
                  </ul>
                )}

                {row.notes && (
                  <p className="mt-3 text-sm text-gray-700" lang={fallback} dir={fallback ? textDirection(fallback) : undefined}>
                    {row.notes}
                  </p>
                )}

                {directions && (
                  <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm print:hidden">
                    <a
                      href={directions}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-primary-700 underline hover:text-primary-800"
                    >
                      <Navigation aria-hidden="true" className="h-4 w-4" />
                      {t("offices.directions")}
                    </a>
                    {geo && (
                      <a href={geo} className="text-primary-700 underline hover:text-primary-800">
                        {t("offices.openInMapApp")}
                      </a>
                    )}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-8 text-xs text-gray-500 print:hidden">{t("offices.privacyNote")}</p>
    </main>
  );
}
