import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getGuideBySlug } from "@/lib/strapi";
import { countryPath, DEFAULT_COUNTRY } from "@/lib/countries";
import { officesHref, telHref } from "@/lib/offices";
import { blocksToText, guideAsPlainText, textDirection } from "@/lib/share";
import { PrintButton } from "@/components/guides/PrintButton";
import { CopyTextButton, ShareButton } from "@/components/guides/ShareButton";

type Props = {
  params: Promise<{ locale: string; country: string; slug: string }>;
};

// The guide page is the one to index; this is the same content, stripped down.
export const metadata: Metadata = { robots: { index: false } };

/**
 * Text-first version of a guide (#114): steps, what to bring, warnings, time
 * and cost — no images, no timeline graphics, no client-side widgets beyond the
 * share/copy/print buttons. Small to load, prints cleanly, and its plain-text
 * copy is made for pasting into WhatsApp or an SMS.
 */
export default async function GuideTextPage({ params }: Props) {
  const { locale, country, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();

  const guide = await getGuideBySlug(locale, slug);
  if (!guide) notFound();

  const guideCountry = guide.country?.code?.toLowerCase() ?? DEFAULT_COUNTRY;
  if (guideCountry !== country) {
    redirect(`${countryPath(locale, guideCountry)}/guides/${slug}/text`);
  }

  const base = countryPath(locale, country);
  const guidePath = `${base}/guides/${slug}`;
  const steps = guide.steps ?? [];
  // Steps may be the Swedish fallback (beslutslogg 29): mark their language
  // and direction, so an Arabic page with Swedish steps still reads correctly.
  const stepsLocale = guide.stepsLocale ?? locale;
  const stepsLang = stepsLocale !== locale ? stepsLocale : undefined;

  const plainText = guideAsPlainText(
    {
      title: guide.title,
      summary: guide.summary,
      estimatedTotalTime: guide.estimatedTotalTime,
      steps,
    },
    {
      step: (number) => t("guide.stepNumber", { number }),
      totalTime: t("guide.totalTimeLabel"),
      authority: t("guide.authority"),
      phone: t("guide.phone"),
      estimatedTime: t("guide.estimatedTime"),
      cost: t("guide.cost"),
      bring: t("guide.bring"),
      warning: t("guide.warning"),
      link: t("guide.link"),
    }
  );

  const copyLabels = { copied: t("guide.copied"), copyManually: t("guide.copyManually") };

  return (
    <main className="max-w-2xl mx-auto px-4 py-8 text-gray-900">
      <p className="mb-6 print:hidden">
        <Link href={guidePath} className="text-sm text-primary-700 underline hover:text-primary-800">
          {t("guide.backToGuide")}
        </Link>
      </p>

      <article>
        <header className="mb-6">
          <h1 className="text-2xl font-bold mb-2">{guide.title}</h1>
          {guide.summary && <p className="mb-2">{guide.summary}</p>}
          {guide.estimatedTotalTime && (
            <p className="text-sm">{t("guide.totalTime", { time: guide.estimatedTotalTime })}</p>
          )}
        </header>

        <div className="mb-8 flex flex-wrap items-start gap-3 print:hidden">
          <PrintButton label={t("guide.print")} />
          <ShareButton
            title={guide.title}
            summary={guide.summary}
            path={guidePath}
            labels={{ share: t("guide.share"), ...copyLabels }}
          />
          <CopyTextButton text={plainText} path={guidePath} labels={{ copy: t("guide.copyText"), ...copyLabels }} />
        </div>

        {steps.length > 0 && (
          <ol lang={stepsLang} dir={stepsLang ? textDirection(stepsLang) : undefined} className="space-y-6">
            {steps.map((step, index) => {
              const description = blocksToText(step.description);
              const authority = step.authority;
              return (
                <li key={step.id ?? step.key} className="break-inside-avoid border-t border-gray-300 pt-4">
                  <h2 className="text-lg font-semibold">
                    {t("guide.stepNumber", { number: index + 1 })}: {step.title}
                  </h2>
                  {description &&
                    description.split("\n").map((line, i) => (
                      <p key={i} className="mt-1">
                        {line}
                      </p>
                    ))}
                  <dl className="mt-2 space-y-1 text-sm">
                    {authority && (
                      <div>
                        <dt className="inline font-medium">{t("guide.authority")}: </dt>
                        <dd className="inline">
                          <bdi>{authority.name}</bdi>
                          {authority.phone && (
                            <>
                              {", "}
                              <a href={telHref(authority.phone)}>
                                <bdi dir="ltr">{authority.phone}</bdi>
                              </a>
                            </>
                          )}
                          {authority.slug && (authority.offices ?? []).length > 0 && (
                            <>
                              {" · "}
                              <Link
                                href={officesHref(base, authority.slug)}
                                className="text-primary-700 underline print:hidden"
                              >
                                {t("guide.seeOffices")}
                              </Link>
                            </>
                          )}
                        </dd>
                      </div>
                    )}
                    {step.estimatedTime && (
                      <div>
                        <dt className="inline font-medium">{t("guide.estimatedTime")}: </dt>
                        <dd className="inline">{step.estimatedTime}</dd>
                      </div>
                    )}
                    {step.cost && (
                      <div>
                        <dt className="inline font-medium">{t("guide.cost")}: </dt>
                        <dd className="inline">{step.cost}</dd>
                      </div>
                    )}
                    {step.requiredDocuments && step.requiredDocuments.length > 0 && (
                      <div>
                        <dt className="font-medium">{t("guide.bring")}:</dt>
                        <dd>
                          <ul className="list-disc ps-5">
                            {step.requiredDocuments.map((doc) => (
                              <li key={doc.id}>
                                {doc.label}
                                {doc.description && <> — {doc.description}</>}
                              </li>
                            ))}
                          </ul>
                        </dd>
                      </div>
                    )}
                    {step.warningNote && (
                      <div>
                        <dt className="inline font-semibold">{t("guide.warning")}: </dt>
                        <dd className="inline">{step.warningNote}</dd>
                      </div>
                    )}
                    {step.actionUrl && (
                      <div>
                        <dt className="inline font-medium">{t("guide.link")}: </dt>
                        <dd className="inline break-all">
                          <a href={step.actionUrl} rel="noopener noreferrer" className="underline">
                            <bdi dir="ltr">{step.actionUrl}</bdi>
                          </a>
                        </dd>
                      </div>
                    )}
                  </dl>
                </li>
              );
            })}
          </ol>
        )}
      </article>
    </main>
  );
}
