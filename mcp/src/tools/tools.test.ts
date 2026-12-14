import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createLogger } from '../logging';
import { createApp } from '../server';
import { captureStream, testConfig, TOKEN_A } from '../test-helpers';
import { encodeQuery } from '../clients';
import { excerpt, LIMITS, normalizeTerm, provenanceOf } from './shared';
import { fallbackQueries } from './search-knowledge';
import { fakeBackends } from './test-fixtures';

const TOOLS = ['search_knowledge', 'get_guide', 'get_step', 'explain_concept', 'find_authority', 'list_countries'];
const PROVENANCE_KEYS = [
  'provenanceType',
  'verificationStatus',
  'trustLabel',
  'sourceUrl',
  'sourceAuthority',
  'lastVerifiedAt',
];

/** Criterion 2 + finding C: the keys are PRESENT (null allowed), not merely the call succeeding. */
function assertProvenance(p: any, where: string) {
  assert.ok(p && typeof p === 'object', `${where}: provenance missing`);
  for (const key of PROVENANCE_KEYS) assert.ok(key in p, `${where}: provenance.${key} missing`);
  assert.notEqual(p.sourceUrl, '', `${where}: empty-string sourceUrl`);
}

async function startApp(options: { failStrapi?: boolean } = {}) {
  const backends = fakeBackends(options);
  const log = captureStream();
  const { server } = createApp(testConfig(), createLogger('info', log.stream), { fetch: backends.fetchImpl });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN_A}` } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const content = res.content as Array<{ type: string; text: string }>;
    return { isError: res.isError === true, text: content[0]?.text ?? '', data: res.isError ? null : JSON.parse(content[0].text) };
  };
  return {
    client,
    call,
    backends,
    lines: log.lines,
    close: async () => {
      await client.close();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

describe('MCP tools', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  before(async () => {
    app = await startApp();
  });
  after(() => app.close());

  test('all six tools are listed, read-only, with input schemas and descriptions (criterion 1)', async () => {
    const { tools } = await app.client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOLS].sort());
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
      assert.equal(tool.annotations?.destructiveHint, false, tool.name);
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.ok((tool.description ?? '').length > 80, `${tool.name} needs a when-to-call description`);
    }
    const search = tools.find((t) => t.name === 'search_knowledge')!;
    assert.deepEqual(Object.keys(search.inputSchema.properties ?? {}).sort(), [
      'category',
      'contentType',
      'country',
      'limit',
      'locale',
      'query',
    ]);
  });

  test('search_knowledge: excerpts, Strapi provenance, community in its own list, unpublished hits dropped', async () => {
    const { data } = await app.call('search_knowledge', { query: 'personnummer', limit: LIMITS.searchHitsMax });
    assert.equal(data.locale, 'sv');
    assert.equal(data.country, 'se');

    const all = [...data.official, ...data.community];
    assert.ok(all.length > 0 && all.length <= LIMITS.searchHitsMax);
    for (const hit of all) {
      assertProvenance(hit.provenance, `search ${hit.contentType}`);
      assert.ok(!('body' in hit), 'no full text in search results');
      if (hit.excerpt) assert.ok(hit.excerpt.length <= LIMITS.excerptChars + 1, 'excerpt capped');
    }

    // Criterion 3: a community tip never sits in the official list.
    assert.equal(data.community.length, 1);
    const tip = data.community[0];
    assert.equal(tip.contentType, 'community-tip');
    assert.equal(tip.provenance.provenanceType, 'community');
    assert.equal(tip.provenance.verificationStatus, 'community');
    assert.equal(tip.provenance.sourceUrl, null, 'a tip never carries a source');
    assert.equal(tip.link, '/sv/se/guides/skaffa-personnummer#community-tips');
    assert.ok(data.official.every((h: any) => h.provenance.provenanceType === 'official'));

    // The index lacks sourceUrl/lastVerifiedAt — they come from Strapi.
    const guide = data.official.find((h: any) => h.contentType === 'guide');
    assert.equal(guide.provenance.sourceUrl, 'https://www.skatteverket.se/folkbokforing');
    assert.equal(guide.provenance.sourceAuthority, 'Skatteverket');
    assert.equal(guide.provenance.lastVerifiedAt, null);
    const article = data.official.find((h: any) => h.contentType === 'article');
    assert.equal(article.provenance.verificationStatus, 'verified');
    assert.equal(article.provenance.lastVerifiedAt, '2026-10-01T00:00:00.000Z');

    // A step deep-links by key and carries its guide's provenance.
    const step = data.official.find((h: any) => h.contentType === 'step');
    assert.equal(step.link, '/sv/se/guides/skaffa-personnummer#step-samla-dokument');
    assert.equal(step.guide.stepKey, 'samla-dokument');
    assert.equal(step.provenance.sourceUrl, 'https://www.skatteverket.se/folkbokforing');

    // An index hit Strapi no longer has published never comes out.
    assert.ok(!all.some((h: any) => h.title === 'Utkast'));
    // A FAQ has no provenance component: needs-review, unsourced — never "verified".
    const faq = data.official.find((h: any) => h.contentType === 'faq');
    assert.equal(faq.provenance.verificationStatus, 'needs-review');
    assert.equal(faq.provenance.sourceUrl, null);
  });

  test('search_knowledge sends locale and country filters and cannot exceed the hit cap', async () => {
    app.backends.requests.length = 0;
    await app.call('search_knowledge', { query: 'bank', locale: 'en', contentType: 'concept', category: 'boende' });
    const meili = app.backends.requests.find((r) => r.kind === 'meili')!;
    assert.deepEqual(meili.body.filter, [
      'locale = "en"',
      '(country = "se" OR country IS NULL)',
      'contentType = "concept"',
      'category IN ["boende", "hyra"]',
    ]);
    assert.ok(meili.body.limit <= LIMITS.searchHitsMax + 3);
    assert.ok(!meili.body.attributesToRetrieve.includes('body'));

    const tooMany = await app.call('search_knowledge', { query: 'x', limit: LIMITS.searchHitsMax + 1 });
    assert.equal(tooMany.isError, true);
  });

  test('search_knowledge retries without the leading words only when nothing matched (#88)', async () => {
    app.backends.requests.length = 0;
    const { data } = await app.call('search_knowledge', { query: 'zzzskillnad zzzoch personnummer' });
    const queries = app.backends.requests.filter((r) => r.kind === 'meili').map((r) => r.body.q);
    assert.deepEqual(queries, ['zzzskillnad zzzoch personnummer', 'zzzoch personnummer', 'personnummer']);
    assert.ok(data.official.length > 0);

    app.backends.requests.length = 0;
    await app.call('search_knowledge', { query: 'bank id' });
    assert.equal(app.backends.requests.filter((r) => r.kind === 'meili').length, 1);
  });

  test('fallbackQueries drops leading words, longest first, capped', () => {
    assert.deepEqual(fallbackQueries('hur blir man folkbokförd'), ['blir man folkbokförd', 'man folkbokförd', 'folkbokförd']);
    assert.deepEqual(fallbackQueries('personnummer'), []);
    assert.equal(fallbackQueries(Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')).length, 8);
  });

  test('get_guide: steps in order with authority and documents, prerequisites, community separate', async () => {
    const { data } = await app.call('get_guide', { slug: 'skaffa-personnummer' });
    assert.equal(data.found, true);
    assertProvenance(data.provenance, 'get_guide');
    assert.equal(data.provenance.lastVerifiedAt, null);
    assert.deepEqual(
      data.steps.map((s: any) => s.key),
      ['kontrollera-krav', 'samla-dokument', 'boka-besok', 'vanta-beslut'],
    );
    assert.deepEqual(data.steps.map((s: any) => s.number), [1, 2, 3, 4]);
    const collect = data.steps[1];
    assert.equal(collect.authority.name, 'Migrationsverket');
    assert.equal(collect.requiredDocuments.length, 2);
    assert.deepEqual(collect.prerequisiteSteps, [{ key: 'kontrollera-krav', title: 'Kontrollera att du uppfyller kraven' }]);
    assert.equal(data.steps[0].authority.phone, null);
    assert.equal(data.link, '/sv/se/guides/skaffa-personnummer');
    assert.equal(data.community.length, 1);
    assertProvenance(data.community[0].provenance, 'get_guide community');
    assert.equal(data.community[0].provenance.provenanceType, 'community');
  });

  test('get_guide falls back to Swedish and says so; unknown slug is found:false', async () => {
    const { data } = await app.call('get_guide', { slug: 'skaffa-personnummer', locale: 'ar' });
    assert.equal(data.found, true);
    assert.equal(data.locale, 'sv');
    assert.equal(data.translationMissing, true);

    const missing = await app.call('get_guide', { slug: 'finns-inte' });
    assert.equal(missing.data.found, false);
  });

  test('get_guide/get_step: a locale with its own steps gets them, keys unchanged (beslutslogg 28)', async () => {
    const { data } = await app.call('get_guide', { slug: 'skaffa-personnummer', locale: 'en' });
    assert.equal(data.locale, 'en');
    assert.equal(data.translationMissing, false);
    assert.equal(data.stepsLocale, 'en');
    assert.deepEqual(
      data.steps.map((s: any) => s.key),
      ['kontrollera-krav', 'samla-dokument', 'boka-besok', 'vanta-beslut'],
    );
    assert.match(data.steps[0].title, /^EN: /);
    // Prerequisites resolve against this locale's steps.
    assert.deepEqual(data.steps[1].prerequisiteSteps, [{ key: 'kontrollera-krav', title: 'EN: Kontrollera att du uppfyller kraven' }]);

    const step = await app.call('get_step', { guideSlug: 'skaffa-personnummer', stepKey: 'samla-dokument', locale: 'en' });
    assert.equal(step.data.found, true);
    assert.equal(step.data.stepsLocale, 'en');
    assert.match(step.data.title, /^EN: /);
    assert.equal(step.data.link, '/en/se/guides/skaffa-personnummer#step-samla-dokument');
  });

  test('get_guide/get_step: a locale without steps gets the Swedish ones and says so', async () => {
    const { data } = await app.call('get_guide', { slug: 'skaffa-personnummer', locale: 'uk' });
    assert.equal(data.locale, 'uk');
    assert.equal(data.translationMissing, true, 'the steps the reader follows are Swedish');
    assert.equal(data.stepsLocale, 'sv');
    assert.equal(data.steps.length, 4);
    assert.equal(data.steps[0].title, 'Kontrollera att du uppfyller kraven');

    const step = await app.call('get_step', { guideSlug: 'skaffa-personnummer', stepKey: 'boka-besok', locale: 'uk' });
    assert.equal(step.data.found, true);
    assert.equal(step.data.stepsLocale, 'sv');
    assert.equal(step.data.number, 3);
  });

  test("get_step('skaffa-personnummer', 'samla-dokument'): two documents, Migrationsverket", async () => {
    const { data } = await app.call('get_step', { guideSlug: 'skaffa-personnummer', stepKey: 'samla-dokument' });
    assert.equal(data.found, true);
    assertProvenance(data.provenance, 'get_step');
    assert.equal(data.number, 2);
    assert.equal(data.totalSteps, 4);
    assert.equal(data.authority.name, 'Migrationsverket');
    assert.equal(data.authority.phone, null, 'empty phone string becomes null');
    assert.deepEqual(data.authority.offices, []);
    assert.deepEqual(
      data.requiredDocuments.map((d: any) => d.label),
      ['Pass eller annan identitetshandling', 'Uppehållstillståndskort'],
    );
    assert.equal(data.cost, 'Gratis');
    assert.equal(data.estimatedTime, '1–2 veckor');
    assert.ok('actionUrl' in data && 'warningNote' in data);
    assert.equal(data.link, '/sv/se/guides/skaffa-personnummer#step-samla-dokument');
    assert.equal(data.community.length, 1);

    const first = await app.call('get_step', { guideSlug: 'skaffa-personnummer', stepKey: 'kontrollera-krav' });
    assert.match(first.data.warningNote, /Kraven ändras/);
    assert.equal(first.data.authority.interpreterAvailable, true);
    assert.equal(first.data.authority.offices[0].openingHours, 'Mån–fre 9–16');

    const unknown = await app.call('get_step', { guideSlug: 'skaffa-personnummer', stepKey: 'nope' });
    assert.equal(unknown.data.found, false);
    assert.equal(unknown.data.availableSteps.length, 4);
  });

  test("explain_concept('bank id') finds BankID, also via an alias", async () => {
    const { data } = await app.call('explain_concept', { term: 'bank id' });
    assert.equal(data.found, true);
    assert.equal(data.term, 'BankID');

    // An alias-only spelling (matches neither term nor slug).
    const alias = await app.call('explain_concept', { term: 'Mobilt BankID' });
    assert.equal(alias.data.term, 'BankID');
    assert.equal(alias.data.matchedBy, 'alias');
    assert.equal(data.link, '/sv/se/concepts/bankid');
    assertProvenance(data.provenance, 'explain_concept');
    assert.equal(data.provenance.lastVerifiedAt, null);
    assert.equal(data.relatedConcepts[0].slug, 'personnummer');

    // A concept with no provenance at all still answers with every key, as needs-review.
    const bare = await app.call('explain_concept', { term: 'Samordningsnummer' });
    assert.equal(bare.data.matchedBy, 'slug');
    assert.equal(bare.data.country, 'se', 'no country = the default country');
    assert.equal(bare.data.provenance.verificationStatus, 'needs-review');
    assertProvenance(bare.data.provenance, 'explain_concept bare');

    const near = await app.call('explain_concept', { term: 'samordning' });
    assert.equal(near.data.found, false);
    assert.deepEqual(near.data.suggestions, [{ term: 'Samordningsnummer', slug: 'samordningsnummer' }]);
  });

  test("find_authority('skatteverket') returns phone: null — never a made-up number", async () => {
    const { data } = await app.call('find_authority', { name: 'skatteverket' });
    assert.equal(data.found, true);
    const [a] = data.authorities;
    assert.equal(a.name, 'Skatteverket');
    assert.ok('phone' in a);
    assert.equal(a.phone, null);
    assert.equal(a.interpreterAvailable, true);
    assert.deepEqual(a.languagesSupported, ['sv', 'en']);
    assert.equal(a.bookingRequired, true);
    assert.equal(a.offices.length, 1);
    assert.equal(a.offices[0].address, null, 'empty strings become null');
    assertProvenance(a.provenance, 'find_authority');
    assert.ok(!JSON.stringify(data).match(/\b0771\b|\+46/), 'no phone number appears anywhere');
  });

  test('list_countries returns Sweden — always asking with an explicit locale', async () => {
    app.backends.requests.length = 0;
    const { data } = await app.call('list_countries', { locale: 'en' });
    assert.deepEqual(data.activeCountries, ['se']);
    assert.equal(data.countries[0].name, 'Sweden');
    assertProvenance(data.provenance, 'list_countries');
    const countryRequests = app.backends.requests.filter((r) => r.collection === 'countries');
    assert.ok(countryRequests.length > 0);
    assert.ok(countryRequests.every((r) => r.params.get('locale')), 'every countries request has a locale');

    const sv = await app.call('list_countries');
    assert.equal(sv.data.countries[0].name, 'Sverige');
  });

  test('every Strapi request asks for published content only (no drafts out of any tool)', () => {
    const strapi = app.backends.requests.filter((r) => r.kind === 'strapi');
    assert.ok(strapi.length > 0);
    for (const r of strapi) assert.equal(r.params.get('status'), 'published', r.collection);
  });

  test('tool_call log lines carry name, status, hits and latency — never the arguments', async () => {
    const secret = 'mitt personnummer 19800101-1234 utvisning';
    await app.call('search_knowledge', { query: secret });
    await app.call('explain_concept', { term: secret });
    const toolLines = app.lines().filter((l) => l.includes('"event":"tool_call"'));
    assert.ok(toolLines.length >= 2);
    for (const line of toolLines) {
      const entry = JSON.parse(line);
      assert.deepEqual(Object.keys(entry).filter((k) => !['level', 'time', 'pid', 'hostname', 'service', 'msg'].includes(k)).sort(), [
        'event',
        'hits',
        'latencyMs',
        'locale',
        'status',
        'tool',
      ]);
    }
    const all = app.lines().join('\n');
    assert.ok(!all.includes('19800101'));
    assert.ok(!all.includes('utvisning'));
  });
});

describe('MCP tools when Strapi fails', () => {
  test('search fails as a whole rather than answering without provenance, and logs status only', async () => {
    const app = await startApp({ failStrapi: true });
    try {
      const res = await app.call('search_knowledge', { query: 'hemlig fråga' });
      assert.equal(res.isError, true);
      assert.ok(!res.text.includes('hemlig'));
      const line = app.lines().find((l) => l.includes('"event":"tool_call"'))!;
      assert.equal(JSON.parse(line).status, 'error');
      assert.ok(!app.lines().join('\n').includes('hemlig'));
    } finally {
      await app.close();
    }
  });
});

describe('shared helpers', () => {
  test('provenanceOf always returns every key; unknown status is needs-review, never verified', () => {
    for (const input of [null, {}, { provenance: null }, { provenance: { verificationStatus: 'bogus', sourceUrl: '' } }]) {
      const p = provenanceOf(input as any);
      assert.deepEqual(Object.keys(p).sort(), [...PROVENANCE_KEYS].sort());
      assert.equal(p.verificationStatus, 'needs-review');
      assert.equal(p.sourceUrl, null);
      assert.equal(p.lastVerifiedAt, null);
    }
    const tip = provenanceOf({ provenance: { verificationStatus: 'verified', sourceUrl: 'https://x' } }, { community: true });
    assert.equal(tip.verificationStatus, 'community', 'a tip is never more official than community');
    assert.equal(tip.sourceUrl, null);
  });

  test('excerpt caps length at a word boundary', () => {
    const out = excerpt('ord '.repeat(200), 50)!;
    assert.ok(out.length <= 51);
    assert.ok(out.endsWith('…'));
    assert.equal(excerpt('  ', 50), null);
  });

  test('normalizeTerm ignores case, spaces and hyphens', () => {
    assert.equal(normalizeTerm('Bank-ID'), normalizeTerm('bank id'));
    assert.equal(normalizeTerm('LMA-kort'), 'lmakort');
  });

  test('encodeQuery produces Strapi bracket syntax with encoded values', () => {
    assert.equal(
      encodeQuery({ filters: { slug: { $eq: 'a b&c' } }, fields: ['x', 'y'], locale: 'sv' }),
      'filters[slug][$eq]=a%20b%26c&fields[0]=x&fields[1]=y&locale=sv',
    );
  });
});
