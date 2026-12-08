"use client";

import { useParams } from "next/navigation";
import { useLocale } from "next-intl";
import { isCountryCode } from "@/lib/countries";

/**
 * The country in the current URL, or null on routes that are not
 * country-scoped (login, profile, bookmarks). The URL is the source of truth
 * (#31) — this never falls back to the cookie, so server and client render
 * the same thing.
 */
export function useCountry(): string | null {
  const params = useParams<{ country?: string }>();
  return isCountryCode(params?.country) ? params.country : null;
}

/**
 * Prefix for links to country-scoped pages: `/sv/se`, or just `/sv` where the
 * URL has no country — the middleware then sends the reader to their chosen
 * country.
 */
export function useContentBase(): string {
  const locale = useLocale();
  const country = useCountry();
  return country ? `/${locale}/${country}` : `/${locale}`;
}
