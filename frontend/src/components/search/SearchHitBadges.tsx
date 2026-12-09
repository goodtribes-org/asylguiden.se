import { TrustBadge } from "@/components/content/TrustBadge";
import { showsMachineTranslationBadge } from "@/lib/search-hit-badges";
import type { SearchResult } from "@/types";

/**
 * The trust badges of one search hit, shared by the results page and the
 * SearchBar dropdown so the two never disagree (#38, #16).
 *
 *  - the hit's `verificationStatus`, when it has one;
 *  - the per-locale machine-translation badge (#16) when this language version
 *    is a machine translation. Skipped when the status badge already says
 *    `machine-draft`, so the same badge never shows twice.
 */
export function SearchHitBadges({
  hit,
}: {
  hit: Pick<SearchResult, "verificationStatus" | "machineTranslated">;
}) {
  return (
    <>
      {hit.verificationStatus && (
        <TrustBadge status={hit.verificationStatus} machineTranslated={hit.machineTranslated} />
      )}
      {showsMachineTranslationBadge(hit) && <TrustBadge status="machine-draft" machineTranslated />}
    </>
  );
}
