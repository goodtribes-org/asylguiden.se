import { useTranslations } from "next-intl";
import { Clock, ExternalLink, FileText, MapPin, Phone, Wallet } from "lucide-react";
import type { GuideStep } from "@/types";
import type { ConceptTip } from "@/lib/concept-linking";
import { ContentBlocks } from "@/components/content/ContentBlocks";
import { StepWarning } from "./StepWarning";
import { StepCheckbox } from "./StepProgress";
import { StepReportForm } from "./StepReportForm";
import { StepReportSummary } from "./StepReportSummary";
import { officeCities, type StepSummary } from "@/lib/step-report-aggregate";
import { officesHref } from "@/lib/offices";

/**
 * Anchor id for a step: `step-<key>`. Derived from `key`, so links survive
 * reordering. Search hits for steps (#20, `lib/search-links.ts`) link to the
 * same id, so keep the two in step.
 */
export function stepAnchor(key: string): string {
  return `step-${key}`;
}

/** In-page href for a step's anchor; the browser decodes it back to the id. */
function stepHref(key: string): string {
  return `#step-${encodeURIComponent(key)}`;
}

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

type StepRef = { number: number; step: GuideStep };

/**
 * Resolve `prerequisiteSteps` against step `key`s — never against positions,
 * which break the moment an editor inserts a step in the middle (#7).
 *
 * Only direct prerequisites are rendered, never the transitive chain, so a cycle
 * (A needs B, B needs A) cannot make the page loop; self-references, unknown
 * keys and duplicates are dropped.
 */
function resolvePrerequisites(step: GuideStep, byKey: Map<string, StepRef>): StepRef[] {
  const seen = new Set<string>();
  const refs: StepRef[] = [];
  const keys = Array.isArray(step.prerequisiteSteps) ? step.prerequisiteSteps : [];
  for (const key of keys) {
    if (typeof key !== "string" || key === step.key || seen.has(key)) continue;
    seen.add(key);
    const ref = byKey.get(key);
    if (ref) refs.push(ref);
  }
  return refs.sort((a, b) => a.number - b.number);
}

/**
 * The guide's route as a vertical timeline.
 *
 * Semantics first: an ordered list with a real heading per step, so screen
 * readers, keyboard users and print all get the order for free. The line and
 * numbered nodes are decoration on top, laid out with logical properties
 * (`border-s`, `-start-*`, `ps-*`) so they move to the right edge in RTL.
 */
export function JourneyMap({
  steps,
  concepts,
  guideDocumentId,
  locale,
  reportSummaries = {},
  officesBase,
}: {
  steps: GuideStep[];
  /** Concepts marked in the step descriptions (#32); see ConceptLinker. */
  concepts?: Record<string, ConceptTip>;
  /** For the experience report form (#37); without it the form is not shown. */
  guideDocumentId?: string;
  locale?: string;
  /** User-reported aggregates by step key (#37), already past the minimums. */
  reportSummaries?: Record<string, StepSummary>;
  /** Country path (`/sv/se`) for linking a step's authority to its offices (#114). */
  officesBase?: string;
}) {
  const t = useTranslations("guide");

  const byKey = new Map<string, StepRef>();
  steps.forEach((step, index) => {
    if (step.key && !byKey.has(step.key)) {
      byKey.set(step.key, { number: index + 1, step });
    }
  });

  return (
    <ol className="ms-4 border-s-2 border-primary-200">
      {steps.map((step, index) => {
        const number = index + 1;
        const prerequisites = resolvePrerequisites(step, byKey);
        const actionHost = step.actionUrl ? hostname(step.actionUrl) : null;
        const authority = step.authority;

        return (
          <li
            key={step.id ?? step.key}
            id={step.key ? stepAnchor(step.key) : undefined}
            className="relative scroll-mt-24 ps-8 pb-10 last:pb-0 break-inside-avoid"
          >
            <span
              aria-hidden="true"
              className="absolute -start-[17px] top-0 flex h-8 w-8 items-center justify-center rounded-full bg-primary-600 text-sm font-semibold text-white ring-4 ring-white print:bg-white print:text-gray-900 print:ring-0 print:border print:border-gray-900"
            >
              {number}
            </span>

            <p className="text-sm font-medium text-primary-700">
              {t("stepNumber", { number })}
            </p>
            <h3 className="text-xl font-semibold text-gray-900">{step.title}</h3>
            {/* Signed-in checklist (#33); renders nothing outside StepProgressProvider. */}
            {step.key && <StepCheckbox stepKey={step.key} title={step.title} />}

            {prerequisites.length > 0 && (
              <div className="mt-2 text-sm text-gray-700">
                <span className="font-medium">{t("requires")}: </span>
                <ul className="inline">
                  {prerequisites.map((ref, i) => (
                    <li key={ref.step.key} className="inline">
                      {i > 0 && ", "}
                      <a
                        href={stepHref(ref.step.key)}
                        className="text-primary-700 underline hover:text-primary-800"
                      >
                        {t("requiresStep", { number: ref.number, title: ref.step.title })}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {step.description && step.description.length > 0 && (
              <div className="prose prose-sm mt-3 max-w-none rtl:prose-rtl">
                <ContentBlocks content={step.description} concepts={concepts} />
              </div>
            )}

            <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              {authority && (
                <div className="sm:col-span-2">
                  <dt className="font-medium text-gray-900">{t("authority")}</dt>
                  <dd className="text-gray-700">
                    {authority.website ? (
                      <a
                        href={authority.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary-700 underline hover:text-primary-800"
                      >
                        <bdi>{authority.name}</bdi>
                      </a>
                    ) : (
                      <bdi>{authority.name}</bdi>
                    )}
                    {authority.website && hostname(authority.website) && (
                      <span className="text-gray-500">
                        {" "}
                        (<bdi dir="ltr">{hostname(authority.website)}</bdi>)
                      </span>
                    )}
                    {authority.phone && (
                      <span className="mt-1 flex items-center gap-1.5">
                        <Phone aria-hidden="true" className="h-4 w-4 text-gray-400" />
                        <span className="sr-only">{t("phone")}: </span>
                        <a href={`tel:${authority.phone.replace(/\s+/g, "")}`} className="hover:underline">
                          <bdi dir="ltr">{authority.phone}</bdi>
                        </a>
                      </span>
                    )}
                    {authority.interpreterAvailable && (
                      <span className="mt-1 block text-gray-600">{t("interpreterAvailable")}</span>
                    )}
                    {officesBase && authority.slug && (authority.offices ?? []).length > 0 && (
                      <a
                        href={officesHref(officesBase, authority.slug)}
                        className="mt-1 inline-flex items-center gap-1.5 text-primary-700 underline hover:text-primary-800 print:hidden"
                      >
                        <MapPin aria-hidden="true" className="h-4 w-4" />
                        {t("seeOffices")}
                      </a>
                    )}
                  </dd>
                </div>
              )}

              {step.estimatedTime && (
                <div>
                  <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                    <Clock aria-hidden="true" className="h-4 w-4 text-gray-400" />
                    {t("estimatedTime")}
                  </dt>
                  <dd className="text-gray-700">{step.estimatedTime}</dd>
                </div>
              )}

              {/* User-reported (#37): beside the official estimate, labelled as community data. */}
              {step.key && reportSummaries[step.key] && <StepReportSummary summary={reportSummaries[step.key]} />}

              {step.cost && (
                <div>
                  <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                    <Wallet aria-hidden="true" className="h-4 w-4 text-gray-400" />
                    {t("cost")}
                  </dt>
                  <dd className="text-gray-700">{step.cost}</dd>
                </div>
              )}

              {step.requiredDocuments && step.requiredDocuments.length > 0 && (
                <div className="sm:col-span-2">
                  <dt className="flex items-center gap-1.5 font-medium text-gray-900">
                    <FileText aria-hidden="true" className="h-4 w-4 text-gray-400" />
                    {t("bring")}
                  </dt>
                  <dd>
                    <ul className="mt-1 list-disc space-y-1 ps-5 text-gray-700">
                      {step.requiredDocuments.map((doc) => (
                        <li key={doc.id}>
                          <span className="font-medium">{doc.label}</span>
                          {doc.description && <span> — {doc.description}</span>}
                          {doc.whereToGetIt && (
                            <span className="block text-gray-500">{doc.whereToGetIt}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>

            {step.warningNote && <StepWarning label={t("warning")} note={step.warningNote} />}

            {step.actionUrl && (
              <p className="mt-4">
                <a
                  href={step.actionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 print:bg-white print:p-0 print:text-gray-900"
                >
                  <span>{t("action")}</span>
                  {actionHost && (
                    <span className="opacity-90 print:hidden">
                      (<bdi dir="ltr">{actionHost}</bdi>)
                    </span>
                  )}
                  <ExternalLink aria-hidden="true" className="h-4 w-4 shrink-0 print:hidden rtl:-scale-x-100" />
                </a>
                {/* On paper a link is just text — print the address itself. */}
                <span className="hidden break-all text-sm text-gray-900 print:block">
                  <bdi dir="ltr">{step.actionUrl}</bdi>
                </span>
              </p>
            )}

            {/* Signed-in, step marked done (#33) → structured experience report (#37). */}
            {step.key && guideDocumentId && locale && (
              <StepReportForm
                guideDocumentId={guideDocumentId}
                stepKey={step.key}
                offices={officeCities(authority?.offices)}
                locale={locale}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
