import type { Core } from "@strapi/strapi";
import { REVIEW_ITEM_UID, SOURCE_CHECK_UID } from "./freshness";

/**
 * The review list (#17) is Strapi's own list view for `review-item` — no
 * custom admin app, the same approach as the moderation queue (#36).
 * Configured here, as code, so it is the same in every environment. Re-applied
 * on every boot; change it here, not in admin.
 *
 * Sorted on the age of the flag, oldest first. #17 asked for "how much the
 * content is used", but there is no per-item usage data to sort on; the age
 * of the flag is an honest proxy, a made-up relevance order would not be.
 *
 * Never throws: a missing content-manager service must not stop the CMS.
 */
export async function configureReviewLists(strapi: Core.Strapi): Promise<void> {
  await configureList(
    strapi,
    REVIEW_ITEM_UID,
    ["id", "reason", "title", "contentType", "flaggedAt", "resolvedAt"],
    { defaultSortBy: "flaggedAt", defaultSortOrder: "ASC" },
    {
      reason:
        "never-verified: aldrig kontrollerad. stale: kontrollerad för länge sedan. source-changed: källsidan ändrad (se Source check). source-unreachable: källan svarar inte.",
      resolvedAt:
        "Sätt när du har hanterat posten. stale/never-verified stängs automatiskt när posten har kontrollerats (lastVerifiedAt).",
      detail: "Vad som utlöste flaggan. Bara maskinuppgifter — ändra inte.",
    },
  );
  await configureList(
    strapi,
    SOURCE_CHECK_UID,
    ["id", "url", "outcome", "lastCheckedAt", "lastChangedAt"],
    { defaultSortBy: "lastChangedAt", defaultSortOrder: "DESC" },
    {
      text: "Källsidans huvudtext efter normalisering, från senaste ändringen (eller första hämtningen).",
      previousText: "Texten före den senaste ändringen. Jämför med text ovan för att se vad som ändrats.",
      outcome: "unreachable = sidan gick inte att hämta (404, timeout, serverfel) — inte samma sak som changed.",
    },
  );
}

async function configureList(
  strapi: Core.Strapi,
  uid: string,
  list: string[],
  sort: { defaultSortBy: string; defaultSortOrder: "ASC" | "DESC" },
  descriptions: Record<string, string>,
): Promise<void> {
  try {
    const contentTypes = strapi.plugin("content-manager")?.service("content-types");
    const contentType = contentTypes?.findContentType(uid);
    if (!contentType) return;

    const current = await contentTypes.findConfiguration(contentType);
    const metadatas = { ...current.metadatas };
    for (const [field, description] of Object.entries(descriptions)) {
      if (!metadatas[field]) continue;
      metadatas[field] = {
        ...metadatas[field],
        edit: { ...metadatas[field].edit, description },
      };
    }

    await contentTypes.updateConfiguration(contentType, {
      settings: { ...current.settings, ...sort },
      metadatas,
      layouts: { ...current.layouts, list },
    });
  } catch (error) {
    strapi.log.error(`[review] could not configure the list view for ${uid}: ${error}`);
  }
}
