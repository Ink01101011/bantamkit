// The right to delete lies outside the job file: only what a call on this machine declared goes.
// These tests delete files, so each works in a temp folder of its own, with a home folder in it.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  statSync, symlinkSync, truncateSync, utimesSync, writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { nextTick } from './_clock.mjs';

const load = (name) => import(new URL(`../dist/workflow/${name}.js`, import.meta.url));
const { cleanUp, sweepTrash } = await load('cleanup');
const { workflowChange } = await load('change');
const { workflowComplete } = await load('complete');
const { workflowDraft } = await load('draft');
const { workflowNext } = await load('next');
const { workflowStatus } = await load('status');
const { REPORT_MAX_BYTES } = await load('store');
const { RECORD_MAX_BYTES } = await load('rights');
const { JOB_MAX_BYTES } = await import(new URL('../dist/workflowread.js', import.meta.url));

const here = { skip: process.platform === 'win32' };
const measure = (_config, { now }) => ({ facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 }, missing: [] });
const real = { cleanUp, sweepTrash };

const put = (p, text = 'x') => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** A repository, a place for workspaces and a home folder, which is this process's for the test. */
function world(t) {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-rights-')));
  const before = process.env.HOME;
  process.env.HOME = `${top}/home/me`;
  t.after(() => {
    process.env.HOME = before;
    rmSync(top, { recursive: true, force: true });
  });
  mkdirSync(process.env.HOME, { recursive: true });
  assert.ok(homedir().startsWith(top));
  const repo = `${top}/repo`;
  put(`${repo}/kept.txt`);
  put(`${repo}/.gitignore`, '.workflow/\n');
  git(top, 'init', '-q', '-b', 'main', 'repo');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'one');
  return { top, repo, home: process.env.HOME, ws: `${top}/space`, records: `${process.env.HOME}/.bantamkit/workflow` };
}

const unit = (id, paths = {}, more = {}) => ({ id, title: id, workspace: Object.entries(paths).map(([kind, path]) => ({ kind, path })), ...more });
const draft = (w, units, root = w.ws, id = 'j') =>
  workflowDraft({ repo: w.repo, job: { id, goal: 'g', workspace_root: root }, units, write: true }, { totalMemoryBytes: 16e9, platform: 'linux' }, measure);
function open(w, units, root, id) {
  const out = draft(w, units, root, id);
  assert.equal(out.result, 'written', JSON.stringify(out));
  assert.deepEqual(out.notes, []);
  nextTick();
  return out.state;
}
const next = (state) => {
  const out = workflowNext({ state }, measure, real);
  assert.notEqual(out.result, 'error', out.reason);
  nextTick();
  return out;
};
const finish = (state, id = 'A', handoff = {}) => {
  const out = workflowComplete({ state, unit: id, verdict: 'done', handoff: { notes: 'n', ...handoff }, usage: { model: 'm', basis: 'unknown' } }, measure, real);
  assert.equal(out.result, 'recorded', JSON.stringify(out));
  return out;
};
const change = (state, op, args = {}) => workflowChange({ state, op, args }, measure);
const edit = (state, make) => {
  const value = read(state);
  make(value.ext.drive, value);
  writeFileSync(state, JSON.stringify(value));
};
const recordsOf = (w) => (existsSync(w.records) ? readdirSync(w.records).filter((n) => n.endsWith('.json')).map((n) => `${w.records}/${n}`) : []);
const reasons = (out) => out.kept.map((k) => k.reason);

/** Job `j`, whose unit A ran and made `<ws>/a/f`; B waits, so the job stays open. */
function made(w, more = []) {
  const state = open(w, [unit('A', { temp: `${w.ws}/a` }), unit('B', {}, { depends_on: ['A'] }), ...more]);
  next(state);
  put(`${w.ws}/a/f`);
  return state;
}
const NO_RECORD = /^this machine has no record that a call here declared it; look at it, then delete it yourself, or, .* args\.paths of the op cleanup$/;
/** The same, for a workspace that this call could not have declared either: `paths` is not offered. */
const FOREIGN = /^this machine has no record that a call here declared it, and the workspace_root holds .*; look at it and delete it yourself$/;

test('what a call on this machine declared goes, and its record with the job', here, (t) => {
  const w = world(t);
  const state = made(w);
  const [file, ...others] = recordsOf(w);
  assert.equal(others.length, 0);
  assert.equal(statSync(w.records).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readFileSync(`${w.records}/.gitignore`, 'utf8'), '*\n');
  const { version, state: at, root, ran, paths } = read(file);
  const named = paths[`${w.ws}/a`].at;
  assert.ok(Math.abs(named - Date.now()) < 60_000);
  assert.deepEqual([version, at, root, ran, paths], [1, state, w.ws, ['A'], { [`${w.ws}/a`]: { as: 'folder', was: '', at: named } }]);
  assert.deepEqual(finish(state).removed.map((r) => r.path), [`${w.ws}/a`]);
  assert.equal(change(state, 'close', { cancel: true, reason: 'r' }).result, 'changed');
  assert.deepEqual(readdirSync(w.records), ['.gitignore']);
});

test('a job file names a path of its own: every tool keeps it, writes nothing there and sweeps nothing', here, (t) => {
  const w = world(t);
  const mine = `${w.top}/mine`;
  const state = made(w);
  finish(state);
  put(`${mine}/photos/1`);
  put(`${mine}/.workflow-trash/old/f`);
  // what a stopped clean-up would have moved: it is not put back either
  const held = (path) => `held-${createHash('sha256').update(`${state}\0${path}`).digest('hex').slice(0, 32)}`;
  put(`${mine}/.workflow-trash/${held(`${mine}/gone`)}/gone/f`);
  edit(state, (drive, all) => {
    drive.job.workspace_root = mine;
    drive.units.A.workspace = [{ kind: 'temp', path: `${mine}/photos` }, { kind: 'temp', path: `${mine}/gone` }];
    delete drive.cleanup;
    delete all.ext.bantamkit;
  });
  const same = () => assert.deepEqual([readdirSync(mine).sort(), existsSync(`${mine}/photos/1`), existsSync(`${mine}/.workflow-trash/old/f`)], [['.workflow-trash', 'photos'], true, true]);
  assert.match(reasons(next(state))[0], FOREIGN);
  same();
  assert.deepEqual(finish(state, 'B').removed, []);
  same();
  assert.match(reasons(change(state, 'cleanup'))[0], FOREIGN);
  same();
  assert.match(reasons(change(state, 'cleanup', { paths: [`${mine}/photos`] }))[0], FOREIGN);
  same();
  const status = workflowStatus({ state });
  assert.deepEqual(status.leftovers, [{ unit: 'A', path: `${mine}/photos` }], 'nor is it measured');
  assert.match(reasons(change(state, 'close', { cancel: true, reason: 'r' }))[0], FOREIGN);
});

test('a path that is gone already sweeps nothing in a folder that only the file names', here, (t) => {
  const w = world(t);
  const state = made(w);
  finish(state);
  put(`${w.top}/mine/.workflow-trash/old/f`);
  edit(state, (drive) => {
    drive.job.workspace_root = `${w.top}/mine`;
    drive.units.A.workspace = [{ kind: 'temp', path: `${w.top}/mine/gone` }];
    delete drive.cleanup;
  });
  next(state);
  assert.ok(existsSync(`${w.top}/mine/.workflow-trash/old/f`));
});

test('what stood there first stays, whatever the job file says, also when a person names it', here, (t) => {
  const w = world(t);
  put(`${w.ws}/a/photo`);
  const state = open(w, [unit('A', { temp: `${w.ws}/a` }), unit('B', {}, { depends_on: ['A'] })]);
  next(state);
  edit(state, (_drive, all) => delete all.ext.bantamkit);
  // declared a second time by the unit that ran: the first time counts
  assert.equal(change(state, 'update', { units: { A: { workspace: [{ kind: 'temp', path: `${w.ws}/a` }] } } }).result, 'changed');
  edit(state, (_drive, all) => delete all.ext.bantamkit);
  assert.deepEqual(reasons(finish(state)), ['is a path that was there before the job named it']);
  assert.deepEqual(reasons(change(state, 'cleanup', { paths: [`${w.ws}/a`] })), ['is a path that was there before the job named it']);
  assert.ok(existsSync(`${w.ws}/a/photo`));
});

test('a repository that was moved or copied keeps its paths, until a person names them', here, (t) => {
  const w = world(t);
  const state = made(w);
  cpSync(w.repo, `${w.top}/copy`, { recursive: true });
  const copy = state.replace(`${w.top}/repo/`, `${w.top}/copy/`);
  assert.match(reasons(finish(copy))[0], NO_RECORD);
  renameSync(w.repo, `${w.top}/moved`);
  const moved = state.replace(`${w.top}/repo/`, `${w.top}/moved/`);
  assert.match(reasons(finish(moved))[0], NO_RECORD);
  assert.ok(existsSync(`${w.ws}/a/f`));
  const other = change(moved, 'cleanup', { paths: [`${w.ws}/b`] });
  assert.match(other.reason, /cleanup\.paths names .*\/b, which no ended unit declares as its own; name a path as kept gives it/);
  assert.match(change(moved, 'cleanup', { paths: `${w.ws}/a` }).reason, /cleanup\.paths must be a list of paths/);
  assert.deepEqual(change(moved, 'cleanup', { paths: [`${w.ws}/a`] }).removed.map((r) => r.path), [`${w.ws}/a`]);
  assert.equal(existsSync(`${w.ws}/a`), false);
  assert.equal(existsSync(`${w.ws}/.workflow-trash`), false);
});

test('a missing or damaged record: the path stays, and the answer says why', here, (t) => {
  const w = world(t);
  const state = made(w);
  const [file] = recordsOf(w);
  const good = read(file);
  const text = JSON.stringify(good);
  finish(state, 'A');
  put(`${w.ws}/a/f`);
  edit(state, (drive) => delete drive.cleanup);
  const damaged = [
    '', '{', '[]', '{}', JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, ran: [1] }), JSON.stringify({ ...good, paths: [] }),
    JSON.stringify({ ...good, paths: { [`${w.ws}/a`]: { as: 'any', was: '' } } }), text + ' '.repeat(RECORD_MAX_BYTES), Buffer.from([0xff]),
  ];
  for (const bad of damaged) {
    writeFileSync(file, bad);
    assert.match(reasons(change(state, 'cleanup'))[0], /^the record on this machine, .*\.json, cannot be read, and the workspace_root holds .*; look at it and delete it yourself$/);
  }
  const others = [
    ['state', `${state}x`, FOREIGN], ['root', `${w.ws}x`, NO_RECORD], ['place', w.top, FOREIGN], ['paths', {}, FOREIGN],
    ['paths', { [`${w.ws}/a`]: { ...good.paths[`${w.ws}/a`], as: 'worktree' } }, NO_RECORD],
    ['paths', { [`${w.ws}/a`]: { as: 'worktree', was: '' } }, FOREIGN],
  ];
  for (const [key, value, says] of others) {
    writeFileSync(file, JSON.stringify({ ...good, [key]: value }));
    assert.match(reasons(change(state, 'cleanup'))[0], says, key);
  }
  rmSync(file);
  assert.match(reasons(change(state, 'cleanup'))[0], FOREIGN);
  writeFileSync(file, text);
  assert.deepEqual(change(state, 'cleanup').removed.map((r) => r.path), [`${w.ws}/a`]);
});

test('a workspace that became a link to another folder: nothing in that folder goes', here, (t) => {
  const w = world(t);
  const state = made(w);
  put(`${w.top}/mine/a/f`);
  renameSync(w.ws, `${w.ws}-old`);
  symlinkSync(`${w.top}/mine`, w.ws);
  assert.match(reasons(finish(state))[0], FOREIGN);
  assert.ok(existsSync(`${w.top}/mine/a/f`));
});

test('a worktree goes when it is the one that stood there, or came later', here, (t) => {
  const w = world(t);
  mkdirSync(w.ws);
  for (const name of ['old', 'swapped']) git(w.repo, 'worktree', 'add', '-q', '-b', name, `${w.ws}/${name}`);
  const state = open(w, [unit('A', { worktree: `${w.ws}/old` }), unit('B', { worktree: `${w.ws}/swapped` }), unit('C', { worktree: `${w.ws}/new` }), unit('D', {}, { depends_on: ['A', 'B', 'C'] })]);
  next(state);
  renameSync(`${w.ws}/swapped`, `${w.top}/away`);
  mkdirSync(`${w.ws}/swapped`);
  cpSync(`${w.top}/away`, `${w.ws}/swapped`, { recursive: true });
  git(w.repo, 'worktree', 'add', '-q', '-b', 'new', `${w.ws}/new`);
  assert.deepEqual(finish(state, 'A').removed.map((r) => r.path), [`${w.ws}/old`]);
  next(state);
  assert.deepEqual(reasons(finish(state, 'B')), ['is not the worktree that stood there when the job named it; delete it yourself']);
  next(state);
  assert.deepEqual(finish(state, 'C').removed.map((r) => r.path), [`${w.ws}/new`]);
  assert.ok(existsSync(`${w.ws}/swapped/kept.txt`));
});

test('add, update and a follow-up declare too; a file that came from elsewhere gets no right by it', here, (t) => {
  const w = world(t);
  const state = made(w);
  assert.equal(change(state, 'add', { units: [unit('C', { temp: `${w.ws}/c` })] }).result, 'changed');
  assert.equal(change(state, 'update', { units: { B: { workspace: [{ kind: 'temp', path: `${w.ws}/b` }] } } }).result, 'changed');
  finish(state, 'A', { follow_ups: [unit('F', { temp: `${w.ws}/f` })] });
  assert.deepEqual(Object.keys(read(recordsOf(w)[0]).paths).sort(), ['a', 'b', 'c', 'f'].map((n) => `${w.ws}/${n}`));
  // another machine: the call declares one path, not those the file has already
  rmSync(w.records, { recursive: true });
  put(`${w.ws}/a/f`);
  edit(state, (drive) => delete drive.cleanup);
  assert.equal(change(state, 'add', { units: [unit('G', { temp: `${w.ws}/g` })] }).result, 'changed');
  assert.deepEqual(Object.keys(read(recordsOf(w)[0]).paths), [`${w.ws}/g`]);
  assert.match(reasons(next(state))[0], FOREIGN);
});

const refusedRoots = {
  'the root of a disk': [() => '/', /workspace_root/],
  'a home folder': [(w) => w.home, /is a home folder or holds one/],
  'a folder with home folders': [(w) => `${w.top}/home`, /is a home folder or holds one/],
  'the home folder of somebody else': [() => '/Users/somebody', /is a home folder or holds one/],
  'a link to the home folder': [(w) => (symlinkSync(w.home, `${w.top}/alias`), `${w.top}/alias`), /is a home folder or holds one/],
  'a folder that holds the repository': [(w) => (renameSync(w.repo, `${w.top}/deep`), mkdirSync(`${w.top}/p`), renameSync(`${w.top}/deep`, `${w.top}/p/repo`), (w.repo = `${w.top}/p/repo`), `${w.top}/p`), /holds the repository/],
  'a folder with something else in it': [(w) => (put(`${w.ws}/photos/1`), w.ws), /holds .*\/space\/photos, which is not of this job; use a new folder for this job alone, such as .*\/space\/j/],
  'something else beside what a unit names': [(w) => (put(`${w.ws}/d/a/f`), put(`${w.ws}/d/photo`), w.ws), /holds .*\/space\/d\/photo, which/],
  'a file': [(w) => (put(w.ws), w.ws), /is not a folder/],
};
for (const [name, [root, says]] of Object.entries(refusedRoots)) {
  test(`workspace_root is refused: ${name}`, here, (t) => {
    const w = world(t);
    const at = root(w);
    const out = draft(w, [unit('A', { temp: `${at}/d/a` })], at);
    assert.equal(out.result, 'error');
    assert.match(out.refused.join('\n'), says);
    assert.equal(existsSync(`${w.repo}/.workflow/jobs/j.json`), false);
    const state = open(w, [unit('A')], `${w.repo}/w`);
    const text = readFileSync(state, 'utf8');
    const update = change(state, 'update', { job: { workspace_root: at } });
    assert.equal(update.result, 'error');
    assert.equal(readFileSync(state, 'utf8'), text);
  });
}

test('workspace_root may be the repository, a folder in it, a new or empty one, and one that jobs share', here, (t) => {
  const w = world(t);
  put(`${w.repo}/.claude/worktrees/other/f`);
  mkdirSync(`${w.top}/empty`);
  put(`${w.top}/mine/.DS_Store`);
  put(`${w.top}/mine/b/A.md`);
  git(w.repo, 'worktree', 'add', '-q', '-b', 'x', `${w.top}/mine/wt`);
  const roots = [w.repo, `${w.repo}/.claude/worktrees`, w.ws, `${w.top}/empty`, `${w.top}/mine`];
  for (const [n, root] of roots.entries()) open(w, [unit('A', { temp: `${root}/t${n}` }, { brief_path: `${w.top}/mine/b/A.md` })], root, `j${n}`);
  next(`${w.repo}/.workflow/jobs/j2.json`);
  put(`${w.ws}/t2/f`);
  open(w, [unit('A', { temp: `${w.ws}/u` })], w.ws, 'shared');
});

test('a record in a home folder that cannot be written: the job opens, and a note says what follows', { skip: here.skip || process.getuid?.() === 0 }, (t) => {
  const w = world(t);
  put(`${w.home}/.bantamkit`);
  const out = draft(w, [unit('A', { temp: `${w.ws}/a` })]);
  assert.equal(out.result, 'written');
  assert.match(out.notes[0], /will be kept, not deleted, because this machine has no record of it: .* cannot be made a folder of yours alone/);
  next(out.state);
  put(`${w.ws}/a/f`);
  assert.match(reasons(finish(out.state))[0], FOREIGN);
});

const DOUBT = 'was there when the job named it, and nothing shows that it was made after its unit started; look at it, then delete it yourself';
const names = (paths, kind = 'temp') => ({ units: { A: { workspace: paths.map((path) => ({ kind, path })) } } });

test('what a unit names after its start goes only when it was made after the start', here, (t) => {
  const w = world(t);
  put(`${w.top}/photos/1`);
  const state = open(w, [unit('A'), unit('B', {}, { depends_on: ['A'] })]);
  put(`${w.ws}/older/1`);
  next(state);
  put(`${w.ws}/made/f`);
  renameSync(`${w.top}/photos`, `${w.ws}/moved`);
  put(`${w.ws}/set/f`);
  // started once more: the first start counts
  assert.equal(change(state, 'release', { unit: 'A', reason: 'r' }).result, 'changed');
  assert.equal(next(state).result, 'started');
  // on macOS that sets the birth time too, to whole seconds; on Linux nobody can set it
  utimesSync(`${w.ws}/set`, 1, 1);
  const [gone, stay] = process.platform === 'darwin' ? [['made'], ['older', 'moved', 'set']] : [['made', 'set'], ['older', 'moved']];
  assert.equal(change(state, 'update', names(['older', 'made', 'moved', 'set'].map((n) => `${w.ws}/${n}`))).result, 'changed');
  const out = finish(state);
  assert.deepEqual(out.removed.map((r) => r.path), gone.map((n) => `${w.ws}/${n}`));
  assert.deepEqual(out.kept, stay.map((n) => ({ unit: 'A', path: `${w.ws}/${n}`, reason: DOUBT })));
  assert.deepEqual(change(state, 'cleanup', { paths: [`${w.ws}/older`] }).removed, []);
  // nor may they hold the job open
  next(state);
  finish(state, 'B');
  for (const id of ['A', 'B']) assert.equal(change(state, 'feedback', { unit: id, lessons: [], nothing: [] }).result, 'changed');
  assert.equal(change(state, 'close').result, 'changed');
});

test('a job begun by 1.0.0, whose record has no time of a start, goes on; what is named late stays', here, (t) => {
  const w = world(t);
  const state = made(w);
  const [file] = recordsOf(w);
  assert.ok(Math.abs(read(file).starts.A - Date.now()) < 60_000);
  writeFileSync(file, JSON.stringify(byOld(read(file))));
  put(`${w.ws}/late/f`);
  assert.equal(change(state, 'update', names([`${w.ws}/a`, `${w.ws}/late`])).result, 'changed');
  const out = finish(state);
  assert.deepEqual([out.removed.map((r) => r.path), reasons(out)], [[`${w.ws}/a`], [DOUBT]]);
});

/** The record as 1.0.0 writes it. */
const byOld = ({ starts, paths, ...more }) => {
  for (const p of Object.values(paths)) delete p.at;
  return { ...more, paths };
};
const OLDER = 'nothing shows that it was made after the job named it; look at it, then delete it yourself';
const spaces = (paths) => ({ units: { A: { workspace: paths.map(([kind, path]) => ({ kind, path })) } } });

test('a path that was missing when it was named goes when it was made after that, before the start or later, and also for a unit that never starts', here, (t) => {
  const w = world(t);
  put(`${w.top}/usb/1`);
  put(`${w.top}/usb2/1`);
  git(w.repo, 'worktree', 'add', '-q', '-b', 'x', `${w.top}/wt`);
  const temps = ['made', 'moved', 'early'].map((n) => ({ kind: 'temp', path: `${w.ws}/${n}` }));
  const A = { ...unit('A'), workspace: [...temps, { kind: 'worktree', path: `${w.ws}/wt` }, { kind: 'worktree', path: `${w.ws}/front` }] };
  const state = open(w, [A, unit('B', { temp: `${w.ws}/never` }), unit('C', {}, { depends_on: ['A'] })]);
  put(`${w.ws}/early/f`);
  // a worktree added up front
  git(w.repo, 'worktree', 'add', '-q', '-b', 'front', `${w.ws}/front`);
  put(`${w.ws}/never/f`);
  workflowNext({ state, units: ['A'] }, measure, real);
  nextTick();
  put(`${w.ws}/made/f`);
  renameSync(`${w.top}/usb`, `${w.ws}/moved`);
  git(w.repo, 'worktree', 'move', `${w.top}/wt`, `${w.ws}/wt`);
  assert.equal(change(state, 'drop', { unit: 'B', reason: 'r' }).result, 'changed');
  const out = finish(state);
  assert.deepEqual(out.removed.map((r) => r.path).sort(), ['early', 'front', 'made', 'never'].map((n) => `${w.ws}/${n}`));
  assert.deepEqual(out.kept.map((k) => [k.path, k.reason]).sort(), ['moved', 'wt'].map((n) => [`${w.ws}/${n}`, OLDER]));
  // a path that went once is no free place for what comes there later
  renameSync(`${w.top}/usb2`, `${w.ws}/made`);
  assert.deepEqual(change(state, 'cleanup').removed, []);
  assert.equal(change(state, 'update', { units: { A: { workspace: A.workspace } } }).result, 'changed');
  assert.deepEqual(change(state, 'cleanup').removed, []);
  assert.ok(existsSync(`${w.ws}/made/1`) && existsSync(`${w.ws}/moved/1`));
});

test('a job begun by 1.0.0: the job file says when the unit started, and an older folder stays', here, (t) => {
  const w = world(t);
  put(`${w.top}/usb/1`);
  const state = made(w);
  const [file] = recordsOf(w);
  writeFileSync(file, JSON.stringify(byOld(read(file))));
  rmSync(`${w.ws}/a`, { recursive: true });
  renameSync(`${w.top}/usb`, `${w.ws}/a`);
  assert.deepEqual(reasons(finish(state)), [OLDER]);
});

test('a job drafted by 1.0.0: without the moment of the naming only what was made after the start goes', here, (t) => {
  const w = world(t);
  const state = open(w, [unit('A', { temp: `${w.ws}/early`, build: `${w.ws}/made` }), unit('B', {}, { depends_on: ['A'] })]);
  const [file] = recordsOf(w);
  writeFileSync(file, JSON.stringify(byOld(read(file))));
  put(`${w.ws}/early/f`);
  next(state);
  put(`${w.ws}/made/f`);
  const out = finish(state);
  assert.deepEqual([out.removed.map((r) => r.path), reasons(out)], [[`${w.ws}/made`], [OLDER]]);
});

test('a folder that is only called a worktree gives no right to what git ignores in it', here, (t) => {
  const w = world(t);
  put(`${w.repo}/.gitignore`, '.workflow/\n*.ign\n');
  put(`${w.repo}/app/k.txt`);
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'two');
  put(`${w.repo}/app/secret.ign`);
  put(`${w.repo}/Taxes/2025.txt`);
  put(`${w.repo}/Taxes/x.ign`);
  const app = [['worktree', `${w.repo}/app`], ['temp', `${w.repo}/app/secret.ign`]];
  const state = open(w, [{ ...unit('A'), ...spaces(app).units.A }, unit('B', {}, { depends_on: ['A'] })], w.repo);
  next(state);
  // the whole repository, too
  assert.equal(change(state, 'update', spaces([...app, ['temp', `${w.repo}/Taxes`]])).result, 'changed');
  const out = finish(state);
  assert.deepEqual(out.removed, []);
  assert.ok(existsSync(`${w.repo}/app/secret.ign`) && existsSync(`${w.repo}/Taxes/2025.txt`));
});

test('what git ignores in a worktree: goes from one of the unit, and stays in one that was there until that goes', here, (t) => {
  const w = world(t);
  put(`${w.repo}/.gitignore`, '.workflow/\n*.ign\n');
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'two');
  mkdirSync(w.ws);
  git(w.repo, 'worktree', 'add', '-q', '-b', 'old', `${w.ws}/old`);
  put(`${w.ws}/old/data.ign`);
  put(`${w.top}/cache.ign/1`);
  put(`${w.top}/mixed/1.ign`);
  put(`${w.top}/mixed/letter`);
  const state = open(w, [unit('A', { worktree: `${w.ws}/new` }), unit('B', { worktree: `${w.ws}/old`, temp: `${w.ws}/old/data.ign` }), unit('C', {}, { depends_on: ['A', 'B'] })]);
  workflowNext({ state, max: 2 }, measure, real);
  git(w.repo, 'worktree', 'add', '-q', '-b', 'new', `${w.ws}/new`);
  // older than the unit, but in the unit's worktree
  renameSync(`${w.top}/cache.ign`, `${w.ws}/new/cache.ign`);
  renameSync(`${w.top}/mixed`, `${w.ws}/new/mixed`);
  assert.equal(change(state, 'update', spaces([['worktree', `${w.ws}/new`], ['temp', `${w.ws}/new/cache.ign`], ['temp', `${w.ws}/new/mixed`]])).result, 'changed');
  const a = finish(state, 'A');
  assert.deepEqual(a.removed.map((r) => r.path), [`${w.ws}/new/cache.ign`]);
  assert.equal(a.kept.find((k) => k.path.endsWith('mixed')).reason, DOUBT);
  // a change of the user holds the old worktree, and with it the data
  put(`${w.ws}/old/kept.txt`, 'changed');
  const b = finish(state, 'B');
  assert.deepEqual(b.removed, []);
  assert.equal(b.kept.find((k) => k.path.endsWith('data.ign')).reason, 'is a path that was there before the job named it');
  assert.ok(existsSync(`${w.ws}/old/data.ign`));
  git(`${w.ws}/old`, 'checkout', '-q', '--', 'kept.txt');
  assert.deepEqual(next(state).removed.map((r) => r.path), [`${w.ws}/old`, `${w.ws}/old/data.ign`]);
});

test('no path is, holds or lies in a store of facts, but a worktree may have one that git holds', here, (t) => {
  const w = world(t);
  put(`${w.repo}/.bantamkit/memory/facts/a.md`);
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'two');
  const at = `${w.repo}/w`;
  const names = [['temp', `${at}/.bantamkit`], ['temp', `${at}/x/.bantamkit/memory`], ['temp', `${at}/y`], ['worktree', `${at}/clean`], ['worktree', `${at}/more`]];
  put(`${w.repo}/.gitignore`, '.workflow/\nw/\n*.ign\n');
  git(w.repo, 'commit', '-qam', 'three');
  const state = open(w, [{ ...unit('A'), ...spaces(names).units.A }, unit('B', {}, { depends_on: ['A'] })], at);
  next(state);
  for (const p of ['.bantamkit/f', 'x/.bantamkit/memory/f', 'y/.bantamkit/f']) put(`${at}/${p}`);
  for (const name of ['clean', 'more']) git(w.repo, 'worktree', 'add', '-q', '-b', name, `${at}/${name}`);
  put(`${at}/more/.bantamkit/new.ign`);
  const out = finish(state);
  assert.deepEqual(out.removed.map((r) => r.path), [`${at}/clean`]);
  assert.deepEqual(out.kept.map((k) => k.reason).sort(), [`holds the folder ${at}/more/.bantamkit`, `holds the folder ${at}/y/.bantamkit`, 'lies in a .bantamkit folder', 'lies in a .bantamkit folder']);
});

test('`paths` without a record: jobs that signed on do not make a folder of somebody else good', here, (t) => {
  const w = world(t);
  const mine = `${w.top}/mine`;
  const state = made(w);
  finish(state);
  put(`${mine}/Taxes/1`);
  edit(state, (drive, all) => {
    drive.job.workspace_root = mine;
    drive.units.A.workspace = [{ kind: 'temp', path: `${mine}/Taxes` }];
    delete drive.cleanup;
    delete all.ext.bantamkit;
  });
  const ask = () => {
    const out = change(state, 'cleanup', { paths: [`${mine}/Taxes`] });
    assert.deepEqual(out.removed, []);
    assert.match(reasons(out)[0], FOREIGN);
  };
  ask();
  const sign = (name, value) => put(`${mine}/.workflow-jobs/${name}.json`, JSON.stringify(value));
  put(`${mine}/.workflow-jobs/.gitignore`, '*');
  ask();
  // another job there names another path
  const other = open(w, [unit('A', { temp: `${mine}/tmp` })], mine, 'other');
  sign('other', { state: other, evidence: [] });
  ask();
  // a job of this id did sign on there: its file may be this one, and proves nothing
  sign('j', { state, evidence: [] });
  ask();
  // a job of this machine names all that is there: it was there before
  put(`${mine}/Letters/1`);
  const helper = open(w, [unit('A', { temp: `${mine}/Taxes`, evidence: `${mine}/Letters` })], mine, 'helper');
  sign('helper', { state: helper, evidence: [`${mine}/Letters`] });
  ask();
  rmSync(`${mine}/Letters`, { recursive: true });
  ask();
  // a plain folder that is only called a worktree
  const second = open(w, [unit('A', { worktree: `${mine}/Taxes` })], mine, 'second');
  sign('second', { state: second, evidence: [] });
  ask();
  assert.ok(existsSync(`${mine}/Taxes/1`));
});

test('`paths` without a record: a worktree that was there, or an older folder that came later, is no work of a job', here, (t) => {
  const w = world(t);
  const state = made(w);
  finish(state);
  const text = readFileSync(state, 'utf8');
  /** The job file, as if it came with a repository, asks for `path` in `root`. */
  const ask = (root, path) => {
    writeFileSync(state, text);
    edit(state, (drive, all) => {
      drive.job.workspace_root = root;
      drive.units.A.workspace = [{ kind: 'temp', path }];
      delete drive.cleanup;
      delete all.ext.bantamkit;
    });
    return change(state, 'cleanup', { paths: [path] });
  };
  const one = `${w.top}/one`;
  mkdirSync(one);
  git(w.top, 'clone', '-q', 'repo', 'user');
  git(`${w.top}/user`, 'worktree', 'add', '-q', '-b', 'mine', `${one}/wt`);
  put(`${one}/wt/data`);
  next(open(w, [unit('A', { worktree: `${one}/wt` })], one, 'one'));
  assert.match(reasons(ask(one, `${one}/wt/data`))[0], FOREIGN);
  const two = `${w.top}/two`;
  put(`${w.top}/usb/1`);
  const second = open(w, [unit('A', { temp: `${two}/Taxes`, build: `${two}/out` })], two, 'two');
  next(second);
  put(`${two}/out/f`);
  renameSync(`${w.top}/usb`, `${two}/Taxes`);
  assert.match(reasons(ask(two, `${two}/Taxes`))[0], FOREIGN);
  assert.ok(existsSync(`${one}/wt/data`) && existsSync(`${two}/Taxes/1`));
  // what was made there since is a job's work
  rmSync(`${two}/Taxes`, { recursive: true });
  finish(second);
  put(`${two}/Taxes/f`);
  assert.deepEqual(ask(two, `${two}/Taxes`).removed.map((r) => r.path), [`${two}/Taxes`]);
});

test('an older folder that is moved to a path while the others are cleaned stays', here, (t) => {
  const w = world(t);
  put(`${w.top}/usb/1`);
  const state = open(w, [unit('A', { temp: `${w.ws}/a`, build: `${w.ws}/z` }), unit('B', {}, { depends_on: ['A'] })]);
  next(state);
  put(`${w.ws}/a/f`);
  const cleaner = {
    ...real,
    cleanUp: (plan, job) =>
      cleanUp(plan, {
        ...job,
        others: () => {
          if (existsSync(`${w.top}/usb`)) renameSync(`${w.top}/usb`, `${w.ws}/z`);
          return job.others();
        },
      }),
  };
  const out = workflowComplete({ state, unit: 'A', verdict: 'done', handoff: { notes: 'n' }, usage: { model: 'm', basis: 'unknown' } }, measure, cleaner);
  assert.deepEqual([out.removed.map((r) => r.path), reasons(out)], [[`${w.ws}/a`], [OLDER]]);
  assert.ok(existsSync(`${w.ws}/z/1`));
});

test('an older worktree that is moved to the named place keeps what git ignores in it', here, (t) => {
  const w = world(t);
  put(`${w.repo}/.gitignore`, '.workflow/\n*.ign\n');
  git(w.repo, 'commit', '-qam', 'two');
  git(w.repo, 'worktree', 'add', '-q', '-b', 'mine', `${w.top}/mine`);
  put(`${w.top}/mine/data.ign`);
  const wt = `${w.ws}/wt`;
  const state = open(w, [unit('A', { worktree: wt, temp: `${wt}/data.ign` }), unit('B', {}, { depends_on: ['A'] })]);
  next(state);
  mkdirSync(w.ws, { recursive: true });
  git(w.repo, 'worktree', 'move', `${w.top}/mine`, wt);
  const out = finish(state);
  assert.deepEqual([out.removed, reasons(out)], [[], [OLDER, OLDER]]);
  assert.ok(existsSync(`${wt}/data.ign`));
});

test('the note in the job file leaves out what was made after the start', here, (t) => {
  const w = world(t);
  const state = open(w, [unit('A'), unit('B', {}, { depends_on: ['A'] })]);
  put(`${w.ws}/older/1`);
  next(state);
  put(`${w.ws}/made/1`);
  assert.equal(change(state, 'update', names([`${w.ws}/older`, `${w.ws}/made`])).result, 'changed');
  assert.deepEqual(read(state).ext.bantamkit.found, [`${w.ws}/older`]);
});

test('a checkpoint with half a surrogate pair is not converted', here, (t) => {
  const w = world(t);
  const from = `${w.repo}/old.json`;
  const ck = {
    version: 1,
    job: { id: 'old', goal: 'g', done_definition: 'd', constraints: [] },
    state: { repo: { branch: 'main', head_sha: 'abc', dirty: false }, artifacts: [], external: [] },
    retro: [],
    plan: { cursor: 'U1', units: [{ id: 'U1', title: 't', status: 'todo', brief_path: 'b.md', role: 'implementer', depends_on: [], verify: 'v' }] },
    handoff: { next_action: 'n', open_questions: [], do_not: [], notes: '' },
    history: [],
  };
  const convert = () => workflowDraft({ repo: w.repo, from, write: true }, { totalMemoryBytes: 16e9, platform: 'linux' }, measure, undefined, () => null);
  ck.job.goal = 'x \ud83d';
  put(from, JSON.stringify(ck));
  assert.match(convert().reason, /old\.json or its log holds a lone surrogate, which is not text; nothing was written/);
  assert.equal(existsSync(`${w.repo}/.workflow/jobs/old.json`), false);
  ck.job.goal = 'x \ud83d\ude00';
  put(from, JSON.stringify(ck));
  assert.equal(convert().result, 'written');
});

test('evidence of a unit that ran cannot be named something else; before the run it can', here, (t) => {
  const w = world(t);
  const log = `${w.ws}/log`;
  const state = open(w, [unit('A', { evidence: `${w.ws}/wrong` }), unit('B', {}, { depends_on: ['A'] })]);
  assert.equal(change(state, 'update', names([log], 'evidence')).result, 'changed');
  next(state);
  put(`${log}/f`);
  const text = readFileSync(state, 'utf8');
  for (const paths of [names([log]), names([]), names([`${w.ws}/x`], 'evidence')])
    assert.match(change(state, 'update', paths).reason, /^unit A has run, and .*\/log is its evidence; nothing was changed; name it as evidence again/);
  assert.equal(readFileSync(state, 'utf8'), text);
  assert.equal(change(state, 'update', names([log, `${w.ws}/more`], 'evidence')).result, 'changed');
  assert.equal(change(state, 'update', { units: { A: { verify: 'true' } } }).result, 'changed');
});

test('a second file with the id of a job has no part in the rights of the first', here, (t) => {
  const w = world(t);
  const state = made(w);
  const twin = state.replace('/j.json', '/k.json');
  cpSync(state, twin);
  edit(twin, (drive, all) => {
    drive.units.B.workspace = [{ kind: 'temp', path: `${w.ws}/a` }];
    delete drive.units.A.workspace;
    all.items.B.status = 'dropped';
  });
  const [file] = recordsOf(w);
  const before = readFileSync(file, 'utf8');
  for (const out of [change(twin, 'cleanup'), change(twin, 'cleanup', { paths: [`${w.ws}/a`] }), workflowNext({ state: twin }, measure, real)])
    assert.match(out.reason, /k\.json says that it is job j, whose file is .*\/j\.json; nothing was changed; go on with that one$/);
  // one that names no path does no harm, and may go on
  edit(twin, (drive) => delete drive.units.B.workspace);
  assert.equal(change(twin, 'agree', { text: 't' }).result, 'changed');
  assert.match(change(twin, 'add', { units: [unit('C', { temp: `${w.ws}/c` })] }).notes[0], /its file has not the name of the job/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.ok(existsSync(`${w.ws}/a/f`));
});

test('a branch that is no plain name, such as one with @{1}, makes no worktree merged', here, (t) => {
  const w = world(t);
  const state = open(w, [unit('A', { worktree: `${w.ws}/a` }), unit('B', {}, { depends_on: ['A'] })]);
  git(w.repo, 'worktree', 'add', '-q', '-b', 'a', `${w.ws}/a`);
  put(`${w.ws}/a/new.txt`);
  git(`${w.ws}/a`, 'add', '.');
  git(`${w.ws}/a`, 'commit', '-q', '-m', 'two');
  next(state);
  finish(state);
  for (const branch of ['a@{0}', 'a~0', 'a^{commit}']) {
    assert.equal(change(state, 'update', { job: { branch } }).result, 'changed');
    assert.deepEqual(reasons(change(state, 'cleanup')), ['git cannot tell whether it is merged'], branch);
  }
  // its own branch is no place where it was merged
  assert.equal(change(state, 'update', { job: { branch: 'a' } }).result, 'changed');
  assert.deepEqual(reasons(change(state, 'cleanup')), ['is not merged']);
  git(w.repo, 'branch', 'side', 'a');
  assert.equal(change(state, 'update', { job: { branch: 'side' } }).result, 'changed');
  assert.deepEqual(change(state, 'cleanup').removed.map((r) => r.path), [`${w.ws}/a`]);
});

test('a job file and a checkpoint over 64 MB are not read, nor one with half a surrogate pair', here, (t) => {
  const w = world(t);
  const state = made(w);
  const text = readFileSync(state, 'utf8');
  writeFileSync(state, text.replace('"goal":"g"', '"goal":"\\udc00"'));
  assert.match(workflowNext({ state }, measure, real).reason, /it holds a lone surrogate, which is not text; nothing was changed/);
  const big = `${w.repo}/old.json`;
  writeFileSync(big, '{}');
  truncateSync(big, 64_000_001);
  const from = { repo: w.repo, from: big };
  assert.match(workflowDraft(from, { totalMemoryBytes: 16e9, platform: 'linux' }, measure, undefined, () => null).reason, /old\.json is over 64 MB, so it is not read; nothing was written$/);
});

test('records whose job file is gone are taken away; those of open jobs stay', { skip: process.platform === 'win32' }, (t) => {
  const w = world(t);
  const one = open(w, [unit('A')], w.ws, 'one');
  open(w, [unit('A')], w.ws, 'two');
  assert.equal(recordsOf(w).length, 2);
  rmSync(one);
  chmodSync(w.records, 0o755);
  open(w, [unit('A')], w.ws, 'three');
  assert.deepEqual(recordsOf(w).map((f) => read(f).state.split('/').at(-1)).sort(), ['three.json', 'two.json']);
  assert.equal(statSync(w.records).mode & 0o777, 0o700);
});

test('git runs in the repository of the file, not in one that the file names', here, (t) => {
  const w = world(t);
  const state = made(w);
  const other = `${w.top}/other`;
  cpSync(w.repo, other, { recursive: true });
  git(other, 'worktree', 'add', '-q', '-b', 'x', `${w.ws}/wt`);
  finish(state);
  edit(state, (drive) => {
    drive.job.repo = other;
    drive.units.A.workspace = [{ kind: 'worktree', path: `${w.ws}/wt` }];
    delete drive.cleanup;
  });
  const out = change(state, 'cleanup', { paths: [`${w.ws}/wt`] });
  assert.deepEqual(out.removed, []);
  assert.ok(existsSync(`${w.ws}/wt/kept.txt`));
});

test('status does not read a job file over the limit of the other readers, nor a device', here, (t) => {
  const w = world(t);
  assert.equal(REPORT_MAX_BYTES, JOB_MAX_BYTES);
  const state = made(w);
  writeFileSync(state, readFileSync(state, 'utf8') + ' '.repeat(JOB_MAX_BYTES));
  const says = /j\.json is over 4 MB, so it is not read; nothing was changed; close the job and open a new one for what is left$/;
  assert.match(workflowStatus({ state }).reason, says);
  assert.match(workflowStatus({ repo: w.repo }).jobs[0].reason, says);
  assert.equal(change(state, 'close', { cancel: true, reason: 'r' }).result, 'error', 'A runs');
  rmSync(state);
  symlinkSync('/dev/zero', state);
  assert.match(workflowStatus({ state }).reason, /it is not a file/);
  assert.match(change(state, 'cleanup').reason, /it is not a file/);
});
