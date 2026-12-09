// Renders the accounts panel with made-up sample data to docs/demo.html, for
// README screenshots. Run `npm run compile` first, then:
//   node scripts/render-demo.js
// and screenshot docs/demo.html at 400 px wide (for example with a headless
// browser: --headless --window-size=400,900 --screenshot=docs/images/panel.png).
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const root = path.join(__dirname, '..');
// Sample home folder, so nothing from your own accounts is read.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-account-switcher-demo-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
delete process.env.CLAUDE_CONFIG_DIR;
process.env.NODE_PATH = path.join(root, 'test', 'stubs');
Module._initPaths();

const H = 3600_000;
const D = 24 * H;
const now = Date.now();
const iso = (t) => new Date(t).toISOString();

const accounts = [
  { id: 'work', label: 'Work', color: '#B48EF0', configDir: path.join(home, 'work') },
  { id: 'personal', label: 'Personal', color: '#E8875B', configDir: path.join(home, 'personal') },
  { id: 'side', label: 'Side project', color: '#3FC1C0', configDir: path.join(home, 'side') },
];
for (const a of accounts) fs.mkdirSync(a.configDir, { recursive: true });
fs.writeFileSync(path.join(accounts[0].configDir, 'settings.json'), JSON.stringify({ model: 'opus' }));

const weekReset = now + 3 * D;
const snapshot = (session, sessionLeftH, weekly, identity) => ({
  at: now - 60_000,
  limits: [
    { kind: 'session', label: 'Session (5h)', percent: session, resetsAt: iso(now + sessionLeftH * H) },
    { kind: 'weekly_all', label: 'Weekly', percent: weekly, resetsAt: iso(weekReset) },
  ],
  identity,
});
const usage = {
  work: snapshot(34, 2.2, 52, { email: 'you@company.example', orgType: 'claude_team', orgName: 'Acme', subscriptionStatus: 'active' }),
  personal: snapshot(8, 4.1, 21, { email: 'you@example.com', orgType: 'claude_pro', subscriptionStatus: 'active' }),
  side: snapshot(0, 5, 3, { email: 'you+side@example.com', orgType: 'claude_max', subscriptionStatus: 'active' }),
};

// A week of readings for the trend chart.
const { ROOT } = require(path.join(root, 'out', 'accounts'));
fs.mkdirSync(ROOT, { recursive: true });
const start = weekReset - 7 * D;
const readings = [[0.2, 3], [0.6, 9], [1.1, 16], [1.5, 22], [2.2, 30], [2.6, 37], [3.3, 44], [3.7, 49], [3.95, 51]];
fs.writeFileSync(
  path.join(ROOT, 'usage-history.json'),
  JSON.stringify({ work: { weekly_all: readings.map(([d, p]) => [start + d * D, p]) } }),
);

// Two weeks of activity.
const day = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const pattern = [
  [120, 310, 0], [260, 180, 12], [0, 0, 0], [0, 0, 0], [410, 220, 0], [380, 90, 25], [150, 420, 0],
  [90, 510, 18], [330, 260, 0], [0, 0, 0], [0, 0, 0], [460, 300, 30], [520, 180, 0], [210, 140, 9],
];
const activity = {
  at: now - 2 * 60_000,
  days: pattern.map(([opus, sonnet, haiku], i) => ({
    date: day(now - (13 - i) * D),
    models: Object.fromEntries(Object.entries({ opus: opus * 1000, sonnet: sonnet * 1000, haiku: haiku * 1000 }).filter(([, v]) => v)),
  })),
  projects: [
    { name: 'api-gateway', tokens: 1_420_000 },
    { name: 'web-app', tokens: 860_000 },
    { name: 'infra', tokens: 310_000 },
    { name: 'docs-site', tokens: 95_000 },
  ],
  projectDays: 7,
};

const vscode = require('vscode');
const { AccountsView } = require(path.join(root, 'out', 'view'));
const view = new AccountsView(
  vscode.Uri.file(root),
  { all: () => accounts, get: (id) => accounts.find((a) => a.id === id) },
  { get: (id) => usage[id] },
  { get: () => activity, scanning: false, refresh: async () => {} },
  { get: (_k, d) => d, update: async () => {} },
  () => {},
);
const webview = { html: '', options: {}, cspSource: '', asWebviewUri: (u) => 'file:///' + u.fsPath.replace(/\\/g, '/'), onDidReceiveMessage: () => {} };
view.resolveWebviewView({ webview, visible: true, onDidChangeVisibility: () => {} });
view.render('work', { kind: 'folder', folder: path.join(home, 'repos', 'work') });

// VS Code's default dark theme colors, which a real webview gets from the editor.
const theme = `<script>window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} });</script>
<style>
  :root { --vscode-font-family: "Segoe UI", system-ui, sans-serif; --vscode-font-size: 13px; --vscode-foreground: #cccccc;
    --vscode-descriptionForeground: #9d9d9d; --vscode-sideBar-background: #181818; --vscode-panel-border: #2b2b2b;
    --vscode-list-inactiveSelectionBackground: #37373d; --vscode-button-background: #0078d4; --vscode-button-foreground: #ffffff;
    --vscode-button-secondaryBackground: #313131; --vscode-button-secondaryForeground: #cccccc; --vscode-textLink-foreground: #4daafc;
    --vscode-dropdown-background: #313131; --vscode-dropdown-border: #3c3c3c; --vscode-editorWidget-border: #454545;
    --vscode-editorHoverWidget-background: #202020; --vscode-list-hoverBackground: #2a2d2e; --vscode-focusBorder: #0078d4;
    --vscode-editorWarning-foreground: #cca700; }
  body { background: #181818; width: 368px; margin: 0; }
</style>`;
const html = webview.html
  .replace(/<meta http-equiv[^>]*>/, '')
  .replace('<head>', '<head>' + theme)
  .replace('<body>', '<body class="vscode-dark">')
  .replace(/~[\\/][^<]*work/, '~/repos/work');
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'demo.html'), html);
fs.rmSync(home, { recursive: true, force: true });
console.log('Wrote docs/demo.html');
