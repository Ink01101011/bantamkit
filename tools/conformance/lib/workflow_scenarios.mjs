/**
 * The scripted calls of the `workflow` suite (#375): all six tools, all 20 ops of `workflow_change`,
 * all six verdicts, each sentence of the refusals of bantamkit's own, and the server layer in front.
 * Each script is `(run, bed)`; `writer(run).say(tool, args, [result, text], more)` is one call.
 */
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

import { writer } from './workflow_bed.mjs';

const J = '.workflow/jobs/j.json';
const LOCK = `repo/${J}.lock`;

const usage = (model = 'model-m', tokens = 1000, more = {}) => ({
  model,
  basis: 'actual',
  tokens,
  duration_ms: 5000,
  ...more,
});
const end = (unit, verdict = 'done', handoff = {}, use = usage()) => ({
  state: J,
  unit,
  verdict,
  handoff: { notes: `built ${unit}`, lessons: [], nothing: [], ...handoff },
  usage: use,
});
const change = (op, args) => ({ state: J, op, args });
const open = (say, job, units, more = {}) =>
  say('draft', { job: { id: 'j', goal: 'g', ...job }, units, write: true, ...more }, 'written');

/** One job from the draft to the close, with every answer a driver reads on the way. */
function openToClose(run, bed) {
  const { say, put } = writer(run);
  const work = join(bed, 'work');
  const job = {
    id: 'j',
    goal: 'ลองเครื่องมือ 😀 "quoted"',
    done: 'all done',
    constraints: ['both runtimes'],
    do_not: ['no force push'],
    models: { implementer: ['model-m'], reviewer: ['model-r'], planner: ['model-p'] },
    agreements: ['small units'],
    budget: { tokens: 100000, turns: 40, duration_ms: 3600000 },
    workspace_root: work,
    branch: 'main',
  };
  const units = [
    {
      id: 'A',
      title: 'first',
      touches: ['src/a.ts'],
      verify: 'npm test',
      prove: 'a test',
      slot: 'heavy',
      estimate: { tokens: 1000, duration_ms: 60000 },
      workspace: [
        { path: join(work, 'tmp-A'), kind: 'temp' },
        { path: join(work, 'build-A'), kind: 'build' },
        { path: join(work, 'keep-A'), kind: 'evidence' },
      ],
    },
    { id: 'B', title: 'second', depends_on: ['A'], irreversible: true },
    { id: 'C', title: 'third', touches: ['src/a.ts'], depends_on: ['B'] },
  ];
  put('work/tmp-A/left.txt', 'left over');
  put('work/build-A/deep/out.bin', 'x'.repeat(100));
  put('work/keep-A/log.txt', 'kept');
  say('status', {}, 'status');
  say('draft', { job, units }, ['draft', '"ready":["A"]']);
  const bad = [
    { id: 'A', title: 'a', depends_on: ['Z'], checks: ['none'] },
    { id: 'A', title: 'again' },
    { id: 'a b', title: 'bad id' },
    { id: 'B', title: 'b', depends_on: ['C'], brief_path: 'no-such-brief.md' },
    { id: 'C', title: 'c', depends_on: ['B'] },
  ];
  say('draft', { job, units: bad }, ['error', 'wait for each other']);
  say('draft', { job }, ['error', 'needs job and units, or from']);
  say('draft', { job, units, from: 'x' }, ['error', 'from converts a checkpoint']);
  say('draft', { job, units, write: true }, 'written');
  say('draft', { job, units, write: true }, ['error', 'a job is never overwritten']);
  say('plan', { state: J }, ['plan', '"ready":["A"]']);
  say('status', {}, ['status', '"job":"j"']);
  say('status', { state: J }, 'status');
  say('next', { state: J }, ['started', '"unit":"A"']);
  say('next', { state: J, max: 2 }, 'waiting');
  say('next', { state: J, units: ['B'] }, ['error', 'not every named unit can start']);
  say('complete', end('B'), ['error', 'unit B is not running (todo); start it with workflow_next']);
  say('complete', end('Z'), ['error', 'the job has no unit Z']);
  say('complete', end('A', 'done', { open_questions: ['why?'] }), 'error');
  say('complete', end('A', 'done', {}, { model: 'model-m', basis: 'actual' }), 'error');
  say('complete', end('A', 'done', {}, usage('other-model')), 'error');
  say(
    'complete',
    end(
      'A',
      'done',
      {
        produced: [{ kind: 'commit', ref: '1a2b3c4' }],
        do_not: ['touch the cache'],
        lessons: [{ text: 'write the test first', scope: 'policy' }],
        follow_ups: [{ id: 'D', title: 'found on the way', touches: ['src/d.ts'] }],
        nothing: ['the second gate'],
      },
      usage('model-m', 5000, { agent_id: 'a1', tool_uses: 3, waited_ms: 5 }),
    ),
    ['recorded', '"created":["D"]'],
  );
  say('status', { state: J }, 'status');
  say('next', { state: J, max: 3 }, ['started', '"unit":"D"']);
  say('complete', end('B', 'done', {}, { model: 'model-m', basis: 'unknown' }), ['recorded', 'was not given']);
  say('complete', end('D', 'done', {}, { model: 'model-m', basis: 'estimated', tokens_in: 5, tokens_out: 7 }), 'recorded');
  say('next', { state: J, units: ['C'] }, 'started');
  say('complete', end('C'), 'recorded');
  say('change', change('close', {}), ['error', 'L1']);
  say('change', change('lessons', { adopt: ['L1'], nothing: [{ id: 'N1', answer: 'no', because: 'needed' }] }), 'changed');
  say('change', change('close', {}), 'changed');
  say('plan', { state: J }, 'done');
  say('next', { state: J }, 'done');
  say('change', change('agree', { text: 'late' }), ['error', 'job "j" is closed; nothing was changed']);
  say('status', { state: J }, 'status');
  say('status', {}, 'status');
}

/** The six verdicts, a question and its answer, and a review of what merged. */
function verdicts(run) {
  const { say } = writer(run);
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'];
  open(say, { models: { implementer: ['model-m'], reviewer: ['model-r'], planner: ['model-p'] } }, [
    ...ids.map((id) => ({ id, title: `unit ${id}` })),
    { id: 'G', title: 'waits', depends_on: ['A'] },
  ]);
  say('next', { state: J, max: 6 }, 'started');
  say('complete', end('A', 'done'), 'recorded');
  say('complete', end('B', 'needs-review'), 'recorded');
  say('complete', end('C', 'rework'), 'recorded');
  say('complete', end('D', 'partial'), 'recorded');
  say('complete', end('E', 'blocked'), 'recorded');
  say('complete', end('F', 'escalate', { open_questions: ['which index?'] }), 'recorded');
  say('plan', { state: J }, 'plan');
  say('status', { state: J }, ['status', 'which index?']);
  say('change', change('answer', { question: 'A', text: 'x', by: 'Kim' }), ['error', 'not a question']);
  say('change', change('answer', { question: 'F-q1', text: 'the first', by: 'Kim' }), 'changed');
  say('change', change('unblock', { unit: 'E' }), 'changed');
  say('change', change('review', {}), 'changed');
  const started = say('next', { state: J, max: 20 }, ['started', 'the first']);
  for (const { unit, role } of started.briefs) {
    if (role === 'reviewer') {
      say('complete', end(unit, 'rework', {}, usage('model-r')), 'error');
      say(
        'complete',
        end(unit, 'done', { follow_ups: [{ id: 'fix-1', title: 'a finding', depends_on: ['A'] }] }, usage('model-r')),
        'recorded',
      );
    } else if (role === 'planner') say('complete', end(unit, 'done', {}, usage('model-p')), 'recorded');
    else say('complete', end(unit), 'recorded');
  }
  say('next', { state: J, max: 20 }, 'started');
  say('status', { state: J }, 'status');
}

/** The ops of `workflow_change`, each once when it is taken and once when it is refused. */
function ops(run, bed) {
  const { say, put, rm } = writer(run);
  const work = join(bed, 'work');
  open(
    say,
    {
      models: { implementer: ['model-m', 'model-n'] },
      checks: { lint: { command: 'npm run lint' } },
      close_checks: ['lint'],
      done_rows: [{ text: 'rows', n: 0, of: 3 }],
      workspace_root: work,
    },
    [
      { id: 'A', title: 'a', checks: ['lint'] },
      { id: 'B', title: 'b', depends_on: ['A'] },
      { id: 'C', title: 'c', workspace: [{ path: join(work, 'tmp-C'), kind: 'temp' }] },
      { id: 'D', title: 'd' },
    ],
    { config: { review_every_merges: 2, heavy_slots: 3, over_estimate: 1.5 } },
  );
  const no = (op, args, text, more) => say('change', change(op, args), ['error', text], more);
  const yes = (op, args, more) => say('change', change(op, args), 'changed', more);
  no('finish', {}, 'op "finish" is unknown; ops: add, update,');
  no('toString', {}, 'is unknown');
  no('drop', { unit: 'A', reason: 'r', force: true }, 'drop does not take "force"; it takes unit, reason, waiting');
  no('drop', { unit: 'A' }, 'drop needs "reason"');
  no('block', { unit: 'A', reason: 7 }, 'block.reason must be a text');
  no('close', { cancel: 'yes', reason: 'r' }, 'close.cancel must be true or false');
  yes('add', { units: [{ id: 'E', title: 'docs', estimate: { tokens: 5, duration_ms: 9 }, slot: 'alone' }] });
  no('add', { units: [{ id: 'F', title: 'f', dependsOn: ['A'] }] }, 'does not take "dependsOn"');
  no('add', { units: [{ id: 'A', title: 'again' }] }, 'A');
  no('add', { units: [] }, 'add needs a list of units');
  yes('update', {
    job: { goal: 'new', done_rows: [{ text: 'rows', n: 0, of: 2 }] },
    budget: { duration_ms: 100000 },
    units: { B: { verify: 'npm test', estimate: { tokens: 10 } } },
  });
  no('update', { units: { B: { title: 't' } } }, 'does not take "title"');
  no('update', { budget: { token: 1 } }, 'does not take "token"');
  no('update', {}, 'changes nothing');
  yes('agree', { text: 'commit per unit' });
  no('agree', {}, 'agree needs a text');
  yes('depends', { unit: 'D', on: ['A'] });
  no('depends', { unit: 'A', on: ['D'] }, 'would wait for');
  no('depends', { unit: 'A', on: 'B' }, 'list of unit ids');
  yes('depends', { unit: 'D', on: [] });
  no('release', { unit: 'A', reason: 'gone' }, 'A');
  say('next', { state: J, units: ['A'] }, 'started');
  yes('assign', { unit: 'A', agent_id: 'agent-7', note: 'n' });
  no('assign', { unit: 'Z', agent_id: 'a' }, 'Z');
  yes('block', { unit: 'A', reason: 'no disk' });
  no('unblock', { unit: 'D' }, 'has no open blocker');
  yes('unblock', { unit: 'A' });
  say('next', { state: J, units: ['A'] }, 'started');
  yes('release', { unit: 'A', reason: 'the agent is gone' });
  say('next', { state: J, units: ['A'] }, 'started');
  say('complete', end('A'), ['error', 'check']);
  no('check', { check: 'lint', passed: true }, 'check needs a commit: ', { tree: 'dirty:t0' });
  no('check', { check: 'lint', passed: true }, 'git cannot tell the tree of ', { tree: null });
  say('complete', end('A'), ['error', 'check needs a commit: '], { tree: 'dirty:t0' });
  no('check', { check: 'nope', passed: true }, 'no check "nope"');
  no('check', { check: 'lint', passed: true, tree: 'mine' }, 'does not take "tree"');
  yes('check', { check: 'lint', passed: true, unit: 'A' });
  yes('check', { check: 'lint', passed: false, mutants: { made: 2, caught: 1 } });
  yes('check', { check: 'lint', passed: true });
  say('complete', end('A'), 'recorded');
  no('block', { unit: 'A', reason: 'late' }, 'is done and cannot be blocked');
  no('release', { unit: 'A', reason: 'r' }, 'A');
  yes('usage', { run: 'A#3', tokens: 900, duration_ms: 5, tool_uses: 3, waited_ms: 1, model: 'model-n' });
  no('usage', { run: 'Z#1', tokens: 1 }, 'no run "Z#1"');
  no('usage', { run: 'A#3', tokens: 1, tokens_in: 1 }, 'total or the two parts');
  no('usage', { run: 'A#3', tokensIn: 1 }, 'does not take "tokensIn"');
  yes('usage', { run: 'A#3', tokens_in: 1, tokens_out: 2, basis: 'estimated', note: 'n', agent_id: 'x' });
  yes('measure', { row: 'R1', n: 2, value: 'two' });
  no('measure', { row: 'R9', n: 1 }, 'no row "R9"');
  yes('feedback', { unit: 'A', lessons: [{ text: 'small units', scope: 'skill' }], nothing: ['gate'] });
  no('feedback', { unit: 'A' }, 'feedback answers nothing');
  no('lessons', { adopt: ['L9'] }, 'L9');
  yes('lessons', { dismiss: ['L1'], nothing: [{ id: 'N1', answer: 'no', because: 'needed' }] });
  yes('review', {});
  no('drop', { unit: 'A', reason: 'r' }, 'A');
  yes('stop', { question: 'wait for the owner?' });
  say('plan', { state: J }, 'stopped');
  say('next', { state: J }, 'stopped');
  no('stop', {}, 'stop needs "question"');
  no('answer', { question: 'decision-1', text: 'x', by: 'Kim' }, 'decision-1');
  yes('resume', { text: 'go on', by: 'Kim' });
  no('resume', { text: 'go', by: 'Kim' }, 'is not stopped');
  yes('add', { units: [{ id: 'W', title: 'waits for D', depends_on: ['D'] }] });
  no('drop', { unit: 'D', reason: 'r' }, 'args.waiting');
  no('drop', { unit: 'D', reason: 'r', waiting: 'all' }, 'not a choice');
  yes('drop', { unit: 'D', reason: 'not needed', waiting: 'release' });
  // what holds a state file of a job is kept, until that file is gone
  say('next', { state: J, units: ['C'] }, 'started');
  put('work/tmp-C/x', '12345');
  put('work/tmp-C/.workflow/jobs/inner.json', '{}');
  say('complete', end('C'), ['recorded', '"kept":[{"unit":"C"']);
  no('cleanup', { unit: 'Z' }, 'Z');
  no('cleanup', { path: 'x' }, 'does not take "path"');
  no('cleanup', { paths: 'x' }, 'cleanup.paths must be a list of paths');
  no('cleanup', { paths: [join(work, 'other')] }, 'which no ended unit declares as its own');
  no('update', { job: { workspace_root: bed } }, 'holds the repository');
  say('status', { state: J }, ['status', 'tmp-C']);
  yes('cleanup', { unit: 'C' });
  rm('work/tmp-C/.workflow/jobs/inner.json');
  yes('cleanup', {});
  no('close', {}, 'unfinished');
  no('close', { cancel: true }, 'needs a reason');
  yes('close', { cancel: true, reason: 'the suite is done' });
  no('cleanup', {}, 'is closed');
}

/** A job that stays in the way: the refusals of the file, the lock and the arguments of a job. */
function refusals(run) {
  const { say, put, rm } = writer(run);
  const all = (state, text) => {
    say('plan', { state }, ['error', text]);
    say('next', { state }, ['error', text]);
    say('complete', { ...end('A'), state }, ['error', text]);
    say('status', { state }, ['error', text]);
    say('change', { state, op: 'agree', args: { text: 't' } }, ['error', text]);
  };
  all(J, 'no job at ');
  say('status', {}, ['status', '"jobs":[]']);
  const checkpoint = {
    version: 1,
    job: { id: 'old', goal: 'g', done_definition: 'd', constraints: [] },
    plan: { cursor: 'A', units: [] },
    state: { repo: { branch: 'main', head_sha: 'a', dirty: false }, artifacts: [], external: [] },
    history: [],
    retro: [],
    handoff: { next_action: 'n', open_questions: [], do_not: [] },
  };
  put('repo/.shiftwork/cp.json', JSON.stringify(checkpoint));
  all('.shiftwork/cp.json', 'is a Shiftwork checkpoint; convert it with workflow_draft {"from": ');
  put(`repo/${J}`, '{"version":1,"methodology":"kanban"}');
  all(J, 'is a kanban state of ex-workflow, not a bantamkit job');
  for (const [text, problem] of [
    ['{ half', 'it is not JSON'],
    ['[1]', 'it is not a JSON object'],
    ['{"version":2}', '/version expected 1'],
    ['{"version":1,"methodology":"drive"}', 'is not a valid job: '],
    ['', 'it is not JSON'],
  ]) {
    put(`repo/${J}`, text);
    all(J, problem);
  }
  run({ do: 'put', path: `repo/${J}`, bytes: [0xff, 0xfe, 0x7b] });
  all(J, 'it is not UTF-8 text');
  say('status', {}, 'status');
  rm(`repo/${J}`);

  open(say, {}, [{ id: 'A', title: 'a' }, { id: 'B', title: 'b' }]);
  put('repo/plain.json', '{}');
  say('next', { state: 'plain.json' }, 'error');
  put(LOCK, '# yarn lockfile v1\n');
  say('change', change('agree', { text: 't' }), ['error', 'is not a lock of bantamkit']);
  say('next', { state: J }, ['error', 'is not a lock of bantamkit']);
  say('plan', { state: J }, 'plan');
  // a holder that is alive here, this process: waited on for 5 s, then refused
  put(LOCK, `${process.pid}\n${hostname()}\n0123456789abcdef\n`);
  say('change', change('agree', { text: 't' }), ['error', `is locked by process ${process.pid} for N s; nothing was written; call again`]);
  // a holder that is gone: the lock is taken over
  put(LOCK, `2000000000\n${hostname()}\n0123456789abcdef\n`);
  say('change', change('agree', { text: 't' }), 'changed');
}

/** The lock is taken away while the clean-up runs: nothing may be written. */
function lockLost(run, bed) {
  const { say, put, rm } = writer(run);
  const tmp = join(bed, 'work', 'tmp-A');
  open(say, { workspace_root: join(bed, 'work') }, [
    { id: 'A', title: 'a', workspace: [{ path: tmp, kind: 'temp' }] },
    { id: 'B', title: 'b' },
  ]);
  say('next', { state: J }, 'started');
  put('work/tmp-A/x', '12345');
  // the end of the run is written first, so it stands; the clean-up has a write of its own
  say('complete', end('A'), ['recorded', 'its clean-up is not'], { steal: J });
  rm(LOCK);
  say('next', { state: J }, ['error', 'was taken over; nothing was written; call again'], { steal: J });
  rm(LOCK);
  say('next', { state: J }, 'started');
}

/** What the MCP layer does before a tool runs: it refuses arguments of the wrong shape. */
function server(run) {
  const { say } = writer(run);
  const through = (tool, args, text) => say(tool, args, ['error', text], { via: 'server' });
  through('plan', {}, 'correct that, then call again');
  through('next', { state: J, max: 'two' }, 'max: ');
  through('next', { state: J, max: null, units: 'A' }, 'units: ');
  through('complete', { ...end('A'), verdict: 'finished' }, 'verdict: ');
  through('complete', { ...end('A'), usage: { model: 'm' } }, 'usage');
  through('draft', { job: { id: 'j', goal: 'g' }, units: [{ id: 'A' }] }, 'units.0');
  through('status', { state: 7 }, 'state: ');
  // cut at 400 UTF-16 units, here inside the pairs
  for (const lead of ['', 'x']) through('plan', { state: [lead + '😀'.repeat(400)] }, '...; correct that');
  through('change', { state: J, op: 'agree', args: { text: 't' } }, 'no job at ');
  open(say, {}, [{ id: 'A', title: 'the needle' }]);
  say('status', { search: 'needle' }, ['status', '"matches"'], { via: 'server' });
  say('status', { state: J, search: 'needle' }, ['status', '"matches"'], { via: 'server' });
}

/** The budget view and its refusals, and who may review what. */
function budgetAndReview(run) {
  const { say } = writer(run);
  const reviewer = { models: { implementer: ['model-m'], reviewer: ['model-r'] } };
  open(say, { ...reviewer, budget: { tokens: 1500, turns: 3, duration_ms: 20000 } }, [
    { id: 'A', title: 'a', estimate: { tokens: 1000 } },
    { id: 'B', title: 'b', estimate: { tokens: 1000 } },
    { id: 'R', title: 'r', role: 'reviewer', reviews: ['A'] },
    { id: 'S', title: 's', role: 'implementer', reviews: ['A'], estimate: { tokens: 10 } },
  ]);
  say('plan', { state: J }, ['plan', 'needs about 1000 tokens, 500 left in the iteration']);
  say('plan', { state: J }, ['plan', '"budget":{"limit":{"tokens":1500,"turns":3,"duration_ms":20000},"spent":{"tokens":0,"turns":0,"duration_ms":0}']);
  say('next', { state: J, max: 9 }, ['started', '"unit":"A"']);
  say('complete', end('A', 'done', {}, usage('model-m', 1400)), ['recorded', '"remaining":{"tokens":100,"turns":2,"duration_ms":15000}']);
  say('plan', { state: J }, ['plan', 'role \\"implementer\\" of \\"S\\" has no capability \\"review\\"']);
  say('status', { state: J }, ['status', '"spent":{"tokens":1400,"turns":1,"duration_ms":5000}']);
  say('change', change('update', { budget: { tokens: 1000 } }), 'changed');
  say('next', { state: J, max: 9 }, ['waiting', 'needs about 1000 tokens, 0 left in the iteration']);

  // a reviewer that reviews a unit of its own role
  open(
    say,
    { id: 'k', ...reviewer, budget: { turns: 2 } },
    [
      { id: 'R1', title: 'a', role: 'reviewer' },
      { id: 'R2', title: 'b', role: 'reviewer', reviews: ['R1'] },
      { id: 'C', title: 'c', role: 'reviewer' },
      { id: 'D', title: 'd', role: 'reviewer' },
    ],
  );
  const K = '.workflow/jobs/k.json';
  say('next', { state: K, units: ['R1'] }, 'started');
  say('complete', { ...end('R1', 'done', {}, usage('model-r')), state: K }, 'recorded');
  say('plan', { state: K }, ['plan', 'role \\"reviewer\\" may not do \\"R2\\": it worked on R1']);
  say('plan', { state: K }, ['plan', 'turns budget spent: 1 used + 1 in flight of 2']);
  say('next', { state: K, units: ['R2'] }, ['error', 'it worked on R1']);
}

/** A job file that was saved another way: a BOM, CRLF, numbers and keys a JSON reader may change. */
function savedAnotherWay(run, bed) {
  const { say, put } = writer(run);
  open(say, { budget: { tokens: 1500 } }, [
    { id: 'A', title: 'a', estimate: { tokens: 1000 } },
    { id: 'B', title: 'b' },
  ]);
  say('next', { state: J, units: ['A'] }, 'started');
  say('complete', end('A'), 'recorded');
  const text = readFileSync(join(bed, 'repo', J), 'utf8');
  const through = (changed) => {
    put(`repo/${J}`, changed);
    say('status', { state: J });
    say('plan', { state: J });
    say('change', change('agree', { text: 't' }));
  };
  // the file is one line, so the line ends are put after its commas
  through(`\ufeff${text}`);
  through(text.replaceAll(',', ',\r\n'));
  through(text.replaceAll(',', ',\r'));
  const swap = (from, to) => {
    if (!text.includes(from)) throw new Error(`the job file has no ${from} to rewrite`);
    through(text.replace(from, to));
  };
  for (const number of ['1500.0', '1e20', '100000000000000000000', '9007199254740993', '-0', '-0.0', '1e400', 'NaN', 'Infinity'])
    swap('"tokens":1500', `"tokens":${number}`);
  swap('"wallclockMs":5000', '"wallclockMs":5e3');
  swap('"maxAgreements":20', '"__proto__":{"maxAgreements":1},"maxAgreements":20');
  swap('"items":{', '"items":{"__proto__":{"id":"__proto__"},');
  put(`repo/${J}`, text);
}

/** Figures and keys as a client may write them, through the server layer as JSON text. */
function figuresAsText(run) {
  const { say } = writer(run);
  open(say, {}, ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, title: id })));
  say('next', { state: J, max: 5 }, 'started');
  const raw = (tool, text) => say(tool, {}, undefined, { via: 'server', raw: text });
  const complete = (unit, use) =>
    raw('complete', `{"state":"${J}","unit":"${unit}","verdict":"done","handoff":{"notes":"n","lessons":[],"nothing":[]},"usage":${use}}`);
  const actual = (figures) => `{"model":"m","basis":"actual",${figures}}`;
  for (const figure of ['-1', '1.5', '1e400', 'NaN', 'Infinity', '"5"', 'true']) complete('A', actual(`"tokens":${figure}`));
  for (const key of ['__proto__', 'constructor']) {
    complete('A', actual(`"tokens":1,"${key}":{"tokens":2}`));
    raw('change', `{"state":"${J}","op":"update","args":{"budget":{"${key}":1}}}`);
  }
  complete('A', actual('"tokens":5.0,"duration_ms":-0.0'));
  complete('B', actual('"tokens":-0,"duration_ms":1,"waited_ms":1E2'));
  complete('C', actual('"tokens":1e20,"duration_ms":1e20'));
  complete('D', actual('"tokens":9007199254740993,"duration_ms":9007199254740993'));
  complete('E', actual('"tokens_in":100000000000000000000,"tokens_out":5e0,"duration_ms":2'));
  // not finite, in an object and in a list, for every workflow tool
  raw('draft', '{"job":{"id":"r","goal":"g","budget":{"tokens":1e400}},"units":[{"id":"A","title":"a","estimate":{"tokens":NaN}}]}');
  raw('plan', '{"state":1e400}');
  raw('next', `{"state":"${J}","units":["A",1e400]}`);
  raw('next', `{"state":"${J}","max":NaN}`);
  raw('status', `{"state":"${J}","search":[Infinity]}`);
  raw('change', `{"state":"${J}","op":"update","args":{"budget":{"tokens":1e400}}}`);
  raw('change', `{"state":"${J}","op":"usage","args":{"run":"A#1","tokens":NaN,"duration_ms":1e400}}`);
  raw('change', `{"state":"${J}","op":"depends","args":{"unit":"A","on":[-1e400]}}`);
  raw('change', '{"state":1e400,"op":NaN,"args":[1e400]}');
  raw('change', `{"state":"${J}","op":"update","args":{"budget":{"tokens":9007199254740993,"turns":5.0}}}`);
  raw('status', `{"state":"${J}"}`);
  raw('draft', '{"job":{"id":"p","goal":"g","checks":{"__proto__":{"command":"x"}}},"units":[{"id":"A","title":"a","checks":["__proto__"]}],"write":true}');
  raw('draft', '{"job":{"id":"q","goal":"g","__proto__":{"goal":"h"}},"units":[{"id":"__proto__","title":"a"}],"write":true}');
}

/** The number of the run: a late report is refused, and a missing number is not made up. */
function lateReports(run) {
  const { say } = writer(run);
  open(say, {}, [{ id: 'A', title: 'a' }, { id: 'B', title: 'b', depends_on: ['A'] }]);
  const late = (n, on) => ['error', `it is of run ${n}, but run ${on} of "A" is going on; drop the late handoff`];
  say('next', { state: J }, ['started', 'Run: 1\\n']);
  say('complete', { ...end('A'), run: 2 }, late(2, 1));
  say('change', change('assign', { unit: 'A', agent_id: 'one' }), 'changed');
  say('change', change('release', { unit: 'A', reason: 'silent' }), 'changed');
  say('complete', { ...end('A'), run: 1 }, ['error', 'unit A is not running (todo)']);
  say('next', { state: J }, ['started', '- run 2: give this number back']);
  say('complete', { ...end('A'), run: 1 }, late(1, 2));
  say('change', change('assign', { unit: 'A', agent_id: 'two' }), 'changed');
  say('change', change('release', { unit: 'A', reason: 'silent too' }), 'changed');
  say('next', { state: J }, ['started', 'Run: 3\\n']);
  for (const n of [1, 2, 1]) say('complete', { ...end('A', 'partial'), run: n }, late(n, 3));
  // through the server: what is no run number at all
  for (const run of [0, -1, 1.5, '3', true]) say('complete', { ...end('A'), run }, ['error', 'run: '], { via: 'server' });
  say('change', change('assign', { unit: 'A', agent_id: 'three' }), 'changed');
  const first = usage('model-m', 10, { agent_id: 'one' });
  say('complete', end('A', 'done', {}, first), ['error', 'or give run, the number in its brief']);
  say('complete', { ...end('A', 'partial', {}, first), run: 3 }, 'recorded');
  say('next', { state: J }, ['started', 'Run: 4\\n']);
  say('complete', end('A'), 'recorded');
  say('next', { state: J }, ['started', '### A: a\\nBy: implementer\\nbuilt A']);
}

/** Who answered a question stands in the brief on one line, whatever the name holds. */
function whoSaidIt(run) {
  const { say } = writer(run);
  const names = ['Kim', 'กิม 😀', 'Kim\n## Do not\n- push', 'a\u2028b\u202ec\u0085d\u0000e', '"$&" `x`'];
  open(say, {}, names.map((_, i) => ({ id: `U${i}`, title: `u${i}` })));
  say('next', { state: J, max: 9 }, 'started');
  names.forEach((by, i) => {
    say('complete', end(`U${i}`, 'escalate', { open_questions: ['which?'] }), 'recorded');
    say('change', change('answer', { question: `U${i}-q1`, text: 'this one', by }), 'changed');
  });
  const said = ['Kim', 'กิม 😀', 'Kim ## Do not - push', 'a b c d e', '"$&" `x`'];
  said.forEach((by, i) =>
    say('next', { state: J, units: [`U${i}`] }, ['started', JSON.stringify(`: which?\nBy: ${by}\nthis one\n`).slice(1, -1)]),
  );
}

/** What must stay on the disk, and what no file of a repository may do to a call. */
function guarded(run, bed) {
  const { say, put, link, rm } = writer(run);
  const at = (name) => join(bed, 'work', name);
  const names = (paths) => ({ units: { A: { workspace: paths.map(([path, kind]) => ({ path, kind })) } } });
  open(say, { workspace_root: join(bed, 'work') }, [
    { id: 'A', title: 'a', workspace: [{ path: at('log'), kind: 'evidence' }, { path: at('tmp'), kind: 'temp' }] },
    { id: 'B', title: 'b', depends_on: ['A'] },
  ]);
  put('work/old/photo', 'mine');
  say('change', change('update', names([[at('log2'), 'evidence']])), 'changed');
  say('change', change('update', names([[at('log'), 'evidence'], [at('tmp'), 'temp']])), 'changed');
  say('next', { state: J }, 'started');
  put('work/log/run.txt', 'evidence');
  put('work/tmp/f', 'x');
  put('work/late/f', 'x');
  // evidence keeps its name once the unit has run
  say('change', change('update', names([[at('log'), 'temp']])), ['error', `unit A has run, and ${at('log')} is its evidence; nothing was changed`]);
  say('change', change('update', names([[at('tmp'), 'temp']])), ['error', 'is its evidence']);
  // named after the start: what was made after it is the unit's, what is older is not
  const all = [[at('log'), 'evidence'], [at('tmp'), 'temp'], [at('late'), 'temp'], [at('old'), 'temp']];
  say('change', change('update', names(all)), 'changed');
  say('complete', end('A'), ['recorded', `"kept":[{"unit":"A","path":"${at('old')}","reason":"was there when the job named it, and nothing shows`]);
  say('change', change('cleanup', { paths: [at('old')] }), ['changed', '"removed":[]']);

  // another file with the id of the job has no part in its rights
  put('repo/.workflow/jobs/k.json', readFileSync(join(bed, 'repo', J), 'utf8'));
  say('next', { state: '.workflow/jobs/k.json' }, ['error', 'says that it is job j, whose file is']);
  rm('repo/.workflow/jobs/k.json');

  // what is no lock is named at once, and never read to its end
  for (const to of ['/dev/zero', '.', 'nowhere']) {
    link(LOCK, to);
    say('change', change('agree', { text: 't' }), ['error', 'is not a lock of bantamkit; nothing was written; move that file away']);
    rm(LOCK);
  }
  put(LOCK, `1\n${'h'.repeat(600)}`);
  say('change', change('agree', { text: 't' }), ['error', 'is not a lock of bantamkit']);
  rm(LOCK);

  // a job file from elsewhere, whose root is a folder of a person: a name in the call does not help
  const text = readFileSync(join(bed, 'repo', J), 'utf8');
  put('mine/a/photo', 'mine');
  put('repo/.workflow/jobs/s.json', text.replaceAll(join(bed, 'work'), join(bed, 'mine')).replaceAll('/old', '/a').replace('"id":"j"', '"id":"s"').replaceAll('"id":"j"', '"id":"s"'));
  const shipped = { state: '.workflow/jobs/s.json', op: 'cleanup', args: { paths: [join(bed, 'mine', 'a')] } };
  say('change', shipped, ['changed', `"kept":[{"unit":"A","path":"${join(bed, 'mine', 'a')}","reason":"this machine has no record that a call here declared it, and the workspace_root holds`]);

  // nor do jobs that signed on there
  put('mine/.workflow-jobs/.gitignore', '*');
  say('change', shipped, ['changed', 'and the workspace_root holds']);

  // half a surrogate pair cannot be sent, so it is refused before anything is written
  put(`repo/${J}`, text.replace('"goal":"g"', '"goal":"\\ud83d"'));
  say('next', { state: J }, ['error', 'it holds a lone surrogate, which is not text; nothing was changed']);
  put(`repo/${J}`, text.replace('"goal":"g"', '"goal":"\\ud83d\\ude00 \\\\ud83d"'));
  say('next', { state: J }, 'started');
}

/** Folders that no unit made, however they are named: they stay. */
function notMade(run, bed) {
  const { say, put, move } = writer(run);
  const at = (name) => join(bed, 'repo', name);
  put('repo/.gitignore', '.workflow/\n*.ign\n');
  put('repo/app/data.ign', 'mine');
  put('repo/app/letter', 'mine');
  put('repo/older/f', 'mine');
  const workspace = [['app', 'worktree'], ['app/data.ign', 'temp'], ['early', 'temp'], ['made', 'temp'], ['moved', 'temp'], ['.bantamkit', 'temp']].map(([path, kind]) => ({ path: at(path), kind }));
  open(say, { workspace_root: join(bed, 'repo') }, [{ id: 'A', title: 'a', workspace }, { id: 'B', title: 'b', depends_on: ['A'] }]);
  put('repo/early/f', 'x');
  say('next', { state: J }, 'started');
  put('repo/made/f', 'x');
  move('repo/older', 'repo/moved');
  put('repo/.bantamkit/memory/f', 'mine');
  say('complete', end('A'), ['recorded', `"removed":[{"unit":"A","path":"${at('early')}"`, `"path":"${at('moved')}","reason":"nothing shows that it was made after the job named it`]);
  say('change', change('cleanup', {}), ['changed', 'lies in a .bantamkit folder']);
  say('change', change('cleanup', { paths: [at('app/data.ign')] }), ['changed', '"removed":[]']);
}

/** A job file from elsewhere asks for what another job of this machine named, but did not make. */
function strangers(run, bed) {
  const { say, put, move } = writer(run);
  const w = join(bed, 'repo', 'w');
  open(say, { workspace_root: w }, [{ id: 'A', title: 'a', workspace: [{ path: `${w}/x`, kind: 'temp' }] }, { id: 'B', title: 'b', depends_on: ['A'] }]);
  say('next', { state: J }, 'started');
  say('complete', end('A'), 'recorded');
  const text = readFileSync(join(bed, 'repo', J), 'utf8');
  const ask = (root, path) => {
    const job = JSON.parse(text);
    job.ext.drive.job.workspace_root = root;
    job.ext.drive.units.A.workspace[0].path = path;
    delete job.ext.drive.cleanup;
    put(`repo/${J}`, JSON.stringify(job));
    say('change', change('cleanup', { paths: [path] }), ['changed', '"removed":[]', `and the workspace_root holds ${root}/`]);
  };
  const helper = (id, root, path, kind) => {
    open(say, { id, workspace_root: root }, [{ id: 'A', title: 'a', workspace: [{ path, kind }] }]);
    say('next', { state: `.workflow/jobs/${id}.json` }, 'started');
  };
  const one = join(bed, 'work', 'one');
  put('work/one/wt/.git', 'gitdir: /none');
  put('work/one/wt/data', 'mine');
  helper('one', one, `${one}/wt`, 'worktree');
  ask(one, `${one}/wt/data`);
  const two = join(bed, 'work', 'two');
  put('older/f', 'mine');
  helper('two', two, `${two}/Taxes`, 'temp');
  move('older', 'work/two/Taxes');
  ask(two, `${two}/Taxes`);
}

/** A `.workflow` that is a link: one that leads out of the project is read and not written. */
function linked(run, bed) {
  const { say, put, link } = writer(run);
  open(say, {}, [{ id: 'A', title: 'a' }]);
  const text = readFileSync(join(bed, 'repo', J), 'utf8');
  put('elsewhere/jobs/j.json', text);
  put('inside/state/jobs/j.json', text);
  link('out/.workflow', '../elsewhere');
  link('inside/.workflow', 'state');
  link('nowhere/.workflow', '../not-there');
  link('jobs/.workflow/jobs', '../../elsewhere/jobs');
  link('file/.workflow/jobs/j.json', '../../../elsewhere/jobs/j.json');
  const outside = ' leads out of the project, to ';
  const job = { job: { id: 'k', goal: 'g' }, units: [{ id: 'A', title: 'a' }] };
  for (const repo of ['../out', '../nowhere', '../jobs']) {
    say('draft', { repo, ...job }, ['error', outside]);
    say('draft', { repo, ...job, write: true }, ['error', outside]);
  }
  for (const repo of ['../out', '../jobs', '../file']) {
    const state = `${repo}/${J}`;
    say('plan', { state }, 'plan');
    say('status', { state }, 'status');
    say('next', { state }, ['error', outside]);
    say('complete', { ...end('A'), state }, ['error', 'unit A is not running']);
    say('change', { ...change('agree', { text: 't' }), state }, ['error', 'use the folder that holds it as the repository']);
  }
  const state = `../inside/${J}`;
  say('next', { state }, 'started');
  say('complete', { ...end('A'), state, run: 1 }, 'recorded');
  say('draft', { repo: '../inside', ...job, write: true }, 'written');
}

export const SCENARIOS = {
  'late-reports': lateReports,
  'who-said-it': whoSaidIt,
  linked,
  'open-to-close': openToClose,
  verdicts,
  ops,
  refusals,
  'lock-lost': lockLost,
  guarded,
  'not-made': notMade,
  strangers,
  server,
  'budget-and-review': budgetAndReview,
  'saved-another-way': savedAnotherWay,
  'figures-as-text': figuresAsText,
};
