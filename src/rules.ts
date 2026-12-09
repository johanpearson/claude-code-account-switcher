import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * Folder rules: "anything under C:\repos\work opens with Team".
 * Kept in the user setting claudeAccounts.folderAccounts (machine scope:
 * paths belong to this machine, so Settings Sync leaves them alone).
 */
const KEY = 'folderAccounts';

export interface FolderRule {
  folder: string;
  accountId: string;
}

export function folderRules(): FolderRule[] {
  const raw = vscode.workspace.getConfiguration('claudeAccounts').get<Record<string, unknown>>(KEY) ?? {};
  return Object.entries(raw)
    .filter(([f, id]) => f && typeof id === 'string' && id)
    .map(([folder, id]) => ({ folder, accountId: id as string }));
}

function norm(p: string): string {
  let n = path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));
  if (process.platform === 'win32') n = n.toLowerCase();
  return n.replace(/[\\/]+$/, '');
}

/** The rule for the deepest folder that contains p, if any. */
export function ruleFor(p: string | undefined): FolderRule | undefined {
  if (!p) return undefined;
  const target = norm(p);
  let best: FolderRule | undefined;
  let bestLen = -1;
  for (const r of folderRules()) {
    const f = norm(r.folder);
    if ((target === f || target.startsWith(f + path.sep)) && f.length > bestLen) {
      best = r;
      bestLen = f.length;
    }
  }
  return best;
}

/** Set (or with accountId undefined, remove) the rule for a folder. */
export async function setFolderRule(folder: string, accountId: string | undefined): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('claudeAccounts');
  const next: Record<string, string> = {};
  for (const r of folderRules()) if (norm(r.folder) !== norm(folder)) next[r.folder] = r.accountId;
  if (accountId) next[folder] = accountId;
  await cfg.update(KEY, next, vscode.ConfigurationTarget.Global);
}

/** "~\repos\work" style, for display. */
export function shortPath(p: string): string {
  const home = os.homedir();
  return norm(p).startsWith(norm(home)) ? '~' + p.slice(home.length) : p;
}
