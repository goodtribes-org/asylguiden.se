import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { BlocksRenderer } from "@strapi/blocks-react-renderer";
import { getFAQs } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { countryPath } from "@/lib/countries";
import type { Category, FAQ } from "@/types";

type Props = {
  params: Promise<{ locale: string; country: string }>;
};

type FAQGroup = { category: Category | null; faqs: FAQ[] };

/**
 * Group FAQs by category (#34).
 *
 * Strapi sorts by `sortOrder` across all FAQs; grouping keeps that order
 * within each group. Groups follow the category's own `sortOrder`, and
 * questions without a category come last.
 */
function groupByCategory(faqs: FAQ[]): FAQGroup[] {
  const groups = new Map<string, FAQGroup>();
  for (const faq of faqs) {
    const key = faq.category?.documentId ?? "";
    const group = groups.get(key) ?? { category: faq.category ?? null, faqs: [] };
    group.faqs.push(faq);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.category) return 1;
    if (!b.category) return -1;
    return (a.category.sortOrder ?? 0) - (b.category.sortOrder ?? 0);
  });
}

export default async function FAQPage({ params }: Props) {
  const { locale, country } = await params;
  setRequestLocale(locale);

  let faqs: FAQ[];
  try {
    faqs = (await getFAQs(locale)).data;
  } catch {
    // Strapi may not be running yet (e.g. during a CI build).
    faqs = [];
  }

  return <FAQContent base={countryPath(locale, country)} groups={groupByCategory(faqs)} />;
}

function FAQContent({ base, groups }: { base: string; groups: FAQGroup[] }) {
  const t = useTranslations();

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[{ label: t("common.home"), href: base }, { label: t("faq.title") }]}
        className="mb-6"
      />

      <h1 className="text-3xl font-bold mb-2">{t("faq.title")}</h1>
      <p className="text-gray-600 mb-8">{t("faq.intro")}</p>

      {groups.length > 0 ? (
        <div className="space-y-10">
          {groups.map((group) => {
            const headingId = `faq-group-${group.category?.slug ?? "other"}`;
            return (
              <section key={headingId} aria-labelledby={headingId}>
                <h2 id={headingId} className="text-xl font-semibold mb-4">
                  {group.category?.name ?? t("faq.otherQuestions")}
                </h2>
                {/*
                  <details>/<summary>: open and close with keyboard and screen
                  reader, and without JavaScript. The id lets search hits
                  (#20) link straight to one question.
                */}
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                  {group.faqs.map((faq) => (
                    <details key={faq.documentId} id={`faq-${faq.documentId}`} className="group">
                      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden px-5 py-4 font-medium text-gray-900 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-600 flex items-start justify-between gap-4">
                        <span>{faq.question}</span>
                        <span
                          aria-hidden="true"
                          className="text-gray-400 transition-transform group-open:rotate-45 text-xl leading-none"
                        >
                          +
                        </span>
                      </summary>
                      {faq.answer?.length ? (
                        <div className="px-5 pb-5 prose max-w-none rtl:prose-rtl prose-a:text-primary-600">
                          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                          <BlocksRenderer content={faq.answer as any} />
                        </div>
                      ) : null}
                    </details>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="text-center py-12 text-gray-500">
          <p>{t("faq.noFaqs")}</p>
        </div>
      )}
    </main>
  );
}
