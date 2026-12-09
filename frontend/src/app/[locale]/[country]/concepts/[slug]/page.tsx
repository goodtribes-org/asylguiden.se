import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getConceptBySlug, getLinkableConcepts } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { ProvenanceNotice } from "@/components/content/ProvenanceNotice";
import { MachineTranslationNotice } from "@/components/content/MachineTranslationNotice";
import { ContentBlocks } from "@/components/content/ContentBlocks";
import { ConceptLinker, type ConceptTip } from "@/lib/concept-linking";
import { countryPath, DEFAULT_COUNTRY } from "@/lib/countries";
import type { BlockNode, Concept } from "@/types";

type Props = {
  params: Promise<{ locale: string; country: string; slug: string }>;
};

// `slug` is not localized (#8), so /<locale>/<country>/concepts/bankid is the
// same concept in every language; a locale without a translation is a 404.
export default async function ConceptPage({ params }: Props) {
  const { locale, country, slug } = await params;
  setRequestLocale(locale);

  const concept = await getConceptBySlug(locale, slug);

  if (!concept) {
    notFound();
  }

  // A concept belongs to one country; opened under another, send it home
  // (same rule as articles and guides).
  const conceptCountry = concept.country?.code?.toLowerCase() ?? DEFAULT_COUNTRY;
  if (conceptCountry !== country) {
    redirect(`${countryPath(locale, conceptCountry)}/concepts/${slug}`);
  }

  const base = countryPath(locale, country);

  // Other concepts mentioned in the explanation get inline marks too — never
  // this one, which would explain itself.
  const linker = new ConceptLinker(await getLinkableConcepts(locale, country), {
    exclude: [concept.slug],
  });
  const explanation = linker.link(concept.explanation);
  const whyYouNeedIt = linker.link(concept.whyYouNeedIt);
  const tips = linker.tips((s) => `${base}/concepts/${s}`);

  return (
    <ConceptContent
      concept={concept}
      explanation={explanation}
      whyYouNeedIt={whyYouNeedIt}
      tips={tips}
      locale={locale}
      base={base}
    />
  );
}

function ConceptContent({
  concept,
  explanation,
  whyYouNeedIt,
  tips,
  locale,
  base,
}: {
  concept: Concept;
  explanation?: BlockNode[];
  whyYouNeedIt?: BlockNode[];
  tips: Record<string, ConceptTip>;
  locale: string;
  base: string;
}) {
  const t = useTranslations();

  // relatedConcepts is one-way (#8): this concept points at these, which says
  // nothing about whether they point back. Shown as "related", nothing more.
  const related = (concept.relatedConcepts ?? []).filter(
    (c, i, all) => c.slug !== concept.slug && all.findIndex((d) => d.slug === c.slug) === i
  );

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: base },
          { label: t("concept.title"), href: `${base}/concepts` },
          { label: concept.term },
        ]}
        className="mb-6"
      />

      <article>
        <header className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mb-4">
            <bdi>{concept.term}</bdi>
          </h1>
          <p className="text-lg text-gray-700">{concept.shortDefinition}</p>
        </header>

        <MachineTranslationNotice
          machineTranslated={concept.machineTranslated}
          humanReviewed={concept.humanReviewed}
        />

        {explanation && explanation.length > 0 && (
          <section aria-labelledby="concept-explanation" className="mb-8">
            <h2 id="concept-explanation" className="mb-3 text-2xl font-bold text-gray-900">
              {t("concept.explanation")}
            </h2>
            <div className="prose max-w-none rtl:prose-rtl">
              <ContentBlocks content={explanation} concepts={tips} />
            </div>
          </section>
        )}

        {whyYouNeedIt && whyYouNeedIt.length > 0 && (
          <section aria-labelledby="concept-why" className="mb-8">
            <h2 id="concept-why" className="mb-3 text-2xl font-bold text-gray-900">
              {t("concept.whyYouNeedIt")}
            </h2>
            <div className="prose max-w-none rtl:prose-rtl">
              <ContentBlocks content={whyYouNeedIt} concepts={tips} />
            </div>
          </section>
        )}

        {related.length > 0 && (
          <section aria-labelledby="concept-related" className="mb-8">
            <h2 id="concept-related" className="mb-3 text-2xl font-bold text-gray-900">
              {t("concept.related")}
            </h2>
            <ul className="space-y-3">
              {related.map((c) => (
                <li key={c.slug}>
                  <Link
                    href={`${base}/concepts/${c.slug}`}
                    className="font-medium text-primary-700 underline hover:text-primary-800"
                  >
                    <bdi>{c.term}</bdi>
                  </Link>
                  {c.shortDefinition && <p className="text-sm text-gray-600">{c.shortDefinition}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="mb-8">
          <Link href={`${base}/concepts`} className="text-sm text-primary-700 underline hover:text-primary-800">
            {t("concept.allConcepts")}
          </Link>
        </p>

        <ProvenanceNotice
          provenance={concept.provenance}
          locale={locale}
          machineTranslated={concept.machineTranslated}
        />
      </article>
    </main>
  );
}
