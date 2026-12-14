/**
 * Strapi REST access for the worker. Reads the published Swedish source and the
 * target locale; writes the target locale as a DRAFT — `status=draft` on the
 * PUT, so nothing is ever published by this worker, and a draft write does not
 * queue new jobs (backend/src/jobs/hooks.ts).
 *
 * Errors carry the HTTP status only, never the response body, which can quote
 * content.
 */

export class StrapiError extends Error {
  constructor(
    readonly op: string,
    readonly status: number,
  ) {
    super(`strapi ${op} ${status}`);
    this.name = 'StrapiError';
  }
}

export type Doc = Record<string, any>;

export interface StrapiApi {
  /** The published version in `locale`, or null if there is none. `populate` is REST query params. */
  getPublished(path: string, documentId: string, locale: string, populate?: Record<string, string>): Promise<Doc | null>;
  /** Both versions of `locale`, either null when absent. */
  getVersions(
    path: string,
    documentId: string,
    locale: string,
    populate?: Record<string, string>,
  ): Promise<{ draft: Doc | null; published: Doc | null }>;
  /** Which of `documentIds` at `path` have a version (draft or published) in `locale`. */
  existing(path: string, locale: string, documentIds: readonly string[]): Promise<Set<string>>;
  /** The draft of `locale`, or null if there is none. */
  getDraft(path: string, documentId: string, locale: string, populate?: Record<string, string>): Promise<Doc | null>;
  /** Create or update the draft of `locale`. Never publishes. */
  writeDraft(path: string, documentId: string, locale: string, data: Record<string, unknown>): Promise<void>;
  /** Published Swedish authority names and concept terms. */
  listTerms(): Promise<string[]>;
}

type FetchFn = typeof fetch;

export function createStrapi(baseUrl: string, token: string, fetchFn: FetchFn = fetch): StrapiApi {
  const base = baseUrl.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  async function getOne(op: string, url: string): Promise<Doc | null> {
    const res = await fetchFn(url, { headers });
    if (res.status === 404) return null;
    if (!res.ok) throw new StrapiError(op, res.status);
    const body = (await res.json()) as { data?: Doc | null };
    return body.data ?? null;
  }

  const docUrl = (path: string, documentId: string, params: Record<string, string>) =>
    `${base}/api/${path}/${encodeURIComponent(documentId)}?${new URLSearchParams(params)}`;

  async function listField(path: string, field: string): Promise<string[]> {
    const out: string[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const params = new URLSearchParams({
        locale: 'sv',
        status: 'published',
        'fields[0]': field,
        'pagination[page]': String(page),
        'pagination[pageSize]': '100',
      });
      const res = await fetchFn(`${base}/api/${path}?${params}`, { headers });
      if (!res.ok) throw new StrapiError(`list ${path}`, res.status);
      const body = (await res.json()) as { data?: Doc[]; meta?: { pagination?: { pageCount?: number } } };
      for (const doc of body.data ?? []) if (typeof doc[field] === 'string') out.push(doc[field]);
      if (page >= (body.meta?.pagination?.pageCount ?? 1)) break;
    }
    return out;
  }

  return {
    getPublished: (path, documentId, locale, populate = {}) =>
      getOne('get', docUrl(path, documentId, { ...populate, locale, status: 'published' })),

    getDraft: (path, documentId, locale, populate = {}) =>
      getOne('get', docUrl(path, documentId, { ...populate, locale, status: 'draft' })),

    async getVersions(path, documentId, locale, populate = {}) {
      const [draft, published] = await Promise.all([
        getOne('get', docUrl(path, documentId, { ...populate, locale, status: 'draft' })),
        getOne('get', docUrl(path, documentId, { ...populate, locale, status: 'published' })),
      ]);
      return { draft, published };
    },

    async existing(path, locale, documentIds) {
      const found = new Set<string>();
      const ids = [...new Set(documentIds)];
      for (let i = 0; i < ids.length; i += 50) {
        const params = new URLSearchParams({
          locale,
          // Every document has a draft (published or not); types without
          // draft & publish ignore the status.
          status: 'draft',
          'fields[0]': 'documentId',
          'pagination[pageSize]': '100',
        });
        ids.slice(i, i + 50).forEach((id, n) => params.set(`filters[documentId][$in][${n}]`, id));
        const res = await fetchFn(`${base}/api/${path}?${params}`, { headers });
        if (!res.ok) throw new StrapiError(`list ${path}`, res.status);
        const body = (await res.json()) as { data?: Doc[] };
        for (const doc of body.data ?? []) if (typeof doc.documentId === 'string') found.add(doc.documentId);
      }
      return found;
    },

    async writeDraft(path, documentId, locale, data) {
      // Strapi 5: PUT with ?locale creates that locale of the document if it
      // does not exist yet, else updates its draft. `status=draft` is required:
      // without it the REST API defaults to `published` and publishes the
      // locale right after writing it (core-api getFetchParams).
      const res = await fetchFn(docUrl(path, documentId, { locale, status: 'draft' }), {
        method: 'PUT',
        headers,
        body: JSON.stringify({ data }),
      });
      if (!res.ok) throw new StrapiError('write', res.status);
    },

    async listTerms() {
      const [names, terms] = await Promise.all([listField('authorities', 'name'), listField('concepts', 'term')]);
      return [...names, ...terms];
    },
  };
}

/**
 * Whether the target locale belongs to a human (docs/ops/innehallsjobb.md
 * rule 6, beslutslogg 25): reviewed by someone who reads the language, or
 * written by hand (exists without `machineTranslated`). Either way the worker
 * leaves it alone. Only a version this worker could have written — machine
 * translated and not reviewed — or no version at all may be (over)written.
 */
export function isHumanOwned(versions: { draft: Doc | null; published: Doc | null }): boolean {
  return [versions.draft, versions.published].some(
    (v) => v != null && (v.humanReviewed === true || v.machineTranslated !== true),
  );
}
