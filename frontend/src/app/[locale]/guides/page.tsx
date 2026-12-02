import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import Link from "next/link";
import { getGuides } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";

type Props = {
  params: Promise<{ locale: string }>;
};

export default async function GuidesPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  let guides;
  try {
    // No country filter yet: country routing is #31.
    guides = await getGuides(locale, { pageSize: 100 });
  } catch {
    guides = { data: [], meta: { pagination: undefined } };
  }

  return <GuidesContent locale={locale} guides={guides.data} />;
}

function GuidesContent({
  locale,
  guides,
}: {
  locale: string;
  guides: Awaited<ReturnType<typeof getGuides>>["data"];
}) {
  const t = useTranslations();

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: `/${locale}` },
          { label: t("guide.title") },
        ]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-2">{t("guide.title")}</h1>
      <p className="text-gray-600 mb-8">{t("guide.intro")}</p>

      {guides.length > 0 ? (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {guides.map((guide) => (
            <li key={guide.id}>
              <Link
                href={`/${locale}/guides/${guide.slug}`}
                className="group block h-full rounded-lg border border-gray-200 bg-white p-6 hover:shadow-lg transition-shadow"
              >
                {guide.category && (
                  <p className="text-xs font-medium uppercase tracking-wide text-primary-700">
                    {guide.category.name}
                  </p>
                )}
                <h2 className="mt-1 text-xl font-semibold text-gray-900 group-hover:text-primary-600 transition-colors">
                  {guide.title}
                </h2>
                <p className="mt-2 text-gray-600">{guide.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-center py-12 text-gray-500">
          <p>{t("guide.noGuides")}</p>
        </div>
      )}
    </main>
  );
}
