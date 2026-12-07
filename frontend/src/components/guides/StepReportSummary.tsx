import { useTranslations } from "next-intl";
import { TrustBadge } from "@/components/content/TrustBadge";
import { WINDOW_MONTHS, type DurationRange, type StepSummary } from "@/lib/step-report-aggregate";

/**
 * What other users report about a step (#37), shown next to the step's
 * official `estimatedTime`.
 *
 * Always labelled with the community TrustBadge (#38) — the same treatment as
 * community tips — and with its count and time window, so it can never be read
 * as the authority's own figure. It complements the official text, it does not
 * replace it: both stay on the page.
 *
 * Only ever receives a summary that already passed the minimums
 * (lib/step-report-aggregate.ts). No free text is ever part of it.
 */
export function StepReportSummary({ summary }: { summary: StepSummary }) {
  const t = useTranslations("stepReports");

  const range = (d: DurationRange) =>
    d.from === d.to
      ? t(`buckets.${d.from}`)
      : t("rangeBetween", { from: t(`buckets.${d.from}`), to: t(`buckets.${d.to}`) });

  return (
    <div className="sm:col-span-2 rounded-md border-2 border-dashed border-amber-700/40 bg-amber-50/40 p-3">
      <dt className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
        <TrustBadge status="community" />
        <span>{t("heading")}</span>
      </dt>
      <dd className="mt-2 space-y-1 text-gray-800">
        {summary.duration && <p>{t("duration", { range: range(summary.duration) })}</p>}
        {summary.interpreter && (
          <p>{t("interpreter", { percent: summary.interpreter.yesPercent, count: summary.interpreter.n })}</p>
        )}
        {summary.offices.length > 0 && (
          <ul className="list-disc ps-5">
            {summary.offices.map((o) => (
              <li key={o.city}>
                {t("office", { city: o.city, range: range(o.duration), count: o.duration.n })}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-gray-600">
          {t("basis", { count: summary.n, months: WINDOW_MONTHS })} {t("notOfficial")}
        </p>
      </dd>
    </div>
  );
}
