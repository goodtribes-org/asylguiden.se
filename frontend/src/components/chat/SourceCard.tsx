import { useLocale, useTranslations } from "next-intl";
import { formatVerifiedAt } from "@/components/content/ProvenanceNotice";
import { normalizeStatus, TrustBadge } from "@/components/content/TrustBadge";
import { linkHost, type ChatSource } from "@/lib/chat/client";

/**
 * One source under an answer (#28 criterion 2): title, authority, when a human
 * last checked it, and a link to the full page.
 *
 * Wording and badge are the site-wide trust treatment (#38) — the same
 * `trust.*` strings and TrustBadge as ProvenanceNotice, not a second set. So
 * community content keeps its dashed border and label, and a missing
 * `lastVerifiedAt` reads "Not checked", never an empty line.
 *
 * Title, authority and host are in <bdi>: they are often Swedish inside an
 * Arabic or Persian card.
 */
export function SourceCard({ source }: { source: ChatSource }) {
  const t = useTranslations();
  const locale = useLocale();
  const verifiedAt = formatVerifiedAt(source.lastVerifiedAt ?? undefined, locale);
  // As in ProvenanceNotice: "verified" without a date must not get the green stamp.
  let status = normalizeStatus(source.verificationStatus);
  if (status === "verified" && !verifiedAt) status = "needs-review";
  const host = linkHost(source.url);

  return (
    <li className="rounded-lg border border-gray-200 bg-white p-3 text-sm">
      <a
        href={source.url}
        className="font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        {...(host ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        <bdi>{source.title}</bdi>
      </a>
      {host && (
        <span className="ms-1 text-xs text-gray-600">
          (<bdi>{host}</bdi>)
        </span>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <TrustBadge status={status} />
        {source.authority && (
          <span className="text-gray-700">
            <bdi>{source.authority}</bdi>
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-gray-700">
        {t("trust.lastVerified")} {verifiedAt ?? t("trust.notVerified")}
      </p>
    </li>
  );
}
