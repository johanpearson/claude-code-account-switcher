/**
 * Runs in a worker thread: reads Claude Code's session logs (*.jsonl under
 * projects/) and sums output tokens per day, model and project. Kept off the
 * extension host thread, because the logs can add up to hundreds of MB.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { parentPort, workerData } from 'worker_threads';

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'other';

/** What one log file adds: output tokens per local date and model, and the project it belongs to. */
export interface FileAgg {
  mtimeMs: number;
  size: number;
  project: string;
  days: Record<string, Partial<Record<ModelFamily, number>>>;
}

export interface WorkerInput {
  roots: string[];
  sinceMs: number;
  cache: Record<string, FileAgg>;
}

export interface WorkerOutput {
  files: Record<string, FileAgg>;
}

export function familyOf(model: string): ModelFamily | undefined {
  if (!model || model.startsWith('<')) return undefined; // <synthetic>: no model ran
  const m = model.toLowerCase();
  if (m.includes('opus')) return 'opus';
  if (m.includes('sonnet')) return 'sonnet';
  if (m.includes('haiku')) return 'haiku';
  return 'other';
}

export function localDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Worktrees (repo/.claude/worktrees/x) count as their repo. */
export function projectOf(cwd: string): string {
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const i = parts.findIndex((p, k) => p === '.claude' && parts[k + 1] === 'worktrees');
  const repo = i > 0 ? parts.slice(0, i) : parts;
  return repo[repo.length - 1] ?? cwd;
}

function* walk(dir: string): Generator<string> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

async function aggregate(file: string, st: fs.Stats, fallbackProject: string): Promise<FileAgg> {
  const agg: FileAgg = { mtimeMs: st.mtimeMs, size: st.size, project: '', days: {} };
  const seen = new Set<string>();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    // Cheap filter before parsing: only assistant messages carry usage.
    if (!line.includes('"output_tokens"') || !line.includes('"assistant"')) {
      if (!agg.project && line.includes('"cwd"')) {
        try {
          const cwd = JSON.parse(line)?.cwd;
          if (typeof cwd === 'string') agg.project = projectOf(cwd);
        } catch {
          /* partial line */
        }
      }
      continue;
    }
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type !== 'assistant') continue;
    if (!agg.project && typeof o.cwd === 'string') agg.project = projectOf(o.cwd);
    const msg = o.message;
    const out = Number(msg?.usage?.output_tokens);
    const fam = familyOf(String(msg?.model ?? ''));
    const t = Date.parse(o.timestamp);
    if (!fam || !Number.isFinite(out) || out <= 0 || !Number.isFinite(t)) continue;
    // A message is logged once per content block, each with the same usage: count it once.
    const id = String(msg?.id ?? o.requestId ?? o.uuid);
    if (seen.has(id)) continue;
    seen.add(id);
    const day = (agg.days[localDate(t)] ??= {});
    day[fam] = (day[fam] ?? 0) + out;
  }
  if (!agg.project) agg.project = fallbackProject;
  return agg;
}

async function run(input: WorkerInput): Promise<WorkerOutput> {
  const files: Record<string, FileAgg> = {};
  for (const root of input.roots) {
    let projectDirs: string[];
    try {
      projectDirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      continue;
    }
    for (const dirName of projectDirs) {
      for (const file of walk(path.join(root, dirName))) {
        let st: fs.Stats;
        try {
          st = fs.statSync(file);
        } catch {
          continue;
        }
        if (st.mtimeMs < input.sinceMs) continue;
        const prev = input.cache[file];
        if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
          files[file] = prev;
          continue;
        }
        try {
          files[file] = await aggregate(file, st, dirName);
        } catch {
          /* unreadable: skip */
        }
      }
    }
  }
  return { files };
}

if (parentPort && workerData) {
  run(workerData as WorkerInput).then(
    (out) => parentPort!.postMessage({ ok: true, out }),
    (e) => parentPort!.postMessage({ ok: false, error: String(e) }),
  );
}
