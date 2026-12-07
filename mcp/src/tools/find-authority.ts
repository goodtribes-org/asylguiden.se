import { z } from 'zod';
import { officeList } from './get-guide';
import {
  blocksToText,
  bool,
  countryFilter,
  countryInput,
  countryOf,
  DEFAULT_COUNTRY,
  DEFAULT_LOCALE,
  excerpt,
  LIMITS,
  localeInput,
  normalizeTerm,
  PROVENANCE_POPULATE,
  provenanceOf,
  stringList,
  text,
  withLocaleFallback,
  type Locale,
  type ToolDeps,
} from './shared';

export const findAuthorityInput = {
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe('Authority name or slug, e.g. "Skatteverket", "migrationsverket", "1177". Part of a name works.'),
  country: countryInput,
  locale: localeInput,
};

export const FIND_AUTHORITY_DESCRIPTION =
  'Get an authority or organisation\'s contact details: website, phone, whether an interpreter is available, languages ' +
  'served, whether booking is needed, offices and opening hours. Call this when the user asks how to contact, visit or call ' +
  'an authority, or needs an interpreter. A null phone means no verified number is on record — say so and point to the ' +
  'website; never supply a number from memory.';

export async function findAuthority(deps: ToolDeps, args: { name: string; country?: string; locale?: Locale }) {
  const requested = args.locale ?? DEFAULT_LOCALE;
  const country = args.country ?? DEFAULT_COUNTRY;
  const slugish = args.name.toLowerCase().replace(/\s+/g, '-');

  const found = await withLocaleFallback(requested, async (locale) => {
    const res = await deps.strapi.find('authorities', {
      locale,
      filters: {
        $and: [countryFilter(country), { $or: [{ slug: { $eq: slugish } }, { name: { $containsi: args.name } }] }],
      },
      populate: { country: { fields: ['code'] }, offices: true, provenance: PROVENANCE_POPULATE },
      pagination: { page: 1, pageSize: LIMITS.authorityMatches },
    });
    return res.data.length ? res.data : null;
  });

  if (!found) return { found: false as const, locale: requested, country, authorities: [] };

  // An exact slug or name match first, then the partial ones.
  const wanted = normalizeTerm(args.name);
  const exact = (a: Record<string, any>) => normalizeTerm(a.slug) === wanted || normalizeTerm(a.name) === wanted;
  const sorted = [...found.value].sort((a, b) => Number(exact(b)) - Number(exact(a)));

  return {
    found: true as const,
    locale: found.locale,
    translationMissing: found.locale !== requested,
    country,
    authorities: sorted.map((a) => ({
      contentType: 'authority' as const,
      name: text(a.name),
      slug: text(a.slug),
      type: text(a.type),
      whatTheyDo: excerpt(blocksToText(a.whatTheyDo), LIMITS.longTextChars),
      website: text(a.website),
      // Null when the CMS has none — deliberately empty on every seeded
      // authority (#9). Never generated (#27).
      phone: text(a.phone),
      interpreterAvailable: bool(a.interpreterAvailable),
      languagesSupported: stringList(a.languagesSupported),
      bookingRequired: bool(a.bookingRequired),
      offices: officeList(a.offices),
      country: countryOf(a),
      // Authorities have no page on the site yet.
      link: null,
      provenance: provenanceOf(a),
    })),
  };
}
