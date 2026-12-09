import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Account, AccountStore, COLORS, configDirOf, DEFAULT_ID, envValueOf, readModel, ROOT, writeModel } from './accounts';
import { ActivityService } from './activity';
import { CLAUDE_EXTENSION_ID, cleanUpSignInScripts, removeSignInScript, signInTerminal } from './cli';
import { limitLine, pct, resetText } from './format';
import { folderRules, ruleFor, setFolderRule, shortPath } from './rules';
import { AccountStatusBar, identityLine, SwitchNote } from './statusBar';
import { maxPercent, orgLabel, sessionLimit, UsageService, weeklyLimit } from './usage';
import { Action, AccountsView, ActiveSource, sameOrgAs } from './view';

const STATE_KEY = 'claudeAccounts.activeAccount';
const ENV = 'CLAUDE_CONFIG_DIR';

let ctx: vscode.ExtensionContext;
let store: AccountStore;
let usage: UsageService;
let statusBar: AccountStatusBar;
let view: AccountsView;
let activity: ActivityService;
let activeId = DEFAULT_ID;
let activeSource: ActiveSource = { kind: 'default' };
const WARNED_KEY = 'claudeAccounts.warnedLimits';
let switchNote: SwitchNote | undefined;

export function activate(context: vscode.ExtensionContext): void {
  ctx = context;
  store = new AccountStore();
  usage = new UsageService(store);
  // Sign-in scripts left by terminals closed early. Keep fresh ones: another window may be signing in right now.
  cleanUpSignInScripts(15 * 60_000);

  // Do this first: Claude Code reads CLAUDE_CONFIG_DIR from this process's
  // environment each time it starts a session, and it activates after us.
  ({ id: activeId, source: activeSource } = resolveAccount());
  applyEnvironment(active());

  statusBar = new AccountStatusBar(store, usage);
  activity = new ActivityService(store, context.asAbsolutePath(path.join('out', 'activityWorker.js')));
  view = new AccountsView(context.extensionUri, store, usage, activity, context.globalState, onViewAction);
  // Session logs change all the time; read them again now and then, only while the panel is open.
  const activityTimer = setInterval(() => view.visible && void activity.refresh(), 10 * 60_000);
  context.subscriptions.push(
    store,
    usage,
    statusBar,
    view,
    activity,
    { dispose: () => clearInterval(activityTimer) },
    activity.onDidChange(() => render()),
    vscode.window.registerWebviewViewProvider(AccountsView.id, view),
    store.onDidChange(() => {
      if (!store.get(activeId)) setActive(initialAccountId(), false);
      render();
      void usage.refreshAll(false);
    }),
    usage.onDidChange(() => {
      render();
      warnSameOrg();
      checkNearLimit();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeAccounts.refreshIntervalMinutes')) usage.start();
      const rulesChanged = e.affectsConfiguration('claudeAccounts.defaultAccount') || e.affectsConfiguration('claudeAccounts.folderAccounts');
      if (rulesChanged && !ctx.workspaceState.get(STATE_KEY)) {
        // This window has no choice of its own, so it follows the new default or folder rule.
        const next = initialAccountId();
        if (next !== activeId) {
          setActive(next, false);
          void vscode.window.showInformationMessage(`New Claude sessions in this window now use "${active().label}" (${describeSource(activeSource)}).`);
        }
      }
      if (e.affectsConfiguration('claudeAccounts')) render();
      if (e.affectsConfiguration('claudeCode.environmentVariables')) checkConflicts();
    }),
    vscode.window.onDidChangeWindowState((s) => s.focused && void usage.refreshAll(false)),
    vscode.commands.registerCommand('claudeAccounts.switch', (id?: string) => cmdSwitch(id)),
    vscode.commands.registerCommand('claudeAccounts.newSessionWith', (id?: string) => cmdNewSession(id)),
    vscode.commands.registerCommand('claudeAccounts.add', cmdAdd),
    vscode.commands.registerCommand('claudeAccounts.signIn', (id?: string) => cmdSignIn(id)),
    vscode.commands.registerCommand('claudeAccounts.edit', (id?: string) => cmdEdit(id)),
    vscode.commands.registerCommand('claudeAccounts.remove', (id?: string) => cmdRemove(id)),
    vscode.commands.registerCommand('claudeAccounts.refresh', () => Promise.all([usage.refreshAll(true), activity.refresh(true)])),
    vscode.commands.registerCommand('claudeAccounts.pinToWorkspace', cmdPin),
    vscode.commands.registerCommand('claudeAccounts.setModel', (id?: string) => cmdSetModel(id)),
    vscode.commands.registerCommand('claudeAccounts.setFolderAccount', () => cmdSetFolderAccount()),
    vscode.commands.registerCommand('claudeAccounts.folderRules', () => cmdFolderRules()),
    vscode.commands.registerCommand('claudeAccounts.openFolder', () => vscode.env.openExternal(vscode.Uri.file(ROOT))),
    vscode.window.onDidCloseTerminal((t) => {
      // After a sign-in terminal closes, show the new login right away, and delete
      // its script so a terminal VS Code restores later has nothing to run.
      if (!t.name.startsWith('Claude sign-in: ')) return;
      const label = t.name.slice('Claude sign-in: '.length);
      const a = store.all().find((x) => x.label === label);
      if (a) removeSignInScript(a);
      else cleanUpSignInScripts();
      void usage.refreshAll(true);
    }),
  );

  render();
  usage.start();
  checkConflicts();
  warnUnsupportedPlatform();
  if (!vscode.extensions.getExtension(CLAUDE_EXTENSION_ID)) {
    void vscode.window.showWarningMessage('Claude Accounts: the Claude Code extension is not installed. Accounts still apply to `claude` in the terminal.');
  }
}

export function deactivate(): void {}

function active(): Account {
  return store.get(activeId) ?? store.get(DEFAULT_ID)!;
}

function initialAccountId(): string {
  return resolveAccount().id;
}

/**
 * Which account this window uses, first match wins:
 * the window's own choice, a workspace pin, the folder rule for the deepest
 * folder containing the workspace, the user's default, the built-in default.
 */
function resolveAccount(): { id: string; source: ActiveSource } {
  const fromWindow = ctx.workspaceState.get<string>(STATE_KEY);
  if (fromWindow && store.get(fromWindow)) return { id: fromWindow, source: { kind: 'window' } };
  return accountWithoutWindowChoice();
}

function accountWithoutWindowChoice(): { id: string; source: ActiveSource } {
  const insp = vscode.workspace.getConfiguration('claudeAccounts').inspect<string>('defaultAccount');
  const pinned = insp?.workspaceFolderValue ?? insp?.workspaceValue;
  if (pinned && store.get(pinned)) return { id: pinned, source: { kind: 'pinned' } };
  const rule = ruleFor(workspacePath());
  if (rule && store.get(rule.accountId)) return { id: rule.accountId, source: { kind: 'folder', folder: rule.folder } };
  const global = insp?.globalValue;
  if (global && store.get(global)) return { id: global, source: { kind: 'default' } };
  return { id: DEFAULT_ID, source: { kind: 'default' } };
}

function workspacePath(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function describeSource(src: ActiveSource): string {
  switch (src.kind) {
    case 'window':
      return 'chosen in this window';
    case 'pinned':
      return 'pinned to this workspace';
    case 'folder':
      return `folder rule for ${shortPath(src.folder ?? '')}`;
    default:
      return 'the default account';
  }
}

/** Point Claude Code (panel sessions and terminals of this window) at the account's config folder. */
function applyEnvironment(a: Account): void {
  const dir = envValueOf(a);
  if (dir) process.env[ENV] = dir;
  else delete process.env[ENV];

  const coll = ctx.environmentVariableCollection;
  coll.description = `Claude account: ${a.label}`;
  if (dir) coll.replace(ENV, dir);
  else coll.delete(ENV);
}

/** persist: remember it as this window's own choice, which then wins over claudeAccounts.defaultAccount. */
function setActive(id: string, persist = true): void {
  const prev = active();
  activeId = store.get(id) ? id : DEFAULT_ID;
  if (persist) {
    // Choosing what the folder rules would pick anyway is no choice of its own:
    // the window keeps following the rules.
    const follows = accountWithoutWindowChoice().id === activeId;
    void ctx.workspaceState.update(STATE_KEY, follows ? undefined : activeId);
  }
  activeSource = resolveAccount().id === activeId ? resolveAccount().source : { kind: 'window' };
  applyEnvironment(active());
  if (prev.id !== activeId) switchNote = { fromLabel: prev.label, at: Date.now() };
  render();
}

function render(): void {
  statusBar.render(active(), switchNote);
  view.render(activeId, activeSource);
}

// ---------- commands ----------

interface AccountPick extends vscode.QuickPickItem {
  account?: Account;
  add?: boolean;
}

async function pickAccount(title: string, opts: { allowAdd?: boolean } = {}): Promise<Account | undefined> {
  const items: AccountPick[] = store.all().map((a) => {
    const s = usage.get(a.id);
    const current = a.id === activeId;
    return {
      account: a,
      label: `${current ? '$(check)' : '$(account)'} ${a.label}`,
      description: [s?.signedOut ? 'not signed in' : identityLine(s).replace(/\\/g, ''), current ? '(this window)' : ''].filter(Boolean).join('  '),
      detail: s?.signedOut ? undefined : `Session ${limitLine(sessionLimit(s))}    Weekly ${limitLine(weeklyLimit(s))}`,
    };
  });
  if (opts.allowAdd) items.push({ label: '$(person-add) Add account…', add: true, alwaysShow: true });
  const pick = await vscode.window.showQuickPick(items, { title, matchOnDescription: true, matchOnDetail: true });
  if (pick?.add) return cmdAdd();
  return pick?.account;
}

async function cmdSwitch(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Claude account for this window', { allowAdd: true });
  if (!a) return;
  if (a.id === activeId) return;
  setActive(a.id);
  if (usage.get(a.id)?.signedOut) {
    const choice = await vscode.window.showWarningMessage(`Claude account "${a.label}" is not signed in yet.`, 'Sign in');
    if (choice) cmdSignIn(a.id);
    return;
  }
  await afterSwitch(a);
}

async function afterSwitch(a: Account): Promise<void> {
  const mode = vscode.workspace.getConfiguration('claudeAccounts').get<string>('afterSwitch', 'ask');
  if (mode === 'newSession') return openClaudeSession();
  if (mode === 'reloadWindow') return void vscode.commands.executeCommand('workbench.action.reloadWindow');
  if (mode === 'nothing') return;
  const choice = await vscode.window.showInformationMessage(
    `New Claude sessions in this window now use "${a.label}". Sessions already open keep their account.`,
    'New Session',
    'Reload Window',
  );
  if (choice === 'New Session') await openClaudeSession();
  if (choice === 'Reload Window') await vscode.commands.executeCommand('workbench.action.reloadWindow');
}

async function openClaudeSession(): Promise<void> {
  try {
    await vscode.commands.executeCommand('claude-vscode.editor.open');
  } catch {
    void vscode.window.showWarningMessage('Could not open a Claude Code session. Is the Claude Code extension installed and enabled?');
  }
}

async function cmdNewSession(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Open a new Claude session with account');
  if (!a) return;
  if (usage.get(a.id)?.signedOut) {
    const choice = await vscode.window.showWarningMessage(`Claude account "${a.label}" is not signed in yet.`, 'Sign in');
    if (choice) cmdSignIn(a.id);
    return;
  }
  setActive(a.id);
  await openClaudeSession();
}

async function cmdAdd(): Promise<Account | undefined> {
  const label = await vscode.window.showInputBox({
    title: 'Add Claude account (1/2)',
    prompt: 'A short name shown in the status bar',
    placeHolder: 'Work, Private, Team …',
    validateInput: (v) => (!v.trim() ? 'Enter a name' : store.all().some((a) => a.label.toLowerCase() === v.trim().toLowerCase()) ? 'That name is taken' : undefined),
  });
  if (!label) return undefined;
  const email = await vscode.window.showInputBox({
    title: 'Add Claude account (2/2)',
    prompt: 'Email of the claude.ai login, filled in on the sign-in page (optional)',
    placeHolder: 'you@example.com',
  });
  if (email === undefined) return undefined;
  const shared = vscode.workspace.getConfiguration('claudeAccounts').get<string[]>('sharedItems', []);
  const { account, notes } = store.create(label.trim(), email.trim(), shared);
  const problems = notes.filter((n) => n.startsWith('could not'));
  if (problems.length) void vscode.window.showWarningMessage(`Claude account "${account.label}": ${problems.join('; ')}`);
  const choice = await vscode.window.showInformationMessage(
    `Added Claude account "${account.label}". Sign it in now? The browser signs in with the claude.ai account it is logged in to (use a private window if that is the wrong one). If the email belongs to several organizations, for example a personal Pro and a Team, choose the one for this account on the login page.`,
    'Sign in',
    'Later',
  );
  if (choice === 'Sign in') cmdSignIn(account.id);
  return account;
}

async function cmdSignIn(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Sign in Claude account');
  if (!a) return;
  signInTerminal(a);
}

async function cmdEdit(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Edit Claude account');
  if (!a) return;
  const what = await vscode.window.showQuickPick(
    [
      { label: '$(edit) Rename', key: 'name' },
      { label: '$(symbol-color) Color', key: 'color' },
      { label: '$(mail) Sign-in email', key: 'email' },
      { label: '$(folder) Show config folder', key: 'folder' },
    ],
    { title: `Edit "${a.label}"` },
  );
  if (!what) return;
  if (what.key === 'name') {
    const label = await vscode.window.showInputBox({ value: a.label, prompt: 'New name' });
    if (label?.trim()) store.update(a.id, { label: label.trim() });
  } else if (what.key === 'color') {
    const c = await vscode.window.showQuickPick(
      COLORS.map((c) => ({ label: `${c.hex === a.color ? '$(check)' : '$(circle-filled)'} ${c.name}`, description: c.hex, hex: c.hex })),
      { title: `Color for "${a.label}"` },
    );
    if (c) store.update(a.id, { color: c.hex });
  } else if (what.key === 'email') {
    const email = await vscode.window.showInputBox({ value: a.email ?? '', prompt: 'Email filled in on the sign-in page (empty for none)' });
    if (email !== undefined) store.update(a.id, { email: email.trim() || undefined });
  } else {
    void vscode.env.openExternal(vscode.Uri.file(configDirOf(a)));
  }
}

async function cmdRemove(id?: string): Promise<void> {
  const candidates = store.all().filter((a) => a.id !== DEFAULT_ID);
  if (!candidates.length) return void vscode.window.showInformationMessage('Only the default account exists; it cannot be removed.');
  const a = id ? store.get(id) : await pickAccount('Remove Claude account');
  if (!a) return;
  if (a.id === DEFAULT_ID) return void vscode.window.showInformationMessage('The default account cannot be removed.');
  const choice = await vscode.window.showWarningMessage(
    `Remove Claude account "${a.label}"?`,
    { modal: true, detail: `Its folder ${configDirOf(a)} holds its sign-in. You can keep the folder (add the account again later) or move it to the trash. Shared folders such as session history are not touched.` },
    'Remove, keep folder',
    'Remove and trash folder',
  );
  if (!choice) return;
  if (a.id === activeId) setActive(DEFAULT_ID);
  store.remove(a.id);
  usage.forget(a.id);
  if (choice === 'Remove and trash folder' && a.configDir) await trashFolder(a.configDir);
}

/** Unlink shared junctions first, so trashing the folder never touches what they point to. */
async function trashFolder(dir: string): Promise<void> {
  try {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p);
    }
    await vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true });
  } catch (e) {
    void vscode.window.showWarningMessage(`Could not trash ${dir}: ${(e as Error).message}`);
  }
}

async function cmdPin(): Promise<void> {
  if (!vscode.workspace.workspaceFolders?.length) {
    return void vscode.window.showInformationMessage('Open a folder or workspace first; the account is saved in its settings.');
  }
  await vscode.workspace.getConfiguration('claudeAccounts').update('defaultAccount', activeId, vscode.ConfigurationTarget.Workspace);
  void vscode.window.showInformationMessage(`This workspace now opens with Claude account "${active().label}".`);
}

const MODELS: { value: string | undefined; label: string; detail: string }[] = [
  { value: undefined, label: 'Claude Code default', detail: 'No model set; Claude Code picks the default for the plan' },
  { value: 'opus', label: 'opus', detail: 'Latest Opus' },
  { value: 'sonnet', label: 'sonnet', detail: 'Latest Sonnet' },
  { value: 'haiku', label: 'haiku', detail: 'Latest Haiku' },
  { value: 'opusplan', label: 'opusplan', detail: 'Opus in plan mode, Sonnet otherwise' },
];

async function cmdSetModel(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Default model for account');
  if (!a) return;
  const current = readModel(a);
  const items: (vscode.QuickPickItem & { value?: string; other?: boolean })[] = MODELS.map((m) => ({
    label: `${m.value === current ? '$(check)' : '$(blank)'} ${m.label}`,
    detail: m.detail,
    value: m.value,
  }));
  if (current && !MODELS.some((m) => m.value === current)) items.push({ label: `$(check) ${current}`, detail: 'Current, set by hand', value: current });
  items.push({ label: '$(edit) Other model name or ID…', other: true, alwaysShow: true });
  const pick = await vscode.window.showQuickPick(items, {
    title: `Default model for "${a.label}"`,
    placeHolder: 'Used by new sessions with this account. A model chosen inside a session still wins for that session.',
  });
  if (!pick) return;
  let value = pick.value;
  if (pick.other) {
    const typed = await vscode.window.showInputBox({ title: `Model for "${a.label}"`, value: current ?? '', prompt: 'An alias (opus, sonnet, haiku) or a full model ID' });
    if (typed === undefined) return;
    value = typed.trim() || undefined;
  }
  try {
    writeModel(a, value);
  } catch (e) {
    return void vscode.window.showErrorMessage(`Could not update ${path.join(configDirOf(a), 'settings.json')}: ${(e as Error).message}`);
  }
  render();
}

/** Everything else you can do with an account, in one menu. */
async function cmdMenu(id?: string): Promise<void> {
  const a = id ? store.get(id) : await pickAccount('Claude account');
  if (!a) return;
  const s = usage.get(a.id);
  const isActive = a.id === activeId;
  const items: (vscode.QuickPickItem & { run?: () => unknown })[] = [
    ...(isActive ? [] : [{ label: '$(arrow-swap) Use in this window', run: () => cmdSwitch(a.id) }]),
    ...(s?.signedOut ? [] : [{ label: '$(add) New session with this account', run: () => cmdNewSession(a.id) }]),
    { label: s?.signedOut ? '$(sign-in) Sign in' : '$(sign-in) Sign in again', detail: s?.signedOut ? undefined : 'Renew the login, or sign in with another login', run: () => cmdSignIn(a.id) },
    { label: '$(sparkle) Default model…', description: readModel(a) ?? 'Claude Code default', run: () => cmdSetModel(a.id) },
    { label: '$(refresh) Refresh usage', run: () => usage.refresh(a, true) },
    { label: '$(edit) Rename, color, email…', run: () => cmdEdit(a.id) },
    ...(isActive ? [{ label: '$(pin) Pin to this workspace', detail: 'This workspace always opens with this account', run: cmdPin }] : []),
    ...(a.id === DEFAULT_ID ? [] : [{ label: '$(trash) Remove account…', run: () => cmdRemove(a.id) }]),
  ];
  const pick = await vscode.window.showQuickPick(items, { title: a.label });
  await pick?.run?.();
}

function onViewAction(action: Action, id?: string): void {
  switch (action) {
    case 'pick':
      void cmdSwitch();
      break;
    case 'menu':
      void cmdMenu(id);
      break;
    case 'model':
      void cmdSetModel(id);
      break;
    case 'folders':
      void cmdFolderRules();
      break;
    case 'scanActivity':
      void activity.refresh(true);
      break;
    case 'use':
      void cmdSwitch(id);
      break;
    case 'newSession':
      void cmdNewSession(id);
      break;
    case 'signIn':
      void cmdSignIn(id);
      break;
    case 'edit':
      void cmdEdit(id);
      break;
    case 'remove':
      void cmdRemove(id);
      break;
    case 'refresh': {
      const a = id ? store.get(id) : undefined;
      void (a ? usage.refresh(a, true) : usage.refreshAll(true));
      break;
    }
    case 'add':
      void cmdAdd();
      break;
  }
}

const warnedSameOrg = new Set<string>();

/**
 * One email can belong to several organizations (a personal Pro and a Team seat).
 * If two accounts are signed in to the same one, the wrong organization was chosen at sign-in.
 */
function warnSameOrg(): void {
  if (!vscode.window.state.focused) return;
  for (const a of store.all()) {
    const twin = sameOrgAs(store, usage, a);
    if (!twin) continue;
    const key = [a.id, twin.id].sort().join('|') + '|' + usage.get(a.id)?.identity?.orgId;
    if (warnedSameOrg.has(key)) continue;
    warnedSameOrg.add(key);
    // Suggest re-signing the account that was added last.
    const redo = store.all().indexOf(a) > store.all().indexOf(twin) ? a : twin;
    const keep = redo === a ? twin : a;
    void vscode.window
      .showWarningMessage(
        `Claude accounts "${keep.label}" and "${redo.label}" are signed in to the same organization (${orgLabel(usage.get(a.id)?.identity) || 'same plan'}). Sign "${redo.label}" in again and choose the other organization on the login page.`,
        `Sign in "${redo.label}" again`,
      )
      .then((c) => c && cmdSignIn(redo.id));
  }
}

/** A CLAUDE_CONFIG_DIR in claudeCode.environmentVariables wins over this extension. */
function checkConflicts(): void {
  const vars = vscode.workspace.getConfiguration('claudeCode').get<unknown>('environmentVariables');
  const list = Array.isArray(vars) ? vars : vars && typeof vars === 'object' ? Object.entries(vars).map(([name]) => ({ name })) : [];
  if (list.some((v: any) => typeof v?.name === 'string' && v.name.toUpperCase() === ENV)) {
    void vscode.window
      .showWarningMessage(
        'Claude Accounts: "claudeCode.environmentVariables" sets CLAUDE_CONFIG_DIR, which overrides the account chosen here. Remove it to switch accounts per window.',
        'Open Settings',
      )
      .then((c) => c && vscode.commands.executeCommand('workbench.action.openSettingsJson'));
  }
}

// ---------- folder rules ----------

function parentOfWorkspace(): vscode.Uri | undefined {
  const p = workspacePath();
  return p ? vscode.Uri.file(path.dirname(p)) : undefined;
}

async function cmdSetFolderAccount(folder?: string): Promise<void> {
  if (!folder) {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: parentOfWorkspace(),
      title: 'Folder whose workspaces (and everything under it) open with one Claude account',
      openLabel: 'Choose folder',
    });
    folder = picked?.[0]?.fsPath;
  }
  if (!folder) return;
  const a = await pickAccount(`Account for ${shortPath(folder)}`);
  if (!a) return;
  await setFolderRule(folder, a.id);
  const ws = workspacePath();
  const covers = ruleFor(ws)?.accountId === a.id && ws !== undefined;
  if (covers && activeSource.kind === 'window' && activeId !== a.id) {
    const c = await vscode.window.showInformationMessage(
      `${shortPath(folder)} now opens with "${a.label}". This window has its own choice ("${active().label}"). Use "${a.label}" here too?`,
      `Use "${a.label}"`,
    );
    if (c) await followRules();
  } else {
    void vscode.window.showInformationMessage(`Workspaces under ${shortPath(folder)} now open with Claude account "${a.label}".`);
  }
}

/** Forget this window's own choice and use what the pin or folder rules say. */
async function followRules(): Promise<void> {
  await ctx.workspaceState.update(STATE_KEY, undefined);
  const next = accountWithoutWindowChoice();
  const changed = next.id !== activeId;
  setActive(next.id, false);
  if (changed && !usage.get(next.id)?.signedOut) await afterSwitch(active());
}

async function cmdFolderRules(): Promise<void> {
  type Item = vscode.QuickPickItem & { run?: () => unknown };
  const label = (id: string) => store.get(id)?.label ?? `${id} (removed)`;
  const fallback = accountWithoutWindowChoice();
  const insp = vscode.workspace.getConfiguration('claudeAccounts').inspect<string>('defaultAccount');
  const pinned = insp?.workspaceFolderValue ?? insp?.workspaceValue;
  const ws = workspacePath();
  const items: Item[] = [
    { label: `This window uses "${active().label}"`, kind: vscode.QuickPickItemKind.Separator },
    ...(activeSource.kind === 'window'
      ? [{ label: `$(discard) Follow the rules again: "${label(fallback.id)}"`, detail: `Drop this window's own choice; ${describeSource(fallback.source)}`, run: followRules }]
      : []),
    { label: '$(new-folder) Set account for a folder…', detail: 'Workspaces in that folder, and in folders under it, open with the account', run: () => cmdSetFolderAccount() },
    ...(ws ? [{ label: `$(folder) Set account for ${shortPath(path.dirname(ws))}…`, detail: 'The folder this workspace is in', run: () => cmdSetFolderAccount(path.dirname(ws)) }] : []),
    pinned
      ? { label: `$(pinned) Unpin this workspace (pinned to "${label(pinned)}")`, run: unpin }
      : { label: `$(pin) Pin this workspace to "${active().label}"`, detail: 'Saved in the workspace settings; wins over folder rules', run: cmdPin },
  ];
  const rules = folderRules().sort((x, y) => x.folder.localeCompare(y.folder));
  if (rules.length) {
    items.push({ label: 'Folder rules', kind: vscode.QuickPickItemKind.Separator });
    for (const r of rules) {
      const here = ws !== undefined && ruleFor(ws)?.folder === r.folder;
      items.push({ label: `$(folder) ${shortPath(r.folder)}`, description: `→ ${label(r.accountId)}${here ? '  (applies here)' : ''}`, run: () => editRule(r.folder) });
    }
  }
  const pick = await vscode.window.showQuickPick(items, { title: 'Which account a window opens with' });
  await pick?.run?.();
}

async function editRule(folder: string): Promise<void> {
  const c = await vscode.window.showQuickPick(
    [
      { label: '$(arrow-swap) Change account…', key: 'change' },
      { label: '$(trash) Remove rule', key: 'remove' },
    ],
    { title: shortPath(folder) },
  );
  if (c?.key === 'change') await cmdSetFolderAccount(folder);
  if (c?.key === 'remove') await setFolderRule(folder, undefined);
}

async function unpin(): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('claudeAccounts');
  await cfg.update('defaultAccount', undefined, vscode.ConfigurationTarget.Workspace);
}

// ---------- near-limit warning ----------

/** Warn once per limit, level and reset when this window's account gets close to a limit, and offer the account with most room. */
function checkNearLimit(): void {
  const cfg = vscode.workspace.getConfiguration('claudeAccounts');
  if (!vscode.window.state.focused || !cfg.get<boolean>('notifyNearLimit', true)) return;
  const warnAt = cfg.get<number>('warnAtPercent', 80);
  const errorAt = cfg.get<number>('errorAtPercent', 95);
  const a = active();
  const s = usage.get(a.id);
  if (!s || s.signedOut) return;
  for (const l of [sessionLimit(s), weeklyLimit(s)]) {
    if (!l) continue;
    const level = l.percent >= errorAt ? errorAt : l.percent >= warnAt ? warnAt : 0;
    if (!level) continue;
    const key = `${a.id}|${l.kind}|${level}|${l.resetsAt ?? ''}`;
    // globalState is shared by all windows, so only one of them warns.
    const seen = ctx.globalState.get<string[]>(WARNED_KEY, []);
    if (seen.includes(key)) continue;
    void ctx.globalState.update(WARNED_KEY, [...seen, key].slice(-50));
    const alt = roomiestOther(a.id, warnAt);
    const reset = resetText(l.resetsAt);
    const msg = `Claude account "${a.label}": ${l.label} usage is at ${pct(l.percent)}${reset ? `, ${reset}` : ''}.${alt ? '' : ' No other account has much room left.'}`;
    const switchTo = alt ? `Switch to "${alt.label}" (${pct(maxPercent(usage.get(alt.id)))} used)` : undefined;
    const show = level >= errorAt ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    void show(msg, ...(switchTo ? [switchTo] : [])).then((c) => {
      if (c && alt) void cmdSwitch(alt.id);
    });
    return; // one at a time
  }
}

/** The signed-in account, other than this one, with the most room under its tightest limit. */
function roomiestOther(exceptId: string, below: number): Account | undefined {
  return store
    .all()
    .filter((b) => {
      const u = usage.get(b.id);
      return b.id !== exceptId && u && !u.signedOut && !u.error && u.limits.length && maxPercent(u) < below;
    })
    .sort((x, y) => maxPercent(usage.get(x.id)) - maxPercent(usage.get(y.id)))[0];
}

/**
 * On macOS Claude Code keeps its sign-in in the Keychain, not in a file, so
 * usage can't be read there. Switching accounts may still work. Say so once.
 */
function warnUnsupportedPlatform(): void {
  if (process.platform !== 'darwin' || ctx.globalState.get('claudeAccounts.macNoticeShown')) return;
  void ctx.globalState.update('claudeAccounts.macNoticeShown', true);
  void vscode.window.showWarningMessage(
    'Account Switcher for Claude Code supports Windows and Linux. On macOS, Claude Code stores sign-ins in the Keychain, so usage numbers are not available and switching is untested.',
  );
}
