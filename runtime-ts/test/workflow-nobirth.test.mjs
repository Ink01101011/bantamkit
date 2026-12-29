// A disk of Linux that gives no birth time: what the record says is then all that is known.
// The time is taken out of what Node answers, and `host.js` is loaded as on Linux; this file has a process of its own.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const load = (name) => import(new URL(`../dist/workflow/${name}.js`, import.meta.url));
const { lstatSync, statSync } = fs;
const without = (st) => Object.defineProperty(st, 'birthtimeNs', { value: 0n });
fs.lstatSync = (p, options) => (options?.bigint ? without(lstatSync(p, options)) : lstatSync(p, options));
fs.statSync = (p, options) => (p === '/proc' ? { birthtimeNs: 0n } : statSync(p, options));
syncBuiltinESMExports();
const platform = Object.getOwnPropertyDescriptor(process, 'platform');
Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
const host = await load('host');
Object.defineProperty(process, 'platform', platform);

const { cleanUp, sweepTrash } = await load('cleanup');
const { workflowChange } = await load('change');
const { workflowComplete } = await load('complete');
const { workflowDraft } = await load('draft');
const { workflowNext } = await load('next');

const measure = (_config, { now }) => ({ facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 }, missing: [] });
// these two read /proc, which this system may not have
const machine = { ...host, usersOf: () => [], mountIn: () => '', namesIn: fs.readdirSync };
const cleaner = { cleanUp: (plan, job) => cleanUp(plan, job, machine), sweepTrash: (root) => sweepTrash(root, machine) };
const put = (p) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, 'x');
};

test('without birth times what was missing when it was named goes, and what is named late stays', { skip: process.platform === 'win32' }, (t) => {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-nobirth-')));
  const before = process.env.HOME;
  process.env.HOME = `${top}/home/me`;
  t.after(() => {
    process.env.HOME = before;
    rmSync(top, { recursive: true, force: true });
  });
  const repo = `${top}/repo`;
  for (const p of [process.env.HOME, repo]) mkdirSync(p, { recursive: true });
  assert.equal(spawnSync('git', ['-C', repo, 'init', '-q']).status, 0);
  const at = (name) => `${top}/space/${name}`;
  const paths = (...names) => names.map((n) => ({ kind: 'temp', path: at(n) }));
  const units = [{ id: 'A', title: 'a', workspace: paths('early', 'made') }, { id: 'B', title: 'b', depends_on: ['A'] }];
  const job = { id: 'j', goal: 'g', workspace_root: `${top}/space` };
  const { state } = workflowDraft({ repo, job, units, write: true }, { totalMemoryBytes: 16e9, platform: 'linux' }, measure);
  put(`${at('early')}/f`);
  assert.equal(host.bornAfter(at('early'), 0), null);
  assert.equal(host.bornAfter(at('none'), 0), false);
  assert.equal(workflowNext({ state }, measure, cleaner).result, 'started');
  put(`${at('made')}/f`);
  put(`${at('late')}/f`);
  const args = { units: { A: { workspace: paths('early', 'made', 'late') } } };
  assert.equal(workflowChange({ state, op: 'update', args }, measure).result, 'changed');
  const usage = { model: 'm', basis: 'unknown' };
  const out = workflowComplete({ state, unit: 'A', verdict: 'done', handoff: { notes: 'n' }, usage }, measure, cleaner);
  assert.deepEqual(out.removed.map((r) => r.path), [at('early'), at('made')]);
  assert.deepEqual(out.kept.map((k) => k.path), [at('late')]);
  assert.match(out.kept[0].reason, /^was there when the job named it, and nothing shows/);
  assert.ok(existsSync(`${at('late')}/f`));
});
