import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { upsertGuideDraft } from '../../strapi/guides';
import type { GuidePayload } from '../../strapi/types';
import { ScrapeError } from '../../utils/errors';
import type { FetchHtmlResult } from '../../utils/fetch-page';
import { runMigrationsverketGuides, type GuideCollectorDeps } from '.';
import { scrapeGuidePage } from './scraper';
import { toGuidePayload } from './transform';

const ASYL = readFileSync(join(__dirname, '__fixtures__', 'att-ansoka-om-asyl.html'), 'utf8');
const A = 'https://www.migrationsverket.se/a.html';
const B = 'https://www.migrationsverket.se/b.html';

function deps(pages: Record<string, FetchHtmlResult>, written: GuidePayload[]): Partial<GuideCollectorDeps> {
  return {
    targets: Object.keys(pages).map((url) => ({ url, category: 'juridik-och-rattigheter' as const })),
    fetchHtml: async (url) => pages[url],
    resolveCountryId: async () => 'se1',
    resolveAuthorityId: async () => 'mv1',
    resolveCategoryId: async () => 'cat1',
    write: async (payload) => {
      written.push(payload);
      return { outcome: 'created' };
    },
  };
}

test('one broken page does not stop the others', async () => {
  const written: GuidePayload[] = [];
  const summary = await runMigrationsverketGuides(
    deps(
      {
        [A]: { ok: true, httpStatus: 200, html: ASYL },
        [B]: { ok: true, httpStatus: 200, html: '<html><body><h1>x</h1></body></html>' },
      },
      written,
    ),
  );
  assert.equal(written.length, 1);
  assert.equal(written[0].provenance.sourceUrl, A);
  assert.deepEqual([summary.succeeded, summary.failed], [1, 1]);
});

test('no page succeeding fails the run and writes nothing', async () => {
  const written: GuidePayload[] = [];
  await assert.rejects(
    runMigrationsverketGuides(
      deps(
        {
          [A]: { ok: false, outcome: 'disallowed', reason: 'disallowed by robots.txt' },
          [B]: { ok: true, httpStatus: 200, html: '<div role="tabpanel" id="sa-gar-det-till"></div>' },
        },
        written,
      ),
    ),
    ScrapeError,
  );
  assert.equal(written.length, 0);
});

// --- the Strapi write path ------------------------------------------------

type Call = { method: string; path: string; params?: Record<string, unknown>; body?: unknown };

function fakeStrapi(rows: { draft: unknown[]; published: unknown[] }) {
  const calls: Call[] = [];
  const client = {
    get: async (path: string, config?: { params?: Record<string, unknown> }) => {
      calls.push({ method: 'GET', path, params: config?.params });
      const status = config?.params?.status;
      return { data: { data: status === 'published' ? rows.published : rows.draft } };
    },
    post: async (path: string, body: unknown, config?: { params?: Record<string, unknown> }) => {
      calls.push({ method: 'POST', path, params: config?.params, body });
      return { data: { data: { documentId: 'new1' } } };
    },
    put: async (path: string, body: unknown, config?: { params?: Record<string, unknown> }) => {
      calls.push({ method: 'PUT', path, params: config?.params, body });
      return { data: { data: {} } };
    },
  };
  return { client: client as any, calls };
}

const payload = () =>
  toGuidePayload(scrapeGuidePage(ASYL, A), { countryId: 'se1', categoryId: 'cat1', authorityId: 'mv1' });

test('a new page is created as a draft, never published', async () => {
  const { client, calls } = fakeStrapi({ draft: [], published: [] });
  const result = await upsertGuideDraft(payload(), client);
  assert.equal(result.outcome, 'created');
  const post = calls.find((c) => c.method === 'POST')!;
  assert.equal(post.path, '/api/guides');
  assert.deepEqual(post.params, { locale: 'sv', status: 'draft' });
  assert.equal(calls[0].params?.['filters[provenance][sourceUrl][$eq]'], A);
});

test('a second run updates the machine draft instead of adding one', async () => {
  const { client, calls } = fakeStrapi({
    draft: [{ documentId: 'd1', provenance: { verificationStatus: 'machine-draft' } }],
    published: [],
  });
  const result = await upsertGuideDraft(payload(), client);
  assert.equal(result.outcome, 'updated');
  const put = calls.find((c) => c.method === 'PUT')!;
  assert.equal(put.path, '/api/guides/d1');
  assert.deepEqual(put.params, { locale: 'sv', status: 'draft' });
  assert.ok(!calls.some((c) => c.method === 'POST'));
});

test('a guide an editor has taken over is left untouched', async () => {
  for (const status of ['needs-review', 'verified', 'community', null]) {
    const { client, calls } = fakeStrapi({
      draft: [{ documentId: 'd1', provenance: status ? { verificationStatus: status } : null }],
      published: [],
    });
    const result = await upsertGuideDraft(payload(), client);
    assert.equal(result.outcome, 'skipped', String(status));
    assert.ok(calls.every((c) => c.method === 'GET'));
  }
});

test('a guide with a published version is left untouched, even if still machine-draft', async () => {
  const row = { documentId: 'd1', provenance: { verificationStatus: 'machine-draft' } };
  const { client, calls } = fakeStrapi({ draft: [row], published: [row] });
  const result = await upsertGuideDraft(payload(), client);
  assert.equal(result.outcome, 'skipped');
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('no request ever asks for status=published on a write', async () => {
  const { client, calls } = fakeStrapi({ draft: [], published: [] });
  await upsertGuideDraft(payload(), client);
  const writes = calls.filter((c) => c.method !== 'GET');
  assert.ok(writes.length > 0);
  assert.ok(writes.every((c) => c.params?.status === 'draft'));
  assert.ok(writes.every((c) => !JSON.stringify(c.body).includes('publishedAt')));
});
