import qs from "qs";
import { cache } from "react";
import type { Article, Authority, Category, Country, FAQ, Homepage, EmergencyBanner, EmergencyNumber, Concept, Guide, CommunityTip, StrapiResponse } from "@/types";
import type { OfficeAuthority } from "@/lib/offices";
import { DEFAULT_COUNTRY } from "@/lib/countries";
import { routing } from "@/i18n/routing";
import { officeCities } from "@/lib/step-report-aggregate";
import { pickSteps, stepKeysOf, stepLocales } from "@/lib/localized-steps";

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
      // Articles can be flagged needs-review too (#17), so the page shows the
      // same provenance notice as guides and concepts.
      provenance: { populate: { sourceAuthority: { fields: ["name"] } } },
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
 * Every published FAQ of one country in a locale, ordered by `sortOrder` —
 * globally, so a page that groups them by category keeps that order within
 * each group. Carries the category's own `sortOrder`, which orders the groups.
 *
 * `country` is optional on a FAQ (#79); one without it belongs to the default
 * country, as everywhere else (countryFilter).
 */
export async function getFAQs(locale: string, country: string) {
  return fetchStrapi<FAQ[]>("/faqs", {
    locale,
    filters: countryFilter(country),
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

function activeBanner(banner: EmergencyBanner | null | undefined): EmergencyBanner | null {
  // `isActive` is the switch, not the presence of text: an editor can write
  // the message in full before turning it on (homepage has no draft step).
  return banner?.isActive && banner.message?.trim() ? banner : null;
}

/**
 * The unscoped emergency banner (Homepage) for a reader of `locale`, if any.
 * Countries can override it with their own — see getCountryNotices.
 *
 * The banner lives on the localized homepage, so each locale has its own. An
 * urgent notice written only in the source language must still reach readers
 * of every other locale — those who read the least Swedish need it most — so
 * when the reader's locale has no active banner, the default locale's is used,
 * with `locale` saying which language its text is in.
 */
export async function getEmergencyBanner(locale: string): Promise<LocalizedBanner | null> {
  const own = activeBanner((await getHomepage(locale))?.emergencyBanner);
  if (own) return { ...own, locale };
  if (locale === routing.defaultLocale) return null;
  const source = activeBanner((await getHomepage(routing.defaultLocale))?.emergencyBanner);
  return source ? { ...source, locale: routing.defaultLocale } : null;
}

/** A banner together with the language its text is written in. */
export type LocalizedBanner = EmergencyBanner & { locale: string };

/**
 * What the site shows every reader of a country about emergencies (#79): the
 * urgent notice and the country's emergency numbers. Rendered in the locale
 * layout, which does not know the country — the client picks the entry for
 * the URL's country, and `fallbackBanner` for any country without an entry.
 */
export type CountryNotices = {
  fallbackBanner: LocalizedBanner | null;
  byCountry: Record<string, { banner: LocalizedBanner | null; emergencyNumbers: EmergencyNumber[] }>;
};

/** Active countries in one locale with their banner and numbers; [] on failure. */
async function getCountryEntries(locale: string): Promise<Country[]> {
  try {
    const response = await fetchStrapi<Country[]>(
      "/countries",
      {
        locale,
        filters: { isActive: { $eq: true } },
        fields: ["code"],
        populate: { emergencyNumbers: true, emergencyBanner: true },
        pagination: { pageSize: 100 },
      },
      { tags: ["countries"] }
    );
    return response.data ?? [];
  } catch {
    return [];
  }
}

/**
 * The emergency banner and numbers for each active country, for a reader of
 * `locale`.
 *
 * A country's own banner (on the Country entry) comes first: in the reader's
 * language, else in the default locale. Only a country with no active banner
 * of its own falls back to the unscoped one on Homepage (getEmergencyBanner).
 * A country-specific notice in Swedish is more use to its readers than a
 * general one in their own language that may be about another country.
 *
 * Countries are created in the default locale and need not exist in others
 * (#6), so the default-locale entries are the base and the reader's locale only
 * overrides what it has.
 */
export async function getCountryNotices(locale: string): Promise<CountryNotices> {
  const isDefault = locale === routing.defaultLocale;
  const [fallbackBanner, base, own] = await Promise.all([
    getEmergencyBanner(locale),
    getCountryEntries(routing.defaultLocale),
    isDefault ? Promise.resolve([]) : getCountryEntries(locale),
  ]);
  const ownByCode = new Map(own.map((c) => [c.code.toLowerCase(), c]));

  const byCountry: CountryNotices["byCountry"] = {};
  for (const entry of base) {
    const code = entry.code.toLowerCase();
    const translated = ownByCode.get(code);
    const ownBanner = activeBanner(translated?.emergencyBanner);
    const baseBanner = activeBanner(entry.emergencyBanner);
    const banner = ownBanner
      ? { ...ownBanner, locale }
      : baseBanner
        ? { ...baseBanner, locale: routing.defaultLocale }
        : fallbackBanner;
    const emergencyNumbers = (
      translated?.emergencyNumbers?.length ? translated.emergencyNumbers : entry.emergencyNumbers ?? []
    ).filter((n) => n.number?.trim());
    byCountry[code] = { banner, emergencyNumbers };
  }
  return { fallbackBanner, byCountry };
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

  const guide = response.data?.[0] ?? null;
  if (!guide || locale === routing.defaultLocale || (guide.steps ?? []).length > 0) {
    return guide ? { ...guide, stepsLocale: locale } : null;
  }

  // Steps are localized (beslutslogg 29). A version without steps of its own
  // shows the Swedish ones instead of an empty path — see lib/localized-steps.
  const source = await fetchStrapi<Guide[]>(
    "/guides",
    {
      locale: routing.defaultLocale,
      filters: { documentId: { $eq: guide.documentId } },
      fields: ["title"],
      populate: { steps: GUIDE_DETAIL_POPULATE.steps },
    },
    { tags: ["guides"] }
  );
  const fallback = source.data?.[0];
  return {
    ...guide,
    ...pickSteps(
      { steps: guide.steps, locale },
      fallback ? { steps: fallback.steps, locale: routing.defaultLocale } : null
    ),
  };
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

// Offices (#114)

const OFFICE_AUTHORITY_QUERY = {
  fields: ["name", "slug", "phone", "website", "bookingRequired", "interpreterAvailable"],
  populate: { offices: true },
  sort: ["name:asc"],
  pagination: { pageSize: 100 },
};

/**
 * Published authorities of one country, with their offices, for the office
 * finder. Authorities are localized and many exist only in Swedish, so any
 * authority missing in the reader's locale is filled in from the default
 * locale (marked by its `locale`, so the page can set `lang`) rather than
 * dropped — an office does not stop existing because its name is untranslated.
 *
 * Never throws: an unreachable CMS (or a CI build without one) gives an empty
 * list, and the page says there are no offices.
 */
export async function getOfficeAuthorities(locale: string, country: string): Promise<OfficeAuthority[]> {
  const fetchLocale = async (loc: string) =>
    (
      await fetchStrapi<Authority[]>(
        "/authorities",
        { ...OFFICE_AUTHORITY_QUERY, locale: loc, filters: countryFilter(country) },
        { tags: ["authorities"] }
      )
    ).data ?? [];

  try {
    const own = await fetchLocale(locale);
    const all = locale === routing.defaultLocale ? own : [...own];
    if (locale !== routing.defaultLocale) {
      const have = new Set(own.map((a) => a.documentId));
      for (const a of await fetchLocale(routing.defaultLocale)) {
        if (!have.has(a.documentId)) all.push(a);
      }
    }
    return all
      .filter((a) => (a.offices ?? []).length > 0)
      .map((a) => ({ ...a, locale: a.locale ?? locale }));
  } catch {
    return [];
  }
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

// Saved items and step progress (#33)
//
// Everything here is keyed on Strapi's documentId, which is the same across
// locales, draft/published and environments. Only the legacy lookup touches the
// numeric row id, to translate pre-#33 bookmarks.

/**
 * Translate legacy numeric article ids (pre-#33 Bookmark rows) to documentIds.
 *
 * A numeric id names one row: one locale, and either the draft or the published
 * version. So each locale is asked in both states until every id is found.
 * Throws if Strapi cannot be reached, so the caller can tell "not found" from
 * "could not look"; an id absent from the result does not exist in Strapi.
 */
export async function getArticleDocumentIdsByLegacyIds(ids: number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  for (const status of ["published", "draft"]) {
    for (const locale of routing.locales) {
      const remaining = ids.filter((id) => !found.has(id));
      if (remaining.length === 0) return found;
      const response = await fetchStrapi<Pick<Article, "id" | "documentId">[]>(
        "/articles",
        {
          locale,
          status,
          filters: { id: { $in: remaining } },
          fields: ["slug"],
          pagination: { pageSize: 100 },
        },
        { revalidate: 0 }
      );
      for (const a of response.data ?? []) {
        if (typeof a.id === "number" && a.documentId) found.set(a.id, a.documentId);
      }
    }
  }
  return found;
}

export type SavedContentType = "article" | "guide" | "concept";

export interface SavedContent {
  documentId: string;
  title: string;
  slug: string;
}

const SAVED_CONTENT_SOURCES: Record<SavedContentType, { path: string; titleField: string; tag: string }> = {
  article: { path: "/articles", titleField: "title", tag: "articles" },
  guide: { path: "/guides", titleField: "title", tag: "guides" },
  concept: { path: "/concepts", titleField: "term", tag: "concepts" },
};

/**
 * Title and slug of saved items, in the reader's locale where it exists and in
 * the default locale otherwise. Items found in neither are left out.
 */
export async function getSavedContent(
  locale: string,
  type: SavedContentType,
  documentIds: string[]
): Promise<Map<string, SavedContent>> {
  const source = SAVED_CONTENT_SOURCES[type];
  const result = new Map<string, SavedContent>();
  const locales = locale === routing.defaultLocale ? [locale] : [locale, routing.defaultLocale];
  for (const loc of locales) {
    const remaining = documentIds.filter((id) => !result.has(id));
    if (remaining.length === 0) break;
    const response = await fetchStrapi<Array<Record<string, unknown>>>(
      source.path,
      {
        locale: loc,
        filters: { documentId: { $in: remaining } },
        fields: [source.titleField, "slug"],
        pagination: { pageSize: 100 },
      },
      { tags: [source.tag] }
    );
    for (const item of response.data ?? []) {
      const documentId = item.documentId as string;
      result.set(documentId, {
        documentId,
        title: String(item[source.titleField] ?? ""),
        slug: String(item.slug ?? ""),
      });
    }
  }
  return result;
}

export interface GuideStepKeys {
  documentId: string;
  title: string;
  slug: string;
  stepKeys: string[];
}

/**
 * Guides with just their step keys, for "Mina vägar" (#33): enough to count
 * how many of a guide's current steps are done. Reader's locale first, then
 * the default locale — also when the reader's version has no steps, the same
 * fallback the guide page makes. Steps are localized but keep their keys
 * (beslutslogg 29), so progress counts the same in every locale.
 */
export async function getGuideStepKeys(locale: string, documentIds: string[]): Promise<Map<string, GuideStepKeys>> {
  const result = new Map<string, GuideStepKeys>();
  const locales = stepLocales(locale, routing.defaultLocale);
  for (const loc of locales) {
    const remaining = documentIds.filter((id) => !result.get(id)?.stepKeys.length);
    if (remaining.length === 0) break;
    const response = await fetchStrapi<Guide[]>(
      "/guides",
      {
        locale: loc,
        filters: { documentId: { $in: remaining } },
        fields: ["title", "slug"],
        populate: { steps: { fields: ["key"] } },
        pagination: { pageSize: 100 },
      },
      { tags: ["guides"] }
    );
    for (const g of response.data ?? []) {
      const stepKeys = stepKeysOf(g.steps);
      const earlier = result.get(g.documentId);
      // Keep the reader's title; take only the source's keys.
      result.set(g.documentId, earlier ? { ...earlier, stepKeys } : { documentId: g.documentId, title: g.title, slug: g.slug, stepKeys });
    }
  }
  return result;
}

// Experience reports (#37)

export interface StepReportContext {
  documentId: string;
  /** Office cities by step key; a step whose authority lists no offices has []. */
  officesByStep: Map<string, string[]>;
  /** provenance.lastVerifiedAt — read only; nothing in #37 ever writes it. */
  lastVerifiedAt: string | null;
}

/**
 * What the experience report route needs to validate a report: the guide's
 * step keys and the office cities each step's authority lists (#9), plus when
 * a human last verified the guide. Reader's locale first, then the default
 * locale — also when the reader's version has no steps (beslutslogg 29: steps
 * are localized but keep their keys; offices and provenance are shared).
 */
export async function getStepReportContext(locale: string, documentId: string): Promise<StepReportContext | null> {
  const locales = stepLocales(locale, routing.defaultLocale);
  for (const loc of locales) {
    const response = await fetchStrapi<Guide[]>(
      "/guides",
      {
        locale: loc,
        filters: { documentId: { $eq: documentId } },
        fields: ["title"],
        populate: {
          steps: { fields: ["key"], populate: { authority: { fields: ["name"], populate: { offices: { fields: ["city"] } } } } },
          provenance: { fields: ["lastVerifiedAt"] },
        },
      },
      { revalidate: 0 }
    );
    const guide = response.data?.[0];
    if (!guide) continue;
    if ((guide.steps ?? []).length === 0 && loc !== locales[locales.length - 1]) continue;
    const officesByStep = new Map<string, string[]>();
    for (const step of guide.steps ?? []) {
      if (typeof step.key === "string" && step.key !== "") {
        officesByStep.set(step.key, officeCities(step.authority?.offices));
      }
    }
    return { documentId, officesByStep, lastVerifiedAt: guide.provenance?.lastVerifiedAt ?? null };
  }
  return null;
}

/**
 * Tell Strapi that readers report a step as not matching reality (#37 → #17).
 * Strapi's guide controller records the counts and moves a `verified` guide to
 * `needs-review`; it never touches `lastVerifiedAt`. Server-side token only.
 *
 * Never throws: a failed signal must not fail the user's report. Only the
 * status is logged — no user, and the guide/step ids are content ids.
 */
export async function sendReviewSignal(
  documentId: string,
  stepKey: string,
  counts: { notAccurate: number; reports: number }
): Promise<void> {
  try {
    const res = await fetch(`${STRAPI_URL}/api/guides/${encodeURIComponent(documentId)}/review-signal`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(STRAPI_API_TOKEN ? { Authorization: `Bearer ${STRAPI_API_TOKEN}` } : {}),
      },
      body: JSON.stringify({ data: { stepKey, ...counts } }),
      cache: "no-store",
    });
    if (!res.ok) console.error(`[step-reports] review signal rejected by Strapi: ${res.status}`);
  } catch {
    console.error("[step-reports] review signal: Strapi unreachable");
  }
}
