import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pace, windowMsOf } from '../usage';

const H = 3600_000;
const now = Date.parse('2026-12-09T12:00:00Z');
const weekly = (percent: number, hoursLeft: number) => ({ kind: 'weekly_all', label: 'Weekly', percent, resetsAt: new Date(now + hoursLeft * H).toISOString() });
const session = (percent: number, hoursLeft: number) => ({ kind: 'session', label: 'Session', percent, resetsAt: new Date(now + hoursLeft * H).toISOString() });

test('window lengths', () => {
  assert.equal(windowMsOf('session'), 5 * H);
  assert.equal(windowMsOf('weekly_opus'), 7 * 24 * H);
  assert.equal(windowMsOf('something_else'), 0);
});

test('projects usage at reset from the average rate so far', () => {
  // 2 days of 7 gone, 10% used: ~35% at reset, no run-out
  const p = pace(weekly(10, 5 * 24), now)!;
  assert.ok(Math.abs(p.projected - 35) < 0.01);
  assert.equal(p.runsOutAt, undefined);
});

test('tells when usage reaches 100% if that is before the reset', () => {
  // 2 days gone, 40% used: 20%/day, so 100% three days from now
  const p = pace(weekly(40, 5 * 24), now)!;
  assert.ok(p.projected > 100);
  assert.ok(Math.abs(p.runsOutAt! - (now + 3 * 24 * H)) < 1000);
});

test('stays quiet early in the window, where it would be noise', () => {
  assert.equal(pace(weekly(5, 7 * 24 - 10), now), undefined); // 10 h into the week
  assert.equal(pace(session(13, 5 - 0.6), now), undefined); // 36 min into the session
  assert.ok(pace(session(13, 5 - 2), now)); // 2 h in
});

test('no projection without a reset time, with nothing used, or after the reset', () => {
  assert.equal(pace({ kind: 'weekly_all', label: 'Weekly', percent: 50 }, now), undefined);
  assert.equal(pace(weekly(0, 3 * 24), now), undefined);
  assert.equal(pace(weekly(50, -1), now), undefined);
});
