/** Tests for the keyed token buckets (#29). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyedLimiter } from "./rate-limit.ts";

test("a burst up to capacity is allowed, then refused with a Retry-After", () => {
  const l = createKeyedLimiter({ capacity: 3, refillPerSecond: 1 / 10 });
  for (let i = 0; i < 3; i++) assert.equal(l.take("a", 0).allowed, true);
  assert.deepEqual(l.take("a", 0), { allowed: false, retryAfterSec: 10 });
  // Keys are independent.
  assert.equal(l.take("b", 0).allowed, true);
});

test("tokens refill over time", () => {
  const l = createKeyedLimiter({ capacity: 1, refillPerSecond: 1 / 10 });
  assert.equal(l.take("a", 0).allowed, true);
  assert.equal(l.take("a", 5_000).allowed, false);
  assert.equal(l.take("a", 5_000).retryAfterSec, 5);
  assert.equal(l.take("a", 10_000).allowed, true);
});

test("peek does not spend", () => {
  const l = createKeyedLimiter({ capacity: 1, refillPerSecond: 1 });
  assert.equal(l.peek("a", 0).allowed, true);
  assert.equal(l.peek("a", 0).allowed, true);
  assert.equal(l.take("a", 0).allowed, true);
  assert.equal(l.peek("a", 0).allowed, false);
});

test("full buckets are forgotten and the key count is bounded", () => {
  const l = createKeyedLimiter({ capacity: 2, refillPerSecond: 1, maxKeys: 100 });
  l.take("a", 0);
  assert.equal(l.size(), 1);
  l.take("a", 10_000); // refilled to capacity, spends one → still tracked
  l.peek("a", 20_000);
  for (let i = 0; i < 500; i++) l.take(`k${i}`, 0);
  assert.ok(l.size() <= 100);
});
