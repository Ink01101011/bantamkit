// `workflow_plan` and `workflow_status` (J105-BA4): they read, and nothing else.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { complete, next, raisePending } from 'ex-workflow';

import { workflowDraft } from '../dist/workflow/draft.js';
import { openEngine, parseState, serialize } from '../dist/workflow/engine.js';
import { workflowPlan } from '../dist/workflow/plan.js';
import { workflowStatus } from '../dist/workflow/status.js';
import { readJob, withJob } from '../dist/workflow/store.js';
import { accountingOf } from '../dist/workflow/tooltypes.js';

const STORE = new URL('../dist/workflow/store.js', import.meta.url).href;
const measure = (_config, { now }) => ({
  facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 },
  missing: [],
});
const sizeOf = () => ({ bytes: 120 });
const plan = (state) => workflowPlan({ state }, measure);
const status = (input) => workflowStatus(input, sizeOf);
const STATE = '.workflow/jobs/job106.json';

function fresh(t) {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-read-')));
  const before = process.cwd();
  process.chdir(repo);
  t.after(() => {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  });
  return repo;
}
const open = (units, job = {}) => {
  const out = workflowDraft(
    { job: { id: 'job106', goal: 'faster recall', ...job }, units, write: true },
    { totalMemoryBytes: 16e9, platform: 'linux' },
    measure,
  );
  assert.equal(out.result, 'written', JSON.stringify(out));
  return join(process.cwd(), STATE);
};
/** One change of the job through ex-workflow, as the writing tools will make it. */
const change = (path, make) =>
  withJob(path, (text) => serialize(make(parseState(text, path), openEngine({ now: new Date().toISOString(), freeDiskBytes: 1e12 }))));
const start = (path, ...items) => change(path, (s, e) => next(s, e.methodology, { now: e.now, items }).state);
const finish = (path, unit) =>
  change(path, (s, e) => {
    const { role } = s.items[unit];
    const handoff = { item: unit, role, produced: [], notes: 'n', do_not: [], open_questions: [] };
    const run = accountingOf({ model: 'm', basis: 'actual', tokens: 100 }, { unit, role, startedAt: e.now, endedAt: e.now });
    return complete(s, e.methodology, handoff, run, e.now).state;
  });
/** What a read must leave as it is. */
const seal = (path) => [readFileSync(path, 'utf8'), statSync(path, { bigint: true }).mtimeNs];

const THREE = [
  { id: 'A', title: 'a' },
  { id: 'B', title: 'b', depends_on: ['A'] },
  { id: 'C', title: 'c' },
];

test('plan: the example of the spec, word for word', (t) => {
  fresh(t);
  const path = open(THREE);
  start(path, 'A');
  const before = seal(path);
  const out = plan(STATE);
  const { result, ready, held, running, questions } = out;
  assert.deepEqual(
    { result, ready, held, running, questions },
    {
      result: 'plan',
      ready: ['C'],
      held: [{ unit: 'B', reason: 'dependency', why: 'waits for A' }],
      running: ['A'],
      questions: [],
    },
  );
  assert.deepEqual(Object.keys(out), ['result', 'ready', 'held', 'running', 'questions', 'budget', 'checks', 'over_estimate']);
  assert.deepEqual(seal(path), before);
});

test('plan: a claimed path and a blocked unit are named; a question takes no place', (t) => {
  fresh(t);
  const path = open(
    [
      { id: 'A', title: 'a', touches: ['src'] },
      { id: 'B', title: 'b', touches: ['src/x.ts'] },
      { id: 'C', title: 'c' },
    ],
    { budget: { tokens: 100000 } },
  );
  start(path, 'A');
  const out = plan(path);
  assert.equal(out.held[0].unit, 'B');
  assert.match(out.held[0].why, /src\/x\.ts.*"A"/);
  assert.equal(out.budget.limit.tokens, 100000);

  change(path, (s, e) => {
    const handoff = { item: 'A', role: 'implementer', produced: [], notes: 'n', do_not: [], open_questions: ['which index?'], verdict: 'escalate' };
    const run = accountingOf({ model: 'm', basis: 'unknown' }, { unit: 'A', role: 'implementer', startedAt: e.now, endedAt: e.now });
    return complete(s, e.methodology, handoff, run, e.now).state;
  });
  const after = plan(path);
  assert.deepEqual(after.questions.map((q) => q.text), ['which index?']);
  const q = after.questions[0].id;
  assert.ok(!after.ready.includes(q) && !after.held.some((h) => h.unit === q));
  assert.deepEqual(after.held.find((h) => h.unit === 'A').why, `waits for ${q}`);
});

test('plan: stopped by a question about the whole job, and done', (t) => {
  fresh(t);
  const path = open([{ id: 'A', title: 'a' }]);
  change(path, (s, e) => raisePending(s, { kind: 'decision', question: 'go on?' }, e.now));
  const stopped = plan(path);
  assert.deepEqual([stopped.result, stopped.ready, stopped.questions.map((x) => x.text)], ['stopped', [], ['go on?']]);
  rmSync(path);
  open([{ id: 'A', title: 'a' }]);
  start(path, 'A');
  finish(path, 'A');
  assert.equal(plan(path).result, 'done');
});

test('status: the example of the spec', (t) => {
  const repo = fresh(t);
  const out = join(repo, 'tmp', 'a');
  mkdirSync(out, { recursive: true });
  const path = open(
    [
      { id: 'A', title: 'a', workspace: [{ path: out, kind: 'temp' }] },
      { id: 'B', title: 'b' },
    ],
    { workspace_root: join(repo, 'tmp') },
  );
  start(path, 'A');
  finish(path, 'A');
  start(path, 'B');
  const before = seal(path);
  const got = status({ state: STATE });
  const { result, job, units, leftovers } = got;
  assert.deepEqual(
    { result, job, units, leftovers },
    {
      result: 'status',
      job: 'job106',
      units: { done: 1, in_progress: 1 },
      leftovers: [{ unit: 'A', path: out, bytes: 120 }],
    },
  );
  assert.equal(got.running[0].unit, 'B');
  assert.equal(got.usage.spent.tokens, 100);
  assert.deepEqual(got.feedback.unanswered.length > 0, true);
  assert.ok(existsSync(out), 'status never deletes');
  assert.deepEqual(seal(path), before);
  rmSync(out, { recursive: true });
  assert.deepEqual(status({ state: STATE }).leftovers, []);
});

test('status without state: one line per job, a broken one with its reason', (t) => {
  const repo = fresh(t);
  assert.deepEqual(status({}), { result: 'status', jobs: [] });
  open(THREE);
  writeFileSync(join(repo, '.workflow', 'jobs', 'zz.json'), '{');
  const { jobs } = status({});
  assert.deepEqual(jobs[0], { job: 'job106', state: STATE, units: { todo: 3 } });
  assert.deepEqual([jobs[1].job, jobs[1].units], ['zz', {}]);
  assert.match(jobs[1].reason, /is not a valid job: it is not JSON/);
  mkdirSync(join(repo, 'elsewhere'));
  process.chdir(join(repo, 'elsewhere'));
  assert.equal(status({ repo }).jobs[0].state, join(repo, STATE));
});

test('a job that is not there', (t) => {
  const repo = fresh(t);
  const reason = `no job at ${join(repo, STATE)}; open one with workflow_draft, or see the jobs with workflow_status {}`;
  assert.deepEqual(plan(STATE), { result: 'error', reason });
  assert.deepEqual(status({ state: STATE }), { result: 'error', reason });
});

test('plan and status work while another process holds the lock', async (t) => {
  fresh(t);
  const path = open(THREE);
  const holder = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { withJob } from ${JSON.stringify(STORE)};
       withJob(process.argv[1], () => {
         process.stdout.write('held');
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
         return null;
       });`,
      path,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  // platform-checked: SIGKILL only has to end the process, which TerminateProcess does too.
  t.after(() => holder.kill('SIGKILL'));
  await once(holder.stdout, 'data');
  const before = seal(path);
  assert.equal(plan(path).result, 'plan');
  assert.equal(status({ state: path }).result, 'status');
  assert.equal(status({}).jobs.length, 1);
  assert.ok(existsSync(`${path}.lock`), 'the lock is still held');
  assert.deepEqual(seal(path), before);
  assert.equal(readJob(path), before[0]);
});
