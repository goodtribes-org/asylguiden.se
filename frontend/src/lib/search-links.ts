import type { SearchContentType, SearchResult, VerificationStatus } from "@/types";

/**
 * Content types whose page exists in this frontend. A hit of any other type is
 * still shown — its title and summary are useful on their own — but not as a
 * link, because a link to a page that does not exist is a 404 for a reader who
 * came looking for help.
 *
 * Add a type here in the change that builds its page: guides (#30), concepts
 * (#32) — both done. Authorities have no page planned yet.
 */
const TYPES_WITH_PAGES: ReadonlySet<SearchContentType> = new Set([
  "article",
  "guide",
  "step",
  "concept",
  "faq",
  "community-tip",
]);

/** Where a hit of each type lives, once its page exists. */
function pathFor(hit: SearchResult): string | null {
  // FAQs have no slug and no page of their own: link to the question on the
  // FAQ page, where its <details> carries this id (#34).
  if (hit.contentType === "faq") return `/faq#faq-${encodeURIComponent(hit.documentId)}`;
  if (!hit.slug) return null;
  switch (hit.contentType) {
    case "article":
      return `/articles/${hit.slug}`;
    case "guide":
      return `/guides/${hit.slug}`;
    case "step":
      // A step's slug is its guide's. The anchor is the step's stable `key`
      // (#7), never its position — positions shift when steps are reordered.
      return `/guides/${hit.slug}${hit.stepKey ? `#step-${encodeURIComponent(hit.stepKey)}` : ""}`;
    case "concept":
      return `/concepts/${hit.slug}`;
    case "community-tip":
      // A tip's slug is its guide's; tips are shown in their own section there.
      return `/guides/${hit.slug}#community-tips`;
    case "authority":
      return `/authorities/${hit.slug}`;
    default:
      return null;
  }
}

/**
 * Link for a hit, under the country being searched (#31). Search only returns
 * hits for that country (or unassigned ones, for the default), so the current
 * country is the right prefix.
 */
export function searchHitHref(hit: SearchResult, locale: string, country: string): string | null {
  // A step is reached through its guide's page.
  const pageType = hit.contentType === "step" ? "guide" : hit.contentType;
  if (!TYPES_WITH_PAGES.has(pageType)) return null;
  const path = pathFor(hit);
  return path ? `/${locale}/${country}${path}` : null;
}

/** next-intl keys under `search.status`, from the CMS enum values. */
export const STATUS_MESSAGE_KEY: Record<VerificationStatus, string> = {
  verified: "verified",
  "needs-review": "needsReview",
  community: "community",
  "machine-draft": "machineDraft",
};
