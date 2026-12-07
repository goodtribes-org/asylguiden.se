import { DEFAULT_LOCALE, localeInput, provenanceOf, stringList, text, type Locale, type ToolDeps } from './shared';

export const listCountriesInput = { locale: localeInput };

export const LIST_COUNTRIES_DESCRIPTION =
  'List the countries asylguiden.se has content for, and which are active. Call this when the user asks about, or is ' +
  'in, a country other than Sweden, or asks what the service covers — so you can say "we only cover Sweden so far" ' +
  'instead of guessing.';

/**
 * Countries from the CMS (#6), never a hard-coded list, so coverage grows with
 * the data.
 *
 * `country` is localized and a request without a locale returns an EMPTY list
 * (#6) — which would read as "no countries". An explicit locale is therefore
 * always sent: the default one (where countries are created) and the
 * requested one, merged on `code` (not localized, like `isActive`), with
 * names from the requested locale where it has them.
 */
export async function listCountries(deps: ToolDeps, args: { locale?: Locale }) {
  const locale = args.locale ?? DEFAULT_LOCALE;
  const fetchIn = (l: Locale) =>
    deps.strapi.find('countries', {
      locale: l,
      fields: ['code', 'name', 'isActive', 'defaultLocale', 'contentLocales'],
      sort: ['code:asc'],
      pagination: { page: 1, pageSize: 100 },
    });

  const [base, localized] = await Promise.all([
    fetchIn(DEFAULT_LOCALE),
    locale === DEFAULT_LOCALE ? null : fetchIn(locale),
  ]);
  const byCode = new Map<string, Record<string, any>>();
  for (const c of [...base.data, ...(localized?.data ?? [])]) {
    const code = text(c.code);
    if (code) byCode.set(code, { ...byCode.get(code), ...c, name: text(c.name) ?? byCode.get(code)?.name });
  }

  const countries = [...byCode.values()].map((c) => ({
    code: text(c.code),
    name: text(c.name),
    isActive: c.isActive === true,
    defaultLocale: text(c.defaultLocale),
    contentLocales: stringList(c.contentLocales),
  }));

  return {
    countries,
    activeCountries: countries.filter((c) => c.isActive).map((c) => c.code),
    // The list is the site's own configuration, not a sourced claim: no source,
    // never human-verified against one. Carried anyway — every tool answer has
    // provenance, and a missing one must not read as "checked".
    provenance: provenanceOf(null),
  };
}
