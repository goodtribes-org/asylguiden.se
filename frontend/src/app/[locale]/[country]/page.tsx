import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import Link from "next/link";
import { getFeaturedArticles, getCategories, getHomepage } from "@/lib/strapi";
import { Card } from "@/components/ui/Card";
import { Search } from "lucide-react";
import { countryPath } from "@/lib/countries";

type Props = {
  params: Promise<{ locale: string; country: string }>;
};

export default async function HomePage({ params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);

  let featuredArticles;
  let categories;
  // Null when the locale has no homepage entry yet: the built-in hero is used.
  const homepage = await getHomepage(locale);

  try {
    [featuredArticles, categories] = await Promise.all([
      getFeaturedArticles(locale, country),
      getCategories(locale),
    ]);
  } catch {
    // Strapi may not be running yet
    featuredArticles = { data: [], meta: { pagination: undefined } };
    categories = { data: [], meta: { pagination: undefined } };
  }

  return (
    <HomeContent
      base={countryPath(locale, country)}
      heroTitle={homepage?.heroTitle?.trim() || null}
      heroSubtitle={homepage?.heroSubtitle?.trim() || null}
      featuredArticles={featuredArticles.data}
      categories={categories.data}
    />
  );
}

function HomeContent({
  base,
  heroTitle,
  heroSubtitle,
  featuredArticles,
  categories,
}: {
  /** `/<locale>/<country>` — every link on the page stays in this country. */
  base: string;
  /** From the CMS homepage entry; null falls back to the built-in text. */
  heroTitle: string | null;
  heroSubtitle: string | null;
  featuredArticles: Awaited<ReturnType<typeof getFeaturedArticles>>["data"];
  categories: Awaited<ReturnType<typeof getCategories>>["data"];
}) {
  const t = useTranslations();

  return (
    <main>
      {/* Hero Section */}
      <section className="bg-primary-600 text-white py-20 px-4">
        <div className="max-w-4xl mx-auto text-center">
          <h1 className="text-4xl md:text-5xl font-bold mb-4">
            {heroTitle ?? t("home.heroTitle")}
          </h1>
          <p className="text-xl md:text-2xl text-primary-100 mb-8">
            {heroSubtitle ?? t("home.heroSubtitle")}
          </p>
          <Link
            href={`${base}/search`}
            className="max-w-xl mx-auto flex items-center bg-white rounded-full px-6 py-4 text-gray-500 hover:shadow-lg transition-shadow"
          >
            <Search aria-hidden="true" className="h-5 w-5 me-3 text-gray-500" />
            <span className="text-lg">{t("home.searchPlaceholder")}</span>
          </Link>
        </div>
      </section>

      {/* Featured Guides */}
      <section className="max-w-6xl mx-auto py-16 px-4">
        <div className="flex items-center justify-between mb-8">
          <h2 className="text-3xl font-bold">{t("home.featuredGuides")}</h2>
        </div>
        {featuredArticles.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {featuredArticles.map((article) => (
              <Card
                key={article.id}
                title={article.title}
                description={article.summary}
                href={`${base}/articles/${article.slug}`}
                imageUrl={article.featuredImage?.url}
                imageAlt={article.featuredImage?.alternativeText || article.title}
                badge={article.category?.name}
                meta={article.estimatedReadTime ? t("common.minuteRead", { count: article.estimatedReadTime }) : undefined}
              />
            ))}
          </div>
        ) : (
          <div className="text-center py-12 text-gray-500">
            <p>{t("common.noResults")}</p>
          </div>
        )}
      </section>

      {/* All Categories */}
      <section className="bg-gray-50 py-16 px-4">
        <div className="max-w-6xl mx-auto">
          <h2 className="text-3xl font-bold mb-8">{t("home.allCategories")}</h2>
          {categories.length > 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {categories.map((category) => (
                <Link
                  key={category.id}
                  href={`${base}/categories/${category.slug}`}
                  className="block rounded-lg border border-gray-200 bg-white p-6 text-center hover:shadow-md transition-shadow"
                >
                  {category.icon && (
                    <span className="text-3xl mb-2 block">{category.icon}</span>
                  )}
                  <h3 className="font-semibold text-gray-900">{category.name}</h3>
                  {category.description && (
                    <p className="mt-1 text-sm text-gray-500 line-clamp-2">
                      {category.description}
                    </p>
                  )}
                </Link>
              ))}
            </div>
          ) : (
            <div className="text-center py-12 text-gray-500">
              <p>{t("common.noResults")}</p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
