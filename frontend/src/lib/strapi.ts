import qs from "qs";
import { cache } from "react";
import type { Article, Category, Country, FAQ, Homepage, EmergencyBanner, Concept, Guide, CommunityTip, StrapiResponse } from "@/types";
import { DEFAULT_COUNTRY } from "@/lib/countries";
import { routing } from "@/i18n/routing";

const STRAPI_URL = process.env.NEXT_PUBLIC_STRAPI_URL || "http://localhost:1337";
const STRAPI_API_TOKEN = process.env.STRAPI_API_TOKEN;

async function fetchStrapi<T>(
  path: string,
  params: Record<string, unknown> = {},
  options: { revalidate?: number; tags?: string[] } = {}
): Promise<StrapiResponse<T>> {
  const query = qs.stringify(params, { encodeValuesOnly: true });
  const url = `${STRAPI_URL}/api${path}${query ? `?${query}` : ""}`;

  const headers: HeadersInit = {
    "Content-Type": "application/json",
  };

  if (STRAPI_API_TOKEN) {
    headers.Authorization = `Bearer ${STRAPI_API_TOKEN}`;
  }

  const res = await fetch(url, {
    headers,
    next: {
      revalidate: options.revalidate ?? 60,
      tags: options.tags,
    },
  });

  if (!res.ok) {
    throw new Error(`Strapi API error: ${res.status} ${res.statusText}`);
  }

  return res.json();
}

// Countries (#31)

/**
 * Strapi filter restricting a query to one country.
 *
 * Content written before #6 has no country at all, and the site was
 * Sweden-only then, so for the default country unassigned content counts as
 * its own. Without this, adding the country dimension would empty the
 * Swedish site of every article the collector imported. Other countries get
 * only content explicitly filed under them.
 */
export function countryFilter(country: string): Record<string, unknown> {
  const own = { country: { code: { $eq: country } } };
  if (country !== DEFAULT_COUNTRY) return own;
  return { $or: [own, { country: { id: { $null: true } } }] };
}

/**
 * Codes of the countries the site publishes for (`isActive`), default first.
 *
 * `country` is a localized type and a request without an explicit locale
 * returns an empty list (#6), so the default locale is always sent. `code` and
 * `isActive` are not localized, so one locale is enough; names shown to the
 * reader come from countryDisplayName, in their own language.
 *
 * Never empty: if Strapi is unreachable (a CI build has no CMS) or no country
 * is active yet, the default country still renders.
 */
export async function getActiveCountryCodes(): Promise<string[]> {
  let codes: string[] = [];
  try {
    const response = await fetchStrapi<Country[]>(
      "/countries",
      {
        locale: routing.defaultLocale,
        filters: { isActive: { $eq: true } },
        fields: ["code"],
        pagination: { pageSize: 100 },
      },
      { tags: ["countries"] }
    );
    codes = response.data.map((c) => c.code.toLowerCase());
  } catch {
    codes = [];
  }
  return [DEFAULT_COUNTRY, ...codes.filter((c) => c !== DEFAULT_COUNTRY)];
}

// Articles
//
// Not exported: nothing lists articles directly yet — there is no article
// index page. getFeaturedArticles is the only caller.
async function getArticles(
  locale: string,
  params: {
    page?: number;
    pageSize?: number;
    category?: string;
    featured?: boolean;
    /** ISO 3166-1 alpha-2 country code, e.g. "se" — the URL's country (#31). */
    country?: string;
  } = {}
) {
  const filters: Record<string, unknown> = params.country ? countryFilter(params.country) : {};
  if (params.category) {
    filters.category = { slug: { $eq: params.category } };
  }
  if (params.featured) {
    filters.isFeatured = { $eq: true };
  }

  return fetchStrapi<Article[]>("/articles", {
    locale,
    filters,
    populate: {
      featuredImage: { fields: ["url", "alternativeText", "width", "height"] },
      category: { fields: ["name", "slug", "color", "icon"] },
      tags: { fields: ["name", "slug"] },
    },
    pagination: {
      page: params.page || 1,
      pageSize: params.pageSize || 12,
    },
    sort: ["publishedAt:desc"],
  }, { tags: ["articles"] });
}

export async function getArticleBySlug(locale: string, slug: string) {
  const response = await fetchStrapi<Article[]>("/articles", {
    locale,
    filters: { slug: { $eq: slug } },
    populate: {
      featuredImage: { fields: ["url", "alternativeText", "width", "height", "formats"] },
      category: { fields: ["name", "slug", "color", "icon"] },
      tags: { fields: ["name", "slug"] },
      country: { fields: ["code"] },
      relatedArticles: {
        populate: {
          featuredImage: { fields: ["url", "alternativeText", "width", "height"] },
          category: { fields: ["name", "slug"] },
        },
      },
      seo: { populate: { ogImage: { fields: ["url", "width", "height"] } } },
    },
  }, { tags: ["articles"] });

  return response.data?.[0] || null;
}

export async function getFeaturedArticles(locale: string, country: string) {
  return getArticles(locale, { featured: true, pageSize: 6, country });
}

// Categories
export async function getCategories(locale: string) {
  return fetchStrapi<Category[]>("/categories", {
    locale,
    populate: {
      featuredImage: { fields: ["url", "alternativeText", "width", "height"] },
      parent: { fields: ["name", "slug"] },
      children: { fields: ["name", "slug", "icon", "color", "sortOrder"] },
    },
    sort: ["sortOrder:asc"],
    pagination: { pageSize: 100 },
  }, { tags: ["categories"] });
}

/**
 * Life areas only — categories with no parent, each carrying its children.
 *
 * Derived from getCategories rather than a separate request so both views stay
 * consistent and the response is already cached.
 */
export async function getLifeAreas(locale: string) {
  const response = await getCategories(locale);
  return { ...response, data: response.data.filter((c) => !c.parent) };
}

export async function getCategoryBySlug(locale: string, slug: string, country: string) {
  const response = await fetchStrapi<Category[]>("/categories", {
    locale,
    filters: { slug: { $eq: slug } },
    populate: {
      featuredImage: { fields: ["url", "alternativeText", "width", "height"] },
      // Categories are a shared taxonomy; the articles listed under one are not.
      articles: {
        filters: countryFilter(country),
        populate: {
          featuredImage: { fields: ["url", "alternativeText", "width", "height"] },
          category: { fields: ["name", "slug"] },
          tags: { fields: ["name", "slug"] },
        },
      },
    },
  }, { tags: ["categories"] });

  return response.data?.[0] || null;
}

// FAQs

/**
 * Every published FAQ in a locale, ordered by `sortOrder` — globally, so a
 * page that groups them by category keeps that order within each group.
 * Carries the category's own `sortOrder`, which orders the groups.
 */
export async function getFAQs(locale: string) {
  return fetchStrapi<FAQ[]>("/faqs", {
    locale,
    sort: ["sortOrder:asc", "id:asc"],
    populate: { category: { fields: ["name", "slug", "sortOrder"] } },
    pagination: { pageSize: 100 },
  }, { tags: ["faqs"] });
}

// Homepage

/**
 * The homepage entry for one locale, or null when it cannot be had.
 *
 * `homepage` is a localized single type, so an editor who has not created the
 * entry for a locale leaves that locale with nothing (Strapi answers 404). The
 * homepage must never depend on that, so every failure — a missing entry, an
 * unreachable CMS during a build — comes back as null and the caller renders
 * its built-in defaults.
 */
export async function getHomepage(locale: string): Promise<Homepage | null> {
  try {
    const response = await fetchStrapi<Homepage>("/homepage", {
      locale,
      populate: { emergencyBanner: true },
    }, { tags: ["homepage"] });
    return response.data ?? null;
  } catch {
    return null;
  }
}

function activeBanner(homepage: Homepage | null): EmergencyBanner | null {
  const banner = homepage?.emergencyBanner;
  // `isActive` is the switch, not the presence of text: an editor can write
  // the message in full before turning it on (homepage has no draft step).
  return banner?.isActive && banner.message?.trim() ? banner : null;
}

/**
 * The emergency banner to show to a reader of `locale`, if any.
 *
 * The banner lives on the localized homepage, so each locale has its own. An
 * urgent notice written only in the source language must still reach readers
 * of every other locale — those who read the least Swedish need it most — so
 * when the reader's locale has no active banner, the default locale's is used,
 * with `locale` saying which language its text is in.
 */
export async function getEmergencyBanner(
  locale: string
): Promise<(EmergencyBanner & { locale: string }) | null> {
  const own = activeBanner(await getHomepage(locale));
  if (own) return { ...own, locale };
  if (locale === routing.defaultLocale) return null;
  const source = activeBanner(await getHomepage(routing.defaultLocale));
  return source ? { ...source, locale: routing.defaultLocale } : null;
}

// Helper to get the full image URL
export function getStrapiImageUrl(url: string | undefined): string {
  if (!url) return "";
  if (url.startsWith("http")) return url;
  return `${STRAPI_URL}${url}`;
}

// Concepts
export async function getConceptBySlug(locale: string, slug: string) {
  const response = await fetchStrapi<Concept[]>(
    "/concepts",
    {
      locale,
      filters: { slug: { $eq: slug } },
      populate: {
        country: { fields: ["code", "name"] },
        // Only published related concepts come back, and only those that exist
        // in this locale — so every one rendered has a page to link to.
        relatedConcepts: { fields: ["term", "slug", "shortDefinition"] },
        // ProvenanceNotice (#10) needs this; components are not populated by default.
        provenance: { populate: { sourceAuthority: { fields: ["name"] } } },
      },
    },
    { tags: ["concepts"] }
  );

  return response.data?.[0] ?? null;
}

/**
 * Every concept of one country in one locale, with what the glossary and the
 * inline marks need (#32) — and nothing heavier: no blocks, no relations.
 *
 * Wrapped in React's `cache`, so however many blocks fields a page links, the
 * list is fetched once per render; across renders the fetch cache applies.
 * Paged through rather than capped, so the 101st concept is not silently
 * missing from the glossary.
 */
export const getConcepts = cache(async (locale: string, country: string) => {
  const concepts: Concept[] = [];
  for (let page = 1; ; page++) {
    const response = await fetchStrapi<Concept[]>(
      "/concepts",
      {
        locale,
        filters: countryFilter(country),
        fields: ["term", "slug", "shortDefinition", "aliases"],
        pagination: { page, pageSize: 100 },
      },
      { tags: ["concepts"] }
    );
    concepts.push(...response.data);
    const pageCount = response.meta.pagination?.pageCount ?? 1;
    if (page >= pageCount) break;
  }
  return concepts;
});

/**
 * Concepts for inline marks. Never throws: a page whose body text cannot be
 * annotated is still a page, and an unreachable CMS must not take it down.
 */
export async function getLinkableConcepts(locale: string, country: string): Promise<Concept[]> {
  try {
    return await getConcepts(locale, country);
  } catch {
    return [];
  }
}

// Guides
//
// Strapi does not populate nested relations by default, and `populate=*` only
// goes one level — so `steps -> authority -> offices` has to be spelled out.
// Two configurations on purpose: list views should not pay for authority and
// document data they never render.
const GUIDE_LIST_POPULATE = {
  country: { fields: ["code", "name"] },
  category: { fields: ["name", "slug"] },
};

const GUIDE_DETAIL_POPULATE = {
  country: { fields: ["code", "name"] },
  category: { fields: ["name", "slug"] },
  prerequisites: { fields: ["title", "slug", "summary"] },
  steps: {
    populate: {
      authority: {
        fields: ["name", "slug", "website", "phone", "interpreterAvailable"],
        populate: { offices: true },
      },
      requiredDocuments: true,
    },
  },
  // ProvenanceNotice (#10) needs this; components are not populated by default.
  provenance: { populate: { sourceAuthority: { fields: ["name"] } } },
};

export async function getGuides(
  locale: string,
  params: { page?: number; pageSize?: number; country?: string; category?: string } = {}
) {
  const filters: Record<string, unknown> = params.country ? countryFilter(params.country) : {};
  if (params.category) {
    filters.category = { slug: { $eq: params.category } };
  }

  return fetchStrapi<Guide[]>(
    "/guides",
    {
      locale,
      filters,
      populate: GUIDE_LIST_POPULATE,
      pagination: { page: params.page || 1, pageSize: params.pageSize || 12 },
    },
    { tags: ["guides"] }
  );
}

export async function getGuideBySlug(locale: string, slug: string) {
  const response = await fetchStrapi<Guide[]>(
    "/guides",
    { locale, filters: { slug: { $eq: slug } }, populate: GUIDE_DETAIL_POPULATE },
    { tags: ["guides"] }
  );

  return response.data?.[0] ?? null;
}

/** Guides whose steps pass through a given authority (#9 criterion 3). */
export async function getGuidesByAuthority(locale: string, authoritySlug: string) {
  return fetchStrapi<Guide[]>(
    "/guides",
    {
      locale,
      filters: { steps: { authority: { slug: { $eq: authoritySlug } } } },
      populate: GUIDE_LIST_POPULATE,
    },
    { tags: ["guides"] }
  );
}

// Community tips (#35)

/**
 * Published community tips about one guide, in one locale.
 *
 * Published only — the REST API's default, and Strapi's community-tip
 * controller refuses anything else. Only the fields the page shows are asked
 * for; the contributor pseudonym is private in Strapi and never returned.
 *
 * Never throws: the guide page must render without its tips if Strapi does not
 * know the type yet (or a CI build has no CMS).
 */
export async function getCommunityTips(locale: string, guideDocumentId: string): Promise<CommunityTip[]> {
  try {
    const response = await fetchStrapi<CommunityTip[]>(
      "/community-tips",
      {
        locale,
        filters: { relatedGuide: { documentId: { $eq: guideDocumentId } } },
        fields: ["body", "relatedStepKey", "helpfulCount", "publishedAt"],
        populate: { provenance: { fields: ["verificationStatus"] } },
        sort: ["publishedAt:desc"],
        pagination: { pageSize: 50 },
      },
      { tags: ["community-tips"] }
    );
    return response.data ?? [];
  } catch {
    return [];
  }
}
