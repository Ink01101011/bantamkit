/** The agent loop on Node (#316 J105-PT53): what is Node's own beside the loop both runtimes share. */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  Agent,
  BATCH_SCOPE_REFUSAL,
  MaxTurnsExceeded,
  ToolDef,
  coerceArguments,
  mistypedArguments,
  responseFormatFor,
} from '../dist/agent.js';
import { memoryHandlers, pyFloatOfText, pyIntOfText } from '../dist/agentseams.js';
import { BantamError, Message, Response, Tool, ToolCall, Usage } from '../dist/client.js';
import { Memory } from '../dist/memory/component.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const call = (name, args, id = 'c1') => new ToolCall(id, name, args);
const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(10, 5));

function scripted(...answers) {
  const client = {
    calls: [],
    async chat(messages, options) {
      client.calls.push({ messages: [...messages], options });
      await tick();
      return answers.shift();
    },
  };
  return client;
}

const PARAMETERS = {
  type: 'object',
  required: ['item'],
  properties: { item: { type: 'string' }, k: { type: 'integer' }, ratio: { type: 'number' }, all: { type: 'boolean' } },
};
const lookup = (handler) => new ToolDef(new Tool('lookup', 'd', PARAMETERS), handler);

async function observed(args, handler = (given) => JSON.stringify(given)) {
  const client = scripted(says(null, [call('lookup', args)]), says('done'));
  const result = await new Agent(client, { tools: [lookup(handler)] }).run('q');
  assert.equal(result.output, 'done');
  return result.messages.at(-2).content;
}

test('a run awaits the client and the handler, and sums the usage', async () => {
  const client = scripted(says('thinking', [call('lookup', { item: 'port', k: '7', extra: 1 })]), says('5432'));
  const agent = new Agent(client, {
    system: 'be brief',
    tools: [
      lookup(async (given) => {
        await tick();
        return `${given.item}:${given.k}:${Object.keys(given)}`;
      }),
    ],
  });
  agent.addSystem('more');
  const result = await agent.run('which port?');
  assert.deepEqual(
    result.messages.map((m) => [m.role, m.content]),
    [
      ['system', 'be brief\n\nmore'],
      ['user', 'which port?'],
      ['assistant', 'thinking'],
      ['tool', 'port:7:item,k'],
      ['assistant', '5432'],
    ],
  );
  assert.equal(result.messages[3].tool_call_id, 'c1');
  assert.equal(result.usage.total, 30);
  assert.deepEqual(client.calls[0].options.tools.map((t) => t.name), ['lookup']);
});

test('what the model is told of a call that cannot be made, or fails', async () => {
  assert.equal(
    await observed({ k: 1 }),
    'error: lookup does not take the arguments it was given. it takes: all, item, k, ratio. fix the arguments and retry.',
  );
  assert.equal(
    await observed({ item: { a: 1 }, k: true }),
    'error: lookup was called with the wrong type of argument. item must be type string, not type object; ' +
      'k must be type integer, not type boolean. fix the arguments and retry.',
  );
  for (const raise of [() => { throw new Error('boom'); }, async () => { await tick(); throw new Error('boom'); }]) {
    assert.equal(await observed({ item: 'x' }, raise), 'error: lookup failed: boom. fix the arguments and retry.');
  }
  assert.equal(
    await observed([1]),
    'error: lookup failed: cannot convert dictionary update sequence element #0 to a sequence. fix the arguments and retry.',
  );
  assert.equal(await observed({ item: 'x' }, () => undefined), 'None');
});

test('an unknown tool, and an observation cut to the budget', async () => {
  const client = scripted(says(null, [call('nope', {}), call('lookup', { item: 'x' }, 'c2')]), says('done'));
  const result = await new Agent(client, { observationBudget: 60, tools: [lookup(() => 'x'.repeat(100))] }).run('q');
  assert.equal(result.messages[2].content, "error: unknown tool 'nope'. available tools: ['lookup']");
  assert.equal(result.messages[3].content, `${'x'.repeat(60)}\n[truncated 40 bytes]`);
  assert.deepEqual([result.observations_truncated, result.observation_bytes_dropped], [1, 40]);
});

test('the turn limit carries the transcript', async () => {
  const again = () => says(null, [call('lookup', { item: 'x' })]);
  await assert.rejects(new Agent(scripted(again(), again()), { maxTurns: 2, tools: [lookup(() => 'y')] }).run('q'), (error) => {
    assert.ok(error instanceof MaxTurnsExceeded && error instanceof BantamError);
    assert.equal(error.message, 'no final answer within 2 turns');
    assert.equal(error.messages.length, 5);
    return true;
  });
});

test('a hook sends the model back, asks for the transcript, and an error with an empty slot gets it', async () => {
  const seen = [];
  const agent = new Agent(scripted(says('a'), says('b')));
  const full = async (task, output, messages) => {
    seen.push([task, output, messages.length]);
    await tick();
    return output === 'a' ? 'again' : null;
  };
  full.wants_transcript = true;
  agent.addPostHook(full);
  agent.addPostHook((...given) => {
    seen.push(given);
  });
  assert.equal((await agent.run('q')).output, 'b');
  assert.deepEqual(seen, [['q', 'a', 2], ['q', 'b', 4], ['q', 'b']]);

  const failing = new Agent(scripted(says('a')));
  failing.addPostHook(async () => {
    throw new MaxTurnsExceeded('gave up');
  });
  await assert.rejects(failing.run('q'), (error) => error.message === 'gave up' && error.messages.length === 2);
});

test('response_format goes only to a client that has the memo, and stops when it flips', async () => {
  const format = responseFormatFor({ type: 'object' });
  const plain = scripted(says('x'));
  await new Agent(plain, { responseFormat: format }).run('q');
  assert.ok(!('response_format' in plain.calls[0].options));

  const client = scripted(says(null, [call('nope', {})]), says('x'));
  client._response_format_unsupported = false;
  const agent = new Agent(client, { responseFormat: format });
  agent.addBatchScope({ enter: () => (client._response_format_unsupported = true), leave: () => {} });
  await agent.run('q');
  assert.deepEqual(client.calls.map((c) => c.options.response_format), [format, undefined]);
});

test('a budget that says no ends the run with the last content', async () => {
  let left = 1;
  const client = scripted(says('partial', [call('nope', {})]));
  const result = await new Agent(client, { budget: { allow: () => left-- > 0 } }).run('q');
  assert.equal(result.output, 'partial');
});

test('batch scopes are held over awaited handlers and let go in reverse', async () => {
  const events = [];
  const scope = (name) => ({ enter: () => (events.push(`+${name}`), name), leave: (held) => events.push(`-${held}`) });
  const client = scripted(says(null, [call('lookup', { item: 'x' }), call('lookup', { item: 'y' })]), says('done'));
  const agent = new Agent(client, {
    tools: [
      lookup(async (given) => {
        await tick();
        events.push(given.item);
      }),
    ],
  });
  agent.addBatchScope(scope('a'));
  agent.addBatchScope(scope('b'));
  await agent.run('q');
  assert.deepEqual(events, ['+a', '+b', 'x', 'y', '-b', '-a']);
});

test('a memory: its tools take the model\'s names, and a recall does not see a save of its own batch', async () => {
  const memory = new Memory(join(mkdtempSync(join(tmpdir(), 'agent-memory-')), 'memory'));
  const save = { type: 'project', name: 'db-port', description: 'which port the database uses', body: 'port 6543', keywords: ['database'] };
  const recall = { query: 'which port the database uses', k: '2', include_archived: true };
  const client = scripted(
    says(null, [call('memory_save', save, 'c1'), call('memory_recall', recall, 'c2')]),
    says(null, [call('memory_recall', recall, 'c3'), call('memory_save', { name: 'x' }, 'c4')]),
    says('done'),
  );
  const agent = new Agent(client);
  memory.setup(agent, memoryHandlers(memory));
  assert.deepEqual(agent.tools.map((t) => t.tool.name), ['memory_save', 'memory_recall', 'memory_compact']);
  const said = Object.fromEntries((await agent.run('q')).messages.filter((m) => m.role === 'tool').map((m) => [m.tool_call_id, m.content]));
  assert.match(said.c1, /db-port/);
  assert.doesNotMatch(said.c2, /6543/);
  assert.match(said.c3, /6543/);
  assert.match(said.c4, /does not take the arguments it was given/);
});

test('a scope that is one callback is refused: it would let go at the first await', () => {
  const memory = new Memory(join(mkdtempSync(join(tmpdir(), 'agent-memory-')), 'memory'));
  assert.throws(() => memory.setup(new Agent(scripted())), { name: 'BantamError', message: BATCH_SCOPE_REFUSAL });
});

test('int() and float() over a text, as CPython reads it', () => {
  const ints = { 10: 10, ' -7 ': -7, '1_0': 10, '٣': 3, '1__0': undefined, '2.5': undefined, '1\x1c': undefined, '': undefined, '9007199254740993': undefined };
  for (const [text, want] of Object.entries(ints)) assert.equal(pyIntOfText(text), want, text);
  const floats = { '2.5': 2.5, ' 1e3 ': 1000, '5.': 5, '.5': 0.5, '1_0.2_5': 10.25, '١.٥': 1.5, '-Infinity': -Infinity, inf: Infinity, nan: NaN, '0x10': undefined, '1_': undefined, '.': undefined, '': undefined, '1e': undefined };
  for (const [text, want] of Object.entries(floats)) assert.ok(Object.is(pyFloatOfText(text), want), text);
  assert.deepEqual(coerceArguments({ all: ' TRUE ', k: 'x', item: '1' }, PARAMETERS), { all: true, k: 'x', item: '1' });
  assert.deepEqual(mistypedArguments({ ratio: 1, k: 1.5, item: null }, PARAMETERS), [['k', 'integer', 'number']]);
});

// J105-PT113.
test('an async allow is awaited: its no ends the run before the client is asked', async () => {
  const client = scripted(says('partial', [call('nope', {})]), says('never'));
  let left = 1;
  const allow = async (priority) => {
    await tick();
    assert.equal(priority, 'required');
    return left-- > 0;
  };
  assert.equal((await new Agent(client, { budget: { allow } }).run('q')).output, 'partial');
  assert.equal(client.calls.length, 1);
  await assert.rejects(new Agent(client, { budget: { allow: async () => Promise.reject(new Error('down')) } }).run('q'), /down/);
});

test('a system text that is no string is refused, not joined as [object Object]', () => {
  const agent = new Agent(scripted(), { system: 'a' });
  for (const text of [{ a: 1 }, 5, true, new Date(0)]) {
    assert.throws(() => agent.addSystem(text), { name: 'TypeError', message: /^the system text of an agent is a string, not an? / });
  }
  assert.equal(agent.system, 'a');
});

test('the first tool of a name answers, and an unknown name is told the names', async () => {
  const named = (name, said) => new ToolDef(new Tool(name, 'd', {}), () => said);
  const client = scripted(says(null, [call('b', {}, 'c1'), call('z', {}, 'c2')]), says('done'));
  const { messages } = await new Agent(client, { tools: [named('a', '1'), named('b', '2'), named('b', '3')] }).run('q');
  assert.deepEqual(messages.filter((m) => m.role === 'tool').map((m) => m.content), ['2', "error: unknown tool 'z'. available tools: ['a', 'b', 'b']"]);
});
