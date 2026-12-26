// `workflow_next` and `workflow_complete` (J105-BA5). They delete files, so every test works in a
// temp folder of its own, and none names a real worktree.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { raisePending, writeExt } from 'ex-workflow';

import * as cleanup from '../dist/workflow/cleanup.js';
import { workflowComplete } from '../dist/workflow/complete.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { openEngine, parseState, serialize } from '../dist/workflow/engine.js';
import * as facts from '../dist/workflow/facts.js';
import { nameLine, workflowNext } from '../dist/workflow/next.js';
import { withJob } from '../dist/workflow/store.js';
import { oneLine } from '../dist/textutil.js';

const url = (name) => new URL(`../dist/workflow/${name}.js`, import.meta.url).href;
const ROOMY = { freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 };
const measure = (_config, { now }) => ({ facts: { now, ...ROOMY }, missing: [] });
/** The machine is roomy, the tree is the real one. */
const measureTree = (_config, call) => {
  const found = facts.measure({}, call);
  return { ...found, facts: { ...found.facts, ...ROOMY } };
};
/** Nothing in these tests may be deleted unless the test passes the real one. */
const noCleaner = { cleanUp: () => assert.fail('nothing was to be cleaned'), sweepTrash: () => true };
const real = { cleanUp: cleanup.cleanUp, sweepTrash: cleanup.sweepTrash };

const at = (minute) => new Date(Date.UTC(2026, 11, 25, 0, minute)).toISOString();

function fresh(t) {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-run-')));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const repo = join(top, 'repo');
  const root = join(top, 'space');
  mkdirSync(repo);
  mkdirSync(root);
  return { top, repo, root };
}
function open(repo, units, job = {}, config = {}) {
  const out = workflowDraft(
    { repo, job: { id: 'job106', goal: 'faster recall', ...job }, units, config, write: true },
    { totalMemoryBytes: 16e9, platform: 'linux' },
    measure,
    at(0),
  );
  assert.equal(out.result, 'written', JSON.stringify(out));
  return out.state;
}
const stateOf = (path) => JSON.parse(readFileSync(path, 'utf8'));
const seal = (path) => [readFileSync(path, 'utf8'), statSync(path, { bigint: true }).mtimeNs];
/** A change of the job through ex-workflow, as another tool makes it. */
const change = (path, make) =>
  withJob(path, (text) => serialize(make(parseState(text, path), openEngine({ now: at(1), ...ROOMY }))));
const start = (state, input = {}, cleaner = noCleaner, now = at(1)) => workflowNext({ state, ...input }, measure, cleaner, now);
const USAGE = { model: 'm', basis: 'actual', tokens: 100, duration_ms: 1000 };
const input = (state, unit, over = {}) => ({ state, unit, verdict: 'done', handoff: { notes: 'n' }, usage: USAGE, ...over });
const finish = (state, unit, over = {}, cleaner = noCleaner, now = at(11)) =>
  workflowComplete(input(state, unit, over), measureTree, cleaner, now);
/** A refusal that has not touched the file. */
function refuses(path, call, expected) {
  const before = seal(path);
  const out = call();
  assert.equal(out.result, 'error', JSON.stringify(out));
  if (typeof expected === 'string') assert.equal(out.reason, expected);
  else assert.match(out.reason, expected);
  assert.deepEqual(Object.keys(out), ['result', 'reason']);
  assert.deepEqual(seal(path), before);
}
const put = (file, text = 'x') => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, text));
function git(folder, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: folder, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function gitRepo(repo) {
  git(repo, 'init', '-q', '-b', 'main');
  put(`${repo}/.gitignore`, '.workflow/\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'one');
}

const THREE = [
  { id: 'A', title: 'a' },
  { id: 'B', title: 'b', depends_on: ['A'] },
  { id: 'C', title: 'c' },
];

// ----------------------------------------------------------------------------------- next

test('next: starts one unit, and the plan order goes on; the default of max is 1', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE, { models: { implementer: ['m', 'k'] } });
  const out = start(path);
  assert.deepEqual(Object.keys(out), ['result', 'briefs', 'held', 'questions', 'removed', 'kept']);
  assert.equal(out.result, 'started');
  assert.deepEqual(out.briefs.map(({ unit, role, models }) => ({ unit, role, models })), [{ unit: 'A', role: 'implementer', models: ['m', 'k'] }]);
  assert.deepEqual(out.held, [{ unit: 'B', reason: 'dependency', why: 'waits for A' }]);
  assert.deepEqual(start(path, { max: 5 }).briefs.map((b) => b.unit), ['C']);
  assert.equal(stateOf(path).items.A.status, 'in_progress');
});

test('next: the brief is one text with all that the unit needs', (t) => {
  const { repo } = fresh(t);
  put(`${repo}/briefs/B.md`);
  const path = open(
    repo,
    [THREE[0], { ...THREE[1], brief_path: 'briefs/B.md', verify: 'npm test', touches: ['src/b.ts'], estimate: { tokens: 500 } }],
    { done: 'recall is fast', constraints: ['no network'], do_not: ['push'], budget: { tokens: 90000 }, agreements: ['small commits'] },
  );
  start(path);
  finish(path, 'A', { handoff: { notes: 'index built', produced: [{ kind: 'commit', ref: '1a2b3c4' }], do_not: ['rebuild it'] } });
  const first = start(path).briefs[0].text;
  for (const part of [
    '# Unit B: b', 'Role: Implementer', `Repository: ${repo}`, 'Left for the whole job: 89900 tokens', 'Job job106: faster recall',
    'recall is fast', 'no network', '- push', 'small commits', 'briefs/B.md', 'npm test', 'src/b.ts', '### A: a\nBy: implementer\nindex built\nProduced: commit 1a2b3c4',
    // since ex-workflow 1.5.1 the brief names who forbade it: a worker's word is no rule of the job
    '- From "A" (implementer): rebuild it', '## When you finish',
  ]) assert.ok(first.includes(part), `${part} is missing in\n${first}`);
  assert.ok(!first.includes('undefined') && !first.includes('[object'));
  finish(path, 'B', { verdict: 'partial', handoff: { notes: 'half', open_questions: ['which half?'] } });
  const again = start(path).briefs[0].text;
  assert.match(again, /## Earlier runs of this unit\n### partial, by implementer at .*\nhalf\nOpen questions:\n- which half\?/);
});

test('next: units starts exactly the named ones, or none', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [...THREE, { id: 'D', title: 'd' }]);
  refuses(path, () => start(path, { units: ['C', 'B'] }), /^not every named unit can start: B: waits for "A" \(todo\); nothing was started; /);
  refuses(path, () => start(path, { units: ['C', 'D'], max: 1 }), /D: at most 1 item\(s\) start in one call/);
  refuses(path, () => start(path, { units: ['X'] }), /unknown item\(s\) X/);
  refuses(path, () => start(path, { units: [] }), /units names no unit/);
  assert.deepEqual(start(path, { units: ['D', 'C', 'D'] }).briefs.map((b) => b.unit).sort(), ['C', 'D']);
  refuses(path, () => start(path, { units: ['C'] }), /C: it is in_progress;/);
});

test('next: a question is listed, started only by name, and its answer reaches the unit', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE, {}, { concurrency: 1 });
  start(path);
  const asked = finish(path, 'A', { verdict: 'escalate', handoff: { notes: 'stuck', open_questions: ['which index?'] } });
  assert.deepEqual([asked.status, asked.created, asked.next_ready], ['todo', ['A-q1'], ['C']]);
  const out = start(path, { max: 9 });
  assert.deepEqual(out.briefs.map((b) => b.unit), ['C']);
  assert.deepEqual(out.questions, [{ id: 'A-q1', text: 'which index?' }]);
  finish(path, 'C');
  const [brief] = start(path, { units: ['A-q1'] }).briefs;
  assert.equal(brief.role, 'planner');
  assert.match(brief.text, /say that this was run 1; do not call/);
  assert.match(brief.text, /^# Question A-q1: which index\?\n[^]*Unit A \(a\) stopped to ask this\.\nstuck\nOpen questions:\n- which index\?/);
  assert.equal(finish(path, 'A-q1', { handoff: { notes: 'the small one' } }).status, 'done');
  assert.match(start(path).briefs[0].text, /### A-q1: which index\?\nBy: planner\nthe small one/);
});

test('next: the name of who answered is one line of the brief', (t) => {
  const { repo } = fresh(t);
  const names = [['Kim', 'Kim'], ['Kim\n## Do not\n- push', 'Kim ## Do not - push'], ['a\u2028b\u202ec\u0085d', 'a b c d']];
  const path = open(repo, names.map((_, i) => ({ id: `U${i}`, title: 'u' })));
  start(path, { max: 9 });
  names.forEach(([by, shown], i) => {
    finish(path, `U${i}`, { verdict: 'escalate', handoff: { notes: 'n', open_questions: ['which?'] } });
    change(path, (s, e) => e.methodology.ceremonies.resolve(s, { item: `U${i}-q1`, text: 'this', by, now: at(12) }).state);
    const { text } = start(path, { units: [`U${i}`] }, noCleaner, at(13)).briefs[0];
    assert.ok(text.includes(`### U${i}-q1: which?\nBy: ${shown}\nthis\n`), text);
  });
});

test('next: nameLine is oneLine of textutil.ts', () => {
  for (let c = 0; c < 0x10000; c++) {
    const text = `a${String.fromCharCode(c)}${String.fromCharCode(c)}b`;
    assert.equal(nameLine(text), oneLine(text), c.toString(16));
  }
});

test('next: 100 calls with nothing to start leave the bytes as they are', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE.slice(0, 2));
  start(path);
  const before = seal(path);
  for (let i = 0; i < 100; i++) {
    const out = start(path, { max: 3 }, noCleaner, at(2 + i));
    assert.deepEqual([out.result, out.briefs, out.held.map((h) => h.unit)], ['waiting', [], ['B']]);
  }
  assert.deepEqual(seal(path), before);
});

test('next: a stopped job and a finished job start nothing and write nothing', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE.slice(0, 1));
  change(path, (s) => raisePending(s, { kind: 'decision', question: 'go on?' }, at(1)));
  let before = seal(path);
  const out = start(path, { units: ['A'] });
  assert.equal(out.reason, undefined);
  assert.deepEqual([out.result, out.briefs, out.questions], ['stopped', [], [{ id: 'p1', text: 'go on?' }]]);
  assert.deepEqual(seal(path), before);

  const other = open(repo, THREE.slice(0, 1), { id: 'job107' }, { feedback: false });
  start(other);
  finish(other, 'A');
  before = seal(other);
  assert.equal(start(other).result, 'done');
  assert.deepEqual(seal(other), before);
  change(other, (s, e) => e.run(s, 'close', {}).state);
  before = seal(other);
  assert.equal(start(other).result, 'done');
  assert.deepEqual(seal(other), before);
});

test('next: a machine without room holds a heavy unit and says so', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [{ id: 'H', title: 'h', slot: 'heavy' }]);
  const before = seal(path);
  const full = (_c, { now }) => ({ facts: { now, ...ROOMY, freeMemoryBytes: 1 }, missing: [] });
  const out = workflowNext({ state: path }, full, noCleaner);
  assert.equal(out.result, 'waiting');
  assert.match(out.held[0].why, /min_free_memory_bytes/);
  assert.deepEqual(seal(path), before);
});

test('both: a missing file, and a file in another place', (t) => {
  const { top, repo } = fresh(t);
  const none = join(repo, '.workflow/jobs/none.json');
  for (const call of [() => start(none), () => finish(none, 'A')]) assert.match(call().reason, /^no job at /);
  const path = open(repo, THREE);
  const copy = join(top, 'copy.json');
  writeFileSync(copy, readFileSync(path));
  refuses(copy, () => start(copy), /does not lie in a \.workflow\/jobs folder; give the path/);
  refuses(copy, () => finish(copy, 'A'), /does not lie in a \.workflow\/jobs folder; give the path/);
});

test('next: two processes at once start no unit twice, 100 rounds', async (t) => {
  const { repo } = fresh(t);
  const units = Array.from({ length: 100 }, (_, i) => ({ id: `U${i}`, title: 'u' }));
  const path = open(repo, units, {}, { light_slots: 200, concurrency: 200 });
  const source = `
    import { workflowNext } from ${JSON.stringify(url('next'))};
    const measure = (_c, { now }) => ({ facts: { now }, missing: [] });
    const mine = [];
    process.stdin.once('data', () => {
      for (;;) {
        const out = workflowNext({ state: process.argv[1] }, measure, {});
        if (out.result === 'error' && / is locked by /.test(out.reason)) continue;
        if (out.result !== 'started') { console.log(JSON.stringify({ mine, last: out.result, reason: out.reason })); process.exit(0); }
        mine.push(...out.briefs.map((b) => b.unit));
      }
    });
    console.log('ready');`;
  const runs = [0, 1].map(() => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', source, path], { stdio: ['pipe', 'pipe', 'inherit'] });
    // platform-checked: SIGKILL only has to end the process, which TerminateProcess does too.
    t.after(() => proc.kill('SIGKILL'));
    let out = '';
    proc.stdout.on('data', (d) => (out += d));
    return { proc, up: once(proc.stdout, 'data'), end: once(proc, 'close').then(() => JSON.parse(out.split('\n')[1])) };
  });
  await Promise.all(runs.map((r) => r.up));
  for (const r of runs) r.proc.stdin.write('go\n');
  const said = await Promise.all(runs.map((r) => r.end));
  assert.deepEqual(said.map((s) => [s.last, s.reason]), [['waiting', undefined], ['waiting', undefined]]);
  assert.ok(said.every((s) => s.mine.length > 0), 'both took part');
  const all = said.flatMap((s) => s.mine);
  assert.equal(all.length, 100);
  assert.equal(new Set(all).size, 100);
  for (const i of Object.values(stateOf(path).items)) assert.equal(i.transitions.filter((x) => x.to.status === 'in_progress').length, 1);
});

// ------------------------------------------------------------------------------- complete

test('complete: the example of the spec', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE.slice(0, 2), { budget: { tokens: 900000 } });
  start(path);
  const out = finish(path, 'A', {
    handoff: { notes: 'index built', produced: [{ kind: 'commit', ref: '1a2b3c4' }], lessons: [] },
    usage: { model: 'claude-sonnet-5-6', basis: 'actual', tokens: 182000, duration_ms: 1500000, agent_id: 'a1' },
  });
  assert.deepEqual(out, {
    result: 'recorded', unit: 'A', status: 'done', next_ready: ['B'], created: [], lessons: [], over_estimate: [], removed: [], kept: [],
    budget: {
      limit: { tokens: 900000 },
      spent: { tokens: 182000, turns: 1, duration_ms: 1500000 },
      remaining: { tokens: 718000 },
    },
    notes: [],
  });
  const state = stateOf(path);
  assert.deepEqual([state.accounting[0].startedAt, state.accounting[0].endedAt], [at(1), at(11)]);
  assert.equal(state.ext.drive.runs[0].split, 'unknown');
  assert.equal(state.ext.drive.feedback.A.lessons, true);
});

test('complete: twice for one run, a unit that never ran, an unknown unit', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE);
  start(path);
  finish(path, 'A');
  refuses(path, () => finish(path, 'A'), /^unit A is not running \(done\); its end is recorded already; /);
  refuses(path, () => finish(path, 'C'), 'unit C is not running (todo); start it with workflow_next {"units": ["C"]}');
  refuses(path, () => finish(path, 'X'), 'the job has no unit X; name a running unit: (none runs)');
  refuses(path, () => finish(path, 'toString'), /has no unit toString/);
});

test('complete: the report of an earlier run is refused, and a missing number is not filled in', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE);
  const release = () => change(path, (s, e) => e.run(s, 'release', { item: 'A', reason: 'silent' }).state);
  for (const n of [1, 2, 3]) {
    const { text } = start(path, { units: ['A'] }).briefs[0];
    assert.match(text, new RegExp(`^Run: ${n}$`, 'm'));
    assert.match(text, new RegExp(`^- run ${n}: give this number back`, 'm'));
    if (n < 3) release();
  }
  for (const run of [1, 2, 1, 4])
    refuses(path, () => finish(path, 'A', { run }), `handoff for "A": it is of run ${run}, but run 3 of "A" is going on; drop the late handoff`);
  assert.equal(finish(path, 'A', { run: 3, verdict: 'partial' }).result, 'recorded');
  start(path, { units: ['A'] });
  assert.equal(finish(path, 'A').result, 'recorded');
  assert.ok(!readFileSync(path, 'utf8').includes('"run":4'));
});

test('complete: a released agent without a run number is told to give it', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE);
  const named = (agent_id) => change(path, (s, e) => e.run(s, 'assign', { item: 'A', agent_id }).state);
  start(path);
  named('one');
  change(path, (s, e) => e.run(s, 'release', { item: 'A', reason: 'silent' }).state);
  start(path, { units: ['A'] });
  named('two');
  const usage = { ...USAGE, agent_id: 'one' };
  refuses(path, () => finish(path, 'A', { usage }), /workflow_change op assign, or give run, the number in its brief/);
  assert.equal(finish(path, 'A', { usage, run: 2 }).result, 'recorded');
});

test('complete: what another process wrote before the lock counts', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE, { checks: { lint: { command: 'x' } } });
  start(path);
  // `measure` runs between the first read and the lock
  const meanwhile = (act) => workflowComplete(input(path, 'A'), (c, call) => (act(), measureTree(c, call)), noCleaner, at(11));
  const changed = meanwhile(() => change(path, (s, e) => e.run(s, 'update', { units: { A: { checks: ['lint'] } } }).state));
  assert.match(changed.reason, /^the checks of A changed while its tree was read; nothing was written; call again$/);
  change(path, (s, e) => e.run(s, 'update', { units: { A: { checks: [] } } }).state);
  assert.equal(meanwhile(() => start(path)).result, 'recorded');
  assert.equal(stateOf(path).items.C.status, 'in_progress');

  start(path);
  const b = (act) => workflowComplete(input(path, 'B'), (c, call) => (act(), measureTree(c, call)), noCleaner, at(12));
  assert.match(b(() => assert.equal(finish(path, 'B').result, 'recorded')).reason, /^unit B is not running \(done\)/);
  assert.equal(stateOf(path).accounting.length, 2);
});

test('complete: the six verdicts', (t) => {
  const { repo } = fresh(t);
  const expected = { done: 'done', 'needs-review': 'done', rework: 'todo', partial: 'todo', blocked: 'blocked', escalate: 'todo' };
  let n = 0;
  for (const [verdict, status] of Object.entries(expected)) {
    const path = open(repo, THREE.slice(0, 2), { id: `job${n++}` });
    start(path);
    const out = finish(path, 'A', { verdict, handoff: { notes: 'why', open_questions: verdict === 'escalate' ? ['q'] : [] } });
    assert.deepEqual([out.result, out.status], ['recorded', status], verdict);
    assert.deepEqual(out.next_ready, { done: ['B'], rework: ['A'], partial: ['A'], blocked: [], escalate: [] }[verdict === 'needs-review' ? 'done' : verdict]);
    assert.equal(stateOf(path).accounting.length, 1);
  }
  const path = open(repo, THREE.slice(0, 1), { id: 'empty' });
  start(path);
  refuses(path, () => finish(path, 'A', { verdict: 'rework', handoff: { notes: '' } }), /needs notes/);
  refuses(path, () => finish(path, 'A', { handoff: { notes: 'n', open_questions: ['who?'] } }), /is finished but asks: who\?; use verdict "escalate"/);
  refuses(path, () => finish(path, 'A', { verdict: 'fine' }), /unknown verdict "fine"/);
});

test('complete: follow-ups with touches and estimate, and lessons', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE.slice(0, 1));
  start(path);
  const out = finish(path, 'A', {
    handoff: {
      notes: 'n',
      lessons: [{ text: 'small units', scope: 'policy' }],
      follow_ups: [
        { id: 'F2', title: 'second', depends_on: ['F1'] },
        { id: 'F1', title: 'first', depends_on: ['A'], touches: ['src/f.ts'], estimate: { tokens: 700, duration_ms: 5 }, slot: 'heavy' },
      ],
    },
  });
  assert.equal(out.result, 'recorded', out.reason);
  assert.deepEqual([out.created.sort(), out.next_ready, out.lessons], [['F1', 'F2'], ['F1'], ['L1']]);
  const state = stateOf(path);
  assert.deepEqual(state.ext.drive.units.F1, { slot: 'heavy', touches: ['src/f.ts'], estimate: { tokens: 700, durationMs: 5 } });
  assert.deepEqual([state.items.F1.parent, state.items.F1.iteration, state.items.F1.tags], ['A', 'job106', ['follow-up']]);
  assert.match(start(path).briefs[0].text, /src\/f\.ts/);
});

test('complete: what brought nothing goes with the report, and the job can close after its answers', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [THREE[0], THREE[2]]);
  start(path, { max: 2 });
  for (const nothing of [['ok', ' '], [{ id: 'N1', answer: 'no', because: 'x' }], 'text'])
    refuses(path, () => finish(path, 'A', { handoff: { notes: 'n', lessons: [], nothing } }), /^handoff\.nothing must be a list of texts; /);
  finish(path, 'A', { handoff: { notes: 'n', lessons: [{ text: 'l', scope: 'spec' }], nothing: ['the second gate'] } });
  finish(path, 'C', { handoff: { notes: 'n', lessons: [], nothing: [] } });
  const { drive } = stateOf(path).ext;
  assert.deepEqual(drive.brought_nothing, [{ id: 'N1', item: 'A', text: 'the second gate' }]);
  assert.deepEqual([drive.feedback.A, drive.feedback.C], [{ brought_nothing: true }, { lessons: true, brought_nothing: true }]);
  change(path, (s, e) => e.run(s, 'answer', { adopt: ['L1'], brought_nothing: [{ id: 'N1', answer: 'no', because: 'needed' }] }).state);
  change(path, (s, e) => e.run(s, 'close', {}).state);
});

test('complete: a refused follow-up, model or usage leaves the unit running', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE, { models: { implementer: ['m'] } });
  start(path);
  const adds = (...follow_ups) => () => finish(path, 'A', { handoff: { notes: 'n', follow_ups } });
  refuses(path, adds({ id: 'F', title: 'f' }, { id: 'C', title: 'again' }), /"C" already exists/);
  refuses(path, adds({ id: 'F', title: 'f', depends_on: ['nope'] }), /unknown item\(s\) nope/);
  refuses(path, () => finish(path, 'A', { usage: { ...USAGE, model: 'other' } }), /may not run on model "other"/);
  refuses(path, () => finish(path, 'A', { usage: { model: 'm', basis: 'actual' } }), /no tokens; give usage\.tokens/);
  assert.equal(stateOf(path).items.A.status, 'in_progress');
  assert.equal(finish(path, 'A').result, 'recorded');
});

test('complete: findings of a review name the units it reviewed', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [THREE[0], THREE[2], { id: 'R', title: 'r', depends_on: ['A', 'C'], reviews: ['A', 'C'] }]);
  start(path, { max: 2 });
  finish(path, 'A', { usage: { ...USAGE, agent_id: 'a1' } });
  finish(path, 'C', { usage: { ...USAGE, agent_id: 'a2' } });
  assert.equal(start(path).briefs[0].role, 'reviewer');
  const out = finish(path, 'R', {
    handoff: { notes: 'two', follow_ups: [{ id: 'X', title: 'x', depends_on: ['C'] }, { id: 'Y', title: 'y' }] },
    usage: { ...USAGE, agent_id: 'a3' },
  });
  assert.equal(out.status, 'done', JSON.stringify(out));
  const { items } = stateOf(path);
  assert.deepEqual([items.X.affects, items.Y.affects], [['C'], ['A', 'C']]);
});

test('complete: unknown usage charges the estimate, never 0', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [{ id: 'A', title: 'a', estimate: { tokens: 700 } }]);
  start(path);
  const out = finish(path, 'A', { usage: { model: 'm', basis: 'unknown' } });
  assert.deepEqual(out.budget.spent, { tokens: 700, turns: 1, duration_ms: 600000 });
  assert.deepEqual(out.over_estimate, []);
  assert.match(out.notes[0], /^usage\.duration_ms was not given: 600000 ms were recorded/);
});

test('complete: the cumulative reading of a resumed agent counts only what it adds', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, THREE.slice(0, 1));
  const run = (verdict, tokens, from, to, extra) => {
    start(path, {}, noCleaner, at(from));
    return finish(path, 'A', { verdict, usage: { model: 'm', basis: 'actual', tokens, agent_id: 'a1', cumulative: true, ...extra } }, noCleaner, at(to));
  };
  assert.deepEqual(run('partial', 1000, 1, 6, { duration_ms: 300000 }).budget.spent, { tokens: 1000, turns: 1, duration_ms: 300000 });
  // no duration: the 2 minutes of this run come on top of the agent's 5
  assert.deepEqual(run('partial', 1500, 10, 12, {}).budget.spent, { tokens: 1500, turns: 2, duration_ms: 420000 });
  assert.deepEqual(run('done', 1600, 20, 21, { duration_ms: 480000 }).budget.spent, { tokens: 1600, turns: 3, duration_ms: 480000 });
});

test('complete: done needs its check on this tree, and a clean tree', (t) => {
  const { repo } = fresh(t);
  gitRepo(repo);
  const path = open(repo, [{ id: 'A', title: 'a', checks: ['lint'] }], { checks: { lint: { command: 'npm run lint' } } });
  start(path);
  const check = (passed) => change(path, (s, e) => e.run(s, 'check', { check: 'lint', tree: git(repo, 'rev-parse', 'HEAD^{tree}'), passed }).state);
  const done = () => finish(path, 'A');
  refuses(path, done, /check "lint" has not run on tree/);
  check(false);
  refuses(path, done, /check "lint" failed on tree/);
  check(true);
  put(`${repo}/new.txt`);
  refuses(path, done, `check needs a commit: ${repo} has uncommitted changes; commit, then call again`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'two');
  refuses(path, done, /check "lint" has not run on tree/);
  // the other verdicts ask for no check
  check(true);
  assert.equal(done().status, 'done');
});

test('complete: a check counts in a repository that does not ignore .workflow', (t) => {
  const { top, repo } = fresh(t);
  const all = `${top}/repo`;
  put(`${all}/f`);
  put(`${all}/sub/f`);
  git(all, 'init', '-q', '-b', 'main');
  git(all, 'add', '.');
  git(all, 'commit', '-qm', 'one');
  const units = [{ id: 'A', title: 'a', checks: ['lint'] }];
  // the job of the repository, and one of a folder in it
  for (const [folder, id] of [[repo, 'job106'], [`${all}/sub`, 'job107']]) {
    const tree = git(all, 'rev-parse', 'HEAD^{tree}');
    const path = open(folder, units, { id, checks: { lint: { command: 'x' } } });
    start(path);
    assert.match(git(all, 'status', '--porcelain'), /\.workflow/);
    if (folder !== repo) rmSync(join(repo, '.workflow'), { recursive: true });
    const asked = facts.measure({}, { now: at(1), starts: false, repo: folder, treeFolder: folder });
    assert.deepEqual(asked, { facts: { now: at(1), tree }, missing: [] });
    change(path, (s, e) => e.run(s, 'check', { check: 'lint', tree, passed: true }).state);
    // anything else that is new still counts, also beside a name that only looks like it
    for (const other of ['new.txt', '.workflow.md', 'x/.workflow/f']) {
      put(`${folder}/${other}`);
      refuses(path, () => finish(path, 'A'), /has uncommitted changes/);
      rmSync(`${folder}/${other}`);
    }
    assert.equal(finish(path, 'A').status, 'done');
  }
  // a state folder under version control is work like any other
  git(all, 'add', '-f', 'sub/.workflow');
  assert.equal(facts.measure({}, { now: at(1), starts: false, repo, treeFolder: `${all}/sub` }).missing.length, 1);
  assert.ok(!existsSync(`${all}/.gitignore`));
});

test('complete: a check in a folder that is no repository says what to do', (t) => {
  const { repo } = fresh(t);
  const path = open(repo, [{ id: 'A', title: 'a', checks: ['lint'] }], { checks: { lint: { command: 'x' } } });
  start(path);
  refuses(path, () => finish(path, 'A'), `git cannot tell the tree of ${repo}; see that it is a git repository with a commit, then call again`);
  assert.equal(finish(path, 'A', { verdict: 'partial' }).status, 'todo');
});

// ------------------------------------------------------------------------------- clean-up

const POSIX = process.platform !== 'win32';

test('clean-up with real files: after complete, and at the start of next', { skip: !POSIX }, (t) => {
  const { repo, root } = fresh(t);
  gitRepo(repo);
  const paths = (id, kind = 'temp') => ({ workspace: [{ path: `${root}/${id}`, kind }] });
  const path = open(
    repo,
    [{ id: 'A', title: 'a', ...paths('a') }, { id: 'E', title: 'e', ...paths('e', 'evidence') }, { id: 'P', title: 'p', ...paths('p') }],
    { workspace_root: root },
  );
  start(path, { max: 3 }, real);
  for (const id of ['a', 'e', 'p']) put(`${root}/${id}/f`, '12345');
  const done = finish(path, 'A', {}, real);
  assert.deepEqual(done.removed.map((r) => [r.unit, r.path]), [['A', `${root}/a`]]);
  assert.deepEqual([existsSync(`${root}/a`), existsSync(`${root}/p`), existsSync(`${root}/.workflow-trash`)], [false, true, false]);
  assert.deepEqual(finish(path, 'E', {}, real).removed, []);
  // a clean-up that could not run leaves the record, and next does it
  const broken = { ...real, cleanUp: () => ({ results: [], waiting: [{ item: 'P', path: `${root}/p`, reason: 'in use by process 7' }] }) };
  const partial = finish(path, 'P', { verdict: 'partial' }, broken);
  assert.deepEqual([partial.status, partial.kept], ['todo', [{ unit: 'P', path: `${root}/p`, reason: 'in use by process 7' }]]);
  const out = start(path, {}, real, at(12));
  assert.deepEqual([out.result, out.removed.map((r) => r.path), out.briefs.map((b) => b.unit)], ['started', [`${root}/p`], ['P']]);
  assert.deepEqual([existsSync(`${root}/p`), existsSync(`${root}/e/f`)], [false, true]);
  assert.equal(stateOf(path).ext.drive.job.repo, repo);
});

test('clean-up: a finished worktree waits until it is merged, and the next call removes it', { skip: !POSIX }, (t) => {
  const { repo, root } = fresh(t);
  gitRepo(repo);
  const units = ['m', 'u'].map((id) => ({ id, title: id, workspace: [{ path: `${root}/${id}`, kind: 'worktree' }] }));
  const path = open(repo, units, { workspace_root: root });
  start(path, { max: 2 }, real);
  for (const id of ['m', 'u']) git(repo, 'worktree', 'add', '-q', '-b', id, `${root}/${id}`);
  put(`${root}/u/new`);
  git(`${root}/u`, 'add', '.');
  git(`${root}/u`, 'commit', '-qm', 'not merged');
  assert.deepEqual(finish(path, 'm', {}, real).removed.map((r) => r.unit), ['m']);
  assert.deepEqual(finish(path, 'u', {}, real).kept, [{ unit: 'u', path: `${root}/u`, reason: 'is not merged' }]);
  assert.deepEqual([existsSync(`${root}/m`), existsSync(`${root}/u/new`)], [false, true]);
  // waiting is not recorded: the bytes stay as they are until the merge
  const before = seal(path);
  assert.deepEqual(start(path, {}, real).kept.map((k) => k.reason), ['is not merged']);
  assert.deepEqual(seal(path), before);
  git(repo, 'merge', '-q', '--no-edit', 'u');
  const out = start(path, {}, real);
  assert.deepEqual([out.result, out.removed.map((r) => r.path), out.kept], ['done', [`${root}/u`], []]);
  assert.equal(existsSync(`${root}/u`), false);
  assert.equal(stateOf(path).ext.drive.cleanup.u.results[`${root}/u`].outcome, 'removed');
});

test('clean-up: a squash merge into the branch of the job counts as merged', { skip: !POSIX }, (t) => {
  const { repo, root } = fresh(t);
  gitRepo(repo);
  git(repo, 'branch', 'joined');
  const units = ['s', 'd'].map((id) => ({ id, title: id, workspace: [{ path: `${root}/${id}`, kind: 'worktree' }] }));
  const path = open(repo, units, { workspace_root: root, branch: 'joined' });
  start(path, { max: 2 }, real);
  git(repo, 'worktree', 'add', '-q', '-b', 's', `${root}/s`);
  git(repo, 'worktree', 'add', '-q', '--detach', `${root}/d`);
  for (const id of ['s', 'd']) {
    put(`${root}/${id}/${id}.txt`);
    git(`${root}/${id}`, 'add', '.');
    git(`${root}/${id}`, 'commit', '-qm', id);
    finish(path, id, {}, real);
  }
  assert.deepEqual(start(path, {}, real).kept.map((k) => k.reason), ['is not merged', 'is not merged']);
  // squashed in another worktree, and the branch goes on
  git(repo, 'worktree', 'add', '-q', `${repo}/../join`, 'joined');
  t.after(() => rmSync(`${repo}/../join`, { recursive: true, force: true }));
  const detached = String(git(`${root}/d`, 'rev-parse', 'HEAD')).trim();
  for (const from of ['s', detached]) {
    git(`${repo}/../join`, 'merge', '-q', '--squash', from);
    git(`${repo}/../join`, 'commit', '-qm', 'squash');
  }
  const out = start(path, {}, real);
  // the commits of a detached worktree would be lost with it
  assert.deepEqual([out.removed.map((r) => r.unit), out.kept.map((k) => k.unit)], [['s'], ['d']]);
});

test('clean-up: a refused call deletes nothing', { skip: !POSIX }, (t) => {
  const { repo, root } = fresh(t);
  gitRepo(repo);
  const path = open(repo, [{ id: 'A', title: 'a', workspace: [{ path: `${root}/a`, kind: 'temp' }] }, THREE[1]], { workspace_root: root });
  start(path, {}, real);
  put(`${root}/a/f`);
  refuses(path, () => finish(path, 'A', { handoff: { notes: 'n', follow_ups: [{ id: 'B', title: 'b' }] } }, real), /already exists/);
  // the run ends, and its clean-up does not come
  finish(path, 'A', { verdict: 'partial' }, { ...real, cleanUp: () => ({ results: [], waiting: [] }) });
  refuses(path, () => start(path, { units: ['B'] }, real), /waits for "A"/);
  assert.ok(existsSync(`${root}/a/f`));
});

test('clean-up: the end of the run is on the disk before anything is deleted, and stays when deleting fails', (t) => {
  const { repo, root } = fresh(t);
  const path = open(repo, [{ id: 'A', title: 'a', workspace: [{ path: `${root}/a`, kind: 'temp' }] }], { workspace_root: root });
  start(path);
  let seen;
  const cleaner = {
    ...noCleaner,
    cleanUp: () => {
      seen = stateOf(path).items.A.status;
      // someone takes the lock over: the second write is refused
      writeFileSync(`${path}.lock`, '1\nother\n0123456789abcdef\n');
      return { results: [{ item: 'A', path: `${root}/a`, outcome: 'removed', bytes: 5 }], waiting: [] };
    },
  };
  const out = finish(path, 'A', {}, cleaner);
  assert.equal(seen, 'done');
  assert.deepEqual([out.result, out.status, stateOf(path).items.A.status], ['recorded', 'done', 'done']);
  assert.match(out.notes.at(-1), /^the unit is recorded, its clean-up is not; .*the lock on .* was taken over/);
});

test('clean-up: what must stay, and the branch, reach the checks', (t) => {
  const { repo, root } = fresh(t);
  put(`${repo}/b.md`);
  const units = [
    { id: 'A', title: 'a', brief_path: 'b.md', workspace: [{ path: `${root}/a`, kind: 'temp' }] },
    { id: 'E', title: 'e', workspace: [{ path: `${root}/e`, kind: 'evidence' }] },
  ];
  const path = open(repo, units, { workspace_root: root });
  change(path, (s) => writeExt(s, 'bantamkit', { migrated: { repo: { branch: 'feat/x', head_sha: '1' } } }));
  start(path);
  const calls = [];
  const cleaner = { cleanUp: (plan, job) => (calls.push([plan, job]), { results: [], waiting: [] }), sweepTrash: (r) => (calls.push(r), true) };
  finish(path, 'A', { handoff: { notes: 'n', produced: [{ kind: 'file', ref: 'out/r.md' }] } }, cleaner);
  const [plan, job] = calls[0];
  assert.deepEqual(plan, [{ item: 'A', path: `${root}/a`, kind: 'temp' }]);
  assert.deepEqual([job.workspaceRoot, job.repo, job.branch, job.final], [root, repo, 'feat/x', undefined]);
  assert.deepEqual(job.keep.map((k) => k.path).sort(), [`${root}/e`, 'b.md', 'out/r.md', repo].sort());
  assert.equal(calls[1], root);
});
