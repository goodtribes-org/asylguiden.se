// Country dimension of the site (#31).
//
// URLs are /<locale>/<country>/… — locale first, because every existing link
// and next-intl's own routing already start from it. Locale and country are
// independent: someone reading Somali in Sweden is /so/se/…, and nothing here
// ever derives one from the other.
//
// The URL is the source of truth for which country a page shows. The cookie
// below is only consulted when a URL has no country in it yet (old links, the
// bare /<locale> root), to decide where to send the reader. Pages therefore
// stay statically renderable, and a shared link opens the same country for
// whoever receives it.
//
// This module has no imports on purpose: middleware.ts runs it on the edge.

/** The one place the default lives. Sweden is the only country with content. */
export const DEFAULT_COUNTRY = "se";

/**
 * Cookie holding the reader's chosen country — a two-letter code and nothing
 * else. Which country someone looks at says something about them; it is kept
 * functional (where to redirect), never used for tracking.
 */
export const COUNTRY_COOKIE = "NEXT_COUNTRY";
export const COUNTRY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Top-level routes that are scoped by country. Account routes (login,
 * register, profile, bookmarks) deliberately are not: a bookmark list belongs
 * to a person, not to a country.
 *
 * Used by the middleware to redirect pre-#31 URLs such as /sv/articles/<slug>
 * to /sv/<country>/articles/<slug> instead of letting them 404. Add a route
 * here in the change that adds its page under app/[locale]/[country]/.
 */
export const COUNTRY_SCOPED_ROUTES = ["articles", "categories", "search", "guides", "concepts", "faq", "chat", "offices"] as const;

/** Account routes. Protected ones are listed separately in middleware.ts. */
export const ACCOUNT_ROUTES = ["login", "register", "profile", "bookmarks"] as const;

/** ISO 3166-1 alpha-2, lower case — the form `country.code` is stored in. */
export function isCountryCode(value: string | undefined | null): value is string {
  return typeof value === "string" && /^[a-z]{2}$/.test(value);
}

/** Path prefix for country-scoped links: `/sv/se`. */
export function countryPath(locale: string, country: string): string {
  return `/${locale}/${country}`;
}

/**
 * The country's name in the reader's language — not a flag. Flags stand for
 * states, and for this audience conflating the two is particularly unhappy.
 * Falls back to the CMS name, then to the code itself.
 */
export function countryDisplayName(code: string, locale: string, fallback?: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase());
    if (name && name.toLowerCase() !== code.toLowerCase()) return name;
  } catch {
    // Unsupported locale in this runtime's ICU data: use the fallback.
  }
  return fallback ?? code.toUpperCase();
}
