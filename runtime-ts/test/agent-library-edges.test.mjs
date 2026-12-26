/** Edges of the agent library that a changed line could cross without any other test noticing. */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Agent, ToolDef } from '../dist/agent.js';
import { memoryHandlers } from '../dist/agentseams.js';
import { Message, Response, Tool, ToolCall, Usage } from '../dist/client.js';
import { CritiqueExhausted, CritiqueGate, Rubric } from '../dist/critique.js';
import { SchemaGate } from '../dist/evalloop.js';
import { FileAccessGraph } from '../dist/filegraph.js';
import { Memory } from '../dist/memory/component.js';
import { structured, StructuredOutputError } from '../dist/structured.js';

const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(10, 5));
const calls = (name, args = {}) => says(null, [new ToolCall('c1', name, args)]);

function scripted(...answers) {
  const client = {
    seen: [],
    async chat(messages, options) {
      client.seen.push({ messages: [...messages], options });
      return answers.shift();
    },
  };
  return client;
}

function tool(name, handler, types = {}, required = Object.keys(types)) {
  const properties = Object.fromEntries(Object.entries(types).map(([key, type]) => [key, { type }]));
  return new ToolDef(new Tool(name, 'd', { type: 'object', required, properties }), handler);
}

const lastSaid = (client, at = 1) => client.seen[at].messages.at(-1);

test('an empty string from a post hook is feedback and not a pass', async () => {
  const answers = ['', null];
  const client = scripted(says('one'), says('two'));
  const agent = new Agent(client);
  agent.addPostHook(() => answers.shift());
  assert.equal((await agent.run('t')).output, 'two');
  assert.equal(lastSaid(client).role, 'user');
  assert.equal(lastSaid(client).content, '');
});

test('a hook gets the transcript when its wants_transcript is truthy', async () => {
  for (const [flag, count] of [['no', 3], [1, 3], [true, 3], [0, 2], ['', 2], [undefined, 2]]) {
    const got = [];
    const agent = new Agent(scripted(says('done')));
    const hook = (...given) => (got.push(given.length), null);
    hook.wants_transcript = flag;
    agent.addPostHook(hook);
    await agent.run('t');
    assert.deepEqual(got, [count], String(flag));
  }
});

test('a boolean is not taken for a number', async () => {
  let called = 0;
  const client = scripted(calls('scale', { ratio: true }), says('done'));
  await new Agent(client, { tools: [tool('scale', () => (called += 1), { ratio: 'number' })] }).run('q');
  assert.equal(called, 0);
  assert.equal(
    lastSaid(client).content,
    'error: scale was called with the wrong type of argument. ratio must be type number, not type boolean. fix the arguments and retry.',
  );
});

test('a required argument that only the prototype of an object has is missing', async () => {
  let called = 0;
  const client = scripted(calls('make'), says('done'));
  await new Agent(client, { tools: [tool('make', () => (called += 1), {}, ['constructor'])] }).run('q');
  assert.equal(called, 0);
  assert.match(lastSaid(client).content, /^error: /);
});

test('a scope already entered is left when the next one cannot be entered', async () => {
  const events = [];
  const agent = new Agent(scripted(calls('none')));
  agent.addBatchScope({ enter: () => events.push('enter'), leave: () => events.push('leave') });
  agent.addBatchScope({
    enter: () => {
      throw new Error('no second scope');
    },
    leave: () => events.push('left what was never entered'),
  });
  await assert.rejects(agent.run('q'), /no second scope/);
  assert.deepEqual(events, ['enter', 'leave']);
});

function handlers() {
  const root = join(mkdtempSync(join(tmpdir(), 'bk-edges-')), 'mem');
  return { root, given: memoryHandlers(new Memory(root)) };
}

const fact = (name, more) => ({ type: 'project', name, description: 'how we ship', body: `body of ${name}`, ...more });

test('the save handler hands on the keywords as keywords, the outcome and the status', () => {
  const { root, given } = handlers();
  given.save(fact('a-fact', { keywords: ['shipword'], queries: ['how to release'], outcome: 'error', status: 'done' }));
  const text = readFileSync(join(root, 'facts', 'a-fact.md'), 'utf8');
  assert.match(text, /\nkeywords:\n- shipword\n/);
  assert.match(text, /\noutcome: error\n/);
  assert.match(text, /\nstatus: done\n/);
});

test('the recall handler hands on the outcome asked for', () => {
  const { given } = handlers();
  given.save(fact('lost-run', { outcome: 'error' }));
  given.save(fact('good-run', { description: 'where logs are kept', outcome: 'success' }));
  const said = given.recall({ query: 'ship logs body run', outcome: 'success' });
  assert.ok(said.includes('good-run') && !said.includes('lost-run'), said);
});

test('the compact handler hands on the reserve', () => {
  const { given } = handlers();
  given.save(fact('a-fact'));
  assert.match(given.compact({ reserve: 0 }), /under the 24000-byte compaction target\.$/);
});

test('a blind critic gate is not handed the transcript', async () => {
  const seen = [];
  class Watched extends CritiqueGate {
    async critique(_task, _output, messages) {
      seen.push(messages);
      return null;
    }
  }
  const agent = new Agent(scripted(says('done')));
  new Watched('task-completion').setup(agent);
  await agent.run('q');
  assert.deepEqual(seen, [undefined]);
});

const format = { type: 'json_schema', json_schema: { name: 'output', schema: { type: 'object' } } };

test('a retry of structured output is still constrained', async () => {
  const client = scripted(says('no'), says('{"a": 1}'));
  client._response_format_unsupported = false;
  assert.deepEqual(await structured(client, 't', { type: 'object' }), { a: 1 });
  assert.deepEqual(
    client.seen.map((call) => call.options.response_format),
    [format, format],
  );
});

test('the retry names where the schema was broken', async () => {
  const schema = { type: 'object', properties: { ports: { type: 'array', items: { type: 'integer' } } } };
  const client = scripted(says('{"ports": [1, "x"]}'), says('{"ports": [1]}'));
  await structured(client, 't', schema);
  assert.ok(lastSaid(client).content.includes('ports/1'), lastSaid(client).content);
});

test('a critic streak starts again after it was exhausted', async () => {
  const low = () => says('{"score": 2, "feedback": "f"}');
  const rubric = new Rubric('r', 7, 'Task:{task} Answer:{output}', { type: 'object', required: ['score', 'feedback'] });
  const gate = new CritiqueGate(rubric, { client: scripted(low(), low(), low()), maxRounds: 2 });
  assert.equal(typeof (await gate.critique('t', 'a')), 'string');
  await assert.rejects(gate.critique('t', 'b'), CritiqueExhausted);
  assert.equal(typeof (await gate.critique('t', 'c')), 'string');
});

test('a schema gate counts from zero after it gave up', () => {
  const gate = new SchemaGate({ type: 'object', required: ['a'] }, 2);
  assert.equal(typeof gate.judge('t', '{}'), 'string');
  assert.throws(() => gate.judge('t', '{}'), StructuredOutputError);
  assert.equal(typeof gate.judge('t', '{}'), 'string');
});

test('a file that changed once is compared with what was read last', async () => {
  const contents = { a: 'one' };
  const agent = new Agent(null, { tools: [tool('read_file', ({ path }) => contents[path], { path: 'string' })] });
  new FileAccessGraph({ read_file: 'path' }).setup(agent);
  const read = () => agent.tools[0].handler({ path: 'a' });
  await read();
  contents.a = 'two';
  assert.match(await read(), /CHANGED since your last read/);
  assert.match(await read(), /^\[file-graph\] a unchanged since your last read/);
});
