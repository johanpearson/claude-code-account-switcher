import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { AccountStore, DEFAULT_ID, PROFILES_DIR, readModel, writeModel } from '../accounts';

test('a new store has the default account', () => {
  const store = new AccountStore();
  assert.equal(store.get(DEFAULT_ID)?.label, 'Default');
  store.dispose();
});

test('creating an account makes its folder and links shared folders, never credentials', () => {
  const defaultDir = path.join(os.homedir(), '.claude');
  fs.mkdirSync(path.join(defaultDir, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(defaultDir, 'settings.json'), '{"model":"opus"}');
  fs.writeFileSync(path.join(defaultDir, '.credentials.json'), '{"secret":true}');

  const store = new AccountStore();
  const { account } = store.create('Work Team', undefined, ['projects', 'settings.json', '.credentials.json']);
  assert.equal(account.id, 'work-team');
  assert.equal(account.configDir, path.join(PROFILES_DIR, 'work-team'));
  const dir = account.configDir!;
  assert.ok(fs.lstatSync(path.join(dir, 'projects')).isSymbolicLink(), 'projects is linked');
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{"model":"opus"}');
  assert.equal(fs.existsSync(path.join(dir, '.credentials.json')), false, 'credentials are never shared');

  const second = store.create('Work Team!', undefined, []);
  assert.equal(second.account.id, 'work-team-2', 'ids stay unique');
  assert.equal(store.remove(second.account.id)?.id, 'work-team-2');
  assert.equal(store.remove(DEFAULT_ID), undefined, 'the default account cannot be removed');
  store.dispose();
});

test('default model is read and written in the account settings, keeping other settings', () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'model-'));
  const a = { id: 'm', label: 'M', color: '#fff', configDir: dir };
  assert.equal(readModel(a), undefined);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ keep: 1, model: 'opus' }));
  assert.equal(readModel(a), 'opus');
  writeModel(a, 'sonnet');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), { keep: 1, model: 'sonnet' });
  writeModel(a, undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), { keep: 1 });
});

test('a settings file that is not valid JSON is left alone', () => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), 'model-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{ broken');
  assert.throws(() => writeModel({ id: 'b', label: 'B', color: '#fff', configDir: dir }, 'opus'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
});
