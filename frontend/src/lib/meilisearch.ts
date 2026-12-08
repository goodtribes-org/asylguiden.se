import { MeiliSearch } from "meilisearch";
import { SEARCH_CONTENT_TYPES } from "@/types";
import { HIGHLIGHT_POST, HIGHLIGHT_PRE } from "@/lib/highlight";
import { DEFAULT_COUNTRY } from "@/lib/countries";
import { fallbackQueries } from "@/lib/search-fallback";
import type { SearchContentType, SearchResult, VerificationStatus } from "@/types";

// Server-side only. Import this from server components and route handlers, never
// from a "use client" module — the client hook goes through /api/search instead.
//
// It deliberately does not read NEXT_PUBLIC_* any more. Those are inlined into
// the bundle at build time, so NEXT_PUBLIC_MEILI_HOST was frozen to whatever the
// Docker build saw (nothing) and no runtime value could override it. MEILI_HOST
// is a plain runtime variable, so the pod's env actually applies.
//
// Meilisearch also only ever listens on a cluster-internal address, which a
// browser cannot resolve — another reason searching has to happen server-side.
const client = new MeiliSearch({
  host: process.env.MEILI_HOST || "http://localhost:7700",
  // Prefer a search-only key when one is provisioned; fall back to the master
  // key, which is acceptable only because this never leaves the server.
  apiKey: process.env.MEILI_SEARCH_KEY || process.env.MEILI_MASTER_KEY || "",
});

/**
 * Every content type lives in this one index (#20), so a search returns a
 * single relevance-ranked list. Must match SEARCH_INDEX in
 * backend/src/search/documents.ts.
 */
export const SEARCH_INDEX = "content";

export interface SearchOptions {
  locale: string;
  /** Restrict to these content types. Omitted = all of them. */
  contentTypes?: SearchContentType[];
  /**
   * Country code, e.g. "se" — the URL's country (#31). For the default country,
   * documents with no country (indexed before #6) are included too; see
   * countryFilter in strapi.ts for why.
   */
  country?: string;
  /**
   * Restrict to these verification states. Omitted = all: the status is there
   * so callers (the chat, #27) can rank verified content first, not so that
   * `needs-review` content is hidden by default.
   */
  verificationStatuses?: VerificationStatus[];
  category?: string;
  /**
   * Slugs of the selected category's children (#11). Selecting a life area
   * must also return hits filed under its subcategories — otherwise picking a
   * broader area returns fewer results than a narrower one, which reads as a
   * bug.
   */
  categoryChildren?: string[];
  page?: number;
  hitsPerPage?: number;
}

/**
 * Parse a `type` query parameter ("guide,step") into known content types.
 * Unknown values are dropped rather than passed into the filter.
 */
export function parseContentTypes(value: string | null | undefined): SearchContentType[] | undefined {
  if (!value) return undefined;
  const types = value
    .split(",")
    .map((t) => t.trim())
    .filter((t): t is SearchContentType => (SEARCH_CONTENT_TYPES as readonly string[]).includes(t));
  return types.length ? types : undefined;
}

/** Quote a value for a Meilisearch filter expression. */
function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function anyOf(attribute: string, values: readonly string[]): string {
  return `${attribute} IN [${values.map(quote).join(", ")}]`;
}

// Every attribute filtered on here must be in SEARCH_SETTINGS.filterableAttributes
// in the backend. Meilisearch rejects a filter on any other attribute.
export async function searchContent(query: string, options: SearchOptions) {
  const {
    locale,
    category,
    categoryChildren,
    contentTypes,
    country,
    verificationStatuses,
    page = 1,
    hitsPerPage = 10,
  } = options;

  const filter: string[] = [`locale = ${quote(locale)}`];
  if (category) {
    // A life area matches itself and everything filed beneath it.
    filter.push(anyOf("category", [category, ...(categoryChildren ?? [])]));
  }
  if (contentTypes?.length) filter.push(anyOf("contentType", contentTypes));
  if (country) {
    filter.push(
      country === DEFAULT_COUNTRY
        ? `(country = ${quote(country)} OR country IS NULL)`
        : `country = ${quote(country)}`,
    );
  }
  if (verificationStatuses?.length) {
    filter.push(anyOf("verificationStatus", verificationStatuses));
  }

  const index = client.index(SEARCH_INDEX);

  const searchFor = (q: string) => index.search<SearchResult>(q, {
    filter,
    page,
    hitsPerPage,
    // Everything a result list renders, and nothing more: `body` holds the
    // full text and would multiply the response size for no visible gain.
    attributesToRetrieve: [
      "_meilisearch_id",
      "id",
      "documentId",
      "contentType",
      "title",
      "summary",
      "slug",
      "category",
      "country",
      "locale",
      "verificationStatus",
      "machineTranslated",
      "guideTitle",
      "stepKey",
      "stepNumber",
    ],
    attributesToHighlight: ["title", "summary"],
    // Markers, not HTML: lib/highlight.ts escapes the text and only then turns
    // these into <mark>. Indexed text includes user-written community tips.
    highlightPreTag: HIGHLIGHT_PRE,
    highlightPostTag: HIGHLIGHT_POST,
  });

  let results = await searchFor(query);

  // Nothing at all matched: retry without the leading words, which Meilisearch
  // itself never drops (see lib/search-fallback.ts). Only when the query found
  // NOTHING — every query that finds something keeps exactly today's results —
  // and judged on the total, not the page, so the same query paginates the
  // same way on every page.
  if (totalOf(results) === 0) {
    for (const shorter of fallbackQueries(query)) {
      const retry = await searchFor(shorter);
      if (totalOf(retry) > 0) {
        results = retry;
        break;
      }
    }
  }

  // Passing `page`/`hitsPerPage` puts Meilisearch into finite pagination, where
  // it returns exact `totalHits`/`totalPages` and omits `estimatedTotalHits`
  // entirely. Reading only the estimate therefore yielded 0 on every search:
  // results rendered while the page claimed to have found none, and totalPages
  // collapsed to 0 so pagination never appeared. Prefer the exact count and keep
  // the estimate as the fallback for non-paginated callers.
  const totalHits = totalOf(results);
  const totalPages =
    (results as { totalPages?: number }).totalPages ?? Math.ceil(totalHits / hitsPerPage);

  return {
    hits: results.hits,
    // What the user typed, also when a shorter fallback query found the hits.
    query,
    processingTimeMs: results.processingTimeMs,
    estimatedTotalHits: totalHits,
    totalPages,
    page,
  };
}

/** Exact total in finite pagination, the estimate otherwise (see above). */
function totalOf(results: { estimatedTotalHits?: number; totalHits?: number }): number {
  return results.totalHits ?? results.estimatedTotalHits ?? 0;
}

export { client as meilisearchClient };
