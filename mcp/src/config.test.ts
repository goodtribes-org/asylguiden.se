import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from './config';
import { TOKEN_A, TOKEN_B } from './test-helpers';

const base = { STRAPI_API_TOKEN: 'ro', MEILI_SEARCH_KEY: 'sk' };

test('splits comma-separated tokens and applies defaults', () => {
  const c = parseConfig({ ...base, MCP_AUTH_TOKEN: `${TOKEN_A}, ${TOKEN_B}` });
  assert.deepEqual(c.MCP_AUTH_TOKEN, [TOKEN_A, TOKEN_B]);
  assert.equal(c.PORT, 3100);
  assert.equal(c.RATE_LIMIT_MAX, 60);
});

test('rejects missing or short tokens and missing read credentials', () => {
  assert.throws(() => parseConfig({ ...base }));
  assert.throws(() => parseConfig({ ...base, MCP_AUTH_TOKEN: 'short' }));
  assert.throws(() => parseConfig({ MCP_AUTH_TOKEN: TOKEN_A }));
});
