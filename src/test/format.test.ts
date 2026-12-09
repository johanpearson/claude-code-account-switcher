import assert from 'node:assert/strict';
import { test } from 'node:test';
import { duration, escapeHtml, pct } from '../format';

test('durations read naturally', () => {
  assert.equal(duration(-1), 'now');
  assert.equal(duration(12 * 60_000), '12m');
  assert.equal(duration((2 * 60 + 14) * 60_000), '2h 14m');
  assert.equal(duration((3 * 24 + 4) * 3600_000), '3d 4h');
});

test('percent and html escaping', () => {
  assert.equal(pct(37.6), '38%');
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});
