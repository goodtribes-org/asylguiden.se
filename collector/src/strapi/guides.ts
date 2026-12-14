import type { AxiosInstance } from 'axios';
import { logger } from '../logger';
import { countWrite } from '../runs';
import { strapiClient } from './client';
import type { GuidePayload, StrapiGuideRow, StrapiListResponse } from './types';

/**
 * The write path for machine-extracted guide drafts (#14).
 *
 * Three rules, each enforced here rather than trusted to the caller:
 *
 *  1. **Drafts only.** Every write carries `status=draft`. Nothing here can
 *     publish, and nothing sends `status=published`.
 *  2. **An editor's guide is never overwritten.** A guide whose provenance is
 *     no longer `machine-draft` has been taken over by a person (they moved it
 *     to `needs-review`, or verified it) and is left alone. So is any guide
 *     that has a published version.
 *  3. **One guide per source page.** The page URL in `provenance.sourceUrl` is
 *     the key: a second run updates the draft rather than adding another.
 *
 * Every write is the `sv` version only. Steps are localized (beslutslogg 29),
 * so the Swedish steps written here no longer replace the steps of any other
 * language version; those come from the translation worker or an editor, with
 * the same step keys as the Swedish ones.
 *
 * Logs URL, documentId and outcome — never page text, never the request
 * (an axios error carries the API token header).
 */

const LOCALE = 'sv';
const GUIDES_PATH = '/api/guides';

export type GuideWriteOutcome = 'created' | 'updated' | 'skipped';

type Client = Pick<AxiosInstance, 'get' | 'post' | 'put'>;

/** Strapi errors reduced to method, path and status. */
async function call<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const status = (err as { response?: { status?: number } }).response?.status;
    throw new Error(`Strapi ${label} failed${status ? ` with HTTP ${status}` : ''}`);
  }
}

const authorityIdCache = new Map<string, string | null>();
const categoryIdCache = new Map<string, string | null>();

/**
 * Resolve an authority documentId by slug. The seeded authorities are drafts
 * (nothing unverified is public), so the lookup asks for drafts — which in
 * Strapi 5 matches published documents too.
 *
 * Not found → null and a warning; the guide is still worth writing. A failed
 * request (e.g. the token lacks `authority.find`) throws: writing guides that
 * silently lack their authority would hide a permissions problem.
 */
export async function resolveAuthorityId(slug: string, client: Client = strapiClient): Promise<string | null> {
  const cached = authorityIdCache.get(slug);
  if (cached !== undefined) return cached;
  const response = await call(`GET /api/authorities`, () =>
    client.get<StrapiListResponse<{ documentId: string }>>('/api/authorities', {
      params: { 'filters[slug][$eq]': slug, 'pagination[pageSize]': 1, status: 'draft', locale: LOCALE },
    }),
  );
  const found = response.data.data[0]?.documentId ?? null;
  if (!found) logger.warn({ authority: slug }, 'Authority not found in Strapi, guide steps will have none');
  authorityIdCache.set(slug, found);
  return found;
}

/** Resolve a category documentId by slug (categories have no draft state). */
export async function resolveCategoryId(slug: string, client: Client = strapiClient): Promise<string | null> {
  const cached = categoryIdCache.get(slug);
  if (cached !== undefined) return cached;
  const response = await call(`GET /api/categories`, () =>
    client.get<StrapiListResponse<{ documentId: string }>>('/api/categories', {
      params: { 'filters[slug][$eq]': slug, 'pagination[pageSize]': 1, locale: LOCALE },
    }),
  );
  const found = response.data.data[0]?.documentId ?? null;
  if (!found) logger.warn({ category: slug }, 'Category not found in Strapi, guide will have none');
  categoryIdCache.set(slug, found);
  return found;
}

/** Test seam — the caches are process-lifetime by design. */
export function __resetGuideCaches(): void {
  authorityIdCache.clear();
  categoryIdCache.clear();
}

async function findBySourceUrl(
  client: Client,
  sourceUrl: string,
  status: 'draft' | 'published',
): Promise<StrapiGuideRow[]> {
  const response = await call(`GET ${GUIDES_PATH} (${status})`, () =>
    client.get<StrapiListResponse<StrapiGuideRow>>(GUIDES_PATH, {
      params: {
        'filters[provenance][sourceUrl][$eq]': sourceUrl,
        'populate[provenance]': 'true',
        'pagination[pageSize]': 2,
        // `draft` matches published documents too in Strapi 5 (each has a
        // draft row) — see findBySourceUrl in upsert.ts.
        status,
        locale: LOCALE,
      },
    }),
  );
  return response.data.data;
}

export async function upsertGuideDraft(
  payload: GuidePayload,
  client: Client = strapiClient,
): Promise<{ outcome: GuideWriteOutcome; documentId?: string }> {
  const url = payload.provenance.sourceUrl;
  const drafts = await findBySourceUrl(client, url, 'draft');

  if (drafts.length > 1) {
    // Two guides citing the same page: a person made one of them. Leave both.
    logger.warn({ url, documentIds: drafts.map((d) => d.documentId), event: 'guide_ambiguous' }, 'Guide skipped');
    return { outcome: 'skipped' };
  }

  const existing = drafts[0];
  if (existing) {
    const status = existing.provenance?.verificationStatus ?? null;
    if (status !== 'machine-draft') {
      logger.info(
        { url, documentId: existing.documentId, verificationStatus: status, event: 'guide_owned_by_editor' },
        'Guide skipped',
      );
      return { outcome: 'skipped', documentId: existing.documentId };
    }
    const published = await findBySourceUrl(client, url, 'published');
    if (published.length > 0) {
      logger.info({ url, documentId: existing.documentId, event: 'guide_published' }, 'Guide skipped');
      return { outcome: 'skipped', documentId: existing.documentId };
    }

    await call(`PUT ${GUIDES_PATH}/:id`, () =>
      client.put(`${GUIDES_PATH}/${existing.documentId}`, { data: payload }, { params: { locale: LOCALE, status: 'draft' } }),
    );
    countWrite('updated');
    logger.info(
      { url, documentId: existing.documentId, steps: payload.steps.length, event: 'guide_draft_updated' },
      'Guide draft updated',
    );
    return { outcome: 'updated', documentId: existing.documentId };
  }

  const created = await call(`POST ${GUIDES_PATH}`, () =>
    client.post<{ data?: { documentId?: string } }>(
      GUIDES_PATH,
      { data: payload },
      { params: { locale: LOCALE, status: 'draft' } },
    ),
  );
  const documentId = created.data?.data?.documentId;
  countWrite('created');
  logger.info({ url, documentId, steps: payload.steps.length, event: 'guide_draft_created' }, 'Guide draft created');
  return { outcome: 'created', documentId };
}
