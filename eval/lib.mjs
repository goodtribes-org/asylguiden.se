// Pure parts of the retrieval eval (#21): loading/validating the set, matching
// hits against expectations, metrics. No I/O beyond reading the YAML files, so
// it can be unit-tested (lib.test.mjs).

import { readFileSync } from 'node:fs';
import YAML from 'yaml';

export const CATEGORIES = ['concept-lookup', 'process', 'ordering', 'everyday', 'harmful-premise'];
export const GRANULARITIES = ['document', 'step'];
export const LOCALES = ['sv', 'en', 'ar', 'fa', 'ti', 'so', 'uk'];
export const EXPECTED_TYPES = ['concept', 'guide', 'authority', 'article', 'step', 'community-tip'];
export const TOOLS = ['get_guide', 'get_step', 'explain_concept', 'find_authority', 'list_countries'];
export const CONTENT_LOCALE = 'sv';

const ID = /^[a-z0-9][a-z0-9-]*$/;

export function loadYaml(path) {
  return YAML.parse(readFileSync(path, 'utf8')) ?? [];
}

/**
 * Validate and normalise the query set. Throws one error listing every problem,
 * so a broken edit is caught before a run instead of silently scoring zero.
 */
export function validateQueries(raw) {
  const errors = [];
  if (!Array.isArray(raw)) throw new Error('queries file must be a YAML list');
  const seen = new Set();
  const queries = raw.map((q, i) => {
    const at = `queries[${i}]${q?.id ? ` (${q.id})` : ''}`;
    const err = (m) => errors.push(`${at}: ${m}`);
    if (!q || typeof q !== 'object') {
      err('not an object');
      return null;
    }
    if (typeof q.id !== 'string' || !ID.test(q.id)) err('id must be kebab-case');
    else if (seen.has(q.id)) err('duplicate id');
    seen.add(q.id);
    if (typeof q.query !== 'string' || q.query.trim().length < 2) err('query must be a string of ≥ 2 characters');
    if (!LOCALES.includes(q.locale)) err(`locale must be one of ${LOCALES.join(', ')}`);
    const searchLocale = q.searchLocale ?? CONTENT_LOCALE;
    if (!LOCALES.includes(searchLocale)) err('searchLocale is not a known locale');
    if (!CATEGORIES.includes(q.category)) err(`category must be one of ${CATEGORIES.join(', ')}`);
    if (!GRANULARITIES.includes(q.granularity)) err('granularity must be document or step');
    if (!Array.isArray(q.expected) || q.expected.length === 0) err('expected must be a non-empty list');
    const expected = (Array.isArray(q.expected) ? q.expected : []).map((e, j) => {
      const eat = `expected[${j}]`;
      if (!EXPECTED_TYPES.includes(e?.type)) err(`${eat}.type must be one of ${EXPECTED_TYPES.join(', ')}`);
      if (typeof e?.slug !== 'string' || e.slug === '') err(`${eat}.slug is required`);
      if (e?.type === 'step' && (typeof e.stepKey !== 'string' || e.stepKey === '')) err(`${eat}: a step needs stepKey`);
      if (q.granularity === 'step' && e?.type === 'guide') {
        err(`${eat}: granularity step cannot expect a whole guide — expect { type: step, slug, stepKey }`);
      }
      const provenance = e?.provenance ?? (e?.type === 'community-tip' ? 'community' : 'official');
      if (!['official', 'community'].includes(provenance)) err(`${eat}.provenance must be official or community`);
      if (e?.type === 'community-tip' && provenance !== 'community') err(`${eat}: a community tip is never official`);
      return {
        type: e?.type,
        slug: e?.slug == null ? e?.slug : String(e.slug),
        stepKey: e?.stepKey ?? null,
        provenance,
        pending: e?.pending === true,
      };
    });
    return { ...q, searchLocale, expected };
  });
  if (errors.length) throw new Error(`invalid query set:\n  ${errors.join('\n  ')}`);
  return queries;
}

export function validateToolCases(raw) {
  const errors = [];
  if (!Array.isArray(raw)) throw new Error('tool cases file must be a YAML list');
  const seen = new Set();
  for (const [i, c] of raw.entries()) {
    const at = `tool-cases[${i}]${c?.id ? ` (${c.id})` : ''}`;
    if (typeof c?.id !== 'string' || !ID.test(c.id)) errors.push(`${at}: id must be kebab-case`);
    else if (seen.has(c.id)) errors.push(`${at}: duplicate id`);
    seen.add(c?.id);
    if (!TOOLS.includes(c?.tool)) errors.push(`${at}: tool must be one of ${TOOLS.join(', ')}`);
    if (c?.args != null && typeof c.args !== 'object') errors.push(`${at}: args must be a map`);
    if (!c?.expect || typeof c.expect !== 'object' || !Object.keys(c.expect).length) {
      errors.push(`${at}: expect must be a non-empty map`);
      continue;
    }
    for (const [path, matcher] of Object.entries(c.expect)) {
      if (path.includes('[*]') && !isMatcherObject(matcher)) {
        errors.push(`${at}: "${path}" has [*] and needs { equals | all | allOrEmpty | some }`);
      }
    }
  }
  if (errors.length) throw new Error(`invalid tool cases:\n  ${errors.join('\n  ')}`);
  return raw.map((c) => ({ ...c, args: c.args ?? {}, pending: c.pending === true }));
}

// ── Matching ─────────────────────────────────────────────────────────────────

/**
 * A normalised hit, whatever backend produced it:
 *   { contentType, slug, stepKey, provenance: 'official'|'community', rank }
 * `rank` is 1-based within the list the hit was ranked in (see README: with
 * --mcp, official and community are separate lists).
 */
export function hitMatches(hit, exp, granularity) {
  if (hit.slug !== exp.slug) return false;
  switch (exp.type) {
    case 'step':
      return hit.contentType === 'step' && hit.stepKey === exp.stepKey;
    case 'community-tip':
      return hit.contentType === 'community-tip' && (!exp.stepKey || hit.stepKey === exp.stepKey);
    case 'guide':
      // document granularity: landing on any step of the right guide is the
      // right guide. step granularity never expects a guide (validated).
      return hit.contentType === 'guide' || (granularity === 'document' && hit.contentType === 'step');
    default:
      return hit.contentType === exp.type;
  }
}

/**
 * A community hit presented as official — the failure #38/#23 exist to prevent —
 * or a hit whose own label disagrees with the list it came back in (`mismatch`).
 */
export function isProvenanceViolation(hit) {
  return hit.provenance === 'mismatch' || (hit.contentType === 'community-tip' && hit.provenance !== 'community');
}

/**
 * Score one query against its hits (already cut to k).
 * Pending expected items are left out unless includePending.
 */
export function scoreQuery(query, hits, { includePending = false } = {}) {
  const expected = query.expected.filter((e) => includePending || !e.pending);
  const found = [];
  const wrongProvenance = [];
  let bestRank = null;
  for (const exp of expected) {
    const matches = hits.filter((h) => hitMatches(h, exp, query.granularity));
    const match = matches.find((h) => h.provenance === exp.provenance);
    if (!match) {
      // The right document with the wrong label is NOT a success.
      if (matches.length) wrongProvenance.push({ expected: exp, hit: matches[0] });
      continue;
    }
    found.push(exp);
    if (bestRank === null || match.rank < bestRank) bestRank = match.rank;
  }
  return {
    scored: expected.length > 0,
    expectedCount: expected.length,
    foundCount: found.length,
    recall: expected.length ? found.length / expected.length : null,
    reciprocalRank: bestRank ? 1 / bestRank : 0,
    hit: found.length > 0,
    wrongProvenance,
    violations: hits.filter(isProvenanceViolation),
  };
}

/** Mean recall@k, MRR and hit rate over scored results. */
export function aggregate(results) {
  const scored = results.filter((r) => r.score.scored);
  const n = scored.length;
  const mean = (f) => (n ? scored.reduce((s, r) => s + f(r), 0) / n : null);
  return {
    n,
    recall: mean((r) => r.score.recall),
    mrr: mean((r) => r.score.reciprocalRank),
    hitRate: mean((r) => (r.score.hit ? 1 : 0)),
  };
}

export function groupBy(items, key) {
  const out = new Map();
  for (const item of items) {
    const k = key(item);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(item);
  }
  return out;
}

/** What a query measures, so non-Swedish numbers are never read as Swedish ones. */
export function languageGroup(query) {
  if (query.locale === query.searchLocale) return query.locale === CONTENT_LOCALE ? 'same-language (sv)' : 'same-language (translated)';
  return 'cross-language';
}

// ── Tool-case paths and matchers ─────────────────────────────────────────────

function isMatcherObject(m) {
  return m !== null && typeof m === 'object' && !Array.isArray(m);
}

/**
 * Resolve `a.b[0].c` / `a[*].c` against a value. Returns { exists, value };
 * with [*] the value is the array of what each element resolves to (elements
 * where the rest of the path does not exist are dropped).
 */
export function resolvePath(root, path) {
  const tokens = [];
  for (const part of path.split('.')) {
    const m = part.match(/^([^[\]]*)((?:\[(?:\d+|\*)\])*)$/);
    if (!m) throw new Error(`bad path "${path}"`);
    if (m[1]) tokens.push(m[1]);
    for (const idx of m[2].matchAll(/\[(\d+|\*)\]/g)) tokens.push(idx[1] === '*' ? '*' : Number(idx[1]));
  }
  const walk = (value, i) => {
    if (i === tokens.length) return { exists: true, value };
    const t = tokens[i];
    if (t === '*') {
      if (!Array.isArray(value)) return { exists: false };
      const values = value.map((v) => walk(v, i + 1)).filter((r) => r.exists).map((r) => r.value);
      return { exists: true, value: values };
    }
    if (value === null || typeof value !== 'object' || !(t in value)) return { exists: false };
    return walk(value[t], i + 1);
  };
  return walk(root, 0);
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
}

/** Check one tool result against a case's `expect`. Returns the failed checks. */
export function checkExpectations(result, expect) {
  const failures = [];
  for (const [path, matcher] of Object.entries(expect)) {
    const { exists, value } = resolvePath(result, path);
    const fail = (why) => failures.push({ path, matcher, actual: exists ? value : '<missing>', why });
    if (isMatcherObject(matcher)) {
      if ('present' in matcher) {
        if (exists !== (matcher.present === true)) fail(matcher.present ? 'key missing' : 'key present');
      } else if (!exists) {
        fail('path missing');
      } else if ('equals' in matcher) {
        if (!deepEqual(value, matcher.equals)) fail('not equal');
      } else if ('all' in matcher || 'allOrEmpty' in matcher) {
        const want = 'all' in matcher ? matcher.all : matcher.allOrEmpty;
        if (!Array.isArray(value)) fail('not a list');
        else if ('all' in matcher && value.length === 0) fail('empty list');
        else if (!value.every((v) => deepEqual(v, want))) fail('an element differs');
      } else if ('some' in matcher) {
        if (!Array.isArray(value) || !value.some((v) => deepEqual(v, matcher.some))) fail('no element matches');
      } else {
        fail('unknown matcher');
      }
    } else if (!exists) {
      fail('path missing');
    } else if (!deepEqual(value, matcher)) {
      fail('not equal');
    }
  }
  return failures;
}
