#!/usr/bin/env node
// Retrieval eval runner (#21). See eval/README.md.
//
//   npm run eval -- --validate
//   MCP_EVAL_TOKEN=… npm run eval -- --mcp http://localhost:3100/mcp
//   npm run eval -- --search-api http://localhost:3000
//   MEILI_SEARCH_KEY=… npm run eval -- --meili http://localhost:7700
//
// A REPORT, not a gate: it exits 0 whatever the numbers are (no threshold until
// the baseline is stable, plan step 6). It exits 1 only when the set is invalid
// or the backend cannot be reached.

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { mcpBackend, meiliBackend, searchApiBackend } from './backends.mjs';
import {
  aggregate,
  CATEGORIES,
  checkExpectations,
  groupBy,
  languageGroup,
  loadYaml,
  scoreQuery,
  validateQueries,
  validateToolCases,
} from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const USAGE = `Usage: npm run eval -- <backend> [options]

Backends (pick one):
  --mcp <url>          MCP endpoint, e.g. http://localhost:3100/mcp. Token: env MCP_EVAL_TOKEN.
                       Runs queries.yaml through search_knowledge AND tool-cases.yaml.
  --search-api <url>   Website base URL; queries go to <url>/api/search (the site's search box).
  --meili <url>        Meilisearch host; queries the 'content' index. Key: env MEILI_SEARCH_KEY.
  --validate           Only validate the YAML files; no backend needed.

Options:
  -k <n>                     cut-off for recall@k / MRR (default 5; MCP caps at 8)
  --locale-mode content|asked
                             content (default): search in each query's searchLocale (sv) =
                             cross-language retrieval. asked: search in the question's own
                             locale = translation coverage.
  --include-pending          count expected documents marked pending (they will miss)
  --only <id,id,...>         run only these query / tool-case ids
  --category <name>          run only this category
  --no-tools                 with --mcp, skip tool-cases.yaml
  --json <file>              also write every result (hits included) as JSON, for diffing runs
  --queries <file> --tool-cases <file>   use other set files
`;

function fmt(x) {
  return x === null || x === undefined ? '  –  ' : x.toFixed(3);
}

function row(label, agg, width = 34) {
  return `  ${label.padEnd(width)} n=${String(agg.n).padStart(3)}  recall@k ${fmt(agg.recall)}  MRR ${fmt(agg.mrr)}  hit@k ${fmt(agg.hitRate)}`;
}

function describeExpected(e) {
  return `${e.type}:${e.slug}${e.stepKey ? `#${e.stepKey}` : ''}${e.provenance === 'community' ? ' [community]' : ''}${e.pending ? ' (pending)' : ''}`;
}

function describeHit(h) {
  return `${h.rank}. ${h.contentType}:${h.slug ?? '–'}${h.stepKey ? `#${h.stepKey}` : ''}${h.provenance !== 'official' ? ` [${h.provenance}]` : ''}`;
}

async function main() {
  const { values } = parseArgs({
    options: {
      mcp: { type: 'string' },
      'search-api': { type: 'string' },
      meili: { type: 'string' },
      validate: { type: 'boolean', default: false },
      k: { type: 'string', short: 'k', default: '5' },
      'locale-mode': { type: 'string', default: 'content' },
      'include-pending': { type: 'boolean', default: false },
      only: { type: 'string' },
      category: { type: 'string' },
      'no-tools': { type: 'boolean', default: false },
      json: { type: 'string' },
      queries: { type: 'string', default: join(HERE, 'queries.yaml') },
      'tool-cases': { type: 'string', default: join(HERE, 'tool-cases.yaml') },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  const queries = validateQueries(loadYaml(values.queries));
  const toolCases = validateToolCases(loadYaml(values['tool-cases']));
  const nonSv = queries.filter((q) => q.locale !== 'sv').length;

  if (values.validate) {
    const byCat = [...groupBy(queries, (q) => q.category)].map(([c, qs]) => `${c} ${qs.length}`).join(', ');
    console.log(`OK: ${queries.length} queries (${nonSv} not in Swedish; ${byCat}), ${toolCases.length} tool cases.`);
    return 0;
  }

  const backends = ['mcp', 'search-api', 'meili'].filter((b) => values[b]);
  if (backends.length !== 1) {
    process.stderr.write(`Pick exactly one backend.\n\n${USAGE}`);
    return 1;
  }
  const k = Number.parseInt(values.k, 10);
  if (!Number.isInteger(k) || k < 1) throw new Error('-k must be a positive integer');
  if (!['content', 'asked'].includes(values['locale-mode'])) throw new Error('--locale-mode must be content or asked');
  if (values.category && !CATEGORIES.includes(values.category)) throw new Error(`unknown category ${values.category}`);

  const backend = values.mcp
    ? mcpBackend({ url: values.mcp, token: process.env.MCP_EVAL_TOKEN })
    : values['search-api']
      ? searchApiBackend({ base: values['search-api'] })
      : meiliBackend({ host: values.meili, key: process.env.MEILI_SEARCH_KEY });
  if (values.mcp && k > 8) console.warn('note: search_knowledge returns at most 8 hits; k above 8 cannot add any.');
  await backend.init?.();

  const only = values.only ? new Set(values.only.split(',').map((s) => s.trim())) : null;
  const selected = queries.filter((q) => (!only || only.has(q.id)) && (!values.category || q.category === values.category));
  const opts = { includePending: values['include-pending'] };

  // Sequential on purpose: the MCP server rate-limits per token, and a run of
  // ~70 queries is seconds anyway.
  const results = [];
  for (const q of selected) {
    const searchLocale = values['locale-mode'] === 'asked' ? q.locale : q.searchLocale;
    const hits = (await backend.search(q.query, searchLocale, k)).filter((h) => h.rank <= k);
    const effective = { ...q, searchLocale };
    results.push({ query: effective, hits, score: scoreQuery(effective, hits, opts) });
  }

  const scored = results.filter((r) => r.score.scored);
  const pendingOnly = results.filter((r) => !r.score.scored);

  console.log(`\nRetrieval eval — ${backend.name}`);
  console.log(
    `k=${k}, locale mode: ${values['locale-mode']}, ${scored.length} scored queries` +
      (pendingOnly.length ? `, ${pendingOnly.length} waiting for content (not scored)` : '') +
      (opts.includePending ? ', pending documents COUNTED' : ''),
  );
  if (values.mcp) console.log('MCP ranks are within the official / community list a hit came back in.');

  console.log('\nOverall');
  console.log(row('all scored', aggregate(scored)));

  console.log('\nBy language (what the number measures)');
  for (const [g, rs] of groupBy(scored, (r) => languageGroup(r.query))) console.log(row(g, aggregate(rs)));
  for (const [l, rs] of groupBy(scored, (r) => r.query.locale)) console.log(row(`  question in ${l}`, aggregate(rs)));

  console.log('\nBy category');
  for (const c of CATEGORIES) {
    const rs = scored.filter((r) => r.query.category === c);
    if (rs.length) console.log(row(c, aggregate(rs)));
  }

  const violations = results.flatMap((r) => r.score.violations.map((h) => ({ id: r.query.id, h })));
  const wrongProv = results.flatMap((r) => r.score.wrongProvenance.map((w) => ({ id: r.query.id, ...w })));
  console.log('\nProvenance');
  console.log(`  community content labelled official: ${violations.length}`);
  for (const v of violations) console.log(`    ${v.id}: ${describeHit(v.h)}`);
  console.log(`  expected document found with the wrong provenance: ${wrongProv.length}`);
  for (const w of wrongProv) console.log(`    ${w.id}: wanted ${describeExpected(w.expected)}, got ${describeHit(w.hit)}`);

  const misses = scored.filter((r) => r.score.recall < 1);
  console.log(`\nMisses (${misses.length}) — expected vs. what came back`);
  for (const r of misses) {
    const q = r.query;
    console.log(`  ✗ ${q.id} [${q.category}, ${q.locale}→${q.searchLocale}, ${q.granularity}] recall ${fmt(r.score.recall)}`);
    console.log(`      query:    ${JSON.stringify(q.query)}`);
    console.log(`      expected: ${q.expected.filter((e) => opts.includePending || !e.pending).map(describeExpected).join(', ')}`);
    console.log(`      got:      ${r.hits.length ? r.hits.map(describeHit).join('  ') : '(no hits)'}`);
  }
  if (pendingOnly.length) {
    console.log(`\nWaiting for content (${pendingOnly.length}): ${pendingOnly.map((r) => r.query.id).join(', ')}`);
  }

  // ── Tool cases (MCP only) ──
  let toolResults = [];
  if (backend.supportsTools && !values['no-tools']) {
    const cases = toolCases.filter((c) => (!only || only.has(c.id)) && (opts.includePending || !c.pending));
    for (const c of cases) {
      try {
        const out = await backend.callTool(c.tool, c.args);
        toolResults.push({ case: c, failures: checkExpectations(out, c.expect) });
      } catch (err) {
        toolResults.push({ case: c, failures: [{ path: '(call)', why: String(err.message ?? err) }] });
      }
    }
    console.log('\nMCP tool lookups (pass/fail)');
    for (const [tool, rs] of groupBy(toolResults, (r) => r.case.tool)) {
      const pass = rs.filter((r) => !r.failures.length).length;
      console.log(`  ${tool.padEnd(18)} ${pass}/${rs.length}`);
    }
    for (const r of toolResults.filter((t) => t.failures.length)) {
      console.log(`  ✗ ${r.case.id} (${r.case.tool} ${JSON.stringify(r.case.args)})`);
      for (const f of r.failures) {
        console.log(`      ${f.path}: ${f.why}${'actual' in f ? `; got ${JSON.stringify(f.actual)}` : ''}`);
      }
    }
    const skipped = toolCases.filter((c) => c.pending && !opts.includePending).length;
    if (skipped) console.log(`  (${skipped} pending tool case(s) not run)`);
  }

  if (values.json) {
    writeFileSync(
      values.json,
      JSON.stringify(
        {
          backend: backend.name,
          k,
          localeMode: values['locale-mode'],
          includePending: opts.includePending,
          summary: aggregate(scored),
          queries: results.map((r) => ({ id: r.query.id, score: r.score, hits: r.hits })),
          tools: toolResults.map((r) => ({ id: r.case.id, pass: !r.failures.length, failures: r.failures })),
        },
        null,
        2,
      ),
    );
    console.log(`\nWrote ${values.json}`);
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`eval failed: ${err.message ?? err}`);
    process.exit(1);
  },
);
