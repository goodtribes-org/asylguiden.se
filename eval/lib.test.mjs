import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  aggregate,
  checkExpectations,
  hitMatches,
  languageGroup,
  loadYaml,
  resolvePath,
  scoreQuery,
  validateQueries,
  validateToolCases,
} from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const hit = (contentType, slug, rank, extra = {}) => ({ contentType, slug, stepKey: null, provenance: 'official', rank, ...extra });

const query = (expected, granularity = 'document') =>
  validateQueries([{ id: 'q', query: 'qq', locale: 'sv', category: 'process', granularity, expected }])[0];

test('the checked-in set is valid and meets the issue criteria', () => {
  const queries = validateQueries(loadYaml(join(HERE, 'queries.yaml')));
  const scorable = queries.filter((q) => q.expected.some((e) => !e.pending));
  assert.ok(scorable.length >= 50, `≥ 50 queries with existing expected documents (got ${scorable.length})`);
  assert.ok(queries.filter((q) => q.locale !== 'sv').length >= 10, '≥ 10 non-Swedish queries');
  for (const c of ['concept-lookup', 'process', 'ordering', 'everyday', 'harmful-premise']) {
    assert.ok(queries.some((q) => q.category === c), `category ${c} present`);
  }
  for (const l of ['sv', 'en', 'ar']) assert.ok(queries.some((q) => q.locale === l), `locale ${l} present`);
  validateToolCases(loadYaml(join(HERE, 'tool-cases.yaml')));
});

test('document granularity: a step of the expected guide counts', () => {
  const exp = { type: 'guide', slug: 'g', provenance: 'official' };
  assert.ok(hitMatches(hit('step', 'g', 1), exp, 'document'));
  assert.ok(hitMatches(hit('guide', 'g', 1), exp, 'document'));
  assert.ok(!hitMatches(hit('guide', 'other', 1), exp, 'document'));
  assert.ok(!hitMatches(hit('concept', 'g', 1), exp, 'document'));
});

test('step granularity: only the exact (slug, stepKey) counts', () => {
  const q = query([{ type: 'step', slug: 'g', stepKey: 'b' }], 'step');
  assert.equal(scoreQuery(q, [hit('guide', 'g', 1), hit('step', 'g', 2, { stepKey: 'a' })]).recall, 0);
  const s = scoreQuery(q, [hit('guide', 'g', 1), hit('step', 'g', 3, { stepKey: 'b' })]);
  assert.equal(s.recall, 1);
  assert.equal(s.reciprocalRank, 1 / 3);
});

test('step granularity refuses a whole-guide expectation', () => {
  assert.throws(() => query([{ type: 'guide', slug: 'g' }], 'step'), /granularity step/);
});

test('recall is partial with several expected documents; MRR uses the best rank', () => {
  const q = query([
    { type: 'concept', slug: 'a' },
    { type: 'concept', slug: 'b' },
  ]);
  const s = scoreQuery(q, [hit('guide', 'x', 1), hit('concept', 'b', 2)]);
  assert.equal(s.recall, 0.5);
  assert.equal(s.reciprocalRank, 0.5);
});

test('a deliberately wrong expectation scores zero (the eval measures something)', () => {
  const q = query([{ type: 'concept', slug: 'not-there' }]);
  const s = scoreQuery(q, [hit('concept', 'bankid', 1)]);
  assert.equal(s.recall, 0);
  assert.equal(s.reciprocalRank, 0);
});

test('pending expectations are left out unless asked for', () => {
  const q = query([
    { type: 'guide', slug: 'later', pending: true },
    { type: 'concept', slug: 'a' },
  ]);
  assert.equal(scoreQuery(q, [hit('concept', 'a', 1)]).recall, 1);
  assert.equal(scoreQuery(q, [hit('concept', 'a', 1)], { includePending: true }).recall, 0.5);
  const onlyPending = query([{ type: 'guide', slug: 'later', pending: true }]);
  assert.equal(scoreQuery(onlyPending, []).scored, false);
  assert.equal(aggregate([{ score: scoreQuery(onlyPending, []) }]).n, 0);
});

test('provenance: right document with the wrong label is a miss, and a violation', () => {
  const q = query([{ type: 'community-tip', slug: 'g' }]);
  const asOfficial = hit('community-tip', 'g', 1, { provenance: 'official' });
  const s = scoreQuery(q, [asOfficial]);
  assert.equal(s.recall, 0);
  assert.equal(s.wrongProvenance.length, 1);
  assert.equal(s.violations.length, 1);
  assert.equal(scoreQuery(q, [hit('community-tip', 'g', 1, { provenance: 'community' })]).recall, 1);
  assert.throws(() => query([{ type: 'community-tip', slug: 'g', provenance: 'official' }]), /never official/);
});

test('language group says what a non-Swedish number measures', () => {
  const [sv, ar, arAsked] = validateQueries([
    { id: 'a', query: 'xx', locale: 'sv', category: 'process', granularity: 'document', expected: [{ type: 'guide', slug: 'g' }] },
    { id: 'b', query: 'xx', locale: 'ar', category: 'process', granularity: 'document', expected: [{ type: 'guide', slug: 'g' }] },
    { id: 'c', query: 'xx', locale: 'ar', searchLocale: 'ar', category: 'process', granularity: 'document', expected: [{ type: 'guide', slug: 'g' }] },
  ]);
  assert.equal(languageGroup(sv), 'same-language (sv)');
  assert.equal(languageGroup(ar), 'cross-language');
  assert.equal(languageGroup(arAsked), 'same-language (translated)');
});

test('validation catches broken entries', () => {
  assert.throws(
    () =>
      validateQueries([
        { id: 'Bad Id', query: 'x', locale: 'xx', category: 'nope', granularity: 'chunk', expected: [] },
        { id: 'dup', query: 'ok query', locale: 'sv', category: 'process', granularity: 'document', expected: [{ type: 'step', slug: 'g' }] },
        { id: 'dup', query: 'ok query', locale: 'sv', category: 'process', granularity: 'document', expected: [{ type: 'concept', slug: 'a' }] },
      ]),
    (err) => ['kebab-case', 'locale', 'category', 'granularity', 'non-empty', 'stepKey', 'duplicate'].every((s) => err.message.includes(s)),
  );
});

test('tool-case paths and matchers', () => {
  const r = { found: true, steps: [{ key: 'a' }, { key: 'b' }], community: [], p: { lastVerifiedAt: null } };
  assert.deepEqual(resolvePath(r, 'steps[*].key').value, ['a', 'b']);
  assert.equal(resolvePath(r, 'steps[1].key').value, 'b');
  assert.equal(resolvePath(r, 'missing.x').exists, false);
  assert.deepEqual(
    checkExpectations(r, {
      found: true,
      'steps[*].key': { equals: ['a', 'b'] },
      'community[*].x': { allOrEmpty: 'community' },
      'p.lastVerifiedAt': { present: true },
    }),
    [],
  );
  const failures = checkExpectations(r, {
    found: false,
    'steps[*].key': { equals: ['b', 'a'] },
    'community[*].x': { all: 'community' },
    'p.sourceUrl': { present: true },
    'steps[*].title': { some: 'z' },
  });
  assert.equal(failures.length, 5);
});
