import { useTranslations } from "next-intl";
import type { Provenance } from "@/types";
import { normalizeStatus, trustMessageKey, TrustBadge } from "./TrustBadge";

/**
 * Shows where a piece of content came from and when a human last checked it,
 * in the site-wide trust treatment (#38, which took this over from #10).
 *
 * Three rules this encodes, and must keep encoding:
 *  - the states never read as interchangeable grey chips — the badge carries
 *    icon, colour, border style and text (TrustBadge);
 *  - every state explains what it means, `machine-draft` above all: "draft" on
 *    its own tells a reader nothing about whether they can rely on the text;
 *  - a missing `lastVerifiedAt` renders as "not checked", never as an omitted
 *    line and never as "Invalid Date" — a missing date must not look verified.
 */

export function formatVerifiedAt(value: string | undefined, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(date);
}

export function ProvenanceNotice({
  provenance,
  locale,
  machineTranslated,
}: {
  provenance?: Provenance;
  locale: string;
  /** This language version is a machine translation (#16); picks the machine-draft wording. */
  machineTranslated?: boolean | null;
}) {
  const t = useTranslations("trust");

  if (!provenance) {
    return null;
  }

  const verifiedAt = formatVerifiedAt(provenance.lastVerifiedAt, locale);
  // "Verified" with no date of verification is a contradiction; showing a green
  // stamp on it would be worse than showing none. Read it as needing review.
  let status = normalizeStatus(provenance.verificationStatus);
  if (status === "verified" && !verifiedAt) status = "needs-review";
  const key = trustMessageKey(status, machineTranslated);

  return (
    <aside className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
      <TrustBadge status={status} machineTranslated={machineTranslated} size="md" />
      <p className="mt-2 text-gray-700">{t(`${key}.meaning`)}</p>
      <dl className="mt-3 space-y-1 text-gray-700">
        <div className="flex flex-wrap gap-x-2">
          <dt className="font-medium">{t("lastVerified")}</dt>
          <dd>{verifiedAt ?? t("notVerified")}</dd>
        </div>
        {provenance.sourceUrl && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="font-medium">{t("source")}</dt>
            <dd className="min-w-0 break-words">
              <a
                className="underline"
                href={provenance.sourceUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                {provenance.sourceAuthority?.name ?? provenance.sourceUrl}
              </a>
            </dd>
          </div>
        )}
      </dl>
      {provenance.legalDisclaimer && (
        <p className="mt-3 border-t border-gray-200 pt-3 text-xs text-gray-600">
          {provenance.legalDisclaimer}
        </p>
      )}
    </aside>
  );
}
