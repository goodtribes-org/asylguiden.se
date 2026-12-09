/**
 * All date formatting for content goes through here (#16).
 *
 * Dates on this site are Swedish authority dates: deadlines, decision dates,
 * when a page was last checked. They must be shown in the Gregorian calendar
 * in every language. `Intl` with plain `fa` renders the Persian solar calendar
 * (15 March 2026 becomes ۲۴ اسفند ۱۴۰۴), which a reader cannot match against a
 * letter from Migrationsverket. So every locale is formatted with the
 * `-u-ca-gregory` extension: the calendar is forced, while month names and
 * digits stay the locale's own (Persian still gets ۱۵ مارس ۲۰۲۶).
 *
 * This is a reversible default pending a product decision: to show the solar
 * calendar again (or alongside), change `dateLocale` only.
 */
export function dateLocale(locale: string): string {
  return locale.includes("-u-") ? locale : `${locale}-u-ca-gregory`;
}

/** Article dates: "15 mars 2026". Keeps the existing locale mapping. */
export function formatDate(dateString: string, locale: string): string {
  const tag = locale === "ar" ? "ar-SA" : locale === "sv" ? "sv-SE" : "en-US";
  return new Date(dateString).toLocaleDateString(dateLocale(tag), {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * When a human last checked a piece of content. `null` for a missing or
 * unparseable value, so callers show "not checked" — never "Invalid Date".
 */
export function formatVerifiedAt(value: string | undefined, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(locale), { dateStyle: "long" }).format(date);
}
