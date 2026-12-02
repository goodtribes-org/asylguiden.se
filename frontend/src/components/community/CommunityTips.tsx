import { useTranslations } from "next-intl";
import { Users } from "lucide-react";
import type { CommunityTip, GuideStep } from "@/types";
import { TipForm } from "./TipForm";
import { HelpfulCount, TrustBadge } from "@/components/content/TrustBadge";
import { ReportTipButton } from "./ReportTipButton";

/**
 * Tips from other users about a guide (#35) — published tips plus the form.
 *
 * Kept visibly and structurally apart from the guide's official content: its
 * own section and heading, a different colour, and the "not official" notice
 * above the list, not in a footnote. Tip text is rendered as plain text — React
 * escapes it — never as HTML. No contributor is shown: there is nothing to show,
 * the pseudonym never leaves Strapi.
 */
export function CommunityTips({
  tips,
  steps,
  guideDocumentId,
  locale,
}: {
  tips: CommunityTip[];
  steps: GuideStep[];
  guideDocumentId: string;
  locale: string;
}) {
  const t = useTranslations("community");
  const stepNumber = new Map(steps.map((s, i) => [s.key, { number: i + 1, title: s.title }]));

  return (
    <section
      aria-labelledby="community-tips"
      className="mt-12 rounded-lg border border-amber-300 bg-amber-50 p-5 print:hidden"
    >
      <h2 id="community-tips" className="flex items-center gap-2 text-xl font-bold text-gray-900">
        <Users aria-hidden="true" className="h-5 w-5 text-amber-700" />
        {t("title")}
      </h2>
      <p className="mt-2 text-sm font-medium text-amber-900">{t("notOfficial")}</p>

      {tips.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {tips.map((tip) => {
            const step = tip.relatedStepKey ? stepNumber.get(tip.relatedStepKey) : undefined;
            return (
              <li key={tip.documentId} className="rounded-md border border-amber-200 bg-white p-4">
                {/* Every tip carries the label itself, not only the section —
                    a tip read on its own (scrolled to, shared, screenshotted)
                    must still say it is not official. Always "community": a
                    tip never becomes verified (#35). */}
                <TrustBadge status="community" className="mb-2" />
                {step && (
                  <p className="mb-1 text-xs font-medium text-gray-500">
                    {t("appliesToStep", { number: step.number, title: step.title })}
                  </p>
                )}
                <p className="whitespace-pre-line text-gray-800">{tip.body}</p>
                <HelpfulCount count={tip.helpfulCount} />
                <ReportTipButton documentId={tip.documentId} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-gray-600">{t("empty")}</p>
      )}

      <TipForm
        guideDocumentId={guideDocumentId}
        steps={steps.map((s, i) => ({ key: s.key, label: `${i + 1}. ${s.title}` }))}
        locale={locale}
      />
    </section>
  );
}
