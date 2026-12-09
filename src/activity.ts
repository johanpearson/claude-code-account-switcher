import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Worker } from 'worker_threads';
import { AccountStore, configDirOf, ROOT } from './accounts';
import type { FileAgg, ModelFamily, WorkerInput, WorkerOutput } from './activityWorker';
import { localDate } from './activityWorker';

/**
 * Local activity from Claude Code's session logs: output tokens per day and
 * model, and the busiest projects. Session history is shared by all accounts,
 * so this covers every account together.
 */
export const DAYS = 14;
const PROJECT_DAYS = 7;
const STALE_MS = 10 * 60_000;
const CACHE = path.join(ROOT, 'activity-cache.json');

export const FAMILIES: ModelFamily[] = ['opus', 'sonnet', 'haiku', 'other'];

export interface ActivitySummary {
  at: number;
  /** Oldest first, DAYS entries, including days with nothing. */
  days: { date: string; models: Partial<Record<ModelFamily, number>> }[];
  /** Output tokens per project over the last PROJECT_DAYS days, busiest first. */
  projects: { name: string; tokens: number }[];
  projectDays: number;
}

interface CacheFile {
  at: number;
  files: Record<string, FileAgg>;
}

export class ActivityService implements vscode.Disposable {
  private summary?: ActivitySummary;
  private files: Record<string, FileAgg> = {};
  private running?: Promise<void>;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  constructor(
    private readonly store: AccountStore,
    private readonly workerPath: string,
  ) {
    const c = this.readCache();
    if (c) {
      this.files = c.files;
      this.summary = summarize(c.files, c.at);
    }
  }

  get(): ActivitySummary | undefined {
    return this.summary;
  }

  get scanning(): boolean {
    return !!this.running;
  }

  /** Scan if the data is older than a few minutes (any window's scan counts), or always with force. */
  refresh(force = false): Promise<void> {
    if (this.running) return this.running;
    const c = this.readCache();
    if (c && c.at > (this.summary?.at ?? 0)) {
      this.files = c.files;
      this.summary = summarize(c.files, c.at);
      this.emitter.fire();
    }
    if (!force && this.summary && Date.now() - this.summary.at < STALE_MS) return Promise.resolve();
    this.running = this.scan().finally(() => {
      this.running = undefined;
      this.emitter.fire();
    });
    this.emitter.fire();
    return this.running;
  }

  private roots(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const a of this.store.all()) {
      const dir = path.join(configDirOf(a), 'projects');
      let real: string;
      try {
        real = fs.realpathSync(dir); // shared accounts link to the same folder
      } catch {
        continue;
      }
      const key = process.platform === 'win32' ? real.toLowerCase() : real;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(real);
      }
    }
    return out;
  }

  private scan(): Promise<void> {
    const since = startOfDay(Date.now()) - (DAYS - 1) * 86_400_000;
    const input: WorkerInput = { roots: this.roots(), sinceMs: since, cache: this.files };
    return new Promise((resolve) => {
      let worker: Worker;
      try {
        worker = new Worker(this.workerPath, { workerData: input });
      } catch {
        return resolve();
      }
      const timer = setTimeout(() => void worker.terminate(), 5 * 60_000);
      worker.once('message', (m: { ok: boolean; out?: WorkerOutput }) => {
        if (m.ok && m.out) {
          const at = Date.now();
          this.files = m.out.files;
          this.summary = summarize(this.files, at);
          this.writeCache({ at, files: this.files });
        }
      });
      worker.once('error', () => undefined);
      worker.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private readCache(): CacheFile | undefined {
    try {
      const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
      return c && typeof c.at === 'number' && c.files ? c : undefined;
    } catch {
      return undefined;
    }
  }

  private writeCache(c: CacheFile): void {
    try {
      const tmp = CACHE + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(c));
      fs.renameSync(tmp, CACHE);
    } catch {
      /* only a cache */
    }
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function summarize(files: Record<string, FileAgg>, at: number): ActivitySummary {
  const today = startOfDay(at);
  const dates: string[] = [];
  for (let i = DAYS - 1; i >= 0; i--) dates.push(localDate(today - i * 86_400_000 + 12 * 3600_000));
  const recent = new Set(dates.slice(-PROJECT_DAYS));
  const byDate = new Map(dates.map((d) => [d, {} as Partial<Record<ModelFamily, number>>]));
  const projects = new Map<string, number>();
  for (const f of Object.values(files)) {
    for (const [date, models] of Object.entries(f.days)) {
      const day = byDate.get(date);
      if (!day) continue;
      for (const [fam, n] of Object.entries(models) as [ModelFamily, number][]) {
        day[fam] = (day[fam] ?? 0) + n;
        if (recent.has(date)) projects.set(f.project, (projects.get(f.project) ?? 0) + n);
      }
    }
  }
  return {
    at,
    days: dates.map((date) => ({ date, models: byDate.get(date)! })),
    projects: [...projects.entries()]
      .map(([name, tokens]) => ({ name, tokens }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 5),
    projectDays: PROJECT_DAYS,
  };
}
