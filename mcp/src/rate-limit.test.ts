import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from './rate-limit';

test('allows max requests per window, then refuses with Retry-After', () => {
  let now = 0;
  const rl = new RateLimiter(3, 10_000, () => now);
  for (let i = 0; i < 3; i++) assert.equal(rl.hit('a').allowed, true);
  now = 2_500;
  const denied = rl.hit('a');
  assert.equal(denied.allowed, false);
  assert.equal(denied.retryAfterSec, 8);
  now = 10_000;
  assert.equal(rl.hit('a').allowed, true);
});

test('buckets are per key', () => {
  const rl = new RateLimiter(1, 10_000, () => 0);
  assert.equal(rl.hit('a').allowed, true);
  assert.equal(rl.hit('a').allowed, false);
  assert.equal(rl.hit('b').allowed, true);
});

test('sweep drops expired windows', () => {
  let now = 0;
  const rl = new RateLimiter(1, 1_000, () => now);
  rl.hit('a');
  now = 1_000;
  rl.sweep();
  assert.equal(rl.hit('a').allowed, true);
});
