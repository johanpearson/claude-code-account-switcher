import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Account, envFor, ROOT } from './accounts';

export const CLAUDE_EXTENSION_ID = 'anthropic.claude-code';

/** The claude executable: the setting, the Claude Code extension's bundled one, or `claude` on PATH. */
export function claudeExecutable(): string {
  const configured = vscode.workspace.getConfiguration('claudeAccounts').get<string>('claudePath');
  if (configured) return configured;
  const ext = vscode.extensions.getExtension(CLAUDE_EXTENSION_ID);
  if (ext) {
    const bin = path.join(ext.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (fs.existsSync(bin)) return bin;
  }
  return 'claude';
}

/**
 * Run `claude auth status` for an account. Claude Code renews an expired access
 * token itself when it needs one, and writes the new one to the account's folder.
 */
export function authStatus(account: Account): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve) => {
    execFile(
      claudeExecutable(),
      ['auth', 'status', '--json'],
      { env: envFor(account), timeout: 30_000, windowsHide: true },
      (_err, stdout) => {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve(undefined);
        }
      },
    );
  });
}

const LOCK_STALE_MS = 60_000;

/**
 * Let Claude Code renew an account's sign-in, at most one window at a time.
 * Renewal replaces the stored refresh token; two windows renewing the same
 * account at once could leave one of them with a token that no longer works.
 * If another window is renewing, wait for it and use what it stored.
 */
export async function renewLogin(account: Account): Promise<void> {
  const lock = path.join(ROOT, `renew-${account.id}.lock`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
    } catch {
      let age = Infinity;
      try {
        age = Date.now() - fs.statSync(lock).mtimeMs;
      } catch {
        continue; // released just now: try again
      }
      if (age > LOCK_STALE_MS) {
        try {
          fs.unlinkSync(lock); // left by a window that crashed
        } catch {
          /* someone else removed it */
        }
        continue;
      }
      await waitUntilGone(lock, 35_000);
      return;
    }
    try {
      await authStatus(account);
    } finally {
      try {
        fs.unlinkSync(lock);
      } catch {
        /* gone */
      }
    }
    return;
  }
}

async function waitUntilGone(file: string, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && fs.existsSync(file)) await new Promise((r) => setTimeout(r, 500));
}

const SCRIPT_RE =/^sign-in-.+\.cmd$/i;

export function signInScriptOf(account: Account): string {
  return path.join(ROOT, `sign-in-${account.id}.cmd`);
}

/**
 * Delete sign-in scripts left behind when a sign-in terminal was closed before
 * the script could delete itself. A terminal VS Code restores later then finds
 * nothing to run, so it can't open the login page again.
 * olderThanMs keeps scripts that another window may be running right now.
 */
export function cleanUpSignInScripts(olderThanMs = 0): void {
  try {
    for (const name of fs.readdirSync(ROOT)) {
      if (!SCRIPT_RE.test(name)) continue;
      const p = path.join(ROOT, name);
      try {
        if (Date.now() - fs.statSync(p).mtimeMs >= olderThanMs) fs.unlinkSync(p);
      } catch {
        /* in use or already gone */
      }
    }
  } catch {
    /* no folder yet */
  }
}

/** Delete one account's sign-in script, after its terminal closed. */
export function removeSignInScript(account: Account): void {
  try {
    fs.unlinkSync(signInScriptOf(account));
  } catch {
    /* already gone */
  }
}

/** Open a terminal that signs this account in. */
export function signInTerminal(account: Account): vscode.Terminal {
  const exe = claudeExecutable();
  const args = ['auth', 'login'];
  if (account.email) args.push('--email', account.email);
  const dir = envFor(account).CLAUDE_CONFIG_DIR;
  // The window's terminal environment (environmentVariableCollection) is applied
  // after a terminal's own env, so set CLAUDE_CONFIG_DIR inside the command itself.
  let shellPath: string;
  let shellArgs: string[];
  if (process.platform === 'win32') {
    const script = signInScriptOf(account);
    const q = (s: string) => `"${s.replace(/"/g, '')}"`;
    fs.writeFileSync(
      script,
      [
        '@echo off',
        `set "CLAUDE_CONFIG_DIR=${dir ?? ''}"`,
        `echo Signing in Claude account "${account.label.replace(/["&|<>^%]/g, '')}"${dir ? ` (folder ${dir})` : ''}`,
        'echo Tip: the browser signs in with the claude.ai account it is logged in to. Use a private window if that is the wrong one.',
        'echo      If the email belongs to several organizations (for example a personal Pro and a Team), choose the right one on the login page.',
        `${q(exe)} ${args.map(q).join(' ')}`,
        'echo.',
        'pause',
        // Delete this script, so a terminal VS Code restores later can't start a sign-in again.
        '(goto) 2>nul & del "%~f0"',
        '',
      ].join('\r\n'),
    );
    shellPath = process.env.ComSpec || 'cmd.exe';
    shellArgs = ['/d', '/c', script];
  } else {
    shellPath = '/usr/bin/env';
    shellArgs = [...(dir ? [`CLAUDE_CONFIG_DIR=${dir}`] : ['-u', 'CLAUDE_CONFIG_DIR']), exe, ...args];
  }
  const term = vscode.window.createTerminal({
    name: `Claude sign-in: ${account.label}`,
    shellPath,
    shellArgs,
    // Never restore this terminal when VS Code starts: that would run the sign-in again.
    isTransient: true,
    iconPath: new vscode.ThemeIcon('account'),
  });
  term.show();
  return term;
}
