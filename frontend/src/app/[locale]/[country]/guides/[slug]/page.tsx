import { setRequestLocale } from "next-intl/server";
import { useTranslations } from "next-intl";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Clock } from "lucide-react";
import { getCommunityTips, getGuideBySlug, getLinkableConcepts } from "@/lib/strapi";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { ProvenanceNotice } from "@/components/content/ProvenanceNotice";
import { MachineTranslationNotice } from "@/components/content/MachineTranslationNotice";
import { JourneyMap } from "@/components/guides/JourneyMap";
import { StepProgressProvider } from "@/components/guides/StepProgress";
import { PrintButton } from "@/components/guides/PrintButton";
import { ShareButton } from "@/components/guides/ShareButton";
import { GuideUsageBeacon } from "@/components/guides/GuideUsageBeacon";
import { CommunityTips } from "@/components/community/CommunityTips";
import { countryPath, DEFAULT_COUNTRY } from "@/lib/countries";
import { ConceptLinker, type ConceptTip } from "@/lib/concept-linking";
import { getStepReportSummaries } from "@/lib/step-reports";
import type { StepSummary } from "@/lib/step-report-aggregate";
import type { CommunityTip } from "@/types";

type Props = {
  params: Promise<{ locale: string; country: string; slug: string }>;
};

// Drafts never reach this page: Strapi's REST API returns only published
// entries unless `status=draft` is asked for, and the public path never asks.
export default async function GuidePage({ params }: Props) {
  const { locale, country, slug } = await params;
  setRequestLocale(locale);

  const guide = await getGuideBySlug(locale, slug);

  if (!guide) {
    notFound();
  }

  // A guide belongs to one country; opened under another, send it home
  // (same rule as articles).
  const guideCountry = guide.country?.code?.toLowerCase() ?? DEFAULT_COUNTRY;
  if (guideCountry !== country) {
    redirect(`${countryPath(locale, guideCountry)}/guides/${slug}`);
  }

  const base = countryPath(locale, country);

  // Inline concept marks (#32): one concept list per page, and steps linked in
  // the order they render, so each concept is marked at its first occurrence
  // in the whole guide rather than once per step.
  const linker = new ConceptLinker(await getLinkableConcepts(locale, country));
  const steps = (guide.steps ?? []).map((step) => ({
    ...step,
    description: linker.link(step.description),
  }));
  const tips = linker.tips((s) => `${base}/concepts/${s}`);

  // Published tips only (#35): unmoderated submissions are drafts in Strapi.
  const communityTips = await getCommunityTips(locale, guide.documentId);

  // User-reported aggregates (#37): only steps past the minimums, never a single answer.
  const reportSummaries = await getStepReportSummaries(guide.documentId);

  return (
    <GuideContent
      guide={{ ...guide, steps }}
      tips={tips}
      communityTips={communityTips}
      reportSummaries={reportSummaries}
      locale={locale}
      base={base}
    />
  );
}

function GuideContent({
  guide,
  tips,
  communityTips,
  reportSummaries,
  locale,
  base,
}: {
  guide: NonNullable<Awaited<ReturnType<typeof getGuideBySlug>>>;
  tips: Record<string, ConceptTip>;
  communityTips: CommunityTip[];
  reportSummaries: Record<string, StepSummary>;
  locale: string;
  base: string;
}) {
  const t = useTranslations();

  // Direct prerequisites only — never followed transitively, so guides that
  // require each other cannot make the page recurse.
  const prerequisites = (guide.prerequisites ?? []).filter(
    (p, i, all) => p.slug !== guide.slug && all.findIndex((q) => q.slug === p.slug) === i
  );
  const steps = guide.steps ?? [];

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      <Breadcrumbs
        items={[
          { label: t("common.home"), href: base },
          { label: t("guide.title"), href: `${base}/guides` },
          { label: guide.title },
        ]}
        className="mb-6 print:hidden"
      />

      <article>
        <header className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mb-4">{guide.title}</h1>
          <p className="text-lg text-gray-600 mb-4">{guide.summary}</p>
          <div className="flex flex-wrap items-center gap-4">
            {guide.estimatedTotalTime && (
              <span className="flex items-center gap-1.5 text-sm text-gray-500">
                <Clock aria-hidden="true" className="h-4 w-4" />
                {t("guide.totalTime", { time: guide.estimatedTotalTime })}
              </span>
            )}
            <PrintButton label={t("guide.print")} />
            {/* #114: the browser's share sheet, or copy the link; no share widgets. */}
            <ShareButton
              title={guide.title}
              summary={guide.summary}
              path={`${base}/guides/${guide.slug}`}
              labels={{
                share: t("guide.share"),
                copied: t("guide.copied"),
                copyManually: t("guide.copyManually"),
              }}
            />
            <Link
              href={`${base}/guides/${guide.slug}/text`}
              className="text-sm font-medium text-primary-700 underline hover:text-primary-800 print:hidden"
            >
              {t("guide.textVersion")}
            </Link>
          </div>
        </header>

        <MachineTranslationNotice
          machineTranslated={guide.machineTranslated}
          humanReviewed={guide.humanReviewed}
        />

        {prerequisites.length > 0 && (
          <section className="mb-8 rounded-lg border border-primary-200 bg-primary-50 p-4 print:bg-white">
            <h2 className="font-semibold text-gray-900">{t("guide.prerequisiteGuides")}</h2>
            <p className="mt-1 text-sm text-gray-700">{t("guide.prerequisiteGuidesIntro")}</p>
            <ul className="mt-3 space-y-2">
              {prerequisites.map((p) => (
                <li key={p.slug}>
                  <Link
                    href={`${base}/guides/${p.slug}`}
                    className="font-medium text-primary-700 underline hover:text-primary-800"
                  >
                    {p.title}
                  </Link>
                  {p.summary && <p className="text-sm text-gray-600">{p.summary}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {steps.length > 0 && (
          <section aria-labelledby="guide-steps">
            <h2 id="guide-steps" className="mb-6 text-2xl font-bold text-gray-900">
              {t("guide.steps")}
            </h2>
            {/* Steps are localized (beslutslogg 29). A version without its own
                steps shows the Swedish ones; `lang` keeps screen readers and
                translation tools from treating them as the page language. */}
            <div lang={guide.stepsLocale && guide.stepsLocale !== locale ? guide.stepsLocale : undefined}>
              {/* Signed-in step checklist (#33): one data source for this page and "Mina vägar". */}
              <StepProgressProvider
                guideDocumentId={guide.documentId}
                stepKeys={steps.map((s) => s.key).filter(Boolean)}
              >
                <JourneyMap
                  steps={steps}
                  concepts={tips}
                  guideDocumentId={guide.documentId}
                  locale={locale}
                  reportSummaries={reportSummaries}
                  officesBase={base}
                />
              </StepProgressProvider>
            </div>
          </section>
        )}

        {/* Anonymous counters (#41): guide viewed, steps seen. No id, no cookie, honours DNT/GPC. */}
        <GuideUsageBeacon
          guideDocumentId={guide.documentId}
          locale={locale}
          stepKeys={steps.map((s) => s.key).filter(Boolean)}
        />

        <div className="mt-10">
          <ProvenanceNotice
            provenance={guide.provenance}
            locale={locale}
            machineTranslated={guide.machineTranslated}
          />
        </div>
      </article>

      {/* Outside <article> on purpose: tips are not part of the guide (#35). */}
      <CommunityTips
        tips={communityTips}
        steps={steps}
        guideDocumentId={guide.documentId}
        locale={locale}
      />
    </main>
  );
}
