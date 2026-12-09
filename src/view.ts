import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { Account, AccountStore, configDirOf, readModel } from './accounts';
import { ActivityService } from './activity';
import { ago, escapeHtml, pct, resetText, whenText } from './format';
import { historyOf } from './history';
import { shortPath } from './rules';
import { Limit, orgLabel, pace, sessionLimit, Snapshot, UsageService, weeklyLimit, windowMsOf } from './usage';

export type Action = 'use' | 'newSession' | 'signIn' | 'edit' | 'remove' | 'refresh' | 'add' | 'pick' | 'menu' | 'model' | 'folders' | 'scanActivity';

/** Why this window uses its account. */
export interface ActiveSource {
  kind: 'window' | 'pinned' | 'folder' | 'default';
  /** For 'folder': the rule's folder. */
  folder?: string;
}

/** One limit's window, for the trend chart. */
interface TrendData {
  label: string;
  start: number;
  reset: number;
  now: number;
  points: [number, number][];
  projected?: number;
  runsOutAt?: number;
}

const COLLAPSED_KEY = 'claudeAccounts.collapsedSections';

export class AccountsView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly id = 'claudeAccounts.view';
  private view?: vscode.WebviewView;
  private activeId = '';
  private source: ActiveSource = { kind: 'default' };

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: AccountStore,
    private readonly usage: UsageService,
    private readonly activity: ActivityService,
    /** Remembers collapsed sections, for every window. */
    private readonly memento: vscode.Memento,
    private readonly onAction: (action: Action, id?: string) => void,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
    view.webview.onDidReceiveMessage((m) => {
      if (m?.action === 'toggleSection' && typeof m.id === 'string') {
        // The panel already toggled it; just remember it for the next render.
        const set = new Set(this.collapsed());
        if (m.collapsed) set.add(m.id);
        else set.delete(m.id);
        void this.memento.update(COLLAPSED_KEY, [...set]);
        return;
      }
      if (m && typeof m.action === 'string') this.onAction(m.action as Action, typeof m.id === 'string' ? m.id : undefined);
    });
    view.onDidChangeVisibility(() => {
      if (!view.visible) return;
      this.render(this.activeId);
      void this.activity.refresh();
    });
    this.render(this.activeId);
    void this.activity.refresh();
  }

  private collapsed(): string[] {
    return this.memento.get<string[]>(COLLAPSED_KEY, []);
  }

  /** A collapsible section: header (click to fold) and body. */
  private section(id: string, title: string, body: string, right = ''): string {
    const closed = this.collapsed().includes(id);
    return `<div class="sec${closed ? ' closed' : ''}" data-sec="${id}">
      <div class="section" data-toggle="${id}" title="Click to ${closed ? 'show' : 'hide'}">
        <span class="stitle"><svg class="twisty" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>${title}</span>${right}</div>
      <div class="sbody">${body}</div></div>`;
  }

  get visible(): boolean {
    return !!this.view?.visible;
  }

  render(activeId: string, source?: ActiveSource): void {
    this.activeId = activeId;
    if (source) this.source = source;
    if (!this.view) return;
    const webview = this.view.webview;
    const nonce = crypto.randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'panel.js'));
    const active = this.store.get(activeId);
    const others = this.store.all().filter((a) => a.id !== activeId);
    this.view.description = active?.label;
    const data = JSON.stringify(this.chartData(active)).replace(/</g, '\\u003c');
    webview.html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource};">
<style>
  body { padding: 4px 8px 16px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
  body.vscode-light { --m-opus: #257de0; --m-sonnet: #f47230; --m-haiku: #00b894; --m-other: #8a8a8a; }
  body.vscode-dark, body.vscode-high-contrast { --m-opus: #338ced; --m-sonnet: #e76624; --m-haiku: #00a888; --m-other: #8a8a8a; }
  .muted { color: var(--vscode-descriptionForeground); }
  .card { border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.3)); border-left: 4px solid var(--c); border-radius: 4px;
    padding: 8px 10px; margin: 8px 0; background: var(--vscode-list-inactiveSelectionBackground); }
  .head { display: flex; align-items: center; gap: 6px; }
  .picker { display: inline-flex; align-items: center; gap: 7px; padding: 3px 6px 3px 7px; margin-left: -3px; border-radius: 4px;
    background: var(--vscode-dropdown-background, transparent); color: var(--vscode-dropdown-foreground, inherit);
    border: 1px solid var(--vscode-dropdown-border, rgba(128,128,128,.35)); }
  .picker:hover { border-color: var(--vscode-focusBorder); background: var(--vscode-dropdown-background, transparent); }
  .picker .name { font-weight: 600; font-size: 1.1em; }
  .picker svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.6; opacity: .85; }
  .badge { font-size: .7em; padding: 1px 6px; border-radius: 8px; background: var(--c); color: #111; font-weight: 600; margin-left: auto; }
  .who { color: var(--vscode-descriptionForeground); font-size: .9em; margin: 4px 0 6px; word-break: break-word; }
  .limit { margin: 6px 0; }
  .lrow { display: flex; justify-content: space-between; font-size: .9em; }
  .reset { color: var(--vscode-descriptionForeground); font-size: .85em; }
  .track { height: 6px; border-radius: 3px; background: var(--vscode-editorWidget-border, rgba(128,128,128,.3)); overflow: hidden; margin-top: 2px; }
  .fill { height: 100%; background: var(--c); border-radius: 3px; }
  .fill.warn { background: var(--vscode-editorWarning-foreground, #cca700); }
  .fill.err { background: var(--vscode-editorError-foreground, #f14c4c); }
  .pace { color: var(--vscode-descriptionForeground); font-size: .8em; font-style: italic; }
  .pace.hot { color: var(--vscode-editorWarning-foreground, #cca700); font-style: normal; }
  .meta { color: var(--vscode-descriptionForeground); font-size: .8em; margin-top: 2px; }
  .settings { display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: .85em; margin-top: 8px; padding-top: 6px;
    border-top: 1px solid var(--vscode-panel-border, rgba(128,128,128,.2)); }
  .link { background: transparent; color: var(--vscode-textLink-foreground); padding: 0; font-size: 1em; }
  .link:hover { background: transparent; text-decoration: underline; }
  .error { color: var(--vscode-errorForeground); font-size: .85em; margin-top: 4px; }
  .actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
  button { border: none; padding: 3px 8px; border-radius: 2px; cursor: pointer; font-size: .85em; font-family: inherit;
    background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.primary:hover { background: var(--vscode-button-hoverBackground); }
  .section { display: flex; align-items: center; justify-content: space-between; text-transform: uppercase; font-size: .75em;
    letter-spacing: .04em; color: var(--vscode-descriptionForeground); margin: 18px 0 6px; }
  .section .note { text-transform: none; letter-spacing: 0; }
  .section[data-toggle] { cursor: pointer; user-select: none; }
  .section[data-toggle]:hover .stitle { color: var(--vscode-foreground); }
  .stitle { display: inline-flex; align-items: center; gap: 4px; }
  .twisty { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.6; transform: rotate(90deg); transition: transform .12s; }
  .sec.closed .twisty { transform: none; }
  .sec.closed .sbody, .sec.closed .section > :not(.stitle) { display: none; }
  .other { display: grid; grid-template-columns: 8px minmax(48px, .7fr) 1fr 1fr auto auto; align-items: center; gap: 8px;
    padding: 5px 4px; border-radius: 3px; }
  .other:hover { background: var(--vscode-list-hoverBackground); }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; }
  .oname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oname .warn-icon { color: var(--vscode-editorWarning-foreground, #cca700); }
  .mini { font-size: .75em; color: var(--vscode-descriptionForeground); min-width: 0; }
  .mini .track { height: 4px; margin-top: 2px; }
  .mini.signin { grid-column: span 2; }
  .other button { padding: 2px 7px; }
  .add { width: 100%; margin-top: 10px; padding: 5px; }
  /* charts */
  .seg { display: inline-flex; border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.35)); border-radius: 3px; overflow: hidden; }
  .seg button { border-radius: 0; background: transparent; color: var(--vscode-descriptionForeground); padding: 1px 8px; text-transform: none; font-size: 1em; }
  .seg button.on { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  .chart { position: relative; }
  .chart svg { display: block; width: 100%; overflow: visible; }
  .chart text { fill: var(--vscode-descriptionForeground); font-size: 10px; font-family: var(--vscode-font-family); }
  .chart .grid { stroke: var(--vscode-editorWidget-border, rgba(128,128,128,.25)); stroke-width: 1; }
  .chart .limitline { stroke: var(--vscode-descriptionForeground); stroke-width: 1; stroke-dasharray: 3 3; opacity: .7; }
  .chart .nowline { stroke: var(--vscode-descriptionForeground); stroke-width: 1; opacity: .35; }
  .chart .cross { stroke: var(--vscode-foreground); stroke-width: 1; opacity: .4; }
  .tip { position: absolute; pointer-events: none; z-index: 2; padding: 4px 7px; border-radius: 3px; font-size: .8em; white-space: nowrap;
    background: var(--vscode-editorHoverWidget-background); color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
    border: 1px solid var(--vscode-editorHoverWidget-border, rgba(128,128,128,.4)); display: none; }
  .tip .sw, .legend .sw { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; }
  .tip .row { display: flex; justify-content: space-between; gap: 12px; }
  .legend { display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: .8em; margin: 0 0 4px; }
  .legend .val { color: var(--vscode-descriptionForeground); margin-left: 3px; }
  .caption { color: var(--vscode-descriptionForeground); font-size: .75em; margin-top: 4px; }
  .proj { display: grid; grid-template-columns: minmax(0, 1fr) 1.2fr 42px; gap: 8px; align-items: center; font-size: .85em; margin: 4px 0; }
  .proj .pname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .proj .ptrack { height: 6px; }
  /* Neutral on purpose: these count every model, so no model color. */
  .proj .pbar { height: 100%; border-radius: 3px; background: var(--vscode-descriptionForeground); opacity: .55; }
  .proj .pval { text-align: right; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
  .empty { color: var(--vscode-descriptionForeground); font-size: .85em; padding: 8px 0; }
</style></head>
<body>
${active ? this.activeCard(active) : ''}
${others.length ? this.section('others', 'Other accounts', others.map((a) => this.otherRow(a)).join('')) : ''}
${others.length ? '' : '<button class="add" data-action="add">+ Add account</button>'}
${this.chartSections(active)}
<script type="application/json" id="data">${data}</script>
<script nonce="${nonce}" src="${script}"></script>
</body></html>`;
  }

  /** This window's account, in full. */
  private activeCard(a: Account): string {
    const s = this.usage.get(a.id);
    const id = escapeHtml(a.id);
    const btn = (action: Action, label: string, primary = false, title = '') =>
      `<button class="${primary ? 'primary' : ''}" data-action="${action}" data-id="${id}" title="${escapeHtml(title)}">${label}</button>`;

    let body: string;
    if (s?.signedOut) {
      body = `<div class="who">Not signed in · ${escapeHtml(configDirOf(a))}</div>`;
    } else {
      body = `<div class="who">${escapeHtml(who(s))}</div>`;
      body += (s?.limits ?? []).map((l) => this.limit(l)).join('') || '<div class="meta">Fetching usage…</div>';
      if (s?.at) body += `<div class="meta">Updated ${escapeHtml(ago(s.at))}</div>`;
    }
    body += this.problems(a, s);
    const model = readModel(a);
    body += `<div class="settings">
      <span><span class="muted">Model</span> <button class="link" data-action="model" data-id="${id}" title="Default model for new sessions with this account">${escapeHtml(model ?? 'default')} ✎</button></span>
      <span><span class="muted">Via</span> <button class="link" data-action="folders" data-id="${id}" title="Why this window uses this account. Set accounts for folders here.">${escapeHtml(sourceText(this.source))} ✎</button></span>
    </div>`;

    const actions = [
      s?.signedOut ? btn('signIn', 'Sign in', true) : btn('newSession', 'New session', true, 'Open a new Claude session with this account'),
      btn('menu', '⋯', false, 'More: sign in again, model, rename, remove…'),
    ].join('');

    return `<div class="card" style="--c:${escapeHtml(a.color)}">
      <div class="head">
        <button class="picker" data-action="pick" title="Switch the account for this window">
          <span class="dot"></span><span class="name">${escapeHtml(a.label)}</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>
        </button>
        <span class="badge" title="New Claude sessions in this window use this account. Sessions already open keep theirs.">THIS WINDOW</span>
      </div>
      ${body}
      <div class="actions">${actions}</div>
    </div>`;
  }

  /** Another account: one line with mini meters. */
  private otherRow(a: Account): string {
    const s = this.usage.get(a.id);
    const id = escapeHtml(a.id);
    const problem = s?.error || (sameOrgAs(this.store, this.usage, a) ? 'Signed in to the same organization as another account' : '');
    const title = [who(s), problem].filter(Boolean).join('\n');
    let meters: string;
    let main: string;
    if (s?.signedOut) {
      meters = '<span class="mini signin">not signed in</span>';
      main = `<button class="primary" data-action="signIn" data-id="${id}">Sign in</button>`;
    } else {
      meters = this.mini('5h', sessionLimit(s)) + this.mini('wk', weeklyLimit(s));
      main = `<button data-action="use" data-id="${id}" title="Use this account for new sessions in this window">Use</button>`;
    }
    return `<div class="other" style="--c:${escapeHtml(a.color)}">
      <span class="dot"></span>
      <span class="oname" title="${escapeHtml(title)}">${escapeHtml(a.label)}${problem ? ' <span class="warn-icon">⚠</span>' : ''}</span>
      ${meters}
      ${main}
      <button data-action="menu" data-id="${id}" title="More">⋯</button>
    </div>`;
  }

  private mini(label: string, l: Limit | undefined): string {
    if (!l) return `<span class="mini">${label} –</span>`;
    const reset = resetText(l.resetsAt);
    return `<span class="mini" title="${escapeHtml(`${l.label}: ${pct(l.percent)}${reset ? `, ${reset}` : ''}`)}">${label} ${pct(l.percent)}
      <div class="track"><div class="fill ${this.level(l.percent)}" style="width:${clamp(l.percent)}%"></div></div></span>`;
  }

  private limit(l: Limit): string {
    return `<div class="limit">
      <div class="lrow"><span>${escapeHtml(l.label)}</span><span>${pct(l.percent)}</span></div>
      <div class="track"><div class="fill ${this.level(l.percent)}" style="width:${clamp(l.percent)}%"></div></div>
      <div class="reset">${escapeHtml(resetText(l.resetsAt))}</div>
      ${paceLine(l)}
    </div>`;
  }

  private chartSections(active: Account | undefined): string {
    const s = active ? this.usage.get(active.id) : undefined;
    const hasTrend = !!active && !s?.signedOut && !!(weeklyLimit(s)?.resetsAt || sessionLimit(s)?.resetsAt);
    const trend = hasTrend
      ? this.section(
          'trend',
          `${escapeHtml(active!.label)} usage`,
          `<div class="chart" id="trend" style="--c:${escapeHtml(active!.color)}"></div><div class="caption" id="trend-caption"></div>`,
          '<span class="seg"><button data-trend="weekly">Week</button><button data-trend="session">5h</button></span>',
        )
      : '';
    const act = this.activity.get();
    const scanning = this.activity.scanning;
    // The toolbar's refresh also reads the logs again; only show that it is busy.
    const note = scanning ? 'reading logs…' : '';
    const activity =
      this.section(
        'activity',
        `Activity · ${act?.days.length ?? 14} days`,
        `<div id="activity-legend" class="legend"></div>
        <div class="chart" id="activity">${act ? '' : `<div class="empty">${scanning ? 'Reading local session logs…' : 'No activity yet.'}</div>`}</div>
        <div class="caption">Output tokens per day from local session logs, all accounts together (they share session history).</div>`,
        `<span class="note">${note}</span>`,
      ) + this.section('projects', `Top projects · ${act?.projectDays ?? 7} days`, '<div id="projects"></div>');
    return trend + activity;
  }

  private chartData(active: Account | undefined): unknown {
    const s = active ? this.usage.get(active.id) : undefined;
    const trend = (l: Limit | undefined): TrendData | undefined => {
      if (!active || !l?.resetsAt || s?.signedOut) return undefined;
      const reset = Date.parse(l.resetsAt);
      const win = windowMsOf(l.kind);
      if (!Number.isFinite(reset) || !win) return undefined;
      const now = Date.now();
      const start = reset - win;
      const points = historyOf(active.id, l.kind, start, now);
      const last = points[points.length - 1];
      if (s?.at && s.at >= start && (!last || s.at > last[0])) points.push([s.at, l.percent]);
      const p = pace(l, now);
      return { label: l.label, start, reset, now, points, projected: p?.projected, runsOutAt: p?.runsOutAt };
    };
    return {
      trend: { weekly: trend(weeklyLimit(s)), session: trend(sessionLimit(s)) },
      activity: this.activity.get() ?? null,
    };
  }

  private problems(a: Account, s: Snapshot | undefined): string {
    let out = '';
    const twin = sameOrgAs(this.store, this.usage, a);
    if (twin) out += `<div class="error">Signed in to the same organization as "${escapeHtml(twin.label)}". Sign in again and choose the other organization on the login page.</div>`;
    if (s?.error) out += `<div class="error">${escapeHtml(s.error)}</div>`;
    return out;
  }

  private level(percent: number): string {
    const cfg = vscode.workspace.getConfiguration('claudeAccounts');
    return percent >= cfg.get<number>('errorAtPercent', 95) ? 'err' : percent >= cfg.get<number>('warnAtPercent', 80) ? 'warn' : '';
  }

  dispose(): void {
    this.view = undefined;
  }
}

function sourceText(src: ActiveSource): string {
  switch (src.kind) {
    case 'window':
      return 'chosen in this window';
    case 'pinned':
      return 'workspace pin';
    case 'folder':
      return `folder ${shortPath(src.folder ?? '')}`;
    default:
      return 'default account';
  }
}

function paceLine(l: Limit): string {
  const p = pace(l);
  if (!p) return '';
  if (p.runsOutAt) return `<div class="pace hot">At this pace it runs out ${escapeHtml(whenText(p.runsOutAt))}</div>`;
  return `<div class="pace">On pace for ~${Math.round(p.projected)}% at reset</div>`;
}

function clamp(p: number): number {
  return Math.min(100, Math.max(0, p));
}

/** Another account signed in to the same organization, which usually means the wrong one was chosen at sign-in. */
export function sameOrgAs(store: AccountStore, usage: UsageService, a: Account): Account | undefined {
  const org = usage.get(a.id)?.identity?.orgId;
  if (!org || usage.get(a.id)?.signedOut) return undefined;
  return store.all().find((b) => b.id !== a.id && !usage.get(b.id)?.signedOut && usage.get(b.id)?.identity?.orgId === org);
}

function who(s: Snapshot | undefined): string {
  const id = s?.identity;
  if (!id) return '';
  return [id.email, orgLabel(id)].filter(Boolean).join(' · ');
}
