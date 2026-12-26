// The readers of `.workflow/jobs` (J105-BA8): PreCompact, retention and its search, the skill miner,
// the status line. Every job here is made by ex-workflow's `drive` through the tools, not by hand.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { complete, next } from 'ex-workflow';

import * as miner from '../dist/skillminecore.js';
import { OUTCOMES } from '../dist/statusline.js';
import * as retention from '../dist/storage/retention.js';
import { workflowChange } from '../dist/workflow/change.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { openEngine, parseState, serialize } from '../dist/workflow/engine.js';
import { migrate } from '../dist/workflow/migrate.js';
import { withJob } from '../dist/workflow/store.js';
import { accountingOf } from '../dist/workflow/tooltypes.js';
import { jobView, openUnits } from '../dist/workflowread.js';

const HOOK = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), 'tools', 'hooks', 'bantamkit-hook.mjs');
const free = { freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 };
const measure = (_config, { now }) => ({ facts: { now, ...free, tree: 'tree1' }, missing: [] });

function folder(t) {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-readers-')));
  t.after(() => rmSync(made, { recursive: true, force: true }));
  return made;
}

const fileOf = (repo, id) => join(repo, '.workflow', 'jobs', `${id}.json`);

/** A job of `drive` in `repo` with the units A, B and C, each with a brief. */
function openJob(repo, id) {
  mkdirSync(join(repo, 'briefs'), { recursive: true });
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'index.ts'), 'x\n');
  writeFileSync(join(repo, 'briefs', 'a.md'), 'Edit src/index.ts, not .workflow/jobs/x.json.\n');
  const before = process.cwd();
  process.chdir(repo);
  try {
    const out = workflowDraft(
      {
        job: { id, goal: `faster recall in ${id}` },
        units: [
          { id: 'A', title: 'build the zebra index', brief_path: 'briefs/a.md' },
          { id: 'B', title: 'search it' },
          { id: 'C', title: 'measure it', depends_on: ['B'] },
        ],
        config: { feedback: false },
        write: true,
      },
      { totalMemoryBytes: 16e9, platform: 'linux' },
      measure,
    );
    assert.equal(out.result, 'written', JSON.stringify(out));
  } finally {
    process.chdir(before);
  }
  return fileOf(repo, id);
}

const through = (path, make) =>
  withJob(path, (text) => serialize(make(parseState(text, path), openEngine({ now: new Date().toISOString(), ...free, tree: 'tree1' }))));
const start = (path, unit) => through(path, (s, e) => next(s, e.methodology, { now: e.now, items: [unit] }).state);
const finish = (path, unit, verdict, notes) =>
  through(path, (s, e) => {
    const { role } = s.items[unit];
    const handoff = { item: unit, role, verdict, produced: [], notes, do_not: [], open_questions: [] };
    const run = accountingOf(
      { model: 'm', basis: 'actual', tokens: 100, agent_id: `agent-${unit}` },
      { unit, role, startedAt: e.now, endedAt: e.now },
    );
    return complete(s, e.methodology, handoff, run, e.now).state;
  });
const change = (path, op, args) => {
  const out = workflowChange({ state: path, op, args }, measure);
  assert.equal(out.result, 'changed', JSON.stringify(out));
};
const closeJob = (path) => {
  const { items } = JSON.parse(readFileSync(path, 'utf8'));
  for (const unit of ['C', 'B', 'A'])
    if (items[unit].status !== 'done') change(path, 'drop', { unit, reason: 'not needed' });
  change(path, 'close', {});
};
const age = (file, days) => {
  const when = Date.now() / 1000 - days * 86_400;
  utimesSync(file, when, when);
};

function preCompact(t, repo) {
  const home = folder(t);
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ cwd: repo, session_id: 's', hook_event_name: 'PreCompact', trigger: 'manual' }),
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r.stdout;
}

const checkpointOpen = JSON.stringify({
  version: 1,
  job: { id: 'old', goal: 'g', done_definition: 'd' },
  plan: { cursor: 'U1', units: [{ id: 'U1', title: 'old unit', status: 'todo' }] },
});

/** A damaged file, one over 4 MB and enough closed ones to make 65 and more, all newer than `open`. */
function litter(repo, closed) {
  const jobs = join(repo, '.workflow', 'jobs');
  writeFileSync(join(jobs, 'damaged.json'), '{"version":1,');
  writeFileSync(join(jobs, 'odd.json'), JSON.stringify({ version: 1, methodology: 'drive', items: { A: null }, ext: { drive: { job: { id: 'odd' } } }, events: [null, 7], iterations: 'x' }));
  writeFileSync(join(jobs, 'not-a-job.json'), 'null');
  writeFileSync(join(jobs, 'huge.json'), `"${'x'.repeat(4_100_000)}"`);
  const done = readFileSync(closed, 'utf8');
  for (let i = 0; i < 65; i += 1) writeFileSync(join(jobs, `filler${i}.json`), done);
}

test('the view of a job: open units with the running ones first, the last handoff of each unit', (t) => {
  const path = openJob(folder(t), 'job106');
  start(path, 'A');
  finish(path, 'A', 'blocked', 'the gate was red');
  start(path, 'B');
  const view = jobView(JSON.parse(readFileSync(path, 'utf8')));
  assert.equal(view.id, 'job106');
  assert.equal(view.goal, 'faster recall in job106');
  assert.equal(view.finished, false);
  assert.deepEqual(openUnits(view).map((u) => [u.id, u.status]), [['B', 'in_progress'], ['A', 'blocked'], ['C', 'todo']]);
  assert.deepEqual(view.runs.map(({ unit, verdict, notes, agentId }) => [unit, verdict, notes, agentId]), [
    ['A', 'blocked', 'the gate was red', 'agent-A'],
  ]);
  assert.equal(jobView({ version: 1, methodology: 'scrum' }), null);
  assert.equal(jobView(null), null);
});

test('PreCompact names an open job of each kind, and a finished job is not named', (t) => {
  const repo = folder(t);
  const path = openJob(repo, 'job106');
  start(path, 'A');
  mkdirSync(join(repo, '.shiftwork'));
  writeFileSync(join(repo, '.shiftwork', 'checkpoint.json'), checkpointOpen);
  const out = preCompact(t, repo);
  assert.match(out, /Open shiftwork checkpoint: .*checkpoint\.json, cursor "U1"/);
  assert.match(out, /Open workflow job: .*job106\.json, job job106, open units: A \(in_progress\) — build the zebra index; B \(todo\)/);
  finish(path, 'A', 'done', 'n');
  closeJob(path);
  assert.doesNotMatch(preCompact(t, repo), /Open workflow job/);
});

test('PreCompact: a damaged file, one over 4 MB and 65 files break nothing', (t) => {
  const repo = folder(t);
  const open = openJob(repo, 'job106');
  const closed = openJob(repo, 'closed');
  closeJob(closed);
  litter(repo, closed);
  // The open job is the newest: found whatever lies beside it.
  age(open, -60);
  assert.match(preCompact(t, repo), /job job106, open units/);
  // Under 65 newer files it is past the scan budget: not named, and nothing fails.
  age(open, 30);
  const out = preCompact(t, repo);
  assert.doesNotMatch(out, /Open workflow job/);
  assert.match(out, /Preserve verbatim/);
});

/** Retention armed, on a scratch home, for the length of a test. */
function armed(t) {
  const saved = process.env.BANTAMKIT_RETENTION;
  delete process.env.BANTAMKIT_RETENTION;
  t.after(() => {
    if (saved !== undefined) process.env.BANTAMKIT_RETENTION = saved;
  });
  return folder(t);
}
const sweep = (home, repo) => retention.runRetention(home, [repo], new Date().toISOString());

test('a finished job is archived and found by the search; an open one is not archived', (t) => {
  const home = armed(t);
  const repo = folder(t);
  const open = openJob(repo, 'open');
  const closed = openJob(repo, 'closed');
  start(closed, 'A');
  finish(closed, 'A', 'done', 'the quokka measurement');
  closeJob(closed);
  const young = openJob(repo, 'young');
  closeJob(young);
  age(open, 30);
  age(closed, 8);
  age(young, 6);
  const bytes = readFileSync(closed);
  const report = sweep(home, repo);
  const archive = join(repo, '.workflow', 'archive', 'closed.json.gz');
  assert.deepEqual(report.archived, [archive]);
  assert.deepEqual(report.refused, []);
  assert.equal(existsSync(closed), false);
  assert.equal(existsSync(open), true);
  assert.equal(existsSync(young), true);
  assert.equal(existsSync(join(repo, 'briefs', 'a.md')), true);
  assert.ok(bytes.length > 0);
  const hit = { job: 'closed', file: '.workflow/jobs/closed.json', line: 1 };
  assert.deepEqual(retention.searchJobs(repo, 'quokka measurement', home), [hit]);
  // by the path of another job of the repository, and by a checkpoint's
  assert.deepEqual(retention.searchArchived(open, 'quokka', home), [hit]);
  assert.deepEqual(retention.searchArchived(join(repo, '.shiftwork', 'checkpoint.json'), 'quokka', home), [hit]);
  // the second sweep compacts and keeps it
  sweep(home, repo);
  assert.deepEqual(retention.searchJobs(repo, 'quokka', home), [hit]);
});

test('one search finds the archives of both kinds, two jobs of one name among them', (t) => {
  const home = armed(t);
  const repo = folder(t);
  const closed = openJob(repo, 'job7');
  start(closed, 'A');
  finish(closed, 'A', 'done', 'wombat');
  closeJob(closed);
  age(closed, 8);
  sweep(home, repo);
  mkdirSync(join(repo, '.shiftwork', 'archive'), { recursive: true });
  writeFileSync(
    join(repo, '.shiftwork', 'archive', 'job7.json.gz'),
    gzipSync(Buffer.from(JSON.stringify({ '.shiftwork/checkpoint-job7.json': 'the wombat checkpoint' }))),
  );
  assert.deepEqual(
    retention.searchJobs(repo, 'wombat', home).map((h) => [h.job, h.file]).sort(),
    [['job7', '.shiftwork/checkpoint-job7.json'], ['job7', '.workflow/jobs/job7.json']],
  );
});

test('retention: a damaged file, one over 4 MB and 65 files break nothing', (t) => {
  const home = armed(t);
  const repo = folder(t);
  const open = openJob(repo, 'job106');
  const closed = openJob(repo, 'closed');
  closeJob(closed);
  litter(repo, closed);
  const jobs = join(repo, '.workflow', 'jobs');
  for (const name of ['job106', 'closed', 'damaged', 'odd', 'not-a-job', 'huge']) age(join(jobs, `${name}.json`), 8);
  for (let i = 0; i < 65; i += 1) age(join(jobs, `filler${i}.json`), 8);
  const report = sweep(home, repo);
  assert.deepEqual(report.refused, []);
  assert.equal(report.archived.length, 66);
  for (const file of [open, join(jobs, 'damaged.json'), join(jobs, 'odd.json'), join(jobs, 'huge.json')]) assert.equal(existsSync(file), true, file);
  assert.equal(miner.shiftworkPieces(repo).length, 0);
});

test('the miner takes one piece per unit that ran, live and archived', (t) => {
  const home = armed(t);
  const repo = folder(t);
  const live = openJob(repo, 'live');
  start(live, 'A');
  finish(live, 'A', 'blocked', 'the gate was red');
  start(live, 'B');
  const closed = openJob(repo, 'closed');
  start(closed, 'A');
  finish(closed, 'A', 'done', 'n');
  closeJob(closed);
  age(closed, 8);
  sweep(home, repo);
  const by = Object.fromEntries(miner.shiftworkPieces(repo).map((p) => [p.id, p]));
  assert.deepEqual(Object.keys(by).sort(), ['closed/A', 'live/A']);
  assert.equal(by['live/A'].source, miner.SOURCE_SHIFTWORK);
  assert.equal(by['live/A'].ok, false);
  assert.equal(by['live/A'].failure, 'blocked\nthe gate was red');
  assert.equal(by['live/A'].agentId, 'agent-A');
  assert.match(by['live/A'].prompt, /^build the zebra index\nEdit src\/index\.ts/);
  assert.deepEqual([...by['live/A'].paths], ['src/index.ts']);
  assert.equal(by['closed/A'].ok, true);
  assert.equal(by['closed/A'].failure, null);
});

test('a converted checkpoint and its job give each unit once; a later run of the job counts', (t) => {
  const repo = folder(t);
  const checkpoint = {
    version: 1,
    job: { id: 'job7', goal: 'g', done_definition: 'd', constraints: [] },
    state: { repo: { branch: 'b', head_sha: 'h', dirty: false }, artifacts: [], external: [] },
    plan: {
      cursor: 'U2',
      units: ['U1', 'U2'].map((id) => ({ id, title: `unit ${id}`, brief_path: `${id}.md`, status: 'done', role: 'implementer', depends_on: [], verify: 'true' })),
    },
    handoff: { next_action: 'x', open_questions: [], do_not: [], notes: '' },
    history: [],
    retro: [],
  };
  const log = ['U1', 'U2'].map((unit) => JSON.stringify({ ts: '2026-01-02T00:00:00Z', unit, status: 'done', tokens: 10, model: 'm', agent_id: 'old' }));
  mkdirSync(join(repo, '.shiftwork'));
  writeFileSync(join(repo, '.shiftwork', 'checkpoint-job7.json'), JSON.stringify(checkpoint));
  writeFileSync(join(repo, '.shiftwork', 'checkpoint-job7.json.log.jsonl'), `${log.join('\n')}\n`);
  const before = miner.shiftworkPieces(repo);
  const { state } = migrate(checkpoint, log, '2026-12-25T00:00:00.000Z');
  mkdirSync(join(repo, '.workflow', 'jobs'), { recursive: true });
  writeFileSync(fileOf(repo, 'job7'), serialize(state));
  assert.deepEqual(miner.shiftworkPieces(repo), before);
  const later = JSON.parse(serialize(state));
  Object.assign(later.events.find((e) => e.type === 'item.completed' && e.payload.id === 'U2'), { at: '2026-03-01T00:00:00Z' });
  writeFileSync(fileOf(repo, 'job7'), JSON.stringify(later));
  assert.deepEqual(miner.shiftworkPieces(repo).map((p) => [p.id, p.ts]), [
    ['job7/U1', '2026-01-02T00:00:00Z'],
    ['job7/U2', '2026-03-01T00:00:00Z'],
  ]);
});

test('the status line knows every result word of the workflow tools', () => {
  for (const word of ['draft', 'written', 'plan', 'stopped', 'done', 'started', 'waiting', 'recorded', 'status', 'changed', 'error'])
    assert.ok(OUTCOMES.has(word), word);
});
