// A path that was on the disk before the job named it is never deleted, whichever call named it.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { nextTick } from './_clock.mjs';
import { workflowChange } from '../dist/workflow/change.js';
import { cleanUp, sweepTrash } from '../dist/workflow/cleanup.js';
import { workflowComplete } from '../dist/workflow/complete.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { workflowNext } from '../dist/workflow/next.js';

const measure = (_config, { now }) => ({
  facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 },
  missing: [],
});
const cleaner = { cleanUp, sweepTrash };
const unit = (id, path, more = {}) => ({ id, title: id, ...(path === undefined ? {} : { workspace: [{ kind: 'temp', path }] }), ...more });
const KEPT = /^is a path that was there before the job named it$/;

function open(t, units) {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-found-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const repo = join(top, 'repo');
  const root = join(top, 'space');
  mkdirSync(repo);
  mkdirSync(root);
  assert.equal(spawnSync('git', ['-C', repo, 'init', '-q']).status, 0);
  const at = (name) => join(root, name);
  const make = (name) => {
    mkdirSync(at(name), { recursive: true });
    writeFileSync(join(at(name), 'mine'), 'x');
    return at(name);
  };
  const given = units({ at, make, repo });
  const out = workflowDraft(
    { repo, job: { id: 'j', goal: 'g', workspace_root: root }, units: given, write: true },
    { totalMemoryBytes: 16e9, platform: 'linux' },
    measure,
  );
  assert.equal(out.result, 'written', JSON.stringify(out));
  nextTick();
  const state = join(repo, '.workflow/jobs/j.json');
  const change = (op, args) => {
    const answer = workflowChange({ state, op, args }, measure);
    assert.equal(answer.result, 'changed', JSON.stringify(answer));
    nextTick();
    return answer;
  };
  const next = (units) => {
    const answer = workflowNext({ state, ...(units === undefined ? {} : { units }) }, measure, cleaner);
    assert.notEqual(answer.result, 'error', JSON.stringify(answer));
    nextTick();
    return answer;
  };
  const finish = (id, more = {}) => {
    const usage = { model: 'm', basis: 'actual', tokens: 1, duration_ms: 1 };
    const answer = workflowComplete({ state, unit: id, verdict: 'done', handoff: { notes: 'n', ...more }, usage }, measure, cleaner);
    assert.equal(answer.result, 'recorded', JSON.stringify(answer));
    return answer;
  };
  return { root, at, make, change, next, finish };
}

test('a folder named by the draft stays when its unit is dropped before it ran', (t) => {
  const job = open(t, ({ make }) => [unit('A', make('data')), unit('B')]);
  job.change('drop', { unit: 'A', reason: 'wrong path' });
  const { removed, kept } = job.next();
  assert.deepEqual(removed, []);
  assert.match(kept[0].reason, KEPT);
  assert.match(job.change('cleanup', {}).kept[0].reason, KEPT);
  assert.ok(existsSync(join(job.at('data'), 'mine')));
});

test('a folder named by add, by update or by a follow-up stays', (t) => {
  const job = open(t, () => [unit('A'), unit('B')]);
  job.change('add', { units: [unit('C', job.make('c'))] });
  job.change('update', { units: { B: { workspace: [{ kind: 'build', path: job.make('b') }] } } });
  job.next(['A']);
  job.finish('A', { follow_ups: [unit('D', job.make('d'))] });
  for (const id of ['B', 'C', 'D']) job.change('drop', { unit: id, reason: 'wrong path' });
  const { kept } = job.change('cleanup', {});
  assert.deepEqual(kept.map((k) => k.path).sort(), ['b', 'c', 'd'].map(job.at));
  for (const k of kept) assert.match(k.reason, KEPT);
  for (const name of ['b', 'c', 'd']) assert.ok(existsSync(join(job.at(name), 'mine')));
});

test('a path made after it was named goes, also when its unit is changed later', (t) => {
  const job = open(t, ({ at }) => [unit('A', at('a')), unit('B')]);
  job.make('a');
  job.change('update', { units: { A: { verify: 'true' } } });
  job.change('drop', { unit: 'A', reason: 'not needed' });
  assert.deepEqual(job.next().removed.map((r) => r.path), [job.at('a')]);
});

test('a path that a unit names once it has run is its own work', (t) => {
  const job = open(t, () => [unit('A'), unit('B')]);
  job.next(['A']);
  job.change('update', { units: { A: { workspace: [{ kind: 'temp', path: job.make('late') }] } } });
  job.finish('A');
  assert.ok(!existsSync(job.at('late')));
});

test('a closed job signs off from its workspace', (t) => {
  const job = open(t, ({ at }) => [unit('A', at('a')), unit('B')]);
  job.next(['A']);
  assert.ok(existsSync(job.at('.workflow-jobs')));
  job.change('release', { unit: 'A', reason: 'enough' });
  job.change('close', { cancel: true, reason: 'enough' });
  assert.deepEqual(readdirSync(job.root), []);
});

test('a build folder that was there holds back no merged worktree', (t) => {
  const job = open(t, ({ at, make, repo }) => {
    const git = (...args) => {
      const out = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args]);
      assert.equal(out.status, 0, String(out.stderr));
    };
    writeFileSync(join(repo, '.gitignore'), 'out/\n.workflow/\n');
    git('add', '.');
    git('commit', '-qm', 'one');
    git('worktree', 'add', '-q', '-b', 'x', at('wt'));
    const workspace = [{ kind: 'worktree', path: at('wt') }, { kind: 'build', path: make('wt/out') }];
    return [{ id: 'A', title: 'A', workspace }, unit('B')];
  });
  job.next(['A']);
  const { removed } = job.finish('A');
  assert.ok(removed.some((r) => r.path === job.at('wt')), JSON.stringify(removed));
  assert.ok(!existsSync(job.at('wt')));
});
