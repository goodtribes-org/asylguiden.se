import { z } from 'zod';
import {
  countryInput,
  DEFAULT_COUNTRY,
  DEFAULT_LOCALE,
  excerpt,
  LIMITS,
  localeInput,
  PROVENANCE_POPULATE,
  provenanceOf,
  sitePath,
  text,
  type Locale,
  type Provenance,
  type ToolDeps,
} from './shared';

export const SEARCH_CONTENT_TYPES = ['article', 'guide', 'step', 'concept', 'authority', 'faq', 'community-tip'] as const;
type SearchContentType = (typeof SEARCH_CONTENT_TYPES)[number];

export const searchKnowledgeInput = {
  query: z.string().trim().min(1).max(200).describe("The user's question or key words, in any language."),
  locale: localeInput,
  country: countryInput,
  contentType: z
    .enum(SEARCH_CONTENT_TYPES)
    .optional()
    .describe('Only this kind of content. "step" = one step of a guide. Omit to search everything.'),
  category: z
    .string()
    .regex(/^[a-z0-9-]{1,80}$/)
    .optional()
    .describe('Life-area slug, e.g. "boende", "arbete-och-inkomst", "halsa-och-vard". Includes its subcategories.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIMITS.searchHitsMax)
    .optional()
    .describe(`Max hits, default ${LIMITS.searchHitsDefault}, at most ${LIMITS.searchHitsMax}.`),
};

export const SEARCH_KNOWLEDGE_DESCRIPTION =
  'Search all asylguiden.se content: guides, single guide steps, concepts, authorities, articles, FAQs and community tips. ' +
  'Call this first for any question about life in Sweden as a refugee or newcomer (permits, personnummer, housing, work, ' +
  'healthcare, banks, school) when you do not already know the exact guide, concept or authority. Returns short excerpts, ' +
  'not full texts — follow up with get_guide, get_step, explain_concept or find_authority. Official content and user-written ' +
  'community tips come back in separate lists; never present a community tip as official information.';

interface IndexHit {
  documentId: string;
  contentType: SearchContentType;
  title?: string;
  summary?: string;
  slug?: string | null;
  locale?: string | null;
  country?: string | null;
  category?: string | null;
  verificationStatus?: string | null;
  parentDocumentId?: string;
  guideTitle?: string;
  stepKey?: string | null;
  stepNumber?: number;
}

export interface SearchHitView {
  contentType: SearchContentType;
  title: string | null;
  excerpt: string | null;
  link: string | null;
  slug: string | null;
  locale: string;
  country: string;
  category: string | null;
  /** For a step or tip: the guide it belongs to, and the step's key (for get_step). */
  guide?: { title: string | null; slug: string | null; stepKey: string | null; stepNumber: number | null };
  provenance: Provenance;
}

/** Where provenance and publication are checked for each hit type. */
const COLLECTION: Record<SearchContentType, { collection: string; hasProvenance: boolean }> = {
  article: { collection: 'articles', hasProvenance: true },
  guide: { collection: 'guides', hasProvenance: true },
  step: { collection: 'guides', hasProvenance: true },
  concept: { collection: 'concepts', hasProvenance: true },
  authority: { collection: 'authorities', hasProvenance: true },
  faq: { collection: 'faqs', hasProvenance: false },
  'community-tip': { collection: 'community-tips', hasProvenance: true },
};

const RETRIEVE = [
  'documentId',
  'contentType',
  'title',
  'summary',
  'slug',
  'locale',
  'country',
  'category',
  'verificationStatus',
  'parentDocumentId',
  'guideTitle',
  'stepKey',
  'stepNumber',
];

/**
 * Shorter queries to retry with when a search finds nothing (#88), longest
 * first. Meilisearch v1.6 relaxes a query only by dropping words from its END
 * (`matchingStrategy: last`), so a question whose FIRST word no document
 * contains ("skillnad samordningsnummer och personnummer") finds nothing however
 * well the rest matches. Capped: the query is user input and each suffix is one
 * more search. Mirrors frontend/src/lib/search-fallback.ts.
 */
export const MAX_FALLBACK_SEARCHES = 8;

export function fallbackQueries(query: string, max = MAX_FALLBACK_SEARCHES): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const suffixes: string[] = [];
  for (let start = 1; start < words.length && suffixes.length < max; start++) {
    suffixes.push(words.slice(start).join(' '));
  }
  return suffixes;
}

export async function searchKnowledge(
  deps: ToolDeps,
  args: { query: string; locale?: Locale; country?: string; contentType?: SearchContentType; category?: string; limit?: number },
) {
  const locale = args.locale ?? DEFAULT_LOCALE;
  const country = args.country ?? DEFAULT_COUNTRY;
  const limit = Math.min(args.limit ?? LIMITS.searchHitsDefault, LIMITS.searchHitsMax);

  // Every attribute filtered on must be filterable in backend SEARCH_SETTINGS.
  const filter = [`locale = ${quote(locale)}`];
  filter.push(
    country === DEFAULT_COUNTRY ? `(country = ${quote(country)} OR country IS NULL)` : `country = ${quote(country)}`,
  );
  if (args.contentType) filter.push(`contentType = ${quote(args.contentType)}`);
  if (args.category) filter.push(anyOf('category', [args.category, ...(await subcategories(deps, args.category))]));

  // A few spare hits: any that Strapi no longer has published are dropped below.
  const searchFor = (q: string) =>
    deps.meili.search<IndexHit>({ q, filter, limit: limit + 3, attributesToRetrieve: RETRIEVE });

  let result = await searchFor(args.query);
  // Found nothing: retry without the leading words (#88) — the same rule as the
  // website's searchContent(). A query with hits is never retried.
  if (result.hits.length === 0) {
    for (const shorter of fallbackQueries(args.query)) {
      const retry = await searchFor(shorter);
      if (retry.hits.length > 0) {
        result = retry;
        break;
      }
    }
  }

  const provenance = await publishedProvenance(deps, result.hits, locale);
  const views: SearchHitView[] = [];
  for (const hit of result.hits) {
    const entity = provenance.get(sourceKey(hit));
    // Not in Strapi's published set (unpublished since it was indexed, or a
    // draft that leaked into the index): never shown.
    if (entity === undefined) continue;
    views.push(toView(hit, entity, locale, country));
    if (views.length === limit) break;
  }

  return {
    locale,
    country,
    official: views.filter((v) => v.provenance.provenanceType === 'official'),
    // A separate list, not a flag on a mixed one: a flag is lost when a model
    // summarises; a list of its own is hard to confuse (criterion 3).
    community: views.filter((v) => v.provenance.provenanceType === 'community'),
    truncated: (result.estimatedTotalHits ?? result.hits.length) > views.length,
  };
}

function toView(hit: IndexHit, entity: Record<string, any> | null, locale: string, country: string): SearchHitView {
  const isTip = hit.contentType === 'community-tip';
  const view: SearchHitView = {
    contentType: hit.contentType,
    title: text(hit.title),
    excerpt: excerpt(hit.summary, LIMITS.excerptChars),
    link: linkFor(hit, locale, country),
    slug: text(hit.slug),
    locale: text(hit.locale) ?? locale,
    country: text(hit.country) ?? DEFAULT_COUNTRY,
    category: text(hit.category),
    // FAQs carry no provenance component: they read as needs-review, unsourced.
    provenance: provenanceOf(entity, { community: isTip }),
  };
  if (hit.contentType === 'step' || isTip) {
    view.guide = {
      title: text(hit.guideTitle),
      slug: text(hit.slug),
      stepKey: text(hit.stepKey),
      stepNumber: typeof hit.stepNumber === 'number' ? hit.stepNumber : null,
    };
  }
  return view;
}

/** The Strapi entity a hit's provenance comes from: a step's is its guide's. */
function sourceKey(hit: IndexHit): string {
  const { collection } = COLLECTION[hit.contentType] ?? COLLECTION.article;
  const id = hit.contentType === 'step' ? hit.parentDocumentId : hit.documentId;
  return `${collection}:${id}`;
}

/**
 * The index stores `verificationStatus` but not `sourceUrl` or
 * `lastVerifiedAt`, so provenance is read from Strapi — one request per
 * collection, not per hit. The same request confirms each hit is still
 * PUBLISHED; anything Strapi does not return is dropped by the caller.
 * Fails as a whole rather than answering with provenance it could not read.
 */
async function publishedProvenance(
  deps: ToolDeps,
  hits: IndexHit[],
  locale: string,
): Promise<Map<string, Record<string, any> | null>> {
  const byCollection = new Map<string, { ids: Set<string>; hasProvenance: boolean }>();
  for (const hit of hits) {
    const meta = COLLECTION[hit.contentType];
    if (!meta) continue;
    const id = hit.contentType === 'step' ? hit.parentDocumentId : hit.documentId;
    if (!id) continue;
    const entry = byCollection.get(meta.collection) ?? { ids: new Set<string>(), hasProvenance: meta.hasProvenance };
    entry.ids.add(id);
    byCollection.set(meta.collection, entry);
  }

  const found = new Map<string, Record<string, any> | null>();
  await Promise.all(
    [...byCollection].map(async ([collection, { ids, hasProvenance }]) => {
      const res = await deps.strapi.find(collection, {
        locale,
        filters: { documentId: { $in: [...ids] } },
        fields: ['documentId'],
        ...(hasProvenance
          ? {
              populate: {
                provenance:
                  collection === 'community-tips' ? { fields: ['verificationStatus'] } : PROVENANCE_POPULATE,
              },
            }
          : {}),
        pagination: { page: 1, pageSize: ids.size },
      });
      for (const entity of res.data) found.set(`${collection}:${entity.documentId}`, hasProvenance ? entity : null);
    }),
  );
  return found;
}

/** Child category slugs, so a life area also matches what is filed beneath it (#11). */
async function subcategories(deps: ToolDeps, slug: string): Promise<string[]> {
  // Categories are only written in the source locale; slugs are shared.
  const res = await deps.strapi.find('categories', {
    locale: DEFAULT_LOCALE,
    filters: { slug: { $eq: slug } },
    fields: ['slug'],
    populate: { children: { fields: ['slug'] } },
  });
  const children = res.data[0]?.children;
  return Array.isArray(children) ? children.map((c: any) => text(c?.slug)).filter((s): s is string => s !== null) : [];
}

/** Same paths as the frontend's search-links.ts. Authorities have no page yet. */
function linkFor(hit: IndexHit, locale: string, country: string): string | null {
  if (hit.contentType === 'faq') return sitePath(locale, country, `/faq#faq-${encodeURIComponent(hit.documentId)}`);
  const slug = text(hit.slug);
  if (!slug) return null;
  switch (hit.contentType) {
    case 'article':
      return sitePath(locale, country, `/articles/${slug}`);
    case 'guide':
      return sitePath(locale, country, `/guides/${slug}`);
    case 'step':
      return sitePath(locale, country, `/guides/${slug}${hit.stepKey ? `#step-${encodeURIComponent(hit.stepKey)}` : ''}`);
    case 'concept':
      return sitePath(locale, country, `/concepts/${slug}`);
    case 'community-tip':
      return sitePath(locale, country, `/guides/${slug}#community-tips`);
    default:
      return null;
  }
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function anyOf(attribute: string, values: readonly string[]): string {
  return `${attribute} IN [${values.map(quote).join(', ')}]`;
}
