// Jobs that share a workspace: no clean-up deletes what another job uses. They delete files, so every
// test works in a temp folder of its own.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync,
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const load = (name) => import(new URL(`../dist/workflow/${name}.js`, import.meta.url));
const cleanup = await load('cleanup');
const host = await load('host');
const { workflowChange } = await load('change');
const { workflowComplete } = await load('complete');
const { workflowDraft } = await load('draft');
const { workflowNext } = await load('next');

const POSIX = process.platform !== 'win32';
const here = { skip: !POSIX };
const measure = (_config, { now }) => ({ facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 }, missing: [] });
const real = { cleanUp: (plan, job) => cleanup.cleanUp(plan, job), sweepTrash: (root) => cleanup.sweepTrash(root) };

const put = (p, text = 'x') => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

/** Two repositories, `one` and `two`, and the workspace `space`. */
function world(t) {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-neighbours-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  for (const name of ['one', 'two']) {
    put(`${top}/${name}/kept.txt`);
    put(`${top}/${name}/.gitignore`, '.workflow/\nout/\n');
    git(top, 'init', '-q', '-b', 'main', name);
    git(`${top}/${name}`, 'add', '.');
    git(`${top}/${name}`, 'commit', '-q', '-m', 'one');
  }
  mkdirSync(`${top}/space`);
  return { top, one: `${top}/one`, two: `${top}/two`, ws: `${top}/space` };
}

/** A unit: `kind: path` pairs, and what else it needs. */
const unit = (id, paths, more = {}) => ({
  id,
  title: id,
  workspace: Object.entries(paths).map(([kind, path]) => ({ kind, path })),
  ...more,
});
function open(repo, id, units, root) {
  const input = { repo, job: { id, goal: 'g', workspace_root: root }, units, write: true };
  const out = workflowDraft(input, { totalMemoryBytes: 16e9, platform: 'linux' }, measure);
  assert.equal(out.result, 'written', JSON.stringify(out));
  return out.state;
}
const start = (state, units) => {
  const out = workflowNext({ state, ...(units ? { units } : {}) }, measure, real);
  assert.ok(['started', 'waiting', 'done'].includes(out.result), JSON.stringify(out));
  return out;
};
function finish(state, id, handoff = {}, cleaner = real) {
  const input = { state, unit: id, verdict: 'done', handoff: { notes: 'n', ...handoff }, usage: { model: 'm', basis: 'actual', tokens: 1, duration_ms: 1 } };
  const out = workflowComplete(input, measure, cleaner);
  assert.equal(out.result, 'recorded', JSON.stringify(out));
  return out;
}
const change = (state, op, args = {}) => workflowChange({ state, op, ...args }, measure);
/** Job j1 of `repo`: unit A with these paths has run. Answers what its clean-up says. */
function ran(w, paths, { repo = w.one, id = 'j1', cleaner = real } = {}) {
  // the tests fill the paths before the job opens; here they are the unit's own work, so it makes them
  const aside = Object.entries(paths).filter(([kind, p]) => kind === 'temp' && existsSync(p)).map(([, p]) => p);
  for (const p of aside) renameSync(p, `${w.top}/aside`);
  const state = open(repo, id, [unit('A', paths)], w.ws);
  start(state);
  for (const p of aside) {
    // what was moved is older than the unit
    cpSync(`${w.top}/aside`, p, { recursive: true, verbatimSymlinks: true });
    rmSync(`${w.top}/aside`, { recursive: true });
  }
  return { state, out: finish(state, 'A', {}, cleaner) };
}
/** The entries in the workspace; `null` when nobody has signed on. */
const signed = (w) => (existsSync(`${w.ws}/.workflow-jobs`) ? readdirSync(`${w.ws}/.workflow-jobs`).filter((n) => n.endsWith('.json')) : null);
/** Edits a job file as another version or a person may. */
const edit = (state, make) => {
  const value = JSON.parse(readFileSync(state, 'utf8'));
  make(value);
  writeFileSync(state, JSON.stringify(value));
};
const end = (state) => edit(state, (s) => (s.iterations[0].endedAt = '2026-12-25T00:00:00.000Z'));

for (const other of ['one', 'two']) {
  test(`a path that holds what a running unit of another job uses stays (repository ${other})`, here, (t) => {
    const w = world(t);
    const j2 = open(w[other], 'j2', [unit('B', { temp: `${w.ws}/t/b`, evidence: `${w.ws}/t/ev` })], w.ws);
    start(j2);
    put(`${w.ws}/t/b/f`);
    put(`${w.ws}/t/ev/log`);
    const { state, out } = ran(w, { temp: `${w.ws}/t` });
    assert.deepEqual(out.removed, []);
    assert.match(out.kept[0].reason, new RegExp(`^holds the temp path of "B" of job "j2" \\(.*/${other}/\\.workflow/jobs/j2\\.json\\)$`));
    // the answer is the same at each call
    assert.deepEqual(start(state).kept, out.kept);
    assert.ok(existsSync(`${w.ws}/t/b/f`) && existsSync(`${w.ws}/t/ev/log`));
    // once the unit is over only the evidence stays, also of a job that ended or whose file was archived
    assert.deepEqual(finish(j2, 'B').removed.map((r) => r.path), [`${w.ws}/t/b`]);
    end(j2);
    const again = (n) => ran(w, { temp: `${w.ws}/t` }, { id: `again${n}` }).out;
    assert.match(again(1).kept[0].reason, /holds the evidence path of "B" of job "j2"/);
    renameSync(j2, `${w.top}/archived.json`);
    assert.match(again(2).kept[0].reason, /holds the evidence of the job that was at .*j2\.json/);
    rmSync(`${w.ws}/t/ev`, { recursive: true });
    assert.deepEqual(again(3).removed.map((r) => r.path), [`${w.ws}/t`]);
  });
}

test('a path that lies in what another job uses stays, also a merged worktree', here, (t) => {
  const w = world(t);
  start(open(w.two, 'j2', [unit('B', { temp: `${w.ws}/t` }), unit('C', { evidence: `${w.ws}/ev` })], w.ws));
  put(`${w.ws}/t/a/f`);
  put(`${w.ws}/ev/a/f`);
  git(w.one, 'worktree', 'add', '-q', '-b', 'x', `${w.ws}/t/wt`);
  assert.match(ran(w, { temp: `${w.ws}/t/a` }, { id: 'j1' }).out.kept[0].reason, /^lies in the temp path of "B"/);
  assert.match(ran(w, { worktree: `${w.ws}/t/wt` }, { id: 'j3' }).out.kept[0].reason, /^lies in the temp path of "B"/);
  assert.match(ran(w, { temp: `${w.ws}/ev/a` }, { id: 'j4' }).out.kept[0].reason, /^lies in the evidence path of "C"/);
  assert.ok(existsSync(`${w.ws}/t/wt/kept.txt`));
});

test('a workspace in a path of another job is cleaned all the same, and that path waits for it', here, (t) => {
  const w = world(t);
  const outer = open(w.two, 'j2', [unit('B', { temp: `${w.ws}/t` })], w.ws);
  start(outer);
  const inner = open(w.one, 'j1', [unit('A', { temp: `${w.ws}/t/w/a` }), unit('C', { temp: `${w.ws}/t/w/c` })], `${w.ws}/t/w`);
  start(inner, ['A', 'C']);
  put(`${w.ws}/t/w/a/f`);
  put(`${w.ws}/t/w/c/f`);
  assert.deepEqual(finish(inner, 'A').removed.map((r) => r.path), [`${w.ws}/t/w/a`]);
  assert.match(finish(outer, 'B').kept[0].reason, /holds the state folder .*\/w\/\.workflow-jobs/);
  finish(inner, 'C');
  end(inner);
  start(inner);
  assert.deepEqual(start(outer).removed.map((r) => r.path), [`${w.ws}/t`]);
});

test('a job with a workspace further up is seen too', here, (t) => {
  const w = world(t);
  start(open(w.two, 'j2', [unit('B', { evidence: `${w.ws}/deep/w/a/ev` })], w.ws));
  const inner = open(w.one, 'j1', [unit('A', { temp: `${w.ws}/deep/w/a` })], `${w.ws}/deep/w`);
  start(inner);
  put(`${w.ws}/deep/w/a/ev/log`);
  assert.match(finish(inner, 'A').kept[0].reason, /holds the evidence path of "B" of job "j2"/);
});

test('a job file or an entry that cannot be read: nothing is deleted, and the file is named', here, (t) => {
  const w = world(t);
  const state = open(w.one, 'j1', [unit('D', { temp: `${w.ws}/d` })], w.ws);
  start(state);
  put(`${w.ws}/d/f`);
  const bad = `${w.one}/.workflow/jobs/bad.json`;
  const entry = `${w.ws}/.workflow-jobs/bad.json`;
  const texts = ['', '{', '[]', '{"items":{},"iterations":[],"ext":{}}', '\ufffd'];
  for (const text of texts) {
    put(bad, text);
    const { kept, removed } = text === '' ? finish(state, 'D') : start(state);
    assert.deepEqual([removed, kept.map((k) => k.reason)], [[], [`cannot tell what other jobs use: ${bad} cannot be read`]], text);
  }
  rmSync(bad);
  for (const text of [...texts, '{"state":1,"evidence":[]}', '{"state":"/x","evidence":[1]}']) {
    put(entry, text);
    assert.match(start(state).kept[0].reason, /\.workflow-jobs\/bad\.json cannot be read$/, text);
  }
  writeFileSync(entry, Buffer.from([0xff, 0xfe]));
  assert.equal(start(state).kept.length, 1);
  put(entry, JSON.stringify({ state: `${w.top}/gone.json`, evidence: [] }));
  assert.equal(start(state).removed.length, 1);
});

test('an entry that names a pipe is not read', here, (t) => {
  const w = world(t);
  assert.equal(spawnSync('mkfifo', [`${w.top}/pipe`]).status, 0);
  const state = open(w.one, 'j1', [unit('A', { temp: `${w.ws}/a` })], w.ws);
  start(state);
  put(`${w.ws}/a/f`);
  put(`${w.ws}/.workflow-jobs/other.json`, JSON.stringify({ state: `${w.top}/pipe`, evidence: [] }));
  assert.match(finish(state, 'A').kept[0].reason, /^cannot tell what other jobs use: .*\/pipe cannot be read$/);
});

test('another name of the path: a link, another case, a path that is not there yet', here, (t) => {
  const w = world(t);
  const j2 = open(w.two, 'j2', [unit('B', { temp: `${w.ws}/link/b` })], w.ws);
  start(j2);
  put(`${w.ws}/t/b/f`);
  symlinkSync(`${w.ws}/t`, `${w.ws}/link`);
  assert.match(ran(w, { temp: `${w.ws}/t` }, { id: 'a1' }).out.kept[0].reason, /holds the temp path of "B"/);
  assert.match(ran(w, { temp: `${w.ws}/t/b` }, { id: 'a2' }).out.kept[0].reason, /is the temp path of "B"/);
  // B has not made it yet
  rmSync(`${w.ws}/t/b`, { recursive: true });
  assert.match(ran(w, { temp: `${w.ws}/t` }, { id: 'a3' }).out.kept[0].reason, /holds the temp path of "B"/);
  // a link that a job declared must stay as a link too
  const j3 = open(w.two, 'j3', [unit('C', { temp: `${w.ws}/u/l` })], w.ws);
  start(j3);
  mkdirSync(`${w.ws}/u`);
  symlinkSync(`${w.top}/nowhere`, `${w.ws}/u/l`);
  assert.match(ran(w, { temp: `${w.ws}/u` }, { id: 'a4' }).out.kept[0].reason, /holds the temp path of "C"/);
  put(`${w.top}/elsewhere/f`);
  start(open(w.two, 'j5', [unit('E', { temp: `${w.ws}/v/l` })], w.ws));
  mkdirSync(`${w.ws}/v`);
  symlinkSync(`${w.top}/elsewhere`, `${w.ws}/v/l`);
  assert.match(ran(w, { temp: `${w.ws}/v` }, { id: 'a6' }).out.kept[0].reason, /holds the temp path of "E"/);
  if (!existsSync(`${w.ws}/T`)) return;
  start(open(w.two, 'j4', [unit('D', { temp: `${w.ws}/CASE/New/x` })], w.ws));
  put(`${w.ws}/case/f`);
  assert.match(ran(w, { temp: `${w.ws}/case` }, { id: 'a5' }).out.kept[0].reason, /holds the temp path of "D"/);
});

test('briefs, handed-off files and a worktree under review of an open job stay', here, (t) => {
  const w = world(t);
  put(`${w.ws}/b/B.md`);
  git(w.two, 'worktree', 'add', '-q', '-b', 'x', `${w.ws}/wt/x`);
  const j2 = open(
    w.two,
    'j2',
    [
      unit('W', { worktree: `${w.ws}/wt/x` }),
      unit('B', { temp: `${w.ws}/free` }, { brief_path: `${w.ws}/b/B.md`, depends_on: ['W'] }),
      { id: 'R', title: 'r', role: 'reviewer', reviews: ['W'], depends_on: ['B'] },
    ],
    w.ws,
  );
  start(j2);
  put(`${w.ws}/h/out.json`);
  finish(j2, 'W', { produced: [{ kind: 'file', ref: `${w.ws}/h/out.json` }] });
  const says = (paths, id) => ran(w, paths, { id }).out.kept.map((k) => k.reason)[0];
  assert.match(says({ temp: `${w.ws}/b` }, 'a1'), /holds the brief of "B" of job "j2"/);
  assert.match(says({ temp: `${w.ws}/h` }, 'a2'), /holds ".*out\.json", which "W" of job "j2" .* handed off/);
  assert.match(says({ temp: `${w.ws}/wt` }, 'a3'), /holds the worktree path of "W" of job "j2"/);
  end(j2);
  assert.equal(says({ temp: `${w.ws}/b` }, 'a4'), undefined);
});

test('a job that comes while a path is checked, or right when it is moved, keeps it', here, (t) => {
  const w = world(t);
  const at = (step, make) => {
    let armed = true;
    const machine = { ...host, namesIn: (p) => readdirSync(p) };
    const inner = machine[step];
    machine[step] = (...args) => {
      const answer = inner(...args);
      if (armed) make();
      armed = false;
      return answer;
    };
    return { ...real, cleanUp: (plan, job) => cleanup.cleanUp(plan, job, machine) };
  };
  let n = 0;
  const comes = () => {
    n += 1;
    start(open(w.two, `new${n}`, [unit('B', { temp: `${w.ws}/t${n}/b` })], w.ws));
  };
  put(`${w.ws}/t1/f`);
  const early = ran(w, { temp: `${w.ws}/t1` }, { id: 'a1', cleaner: at('usersOf', comes) });
  assert.match(early.out.kept[0].reason, /holds the temp path of "B" of job "new1"/);
  put(`${w.ws}/t2/f`);
  const late = ran(w, { temp: `${w.ws}/t2` }, { id: 'a2', cleaner: at('rename', comes) });
  assert.equal(late.out.kept[0].reason, 'another job changed while it was moved');
  assert.ok(existsSync(`${w.ws}/t1/f`) && existsSync(`${w.ws}/t2/f`));
  assert.match(start(late.state).kept[0].reason, /holds the temp path of "B" of job "new2"/);
  assert.equal(existsSync(`${w.ws}/.workflow-trash`), false);
});

test('a job signs on before its first unit starts, and off when it ended without evidence', here, (t) => {
  const w = world(t);
  // the workspace lies in the repository: its status stays clean
  const root = `${w.one}/space`;
  const j1 = open(w.one, 'j1', [unit('A', { temp: `${root}/a`, evidence: `${root}/ev` })], root);
  const here1 = { ws: root };
  assert.equal(signed(here1), null);
  start(j1);
  const [name] = signed(here1);
  assert.deepEqual(JSON.parse(readFileSync(`${root}/.workflow-jobs/${name}`, 'utf8')), { state: j1, evidence: [`${root}/ev`] });
  assert.equal(git(w.one, 'status', '--porcelain'), '');
  put(`${root}/ev/f`);
  finish(j1, 'A');
  end(j1);
  start(j1);
  assert.deepEqual(signed(here1), [name], 'its evidence is still there');
  rmSync(`${root}/ev`, { recursive: true });
  start(j1);
  assert.equal(signed(here1), null);
  assert.deepEqual(readdirSync(root), []);
  // another job signs an ended one off
  const j2 = open(w.two, 'j2', [unit('A', { temp: `${w.ws}/a` })], w.ws);
  start(j2);
  finish(j2, 'A');
  end(j2);
  put(`${w.ws}/b/f`);
  const { state } = ran(w, { temp: `${w.ws}/b` }, { id: 'j3' });
  assert.equal(signed(w).length, 1);
  end(state);
  start(state);
  assert.equal(signed(w), null);
});

test('no unit starts when the job cannot sign on', here, (t) => {
  const w = world(t);
  const state = open(w.one, 'j1', [unit('A', { temp: `${w.ws}/a` })], w.ws);
  put(`${w.ws}/.workflow-jobs`);
  const out = workflowNext({ state }, measure, real);
  assert.deepEqual([out.result, JSON.parse(readFileSync(state, 'utf8')).items.A.status], ['error', 'todo']);
  assert.match(out.reason, /\.workflow-jobs cannot be written to, .*; nothing was changed; make it a folder/);
});
