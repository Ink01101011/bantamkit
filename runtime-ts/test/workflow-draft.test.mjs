// `workflow_draft` (J105-BA4). The machine and its facts are put in by the test.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { workflowDraft } from '../dist/workflow/draft.js';

const MACHINE = { totalMemoryBytes: 16_000_000_000, platform: 'linux' };
const measure = (_config, { now }) => ({
  facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 },
  missing: [],
});
const draft = (input, m = measure) => workflowDraft(input, MACHINE, m);

/** A repository of its own, as the working directory of the test. */
function fresh(t) {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-draft-')));
  const before = process.cwd();
  process.chdir(repo);
  t.after(() => {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  });
  return repo;
}
const jobs = (repo) => join(repo, '.workflow', 'jobs');

const EXAMPLE = {
  job: { id: 'job106', goal: 'faster recall', models: { implementer: ['claude-sonnet-5-6'] } },
  units: [{ id: 'A', title: 'index', touches: ['src/index.ts'], verify: 'npm test' }],
  write: true,
};

test('the example of the spec, word for word', (t) => {
  const repo = fresh(t);
  assert.deepEqual(draft(EXAMPLE), {
    result: 'written',
    state: '.workflow/jobs/job106.json',
    units: 1,
    ready: ['A'],
    refused: [],
    notes: [],
  });
  const state = JSON.parse(readFileSync(join(jobs(repo), 'job106.json'), 'utf8'));
  assert.equal(state.methodology, 'drive');
  assert.deepEqual(state.ext.drive.units.A, { slot: 'light', verify: 'npm test', touches: ['src/index.ts'] });
});

test('a .workflow that leads out of the project is refused, by a dry run too', { skip: process.platform === 'win32' }, (t) => {
  const repo = fresh(t);
  mkdirSync(join(repo, 'a'));
  symlinkSync('../b', join(repo, 'a', '.workflow'));
  for (const write of [undefined, true]) {
    const out = draft({ ...EXAMPLE, repo: join(repo, 'a'), write });
    assert.equal(out.result, 'error');
    assert.match(out.refused[0], / leads out of the project, to .*; nothing was written; delete the link/);
  }
  assert.ok(!existsSync(join(repo, 'b')));
});

test('a dry run writes nothing and shows the limits', (t) => {
  const repo = fresh(t);
  const out = draft({ ...EXAMPLE, write: undefined });
  assert.equal(out.result, 'draft');
  assert.deepEqual(out.ready, ['A']);
  assert.equal(out.config.heavy_slots, 2);
  assert.equal(out.config.min_free_memory_bytes, 3_200_000_000);
  assert.equal(out.config.min_free_disk_bytes, undefined);
  assert.ok(!existsSync(join(repo, '.workflow')));
});

test('five faults, all five named at once, nothing written', (t) => {
  const repo = fresh(t);
  const out = draft({
    job: { id: 'job1', goal: 'g' },
    units: [
      { id: 'A', title: 'a', depends_on: ['nope'] },
      { id: 'B', title: 'b', depends_on: ['C'] },
      { id: 'C', title: 'c', depends_on: ['B'] },
      { id: 'D E', title: 'bad id' },
      { id: 'F', title: 'f', brief_path: 'briefs/F.md' },
      { id: 'G', title: 'g' },
      { id: 'G', title: 'g again' },
      { id: 'H', title: 'behind the cycle', depends_on: ['C'] },
    ],
    write: true,
  });
  assert.equal(out.result, 'error');
  assert.equal(out.refused.length, 5, out.refused.join('\n'));
  const all = out.refused.join('\n');
  assert.match(all, /unit "A" depends on the unknown unit "nope"/);
  assert.match(all, /units B, C wait for each other;/);
  assert.match(all, /unit id "D E" is not a valid id/);
  assert.match(all, /unit "F" has no brief file at briefs\/F\.md/);
  assert.match(all, /unit "G" is given 2 times/);
  assert.match(out.reason, /5 problem/);
  assert.ok(!existsSync(join(repo, '.workflow')));
});

test('a brief that is there, a reviewer, a check and rows of the definition of done', (t) => {
  const repo = fresh(t);
  mkdirSync(join(repo, 'briefs'));
  writeFileSync(join(repo, 'briefs', 'A.md'), 'do it');
  const out = draft({
    job: {
      id: 'job1',
      goal: 'g',
      budget: { tokens: 5000, duration_ms: 1000 },
      agreements: ['small units'],
      checks: { tests: { command: 'npm test' } },
      done_rows: [{ text: 'rows', n: 0, of: 2 }],
      workspace_root: join(repo, 'tmp'),
    },
    units: [
      { id: 'A', title: 'a', brief_path: 'briefs/A.md', checks: ['tests'] },
      { id: 'R', title: 'review', reviews: ['A'] },
    ],
    write: true,
  });
  assert.equal(out.result, 'written', JSON.stringify(out));
  const state = JSON.parse(readFileSync(join(jobs(repo), 'job1.json'), 'utf8'));
  assert.deepEqual(Object.keys(state.ext.drive.job.done_rows), ['R1']);
  assert.equal(state.ext.drive.job.repo, repo);
  assert.deepEqual(state.iterations[0].budget, { tokens: 5000, wallclockMs: 1000 });
});

test('what only ex-workflow sees is refused too', (t) => {
  fresh(t);
  const out = draft({ job: { id: 'job1', goal: 'g' }, units: [{ id: 'A', title: 'a', role: 'cook' }], write: true });
  assert.equal(out.result, 'error');
  assert.match(out.refused[0], /cook/);
});

test('a job is never overwritten, in a dry run too', (t) => {
  const repo = fresh(t);
  draft(EXAMPLE);
  const path = join(jobs(repo), 'job106.json');
  const bytes = readFileSync(path, 'utf8');
  for (const write of [true, false]) {
    const out = draft({ ...EXAMPLE, write });
    assert.equal(out.result, 'error');
    assert.deepEqual(out.refused, [`${path} exists; a job is never overwritten: use another job.id`]);
  }
  assert.equal(readFileSync(path, 'utf8'), bytes);
});

test('another repository is named by its whole path', (t) => {
  const repo = fresh(t);
  mkdirSync(join(repo, 'other'));
  const out = draft({ ...EXAMPLE, repo: 'other' });
  assert.equal(out.state, join(repo, 'other', '.workflow', 'jobs', 'job106.json'));
  assert.ok(existsSync(out.state));
});

test('what cannot be measured is said, and holds', (t) => {
  fresh(t);
  const out = draft(
    { job: { id: 'job1', goal: 'g' }, units: [{ id: 'A', title: 'a', slot: 'heavy' }] },
    (_c, { now }) => ({ facts: { now }, missing: ['the free memory cannot be measured'] }),
  );
  assert.deepEqual([out.ready, out.notes], [[], ['the free memory cannot be measured']]);
});

test('neither units nor from, and both', (t) => {
  fresh(t);
  assert.match(draft({}).reason, /needs job and units, or from/);
  assert.match(draft({ from: 'c.json', units: [] }).reason, /takes no job or units/);
  assert.match(draft({ from: 'c.json', job: EXAMPLE.job }).reason, /takes no job or units/);
});

test('a number field of the schema has the lowest value the code takes', (t) => {
  fresh(t);
  const asset = (name) =>
    JSON.parse(readFileSync(new URL(`../../assets/tools/workflow_${name}.json`, import.meta.url), 'utf8')).parameters;
  const { config, job, units } = asset('draft').properties;
  const follow = asset('complete').properties.handoff.properties.follow_ups.items.properties.estimate;
  const estimate = units.items.properties.estimate;
  assert.deepEqual(follow.properties, estimate.properties);
  const taken = (given) => draft({ ...EXAMPLE, write: false, ...given }).result === 'draft';
  const places = [
    [config, (value) => ({ config: value })],
    [job.properties.budget, (value) => ({ job: { ...EXAMPLE.job, budget: value } })],
    [estimate, (value) => ({ units: [{ ...EXAMPLE.units[0], estimate: value }] })],
  ];
  for (const [schema, input] of places)
    for (const [name, field] of Object.entries(schema.properties)) {
      if (field.type === 'boolean') continue;
      const lowest = field.type === 'integer' ? field.minimum : 0.5;
      const below = field.type === 'integer' ? field.minimum - 1 : field.exclusiveMinimum;
      assert.equal(taken(input({ [name]: lowest })), true, `${name} ${lowest}`);
      assert.equal(taken(input({ [name]: below })), false, `${name} ${below}`);
      if (field.maximum === undefined) continue;
      assert.equal(taken(input({ [name]: field.maximum })), true, `${name} ${field.maximum}`);
      assert.equal(taken(input({ [name]: field.maximum + 1 })), false, `${name} above ${field.maximum}`);
    }
});
