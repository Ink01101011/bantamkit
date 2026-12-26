/**
 * The replay and the run of `criticreplay` on Node (#316 J105-PT64). The seeded comparison with Python is
 * `runtime-py/tests/test_criticrun_port.py`; here are the committed shas and what only Node does.
 */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { Message, Response, Usage } from '../dist/client.js';
import { Manifest, PerturbationError, Point } from '../dist/criticpoints.js';
import { asVariant, guardedFamily, guardTable, IN_MEMORY_REF, run } from '../dist/criticrun.js';
import { summarize } from '../dist/criticstats.js';
import { RubricVariant } from '../dist/criticvariants.js';
import { Case, loadCases, payloadShasRecorded, replayScores, replayVerdicts } from '../dist/criticverdict.js';
import { loadRubric, Rubric } from '../dist/critique.js';

const DATA = new URL('../../docs/eval-data/', import.meta.url);
const critic = (score, more = {}) => ({
  seed: null,
  model: 'fake-14b',
  _response_format_unsupported: false,
  seeds: [],
  ...more,
  async chat() {
    await new Promise((resolve) => setImmediate(resolve));
    this.seeds.push(this.seed);
    return new Response(new Message('assistant', JSON.stringify({ score, feedback: 'f' })), new Usage(10, 2));
  },
});
const edit = (id, from, to) => new Point(id, 'paraphrase', 'r', 'replace', [{ from, to }], null, null, {});
const identity = new Point('identity', 'identity', 'r', 'identity', [], null, null, {});
const manifest = (...points) => new Manifest('r', [], points, {}, 'cafe', 'm.yaml');
const rubric = (name, prompt = 'Judge the asks.\n{task}\n{output}') => new Rubric(name, 7, prompt, {});

test('one request has the shas both committed record families hold', async () => {
  const sa3 = JSON.parse(fs.readFileSync(new URL('2026-08-11-sa3-14b-nav-prod-port-critic-replay.json', DATA), 'utf8'));
  const lines = fs.readFileSync(new URL('2026-08-11-pb14-14b-nav-prod-port-perturbation.jsonl', DATA), 'utf8');
  const row = lines.trim().split('\n').map((line) => JSON.parse(line))
    .find((r) => r.point === 'identity' && r.variant === 'A-asfiled' && r.repeat === 0);
  const entry = sa3.replay_verdicts.find((e) => e.ref === 'd2f78b7' && e.repeat === 0);
  const cell = new Case(sa3.task, 0, row.seed, sa3.task_prompt, sa3.answer_replayed);
  const [verdict] = await replayVerdicts(critic(5, { model: sa3.model }), loadRubric('task-completion'), cell);
  assert.equal(verdict.prompt_sha256, row.prompt_sha256);
  assert.equal(verdict.payload_sha256, row.payload_sha256);
  assert.deepEqual([verdict.payload_canonical_sha256], payloadShasRecorded(entry.payload_sha256));
});

test('a run pins the seed of each cell, tells each row in order and waits for the hook', async () => {
  const client = critic(8);
  const cells = [new Case('a', 0, 11, 'who asks', 'x'), new Case('a', 1, 12, 'y', 'z')];
  const told = [];
  const onRow = async (row) => {
    await new Promise((resolve) => setImmediate(resolve));
    told.push(`${row.point} r${row.repeat} ${row.replay} [${row.guard_violations}]`);
  };
  const points = manifest(identity, edit('P', 'asks', 'requests'), edit('absent', 'nowhere', 'elsewhere'));
  const result = await run(client, [rubric('only')], points, cells, { identityReplays: 2, onRow });
  assert.deepEqual(told, ['identity r0 0 []', 'identity r0 1 []', 'P r0 0 [asks]', 'identity r1 0 []', 'identity r1 1 []', 'P r1 0 []']);
  assert.deepEqual(client.seeds, [11, 11, 11, 12, 12, 12]);
  assert.deepEqual(result.dropped, { only: ['absent'] });
  assert.deepEqual([...result.guard], [['a', new Map([[0, new Map([['P', ['asks']]])]])]]);
  assert.equal(result.rows[0].rubric_ref, IN_MEMORY_REF);
  assert.deepEqual(await replayScores(client, rubric('r'), cells[0], 3), [8, 8, 8]);
});

test('a point whose id is a number keeps its taint and its name in the summary', async () => {
  const points = manifest(edit(10, 'asks', 'requests'), edit(5, 'Judge', 'who'), edit(7, 'Judge', 'weigh'));
  const result = await run(critic(8), [rubric('only')], points, [new Case('a', 0, 11, 'who asks', 'x')]);
  const summary = summarize(result, 'cafe');
  assert.deepEqual(summary.guard.violations.map((hit) => [hit.point, hit.words]), [[5, ['who']], [10, ['asks']]]);
  const { guard_violations: held, guard_dropped: left } = summary.cells[0].variants.only;
  assert.deepEqual([held, left.pass_rate], [{ 5: ['who'], 10: ['asks'] }, '1/1']);
});

test('a refusal comes before any request', async () => {
  const client = critic(8);
  const cells = [new Case('a', 0, 11, 'who asks', 'x')];
  const points = manifest(edit('P', 'asks', 'requests'));
  const refused = (variants, options, said) =>
    assert.rejects(run(client, variants, points, cells, options), (e) => e instanceof PerturbationError && said.test(e.message));
  await refused([rubric('a')], { guard: 'error' }, /violated on 1 cell\(s\) — a r0: P shares \['asks'\]/);
  await refused([rubric('a'), rubric('a')], {}, /two variants share the label 'a'/);
  await refused([rubric('a'), 5], {}, /got int$/);
  await refused([], {}, /no rubric variants/);
  assert.deepEqual(client.seeds, []);
  assert.throws(() => guardTable([], [], [], 'loud'), /unknown guard mode 'loud'; expected one of \('warn', 'error'\)/);
  const variant = new RubricVariant('v', 's', 's', rubric('n'), '');
  assert.equal(asVariant(variant), variant);
  assert.equal(guardedFamily([variant], points, cells).units[0].tainted, true);
});

test('a seed no double holds is refused, not rounded', (t) => {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'criticrun-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(path.join(folder, 'a.yaml'), 'prompt: p\n');
  const write = (seed) => fs.writeFileSync(path.join(folder, 'x.json'), `{"task": "a", "repeat": 0, "output": "o", "seed": ${seed}}`);
  write('4294967295');
  assert.equal(loadCases(folder, null, folder)[0].seed, 4294967295);
  for (const seed of ['9007199254740993', '"9007199254740993"']) {
    write(seed);
    assert.throws(() => loadCases(folder, null, folder), /records the number 9007199254740993, which JavaScript cannot hold/);
  }
});
