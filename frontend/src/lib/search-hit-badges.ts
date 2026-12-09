/**
 * Whether a search hit gets the separate per-locale machine-translation badge
 * (#16), on the results page and in the SearchBar dropdown alike.
 *
 * `machineTranslated` on a search document is already "machine translated and
 * not reviewed" for that locale (backend search/documents.ts). The badge is
 * skipped when the hit's status badge already says `machine-draft`, so the
 * same badge never shows twice on one hit.
 */
export function showsMachineTranslationBadge(hit: {
  verificationStatus?: string | null;
  machineTranslated?: boolean | null;
}): boolean {
  return hit.machineTranslated === true && hit.verificationStatus !== "machine-draft";
}
