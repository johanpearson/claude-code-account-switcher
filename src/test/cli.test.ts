import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { test } from 'node:test';
import { ROOT } from '../accounts';
import { cleanUpSignInScripts, removeSignInScript, renewLogin, signInScriptOf } from '../cli';

const account = { id: 'cli', label: 'Cli', color: '#fff' };

test('left-over sign-in scripts are deleted, fresh ones kept until asked', () => {
  fs.mkdirSync(ROOT, { recursive: true });
  const old = path.join(ROOT, 'sign-in-old.cmd');
  const fresh = signInScriptOf(account);
  fs.writeFileSync(old, 'x');
  fs.writeFileSync(fresh, 'x');
  const hourAgo = new Date(Date.now() - 3600_000);
  fs.utimesSync(old, hourAgo, hourAgo);

  cleanUpSignInScripts(15 * 60_000);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(fresh), true);
  removeSignInScript(account);
  assert.equal(fs.existsSync(fresh), false);
  removeSignInScript(account); // already gone: no error
});

test('renewLogin waits while another window holds the lock', async () => {
  fs.mkdirSync(ROOT, { recursive: true });
  const lock = path.join(ROOT, `renew-${account.id}.lock`);
  fs.writeFileSync(lock, '');
  const started = Date.now();
  setTimeout(() => fs.unlinkSync(lock), 700);
  await renewLogin(account);
  assert.ok(Date.now() - started >= 650, 'returned only after the other window released the lock');
  assert.equal(fs.existsSync(lock), false);
});
