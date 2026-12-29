// `workflow_change` (J105-BA6): one test per op for the good case and for a refusal that writes nothing.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { complete, next } from 'ex-workflow';

import { workflowChange } from '../dist/workflow/change.js';
import { workflowComplete } from '../dist/workflow/complete.js';
import { cleanUp, sweepTrash } from '../dist/workflow/cleanup.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { openEngine, parseState, serialize } from '../dist/workflow/engine.js';
import { measure as machine } from '../dist/workflow/facts.js';
import { workflowNext } from '../dist/workflow/next.js';
import { workflowPlan } from '../dist/workflow/plan.js';
import { readJob, withJob } from '../dist/workflow/store.js';
import { accountingOf } from '../dist/workflow/tooltypes.js';

const free = { freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 };
const measure = (_config, { now, treeFolder }) => ({
  facts: { now, ...free, ...(treeFolder === undefined ? {} : { tree: 'tree1' }) },
  missing: [],
});
const STATE = '.workflow/jobs/job106.json';
const cleaner = { cleanUp, sweepTrash };
const UNITS = [
  { id: 'A', title: 'index' },
  { id: 'B', title: 'search', depends_on: ['A'] },
];

function folder(t, name) {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), `bk-workflow-change-${name}-`)));
  t.after(() => rmSync(made, { recursive: true, force: true }));
  return made;
}
function open(t, units = UNITS, job = {}) {
  const repo = folder(t, 'repo');
  const before = process.cwd();
  process.chdir(repo);
  t.after(() => process.chdir(before));
  const out = workflowDraft(
    { job: { id: 'job106', goal: 'faster recall', ...job }, units, write: true },
    { totalMemoryBytes: 16e9, platform: 'linux' },
    measure,
  );
  assert.equal(out.result, 'written', JSON.stringify(out));
  return join(repo, STATE);
}
const load = (path) => parseState(readJob(path), path);
const through = (path, make) =>
  withJob(path, (text) => serialize(make(parseState(text, path), openEngine({ now: new Date().toISOString(), ...free, tree: 'tree1' }))));
const start = (path, ...items) => through(path, (s, e) => next(s, e.methodology, { now: e.now, items }).state);
const finish = (path, unit, verdict = 'done', more = {}) =>
  through(path, (s, e) => {
    const { role } = s.items[unit];
    const handoff = { item: unit, role, verdict, produced: [], notes: 'n', do_not: [], open_questions: [], ...more };
    const run = accountingOf({ model: 'm', basis: 'actual', tokens: 100 }, { unit, role, startedAt: e.now, endedAt: e.now });
    return complete(s, e.methodology, handoff, run, e.now).state;
  });
const done = (path, unit, verdict, more) => {
  start(path, unit);
  finish(path, unit, verdict, more);
};

/** Starts a unit as the tool does, so that this machine knows when. */
const begin = (...units) => {
  const out = workflowNext({ state: STATE, units }, measure, { cleanUp, sweepTrash });
  assert.equal(out.result, 'started', JSON.stringify(out));
};

const call = (op, args, how = measure) => workflowChange({ state: STATE, op, args }, how);
function ok(op, args, how) {
  const out = call(op, args, how);
  assert.equal(out.result, 'changed', JSON.stringify(out));
  return out;
}
/** Refused with a sentence that matches, and the file is byte for byte the same. */
function refused(path, op, args, pattern, how) {
  const before = readFileSync(path);
  const out = call(op, args, how);
  assert.equal(out.result, 'error', JSON.stringify(out));
  assert.match(out.reason, pattern);
  assert.deepEqual(readFileSync(path), before);
}
const ext = (path) => load(path).ext.drive;
const status = (path, unit) => load(path).items[unit].status;

test('an unknown op, an unknown field and a missing field are refused', (t) => {
  const path = open(t);
  refused(path, 'finish', {}, /op "finish" is unknown; ops: add, update,/);
  refused(path, 'toString', {}, /is unknown/);
  refused(path, 'drop', { unit: 'A', reason: 'r', force: true }, /drop does not take "force"; it takes unit, reason, waiting/);
  refused(path, 'drop', { unit: 'A' }, /drop needs "reason"/);
  refused(path, 'block', { unit: 'A', reason: 7 }, /block\.reason must be a text/);
  refused(path, 'review', [], /review must be an object/);
});

test('add', (t) => {
  const path = open(t);
  const out = ok('add', { units: [{ id: 'C', title: 'docs', estimate: { tokens: 5, duration_ms: 9 } }] });
  assert.deepEqual(out.changed, ['C']);
  assert.deepEqual(out.ready, ['A', 'C']);
  assert.deepEqual(ext(path).units.C.estimate, { tokens: 5, durationMs: 9 });
  refused(path, 'add', { units: [{ id: 'D', title: 'd', dependsOn: ['A'] }] }, /does not take "dependsOn"; it takes id, title/);
  refused(path, 'add', { units: [{ id: 'A', title: 'again' }] }, /A/);
});

test('update', (t) => {
  const path = open(t);
  const out = ok('update', {
    job: { goal: 'new', done_rows: [{ text: 'rows', n: 0, of: 2 }] },
    budget: { duration_ms: 1000 },
    units: { B: { verify: 'npm test' } },
  });
  assert.deepEqual(out.changed, ['B']);
  assert.equal(ext(path).job.goal, 'new');
  assert.equal(ext(path).job.done_rows.R1.of, 2);
  assert.equal(load(path).iterations[0].budget.wallclockMs, 1000);
  refused(path, 'update', { units: { B: { title: 't' } } }, /does not take "title"/);
  refused(path, 'update', { budget: { token: 1 } }, /does not take "token"/);
  refused(path, 'update', {}, /changes nothing/);
});

test('update: a branch forgotten in the draft can be given later', (t) => {
  const path = open(t);
  ok('update', { job: { branch: 'release' } });
  assert.equal(load(path).ext.bantamkit.branch, 'release');
  ok('update', { job: { branch: 'main', goal: 'new' } });
  assert.equal(load(path).ext.bantamkit.branch, 'main');
  assert.equal(ext(path).job.goal, 'new');
  refused(path, 'update', { job: { branch: '' } }, /update\.job\.branch must be a text/);
});

test('agree', (t) => {
  const path = open(t);
  ok('agree', { text: 'commit per unit' });
  assert.deepEqual(load(path).agreements, ['commit per unit']);
  refused(path, 'agree', {}, /agree needs a text/);
});

test('drop: waiting is needed when another unit waits', (t) => {
  const path = open(t);
  refused(path, 'drop', { unit: 'A', reason: 'no' }, /B depend.*args\.waiting/);
  refused(path, 'drop', { unit: 'A', reason: 'no', waiting: 'all' }, /not a choice/);
  const out = ok('drop', { unit: 'A', reason: 'no', waiting: 'release' });
  assert.deepEqual(out.changed, ['A', 'B']);
  assert.deepEqual(out.ready, ['B']);
});

test('release', (t) => {
  const path = open(t);
  refused(path, 'release', { unit: 'A', reason: 'gone' }, /A/);
  start(path, 'A');
  ok('release', { unit: 'A', reason: 'gone' });
  assert.equal(status(path, 'A'), 'todo');
});

test('assign', (t) => {
  const path = open(t);
  start(path, 'A');
  ok('assign', { unit: 'A', agent_id: 'agent-7' });
  assert.equal(ext(path).runs.at(-1).agent_id, 'agent-7');
  refused(path, 'assign', { unit: 'Z', agent_id: 'a' }, /Z/);
});

test('usage', (t) => {
  const path = open(t);
  done(path, 'A');
  ok('usage', { run: 'A#1', tokens: 900, duration_ms: 5, tool_uses: 3 });
  const line = load(path).accounting.at(-1);
  assert.deepEqual([line.tokensIn, line.tokensOut, line.durationMs], [900, 0, 5]);
  refused(path, 'usage', { run: 'Z#1', tokens: 1 }, /no run "Z#1"/);
  refused(path, 'usage', { run: 'A#1', tokens: 1, tokens_in: 1 }, /total or the two parts/);
  refused(path, 'usage', { run: 'A#1', tokensIn: 1 }, /does not take "tokensIn"/);
});

test('check: the host gives the tree', (t) => {
  const path = open(t, UNITS, { checks: { lint: { command: 'npm run lint' } } });
  const repo = process.cwd();
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q');
  writeFileSync(join(repo, '.gitignore'), '.workflow/\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'one');
  writeFileSync(join(repo, 'new'), '');
  refused(path, 'check', { check: 'lint', passed: true }, /check needs a commit: .* has uncommitted changes/, machine);
  rmSync(join(repo, 'new'));
  ok('check', { check: 'lint', passed: true }, machine);
  assert.equal(ext(path).check_results[0].tree, String(git('rev-parse', 'HEAD^{tree}')).trim());
  refused(path, 'check', { check: 'lint', passed: true, tree: 'mine' }, /does not take "tree"/);
  refused(path, 'check', { check: 'nope', passed: true }, /no check "nope"/);
  refused(path, 'check', { check: 'lint', passed: true, unit: 'Z' }, /Z/);
});

test('check: with a unit, the tree is that of its worktree', (t) => {
  const root = folder(t, 'ws');
  const wt = join(root, 'wt');
  open(t, [{ id: 'A', title: 'a', workspace: [{ path: wt, kind: 'worktree' }] }], {
    workspace_root: root,
    checks: { lint: { command: 'l' } },
  });
  const asked = [];
  const spy = (config, what) => (asked.push(what.treeFolder), measure(config, what));
  ok('check', { check: 'lint', passed: true, unit: 'A' }, spy);
  ok('check', { check: 'lint', passed: true }, spy);
  assert.deepEqual(asked, [wt, process.cwd()]);
});

test('check: a refusal of complete names the unit; without it, a check that helps no unit is refused', (t) => {
  const root = folder(t, 'root');
  const wt = join(root, 'a');
  const units = [{ id: 'A', title: 'a', checks: ['lint'], workspace: [{ path: wt, kind: 'worktree' }] }];
  const path = open(t, units, { workspace_root: root, checks: { lint: { command: 'l' } } });
  const byFolder = (_config, { now, treeFolder }) => ({
    facts: { now, ...free, ...(treeFolder === undefined ? {} : { tree: treeFolder === wt ? 'w' : 'r' }) },
    missing: [],
  });
  start(path, 'A');
  refused(path, 'check', { check: 'lint', passed: true }, /without args\.unit .* call again with args\.unit, one of: "A"$/, byFolder);
  const end = () =>
    workflowComplete(
      { state: STATE, unit: 'A', verdict: 'done', handoff: { notes: 'n' }, usage: { model: 'm', basis: 'unknown' } },
      byFolder,
      { cleanUp: () => ({ results: [], waiting: [] }), sweepTrash: () => true },
    );
  assert.match(end().reason, /has not run.*workflow_change \{"op": "check", .*"unit": "A"\}\}$/);
  ok('check', { check: 'lint', passed: false, unit: 'A' }, byFolder);
  assert.match(end().reason, /failed on tree w.*"unit": "A"\}\}$/);
  ok('check', { check: 'lint', passed: true, unit: 'A' }, byFolder);
  assert.equal(end().result, 'recorded');
  // with no open unit left, and for a close check, the repository's tree is what counts
  ok('check', { check: 'lint', passed: true }, byFolder);
});

test('cleanup: a second one judges a kept path again, next does not', (t) => {
  const root = folder(t, 'root');
  const wt = join(root, 'a');
  const path = open(t, [{ id: 'A', title: 'a', workspace: [{ path: wt, kind: 'worktree' }] }, { id: 'B', title: 'b' }], {
    workspace_root: root,
  });
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', ...args], { cwd, stdio: 'pipe' });
  git('.', 'init', '-q', '-b', 'main');
  writeFileSync('.gitignore', '.workflow/\n');
  git('.', 'add', '.gitignore');
  git('.', 'commit', '-qm', 'i');
  begin('A');
  git('.', 'worktree', 'add', '-q', '-b', 'a', wt);
  writeFileSync(join(wt, 'f'), '1');
  git(wt, 'add', 'f');
  git(wt, 'commit', '-qm', 'a');
  finish(path, 'A');
  assert.match(ok('cleanup', {}, machine).kept[0].reason, /not merged/);
  git('.', 'merge', '-q', 'a');
  assert.deepEqual(workflowNext({ state: STATE }, machine, cleaner).removed, []);
  assert.equal(existsSync(wt), true);
  assert.equal(ok('cleanup', {}, machine).removed[0].path, wt);
  assert.equal(existsSync(wt), false);
  assert.deepEqual(ok('cleanup', {}, machine).removed, []);
});

test('close {cancel}: refused while a unit runs, else it cleans up first and names what stays', (t) => {
  const root = folder(t, 'root');
  const at = (name) => join(root, name);
  const temp = (name) => ({ path: at(name), kind: 'temp' });
  const path = open(
    t,
    [
      { id: 'A', title: 'a', workspace: [temp('a'), { path: at('a-ev'), kind: 'evidence' }] },
      { id: 'B', title: 'b', workspace: [temp('b')] },
      { id: 'C', title: 'c', workspace: [temp('c')] },
      { id: 'D', title: 'd' },
    ],
    { workspace_root: root },
  );
  execFileSync('git', ['init', '-q'], { stdio: 'pipe' });
  begin('A');
  for (const name of ['a', 'a-ev', 'b', 'c']) mkdirSync(at(name));
  finish(path, 'A');
  done(path, 'B', 'blocked');
  start(path, 'D');
  const cancel = { cancel: true, reason: 'enough' };
  refused(path, 'close', cancel, /cancelled while units run: D; .*workflow_change op release/, machine);
  assert.equal(existsSync(at('a')), true);
  ok('release', { unit: 'D', reason: 'stopped' });
  const out = ok('close', cancel, machine);
  assert.deepEqual(out.removed.map((r) => r.path), [at('a')]);
  assert.deepEqual(out.kept.map((k) => k.path), [at('a-ev'), at('b'), at('c')]);
  assert.match(out.kept[1].reason, /unit B is blocked/);
  assert.equal(existsSync(at('a')), false);
  assert.equal(existsSync(at('b')), true);
  refused(path, 'cleanup', {}, /is closed/);
});

test('cleanup: a migrated job counts a worktree merged into its branch', (t) => {
  const root = folder(t, 'ws');
  const wt = join(root, 'wt');
  const path = open(t, [{ id: 'A', title: 'a', workspace: [{ path: wt, kind: 'worktree' }] }], { workspace_root: root });
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });
  const repo = process.cwd();
  writeFileSync(join(repo, '.gitignore'), '.workflow/\n');
  git(repo, 'init', '-q');
  git(repo, 'add', '.gitignore');
  git(repo, 'commit', '-qm', 'one');
  begin('A');
  git(repo, 'worktree', 'add', '-q', '-b', 'unit', wt);
  git(wt, 'commit', '-qm', 'two', '--allow-empty');
  git(repo, 'branch', 'job', 'unit');
  finish(path, 'A');
  through(path, (s) => ({ ...s, ext: { ...s.ext, bantamkit: { migrated: { repo: { branch: 'job' } } } } }));
  const out = ok('cleanup', {});
  assert.deepEqual(out.removed.map((r) => r.path), [wt], JSON.stringify(out.kept));
  assert.ok(!existsSync(wt));
});

test('measure', (t) => {
  const path = open(t, UNITS, { done_rows: [{ text: 'rows', n: 0, of: 3 }] });
  ok('measure', { row: 'R1', n: 2 });
  assert.equal(ext(path).job.done_rows.R1.n, 2);
  refused(path, 'measure', { row: 'R9', n: 1 }, /no row "R9"/);
});

test('answer: a person answers a question unit', (t) => {
  const path = open(t);
  done(path, 'A', 'escalate', { open_questions: ['which index?'] });
  const question = Object.values(load(path).items).find((i) => i.type === 'question').id;
  refused(path, 'answer', { question: 'A', text: 'x', by: 'Kim' }, /not a question/);
  const out = ok('answer', { question, text: 'the first', by: 'Kim' });
  assert.ok(out.changed.includes(question));
  assert.equal(status(path, question), 'done');
  assert.equal(load(path).accounting.length, 1, 'an answer is no run');
});

test('feedback and lessons', (t) => {
  const path = open(t);
  done(path, 'A');
  refused(path, 'feedback', { unit: 'A' }, /feedback answers nothing/);
  ok('feedback', { unit: 'A', lessons: [{ text: 'small units', scope: 'policy' }], nothing: ['second gate'] });
  refused(path, 'lessons', { adopt: ['L9'] }, /L9/);
  ok('lessons', { adopt: ['L1'], nothing: [{ id: 'N1', answer: 'no', because: 'needed' }] });
  assert.equal(load(path).lessons[0].status, 'adopted');
  assert.equal(ext(path).brought_nothing[0].answer, 'no');
});

test('review', (t) => {
  const path = open(t);
  refused(path, 'review', {}, /no finished unit waits/);
  done(path, 'A');
  const out = ok('review', {});
  assert.equal(out.changed.length, 1);
  assert.deepEqual(ext(path).units[out.changed[0]].reviews, ['A']);
});

test('block and unblock on a running unit: the run is recorded once', (t) => {
  const path = open(t);
  start(path, 'A');
  refused(path, 'unblock', { unit: 'A' }, /no open blocker/);
  ok('block', { unit: 'A', reason: 'no disk' });
  assert.equal(status(path, 'A'), 'blocked');
  ok('unblock', { unit: 'A' });
  assert.equal(status(path, 'A'), 'todo');
  const released = () => load(path).events.filter((e) => e.type === 'item.released').length;
  assert.deepEqual([released(), load(path).iterations[0].spent.turns], [1, 1]);
  // the next ceremony settles the run into the books
  ok('agree', { text: 'x' });
  assert.equal(ext(path).runs.filter((r) => r.item === 'A').length, 1);
  assert.deepEqual([released(), load(path).iterations[0].spent.turns], [1, 1]);
  done(path, 'A');
  refused(path, 'block', { unit: 'A', reason: 'late' }, /is done and cannot be blocked/);
});

test('depends', (t) => {
  const path = open(t, [{ id: 'A', title: 'a' }, { id: 'B', title: 'b' }, { id: 'C', title: 'c', depends_on: ['B'] }]);
  const out = ok('depends', { unit: 'B', on: ['A'] });
  assert.deepEqual(out.ready, ['A']);
  refused(path, 'depends', { unit: 'A', on: ['C'] }, /would wait for "C"/);
  refused(path, 'depends', { unit: 'A', on: ['A'] }, /would wait for itself/);
  refused(path, 'depends', { unit: 'A', on: 'B' }, /list of unit ids/);
  refused(path, 'depends', { unit: 'A', on: ['Z'] }, /depends_on names unknown unit\(s\) Z/);
  ok('depends', { unit: 'B', on: [] });
  assert.deepEqual(load(path).items.B.dependsOn, []);
  start(path, 'A');
  refused(path, 'depends', { unit: 'A', on: ['B'] }, /"A" is in_progress.*leave its dependencies as they are, or/);
  finish(path, 'A', 'partial');
  ok('depends', { unit: 'A', on: ['B'] });
});

test('stop, then next starts nothing, then resume', (t) => {
  const path = open(t);
  refused(path, 'resume', { text: 'go', by: 'Kim' }, /is not stopped/);
  refused(path, 'stop', {}, /stop needs "question"/);
  assert.deepEqual(ok('stop', { question: 'wait for the owner?' }).ready, []);
  assert.equal(workflowPlan({ state: STATE }, measure).result, 'stopped');
  const held = next(load(path), openEngine({ now: new Date().toISOString(), ...free }).methodology, {});
  assert.equal(held.briefs.length, 0);
  refused(path, 'answer', { question: load(path).pending[0].id, text: 'x', by: 'Kim' }, /op resume/);
  assert.deepEqual(ok('resume', { text: 'go', by: 'Kim' }).ready, ['A']);
});

test('cleanup deletes what a finished unit left', (t) => {
  const root = folder(t, 'ws');
  const tmp = join(root, 'a-tmp');
  const path = open(t, [{ id: 'A', title: 'a', workspace: [{ path: tmp, kind: 'temp' }] }], { workspace_root: root });
  begin('A');
  mkdirSync(tmp);
  writeFileSync(join(tmp, 'x'), '12345');
  assert.deepEqual(ok('cleanup', {}).removed, [], 'the unit is open');
  assert.ok(existsSync(tmp));
  finish(path, 'A');
  refused(path, 'cleanup', { unit: 'Z' }, /Z/);
  refused(path, 'cleanup', { path: tmp }, /does not take "path"/);
  const out = ok('cleanup', { unit: 'A' });
  assert.deepEqual(out.removed, [{ unit: 'A', path: tmp, bytes: 5 }], JSON.stringify(out.kept));
  assert.ok(!existsSync(tmp));
  assert.ok(!existsSync(join(root, '.workflow-trash')), 'the trash is swept');
});

test('close: refused while a unit, a check or a lesson is open, with the names', (t) => {
  const path = open(t, [{ id: 'A', title: 'a' }], { checks: { lint: { command: 'l' } }, close_checks: ['lint'] });
  refused(path, 'close', {}, /unfinished: A/);
  done(path, 'A', 'done', {});
  ok('feedback', { unit: 'A', lessons: [{ text: 'small units', scope: 'policy' }], nothing: [] });
  refused(path, 'close', {}, /check "lint" has not run.*lesson L1/);
  refused(path, 'close', { cancel: true }, /needs a reason/);
  ok('check', { check: 'lint', passed: true });
  ok('lessons', { dismiss: ['L1'] });
  ok('close', {});
  assert.equal(load(path).iterations[0].outcome, 'completed');
});

test('notes: the warnings of a ceremony, and no field without one', (t) => {
  const path = open(t, UNITS, { checks: { lint: { command: 'l' } } });
  assert.ok(!('notes' in ok('check', { check: 'lint', passed: true })));
  assert.match(ok('check', { check: 'lint', passed: false }).notes[0], /passed before on the same tree/);
  done(path, 'A', 'escalate', { open_questions: ['which index?'] });
  const out = ok('drop', { unit: 'A', reason: 'no', waiting: 'release' });
  assert.match(out.notes.join(), /question\(s\) .* still open/);
});

const EVERY_OP = {
  add: { units: [{ id: 'C', title: 'c' }] },
  update: { job: { goal: 'g' } },
  agree: { text: 't' },
  drop: { unit: 'A', reason: 'r' },
  release: { unit: 'A', reason: 'r' },
  assign: { unit: 'A' },
  usage: { run: 'A#1', tokens: 1 },
  check: { check: 'lint', passed: true },
  measure: { row: 'R1', n: 1 },
  answer: { question: 'A', text: 't', by: 'Kim' },
  feedback: { unit: 'A', nothing: [] },
  lessons: { adopt: ['L1'] },
  review: {},
  block: { unit: 'A', reason: 'r' },
  unblock: { unit: 'A' },
  depends: { unit: 'B', on: [] },
  cleanup: {},
  stop: { question: 'q' },
  resume: { text: 't', by: 'Kim' },
  close: {},
};

test('a closed or cancelled job takes none of the 20 ops', async (t) => {
  assert.equal(Object.keys(EVERY_OP).length, 20);
  for (const [how, end] of [['completed', {}], ['cancelled', { cancel: true, reason: 'r' }]]) {
    await t.test(how, (t) => {
      const path = open(t, how === 'completed' ? [] : UNITS);
      ok('close', end);
      assert.equal(load(path).iterations[0].outcome, how);
      for (const [op, args] of Object.entries(EVERY_OP))
        refused(path, op, args, /^job "job106" is closed; nothing was changed/);
    });
  }
});

test('a refusal of the store comes through', (t) => {
  open(t);
  const other = workflowChange({ state: 'elsewhere.json', op: 'cleanup' }, measure);
  assert.equal(other.result, 'error');
  const out = workflowChange({ state: '.workflow/jobs/none.json', op: 'review' }, measure);
  assert.match(out.reason, /no job at .*none\.json/);
});
