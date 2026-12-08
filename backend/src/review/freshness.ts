import type { Core } from "@strapi/strapi";
import { flagForReview } from "./flag";
import { collectSources, loadMonitoredDocuments, type DocRef } from "./sources";
import { maxAgeDays } from "./thresholds";

/**
 * The freshness monitor's server side (#17). The collector fetches and
 * compares pages; this decides what that means for the content:
 *
 *  - `changed` → a `source-changed` review item for every document citing the
 *    page, and `verified` → `needs-review`.
 *  - `unreachable` twice in a row → `source-unreachable`, same status move. A
 *    missing authority page is the most important signal of all, and is kept
 *    apart from a content change. Once is not enough: one failed night is
 *    more often a blip than a removed page.
 *  - Staleness: `never-verified` (no human has checked it) and `stale`
 *    (checked longer ago than the threshold) are different jobs and different
 *    reasons. Only `stale` moves the status — never-verified content is
 *    already `needs-review` by default.
 *
 * Nothing here writes `lastVerifiedAt`, `verifiedBy` or `verified`.
 */

export const SOURCE_CHECK_UID = "api::source-check.source-check";
export const REVIEW_ITEM_UID = "api::review-item.review-item";

export const KINDS = ["html-page", "dataset-api", "unmonitorable"] as const;
export const OUTCOMES = [
  "unchanged",
  "changed",
  "unreachable",
  "disallowed",
  "excluded",
  "first-seen",
] as const;

export type Kind = (typeof KINDS)[number];
export type Outcome = (typeof OUTCOMES)[number];
export type ReviewReason =
  | "source-changed"
  | "source-unreachable"
  | "stale"
  | "never-verified"
  | "machine-draft";

/** Unreachable this many checks in a row before content is flagged. */
export const UNREACHABLE_FLAG_AFTER = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

export function reviewKey(contentType: string, documentId: string, reason: ReviewReason): string {
  return `${contentType}:${documentId}:${reason}`;
}

/**
 * Raise a review item, or note that it still applies. A resolved item whose
 * condition is back is reopened with a new `flaggedAt` — the list sorts on
 * how long a flag has stood, and a fresh one should not jump the queue.
 */
export async function upsertReviewItem(
  strapi: Core.Strapi,
  ref: DocRef,
  reason: ReviewReason,
  detail: Record<string, unknown>,
  now: Date,
  sourceUrl?: string,
): Promise<"created" | "reopened" | "seen"> {
  const key = reviewKey(ref.contentType, ref.documentId, reason);
  const iso = now.toISOString();
  const existing = (await strapi.db
    .query(REVIEW_ITEM_UID as any)
    .findOne({ where: { key }, select: ["documentId", "resolvedAt"] })) as
    | { documentId: string; resolvedAt: string | null }
    | null;

  const fields = {
    title: ref.title,
    detail,
    lastSeenAt: iso,
    ...(sourceUrl ? { sourceUrl: sourceUrl.slice(0, 255) } : {}),
  };

  if (!existing) {
    await strapi.documents(REVIEW_ITEM_UID as any).create({
      data: {
        key,
        reason,
        contentType: ref.contentType,
        contentDocumentId: ref.documentId,
        flaggedAt: iso,
        resolvedAt: null,
        ...fields,
      } as any,
    });
    return "created";
  }

  const reopen = Boolean(existing.resolvedAt);
  await strapi.documents(REVIEW_ITEM_UID as any).update({
    documentId: existing.documentId,
    data: { ...fields, ...(reopen ? { flaggedAt: iso, resolvedAt: null } : {}) } as any,
  });
  return reopen ? "reopened" : "seen";
}

/** `GET /review-items/sources`: every cited URL once, with its baseline. */
export async function listSources(
  strapi: Core.Strapi,
): Promise<Array<{ url: string; hash: string | null; text: string | null }>> {
  const sources = collectSources(await loadMonitoredDocuments(strapi));
  const checks = (await strapi.db.query(SOURCE_CHECK_UID as any).findMany({
    select: ["url", "hash", "text"],
  })) as Array<{ url: string; hash: string | null; text: string | null }>;
  const baseline = new Map(checks.map((c) => [c.url, c]));

  return [...sources.keys()].map((url) => ({
    url,
    hash: baseline.get(url)?.hash ?? null,
    text: baseline.get(url)?.text ?? null,
  }));
}

export interface SourceResult {
  url: string;
  kind: Kind;
  outcome: Outcome;
  reason: string;
  httpStatus?: number;
  hash?: string;
  text?: string;
}

export type SourceResultOutcome =
  | { status: "unknown-source" }
  | { status: "ok"; outcome: Outcome; flagged: number; movedToReview: number };

/** `POST /review-items/source-result`: record one check, flag what it means. */
export async function recordSourceResult(
  strapi: Core.Strapi,
  input: SourceResult,
  now = new Date(),
): Promise<SourceResultOutcome> {
  // Only URLs our content actually cites: the token can update the state of a
  // source, never invent one.
  const refs = collectSources(await loadMonitoredDocuments(strapi)).get(input.url);
  if (!refs) return { status: "unknown-source" };

  const existing = (await strapi.db.query(SOURCE_CHECK_UID as any).findOne({
    where: { url: input.url },
  })) as {
    documentId: string;
    hash: string | null;
    text: string | null;
    consecutiveUnreachable: number | null;
  } | null;

  const iso = now.toISOString();
  let outcome = input.outcome;
  // A "change" against nothing is a first sighting.
  if (outcome === "changed" && !existing?.text) outcome = "first-seen";

  const data: Record<string, unknown> = {
    url: input.url,
    kind: input.kind,
    outcome,
    reason: input.reason,
    httpStatus: input.httpStatus ?? null,
    lastCheckedAt: iso,
    documents: refs.map(({ contentType, documentId }) => ({ contentType, documentId })),
  };

  let flag: { reason: ReviewReason; detail: Record<string, unknown> } | null = null;

  if (outcome === "first-seen" || outcome === "unchanged" || outcome === "changed") {
    data.lastReachableAt = iso;
    data.consecutiveUnreachable = 0;
    if (outcome === "changed") {
      data.previousText = existing!.text;
      data.text = input.text;
      data.hash = input.hash;
      data.lastChangedAt = iso;
      flag = {
        reason: "source-changed",
        detail: {
          sourceCheck: input.url,
          previousHash: existing!.hash?.slice(0, 12) ?? null,
          hash: input.hash!.slice(0, 12),
          changedAt: iso,
        },
      };
    } else if (outcome === "first-seen" || !existing?.text) {
      data.text = input.text;
      data.hash = input.hash;
    }
    // `unchanged` with a baseline keeps it: small edits below the change
    // threshold must not slide the baseline forward one night at a time.
  } else if (outcome === "unreachable") {
    const consecutive = (existing?.consecutiveUnreachable ?? 0) + 1;
    data.consecutiveUnreachable = consecutive;
    if (consecutive >= UNREACHABLE_FLAG_AFTER) {
      flag = {
        reason: "source-unreachable",
        detail: {
          sourceCheck: input.url,
          httpStatus: input.httpStatus ?? null,
          reason: input.reason,
          consecutive,
        },
      };
    }
  }

  if (existing) {
    await strapi.documents(SOURCE_CHECK_UID as any).update({
      documentId: existing.documentId,
      data: data as any,
    });
  } else {
    await strapi.documents(SOURCE_CHECK_UID as any).create({ data: data as any });
  }

  let movedToReview = 0;
  if (flag) {
    for (const ref of refs) {
      await upsertReviewItem(strapi, ref, flag.reason, flag.detail, now, input.url);
      if (await flagForReview(strapi, ref.contentType, ref.documentId)) movedToReview += 1;
    }
  }

  return { status: "ok", outcome, flagged: flag ? refs.length : 0, movedToReview };
}

export interface StalenessSummary {
  checked: number;
  neverVerified: number;
  stale: number;
  movedToReview: number;
  resolved: number;
}

/**
 * `POST /review-items/recompute-staleness`: raise `never-verified` and `stale`
 * where they apply, and resolve open ones that no longer do (re-verified,
 * deleted, or a type whose threshold is now 0).
 */
export async function recomputeStaleness(
  strapi: Core.Strapi,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<StalenessSummary> {
  const documents = await loadMonitoredDocuments(strapi);
  const summary: StalenessSummary = {
    checked: 0,
    neverVerified: 0,
    stale: 0,
    movedToReview: 0,
    resolved: 0,
  };
  const applies = new Set<string>();

  for (const { sourceUrls: _sourceUrls, lastVerifiedAt, ...ref } of documents) {
    const thresholdDays = maxAgeDays(ref.contentType, env);
    if (thresholdDays <= 0) continue;
    summary.checked += 1;

    const verifiedAt = lastVerifiedAt ? new Date(lastVerifiedAt) : null;
    if (!verifiedAt || Number.isNaN(verifiedAt.getTime())) {
      applies.add(reviewKey(ref.contentType, ref.documentId, "never-verified"));
      await upsertReviewItem(strapi, ref, "never-verified", { thresholdDays }, now);
      summary.neverVerified += 1;
      continue;
    }

    const ageDays = Math.floor((now.getTime() - verifiedAt.getTime()) / DAY_MS);
    if (ageDays > thresholdDays) {
      applies.add(reviewKey(ref.contentType, ref.documentId, "stale"));
      await upsertReviewItem(
        strapi,
        ref,
        "stale",
        { ageDays, thresholdDays, lastVerifiedAt: verifiedAt.toISOString() },
        now,
      );
      summary.stale += 1;
      if (await flagForReview(strapi, ref.contentType, ref.documentId)) summary.movedToReview += 1;
    }
  }

  const open = (await strapi.db.query(REVIEW_ITEM_UID as any).findMany({
    where: { reason: { $in: ["stale", "never-verified"] }, resolvedAt: null },
    select: ["documentId", "key"],
  })) as Array<{ documentId: string; key: string }>;
  for (const item of open) {
    if (applies.has(item.key)) continue;
    await strapi.documents(REVIEW_ITEM_UID as any).update({
      documentId: item.documentId,
      data: { resolvedAt: now.toISOString() } as any,
    });
    summary.resolved += 1;
  }

  return summary;
}
