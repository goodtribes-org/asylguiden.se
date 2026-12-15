import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createLogger } from './logging';
import { createApp, SERVER_NAME } from './server';
import { captureStream, testConfig, TOKEN_A, TOKEN_B } from './test-helpers';

const INIT = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } },
};

function start(overrides = {}) {
  const log = captureStream();
  const { server } = createApp(testConfig(overrides), createLogger('info', log.stream));
  return new Promise<{ base: string; close: () => Promise<void>; lines: () => string[] }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        base: `http://127.0.0.1:${port}`,
        lines: log.lines,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

function post(base: string, token?: string, body: unknown = INIT) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
}

describe('MCP HTTP server', () => {
  let app: Awaited<ReturnType<typeof start>>;
  before(async () => {
    app = await start();
  });
  after(() => app.close());

  test('health endpoint answers without a token', async () => {
    const res = await fetch(`${app.base}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok', version: { commit: 'dev', builtAt: null } });
  });

  test('health endpoint reports the build it runs (#112)', async () => {
    const log = captureStream();
    const buildInfo = { commit: 'a'.repeat(40), builtAt: '2026-12-15T10:00:00.000Z' };
    const { server } = createApp(testConfig(), createLogger('info', log.stream), { buildInfo });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.deepEqual(await res.json(), { status: 'ok', version: buildInfo });
    } finally {
      await new Promise((r) => server.close(() => r(undefined)));
    }
  });

  test('missing and wrong tokens get the same 401', async () => {
    const missing = await post(app.base);
    const wrong = await post(app.base, 'x'.repeat(40));
    assert.equal(missing.status, 401);
    assert.equal(wrong.status, 401);
    assert.equal(missing.headers.get('www-authenticate'), 'Bearer');
    assert.equal(await missing.text(), await wrong.text());
  });

  test('MCP handshake succeeds with a valid token', async () => {
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN_A}` } },
    });
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, SERVER_NAME);
    await client.ping();
    await client.close();
  });

  test('GET /mcp is refused (stateless, no standalone stream)', async () => {
    const res = await fetch(`${app.base}/mcp`, { headers: { Authorization: `Bearer ${TOKEN_A}` } });
    assert.equal(res.status, 405);
  });

  test('malformed JSON is a 400 parse error', async () => {
    const res = await fetch(`${app.base}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN_A}`, 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(res.status, 400);
  });

  test('access log carries no token and no request body', async () => {
    const marker = 'mitt-personnummer-19800101';
    await post(app.base, TOKEN_A, { ...INIT, params: { ...INIT.params, clientInfo: { name: marker, version: '0' } } });
    const all = app.lines().join('\n');
    assert.ok(all.includes('"event":"http_request"'));
    assert.ok(!all.includes(TOKEN_A));
    assert.ok(!all.includes(marker));
  });
});

describe('rate limiting', () => {
  test('N+1 requests in the window get 429 with Retry-After, per token', async () => {
    const app = await start({ RATE_LIMIT_MAX: 3, RATE_LIMIT_WINDOW_MS: 60_000 });
    try {
      for (let i = 0; i < 3; i++) assert.equal((await post(app.base, TOKEN_A)).status, 200);
      const limited = await post(app.base, TOKEN_A);
      assert.equal(limited.status, 429);
      const retryAfter = Number(limited.headers.get('retry-after'));
      assert.ok(retryAfter >= 1 && retryAfter <= 60);
      // Another consumer's token has its own bucket.
      assert.equal((await post(app.base, TOKEN_B)).status, 200);
    } finally {
      await app.close();
    }
  });
});
