import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import Link from "next/link";
import { getLifeAreas } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { countryPath } from "@/lib/countries";

type Props = {
  params: Promise<{ locale: string; country: string }>;
};

export default async function CategoriesPage({ params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);

  let categories;
  try {
    categories = await getLifeAreas(locale);
  } catch {
    categories = { data: [], meta: { pagination: undefined } };
  }

  return <CategoriesContent base={countryPath(locale, country)} categories={categories.data} />;
}

function CategoriesContent({
  base,
  categories,
}: {
  base: string;
  categories: Awaited<ReturnType<typeof getLifeAreas>>["data"];
}) {
  const t = useTranslations();

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: base },
          { label: t("common.categories") },
        ]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-8">{t("home.allCategories")}</h1>

      {categories.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {categories.map((category) => (
            <div
              key={category.id}
              className="rounded-lg border border-gray-200 bg-white p-8 hover:shadow-lg transition-shadow"
            >
              <Link href={`${base}/categories/${category.slug}`} className="group block">
                {category.icon && (
                  <span className="text-4xl mb-3 block">{category.icon}</span>
                )}
                <h2 className="text-xl font-semibold text-gray-900 group-hover:text-primary-600 transition-colors">
                  {category.name}
                </h2>
                {category.description && (
                  <p className="mt-2 text-gray-600">{category.description}</p>
                )}
              </Link>

              {category.children && category.children.length > 0 && (
                <ul className="mt-4 space-y-1 border-t border-gray-100 pt-4">
                  {category.children.map((child) => (
                    <li key={child.id}>
                      <Link
                        href={`${base}/categories/${child.slug}`}
                        className="text-sm text-gray-600 hover:text-primary-600 transition-colors"
                      >
                        {child.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-center py-12 text-gray-500">
          <p>{t("common.noResults")}</p>
        </div>
      )}
    </main>
  );
}
