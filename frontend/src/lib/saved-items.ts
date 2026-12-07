import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getArticleDocumentIdsByLegacyIds, type SavedContentType } from "@/lib/strapi";

/**
 * Saved items and step progress (#33). Server-only.
 *
 * Privacy (#33 finding C): what a user saved or marked done says where they
 * are in their asylum process. Nothing in this module or in the routes that use
 * it logs a user id, a documentId or a step key, and none of it goes to
 * analytics. Keep it that way.
 */

export const SAVED_ITEM_TYPES: readonly SavedContentType[] = ["article", "guide", "concept"];

export function isSavedItemType(value: unknown): value is SavedContentType {
  return typeof value === "string" && (SAVED_ITEM_TYPES as readonly string[]).includes(value);
}

/**
 * Strapi 5 documentIds are 24 lowercase alphanumerics; allow a little slack,
 * but nothing that could carry free text.
 */
export function isDocumentId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{1,64}$/.test(value);
}

/**
 * Resolve the user's legacy saved items — rows the 20261202195619 migration
 * copied from Bookmark with only a numeric article id — to documentIds.
 *
 * The translation needs Strapi, so it cannot run inside the SQL migration; it
 * runs here, lazily, whenever the user's saved items are read. It is
 * idempotent: resolved rows are never looked at again, and a row Strapi cannot
 * answer for stays as it is and is retried next time.
 *
 * - Strapi unreachable → nothing changes.
 * - Article no longer exists → the row is skipped (stays unresolved, never
 *   shown) and counted in one log line — no user or article id in it.
 * - The user has since saved the same article again, or two legacy ids are the
 *   same document in two locales → the duplicate legacy row is removed.
 */
export async function resolveLegacySavedItems(userId: string): Promise<void> {
  const legacy = await prisma.savedItem.findMany({
    where: { userId, documentId: null, legacyArticleId: { not: null } },
    select: { id: true, legacyArticleId: true },
  });
  if (legacy.length === 0) return;

  let found: Map<number, string>;
  try {
    found = await getArticleDocumentIdsByLegacyIds(legacy.map((r) => r.legacyArticleId as number));
  } catch {
    // Strapi unreachable; try again on the next visit.
    return;
  }

  let missing = 0;
  for (const row of legacy) {
    const documentId = found.get(row.legacyArticleId as number);
    if (!documentId) {
      missing++;
      continue;
    }
    try {
      await prisma.savedItem.update({ where: { id: row.id }, data: { documentId } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        await prisma.savedItem.delete({ where: { id: row.id } }).catch(() => {});
      } else {
        throw e;
      }
    }
  }
  if (missing > 0) {
    console.warn(
      `[saved-items] skipped ${missing} legacy bookmark(s) whose article no longer exists in Strapi; left unresolved`
    );
  }
}

/**
 * Delete everything the user has saved, marked done or reported (#33
 * criterion 4, #37 step 7): saved items, step progress, experience reports,
 * and the legacy Bookmark rows not yet dropped. A real DELETE, not a flag. The
 * account itself is left alone. A "what was missing" note already sent to the
 * moderation queue is a community tip and follows the tip rules
 * (docs/community-tips.md) — it is not in this database.
 */
export async function deleteAllUserData(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.stepProgress.deleteMany({ where: { userId } }),
    prisma.stepReport.deleteMany({ where: { userId } }),
    prisma.savedItem.deleteMany({ where: { userId } }),
    prisma.bookmark.deleteMany({ where: { userId } }),
  ]);
}
