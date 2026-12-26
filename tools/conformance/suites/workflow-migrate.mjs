/**
 * `workflow_draft {from}` (#375): an old Shiftwork checkpoint and its log as a job, on both
 * runtimes. The dry run, the written job, the refusal of a second write, and what `plan`, `status`
 * and `next` then say of it; the answers and every file, byte for byte. The old files are only read,
 * which the comparison of all files and one pin per checkpoint hold.
 *
 * The checkpoints are those of the migration's own tests (`runtime-ts/test/fixtures/workflow-migrate`
 * and the example of the Shiftwork contract) and small made-up ones, one for each rule of the table.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runBed, scenarioCases, writer } from '../lib/workflow_bed.mjs';

export const name = 'workflow-migrate';
export const summary = 'old checkpoints converted: the same job bytes, notes and refusals';

const CP = '.shiftwork/cp.json';
const J = '.workflow/jobs/job1.json';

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
    job: { id: 'job1', goal: 'ลองย้าย 😀', done_definition: 'd', constraints: [] },
    plan: { cursor: units[0]?.id ?? 'A', units },
    state: { repo: { branch: 'main', head_sha: 'abc', dirty: false }, artifacts: [], external: [] },
    history: [],
    retro: [],
    handoff: { next_action: 'n', open_questions: [], do_not: [] },
  };
  change(checkpoint);
  return checkpoint;
}
const lines = (...records) => records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n');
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
const done = (id, more) => unit(id, { status: 'done', ...more });
const T = '2026-12-01T01:00:00Z';

/** Checkpoints that convert: `[name, checkpoint, log]`. A text stands as it is. */
function converted(ctx) {
  const read = (...path) => readFileSync(join(ctx.repoRoot, ...path), 'utf8');
  const fixture = ['runtime-ts', 'test', 'fixtures', 'workflow-migrate'];
  const example = ['tools', 'conformance', 'fixtures', 'shiftwork-examples', 'example-codefix-checkpoint.json'];
  const many = Array.from({ length: 20 }, (_, i) => `rule ${i}`); // the most the old schema takes
  return [
    ['fixture', read(...fixture, 'job.json'), read(...fixture, 'job.json.log.jsonl')],
    ['example-codefix', read(...example)],
    ['no-units', made([])],
    ['retro', made([unit('A')], (c) => c.retro.push({ trigger: 'A', patch_applied_to: 'x' }, { trigger: 'slow gate', patch_applied_to: 'y', seq: 3 }))],
    ['questions', made([unit('question-1')], (c) => c.handoff.open_questions.push('why?', 'ทำไม? 😀'))],
    [
      'external',
      made([unit('A')], (c) =>
        c.state.external.push({ kind: 'ci', ref: '12', status: 'running' }, { kind: 'pr', ref: '#4', status: 'merged' }),
      ),
    ],
    ['agreements', made([unit('A')], (c) => (c.job.agreements = many))],
    [
      'experiment',
      made([unit('A', { candidate: { workspace: '/w/a', author_role: 'implementer' }, commits: ['abc'] })], (c) =>
        Object.assign(c.job, {
          kind: 'experimentation',
          experiment: { objective: 'ms', direction: 'minimize', base_sha: 'abc', harness: 'x', concurrency_cap: 2 },
        }),
      ),
    ],
    [
      'statuses',
      made([
        done('A'),
        unit('X', { status: 'dropped', reviews: ['A'] }),
        unit('B', { status: 'in_progress', depends_on: ['A', 'X'], touches: ['src/b.ts', ''] }),
        unit('C', { status: 'blocked', depends_on: ['B'] }),
        unit('R', { role: 'reviewer', reviews: ['A'] }),
      ]),
    ],
    [
      'attempts',
      made(
        [
          done('A', {
            attempts: [
              { status: 'todo', outcome: 'half', notes: 'the reader is left' },
              { status: 'done', outcome: 'built', produced: [{ kind: 'commit', ref: '1a2b3c4' }] },
              { status: 'done', outcome: 'again' },
            ],
          }),
          unit('B', { depends_on: ['A'] }),
        ],
        (c) => c.history.push({ unit: 'B', status: 'todo', outcome: 'tried' }),
      ),
      lines(out('A', T), out('A', '2026-12-01T02:00:00Z')),
    ],
    [
      'log',
      made([done('A'), unit('B')]),
      lines(
        brief('A', '2026-12-01T00:00:00Z'),
        out('A', T, { tokens: 99 }),
        { event: 'uncommitted', role: 'implementer', ts: T, unit: 'A' },
        out('A', '2026-12-01T01:01:00Z', { estimate: true, agent_id: 'a1', tool_uses: 4, note: 'second' }),
        brief('B', T),
        out('Z', T, { tokens: 77 }),
        '{ half',
        '',
      ),
    ],
    [
      'no-figures',
      made([done('A'), done('B'), done('C')], (c) => (c.job.roles = { implementer: ['other'] })),
      lines(out('A', undefined, { tokens: 0 }), out('B', 'yesterday', { tokens: undefined, duration_ms: undefined }), out('C', '2027-01-01T00:00:00Z')),
    ],
    [
      'budget',
      made([done('A'), unit('B')], (c) => (c.job.budget = { tokens: 100, units: 5, wallclock_ms: 1000 })),
      lines(out('A', T, { tokens: 500 })),
    ],
    ['many', made(Array.from({ length: 80 }, (_, i) => done(`U${i}`)))],
  ];
}

/** What is refused: `[name, checkpoint, log, text of the reason]`. */
const REFUSED = [
  ['not-json', '{ half', undefined, 'is not a Shiftwork checkpoint'],
  ['not-object', '[1]', undefined, 'is not a Shiftwork checkpoint'],
  ['other-json', '{"a":1}', undefined, 'is not a Shiftwork checkpoint'],
  ['version', made([], (c) => (c.version = 2)), undefined, 'is not a Shiftwork checkpoint'],
  ['no-handoff', made([], (c) => delete c.handoff), undefined, 'is not a Shiftwork checkpoint'],
  ['status', made([unit('A', { status: 'paused' })]), undefined, 'is not a Shiftwork checkpoint'],
  ['twice', made([unit('A'), unit('A')]), undefined, 'two units have the id'],
  ['unknown-dependency', made([unit('A', { depends_on: ['Z'] })]), undefined, 'Z'],
  ['cycle', made([unit('A', { depends_on: ['B'] }), unit('B', { depends_on: ['A'] })]), undefined, 'wait for each other'],
  ['unit-id', made([unit('a b')]), undefined, 'is not a valid id'],
  ['job-id', made([unit('A')], (c) => (c.job.id = '../x')), undefined, 'is not a valid id'],
];

const textOf = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));

export async function run(ctx) {
  const names = [];
  const scripts = [];
  const scenario = (label, script) => {
    names.push(label);
    scripts.push(script);
  };
  const old = [];
  const place = (put, checkpoint, log) => {
    put(`repo/${CP}`, textOf(checkpoint));
    if (log !== undefined) put(`repo/${CP}.log.jsonl`, log);
  };
  const from = { from: CP };
  for (const [label, checkpoint, log] of converted(ctx)) {
    const state = `.workflow/jobs/${JSON.parse(textOf(checkpoint)).job.id}.json`;
    old.push([names.length, textOf(checkpoint), log]);
    scenario(label, (script) => {
      const { say, put } = writer(script);
      place(put, checkpoint, log);
      say('draft', from, 'draft');
      say('draft', { ...from, write: true }, 'written');
      say('draft', { ...from, write: true }, ['error', 'a job is never overwritten']);
      say('plan', { state });
      say('status', { state }, 'status');
      say('next', { state, max: 3 });
      say('status', { state }, 'status');
    });
  }
  for (const [label, checkpoint, log, reason] of REFUSED)
    scenario(`refused-${label}`, (script) => {
      const { say, put } = writer(script);
      place(put, checkpoint, log);
      say('draft', { ...from, write: true }, ['error', reason]);
      say('status', {}, ['status', '"jobs":[]']);
    });
  scenario('refused-files', (script) => {
    const { say, put, rm } = writer(script);
    say('draft', from, ['error', 'could not be read']);
    script({ do: 'put', path: `repo/${CP}`, bytes: [0xff, 0xfe] });
    say('draft', from, ['error', 'is not UTF-8 text']);
    place(put, made([unit('A')]));
    script({ do: 'put', path: `repo/${CP}.log.jsonl`, bytes: [0xff, 0xfe] });
    say('draft', from, ['error', 'is not UTF-8 text']);
    rm(`repo/${CP}.log.jsonl`);
    say('draft', { ...from, job: { id: 'j', goal: 'g' } }, ['error', 'from converts a checkpoint']);
    put(`repo/${J}`, '{}');
    say('draft', { ...from, write: true }, ['error', 'a job is never overwritten']);
  });

  const ran = await runBed(ctx, 'workflow-migrate-bed', scripts);
  const cases = scenarioCases(names, ran);
  // the old files are only read: after the last step each holds the bytes that were put
  for (const [at, checkpoint, log] of old) {
    const files = ran[at].node.at(-1)[1];
    cases.push({
      name: `${names[at]}: the old files are as they were`,
      kind: 'json',
      expected: true,
      actual: files.includes(`repo/${CP}\n${checkpoint}`) && (log === undefined || files.includes(`repo/${CP}.log.jsonl\n${log}`)),
    });
  }
  return { cases, notes: [`${old.length} checkpoints converted, ${REFUSED.length} refused, and the files that cannot be read`] };
}
