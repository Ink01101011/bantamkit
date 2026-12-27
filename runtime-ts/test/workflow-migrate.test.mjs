/**
 * J105-MG1: a Shiftwork checkpoint as the state of a workflow job. One test per row of the table in
 * spec section 7, and one per refusal; the checkpoints are made up.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { complete, decide, next, preview } from 'ex-workflow';
import { driveStateSchema, validate } from 'ex-workflow/schema';

import { schemaError } from '../dist/contract.js';
import { openEngine, parseState, serialize, why } from '../dist/workflow/engine.js';
import { migrate } from '../dist/workflow/migrate.js';

const NOW = '2026-12-25T12:00:00.000Z';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const FIXTURE = read('./fixtures/workflow-migrate/job.json');
const LOG = read('./fixtures/workflow-migrate/job.json.log.jsonl').split('\n');
const OLD_SCHEMA = JSON.parse(read('../../assets/schemas/shiftwork-checkpoint.json'));

function frozen(value) {
  if (typeof value === 'object' && value !== null) Object.values(Object.freeze(value)).forEach(frozen);
  return value;
}
/** Converts, and checks what holds for every result: a valid job file, the same bytes again. */
function run(checkpoint, log = [], config = {}) {
  frozen(checkpoint);
  frozen(log);
  const out = migrate(checkpoint, log, NOW, config);
  const text = serialize(out.state);
  assert.equal(serialize(parseState(text, 'job.json')), text);
  assert.deepEqual(validate(driveStateSchema, JSON.parse(text)), []);
  const again = migrate(checkpoint, log, NOW, config);
  assert.deepEqual([serialize(again.state), again.notes], [text, out.notes]);
  const { drive, bantamkit } = out.state.ext;
  return { ...out, drive, job: drive.job, kept: bantamkit.migrated, items: out.state.items };
}
const fixture = (config) => run(JSON.parse(FIXTURE), LOG, config);

const unit = (id, more = {}) => ({
  id,
  title: `unit ${id}`,
  brief_path: `briefs/${id}.md`,
  status: 'todo',
  role: 'implementer',
  depends_on: [],
  verify: 'npm test',
  ...more,
});
/** A small checkpoint that the old schema accepts; `change` may break it. */
function made(units, change = () => {}) {
  const checkpoint = {
    version: 1,
    job: { id: 'job1', goal: 'g', done_definition: 'd', constraints: [] },
    plan: { cursor: units[0]?.id ?? 'A', units },
    state: { repo: { branch: 'main', head_sha: 'abc', dirty: false }, artifacts: [], external: [] },
    history: [],
    retro: [],
    handoff: { next_action: 'n', open_questions: [], do_not: [] },
  };
  change(checkpoint);
  return checkpoint;
}
const lines = (...records) => records.map((r) => JSON.stringify(r));
const brief = (id, ts) => ({ event: 'brief', role: 'implementer', ts, unit: id });
const out = (id, ts, more = {}) => ({
  ts,
  unit: id,
  role: 'implementer',
  status: 'done',
  model: 'm',
  tokens: 10,
  duration_ms: 5,
  ...more,
});
const completions = (state, id) =>
  state.events.filter((e) => e.type === 'item.completed' && e.payload.id === id).map((e) => e.payload);
const hasNote = (notes, start, about = '') =>
  assert.ok(notes.some((n) => n.startsWith(start) && n.includes(about)), `${start} ${about}: ${notes.join('\n')}`);

test('the made-up checkpoints are ones Shiftwork accepts', () => {
  assert.equal(schemaError(FIXTURE, OLD_SCHEMA), null);
  assert.equal(schemaError(JSON.stringify(made([unit('A')])), OLD_SCHEMA), null);
});

// ------------------------------------------------------------------- the four the planner left

test('retro: each entry is a raised lesson with all its words, on the unit that it names', () => {
  const { state, notes } = fixture();
  assert.equal(state.lessons.length, 1);
  const { text, scope, status, item } = state.lessons[0];
  assert.deepEqual([scope, status, item], ['policy', 'raised', 'A']);
  assert.equal(text, 'A; patch_applied_to: job.agreements; adopted: one commit per unit');
  hasNote(notes, 'lessons that wait for an answer');
  const free = run(made([unit('A')], (c) => c.retro.push({ trigger: 'slow gate', patch_applied_to: 'x', seq: 3 })));
  assert.equal(free.state.lessons[0].text, 'slow gate; patch_applied_to: x; seq: 3');
  assert.equal(free.state.lessons[0].item, undefined);
});

test('open questions: one question item each, next to units that have such an id', () => {
  const { state, items } = fixture();
  assert.deepEqual(
    ['question-1', 'question-2'].map((id) => [items[id].type, items[id].role, items[id].status, items[id].title]),
    [
      ['question', 'planner', 'todo', 'Which name for the flag?'],
      ['question', 'planner', 'todo', 'Is the mirror up? (answered when this exits 0: curl -sf localhost)'],
    ],
  );
  assert.equal(items['question-1'].iteration, state.iterations[0].id);
  const taken = run(made([unit('question-1')], (c) => c.handoff.open_questions.push('why?')));
  assert.equal(taken.items['question-2'].title, 'why?');
});

test('state.external: only a running entry stops the job, as text; the others are kept', () => {
  const { state, kept, notes } = fixture();
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0].item, undefined);
  assert.match(state.pending[0].question, /ci run 12 .*exits 0: exit 1$/);
  assert.deepEqual(kept.external, [{ kind: 'pr', ref: '#4', status: 'merged' }]);
  hasNote(notes, 'the job is stopped until this is over', 'ci run 12');
  const engine = openEngine({ now: NOW });
  assert.deepEqual(next(state, engine.methodology, { now: NOW }).briefs, []);
  const on = decide(state, state.pending[0].id, 'approve', 'planner', 'it is over', NOW, engine.methodology);
  assert.ok(next(on, engine.methodology, { now: NOW }).briefs.length > 0);
});

test('agreements: more than the limit raises the limit to their number', () => {
  const many = Array.from({ length: 23 }, (_, i) => `rule ${i}`);
  const { state, notes } = run(made([unit('A')], (c) => (c.job.agreements = many)));
  assert.deepEqual(state.agreements, many);
  assert.equal(state.config.maxAgreements, 23);
  hasNote(notes, 'the limit of working agreements was raised', '23');
  const few = fixture();
  assert.deepEqual([few.state.agreements, few.state.config.maxAgreements], [['one commit per unit'], 20]);
});

test('startedAt is the time of the brief before the clock-out, else the end stands there', () => {
  const { state } = fixture();
  const [first, second] = state.accounting.filter((a) => a.item === 'A');
  assert.deepEqual([first.startedAt, first.endedAt], ['2026-12-01T08:00:00Z', '2026-12-01T08:30:00Z']);
  assert.equal(second.startedAt, '2026-12-01T09:00:00Z');
  assert.equal(state.iterations[0].startedAt, '2026-12-01T08:00:00Z');
  const none = run(made([unit('A', { status: 'done' })]), lines(out('A', '2026-12-02T00:00:00Z')));
  assert.equal(none.state.accounting[0].startedAt, '2026-12-02T00:00:00Z');
  hasNote(none.notes, 'start not known', 'A#1');
});

// ----------------------------------------------------------------------------------- the job

test('version and the job: id, goal, done, constraints, models, budget', () => {
  const { state, job } = fixture();
  assert.deepEqual([state.version, state.methodology], [1, 'drive']);
  assert.deepEqual([job.id, job.goal, job.done], ['job7', 'faster recall', 'npm test is green']);
  assert.deepEqual(job.constraints, ['Node 20 and later']);
  assert.deepEqual(job.models, { implementer: ['model-m'], reviewer: ['model-l'] });
  assert.deepEqual(state.iterations[0].budget, { tokens: 1000000, turns: 40, wallclockMs: 36000000 });
  assert.deepEqual(state.iterations[0].spent, { tokens: 3800, turns: 4, wallclockMs: 3660000 });
});

test('job.authorized is never an approval; the cursor is dropped', () => {
  const { state, notes } = run(made([unit('A')], (c) => (c.job.authorized = ['tag'])));
  hasNote(notes, 'job.authorized is not an approval here', 'tag');
  assert.ok(!/authorized|cursor/.test(serialize(state)));
});

test('an investigation or experiment goes on as an ordinary job, its data word for word', () => {
  const experiment = { objective: 'ms', direction: 'minimize', base_sha: 'abc', harness: 'x', concurrency_cap: 2 };
  const extra = { candidate: { workspace: '/w/a', author_role: 'implementer' }, commits: ['abc'] };
  const a = run(made([unit('A', extra)], (c) => Object.assign(c.job, { kind: 'experimentation', experiment })));
  assert.deepEqual([a.kept.kind, a.kept.experiment, a.kept.units], ['experimentation', experiment, { A: extra }]);
  hasNote(a.notes, 'goes on as an ordinary job', 'experimentation');
  const words = {
    kind: 'investigation',
    question: 'why?',
    hypotheses: [{ id: 'H1', claim: 'c', falsified_by: 'f' }],
    single_hypothesis_rationale: 'one',
    conclusion: { outcome: 'stopped', evidence: ['e'] },
  };
  const tested = { tests: ['H1'], procedure: 'p', concludes: true };
  const b = run(made([unit('A', tested), unit('B', { replay_of: 'A' })], (c) => Object.assign(c.job, words)));
  const { at, repo, units, ...rest } = b.kept;
  assert.deepEqual(rest, words);
  assert.deepEqual(units, { A: tested, B: { replay_of: 'A' } });
});

test('the repository is kept, but is no folder; artifacts are the files of the job', () => {
  const { job, kept } = fixture();
  assert.equal(job.repo, undefined);
  assert.deepEqual(kept.repo, { branch: 'feat/recall', head_sha: '1a2b3c4', dirty: false });
  assert.deepEqual([job.files, kept.artifacts], [['docs/spec.md'], [{ path: 'docs/spec.md', role: 'spec' }]]);
});

test('the handoff: next, notes, do_not; an empty text is left out', () => {
  const { job } = fixture();
  assert.deepEqual([job.next, job.notes, job.do_not], ['finish C', 'bench: 12 ms', ['touch the old cache']]);
  assert.ok(!('notes' in run(made([unit('A')], (c) => (c.handoff.notes = '')))).job);
});

// --------------------------------------------------------------------------------- the units

test('units: id, title, role, dependencies and the fields of a unit', () => {
  const { items, drive, kept } = fixture();
  assert.deepEqual(Object.keys(items).slice(0, 6).sort(), ['A', 'C', 'D', 'E', 'R', 'X']);
  assert.deepEqual([items.A.title, items.A.role, items.R.role], ['index the store', 'implementer', 'reviewer']);
  assert.deepEqual(items.E.dependsOn, ['C', 'D']);
  assert.deepEqual(drive.units.C, {
    slot: 'light',
    brief_path: 'briefs/C.md',
    verify: 'npm test',
    touches: ['src/recall.ts'],
  });
  assert.deepEqual([drive.units.E.irreversible, drive.units.E.prove], [true, 'npm pack --dry-run']);
  assert.deepEqual(kept.units, { A: { commits: ['1a2b3c4'] }, E: { irreversible: 'tag' } });
});

test('status: done, dropped and todo stay; what was running is todo; blocked has its reason', () => {
  const { items, notes } = fixture();
  const all = Object.fromEntries(Object.values(items).map((i) => [i.id, i.status]));
  assert.deepEqual([all.A, all.R, all.X, all.C, all.D, all.E], ['done', 'done', 'dropped', 'todo', 'blocked', 'todo']);
  hasNote(notes, 'was running and is todo now', 'C');
  assert.deepEqual(items.D.blockers.map((b) => [b.reason, b.clearedAt]), [['stopped\nwaits for the wording', undefined]]);
  const old = run(made([unit('A', { status: 'blocked' })], (c) => c.history.push({ unit: 'A', outcome: 'x', notes: 'no key' })));
  assert.deepEqual([old.items.A.status, old.items.A.blockers[0].reason], ['blocked', 'no key']);
  // a brief alone means running; one that a clock-out answered does not
  const { notes: more } = run(
    made([unit('A'), unit('B')]),
    lines(brief('A', '2026-12-01T00:00:00Z'), brief('B', '2026-12-01T00:00:00Z'), out('B', '2026-12-01T01:00:00Z')),
  );
  hasNote(more, 'was running and is todo now; start it again with workflow_next: A');
  assert.ok(!more.some((n) => n.startsWith('was running') && n.endsWith('B')));
});

test('a dropped unit holds nothing back: Shiftwork took it for finished work', () => {
  const { items, notes } = fixture();
  assert.deepEqual([items.C.dependsOn, items.X.dependsOn], [['A'], ['A']]);
  hasNote(notes, 'does not wait for or review a dropped unit any more', 'C');
  const review = { role: 'reviewer', depends_on: ['A', 'B'], reviews: ['A', 'B'] };
  const units = [unit('A', { status: 'dropped' }), unit('B', { status: 'done' }), unit('R', review)];
  const { state } = run(made(units));
  assert.deepEqual([state.items.R.dependsOn, state.ext.drive.units.R.reviews], [['B'], ['B']]);
  const { briefs } = next(state, openEngine({ now: NOW }).methodology, { now: NOW });
  assert.deepEqual(briefs.map((b) => b.item.id), ['R']);
});

test('reviews: kept, left out for a dropped unit; an open one is done by a reviewer', () => {
  const { drive } = fixture();
  assert.deepEqual([drive.units.R.reviews, drive.units.X.reviews], [['A'], undefined]);
  const units = [
    unit('A', { status: 'done', role: 'planner' }),
    unit('R', { depends_on: ['A'], reviews: ['A'] }),
  ];
  const { items, notes } = run(made(units));
  assert.equal(items.R.role, 'reviewer');
  hasNote(notes, 'reviews other units, so its role is reviewer now', 'R');
});

// ---------------------------------------------------------------------- attempts and the log

test('attempts are completions with outcome and notes, and the next brief shows them', () => {
  const { state } = fixture();
  const [first, last] = completions(state, 'A');
  assert.deepEqual([first.verdict, first.notes], ['partial', 'half of the index\nthe reader is left']);
  assert.deepEqual([last.verdict, last.notes, last.tokens, last.model], ['done', 'index built\nsee bench.txt', 2000, 'model-m']);
  assert.deepEqual(last.produced, [{ kind: 'commit', ref: '1a2b3c4' }]);
  assert.equal(completions(state, 'D')[0].verdict, 'blocked');
  const engine = openEngine({ now: NOW });
  const on = decide(state, 'p1', 'approve', 'planner', 'over', NOW, engine.methodology);
  const brief = next(on, engine.methodology, { now: NOW, items: ['C'] }).briefs[0];
  assert.equal(brief.upstream[0].notes, 'index built\nsee bench.txt');
});

test('attempts belong to the last runs; one without a clock-out in the log is a run without usage', () => {
  const attempts = [
    { status: 'todo', outcome: 'two' },
    { status: 'done', outcome: 'three' },
  ];
  const log = lines(out('A', '2026-12-01T01:00:00Z'), out('A', '2026-12-01T02:00:00Z'), out('A', '2026-12-01T03:00:00Z'));
  const more = run(made([unit('A', { status: 'done', attempts })]), log);
  assert.deepEqual(completions(more.state, 'A').map((c) => c.notes), ['(no notes were recorded)', 'two', 'three']);
  assert.equal(more.state.accounting.length, 3);
  hasNote(more.notes, 'has more clock-outs than handoffs', 'A');
  const less = run(made([unit('A', { status: 'done', attempts })]), log.slice(2));
  assert.deepEqual(less.drive.runs.map((r) => [r.id, r.line]), [['A#1', 1], ['A#2', 2]]);
  assert.deepEqual(
    less.state.accounting.map((x) => [x.tokensIn, x.endedAt]),
    [[0, '2026-12-01T03:00:00Z'], [10, '2026-12-01T03:00:00Z']],
  );
  hasNote(less.notes, 'a clock-out is not in the log', 'A');
});

test('history says nothing new, except of a unit without attempts: that is kept', () => {
  assert.equal(fixture().kept.history, undefined);
  const entry = { unit: 'A', outcome: 'built', commit: 'abc' };
  const { kept, notes } = run(made([unit('A', { status: 'done' })], (c) => c.history.push(entry)));
  assert.deepEqual(kept.history, [entry]);
  hasNote(notes, 'history without an attempt', 'A');
});

test('a clock-out is an accounting line and a run; units and tokens are what Shiftwork counted', () => {
  const { state, drive } = fixture();
  const a = state.accounting[0];
  assert.deepEqual([a.item, a.role, a.model, a.tokensIn, a.tokensOut, a.durationMs], ['A', 'implementer', 'model-m', 1000, 0, 1800000]);
  assert.deepEqual(drive.runs[0], { id: 'A#1', item: 'A', agent_id: 'a1', toolUses: 12, line: 1, split: 'unknown' });
  assert.deepEqual([drive.runs[1].id, drive.runs[1].line, drive.runs[1].note], ['A#2', 2, 'second try']);
  assert.equal(state.accounting.find((x) => x.item === 'R').estimate, true);
  // what Shiftwork's budget counted of this log, when it was still there to ask
  assert.deepEqual(state.iterations[0].spent, { tokens: 3800, turns: 4, wallclockMs: 3660000 });
});

test('0 or missing tokens: usage not known, nothing charged, the duration stays', () => {
  const log = lines(
    out('A', '2026-12-01T01:00:00Z', { tokens: 0 }),
    out('B', '2026-12-01T02:00:00Z', { tokens: undefined, duration_ms: undefined }),
  );
  const { state, drive, notes } = run(made([unit('A', { status: 'done' }), unit('B', { status: 'done' })]), log);
  assert.deepEqual(state.iterations[0].spent, { tokens: 0, turns: 2, wallclockMs: 5 });
  assert.deepEqual(drive.runs[1], { id: 'B#1', item: 'B', line: 1, reserved: 0 });
  hasNote(notes, 'usage not known, so nothing is charged', 'A#1, B#1');
  const { usage } = openEngine({ now: NOW }).methodology.report(state);
  assert.deepEqual([usage.unknown, usage.tokens.unknownCharged], [['A#1', 'B#1'], 0]);
});

test('a model that job.models does not allow is kept and noted', () => {
  const units = [unit('A', { status: 'done' })];
  const { state, notes } = run(
    made(units, (c) => (c.job.roles = { implementer: ['other'] })),
    lines(out('A', '2026-12-01T01:00:00Z')),
  );
  assert.equal(state.accounting[0].model, 'm');
  hasNote(notes, 'ran on a model that job.models does not allow', 'A#1 (m)');
});

test('the log: strays and broken lines are counted, uncommitted takes the clock-out back', () => {
  const { notes } = fixture();
  hasNote(notes, 'log lines of units that are not in the plan, left out', '1 (77 tokens)');
  hasNote(notes, 'log lines that are not JSON objects, left out', '1');
  const log = lines(
    brief('A', '2026-12-01T00:00:00Z'),
    out('A', '2026-12-01T01:00:00Z', { tokens: 99 }),
    { event: 'uncommitted', role: 'implementer', ts: '2026-12-01T01:00:00Z', unit: 'A' },
    out('A', '2026-12-01T01:01:00Z'),
  );
  const { state } = run(made([unit('A', { status: 'done' })]), log);
  assert.deepEqual(state.accounting.map((a) => [a.tokensIn, a.startedAt]), [[10, '2026-12-01T00:00:00Z']]);
  const open = run(made([unit('A')]), log.slice(0, 3));
  assert.equal(open.state.accounting.length, 0);
  hasNote(open.notes, 'was running and is todo now', 'A');
});

test('a long note of the import is cut; the whole one is in its event', () => {
  const units = Array.from({ length: 80 }, (_, i) => unit(`U${i}`, { status: 'done' }));
  const { state, notes } = run(made(units));
  const [note] = notes;
  assert.ok(note.length < 350 && note.endsWith('(whole in the event of the import)'), note);
  assert.match(state.events.find((e) => e.payload.ceremony === 'import').payload.data.notes[0], /U79$/);
});

test('a time that is missing, in the future or without a zone is the time of the conversion', () => {
  for (const ts of [undefined, '2027-01-01T00:00:00Z', '2026-12-01T00:00:00', 'yesterday']) {
    const { state, notes } = run(made([unit('A', { status: 'done' })]), lines(out('A', ts)));
    assert.equal(state.accounting[0].endedAt, NOW);
    hasNote(notes, 'no usable time in the log', 'A');
  }
});

// -------------------------------------------------------------------------------- it goes on

test('the job goes on: start, complete, and close when all is answered', () => {
  const { state } = run(made([unit('A', { status: 'done' }), unit('B', { depends_on: ['A'] })]), lines(out('A', '2026-12-01T01:00:00Z')), {
    checks: { feedback: true },
  });
  const engine = openEngine({ now: NOW });
  const { methodology } = engine;
  assert.deepEqual(preview(state, methodology, { now: NOW }).ready, ['B']);
  const started = next(state, methodology, { now: NOW });
  const handoff = { item: 'B', role: 'implementer', verdict: 'done', produced: [], notes: 'ok', do_not: [], open_questions: [] };
  const usage = {
    item: 'B',
    role: 'implementer',
    model: 'm',
    tokensIn: 7,
    tokensOut: 0,
    durationMs: 1,
    startedAt: NOW,
    endedAt: NOW,
    run: { basis: 'actual', split: 'unknown' },
  };
  const { state: ended } = complete(started.state, methodology, handoff, usage, NOW);
  assert.deepEqual(ended.iterations[0].spent, { tokens: 17, turns: 2, wallclockMs: 6 });
  // only the unit that ran here owes feedback
  assert.throws(() => engine.run(ended, 'close', {}), /"B" has not answered lessons/);
  const answered = engine.run(ended, 'feedback', { item: 'B', lessons: [], brought_nothing: [] }).state;
  const closed = engine.run(answered, 'close', {}).state;
  assert.equal(closed.iterations[0].outcome, 'completed');
});

// ------------------------------------------------------------------------------- the refusals

function refusal(checkpoint) {
  frozen(checkpoint);
  try {
    migrate(checkpoint, [], NOW);
  } catch (error) {
    assert.equal(error.name, 'WorkflowError', String(error.stack));
    return why(error);
  }
  return assert.fail('nothing was refused');
}

test('refused: what is no checkpoint, another version, a broken part', () => {
  for (const value of [null, 'text', [], {}]) assert.match(refusal(value), /^not a Shiftwork checkpoint/);
  assert.match(refusal(made([], (c) => (c.version = 2))), /version 2 is not 1; nothing was written; give the path of a valid Shiftwork checkpoint$/);
  assert.match(refusal(made([], (c) => delete c.handoff)), /handoff must be an object/);
  assert.match(refusal(made([], (c) => (c.plan.units = 'A'))), /plan\.units must be a list/);
  assert.match(refusal(made([], (c) => delete c.job.goal)), /job\.goal is missing/);
  assert.match(refusal(made([unit('A', { status: 'paused' })])), /unit "A" has the status paused/);
  assert.match(refusal(made([unit('A'), unit('A')])), /two units have the id "A"/);
});

test('refused: an unknown dependency, a cycle, an id that is not allowed', () => {
  assert.match(refusal(made([unit('A', { depends_on: ['Z'] })])), /unknown item\(s\) Z/);
  assert.match(refusal(made([unit('A', { depends_on: ['B'] }), unit('B', { depends_on: ['A'] })])), /A, B wait for each other/);
  assert.match(refusal(made([unit('a b')])), /item id "a b" is not a valid id/);
  assert.match(refusal(made([unit('A')], (c) => (c.job.id = '../x'))), /job id "\.\.\/x" is not a valid id/);
});
