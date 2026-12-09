import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { notFound, redirect } from "next/navigation";
import Image from "next/image";
import { getArticleBySlug, getLinkableConcepts, getStrapiImageUrl } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { ContentBlocks } from "@/components/content/ContentBlocks";
import { MachineTranslationNotice } from "@/components/content/MachineTranslationNotice";
import { Clock, ExternalLink, Calendar } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { countryPath, DEFAULT_COUNTRY } from "@/lib/countries";
import { ConceptLinker, type ConceptTip } from "@/lib/concept-linking";
import { ProvenanceNotice } from "@/components/content/ProvenanceNotice";

type Props = {
  params: Promise<{ locale: string; country: string; slug: string }>;
};

export default async function ArticlePage({ params }: Props) {
  const { locale, country, slug } = await params;
  setRequestLocale(locale);

  const article = await getArticleBySlug(locale, slug);

  if (!article) {
    notFound();
  }

  // An article lives in exactly one country; unassigned (pre-#6) articles
  // belong to the default one. Opened under another country — a hand-edited
  // URL, or a link shared before the reader switched — send it to its own
  // country rather than show, say, Swedish rules under a Norwegian heading.
  const articleCountry = article.country?.code?.toLowerCase() ?? DEFAULT_COUNTRY;
  if (articleCountry !== country) {
    redirect(`${countryPath(locale, articleCountry)}/articles/${slug}`);
  }

  const base = countryPath(locale, country);

  // Inline concept marks (#32), first occurrence in the article's body text.
  const linker = new ConceptLinker(await getLinkableConcepts(locale, country));
  const content = linker.link(article.content);
  const tips = linker.tips((s) => `${base}/concepts/${s}`);

  return (
    <ArticleContent article={{ ...article, content }} tips={tips} locale={locale} base={base} />
  );
}

function ArticleContent({
  article,
  tips,
  locale,
  base,
}: {
  article: NonNullable<Awaited<ReturnType<typeof getArticleBySlug>>>;
  tips: Record<string, ConceptTip>;
  locale: string;
  base: string;
}) {
  const t = useTranslations();

  const difficultyVariant = {
    beginner: "success" as const,
    intermediate: "warning" as const,
    advanced: "info" as const,
  };

  return (
    <main className="max-w-4xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: base },
          ...(article.category
            ? [
                {
                  label: article.category.name,
                  href: `${base}/categories/${article.category.slug}`,
                },
              ]
            : []),
          { label: article.title },
        ]}
        className="mb-6"
      />

      <article>
        {/* Header */}
        <header className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mb-4">
            {article.title}
          </h1>
          <p className="text-lg text-gray-600 mb-4">{article.summary}</p>

          {/* Meta */}
          <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500">
            {article.publishedAt && (
              <span className="flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                {formatDate(article.publishedAt, locale)}
              </span>
            )}
            {article.estimatedReadTime && (
              <span className="flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {t("common.minuteRead", { count: article.estimatedReadTime })}
              </span>
            )}
            {article.difficulty && (
              <Badge variant={difficultyVariant[article.difficulty]}>
                {t(`article.${article.difficulty}`)}
              </Badge>
            )}
          </div>

          {/* Tags */}
          {article.tags && article.tags.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-4">
              {article.tags.map((tag) => (
                <Badge key={tag.id}>{tag.name}</Badge>
              ))}
            </div>
          )}
        </header>

        <MachineTranslationNotice
          machineTranslated={article.machineTranslated}
          humanReviewed={article.humanReviewed}
        />

        {/* Featured Image */}
        {article.featuredImage && (
          <div className="relative w-full h-64 md:h-96 rounded-lg overflow-hidden mb-8">
            <Image
              src={getStrapiImageUrl(article.featuredImage.url)}
              alt={article.featuredImage.alternativeText || article.title}
              fill
              className="object-cover"
              priority
              sizes="(max-width: 768px) 100vw, 896px"
            />
          </div>
        )}

        {/* Content */}
        <div className="prose prose-lg max-w-none rtl:prose-rtl prose-headings:text-gray-900 prose-a:text-primary-600 prose-a:no-underline hover:prose-a:underline">
          {article.content && (
            <ContentBlocks content={article.content} concepts={tips} />
          )}
        </div>

        {/* Source */}
        {article.sourceUrl && (
          <div className="mt-8 p-4 bg-gray-50 rounded-lg border border-gray-200">
            <p className="text-sm text-gray-600">
              <span className="font-medium">{t("article.source")}: </span>
              <a
                href={article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary-600 hover:underline inline-flex items-center gap-1"
              >
                {article.sourceOrganization || article.sourceUrl}
                <ExternalLink className="h-3 w-3" />
              </a>
            </p>
          </div>
        )}

        {/* Trust status (#17): an article whose source changed is flagged
            needs-review like a guide. Most collector articles have no
            provenance and show nothing here. */}
        {article.provenance && (
          <div className="mt-8">
            <ProvenanceNotice
              provenance={article.provenance}
              locale={locale}
              machineTranslated={article.machineTranslated}
            />
          </div>
        )}
      </article>

      {/* Related Articles */}
      {article.relatedArticles && article.relatedArticles.length > 0 && (
        <section className="mt-12">
          <h2 className="text-2xl font-bold mb-6">
            {t("article.relatedArticles")}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {article.relatedArticles.map((related) => (
              <Card
                key={related.id}
                title={related.title}
                description={related.summary}
                href={`${base}/articles/${related.slug}`}
                imageUrl={related.featuredImage?.url}
                badge={related.category?.name}
              />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
