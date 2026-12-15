import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Logger } from 'pino';
import { TokenAuth } from './auth';
import { readBuildInfo, type BuildInfo } from './build-info';
import { MeiliClient, StrapiClient, type FetchLike } from './clients';
import type { Config } from './config';
import { RateLimiter } from './rate-limit';
import { registerTools, type ToolDeps } from './tools';

export const SERVER_NAME = 'asylguiden-mcp';
export const SERVER_VERSION = '1.0.0';
export const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/healthz';
const MAX_BODY_BYTES = 1024 * 1024;
/** The unified search index (#20) — backend SEARCH_INDEX. */
export const SEARCH_INDEX = 'content';

/**
 * The MCP server itself. Read-only by design: no tool may mutate content, now or
 * later — a write path needs its own issue and discussion. The six read tools
 * (#23) are registered when `tools` is given.
 */
export function createMcpServer(tools?: { deps: ToolDeps; logger: Logger }): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  if (tools) registerTools(server, tools.deps, tools.logger);
  return server;
}

/** Read clients built from config. `fetchImpl` is for tests. */
export function createToolDeps(config: Config, fetchImpl: FetchLike = fetch): ToolDeps {
  return {
    strapi: new StrapiClient(config.STRAPI_URL, config.STRAPI_API_TOKEN, fetchImpl),
    meili: new MeiliClient(config.MEILI_HOST, config.MEILI_SEARCH_KEY, SEARCH_INDEX, fetchImpl),
  };
}

export interface App {
  server: Server;
  rateLimiter: RateLimiter;
}

/**
 * HTTP front for Streamable HTTP (the transport Claude's MCP connector speaks),
 * in stateless mode: a fresh McpServer + transport per POST, no session state,
 * so any replica can serve any request.
 */
export function createApp(
  config: Config,
  logger: Logger,
  options: { fetch?: FetchLike; buildInfo?: BuildInfo } = {},
): App {
  // Commit + build time only (#112), so a rollout can be checked on the health route.
  const version = options.buildInfo ?? readBuildInfo();
  const deps = createToolDeps(config, options.fetch);
  const auth = new TokenAuth(config.MCP_AUTH_TOKEN);
  const rateLimiter = new RateLimiter(config.RATE_LIMIT_MAX, config.RATE_LIMIT_WINDOW_MS);
  const sweep = setInterval(() => rateLimiter.sweep(), config.RATE_LIMIT_WINDOW_MS);
  sweep.unref();

  const server = createServer((req, res) => {
    const started = performance.now();
    // Path only — a query string could carry user text.
    const path = (req.url ?? '/').split('?')[0];
    let caller: string | null = null;

    res.on('finish', () => {
      logger.info(
        {
          event: 'http_request',
          method: req.method,
          path,
          status: res.statusCode,
          caller,
          latencyMs: Math.round(performance.now() - started),
        },
        'request',
      );
    });

    handle().catch((err: unknown) => {
      logger.error({ event: 'http_error', path, err: errorName(err) }, 'unhandled error');
      if (!res.headersSent) sendJsonRpcError(res, 500, -32603, 'Internal server error');
      else res.end();
    });

    async function handle(): Promise<void> {
      if (path === HEALTH_PATH && req.method === 'GET') {
        sendJson(res, 200, { status: 'ok', version });
        return;
      }
      if (path !== MCP_PATH) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      caller = auth.authenticate(req);
      if (!caller) {
        // Same response whether the token was missing or wrong.
        res.setHeader('WWW-Authenticate', 'Bearer');
        sendJsonRpcError(res, 401, -32001, 'Unauthorized');
        return;
      }

      const limit = rateLimiter.hit(caller);
      res.setHeader('RateLimit-Limit', String(config.RATE_LIMIT_MAX));
      res.setHeader('RateLimit-Remaining', String(limit.remaining));
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        sendJsonRpcError(res, 429, -32029, 'Rate limit exceeded');
        return;
      }

      if (req.method !== 'POST') {
        // Stateless: no standalone SSE stream (GET) and no session to end (DELETE).
        res.setHeader('Allow', 'POST');
        sendJsonRpcError(res, 405, -32000, 'Method not allowed');
        return;
      }

      let body: unknown;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        if (err instanceof BodyTooLargeError) sendJsonRpcError(res, 413, -32600, 'Request body too large');
        else sendJsonRpcError(res, 400, -32700, 'Parse error');
        return;
      }

      const mcp = createMcpServer({ deps, logger });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    }
  });

  server.on('close', () => clearInterval(sweep));
  return { server, rateLimiter };
}

class BodyTooLargeError extends Error {}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function sendJsonRpcError(res: ServerResponse, status: number, code: number, message: string): void {
  sendJson(res, status, { jsonrpc: '2.0', error: { code, message }, id: null });
}

// Error name only: an error message can echo request content.
function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err;
}
