import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backoffMs } from '../usage';

const M = 60_000;
const now = Date.parse('2026-12-21T12:00:00Z');

test('doubles from a minute up to 30 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffMs(n, null, now) / M), [1, 2, 4, 8, 16, 30, 30, 30]);
});

test('waits at least as long as Retry-After in seconds', () => {
  assert.equal(backoffMs(1, '600', now), 10 * M);
  assert.equal(backoffMs(4, '30', now), 8 * M);
});

test('reads Retry-After as a date', () => {
  assert.equal(backoffMs(1, new Date(now + 20 * M).toUTCString(), now), 20 * M);
});

test('ignores a nonsense or huge Retry-After', () => {
  assert.equal(backoffMs(1, 'soon', now), M);
  assert.equal(backoffMs(1, '999999', now), 6 * 60 * M);
});
