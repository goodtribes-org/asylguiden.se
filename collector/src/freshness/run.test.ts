import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZodError } from 'zod';
import { ScrapeError } from '../utils/errors';
import { compare, runFreshness, type FetchResult, type FreshnessDeps } from './run';
import type { FreshnessSource, SourceResultPayload } from '../strapi/types';

const TEXT = 'Så går det till. '.repeat(20);

function harness(sources: FreshnessSource[], fetch: (url: string) => FetchResult) {
  const posted: SourceResultPayload[] = [];
  const fetched: string[] = [];
  let staleness = 0;
  const deps: FreshnessDeps = {
    strapi: {
      get: (async () => ({ data: { data: sources } })) as any,
      post: (async (path: string, body: unknown) => {
        if (path.endsWith('/source-result')) posted.push((body as { data: SourceResultPayload }).data);
        else staleness += 1;
        return { data: { data: {} } };
      }) as any,
    },
    fetchPage: async (url) => {
      fetched.push(url);
      return fetch(url);
    },
  };
  return { deps, posted, fetched, staleness: () => staleness };
}

test('dataset APIs and unusable URLs are reported as excluded and never fetched', async () => {
  const h = harness(
    [
      { url: 'https://api.scb.se/OV0104/v1/doris/sv/ssd/AM?period=2026K1', hash: null, text: null },
      { url: 'https://api.unhcr.org/population/v1/asylum-seekers/?year=2025', hash: null, text: null },
      { url: 'ftp://example.se/x', hash: null, text: null },
      { url: 'https://www.migrationsverket.se/a.html', hash: null, text: null },
    ],
    () => ({ ok: true, httpStatus: 200, text: TEXT, hash: 'h1' }),
  );
  const summary = await runFreshness(h.deps);
  assert.deepEqual(h.fetched, ['https://www.migrationsverket.se/a.html']);
  assert.deepEqual(
    h.posted.map((p) => [p.kind, p.outcome]),
    [
      ['dataset-api', 'excluded'],
      ['dataset-api', 'excluded'],
      ['unmonitorable', 'excluded'],
      ['html-page', 'first-seen'],
    ],
  );
  assert.ok(h.posted.every((p) => p.reason.length > 0));
  assert.equal(h.staleness(), 1);
  assert.equal(summary.byOutcome.excluded, 3);
});

test('URLs differing only in synthetic parameters are fetched once', async () => {
  const h = harness(
    [
      { url: 'https://www.migrationsverket.se/a.html?scraped=2026-01', hash: null, text: null },
      { url: 'https://www.migrationsverket.se/a.html?scraped=2026-02', hash: null, text: null },
    ],
    () => ({ ok: true, httpStatus: 200, text: TEXT, hash: 'h1' }),
  );
  await runFreshness(h.deps);
  assert.deepEqual(h.fetched, ['https://www.migrationsverket.se/a.html']);
  assert.equal(h.posted.length, 2);
});

test('unchanged, changed and unreachable are told apart', async () => {
  const h = harness(
    [
      { url: 'https://a.se/same', hash: 'h1', text: TEXT },
      { url: 'https://a.se/moved', hash: 'h0', text: TEXT },
      { url: 'https://a.se/gone', hash: 'h1', text: TEXT },
    ],
    (url) =>
      url.endsWith('/gone')
        ? { ok: false, outcome: 'unreachable', reason: 'HTTP 404', httpStatus: 404 }
        : url.endsWith('/moved')
          ? { ok: true, httpStatus: 200, text: 'Helt ny text om hur det går till nu. '.repeat(10), hash: 'h2' }
          : { ok: true, httpStatus: 200, text: TEXT, hash: 'h1' },
  );
  await runFreshness(h.deps);
  assert.deepEqual(
    h.posted.map((p) => p.outcome),
    ['unchanged', 'changed', 'unreachable'],
  );
  assert.equal(h.posted[2].httpStatus, 404);
  assert.equal(h.posted[2].text, undefined);
});

test('every page unreachable fails the run, after staleness was recomputed', async () => {
  const h = harness(
    [{ url: 'https://a.se/x', hash: null, text: null }],
    () => ({ ok: false, outcome: 'unreachable', reason: 'timeout' }),
  );
  await assert.rejects(runFreshness(h.deps), ScrapeError);
  assert.equal(h.staleness(), 1);
});

test('an unexpected sources shape fails validation', async () => {
  const deps: FreshnessDeps = {
    strapi: { get: (async () => ({ data: { data: [{ url: 'x' }] } })) as any, post: (async () => ({})) as any },
    fetchPage: async () => ({ ok: false, outcome: 'unreachable', reason: 'x' }),
  };
  await assert.rejects(runFreshness(deps), ZodError);
});

test('a small edit is not a change', () => {
  assert.equal(compare({ url: 'u', hash: 'a', text: TEXT }, { text: `${TEXT}!`, hash: 'b' }), 'unchanged');
  assert.equal(compare({ url: 'u', hash: null, text: null }, { text: TEXT, hash: 'b' }), 'first-seen');
});
