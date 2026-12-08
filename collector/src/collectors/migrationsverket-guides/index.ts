import { ZodError } from 'zod';
import { logger } from '../../logger';
import { resolveCountryId } from '../../strapi/upsert';
import {
  resolveAuthorityId,
  resolveCategoryId,
  upsertGuideDraft,
  type GuideWriteOutcome,
} from '../../strapi/guides';
import type { GuidePayload } from '../../strapi/types';
import { ScrapeError } from '../../utils/errors';
import { fetchHtml, type FetchHtmlResult } from '../../utils/fetch-page';
import { scrapeGuidePage } from './scraper';
import { GUIDE_TARGETS, type GuideTarget } from './targets';
import { toGuidePayload } from './transform';

/**
 * `migrationsverket-guides` (#14): Migrationsverket's "Så går det till" tabs as
 * guide drafts marked `machine-draft`, for an editor to check and take over.
 *
 * Per page: fetch (shared fetch path: robots.txt, rate limit, user agent) →
 * scrape → validate → write. One page failing does not stop the others; the
 * run fails when no page succeeded, so a site redesign shows up as a broken
 * job rather than as zero guides.
 *
 * No LLM, no schedule: run it with `--once --collector=migrationsverket-guides`.
 * Logs URL, counts and outcome — never page text.
 */

const AUTHORITY_SLUG = 'migrationsverket';
const COUNTRY = { code: 'se', locale: 'sv' };

export interface GuideCollectorDeps {
  fetchHtml: (url: string) => Promise<FetchHtmlResult>;
  resolveCountryId: () => Promise<string | null>;
  resolveAuthorityId: () => Promise<string | null>;
  resolveCategoryId: (slug: string) => Promise<string | null>;
  write: (payload: GuidePayload) => Promise<{ outcome: GuideWriteOutcome; documentId?: string }>;
  targets: GuideTarget[];
}

const defaultDeps: GuideCollectorDeps = {
  fetchHtml,
  resolveCountryId: () => resolveCountryId(COUNTRY.code, COUNTRY.locale),
  resolveAuthorityId: () => resolveAuthorityId(AUTHORITY_SLUG),
  resolveCategoryId: (slug) => resolveCategoryId(slug),
  write: (payload) => upsertGuideDraft(payload),
  targets: GUIDE_TARGETS,
};

export interface GuideRunSummary {
  pages: number;
  succeeded: number;
  failed: number;
  byOutcome: Record<string, number>;
}

/** What to log about a failure — kinds, paths and sizes, never page text. */
function failureContext(err: unknown): Record<string, unknown> {
  if (err instanceof ScrapeError) return { kind: 'scrape', message: err.message, context: err.context };
  if (err instanceof ZodError) {
    return { kind: 'validation', issues: err.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
  }
  return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
}

export async function runMigrationsverketGuides(
  overrides: Partial<GuideCollectorDeps> = {},
): Promise<GuideRunSummary> {
  const deps = { ...defaultDeps, ...overrides };

  const countryId = await deps.resolveCountryId();
  if (!countryId) {
    // `country` is required on a guide; every write would be rejected.
    throw new Error(`country "${COUNTRY.code}" not found in Strapi`);
  }
  const authorityId = await deps.resolveAuthorityId();

  const summary: GuideRunSummary = { pages: deps.targets.length, succeeded: 0, failed: 0, byOutcome: {} };
  const count = (outcome: string) => {
    summary.byOutcome[outcome] = (summary.byOutcome[outcome] ?? 0) + 1;
  };

  for (const target of deps.targets) {
    try {
      const fetched = await deps.fetchHtml(target.url);
      if (!fetched.ok) {
        const event = fetched.outcome === 'disallowed' ? 'robots_disallowed' : 'page_unreachable';
        logger.warn({ url: target.url, event, reason: fetched.reason, httpStatus: fetched.httpStatus }, 'Guide page skipped');
        summary.failed += 1;
        count(fetched.outcome);
        continue;
      }

      const scraped = scrapeGuidePage(fetched.html, target.url);
      const categoryId = await deps.resolveCategoryId(target.category);
      const payload = toGuidePayload(scraped, { countryId, categoryId, authorityId });
      const { outcome } = await deps.write(payload);

      summary.succeeded += 1;
      count(outcome);
      logger.info(
        {
          url: target.url,
          event: 'guide_page_done',
          outcome,
          steps: payload.steps.length,
          documents: payload.steps.reduce((n, s) => n + s.requiredDocuments.length, 0),
        },
        'Guide page processed',
      );
    } catch (err) {
      summary.failed += 1;
      count('failed');
      logger.error({ url: target.url, event: 'guide_page_failed', ...failureContext(err) }, 'Guide page failed');
    }
  }

  logger.info({ event: 'migrationsverket_guides_run', ...summary }, 'Migrationsverket guides finished');

  if (summary.pages > 0 && summary.succeeded === 0) {
    throw new ScrapeError('no Migrationsverket guide page could be turned into a draft', {
      pages: summary.pages,
      byOutcome: summary.byOutcome,
    });
  }
  return summary;
}
