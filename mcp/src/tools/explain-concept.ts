import { z } from 'zod';
import {
  blocksToText,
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
  sitePath,
  stringList,
  text,
  withLocaleFallback,
  type Locale,
  type ToolDeps,
} from './shared';

export const explainConceptInput = {
  term: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('The word as the user wrote it, e.g. "bank id", "personnummer", "LMA-kort". Spelling variants are fine.'),
  locale: localeInput,
  country: countryInput,
};

export const EXPLAIN_CONCEPT_DESCRIPTION =
  'Explain a Swedish term: what it is, why the user needs it, and related terms. Call this when the user asks what a word ' +
  'means, or uses a word that may be an official term (BankID, personnummer, samordningsnummer, LMA-kort, folkbokföring…), ' +
  'even misspelled or split ("bank id"). Matches the term, its slug and its known spelling variants.';

type ConceptRow = { documentId: string; term?: string; slug?: string; aliases?: unknown };
type MatchedBy = 'slug' | 'term' | 'alias';

/**
 * Find a concept by slug, term or alias (#8: "bank id" → BankID).
 *
 * Aliases are a JSON field, which Strapi cannot reliably filter on, so the
 * country's concepts are read (term/slug/aliases only — a small list) and
 * matched here, with spaces, hyphens and case ignored.
 */
async function findConcept(deps: ToolDeps, term: string, locale: Locale, country: string) {
  const wanted = normalizeTerm(term);
  const rows: ConceptRow[] = [];
  for (let page = 1; page <= LIMITS.conceptPages; page++) {
    const res = await deps.strapi.find<ConceptRow>('concepts', {
      locale,
      filters: countryFilter(country),
      fields: ['documentId', 'term', 'slug', 'aliases'],
      pagination: { page, pageSize: 100 },
    });
    rows.push(...res.data);
    if (page >= (res.meta?.pagination?.pageCount ?? 1)) break;
  }

  const rank: MatchedBy[] = ['slug', 'term', 'alias'];
  for (const by of rank) {
    const row = rows.find((r) =>
      by === 'alias'
        ? stringList(r.aliases).some((a) => normalizeTerm(a) === wanted)
        : normalizeTerm(by === 'slug' ? r.slug : r.term) === wanted,
    );
    if (row) return { row, matchedBy: by, rows };
  }
  return { row: null, matchedBy: null, rows };
}

export async function explainConcept(deps: ToolDeps, args: { term: string; locale?: Locale; country?: string }) {
  const requested = args.locale ?? DEFAULT_LOCALE;
  const country = args.country ?? DEFAULT_COUNTRY;
  let suggestions: Array<{ term: string | null; slug: string | null }> = [];

  const found = await withLocaleFallback(requested, async (locale) => {
    const { row, matchedBy, rows } = await findConcept(deps, args.term, locale, country);
    if (!row) {
      if (locale === requested) suggestions = suggest(rows, args.term);
      return null;
    }
    const res = await deps.strapi.find('concepts', {
      locale,
      filters: { documentId: { $eq: row.documentId } },
      populate: {
        country: { fields: ['code', 'name'] },
        relatedConcepts: { fields: ['term', 'slug', 'shortDefinition'] },
        provenance: PROVENANCE_POPULATE,
      },
      pagination: { page: 1, pageSize: 1 },
    });
    return res.data[0] ? { concept: res.data[0], matchedBy } : null;
  });

  if (!found) return { found: false as const, locale: requested, country, suggestions };

  const { value, locale } = found;
  const { concept, matchedBy } = value;
  const conceptCountry = countryOf(concept);
  return {
    found: true as const,
    contentType: 'concept' as const,
    matchedBy,
    term: text(concept.term),
    slug: text(concept.slug),
    shortDefinition: text(concept.shortDefinition),
    explanation: excerpt(blocksToText(concept.explanation), LIMITS.longTextChars),
    whyYouNeedIt: excerpt(blocksToText(concept.whyYouNeedIt), LIMITS.longTextChars),
    aliases: stringList(concept.aliases),
    relatedConcepts: (Array.isArray(concept.relatedConcepts) ? concept.relatedConcepts : []).map((c: any) => ({
      term: text(c?.term),
      slug: text(c?.slug),
      shortDefinition: text(c?.shortDefinition),
    })),
    locale,
    translationMissing: locale !== requested,
    country: conceptCountry,
    link: sitePath(locale, conceptCountry, `/concepts/${concept.slug}`),
    provenance: provenanceOf(concept),
  };
}

/** Partial matches ("samordning" → Samordningsnummer), so the chat can ask instead of guessing. */
function suggest(rows: ConceptRow[], term: string) {
  const wanted = normalizeTerm(term);
  if (wanted.length < 3) return [];
  return rows
    .filter((r) =>
      [r.term, r.slug, ...stringList(r.aliases)].some((v) => {
        const n = normalizeTerm(v);
        return n.length >= 3 && (n.includes(wanted) || wanted.includes(n));
      }),
    )
    .slice(0, 5)
    .map((r) => ({ term: text(r.term), slug: text(r.slug) }));
}
