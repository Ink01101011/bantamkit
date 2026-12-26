/** One task and one suite of the eval harness on Node (#316 J105-PT61). */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { APIError, Message, Response, ToolCall, Usage } from '../dist/client.js';
import { CONFIG_CHOICES, CONFIGS, effectiveConfig } from '../dist/evalconfigs.js';
import { classifyOutcome, requestWireBytes, runSeed, runSuite, runTask, SchemaGate, TrackingClient } from '../dist/evalloop.js';
import { documentTools, workspaceTools } from '../dist/evaltools.js';
import { materialiseDocuments } from '../dist/evaldocs.js';
import { loadTasks } from '../dist/evaltasks.js';

const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(10, 5));
function scripted(answers, more = {}) {
  const left = [...answers];
  return {
    ...more,
    asked: [],
    async chat(messages, options = {}) {
      this.asked.push(options);
      await new Promise((resolve) => setImmediate(resolve));
      const said = left.length > 1 ? left.shift() : left[0];
      if (said instanceof Error) throw said;
      return typeof said === 'string' ? says(said) : said;
    },
  };
}
const TASKS = new Map(loadTasks().map((task) => [task.name, task]));
const folder = (t) => {
  const made = fs.mkdtempSync(path.join(tmpdir(), 'evalloop-'));
  t.after(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
};

test('the arms, the seed and the bytes of a request are the ones of Python', () => {
  assert.deepEqual(CONFIG_CHOICES.slice(0, CONFIGS.length), CONFIGS);
  assert.deepEqual(CONFIG_CHOICES.slice(CONFIGS.length), [
    'budgeted', 'graph-annotate', 'graph-cache', 'graph-guarded', 'graph-off', 'memory-guarded', 'paste', 'reader',
  ]);
  assert.equal(effectiveConfig('memory-guarded'), 'memory');
  assert.equal(effectiveConfig('toString'), 'toString');
  assert.equal(runSeed('qwen2.5:14b', 'recall-owner', 0), 66591604);
  // json.dumps({"messages": [{"role": "user", "content": "ไทย"}]}), ASCII
  assert.equal(requestWireBytes([new Message('user', 'ไทย')], []), 65);
});

test('a run writes the transcript Python writes, byte for byte', async (t) => {
  const dir = folder(t);
  const client = scripted([says(null, [new ToolCall('c1', 'list_files', {})]), 'ไทย'], { seed: null, model: 'm' });
  const task = { name: 'tiny', family: 'f', prompt: 'p', workspace: { b: '2', a: '1' }, tools: ['list_files'], scoring: { kind: 'contains', expected: ['ไทย'] } };
  const row = await runTask(client, task, 'bare', dir, { transcriptsDir: dir, repeat: 2 });
  assert.equal(row.outcome, 'pass');
  assert.deepEqual([row.tokens, row.model_calls, row.tool_calls, row.seed, row.model, row.repeat], [30, 2, 1, runSeed('m', 'tiny', 2), 'm', 2]);
  assert.equal(client.seed, row.seed);
  const empty = (role, content) =>
    `    {\n      "role": "${role}",\n      "content": ${content},\n      "tool_calls": [],\n      "tool_call_id": null\n    }`;
  assert.equal(
    fs.readFileSync(path.join(dir, 'bare--tiny--r2.json'), 'utf8'),
    `{\n  "task": "tiny",\n  "config": "bare",\n  "repeat": 2,\n  "passed": true,\n  "outcome": "pass",\n  "seed": ${row.seed},\n` +
      '  "model": "m",\n  "output": "\\u0e44\\u0e17\\u0e22",\n  "messages": [\n' +
      `${empty('user', '"p"')},\n` +
      '    {\n      "role": "assistant",\n      "content": null,\n      "tool_calls": [\n        {\n          "id": "c1",\n' +
      '          "name": "list_files",\n          "arguments": {}\n        }\n      ],\n      "tool_call_id": null\n    },\n' +
      '    {\n      "role": "tool",\n      "content": "a\\nb",\n      "tool_calls": [],\n      "tool_call_id": "c1"\n    },\n' +
      `${empty('assistant', '"\\u0e44\\u0e17\\u0e22"')}\n  ]\n}`,
  );
});

test('every config runs a task of each kind, and a failure is in its row', async (t) => {
  const dir = folder(t);
  for (const config of CONFIG_CHOICES) {
    for (const name of ['recall-owner', 'extract-contact', 'nav-prod-port', 'shop-total']) {
      const row = await runTask(scripted([new APIError(500, 'x')]), TASKS.get(name), config, dir);
      assert.deepEqual([row.outcome, row.error], ['transport-error', "APIError: API error 500: 'x'"]);
      assert.equal(row.config, config);
    }
  }
  await assert.rejects(runTask(scripted([new TypeError('boom')]), TASKS.get('shop-total'), 'bare', dir), /boom/);
});

test('a schema gate gives up after its attempts, and the error carries the transcript', async (t) => {
  const dir = folder(t);
  const row = await runTask(scripted(['prose']), TASKS.get('extract-contact'), 'lean', dir, { transcriptsDir: dir });
  assert.equal(row.outcome, 'schema-exhausted');
  assert.equal(row.tool_calls, 0);
  const said = JSON.parse(fs.readFileSync(path.join(dir, 'lean--extract-contact--r0.json'), 'utf8'));
  assert.equal(said.messages.filter((m) => m.role === 'assistant').length, row.schema_retries + 1);
  assert.equal(new SchemaGate({ type: 'object' }).judge('t', '{}'), null);
});

test('the wrapper has the memo only when the client has it', async () => {
  const bare = new TrackingClient(scripted(['x']));
  assert.equal(bare._response_format_unsupported, undefined);
  await bare.chat([], { response_format: { a: 1 } });
  assert.equal(bare.inner.asked[0].response_format, undefined);
  const memo = new TrackingClient(scripted(['x'], { _response_format_unsupported: false }));
  await memo.chat([], { response_format: { a: 1 } });
  assert.deepEqual(memo.inner.asked[0].response_format, { a: 1 });
});

test('the tools answer a model in words', (t) => {
  const { read_file: read } = workspaceTools({ a: '1' });
  assert.equal(read.handler({ path: 'b' }), "error: unknown file 'b'. available: ['a']");
  const document = { path: 'd.docx', seed: 1, rows: 3, columns: [{ name: 'id', kind: 'key', prefix: 'K-', width: 3 }] };
  const made = materialiseDocuments({ name: 'd', document_setup: [document] }, folder(t), 'reader');
  const [list, page] = documentTools(made);
  assert.match(list.handler({}), /d\.docx/);
  assert.match(page.handler({ offset: 'last' }), /'<' not supported between instances of 'str' and 'int'/);
  assert.match(page.handler({ offset: -1 }), /offset must be >= 0 and limit >= 1, got -1 and 50/);
});

test('a suite leaves its own folder, so a failed run can be read, and waits for the callback', async (t) => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'a.yaml'), JSON.stringify(TASKS.get('recall-owner')));
  // A temporary folder of this test's own: another suite on the machine makes such folders too.
  const temp = folder(t);
  const names = ['TMPDIR', 'TEMP', 'TMP'];
  const kept = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = temp;
  t.after(() => names.forEach((name, i) => { if (kept[i] === undefined) delete process.env[name]; else process.env[name] = kept[i]; }));
  const own = () => fs.readdirSync(temp).length;
  const seen = [];
  const onResult = async (row) => {
    assert.equal(own(), 1);
    await new Promise((resolve) => setImmediate(resolve));
    seen.push(row);
  };
  const rows = await runSuite(scripted(['x']), { configs: ['memory'], tasksDir: dir, repeats: 2, onResult });
  assert.deepEqual(rows, seen);
  assert.deepEqual(rows.map((row) => row.repeat), [0, 1]);
  await assert.rejects(runSuite(scripted(['x']), { tasksDir: dir, onResult: async () => { throw new Error('stop'); } }), /stop/);
  await assert.rejects(runSuite(scripted(['x']), { tasksDir: path.join(dir, 'none') }), /no task files found/);
  // A suite that is refused has made none.
  assert.equal(own(), 2);
});

test('one failure class per run', () => {
  const task = { scoring: { kind: 'json_equal', expected: {} } };
  assert.equal(classifyOutcome(task, true, null, null), 'pass');
  assert.equal(classifyOutcome(task, false, null, null), 'malformed-output');
  assert.equal(classifyOutcome(task, false, '{}', null), 'wrong-answer');
  assert.equal(classifyOutcome(task, false, '{}', null, { exhausted: true }), 'budget-exhausted');
});

const named = (name, more = {}) => ({ name, family: 'f', prompt: 'p', tools: [], scoring: { kind: 'contains', expected: ['x'] }, ...more });
const STORED = { memory_setup: [{ type: 'user', name: 'n', description: 'd e f', body: 'b' }] };
const BOOK = { document_setup: [{ path: 'd.docx', seed: 1, rows: 2, columns: [{ name: 'k', kind: 'key' }] }] };

test('a task name that leads out is refused before anything is written', async (t) => {
  const dir = folder(t);
  const client = scripted(['x']);
  for (const name of ['../../evil', 'a/../../../evil', '..', '/evil', '\\evil', '..\\evil', 'C:evil', 'x\0y']) {
    for (const config of ['bare', 'memory', 'reader', 'full']) {
      const run = runTask(client, named(name, { ...STORED, ...BOOK }), config, path.join(dir, 'in', 'work'));
      await assert.rejects(run, { name: 'EvalConfigError', message: /leads out of the run's folder/ });
    }
    assert.throws(() => materialiseDocuments(named(name, BOOK), path.join(dir, 'in'), 'reader'), /leads out of the run's folder/);
  }
  assert.deepEqual([fs.readdirSync(dir), client.asked], [[], []]);
  for (const name of ['plain', 'a/b', 'a..b', 'ab: c']) {
    assert.equal((await runTask(client, named(name, STORED), 'memory', dir)).passed, true);
    materialiseDocuments(named(name, BOOK), dir, 'reader');
    assert.ok(fs.existsSync(path.join(dir, `${name}-reader-docs`, 'd.docx')) && fs.existsSync(path.join(dir, `${name}-memory-mem`)));
  }
});

test('a link that leads out is refused, for a store, a folder and a file', async (t) => {
  const out = folder(t);
  for (const link of ['t-full-mem', 't-full-docs', 'a']) {
    const work = folder(t);
    fs.symlinkSync(out, path.join(work, link));
    const run = runTask(scripted(['x']), named(link === 'a' ? 'a/t' : 't', { ...STORED, ...BOOK }), 'full', work);
    await assert.rejects(run, /is a link, or is behind one/);
    assert.deepEqual([fs.readdirSync(out), fs.readdirSync(work)], [[], [link]]);
  }
  const work = folder(t);
  fs.mkdirSync(path.join(work, 't-reader-docs'));
  fs.symlinkSync(path.join(out, 'mine.docx'), path.join(work, 't-reader-docs', 'd.docx'));
  assert.throws(() => materialiseDocuments(named('t', BOOK), work, 'reader'), /must not escape the workdir/);
  assert.deepEqual(fs.readdirSync(out), []);
});

test('a suite asks every name before its first run', async (t) => {
  for (const [names, said] of [
    [['good', '../evil'], /'\.\.\/evil' leads out/],
    [['Recall', 'recall'], /'Recall' and 'recall' are one folder/],
    [['caf\u00e9', 'cafe\u0301'], /are one folder/],
  ]) {
    const [tasksDir, workdir] = [folder(t), folder(t)];
    names.forEach((name, i) => fs.writeFileSync(path.join(tasksDir, `${i}.yaml`), JSON.stringify(named(name, STORED))));
    const client = scripted(['x']);
    await assert.rejects(runSuite(client, { configs: ['memory'], tasksDir, workdir }), said);
    assert.deepEqual([fs.readdirSync(workdir), client.asked], [[], []]);
  }
});
