import * as vscode from 'vscode';
import { Account, AccountStore } from './accounts';
import { ago, bar, escapeMd, limitLine, pct } from './format';
import { maxPercent, orgLabel, sessionLimit, Snapshot, UsageService, weeklyLimit } from './usage';

export interface SwitchNote {
  fromLabel: string;
  at: number;
}

const ENABLED_COMMANDS = ['claudeAccounts.switch', 'claudeAccounts.newSessionWith', 'claudeAccounts.refresh', 'claudeAccounts.signIn'];

function cmd(id: string, args?: unknown[]): string {
  return `command:${id}${args ? `?${encodeURIComponent(JSON.stringify(args))}` : ''}`;
}

export class AccountStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('claudeAccounts.status', vscode.StatusBarAlignment.Left, 1000);

  constructor(
    private readonly store: AccountStore,
    private readonly usage: UsageService,
  ) {
    this.item.name = 'Claude Account';
    this.item.command = 'claudeAccounts.switch';
    this.item.show();
  }

  render(active: Account, note?: SwitchNote): void {
    const s = this.usage.get(active.id);
    const cfg = vscode.workspace.getConfiguration('claudeAccounts');
    const warnAt = cfg.get<number>('warnAtPercent', 80);
    const errorAt = cfg.get<number>('errorAtPercent', 95);

    let text = `$(account) ${active.label}`;
    if (s?.signedOut) text += ' · not signed in';
    else if (s?.limits.length) {
      const sess = sessionLimit(s);
      const week = weeklyLimit(s);
      if (sess) text += ` · 5h ${pct(sess.percent)}`;
      if (week) text += ` · wk ${pct(week.percent)}`;
    } else if (!s) text += ' · …';
    if (s?.error) text += ' $(warning)';
    this.item.text = text;

    const top = maxPercent(s);
    if (s?.signedOut || top >= errorAt) {
      this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      this.item.color = undefined;
    } else if (top >= warnAt) {
      this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      this.item.color = undefined;
    } else {
      this.item.backgroundColor = undefined;
      this.item.color = active.color;
    }
    this.item.tooltip = this.tooltip(active, note);
  }

  private tooltip(active: Account, note?: SwitchNote): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: ENABLED_COMMANDS };
    md.supportThemeIcons = true;
    const s = this.usage.get(active.id);
    md.appendMarkdown(`### $(account) ${escapeMd(active.label)}\n\n`);
    md.appendMarkdown(`New Claude sessions in this window use this account.  \n`);
    md.appendMarkdown(identityLine(s) + '\n\n');
    if (note) {
      md.appendMarkdown(
        `$(info) Switched from **${escapeMd(note.fromLabel)}** at ${new Date(note.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}. Sessions opened before then still use ${escapeMd(note.fromLabel)}.\n\n`,
      );
    }
    md.appendMarkdown('| | Account | Session (5h) | Weekly |\n|:-:|---|---|---|\n');
    for (const a of this.store.all()) {
      const u = this.usage.get(a.id);
      const isActive = a.id === active.id;
      const name = isActive ? `**${escapeMd(a.label)}**` : `[${escapeMd(a.label)}](${cmd('claudeAccounts.switch', [a.id])} "Use in this window")`;
      let sess: string;
      let week: string;
      if (u?.signedOut) {
        sess = `[Sign in](${cmd('claudeAccounts.signIn', [a.id])})`;
        week = '';
      } else {
        const sl = sessionLimit(u);
        const wl = weeklyLimit(u);
        sess = sl ? `${bar(sl.percent, 8)} ${escapeMd(limitLine(sl))}` : '–';
        week = wl ? `${bar(wl.percent, 8)} ${escapeMd(limitLine(wl))}` : '–';
      }
      md.appendMarkdown(`| ${isActive ? '$(arrow-right)' : ''} | ${name} | ${sess} | ${week} |\n`);
    }
    md.appendMarkdown('\n');
    const errs = this.store.all().filter((a) => this.usage.get(a.id)?.error);
    for (const a of errs) md.appendMarkdown(`$(warning) ${escapeMd(a.label)}: ${escapeMd(this.usage.get(a.id)!.error!)}  \n`);
    if (s?.at) md.appendMarkdown(`\nUpdated ${ago(s.at)}.  \n`);
    md.appendMarkdown(
      `\n[$(arrow-swap) Switch](${cmd('claudeAccounts.switch')}) · [$(add) New session with…](${cmd('claudeAccounts.newSessionWith')}) · [$(refresh) Refresh](${cmd('claudeAccounts.refresh')})`,
    );
    return md;
  }

  dispose(): void {
    this.item.dispose();
  }
}

export function identityLine(s: Snapshot | undefined): string {
  if (s?.signedOut) return '$(circle-slash) Not signed in';
  const id = s?.identity;
  if (!id) return '';
  return escapeMd([id.email, orgLabel(id)].filter(Boolean).join(' · '));
}
