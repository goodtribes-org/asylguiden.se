import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { parseContentTypes, searchContent } from "@/lib/meilisearch";
import { highlightHtml } from "@/lib/highlight";
import { searchHitHref, STATUS_MESSAGE_KEY } from "@/lib/search-links";
import { getLifeAreas } from "@/lib/strapi";
import { SearchBar } from "@/components/search/SearchBar";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import Link from "next/link";
import { cn } from "@/lib/utils";
import type { SearchResult } from "@/types";
import { countryPath } from "@/lib/countries";

type Props = {
  params: Promise<{ locale: string; country: string }>;
  searchParams: Promise<{ q?: string; category?: string; type?: string; page?: string }>;
};

export default async function SearchPage({ params, searchParams }: Props) {
  const { locale, country } = await params;
  const { q, category, type, page } = await searchParams;
  setRequestLocale(locale);

  let searchResults = null;
  let categories;

  try {
    categories = await getLifeAreas(locale);
  } catch {
    categories = { data: [], meta: { pagination: undefined } };
  }

  if (q) {
    try {
      searchResults = await searchContent(q, {
        locale,
        country,
        category,
        contentTypes: parseContentTypes(type),
        categoryChildren: categories.data
          .find((c) => c.slug === category)
          ?.children?.map((child) => child.slug),
        page: page ? parseInt(page) : 1,
        hitsPerPage: 10,
      });
    } catch {
      // Kept distinct from an empty result: "0 hits" tells this audience the
      // information does not exist, which is worse than saying search is down.
      searchResults = null;
    }
  }

  return (
    <SearchContent
      locale={locale}
      country={country}
      query={q || ""}
      category={category}
      type={type}
      searchResults={searchResults}
      categories={categories.data}
      currentPage={page ? parseInt(page) : 1}
    />
  );
}

function SearchContent({
  locale,
  country,
  query,
  category,
  type,
  searchResults,
  categories,
  currentPage,
}: {
  locale: string;
  country: string;
  query: string;
  category?: string;
  type?: string;
  searchResults: Awaited<ReturnType<typeof searchContent>> | null;
  categories: Awaited<ReturnType<typeof getLifeAreas>>["data"];
  currentPage: number;
}) {
  const t = useTranslations();
  const base = countryPath(locale, country);
  // Carry an active content-type filter through category and page links.
  const typeParam = type ? `&type=${encodeURIComponent(type)}` : "";

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: base },
          { label: t("search.title") },
        ]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-6">{t("search.title")}</h1>

      <SearchBar autoFocus className="mb-8" />

      {/* Category filters */}
      {categories.length > 0 && (
        <nav aria-label={t("search.filterByCategory")} className="flex flex-wrap gap-2 mb-8">
          <Link
            href={`${base}/search${query ? `?q=${encodeURIComponent(query)}${typeParam}` : ""}`}
            aria-current={!category ? "true" : undefined}
            className={cn(
              "px-3 py-1.5 rounded-full text-sm font-medium transition-colors",
              !category
                ? "bg-primary-600 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
            )}
          >
            {t("search.allCategories")}
          </Link>
          {categories.map((cat) => (
            <Link
              key={cat.id}
              href={`${base}/search?q=${encodeURIComponent(query)}&category=${cat.slug}${typeParam}`}
              aria-current={category === cat.slug ? "true" : undefined}
              className={cn(
                "px-3 py-1.5 rounded-full text-sm font-medium transition-colors",
                category === cat.slug
                  ? "bg-primary-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              )}
            >
              {cat.name}
            </Link>
          ))}
        </nav>
      )}

      {/* Results */}
      {query && searchResults && (
        <>
          <p className="text-sm text-gray-600 mb-6">
            {t("search.resultsFor", { query })} ({searchResults.estimatedTotalHits}{" "}
            {searchResults.processingTimeMs}ms)
          </p>

          {searchResults.hits.length > 0 ? (
            <div className="space-y-4">
              {searchResults.hits.map((hit) => (
                <SearchHit key={hit._meilisearch_id} hit={hit} locale={locale} country={country} />
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <p className="text-gray-600 mb-2">
                {t("search.noResults", { query })}
              </p>
              <p className="text-sm text-gray-600">{t("search.tryDifferent")}</p>
            </div>
          )}

          {/* Pagination */}
          {searchResults.totalPages > 1 && (
            <nav aria-label={t("search.pagination")} className="flex flex-wrap justify-center gap-2 mt-8">
              {Array.from({ length: searchResults.totalPages }, (_, i) => i + 1).map(
                (p) => (
                  <Link
                    key={p}
                    href={`${base}/search?q=${encodeURIComponent(query)}${category ? `&category=${category}` : ""}${typeParam}&page=${p}`}
                    aria-current={p === currentPage ? "page" : undefined}
                    className={cn(
                      "px-4 py-2 rounded-lg text-sm font-medium transition-colors",
                      p === currentPage
                        ? "bg-primary-600 text-white"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    )}
                  >
                    {p}
                  </Link>
                )
              )}
            </nav>
          )}
        </>
      )}

      {query && !searchResults && (
        <div role="status" className="text-center py-12">
          <p className="font-medium text-gray-900 mb-2">{t("search.unavailable")}</p>
          <p className="text-sm text-gray-600">{t("search.unavailableHint")}</p>
        </div>
      )}
    </main>
  );
}

const CARD_CLASS = "block rounded-lg border border-gray-200 p-5";

/**
 * One result. Every hit says what kind of thing it is and how far it has been
 * checked (#20) — a guide step and a community tip must never look alike.
 * The status labels are the same wording as ProvenanceNotice (#10); #38 owns
 * the site-wide badge treatment.
 */
function SearchHit({
  hit,
  locale,
  country,
}: {
  hit: SearchResult;
  locale: string;
  country: string;
}) {
  const t = useTranslations("search");
  const href = searchHitHref(hit, locale, country);
  const statusKey = hit.verificationStatus
    ? STATUS_MESSAGE_KEY[hit.verificationStatus]
    : undefined;

  const content = (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
        <span className="inline-block rounded bg-primary-50 px-2 py-0.5 font-medium text-primary-700">
          {t(`types.${hit.contentType}`)}
        </span>
        {statusKey && (
          <span
            className={cn(
              "inline-block rounded px-2 py-0.5 font-medium",
              hit.verificationStatus === "verified"
                ? "bg-green-100 text-green-800"
                : "bg-yellow-100 text-yellow-800"
            )}
          >
            {t(`status.${statusKey}`)}
          </span>
        )}
      </div>
      <h2
        className="text-lg font-semibold text-gray-900 mb-1"
        dangerouslySetInnerHTML={{
          __html: highlightHtml(hit._formatted?.title, hit.title),
        }}
      />
      {hit.contentType === "step" && hit.guideTitle && (
        <p className="text-sm text-gray-600 mb-1">
          {t("stepOf", { number: hit.stepNumber ?? "", guide: hit.guideTitle })}
        </p>
      )}
      {(hit._formatted?.summary || hit.summary) && (
        <p
          className="text-sm text-gray-600 line-clamp-2"
          dangerouslySetInnerHTML={{
            __html: highlightHtml(hit._formatted?.summary, hit.summary),
          }}
        />
      )}
      {hit.category && (
        <span className="inline-block mt-2 text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded">
          {hit.category}
        </span>
      )}
    </>
  );

  return href ? (
    <Link href={href} className={cn(CARD_CLASS, "hover:shadow-md transition-shadow")}>
      {content}
    </Link>
  ) : (
    <div className={CARD_CLASS}>{content}</div>
  );
}
