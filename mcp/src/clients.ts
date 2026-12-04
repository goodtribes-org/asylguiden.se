/**
 * Read clients for the two data sources the tools use: Strapi's REST API and
 * the unified Meilisearch index (#20).
 *
 * Both only ever READ. The credentials are read-only too (see config.ts), so
 * this is the second of two layers, not the only one.
 *
 * Error messages name the source and the HTTP status only — never the URL,
 * whose query string carries the user's words.
 */

export type FetchLike = typeof fetch;

const TIMEOUT_MS = 8_000;

export class UpstreamError extends Error {
  override name = 'UpstreamError';
}

export interface StrapiResponse<T> {
  data: T[];
  meta?: { pagination?: { page?: number; pageCount?: number; total?: number } };
}

export class StrapiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  /**
   * GET /api/<collection>. `status: "published"` is always sent and always
   * last, so no caller can ask for drafts: a machine-extracted guide (#14) or
   * an unmoderated tip must never reach the chat. The read-only token has no
   * draft access either — this is the explicit second layer.
   */
  async find<T = Record<string, any>>(collection: string, params: Record<string, unknown>): Promise<StrapiResponse<T>> {
    const query = encodeQuery({ ...params, status: 'published' });
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/api/${collection}?${query}`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new UpstreamError(`Strapi answered ${res.status} for ${collection}`);
    const body = (await res.json()) as StrapiResponse<T>;
    return { data: Array.isArray(body?.data) ? body.data : [], meta: body?.meta };
  }
}

export interface MeiliSearchRequest {
  q: string;
  filter?: string[];
  limit?: number;
  attributesToRetrieve?: string[];
}

export interface MeiliSearchResponse<T> {
  hits: T[];
  estimatedTotalHits?: number;
}

export class MeiliClient {
  constructor(
    private readonly host: string,
    private readonly searchKey: string,
    private readonly index: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async search<T = Record<string, any>>(body: MeiliSearchRequest): Promise<MeiliSearchResponse<T>> {
    const res = await this.fetchImpl(`${this.host.replace(/\/$/, '')}/indexes/${this.index}/search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.searchKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new UpstreamError(`Meilisearch answered ${res.status}`);
    const json = (await res.json()) as MeiliSearchResponse<T>;
    return { hits: Array.isArray(json?.hits) ? json.hits : [], estimatedTotalHits: json?.estimatedTotalHits };
  }
}

/**
 * Strapi's bracket query syntax (what `qs.stringify(..., { encodeValuesOnly: true })`
 * produces): `filters[slug][$eq]=x`, `fields[0]=title`. Keys are this
 * server's own constants; values are encoded.
 */
export function encodeQuery(params: Record<string, unknown>): string {
  const pairs: string[] = [];
  const walk = (value: unknown, key: string): void => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${key}[${i}]`));
    } else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, `${key}[${k}]`);
    } else {
      pairs.push(`${key}=${encodeURIComponent(String(value ?? ''))}`);
    }
  };
  for (const [k, v] of Object.entries(params)) walk(v, k);
  return pairs.join('&');
}
