import * as fs from 'fs';
import * as path from 'path';
import { ROOT } from './accounts';
import type { Limit } from './usage';

/**
 * Usage over time, so the panel can chart this week's limit.
 * Shared by all windows: { accountId: { limitKind: [[timeMs, percent], ...] } }.
 */
const FILE = path.join(ROOT, 'usage-history.json');
const KEEP_MS = 8 * 24 * 3600_000;
/** A point that repeats the last value is only stored after this long. */
const SAME_VALUE_GAP_MS = 30 * 60_000;

type History = Record<string, Record<string, [number, number][]>>;

function read(): History {
  try {
    const h = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return h && typeof h === 'object' ? h : {};
  } catch {
    return {};
  }
}

export function recordUsage(accountId: string, limits: Limit[], at: number): void {
  if (!limits.length) return;
  const h = read();
  const acc = (h[accountId] ??= {});
  let changed = false;
  for (const l of limits) {
    const arr = (acc[l.kind] ??= []);
    const last = arr[arr.length - 1];
    const value = Math.round(l.percent * 10) / 10;
    if (last && at <= last[0]) continue;
    if (last && last[1] === value && at - last[0] < SAME_VALUE_GAP_MS) continue;
    arr.push([at, value]);
    while (arr.length && arr[0][0] < at - KEEP_MS) arr.shift();
    changed = true;
  }
  if (!changed) return;
  try {
    const tmp = FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(h));
    fs.renameSync(tmp, FILE);
  } catch {
    /* history is a nicety */
  }
}

/** Stored points for one limit between from and to (ms). */
export function historyOf(accountId: string, kind: string, from: number, to: number): [number, number][] {
  return (read()[accountId]?.[kind] ?? []).filter(([t]) => t >= from && t <= to);
}
