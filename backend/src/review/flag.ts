import type { Core } from "@strapi/strapi";
import { resyncSearchEntry } from "../search/sync";

const PROVENANCE_UID = "shared.provenance";

type ProvenanceRow = { id: number; verificationStatus?: string | null } | null | undefined;

/**
 * Move `verified` provenance rows to `needs-review` — the one status change
 * automation may make (decision 5). Shared by the readers' signal (#37) and
 * the freshness monitor (#17).
 *
 *  - Never writes `lastVerifiedAt`, `verifiedBy` or `verified`.
 *  - Any other status is left as it is: only "a human said this is right" is
 *    something a signal can contradict.
 *  - Updates the component rows directly, so neither an editor's pending draft
 *    is published nor the rest of the provenance rewritten.
 *
 * Returns whether anything moved.
 */
export async function moveVerifiedToNeedsReview(
  strapi: Core.Strapi,
  provenances: ProvenanceRow[],
): Promise<boolean> {
  let moved = false;
  for (const provenance of provenances) {
    if (provenance?.verificationStatus === "verified") {
      await strapi.db
        .query(PROVENANCE_UID as any)
        .update({ where: { id: provenance.id }, data: { verificationStatus: "needs-review" } });
      moved = true;
    }
  }
  return moved;
}

/**
 * Flag one document for review: every row (all locales, draft and published)
 * whose provenance says `verified` moves to `needs-review`, and the search
 * index — which carries verificationStatus — is re-synced.
 */
export async function flagForReview(
  strapi: Core.Strapi,
  uid: string,
  documentId: string,
): Promise<boolean> {
  const rows = (await strapi.db.query(uid as any).findMany({
    where: { documentId },
    select: ["id"],
    populate: { provenance: true },
  } as any)) as Array<{ provenance?: ProvenanceRow }>;

  const moved = await moveVerifiedToNeedsReview(
    strapi,
    rows.map((row) => row.provenance),
  );
  if (moved) resyncSearchEntry(strapi, uid, documentId);
  return moved;
}
