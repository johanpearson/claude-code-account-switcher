import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyOf, recordUsage } from '../history';

const M = 60_000;
const t0 = Date.parse('2026-12-01T00:00:00Z');
const lim = (percent: number) => [{ kind: 'weekly_all', label: 'Weekly', percent }];

test('stores changes, skips repeats for a while, and keeps 8 days', () => {
  recordUsage('h1', lim(10), t0);
  recordUsage('h1', lim(10), t0 + 5 * M); // same value soon after: skipped
  recordUsage('h1', lim(12), t0 + 10 * M); // changed: stored
  recordUsage('h1', lim(12), t0 + 50 * M); // same value but 40 min later: stored
  recordUsage('h1', lim(11), t0 + 5 * M); // older than the last point: ignored
  assert.deepEqual(historyOf('h1', 'weekly_all', 0, Infinity), [
    [t0, 10],
    [t0 + 10 * M, 12],
    [t0 + 50 * M, 12],
  ]);
  recordUsage('h1', lim(20), t0 + 9 * 24 * 60 * M);
  assert.deepEqual(historyOf('h1', 'weekly_all', 0, Infinity), [[t0 + 9 * 24 * 60 * M, 20]]);
});

test('historyOf returns only the asked range and account', () => {
  recordUsage('h2', lim(1), t0);
  recordUsage('h2', lim(2), t0 + 60 * M);
  assert.deepEqual(historyOf('h2', 'weekly_all', t0 + M, Infinity), [[t0 + 60 * M, 2]]);
  assert.deepEqual(historyOf('nobody', 'weekly_all', 0, Infinity), []);
});
