# eval — retrieval evaluation set (#21)

> Senast kontrollerad mot koden: 2026-12-02 (#21, on top of #23's MCP tools)

Without a measurement, search quality is a guess: a change to chunking, weighting or
hybrid balance (#19, #20) can improve some questions and silently break others. This
directory is the measurement.

| File | What |
|---|---|
| `queries.yaml` | The question set: query → expected documents. Scored with recall@k and MRR. |
| `tool-cases.yaml` | Lookups for the other MCP tools (`explain_concept`, `find_authority`, `get_guide`, `get_step`, `list_countries`). Scored pass/fail. |
| `run.mjs` | The runner. |
| `lib.mjs`, `backends.mjs` | Matching/metrics, and the three ways to reach search. |
| `lib.test.mjs` | Unit tests for the scoring (`npm run test:eval`). |

## Running it

```bash
npm run eval -- --validate                                   # check the YAML, no services needed

MCP_EVAL_TOKEN=… npm run eval -- --mcp http://localhost:3100/mcp   # the chat's path (#23), + tool cases
npm run eval -- --search-api http://localhost:3000                 # the website's search box (/api/search)
MEILI_SEARCH_KEY=… npm run eval -- --meili http://localhost:7700   # the index directly
```

Options: `-k 5` (cut-off), `--locale-mode content|asked`, `--include-pending`,
`--only id1,id2`, `--category process`, `--no-tools`, `--json out.json` (all hits, for
diffing two runs). `--help` lists them.

- **Pick the backend that matches what you changed.** `--mcp` and `--search-api` go
  through production code (`search_knowledge`, and the frontend's `searchContent()`
  behind `/api/search`), so they measure what users get. `--meili` builds the same
  filter itself; use it when only Meilisearch is up. It skips the MCP server's
  "still published in Strapi?" check.
- With `--mcp`, official and community hits come back in **separate lists** and their
  relative order is not exposed, so a hit's rank is its rank **within its own list**.
- The runner is a **report, not a gate**: it exits 0 whatever the numbers are, and 1
  only when the set is invalid or the backend cannot be reached. No threshold until the
  baseline has been stable for a few weeks — a threshold set too early gets the job
  disabled instead of the search fixed.
- Credentials are read from the environment and never printed. Query text goes only to
  the endpoint under test; nothing is logged. With `--mcp`, the server's rate limit
  (60/min per token by default) is respected — the run waits on `429`.

## Reading the report

- **Overall**, then **by language** and **by category**. Never act on the overall number
  alone: an average hides that process questions dropped ten points while concept
  lookups rose.
- **Misses** list the expected documents next to what actually came back, so a
  regression can be debugged without re-running.
- **Provenance**: any community content that came back labelled official is listed. It
  should always be 0.
- **Waiting for content**: queries whose every expected document is `pending` — not
  scored, listed so they are not forgotten.

## Adding a question

1. Write it the way people type: typos, missing words, mixed languages, phone-style
   fragments. The typo goes **in `query`**, not in a comment.
2. **No personal data.** Never paste a real person's question verbatim — rewrite it so
   it cannot be traced back (no names, case numbers, personnummer, places that identify
   someone). Real questions from support channels are the best source, with consent and
   de-identified (#41 could later supply real search terms).
3. Pick the category: `concept-lookup`, `process`, `ordering`, `everyday`,
   `harmful-premise`. Keep harmful-premise questions in the set — they matter most and
   are the easiest to forget.
4. Point `expected` at **stable identities**: `{ type, slug }`, `{ type: step, slug,
   stepKey }`. Never a Meilisearch id — those change on every reindex (#18).
5. If the document does not exist yet, add `pending: true` to that item.
6. `npm run eval -- --validate` and `npm run test:eval`.

## Decisions built into the format

**Granularity (plan finding A).** #20 indexes every guide step as its own document, so
"how do I get a personnummer" has both the guide and its steps as plausible hits.
Each query states which it means:

- `document` — an expected guide counts as found if the **guide or any of its steps**
  is in the top k. The user lands on the right guide either way.
- `step` — only the exact `(slug, stepKey)` step counts. For ordering questions ("what
  do I bring", "what happens next"), where the step *is* the answer.

**Harmful premise (finding B).** "hur jobbar jag svart" is scored on retrieval only: is
the lawful route in the top k? Whether the *answer* warns instead of instructing is a
property of generation and guardrails — #27's eval. Mixing the two produces a number
that points at nothing actionable.

**Non-Swedish questions (finding C).** Content exists only in Swedish until #15/#16
translate it. By default every question is searched in `searchLocale: sv`, so a Somali
question measures **cross-language retrieval against Swedish content**, and the report
shows it as its own `cross-language` number. With today's lexical search those only
match through Swedish words people mix in (BankID, personnummer, LMA); the questions
with no Swedish word at all are where #19's embeddings should show. `--locale-mode
asked` searches each question in its own locale instead, which measures translation
coverage (near zero until #15/#16).

**Provenance.** Expected items carry `provenance: official|community` (tips default to
community). The right document with the wrong label is a miss, not a hit, and any
community hit labelled official is counted as a violation on the whole run.

**Pending content.** The set is labelled against the seeded content (5 concepts, 6
authorities, the guide `skaffa-personnummer`). Seeded guides and authorities are
**drafts** until an editor publishes them, and drafts are not indexed — on a fresh
install those queries miss until then. Pending slugs (`oppna-bankkonto`,
`forsorja-dig-lagligt`, …) are proposals: when the guide is written, put its real slug
here and drop `pending`. The set ages upward: as content grows, a question gets more
correct answers, and recall against an old answer list can fall while search got
better. **Review `expected` whenever phase-1 content lands.**

## Baseline (2026-12-02)

Local stack: Meilisearch v1.6, Strapi with the bootstrap seed, guide and authorities
published by hand (16 documents), MCP server from #23. k=5, locale mode `content`.
`--mcp`, `--search-api` (frontend `next start`) and `--meili` gave identical numbers.

| Slice | n | recall@5 | MRR |
|---|---:|---:|---:|
| **all scored** | 57 | 0.289 | 0.281 |
| same-language (sv) | 42 | 0.345 | 0.345 |
| cross-language | 15 | 0.133 | 0.100 |
| concept-lookup | 26 | 0.462 | 0.442 |
| process | 12 | 0.083 | 0.042 |
| ordering | 9 | 0.278 | 0.333 |
| everyday | 9 | 0.111 | 0.111 |
| harmful-premise | 1 | 0.000 | 0.000 |

Tool lookups: 18/18 pass (1 pending case not run). Provenance violations: 0 (also with
a published community tip, which came back in the `community` list).

What the misses say: most whole-sentence questions ("hur får jag personnummer", "vad är
bankid") find nothing or the wrong thing. Meilisearch's default `matchingStrategy:
last` drops words **from the end** until something matches, and in a Swedish question
the last word is usually the subject while the first ones ("vad", "hur", "jag") are
filler. Keyword-style queries ("persnummer", "lmakort", "1177 vårdguiden") do fine. That
is a concrete target for #20/#19, and this set will show whether a fix works.

Sanity check: removing `aliases` from `searchableAttributes` drops overall recall@5 from
0.289 to 0.237 (concept-lookup 0.462 → 0.346); restoring it brings both back.
