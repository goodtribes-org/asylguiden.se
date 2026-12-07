# mcp — read-only MCP server

An [MCP](https://modelcontextprotocol.io) server over **Streamable HTTP** that exposes
the asylguiden.se knowledge base to the chat, Claude and other consumers, so none of
them talk to the database directly. This workspace is the scaffold (#22): HTTP
transport, auth, rate limiting and logging. Tools come in #23; deployment in #24.

```bash
npm run dev:mcp                      # from the repo root (tsx watch)
npm run build:mcp
npm test --workspace=mcp             # node:test, needs Node >= 22
docker build -f mcp/Dockerfile .     # build context is the repo root
```

| Path | Auth | |
|---|---|---|
| `POST /mcp` | Bearer token | MCP JSON-RPC (stateless Streamable HTTP, JSON responses) |
| `GET /healthz` | none | liveness/readiness, `{"status":"ok"}` |

`GET`/`DELETE /mcp` return 405: the server is stateless (a fresh MCP server per
request), so there is no session and no standalone SSE stream.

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
