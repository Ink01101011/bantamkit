/**
 * J105-BA2: the way into ex-workflow. The job file as text (what is refused, and with which
 * sentence), the defaults of a new job, and the conversions of a unit and of a run's usage.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { complete, init, next, preview } from 'ex-workflow';
import { experimentation } from 'ex-workflow/experimentation';
import { investigation } from 'ex-workflow/investigation';
import { kanban } from 'ex-workflow/kanban';
import { scrum } from 'ex-workflow/scrum';
import { waterfall } from 'ex-workflow/waterfall';

import { configOf, openEngine, parseState, serialize, why } from '../dist/workflow/engine.js';
import { accountingOf, budgetOf, driveUnit, unitFields } from '../dist/workflow/tooltypes.js';

const T0 = '2026-12-25T00:00:00.000Z';
const PATH = '/r/.workflow/jobs/job1.json';
const LINUX = { totalMemoryBytes: 16_000_000_000, platform: 'linux' };

const open = (units = [{ id: 'A', title: 'index' }], extra = {}, config = {}) =>
  openEngine({ now: T0 }, config).open({
    job: { id: 'job1', goal: 'faster recall' },
    units: units.map(driveUnit),
    ...extra,
  }).state;

/** The sentence a call is refused with. */
function reason(call) {
  try {
    call();
  } catch (error) {
    return why(error);
  }
  return assert.fail('nothing was refused');
}
const refused = (text) => reason(() => parseState(text, PATH));
/** The sentence for a job file after `change`. */
function changed(change) {
  const state = JSON.parse(serialize(open()));
  change(state);
  return refused(JSON.stringify(state));
}

// ------------------------------------------------------------------------------ the file

test('a round trip keeps the bytes, at every step of a job', () => {
  const units = [
    { id: '10', title: 'ten', touches: ['src/ก.ts'], estimate: { tokens: 1000 } },
    { id: '9', title: 'nine "quoted" \u2028', depends_on: ['10'] },
  ];
  const engine = openEngine({ now: T0 });
  let state = open(units);
  const step = () => {
    const text = serialize(state);
    assert.ok(text.endsWith('}\n') && !text.slice(0, -1).includes('\n'));
    state = parseState(text, PATH);
    assert.equal(serialize(state), text);
  };
  step();
  state = next(state, engine.methodology, { now: T0, max: 1 }).state;
  step();
  state = engine.run(state, 'release', { item: '10', reason: 'gone' }).state;
  step();
});

test('no file', () => {
  assert.equal(
    refused(null),
    `no job at ${PATH}; open one with workflow_draft, or see the jobs with workflow_status {}`,
  );
});

test('an old checkpoint is named, with the call that converts it', () => {
  const checkpoint = { version: 1, job: {}, plan: {}, state: {}, history: [], retro: [], handoff: {} };
  assert.equal(
    refused(JSON.stringify(checkpoint)),
    `${PATH} is a Shiftwork checkpoint; convert it with workflow_draft {"from": "${PATH}", "write": true}`,
  );
  // platform-checked: the backslash is text in a sentence; no file has this name.
  const windows = 'C:\\r\\job.json';
  const text = reason(() => parseState(JSON.stringify(checkpoint), windows));
  assert.deepEqual(JSON.parse(text.slice(text.indexOf('{'))), { from: windows, write: true });
});

test('a state of another methodology is refused by name', () => {
  const budget = { turns: 1 };
  for (const [methodology, config] of [
    [scrum(), { productGoal: 'g', sprintBudget: budget, definitionOfDone: [] }],
    [kanban(), {}],
    [waterfall(), {}],
    [investigation(), { question: 'q', maxRounds: 1, budget }],
    [experimentation(), { objective: 'o' }],
  ]) {
    const { state } = init({ methodology, config, now: T0 });
    assert.equal(
      refused(JSON.stringify(state)),
      `${PATH} is a ${methodology.name} state of ex-workflow, not a bantamkit job; use the exwf command for it`,
    );
  }
});

test('a damaged file: the first problem, and nothing was changed', () => {
  const sentence = (problem) =>
    `${PATH} is not a valid job: ${problem}; nothing was changed; restore the file from a copy`;
  const whole = serialize(open());
  assert.equal(refused(''), sentence('it is not JSON'));
  assert.equal(refused(whole.slice(0, 200)), sentence('it is not JSON'));
  assert.equal(refused('[]'), sentence('it is not a JSON object'));
  assert.equal(refused('{}'), sentence('/version expected 1'));
  assert.equal(changed((s) => (s.version = 2)), sentence('/version expected 1'));
  assert.equal(
    changed((s) => delete s.methodology),
    sentence('/methodology missing required property "methodology"'),
  );
  assert.equal(
    changed((s) => (s.methodology = 7)),
    sentence('/methodology expected string, got number'),
  );
  assert.equal(
    changed((s) => delete s.items.A.title),
    sentence('/items/A/title missing required property "title"'),
  );
  // what the schema leaves open: the job's own record and the config
  assert.equal(changed((s) => delete s.ext.drive), sentence('ext.drive is missing'));
  assert.match(changed((s) => delete s.ext.drive.job.goal), /not a valid job: .*job\.goal is required; nothing was changed/);
  assert.match(changed((s) => (s.config.claims.heavySlots = 0)), /not a valid job: .*heavySlots must be/);
  assert.match(changed((s) => (s.iterations = [])), /not a valid job: job "job1" has no iteration;/);
});

// ------------------------------------------------------------------------------ the call

test('an engine keeps the facts and the time of its own call', () => {
  const state = open([{ id: 'A', title: 'a', slot: 'heavy' }], {}, configOf({}, LINUX));
  const ready = (facts) => {
    const { methodology, now } = openEngine({ now: T0, idleCpuPercent: 90, ...facts });
    return preview(state, methodology, { now }).ready;
  };
  assert.deepEqual(ready({ freeMemoryBytes: 1 }), []);
  assert.deepEqual(ready({ freeMemoryBytes: 4_000_000_000 }), ['A']);
  assert.deepEqual(ready({}), []);
  const { now } = openEngine({});
  assert.equal(new Date(now).toISOString(), now);
});

test('the caller cannot set who acts or when', () => {
  const state = open();
  const { state: after } = openEngine({ now: T0 }).run(state, 'agree', {
    text: 'small commits',
    by: 'implementer',
    now: '2000-01-01T00:00:00.000Z',
  });
  const last = after.events.at(-1);
  assert.deepEqual([last.by, last.at], ['planner', T0]);
});

test('why joins what is wrong and what to do', () => {
  assert.equal(
    reason(() => openEngine({ now: T0 }).run(open(), 'agree', {})),
    'agree needs a text, or an agreement to retire; pass { "text": "..." }, { "text": "...", "replaces": "..." } or { "retire": "..." }',
  );
  assert.equal(why(new Error('disk full')), 'disk full');
  assert.equal(why('odd'), 'odd');
});

// ---------------------------------------------------------------------------- the limits

test('config defaults per platform', () => {
  const expected = (minFreeMemoryBytes, cpu) => ({
    concurrency: 10,
    claims: { heavySlots: 2, lightSlots: 8, minFreeMemoryBytes, ...cpu },
    usage: { overEstimate: 2 },
    checks: { feedback: true },
  });
  const cpu = { minIdleCpuPercent: 40 };
  assert.deepEqual(configOf({}, { totalMemoryBytes: 34_359_738_368, platform: 'darwin' }), expected(6_871_947_673, cpu));
  assert.deepEqual(configOf({}, LINUX), expected(3_200_000_000, cpu));
  assert.deepEqual(configOf({}, { ...LINUX, platform: 'win32' }), expected(3_200_000_000, {}));
  assert.deepEqual(configOf({}, LINUX, '/r/w').workspace, { minFreeDiskBytes: 30_000_000_000 });
});

test('every field of the tool replaces its default, and ex-workflow takes the result', () => {
  const config = configOf(
    {
      heavy_slots: 1,
      light_slots: 3,
      min_free_memory_bytes: 5,
      min_idle_cpu_percent: 6,
      min_free_disk_bytes: 7,
      max_wait_ms: 8,
      over_estimate: 9,
      review_every_merges: 10,
      review_every_ms: 11,
      feedback: false,
    },
    { ...LINUX, platform: 'win32' },
  );
  assert.deepEqual(config, {
    concurrency: 4,
    claims: { heavySlots: 1, lightSlots: 3, minFreeMemoryBytes: 5, minIdleCpuPercent: 6, maxWaitMs: 8 },
    usage: { overEstimate: 9 },
    workspace: { minFreeDiskBytes: 7 },
    checks: { feedback: false },
    review: { everyMerges: 10, everyMs: 11 },
  });
  assert.equal(configOf({ concurrency: 5 }, LINUX).concurrency, 5);
  assert.deepEqual(open([], {}, config).config.review, config.review);
  assert.match(reason(() => open([], {}, configOf({ heavy_slots: 0 }, LINUX))), /heavy_slots must be/);
});

// ----------------------------------------------------------------------- the conversions

test('a unit of the tool becomes a unit of the job', () => {
  const full = {
    id: 'B',
    title: 'b',
    role: 'implementer',
    depends_on: ['A'],
    brief_path: 'b.md',
    verify: 'npm test',
    touches: ['src'],
    checks: ['tests'],
    slot: 'heavy',
    estimate: { tokens: 10, duration_ms: 20 },
    workspace: [{ path: '/r/w/b', kind: 'temp' }],
    irreversible: true,
    prove: 'a copy exists',
  };
  const { id, title, role, depends_on: dependsOn, estimate: _estimate, ...same } = full;
  assert.deepEqual(driveUnit(full), {
    item: { id, title, role, dependsOn },
    unit: { ...same, estimate: { tokens: 10, durationMs: 20 } },
  });
  const job = { id: 'job1', goal: 'g', workspace_root: '/r/w', checks: { tests: { command: 'npm test' } } };
  const state = open([{ id: 'A', title: 'a' }, full], { job, budget: budgetOf({ tokens: 5, duration_ms: 6, turns: 7 }) });
  assert.deepEqual(state.iterations[0].budget, { tokens: 5, turns: 7, wallclockMs: 6 });
  // an update holds only what was given: no slot appears
  assert.deepEqual(unitFields({ estimate: { duration_ms: 1 } }), { estimate: { durationMs: 1 } });
});

test('a unit without slot and role is light, and gets the role that fits', () => {
  const state = open([
    { id: 'A', title: 'a' },
    { id: 'B', title: 'b' },
    { id: 'R', title: 'r', reviews: ['A'] },
  ], {}, { claims: { lightSlots: 1 } });
  const engine = openEngine({ now: T0 });
  const first = next(state, engine.methodology, { now: T0 });
  assert.deepEqual(first.briefs.map((b) => [b.item.id, b.role.id]), [['A', 'implementer']]);
  const done = finish(first.state, 'A', { model: 'm', basis: 'actual', tokens: 5 });
  const review = next(done, engine.methodology, { now: T0, items: ['R'] });
  assert.deepEqual(review.briefs.map((b) => [b.item.id, b.role.id]), [['R', 'reviewer']]);
});

function finish(state, unit, usage) {
  const { role } = state.items[unit];
  const handoff = { item: unit, role, produced: [], notes: 'n', do_not: [], open_questions: [] };
  const run = accountingOf(usage, { unit, role, startedAt: T0, endedAt: T0 });
  return complete(state, openEngine({ now: T0 }).methodology, handoff, run, T0).state;
}
const started = (units) => next(open(units), openEngine({ now: T0 }).methodology, { now: T0 }).state;

test('usage: one total, two parts, an estimate', () => {
  const state = started([{ id: 'A', title: 'a' }]);
  const after = (usage) => {
    const s = finish(state, 'A', { model: 'm', duration_ms: 50, ...usage });
    const { tokensIn, tokensOut, durationMs, estimate } = s.accounting[0];
    return { tokensIn, tokensOut, durationMs, estimate, spent: s.iterations[0].spent.tokens, run: s.ext.drive.runs[0] };
  };
  const about = { agent_id: 'a1', tool_uses: 3, waited_ms: 4, note: 'x' };
  assert.deepEqual(after({ basis: 'actual', tokens: 100, ...about }), {
    tokensIn: 100, tokensOut: 0, durationMs: 50, estimate: undefined, spent: 100,
    run: { id: 'A#1', item: 'A', agent_id: 'a1', split: 'unknown', toolUses: 3, waitedMs: 4, note: 'x', line: 1 },
  });
  assert.deepEqual(after({ basis: 'estimated', tokens_in: 60, tokens_out: 40 }), {
    tokensIn: 60, tokensOut: 40, durationMs: 50, estimate: true, spent: 100, run: { id: 'A#1', item: 'A', line: 1 },
  });
  const total = after({ basis: 'actual', tokens: 100, agent_id: 'a1', cumulative: true }).run.total;
  assert.deepEqual(total, { tokensIn: 100, tokensOut: 0, durationMs: 50 });
});

test('unknown usage is 0 tokens with estimate, and the job is charged the estimate', () => {
  const ended = { unit: 'A', role: 'implementer', startedAt: T0, endedAt: T0 };
  const { tokensIn, tokensOut, estimate, run } = accountingOf({ model: 'm', basis: 'unknown' }, ended);
  assert.deepEqual([tokensIn, tokensOut, estimate, run], [0, 0, true, { basis: 'unknown' }]);
  const state = finish(started([{ id: 'A', title: 'a', estimate: { tokens: 700 } }]), 'A', { model: 'm', basis: 'unknown' });
  assert.equal(state.iterations[0].spent.tokens, 700);
});

test('usage that contradicts itself is refused', () => {
  const ended = { unit: 'A', role: 'implementer', startedAt: T0, endedAt: T0 };
  const say = (usage) => reason(() => accountingOf({ model: 'm', basis: 'actual', ...usage }, ended));
  const none = 'usage has basis "actual" and no tokens; give usage.tokens, or basis "unknown" when the host shows no number';
  assert.equal(say({}), none);
  assert.equal(say({ tokens: 0 }), none);
  assert.equal(say({ tokens_in: 0, tokens_out: 0 }), none);
  assert.match(say({ basis: 'estimated' }), /^usage has basis "estimated" and no tokens; /);
  assert.match(say({ basis: 'unknown', tokens: 5 }), /^usage has tokens and basis "unknown"; /);
  assert.match(say({ tokens_in: 5 }), /^usage has only one of tokens_in and tokens_out; /);
  assert.match(say({ tokens: 9, tokens_in: 5, tokens_out: 5 }), /^usage\.tokens is 9, but .* make 10; /);
  assert.equal(accountingOf({ model: 'm', basis: 'actual', tokens: 10, tokens_in: 5, tokens_out: 5 }, ended).tokensOut, 5);
});

test('"the job has ended" and "stopped" are each asked in one place', () => {
  const folder = new URL('../src/workflow/', import.meta.url);
  const asking = (pattern) =>
    readdirSync(folder).filter((name) => pattern.test(readFileSync(new URL(name, folder), 'utf8')));
  assert.deepEqual(asking(/\.endedAt !== undefined/), ['engine.ts']);
  assert.deepEqual(asking(/\.item === undefined\)|stoppedBy\./), ['engine.ts']);
});

test('a text that passed once is read again as its own object, and hides no fault of another', () => {
  const good = serialize(open([{ id: 'A', title: 'a' }, { id: 'B', title: 'b', depends_on: ['A'] }]));
  const first = parseState(good, PATH);
  const second = parseState(good, PATH);
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  second.items = {};
  assert.deepEqual(parseState(good, PATH), first);
  assert.match(refused(good.replace('"version":1', '"version":2')), /version expected 1/);
  assert.deepEqual(parseState(good, PATH), first);
});
