// J105-BA7: the six workflow tools and the five old names over a real pipe, with the SDK's client.
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const ASSETS = fileURLToPath(new URL('../../assets', import.meta.url));

async function session(body) {
  const dir = mkdtempSync(join(tmpdir(), 'bk-wf-server-'));
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  const client = new Client({ name: 'j105-ba7', version: '0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, '--store', join(dir, 'store')],
      cwd: repo,
      env: { ...process.env, BANTAMKIT_ASSETS: ASSETS },
    }),
  );
  const call = async (name, args) => {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(reply.isError, false, `${name}: ${reply.content[0].text}`);
    return reply.structuredContent;
  };
  try {
    await client.listTools(); // the client then checks every answer against the output schema
    await body({ call, client, repo });
  } finally {
    await client.close();
  }
}

const CONFIG = { min_free_memory_bytes: 1, min_idle_cpu_percent: 1 };
const JOB = { id: 'job1', goal: 'try the tools', models: { implementer: ['model-m'] } };
const UNITS = [{ id: 'A', title: 'first' }, { id: 'B', title: 'second', depends_on: ['A'] }];
const STATE = '.workflow/jobs/job1.json';

test('draft, next, complete, status and close over a pipe', () =>
  session(async ({ call, repo }) => {
    const input = { job: { ...JOB, branch: 'main' }, units: UNITS, config: CONFIG };
    const dry = await call('workflow_draft', input);
    assert.equal(dry.result, 'draft', JSON.stringify(dry));
    assert.deepEqual([dry.result, dry.ready, dry.config.min_free_memory_bytes], ['draft', ['A'], 1]);
    assert.equal(existsSync(join(repo, STATE)), false);
    const written = await call('workflow_draft', { ...input, write: true });
    assert.deepEqual([written.result, written.state, 'config' in written], ['written', STATE, false]);
    const again = await call('workflow_draft', { ...input, write: true });
    assert.equal(again.result, 'error');
    assert.equal(again.refused.length, 1);

    const plan = await call('workflow_plan', { state: STATE });
    assert.deepEqual([plan.result, plan.ready], ['plan', ['A']]);

    for (const unit of ['A', 'B']) {
      const next = await call('workflow_next', { state: STATE });
      assert.deepEqual([next.result, next.briefs.map((b) => b.unit)], ['started', [unit]]);
      const done = await call('workflow_complete', {
        state: STATE,
        unit,
        verdict: 'done',
        handoff: { notes: 'built the thing', lessons: [], nothing: [] },
        usage: { model: 'model-m', basis: 'actual', tokens: 100, duration_ms: 5 },
      });
      assert.deepEqual([done.result, done.status], ['recorded', 'done'], done.reason);
    }

    const status = await call('workflow_status', { state: STATE });
    assert.deepEqual([status.result, status.units, 'matches' in status], ['status', { done: 2 }, false]);
    assert.deepEqual((await call('workflow_status', {})).jobs.map((j) => j.job), ['job1']);

    const closed = await call('workflow_change', { state: STATE, op: 'close' });
    assert.deepEqual([closed.result, closed.op], ['changed', 'close'], closed.reason);
    assert.equal((await call('workflow_next', { state: STATE })).result, 'done');
  }));

test('the number of a run goes from the brief to the record over a pipe; a late one is refused', () =>
  session(async ({ call }) => {
    await call('workflow_draft', { job: JOB, units: UNITS, config: CONFIG, write: true });
    const told = [];
    for (let n = 0; n < 3; n++) {
      const { briefs } = await call('workflow_next', { state: STATE });
      told.push(Number(/^Run: (\d+)$/m.exec(briefs[0].text)[1]));
      if (n < 2) await call('workflow_change', { state: STATE, op: 'release', args: { unit: 'A', reason: 'silent' } });
    }
    assert.deepEqual(told, [1, 2, 3]);
    const report = (run) =>
      call('workflow_complete', { state: STATE, unit: 'A', run, verdict: 'done', handoff: { notes: 'n' }, usage: { model: 'model-m', basis: 'unknown' } });
    for (const run of [1, 2]) assert.match((await report(run)).reason, new RegExp(`it is of run ${run}, but run 3 of "A" is going on; drop the late handoff$`));
    assert.equal((await report(3)).result, 'recorded');
  }));

test('workflow_draft {from} converts a checkpoint over a pipe, dry run and write', () =>
  session(async ({ call, repo }) => {
    const checkpoint = {
      version: 1,
      job: { id: 'old1', goal: 'g', done_definition: 'd', constraints: ['c'] },
      plan: {
        cursor: 'A',
        units: [{ id: 'A', title: 'a', brief_path: 'a.md', status: 'todo', role: 'implementer', depends_on: [], verify: 'true' }],
      },
      state: { repo: { branch: 'main', head_sha: 'abc', dirty: false }, artifacts: [], external: [] },
      history: [],
      retro: [],
      handoff: { next_action: 'go', open_questions: [], do_not: [] },
    };
    mkdirSync(join(repo, '.shiftwork'));
    const from = '.shiftwork/checkpoint.json';
    writeFileSync(join(repo, from), JSON.stringify(checkpoint));
    const before = readFileSync(join(repo, from));
    const state = '.workflow/jobs/old1.json';
    const dry = await call('workflow_draft', { from, config: CONFIG });
    assert.deepEqual([dry.result, dry.state, dry.units, dry.ready], ['draft', state, 1, ['A']], JSON.stringify(dry));
    assert.equal(existsSync(join(repo, state)), false);
    const written = await call('workflow_draft', { from, config: CONFIG, write: true });
    assert.equal(written.result, 'written', JSON.stringify(written));
    assert.equal((await call('workflow_next', { state })).result, 'started');
    assert.deepEqual(readFileSync(join(repo, from)), before);
    writeFileSync(join(repo, 'bad.json'), '{"version": 1}');
    const bad = await call('workflow_draft', { from: 'bad.json', write: true });
    assert.deepEqual(Object.keys(bad), ['result', 'reason']);
  }));

test('each old name takes any arguments, writes nothing and names its successor', () =>
  session(async ({ call, repo }) => {
    const names = {
      shiftwork_clock_in: 'workflow_next',
      shiftwork_clock_out: 'workflow_complete',
      shiftwork_plan: 'workflow_plan',
      shiftwork_status: 'workflow_status',
      shiftwork_draft: 'workflow_draft',
    };
    for (const [old, now] of Object.entries(names)) {
      for (const args of [{}, { checkpoint: 'x.json', whatever: [1], write: true }]) {
        const reply = await call(old, args);
        assert.deepEqual(reply, {
          result: 'error',
          reason:
            `${old} is now ${now}; convert an open checkpoint once with ` +
            'workflow_draft {"from": "<checkpoint>", "write": true}',
        });
      }
    }
    assert.equal(existsSync(join(repo, '.workflow')), false);
    assert.equal(existsSync(join(repo, '.shiftwork')), false);
  }));

test('a wrong argument inside a tool call is refused in the result, and nothing is written', () =>
  session(async ({ call, client, repo }) => {
    const bad = await call('workflow_draft', { job: JOB, units: [{ id: 'A' }], write: true });
    assert.equal(bad.result, 'error');
    assert.match(bad.reason, /^units\.0: 'title' is a required property; correct that/);
    const unknown = await call('workflow_draft', { job: { ...JOB, owner: 'x' }, units: UNITS, write: true });
    assert.match(unknown.reason, /^job: .*'owner'/);
    assert.equal(existsSync(join(repo, '.workflow')), false);
    const top = await client.callTool({ name: 'workflow_plan', arguments: { checkpoint: 'x' } });
    assert.equal(top.isError, true);
    assert.match(top.content[0].text, /unknown argument 'checkpoint'/);
    const op = await call('workflow_change', { state: STATE, op: 'fly' });
    assert.match(op.reason, /op "fly" is unknown/);
  }));

test('workflow_status {search} adds the lines of archived jobs, with and without a state', () =>
  session(async ({ call, repo }) => {
    const archive = join(repo, '.shiftwork', 'archive');
    mkdirSync(archive, { recursive: true });
    writeFileSync(join(archive, 'old.json.gz'), gzipSync(JSON.stringify({ '.shiftwork/checkpoint-old.json': 'a zebra crossing' })));
    await call('workflow_draft', { job: JOB, units: UNITS, config: CONFIG, write: true });
    const before = readFileSync(join(repo, STATE), 'utf8');
    for (const input of [{ search: 'zebra' }, { repo, search: 'zebra' }, { state: STATE, search: 'zebra' }]) {
      const found = await call('workflow_status', input);
      assert.deepEqual(found.matches, [{ job: 'old', file: '.shiftwork/checkpoint-old.json', line: 1 }], JSON.stringify(input));
    }
    assert.deepEqual((await call('workflow_status', { search: 'giraffe' })).matches, []);
    assert.equal(readFileSync(join(repo, STATE), 'utf8'), before);
  }));
