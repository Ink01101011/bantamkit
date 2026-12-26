/**
 * `sampling/createMessage` and the `prompts/get` it is sent for (J105-PT109): a request that is
 * cancelled, a person who takes long to approve it, and a host that leaves while the server waits.
 * The Python server answers the same from its SDK: `test_mcp_sampling.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildServer } from '../dist/mcp/server.js';
import { RawStdioTransport } from '../dist/mcp/transport.js';
import { Memory } from '../dist/memory/component.js';
import { writeProposals } from '../dist/skillmine.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const NOW = '2026-10-27T12:00:00.000Z';
const DRAFT =
  '---\nname: wire-a\ndescription: Does wire-a. Use when wire-a is asked.\n---\n\n## When to use\n\nWhen asked.\n\n' +
  '## Steps\n\n1. Do it [job1/U1].\n\n## Pitfalls\n\nNone.\n\n## Example\n\nx\n';
const INIT = {
  id: 'init',
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: { sampling: {} }, clientInfo: { name: 't', version: '0' } },
};
const APPROVE = {
  id: 'approve',
  method: 'prompts/get',
  params: { name: 'skill_propose', arguments: { action: 'approve', target: 'c-wire-a' } },
};
const CANCEL = { method: 'notifications/cancelled', params: { requestId: 'approve', reason: 'the person said stop' } };
const drafted = (id) => ({ id, result: { content: { type: 'text', text: DRAFT }, model: 'm', role: 'assistant' } });

/** A home with one proposal that has no draft, so that approving it has to ask for one. */
function home() {
  const h = mkdtempSync(join(tmpdir(), 'sampling-'));
  mkdirSync(join(h, '.bantamkit'));
  mkdirSync(join(h, '.claude'));
  const evidence = Array.from({ length: 6 }, (_, i) => ({
    commits: [],
    failure: null,
    id: `job1/U${i + 1}`,
    ok: true,
    paths: ['src/a.py'],
    prompt: 'fix the thing',
    repo: '/r/.git',
    signals: { commit: true, tests: false },
    source: 'shiftwork',
    tools: ['Read', 'Edit'],
    ts: '2026-01-01T00:00:00Z',
  }));
  const proposal = {
    auto_bar: 6,
    auto_eligible: true,
    bar: 3,
    eligible: true,
    evidence,
    id: 'c-wire-a',
    keywords: ['fix', 'wire-a'],
    level: 'user',
    members: 6,
    pitfalls: [],
    repos: [],
    source: 'shiftwork',
    status: 'pending',
    steps: [],
    successes: 6,
    top: null,
  };
  const miner = { error: null, ms: 0, pieces: { session: 0, shiftwork: 6 } };
  writeProposals(h, { clusters: [proposal], miner, ts: NOW, version: 1 });
  return h;
}

const installed = (h) => existsSync(join(h, '.bantamkit', 'skills', 'wire-a', 'SKILL.md'));

/** The frames `output` carries, and a wait for the first one that fits. */
function reader(output) {
  const frames = [];
  const waiting = [];
  let held = '';
  output.on('data', (chunk) => {
    const lines = (held + chunk.toString('utf8')).split('\n');
    held = lines.pop();
    frames.push(...lines.map((line) => JSON.parse(line)));
    for (const look of [...waiting]) look();
  });
  const first = (fits) =>
    new Promise((resolve) => {
      const look = () => {
        const found = frames.find(fits);
        if (found !== undefined) resolve(found);
      };
      waiting.push(look);
      look();
    });
  return { frames, first };
}

const request = (frame) => frame.method === 'sampling/createMessage';
const line = (message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;

/** A server of this process, connected to a client that said `init`; its home is `h`. */
async function served(t, init) {
  const h = home();
  const was = process.env.HOME;
  process.env.HOME = process.env.USERPROFILE = h;
  t.after(() => {
    process.env.HOME = process.env.USERPROFILE = was;
  });
  const input = new PassThrough();
  const output = new PassThrough();
  const wire = new RawStdioTransport(input, output);
  const { frames, first } = reader(output);
  await buildServer(new Memory(join(h, 'store')), wire, '0.0.0').connect(wire);
  const send = (message) => input.write(line(message));
  send(init);
  await first((frame) => frame.id === 'init');
  send({ method: 'notifications/initialized' });
  /** Everything sent so far was read and answered. */
  const settled = async (ping) => {
    send({ id: ping, method: 'ping' });
    await first((frame) => frame.id === ping);
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return { h, wire, frames, first, send, settled };
}

/** A server of this process that has just asked its client for the draft. */
async function asked(t) {
  const server = await served(t, INIT);
  server.send(APPROVE);
  const { id } = await server.first(request);
  return { ...server, id };
}

test('a cancelled prompts/get withdraws its sampling request and installs nothing when the answer comes', async (t) => {
  const { h, frames, first, send, id, settled } = await asked(t);
  send(CANCEL);
  const withdrawn = await first((frame) => frame.method === 'notifications/cancelled');
  assert.deepEqual(withdrawn.params, { requestId: id, reason: 'caller cancelled' });
  send(drafted(id));
  await settled('after');
  assert.equal(installed(h), false);
  assert.deepEqual(frames.filter((frame) => frame.id === 'approve'), []);
});

test('an answer written right behind the cancellation installs nothing', async (t) => {
  const { h, send, id, settled } = await asked(t);
  send(CANCEL);
  send(drafted(id));
  await settled('after');
  assert.equal(installed(h), false);
});

test('a cancelled prompts/get does not go on to the next drafter', async (t) => {
  let hits = 0;
  const endpoint = createServer((_req, res) => {
    hits += 1;
    res.statusCode = 500;
    res.end();
  });
  await new Promise((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
  process.env.BANTAMKIT_LLM_URL = `http://127.0.0.1:${endpoint.address().port}/v1`;
  process.env.BANTAMKIT_LLM_MODEL = 'stub';
  t.after(() => {
    delete process.env.BANTAMKIT_LLM_URL;
    delete process.env.BANTAMKIT_LLM_MODEL;
    endpoint.close();
  });
  const { h, send, settled } = await asked(t);
  send(CANCEL);
  await settled('one');
  // A connection to the endpoint would need a few turns of the loop: this is a round trip to it.
  await new Promise((resolve) => {
    const { port } = endpoint.address();
    fetch(`http://127.0.0.1:${port}/`).then((answer) => answer.text()).then(resolve);
  });
  assert.equal(hits, 1);
  assert.equal(existsSync(join(h, '.bantamkit', 'skill-drafts.jsonl')), false);
  assert.equal(installed(h), false);
});

/** An endpoint that holds the draft it is asked for, a server that waits for it, and `release`. */
async function drafting(t, status) {
  let held;
  const reached = new Promise((resolve) => {
    held = resolve;
  });
  const endpoint = createServer((req, res) => {
    if (req.method !== 'POST') res.end();
    else held(res);
  });
  await new Promise((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${endpoint.address().port}`;
  process.env.BANTAMKIT_LLM_URL = `${at}/v1`;
  process.env.BANTAMKIT_LLM_MODEL = 'stub';
  t.after(() => {
    delete process.env.BANTAMKIT_LLM_URL;
    delete process.env.BANTAMKIT_LLM_MODEL;
    endpoint.closeAllConnections();
    endpoint.close();
  });
  const server = await served(t, { ...INIT, params: { ...INIT.params, capabilities: {} } });
  server.send(APPROVE);
  const res = await reached;
  const release = async () => {
    const message = { role: 'assistant', content: DRAFT };
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(status === 200 ? { choices: [{ message }] } : {}));
    // Round trips to the same endpoint: the server has read the answer that was sent before them.
    for (let trip = 0; trip < 5; trip += 1) await (await fetch(at)).text();
    await server.settled('released');
  };
  return { ...server, release };
}

for (const [what, status] of [['answers', 200], ['fails', 400]]) {
  test(`a prompts/get cancelled while the endpoint drafts writes nothing when it ${what}`, async (t) => {
    const { h, frames, send, settled, release } = await drafting(t, status);
    const before = readdirSync(join(h, '.bantamkit'), { recursive: true }).sort();
    send(CANCEL);
    await settled('cancelled');
    await release();
    assert.deepEqual(readdirSync(join(h, '.bantamkit'), { recursive: true }).sort(), before);
    assert.deepEqual(frames.filter((frame) => frame.id === 'approve'), []);
  });
}

test('the endpoint\'s draft is installed when nobody cancels', async (t) => {
  const { h, first, release } = await drafting(t, 200);
  await release();
  const { result } = await first((frame) => frame.id === 'approve');
  assert.match(result.messages[0].content.text, /^installed skill wire-a at/);
  assert.equal(installed(h), true);
});

test('a person may take an hour to approve the request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { h, frames, first, send, id } = await asked(t);
  t.mock.timers.tick(3_600_000);
  send(drafted(id));
  const answer = await first((frame) => frame.id === 'approve');
  assert.match(answer.result.messages[0].content.text, /^installed skill wire-a at /);
  assert.equal(installed(h), true);
  assert.deepEqual(frames.filter((frame) => frame.method === 'notifications/cancelled'), []);
});

test('nothing is written after the transport closed', async (t) => {
  const { wire, frames } = await asked(t);
  const before = frames.length;
  await wire.close();
  await wire.send({ jsonrpc: '2.0', id: 'bantamkit-2', result: {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames.length, before);
});

test('a host that closes stdin while a sampling request waits ends the process, with no stray frame', async () => {
  const h = home();
  const child = spawn(process.execPath, [CLI, '--store', join(h, 'store')], {
    cwd: h,
    env: { ...process.env, HOME: h, USERPROFILE: h },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const { frames, first } = reader(child.stdout);
  let err = '';
  child.stderr.on('data', (chunk) => (err += chunk));
  child.stdin.write(line(INIT));
  await first((frame) => frame.id === 'init');
  child.stdin.write(line({ method: 'notifications/initialized' }) + line(APPROVE));
  await first(request);
  const closed = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
  // Not a speed limit: a server that waits for its 60 s timer is stopped here, and then fails.
  // platform-checked: kill() only ends a child that hung, on Windows as TerminateProcess; nothing here handles a signal.
  const stop = setTimeout(() => child.kill('SIGKILL'), 20_000);
  child.stdin.end();
  assert.deepEqual(await closed, { code: 0, signal: null });
  clearTimeout(stop);
  assert.equal(err, '');
  assert.deepEqual(frames.map((frame) => frame.id ?? frame.method), ['init', frames.find(request).id]);
  assert.equal(installed(h), false);
});
