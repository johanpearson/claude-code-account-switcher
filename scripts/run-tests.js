// Runs the compiled unit tests (out/test/*.test.js) with Node's test runner.
// Each run gets a throwaway home folder, so tests never touch your real
// ~/.claude or ~/.claude-accounts, and `vscode` resolves to a small stub.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-account-switcher-test-'));
const env = { ...process.env, HOME: home, USERPROFILE: home, NODE_PATH: path.join(root, 'test', 'stubs') };
delete env.CLAUDE_CONFIG_DIR;

const dir = path.join(root, 'out', 'test');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).map((f) => path.join(dir, f));
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env });
fs.rmSync(home, { recursive: true, force: true });
process.exit(r.status ?? 1);
