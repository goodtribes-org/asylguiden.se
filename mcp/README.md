# mcp — read-only MCP server

An [MCP](https://modelcontextprotocol.io) server over **Streamable HTTP** that exposes
the asylguiden.se knowledge base to the chat, Claude and other consumers, so none of
them talk to the database directly. This workspace is the scaffold (#22): HTTP
transport, auth, rate limiting and logging, plus the six read tools (#23). Deployment is #24.

```bash
npm run dev:mcp                      # from the repo root (tsx watch)
npm run build:mcp
npm test --workspace=mcp             # node:test, needs Node >= 22
docker build -f mcp/Dockerfile .     # build context is the repo root
```

| Path | Auth | |
|---|---|---|
| `POST /mcp` | Bearer token | MCP JSON-RPC (stateless Streamable HTTP, JSON responses) |
| `GET /healthz` | none | liveness/readiness, `{"status":"ok","version":{"commit":"<sha>","builtAt":"<iso>"}}` — `commit` is `dev` outside a CI-built image (#112) |

`GET`/`DELETE /mcp` return 405: the server is stateless (a fresh MCP server per
request), so there is no session and no standalone SSE stream.

## Tools (#23)

Six read-only tools (`src/tools/`), all annotated `readOnlyHint`:

| Tool | Source | Returns |
|---|---|---|
| `search_knowledge(query, locale?, country?, contentType?, category?, limit?)` | Meilisearch index `content`, provenance from Strapi | excerpts, split into `official` and `community` lists |
| `get_guide(slug, locale?)` | Strapi `guides` | every step in order: authority, documents, cost, time, `actionUrl`, `warningNote`; prerequisite guides; `community` tips |
| `get_step(guideSlug, stepKey, locale?)` | Strapi `guides` | one step by its `key` (#7), with the authority's offices, interpreter and languages |
| `explain_concept(term, locale?, country?)` | Strapi `concepts` | matched on slug, term or alias, ignoring case/spaces/hyphens ("bank id" → BankID) |
| `find_authority(name, country?, locale?)` | Strapi `authorities` | contact details; `phone` is `null` when none is on record — never generated |
| `list_countries(locale?)` | Strapi `countries` | `code`, `name`, `isActive`; always queried with an explicit locale (#6) |

Rules every tool follows:

- **Provenance on every answer**, read only through `provenanceOf()` (`src/tools/shared.ts`):
  `provenanceType` (`official`/`community`), `verificationStatus`, `trustLabel` (#38's
  wording), `sourceUrl`, `sourceAuthority`, `lastVerifiedAt`. Every key is always present;
  a missing value is `null` — `lastVerifiedAt: null` means *never checked by a human*.
  An unknown status reads as `needs-review`, never `verified`.
- **Community content is structurally separate** — its own `community` list/field, never
  mixed into official results, and never with a `sourceUrl`.
- **Published only.** Every Strapi request sends `status=published` (the token should have
  no draft access either). Search hits are confirmed against Strapi; a hit Strapi no longer
  has published is dropped.
- **Hard caps** (`LIMITS` in `shared.ts`): ≤ 8 search hits, 280-char excerpts, long texts cut
  at 1500 chars. Parameters can lower them, never raise them.
- **Locale fallback**: localized content missing in the requested locale is served in
  Swedish with `translationMissing: true`. Links are site-relative (`/sv/se/guides/…`).
  Guide steps are localized (beslutslogg 29): `get_guide`/`get_step` return the
  locale's own steps, and when that version has none, the Swedish steps with
  `stepsLocale: "sv"` and `translationMissing: true`.

## Configuration

| Variable | Default | |
|---|---|---|
| `MCP_AUTH_TOKEN` | — | Bearer token(s), comma-separated, one per consumer, each ≥ 32 chars |
| `STRAPI_URL` | `http://strapi:1337` | |
| `STRAPI_API_TOKEN` | — | **Read-only** Strapi API token |
| `MEILI_HOST` | `http://meilisearch:7700` | |
| `MEILI_SEARCH_KEY` | — | Meilisearch **search** key, never the master key |
| `PORT` | `3100` | |
| `LOG_LEVEL` | `info` | |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | `60` / `60000` | requests per token per window |

## Read-only

"No tool mutates content" is backed by the credentials, not only by the code: with a
read-only Strapi token and a search key, even a bug cannot write. Check it after
creating the token — a write with it must be refused:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$STRAPI_URL/api/articles" \
  -H "Authorization: Bearer $STRAPI_API_TOKEN" -H 'Content-Type: application/json' -d '{"data":{}}'
# expect 401/403
```

No mutating tool may be added, not even behind a flag. A write path needs its own issue.

## Auth and rate limiting

- Tokens are compared in constant time (both sides SHA-256-hashed, then
  `timingSafeEqual`). A missing and a wrong token get the identical 401.
- Each token has its own fixed-window bucket; over the limit → `429` with `Retry-After`.
- **The limiter is in process memory.** With N replicas the effective limit is N× the
  configured one. That is a deliberate choice for a single-replica internal service;
  shared state (e.g. Redis) would be a new service and needs its own approval.

## Logging

JSON lines (Pino) to stdout:

- `event: "http_request"` — method, path (no query string), status, caller id
  (a 12-hex-char hash prefix of the token, not the token), duration.
- `event: "tool_call"` — tool, status, hit count, duration. Wrap each tool handler in
  `instrumentTool()` (`src/logging.ts`).

**Tool arguments and request bodies are never logged.** A user's question can itself be
sensitive. Whether anything more may be logged is #29's decision.
