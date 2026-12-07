"use client";

import { useTranslations } from "next-intl";
import { Phone } from "lucide-react";
import { useCountry } from "@/hooks/useCountry";
import { DEFAULT_COUNTRY } from "@/lib/countries";
import type { CountryNotices } from "@/lib/strapi";
import type { EmergencyNumber } from "@/types";
import { EmergencyBanner } from "./EmergencyBanner";

/**
 * Emergency banner and numbers for the URL's country (#79).
 *
 * The locale layout renders these on every page but has no country segment,
 * so the data for every active country comes in and the client picks one.
 * Routes without a country (login, profile, bookmarks) show the default
 * country's — the same country unassigned content belongs to.
 */
function useCountryNotice(notices: CountryNotices) {
  const country = useCountry() ?? DEFAULT_COUNTRY;
  return (
    notices.byCountry[country] ?? { banner: notices.fallbackBanner, emergencyNumbers: [] }
  );
}

/** `tel:` link target, or null when the text has no digits to dial. */
function telHref(number: string): string | null {
  const dialable = number.replace(/[^\d+]/g, "");
  return /\d/.test(dialable) ? `tel:${dialable}` : null;
}

function NumberLink({ entry, className }: { entry: EmergencyNumber; className: string }) {
  const href = telHref(entry.number);
  return href ? (
    <a href={href} dir="ltr" className={className}>
      {entry.number}
    </a>
  ) : (
    <span dir="ltr" className={className}>
      {entry.number}
    </span>
  );
}

export function CountryEmergencyBanner({ notices }: { notices: CountryNotices }) {
  const t = useTranslations("emergencyNumbers");
  const { banner, emergencyNumbers } = useCountryNotice(notices);
  if (!banner) return null;
  return (
    <EmergencyBanner banner={banner}>
      {emergencyNumbers.length > 0 && (
        <p className="mt-1 text-sm">
          <span className="font-semibold">{t("title")}:</span>{" "}
          {emergencyNumbers.map((entry, i) => (
            <span key={entry.id ?? i}>
              {i > 0 && " · "}
              <span dir="auto">{entry.label}</span>{" "}
              <NumberLink entry={entry} className="font-semibold underline underline-offset-2" />
            </span>
          ))}
        </p>
      )}
    </EmergencyBanner>
  );
}

/** The country's emergency numbers and helplines, for the footer. */
export function EmergencyNumbers({ notices }: { notices: CountryNotices }) {
  const t = useTranslations("emergencyNumbers");
  const { emergencyNumbers } = useCountryNotice(notices);
  if (emergencyNumbers.length === 0) return null;
  return (
    <section aria-labelledby="emergency-numbers-heading" className="mb-8">
      <h3
        id="emergency-numbers-heading"
        className="flex items-center gap-2 text-lg font-semibold text-gray-900 mb-3"
      >
        <Phone className="h-5 w-5 text-primary-600" aria-hidden="true" />
        {t("title")}
      </h3>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 text-sm">
        {emergencyNumbers.map((entry, i) => (
          <li key={entry.id ?? i}>
            <span dir="auto" className="block font-medium text-gray-900">
              {entry.label}
            </span>
            <NumberLink
              entry={entry}
              className="text-lg font-semibold text-primary-700 hover:text-primary-800"
            />
            {(entry.description || entry.availability) && (
              <span dir="auto" className="block text-gray-600">
                {[entry.description, entry.availability].filter(Boolean).join(" — ")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
