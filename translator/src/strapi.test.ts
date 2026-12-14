import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStrapi } from './strapi';

function recorder(body: unknown = { data: [] }) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, fetchFn };
}

test('writeDraft always sends status=draft: the REST API publishes by default', async () => {
  const { calls, fetchFn } = recorder();
  await createStrapi('http://strapi:1337/', 't', fetchFn).writeDraft('guides', 'g1', 'en', { title: 'x' });
  assert.equal(calls[0].init?.method, 'PUT');
  assert.equal(calls[0].url.pathname, '/api/guides/g1');
  assert.equal(calls[0].url.searchParams.get('locale'), 'en');
  assert.equal(calls[0].url.searchParams.get('status'), 'draft');
});

test('existing: looks documents up by documentId in the target locale, ids only', async () => {
  const { calls, fetchFn } = recorder({ data: [{ documentId: 'a' }] });
  const found = await createStrapi('http://strapi:1337', 't', fetchFn).existing('countries', 'en', ['a', 'b', 'a']);
  assert.deepEqual([...found], ['a']);
  const q = calls[0].url.searchParams;
  assert.equal(q.get('locale'), 'en');
  assert.equal(q.get('fields[0]'), 'documentId');
  assert.equal(q.get('filters[documentId][$in][0]'), 'a');
  assert.equal(q.get('filters[documentId][$in][1]'), 'b');
  assert.equal(q.get('filters[documentId][$in][2]'), null);
});
