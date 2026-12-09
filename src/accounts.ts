import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** One Claude Code login. Each account is a separate CLAUDE_CONFIG_DIR. */
export interface Account {
  id: string;
  label: string;
  /** Config folder. Undefined for the default account: Claude Code's own default. */
  configDir?: string;
  /** Hex color that marks the account in the status bar and the view. */
  color: string;
  /** Email to prefill on the login page. */
  email?: string;
}

export const DEFAULT_ID = 'default';
export const ROOT = path.join(os.homedir(), '.claude-accounts');
export const PROFILES_DIR = path.join(ROOT, 'profiles');
const REGISTRY = path.join(ROOT, 'accounts.json');

export const COLORS: { name: string; hex: string }[] = [
  { name: 'Orange', hex: '#E8875B' },
  { name: 'Blue', hex: '#4FA3E0' },
  { name: 'Green', hex: '#5FBF77' },
  { name: 'Purple', hex: '#B48EF0' },
  { name: 'Yellow', hex: '#E0C050' },
  { name: 'Pink', hex: '#E06C9F' },
  { name: 'Teal', hex: '#3FC1C0' },
];

/**
 * CLAUDE_CONFIG_DIR as VS Code was started with, before this extension changed it.
 * The default account means "this", so a machine-wide setting keeps working.
 */
export const ORIGINAL_CONFIG_DIR: string | undefined = process.env.CLAUDE_CONFIG_DIR || undefined;

export function defaultConfigDir(): string {
  return ORIGINAL_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
}

export function configDirOf(a: Account): string {
  return a.configDir ?? defaultConfigDir();
}

/** Value for CLAUDE_CONFIG_DIR for this account; undefined means leave it unset. */
export function envValueOf(a: Account): string | undefined {
  return a.configDir ?? ORIGINAL_CONFIG_DIR;
}

/** process.env as a child process for this account should see it. */
export function envFor(a: Account): NodeJS.ProcessEnv {
  const env = { ...process.env };
  const v = envValueOf(a);
  if (v) env.CLAUDE_CONFIG_DIR = v;
  else delete env.CLAUDE_CONFIG_DIR;
  return env;
}

function settingsFileOf(a: Account): string {
  return path.join(configDirOf(a), 'settings.json');
}

/** The account's default model ("model" in its settings.json); undefined means Claude Code's default. */
export function readModel(a: Account): string | undefined {
  try {
    const m = JSON.parse(fs.readFileSync(settingsFileOf(a), 'utf8'))?.model;
    return typeof m === 'string' && m ? m : undefined;
  } catch {
    return undefined;
  }
}

/** Set or clear (undefined) the account's default model. Other settings are kept. */
export function writeModel(a: Account, model: string | undefined): void {
  const file = settingsFileOf(a);
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    // Throws on a file we can't parse, rather than overwrite the user's settings.
    settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  if (model) settings.model = model;
  else delete settings.model;
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export class AccountStore implements vscode.Disposable {
  private accounts: Account[] = [];
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private watcher?: fs.FSWatcher;
  private debounce?: NodeJS.Timeout;

  constructor() {
    fs.mkdirSync(PROFILES_DIR, { recursive: true });
    this.load();
    try {
      // Other windows edit the same file; pick their changes up.
      this.watcher = fs.watch(ROOT, (_e, file) => {
        if (file !== 'accounts.json') return;
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          const before = JSON.stringify(this.accounts);
          this.load();
          if (JSON.stringify(this.accounts) !== before) this.emitter.fire();
        }, 200);
      });
    } catch {
      /* watching is a nicety */
    }
  }

  all(): Account[] {
    return this.accounts;
  }

  get(id: string | undefined): Account | undefined {
    return this.accounts.find((a) => a.id === id);
  }

  private load(): void {
    let list: Account[] = [];
    try {
      const raw = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
      if (Array.isArray(raw?.accounts)) list = raw.accounts.filter((a: Account) => a && typeof a.id === 'string');
    } catch {
      /* first run or unreadable: start over */
    }
    if (!list.some((a) => a.id === DEFAULT_ID)) {
      list.unshift({ id: DEFAULT_ID, label: 'Default', color: COLORS[0].hex });
      this.accounts = list;
      this.save();
    }
    this.accounts = list;
  }

  private save(): void {
    const tmp = REGISTRY + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, accounts: this.accounts }, null, 2));
    fs.renameSync(tmp, REGISTRY);
  }

  update(id: string, change: Partial<Omit<Account, 'id'>>): void {
    const a = this.get(id);
    if (!a) return;
    Object.assign(a, change);
    this.save();
    this.emitter.fire();
  }

  /** Create an account with its own config folder, sharing the listed items with the default one. */
  create(label: string, email: string | undefined, shared: string[]): { account: Account; notes: string[] } {
    let base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'account';
    let id = base;
    for (let n = 2; this.get(id) || id === DEFAULT_ID; n++) id = `${base}-${n}`;
    const dir = path.join(PROFILES_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const notes = shareItems(defaultConfigDir(), dir, shared);
    const used = new Set(this.accounts.map((a) => a.color));
    const color = (COLORS.find((c) => !used.has(c.hex)) ?? COLORS[this.accounts.length % COLORS.length]).hex;
    const account: Account = { id, label, configDir: dir, color, email: email || undefined };
    this.accounts.push(account);
    this.save();
    this.emitter.fire();
    return { account, notes };
  }

  remove(id: string): Account | undefined {
    const a = this.get(id);
    if (!a || id === DEFAULT_ID) return undefined;
    this.accounts = this.accounts.filter((x) => x.id !== id);
    this.save();
    this.emitter.fire();
    return a;
  }

  dispose(): void {
    this.watcher?.close();
    this.emitter.dispose();
  }
}

/**
 * Link folders (junctions on Windows, no admin rights needed) and copy files
 * from the default config folder into a new account's folder.
 */
function shareItems(fromDir: string, toDir: string, items: string[]): string[] {
  const notes: string[] = [];
  for (const item of items) {
    if (!item || /credentials/i.test(item) || item.includes('..')) continue;
    const src = path.join(fromDir, item);
    const dst = path.join(toDir, item);
    try {
      if (!fs.existsSync(src) || fs.existsSync(dst)) continue;
      if (fs.statSync(src).isDirectory()) {
        fs.symlinkSync(src, dst, 'junction');
        notes.push(`linked ${item}`);
      } else {
        fs.copyFileSync(src, dst);
        notes.push(`copied ${item}`);
      }
    } catch (e) {
      notes.push(`could not share ${item}: ${(e as Error).message}`);
    }
  }
  return notes;
}
