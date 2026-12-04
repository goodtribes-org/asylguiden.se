import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { extractBearer, TokenAuth } from './auth';
import { TOKEN_A, TOKEN_B } from './test-helpers';

const req = (authorization?: string) => ({ headers: { authorization } }) as IncomingMessage;

test('extractBearer parses only a Bearer header', () => {
  assert.equal(extractBearer('Bearer abc'), 'abc');
  assert.equal(extractBearer('bearer abc'), 'abc');
  assert.equal(extractBearer('Basic abc'), null);
  assert.equal(extractBearer(undefined), null);
  assert.equal(extractBearer('Bearer '), null);
});

test('TokenAuth accepts configured tokens and gives each its own caller id', () => {
  const auth = new TokenAuth([TOKEN_A, TOKEN_B]);
  const a = auth.authenticate(req(`Bearer ${TOKEN_A}`));
  const b = auth.authenticate(req(`Bearer ${TOKEN_B}`));
  assert.ok(a && b);
  assert.notEqual(a, b);
  assert.ok(!a.includes(TOKEN_A));
});

test('TokenAuth rejects missing, wrong, prefix and empty tokens', () => {
  const auth = new TokenAuth([TOKEN_A]);
  assert.equal(auth.authenticate(req()), null);
  assert.equal(auth.authenticate(req('Bearer wrong')), null);
  assert.equal(auth.authenticate(req(`Bearer ${TOKEN_A.slice(0, 10)}`)), null);
  assert.equal(auth.authenticate(req(`Bearer ${TOKEN_A}x`)), null);
  assert.equal(auth.authenticate(req(TOKEN_A)), null);
});
