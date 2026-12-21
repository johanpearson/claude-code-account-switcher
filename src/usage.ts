import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Account, AccountStore, configDirOf, ROOT } from './accounts';
import { renewLogin } from './cli';
import { recordUsage } from './history';

const API = 'https://api.anthropic.com';
const BETA = 'oauth-2025-04-20';
const CACHE = path.join(ROOT, 'usage-cache.json');

export interface Limit {
  /** e.g. session, weekly_all, weekly_opus */
  kind: string;
  label: string;
  percent: number;
  resetsAt?: string;
}

export interface Identity {
  email?: string;
  name?: string;
  orgName?: string;
  /** One email can belong to several organizations (e.g. a personal Pro and a Team). */
  orgId?: string;
  /** claude_pro, claude_max, claude_team, claude_enterprise ... */
  orgType?: string;
  /** active, canceled, past_due ... */
  subscriptionStatus?: string;
  /** pro, max, team, enterprise (from the stored login) */
  plan?: string;
}

export interface Snapshot {
  /** When the data was fetched (ms). */
  at: number;
  limits: Limit[];
  identity?: Identity;
  identityAt?: number;
  /** Set when the last attempt failed; limits are then the last good ones. */
  error?: string;
  /** No stored login for this account. */
  signedOut?: boolean;
  /** After a 429: no automatic fetch before this time (ms). */
  retryAt?: number;
  /** 429s in a row, for the backoff. */
  busyCount?: number;
}

interface StoredLogin {
  accessToken: string;
  expiresAt?: number;
  subscriptionType?: string;
}

function readLogin(a: Account): StoredLogin | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(configDirOf(a), '.credentials.json'), 'utf8'));
    const o = raw?.claudeAiOauth;
    if (o && typeof o.accessToken === 'string') return o;
  } catch {
    /* no login stored */
  }
  return undefined;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter?: string | null,
  ) {
    super(`HTTP ${status}`);
  }
}

const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;

/**
 * How long to wait after the n-th 429 in a row: doubling from a minute up to
 * 30 minutes, or longer if the server's Retry-After (seconds or a date) says so.
 */
export function backoffMs(busyCount: number, retryAfter?: string | null, now = Date.now()): number {
  const doubling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, busyCount - 1));
  let asked = 0;
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) asked = secs * 1000;
    else {
      const t = Date.parse(retryAfter);
      if (Number.isFinite(t)) asked = t - now;
    }
  }
  // Honour the server, but not beyond a few hours if it sends something odd.
  return Math.max(doubling, Math.min(asked, 6 * 3600_000));
}

async function get(pathname: string, token: string): Promise<any> {
  const res = await fetch(API + pathname, {
    headers: {
      Authorization: `Bearer ${token}`,
      'anthropic-beta': BETA,
      Accept: 'application/json',
      'User-Agent': 'claude-code-account-switcher',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new HttpError(res.status, res.headers.get('retry-after'));
  return res.json();
}

const LABELS: Record<string, string> = {
  session: 'Session (5h)',
  weekly_all: 'Weekly',
  weekly_opus: 'Weekly Opus',
  weekly_sonnet: 'Weekly Sonnet',
};

function parseLimits(u: any): Limit[] {
  if (Array.isArray(u?.limits) && u.limits.length) {
    return u.limits
      .filter((l: any) => typeof l?.kind === 'string')
      .map((l: any) => ({
        kind: l.kind,
        label: LABELS[l.kind] ?? l.kind.replace(/_/g, ' ').replace(/^\w/, (c: string) => c.toUpperCase()),
        percent: Number(l.percent_precise ?? l.percent ?? 0),
        resetsAt: l.resets_at ?? undefined,
      }));
  }
  // Older answer shape.
  const out: Limit[] = [];
  const add = (key: string, kind: string) => {
    const w = u?.[key];
    if (w && typeof w.utilization === 'number') out.push({ kind, label: LABELS[kind], percent: w.utilization, resetsAt: w.resets_at ?? undefined });
  };
  add('five_hour', 'session');
  add('seven_day', 'weekly_all');
  add('seven_day_opus', 'weekly_opus');
  add('seven_day_sonnet', 'weekly_sonnet');
  return out;
}

export function sessionLimit(s: Snapshot | undefined): Limit | undefined {
  return s?.limits.find((l) => l.kind === 'session');
}

export function weeklyLimit(s: Snapshot | undefined): Limit | undefined {
  return s?.limits.find((l) => l.kind === 'weekly_all') ?? s?.limits.find((l) => l.kind.startsWith('weekly'));
}

const WEEK_MS = 7 * 24 * 3600_000;
const WINDOW_MS: Record<string, number> = { session: 5 * 3600_000 };

/** Length of a limit's window (ms); 0 if unknown. */
export function windowMsOf(kind: string): number {
  return WINDOW_MS[kind] ?? (kind.startsWith('weekly') ? WEEK_MS : 0);
}

export interface Pace {
  /** Usage at reset if it keeps growing at the average rate so far in this window. */
  projected: number;
  /** When it reaches 100% at that rate, if before the reset (ms). */
  runsOutAt?: number;
}

/**
 * Straight-line projection from the start of the limit's window until now.
 * Undefined early in the window, where it would mostly be noise.
 */
export function pace(l: Limit | undefined, now = Date.now()): Pace | undefined {
  if (!l?.resetsAt) return undefined;
  const reset = Date.parse(l.resetsAt);
  const windowMs = windowMsOf(l.kind);
  if (!windowMs || !Number.isFinite(reset) || reset <= now) return undefined;
  const elapsed = now - (reset - windowMs);
  // Session use comes in bursts, so its projection needs a longer run-in than the week's.
  const runIn = l.kind === 'session' ? 0.25 : 0.1;
  if (elapsed < windowMs * runIn || l.percent < 1) return undefined;
  const rate = l.percent / elapsed;
  const projected = l.percent + rate * (reset - now);
  const runsOutAt = projected > 100 && l.percent < 100 ? now + (100 - l.percent) / rate : undefined;
  return { projected, runsOutAt };
}

export function maxPercent(s: Snapshot | undefined): number {
  return Math.max(0, ...(s?.limits ?? []).map((l) => l.percent));
}

export function planName(id?: Identity): string {
  const t = id?.orgType ?? '';
  const m = /^claude_(\w+)$/.exec(t);
  const p = (m?.[1] ?? id?.plan ?? '').toLowerCase();
  const name = p ? p.charAt(0).toUpperCase() + p.slice(1) : '';
  const status = id?.subscriptionStatus;
  return name && status && status !== 'active' ? `${name} (${status.replace(/_/g, ' ')})` : name;
}

/** "Team · Acme" style label that tells two logins with the same email apart. */
export function orgLabel(id?: Identity): string {
  if (!id) return '';
  const org = id.orgType === 'claude_team' || id.orgType === 'claude_enterprise' ? id.orgName : undefined;
  return [planName(id), org].filter(Boolean).join(' · ');
}

export class UsageService implements vscode.Disposable {
  private cache: Record<string, Snapshot> = {};
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private timer?: NodeJS.Timeout;
  private inFlight = new Map<string, Promise<void>>();
  private watcher?: fs.FSWatcher;

  constructor(private readonly store: AccountStore) {
    this.readCache();
    try {
      // Other windows fetch too; show what they got.
      this.watcher = fs.watch(ROOT, (_e, file) => {
        if (file === 'usage-cache.json' && this.readCache()) this.emitter.fire();
      });
    } catch {
      /* nicety */
    }
  }

  get(id: string): Snapshot | undefined {
    return this.cache[id];
  }

  start(): void {
    this.stop();
    const minutes = Math.max(1, vscode.workspace.getConfiguration('claudeAccounts').get<number>('refreshIntervalMinutes', 5));
    void this.refreshAll(false);
    this.timer = setInterval(() => void this.refreshAll(false), minutes * 60_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private intervalMs(): number {
    return Math.max(1, vscode.workspace.getConfiguration('claudeAccounts').get<number>('refreshIntervalMinutes', 5)) * 60_000;
  }

  async refreshAll(force: boolean): Promise<void> {
    await Promise.all(this.store.all().map((a) => this.refresh(a, force)));
  }

  refresh(a: Account, force: boolean): Promise<void> {
    const running = this.inFlight.get(a.id);
    if (running) return running;
    const p = this.doRefresh(a, force).finally(() => this.inFlight.delete(a.id));
    this.inFlight.set(a.id, p);
    return p;
  }

  private async doRefresh(a: Account, force: boolean): Promise<void> {
    this.readCache();
    const prev = this.cache[a.id];
    // Another window may have fetched a moment ago.
    if (!force && prev && !prev.error && Date.now() - prev.at < this.intervalMs() * 0.8) return;
    // Backing off after a 429: focus changes, timers and other windows all wait.
    if (!force && prev?.retryAt && Date.now() < prev.retryAt) return;

    let login = readLogin(a);
    if (!login) {
      this.put(a.id, { at: Date.now(), limits: [], signedOut: true });
      return;
    }
    if (login.expiresAt && login.expiresAt < Date.now() + 60_000) {
      // Let Claude Code renew the token; it owns the stored login.
      await renewLogin(a);
      login = readLogin(a) ?? login;
    }

    try {
      const usage = await this.withRenewal(a, login, (t) => get('/api/oauth/usage', t));
      let identity = prev?.identity;
      let identityAt = prev?.identityAt ?? 0;
      // Who is signed in changes rarely: ask again every few hours, on a manual refresh, or after a sign-in.
      if (!identity?.email || !identity.orgId || force || prev?.signedOut || Date.now() - identityAt > 6 * 3600_000) {
        try {
          const p = await get('/api/oauth/profile', (readLogin(a) ?? login).accessToken);
          identity = {
            email: p?.account?.email,
            name: p?.account?.display_name || p?.account?.full_name,
            orgName: p?.organization?.name,
            orgId: p?.organization?.uuid,
            orgType: p?.organization?.organization_type,
            subscriptionStatus: p?.organization?.subscription_status ?? undefined,
          };
          identityAt = Date.now();
        } catch {
          /* keep the old identity */
        }
      }
      identity = { ...identity, plan: (readLogin(a) ?? login).subscriptionType ?? identity?.plan };
      this.put(a.id, { at: Date.now(), limits: parseLimits(usage), identity, identityAt });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 0;
      let retryAt: number | undefined;
      let busyCount: number | undefined;
      if (status === 429) {
        busyCount = (prev?.busyCount ?? 0) + 1;
        retryAt = Date.now() + backoffMs(busyCount, (e as HttpError).retryAfter);
      }
      const msg =
        status === 401 || status === 403
          ? 'Sign-in expired. Sign in again, or start a session with this account.'
          : status === 429
            ? `Usage service is busy (429). Retrying after ${new Date(retryAt!).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`
            : `Could not fetch usage: ${(e as Error).message}`;
      this.put(a.id, { ...(prev ?? { limits: [] }), at: prev?.at ?? Date.now(), error: msg, signedOut: false, retryAt, busyCount });
    }
  }

  /** Call the API; on 401, let Claude Code renew the token once and try again. */
  private async withRenewal<T>(a: Account, login: StoredLogin, call: (token: string) => Promise<T>): Promise<T> {
    try {
      return await call(login.accessToken);
    } catch (e) {
      if (!(e instanceof HttpError) || e.status !== 401) throw e;
      await renewLogin(a);
      const renewed = readLogin(a);
      if (!renewed || renewed.accessToken === login.accessToken) throw e;
      return call(renewed.accessToken);
    }
  }

  forget(id: string): void {
    this.readCache();
    delete this.cache[id];
    this.writeCache();
    this.emitter.fire();
  }

  private put(id: string, s: Snapshot): void {
    if (!s.error && !s.signedOut) recordUsage(id, s.limits, s.at);
    this.readCache();
    this.cache[id] = s;
    this.writeCache();
    this.emitter.fire();
  }

  /** Returns true if the cache changed. */
  private readCache(): boolean {
    try {
      const text = fs.readFileSync(CACHE, 'utf8');
      const next = JSON.parse(text);
      if (JSON.stringify(next) === JSON.stringify(this.cache)) return false;
      this.cache = next && typeof next === 'object' ? next : {};
      return true;
    } catch {
      return false;
    }
  }

  private writeCache(): void {
    try {
      const tmp = CACHE + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.cache, null, 2));
      fs.renameSync(tmp, CACHE);
    } catch {
      /* the cache is only a cache */
    }
  }

  dispose(): void {
    this.stop();
    this.watcher?.close();
    this.emitter.dispose();
  }
}
