import type { Core } from "@strapi/strapi";

/**
 * Which content the freshness monitor watches (#17), and where each item's
 * source URL comes from.
 *
 * Swedish rows only: `sv` is the source language and every translation cites
 * the same page, so reading all locales would fetch each page once per
 * language. Draft and published rows both count — an edited, unpublished
 * sourceUrl is cited too.
 */
export const MONITORED_TYPES: Record<string, { titleField: string; ownSourceUrl?: boolean }> = {
  "api::guide.guide": { titleField: "title" },
  "api::concept.concept": { titleField: "term" },
  "api::authority.authority": { titleField: "name" },
  // Collector articles carry their own sourceUrl; provenance.sourceUrl wins
  // when both are set.
  "api::article.article": { titleField: "title", ownSourceUrl: true },
};

export const SOURCE_LOCALE = "sv";

/** Kept in step with MAX_TEXT in collector/src/freshness/run.ts. */
export const MAX_TEXT = 200_000;

export const DOCUMENT_ID = /^[A-Za-z0-9]{1,64}$/;

export interface DocRef {
  contentType: string;
  documentId: string;
  title: string;
}

export interface MonitoredDocument extends DocRef {
  sourceUrls: Set<string>;
  /** From the draft row — the editor's latest word. */
  lastVerifiedAt: string | null;
}

type Row = {
  documentId: string;
  publishedAt: string | null;
  sourceUrl?: string | null;
  provenance?: { sourceUrl?: string | null; lastVerifiedAt?: string | null } | null;
  [field: string]: unknown;
};

export async function loadMonitoredDocuments(strapi: Core.Strapi): Promise<MonitoredDocument[]> {
  const out: MonitoredDocument[] = [];
  for (const [uid, { titleField, ownSourceUrl }] of Object.entries(MONITORED_TYPES)) {
    const rows = (await strapi.db.query(uid as any).findMany({
      where: { locale: SOURCE_LOCALE },
      select: ["documentId", "publishedAt", titleField, ...(ownSourceUrl ? ["sourceUrl"] : [])],
      populate: { provenance: true },
    } as any)) as Row[];

    const byDocument = new Map<string, MonitoredDocument & { fromDraft: boolean }>();
    for (const row of rows) {
      if (!row.documentId || !DOCUMENT_ID.test(row.documentId)) continue;
      const isDraft = row.publishedAt === null || row.publishedAt === undefined;
      let doc = byDocument.get(row.documentId);
      if (!doc) {
        doc = {
          contentType: uid,
          documentId: row.documentId,
          title: "",
          sourceUrls: new Set(),
          lastVerifiedAt: null,
          fromDraft: false,
        };
        byDocument.set(row.documentId, doc);
      }
      const url = (row.provenance?.sourceUrl || (ownSourceUrl ? row.sourceUrl : null) || "").trim();
      if (url) doc.sourceUrls.add(url);
      if (isDraft || !doc.fromDraft) {
        doc.title = String(row[titleField] ?? "").slice(0, 250);
        doc.lastVerifiedAt = row.provenance?.lastVerifiedAt ?? null;
        doc.fromDraft = isDraft;
      }
    }
    for (const { fromDraft: _fromDraft, ...doc } of byDocument.values()) out.push(doc);
  }
  return out;
}

/** Every cited URL, once, with the documents citing it. */
export function collectSources(documents: MonitoredDocument[]): Map<string, DocRef[]> {
  const sources = new Map<string, DocRef[]>();
  for (const { sourceUrls, lastVerifiedAt: _lastVerifiedAt, ...ref } of documents) {
    for (const url of sourceUrls) {
      const refs = sources.get(url) ?? [];
      refs.push(ref);
      sources.set(url, refs);
    }
  }
  return sources;
}
