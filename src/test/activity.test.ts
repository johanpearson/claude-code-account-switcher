import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { Worker } from 'worker_threads';
import { summarize } from '../activity';
import { familyOf, FileAgg, localDate, projectOf, WorkerOutput } from '../activityWorker';

test('model names map to families', () => {
  assert.equal(familyOf('claude-opus-5-5'), 'opus');
  assert.equal(familyOf('claude-sonnet-5-5'), 'sonnet');
  assert.equal(familyOf('claude-haiku-5-5'), 'haiku');
  assert.equal(familyOf('some-other-model'), 'other');
  assert.equal(familyOf('<synthetic>'), undefined);
  assert.equal(familyOf(''), undefined);
});

test('worktrees count as their repository', () => {
  assert.equal(projectOf(path.join('home', 'me', 'repos', 'app')), 'app');
  assert.equal(projectOf(path.join('home', 'me', 'repos', 'app', '.claude', 'worktrees', 'fix-123')), 'app');
});

test('the worker sums output tokens per day, model and project, counting each message once', async () => {
  const root = fs.mkdtempSync(path.join(os.homedir(), 'projects-'));
  const dir = path.join(root, 'encoded-project-dir');
  fs.mkdirSync(path.join(dir, 'session', 'subagents'), { recursive: true });
  const at = new Date();
  const line = (id: string, model: string, out: number) =>
    JSON.stringify({ type: 'assistant', cwd: path.join('repos', 'my-app'), timestamp: at.toISOString(), message: { id, model, usage: { output_tokens: out } } });
  fs.writeFileSync(
    path.join(dir, 'session.jsonl'),
    [
      JSON.stringify({ type: 'user', cwd: path.join('repos', 'my-app') }),
      line('m1', 'claude-opus-5-5', 100),
      line('m1', 'claude-opus-5-5', 100), // same message, next content block
      line('m2', 'claude-sonnet-5-5', 50),
      line('m3', '<synthetic>', 999),
      '{ not json',
    ].join('\n'),
  );
  fs.writeFileSync(path.join(dir, 'session', 'subagents', 'agent.jsonl'), line('m4', 'claude-haiku-5-5', 7));

  const out = await new Promise<WorkerOutput>((resolve, reject) => {
    const w = new Worker(path.join(__dirname, '..', 'activityWorker.js'), { workerData: { roots: [root], sinceMs: 0, cache: {} } });
    w.once('message', (m) => (m.ok ? resolve(m.out) : reject(new Error(m.error))));
    w.once('error', reject);
  });
  const files = Object.values(out.files);
  assert.equal(files.length, 2);
  const day = localDate(at.getTime());
  const main = files.find((f) => f.days[day]?.opus)!;
  assert.deepEqual(main.days[day], { opus: 100, sonnet: 50 });
  assert.equal(main.project, 'my-app');

  const s = summarize(out.files, Date.now());
  assert.equal(s.days.length, 14);
  assert.deepEqual(s.days[13].models, { opus: 100, sonnet: 50, haiku: 7 });
  assert.deepEqual(s.projects, [{ name: 'my-app', tokens: 157 }]);
});

test('summarize keeps 14 days, oldest first, and ignores older data', () => {
  const now = Date.now();
  const old = localDate(now - 30 * 86_400_000);
  const files: Record<string, FileAgg> = { f: { mtimeMs: 0, size: 0, project: 'p', days: { [old]: { opus: 5 } } } };
  const s = summarize(files, now);
  assert.equal(s.days[13].date, localDate(now));
  assert.ok(s.days.every((d) => Object.keys(d.models).length === 0));
  assert.deepEqual(s.projects, []);
});
