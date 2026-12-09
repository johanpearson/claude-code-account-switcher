import assert from 'node:assert/strict';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { folderRules, ruleFor, setFolderRule, shortPath } from '../rules';

const config = (globalThis as any).__config as Record<string, unknown>;
const KEY = 'claudeAccounts.folderAccounts';
const repos = path.join(os.homedir(), 'repos');

test('a folder rule covers every folder below it, and the deepest rule wins', () => {
  config[KEY] = { [path.join(repos, 'work')]: 'team', [path.join(repos, 'work', 'side')]: 'private' };
  assert.equal(ruleFor(path.join(repos, 'work'))?.accountId, 'team');
  assert.equal(ruleFor(path.join(repos, 'work', 'api', 'src'))?.accountId, 'team');
  assert.equal(ruleFor(path.join(repos, 'work', 'side', 'app'))?.accountId, 'private');
  assert.equal(ruleFor(path.join(repos, 'other')), undefined);
  assert.equal(ruleFor(undefined), undefined);
});

test('a sibling folder that only shares a name prefix does not match', () => {
  config[KEY] = { [path.join(repos, 'work')]: 'team' };
  assert.equal(ruleFor(path.join(repos, 'workshop')), undefined);
});

test('~ in a rule means the home folder, and a trailing separator is ignored', () => {
  config[KEY] = { ['~/repos/private/']: 'private' };
  assert.equal(ruleFor(path.join(repos, 'private', 'touchline'))?.accountId, 'private');
});

test('folder matching ignores case on Windows only', () => {
  config[KEY] = { [path.join(repos, 'Work')]: 'team' };
  const hit = ruleFor(path.join(repos, 'WORK', 'api'))?.accountId;
  assert.equal(hit, process.platform === 'win32' ? 'team' : undefined);
});

test('setFolderRule adds, replaces and removes a rule', async () => {
  config[KEY] = {};
  const folder = path.join(repos, 'work');
  await setFolderRule(folder, 'team');
  await setFolderRule(folder + path.sep, 'private'); // same folder, written differently
  assert.deepEqual(folderRules(), [{ folder: folder + path.sep, accountId: 'private' }]);
  await setFolderRule(folder, undefined);
  assert.deepEqual(folderRules(), []);
});

test('shortPath shows the home folder as ~', () => {
  assert.equal(shortPath(path.join(os.homedir(), 'repos', 'work')), `~${path.sep}repos${path.sep}work`);
});
