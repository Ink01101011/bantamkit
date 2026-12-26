/**
 * J105-MG2: `workflow_draft {from}`, a Shiftwork checkpoint and its log as a new job file. The rows of
 * the translation are `workflow-migrate.test.mjs`'s; here it is the files and the refusals.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { schemaError } from '../dist/contract.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { parseState } from '../dist/workflow/engine.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const CHECKPOINT = read('./fixtures/workflow-migrate/job.json');
const LOG = read('./fixtures/workflow-migrate/job.json.log.jsonl');
const OLD_SCHEMA = JSON.parse(read('../../assets/schemas/shiftwork-checkpoint.json'));

const MACHINE = { totalMemoryBytes: 16_000_000_000, platform: 'linux' };
const measure = (_config, { now }) => ({
  facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 },
  missing: [],
});
const NOW = '2026-12-25T12:00:00.000Z';
const check = (text) => schemaError(text, OLD_SCHEMA);
const draft = (input, problemOf = check) => workflowDraft(input, MACHINE, measure, NOW, problemOf);

/** A repository with the old files in `.shiftwork/`, as the working directory of the test. */
function fresh(t, checkpoint = CHECKPOINT, log = LOG) {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-from-')));
  const before = process.cwd();
  process.chdir(repo);
  t.after(() => {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  });
  mkdirSync(join(repo, '.shiftwork'));
  const old = join(repo, '.shiftwork', 'cp.json');
  writeFileSync(old, checkpoint);
  if (log !== null) writeFileSync(`${old}.log.jsonl`, log);
  return { repo, old, job: join(repo, '.workflow', 'jobs', 'job7.json') };
}

/** Bytes and time stamps of every file of the old folder. */
const look = (repo) =>
  readdirSync(join(repo, '.shiftwork'))
    .sort()
    .map((name) => {
      const path = join(repo, '.shiftwork', name);
      const s = statSync(path, { bigint: true });
      return [name, readFileSync(path, 'base64'), s.mtimeNs, s.ctimeNs];
    });

const changed = (change) => {
  const value = JSON.parse(CHECKPOINT);
  change(value.plan.units, value);
  return JSON.stringify(value);
};

test('a .workflow that leads out of the project is refused, by a dry run too', { skip: process.platform === 'win32' }, (t) => {
  const { repo, old } = fresh(t);
  mkdirSync(join(repo, 'a'));
  symlinkSync('../b', join(repo, 'a', '.workflow'));
  for (const write of [undefined, true])
    assert.match(draft({ from: old, repo: join(repo, 'a'), write }).reason, / leads out of the project, to .*; nothing was written; delete the link/);
  assert.ok(!existsSync(join(repo, 'b')));
});

test('a dry run writes nothing, shows the job and takes a config', (t) => {
  const { repo, old } = fresh(t);
  const before = look(repo);
  const out = draft({ from: '.shiftwork/cp.json', config: { heavy_slots: 1 } });
  assert.equal(out.result, 'draft', JSON.stringify(out));
  assert.equal(out.state, '.workflow/jobs/job7.json');
  assert.equal(out.units, JSON.parse(CHECKPOINT).plan.units.length);
  assert.equal(out.config.heavy_slots, 1);
  // the fixture waits for something outside, so nothing may start
  assert.deepEqual(out.ready, []);
  assert.ok(out.notes.some((n) => n.startsWith('the job is stopped until this is over')), out.notes.join('\n'));
  assert.deepEqual(readdirSync(repo), ['.shiftwork']);
  assert.deepEqual(look(repo), before);
  assert.equal(draft({ from: old }).result, 'draft');
});

test('write makes the job, leaves the old files as they were, and works once', (t) => {
  const { repo, old, job } = fresh(t);
  const before = look(repo);
  const out = draft({ from: old, write: true });
  assert.equal(out.result, 'written', JSON.stringify(out));
  assert.equal(out.config, undefined);
  const bytes = readFileSync(job, 'utf8');
  const state = parseState(bytes, job);
  assert.ok(state.accounting.length > 0, 'the log was read');
  assert.deepEqual(look(repo), before);
  for (const write of [true, false]) {
    const second = draft({ from: old, write });
    assert.equal(second.result, 'error');
    assert.equal(second.reason, `${job} exists; a job is never overwritten: go on with that job, or move it away first`);
  }
  assert.equal(readFileSync(job, 'utf8'), bytes);
  assert.deepEqual(look(repo), before);
});

test('the answer names what can start', (t) => {
  const { old } = fresh(t, changed((_units, value) => (value.state.external = [])));
  assert.deepEqual(draft({ from: old }).ready, ['C']);
});

test('without a log the job has no usage; repo says where it goes', (t) => {
  const { repo, old } = fresh(t, CHECKPOINT, null);
  mkdirSync(join(repo, 'other'));
  const out = draft({ from: old, repo: 'other', write: true });
  assert.equal(out.result, 'written', JSON.stringify(out));
  assert.equal(out.state, join(repo, 'other', '.workflow', 'jobs', 'job7.json'));
  assert.ok(existsSync(out.state));
});

const REFUSED = [
  ['text that is not JSON', 'not json', /is not a Shiftwork checkpoint: .*nothing was written/],
  ['JSON inside other text', `here: ${CHECKPOINT}`, /is not a Shiftwork checkpoint: it is not JSON/],
  ['a job of ex-workflow', '{"version":1,"methodology":"drive"}', /is not a Shiftwork checkpoint/],
  ['what the old schema rejects', changed((units) => (units[0].status = 'paused')), /is not a Shiftwork checkpoint: .*plan\/units\/0/],
  ['a unit id twice', changed((units) => (units[1].id = units[0].id)), /two units have the id/],
  ['an unknown dependency', changed((units) => units[3].depends_on.push('nope')), /nope/],
  ['a cycle', changed((units) => units[0].depends_on.push(units[3].id)), /each other/],
  ['an id that is not allowed', changed((_u, value) => (value.job.id = '../x')), /not a valid id/],
];

for (const [name, checkpoint, reason] of REFUSED)
  test(`refused: ${name}`, (t) => {
    const { repo, old } = fresh(t, checkpoint);
    const before = look(repo);
    const out = draft({ from: old, write: true });
    assert.equal(out.result, 'error', JSON.stringify(out));
    assert.match(out.reason, reason);
    assert.deepEqual(readdirSync(repo), ['.shiftwork']);
    assert.deepEqual(look(repo), before);
  });

test('refused: no file, a log that is not text, job or units beside from, a server without the check', (t) => {
  const { repo, old } = fresh(t);
  assert.match(draft({ from: 'gone.json' }).reason, /gone\.json could not be read: .*; nothing was written/);
  writeFileSync(`${old}.log.jsonl`, Buffer.from([0xff, 0xfe]));
  assert.match(draft({ from: old, write: true }).reason, /log\.jsonl is not UTF-8 text; nothing was written/);
  assert.match(draft({ from: old, units: [] }).reason, /takes no job or units/);
  assert.match(draft({ from: old, job: { id: 'j', goal: 'g' } }).reason, /takes no job or units/);
  assert.match(workflowDraft({ from: old, write: true }, MACHINE, measure).reason, /cannot check a Shiftwork checkpoint/);
  assert.deepEqual(readdirSync(repo), ['.shiftwork']);
});
