import { Limit } from './usage';

export function pct(n: number): string {
  return `${Math.round(n)}%`;
}

/** "2h 14m", "3d 4h", "12m" */
export function duration(ms: number): string {
  if (ms <= 0) return 'now';
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** "in 2h 14m" for soon, "Fri 01:00 (in 2d 16h)" further away. */
export function resetText(iso: string | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const left = t - Date.now();
  if (left < 24 * 3600_000) return `resets in ${duration(left)}`;
  const when = new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return `resets ${when} (in ${duration(left)})`;
}

/** "in 40m" for soon, "Fri 14:00 (in 1d 3h)" further away. */
export function whenText(at: number): string {
  const left = at - Date.now();
  if (left < 12 * 3600_000) return `in ${duration(left)}`;
  const when = new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return `${when} (in ${duration(left)})`;
}

export function ago(at: number): string {
  const d = Date.now() - at;
  return d < 60_000 ? 'just now' : `${duration(d)} ago`;
}

export function bar(percent: number, width = 10): string {
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)));
  return '▰'.repeat(filled) + '▱'.repeat(width - filled);
}

export function limitLine(l: Limit | undefined): string {
  if (!l) return '–';
  const r = resetText(l.resetsAt);
  return `${pct(l.percent)}${r ? ` · ${r}` : ''}`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function escapeMd(s: string): string {
  return s.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}
