/** `LoopGuard` on Node (#316 J105-PT54): with the agent loop both runtimes share. */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import test from 'node:test';

import { Agent, ToolDef } from '../dist/agent.js';
import { Message, Response, Tool, ToolCall, Usage } from '../dist/client.js';
import { loopNote, loopWarn } from '../dist/contractrender.js';
import { LoopGuard } from '../dist/loopguard.js';

const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(1, 1));
const scripted = (...answers) => ({ chat: async () => answers.shift() });
const calls = (n) => Array.from({ length: n }, (_, i) => says(null, [new ToolCall(`c${i}`, 'lookup', {})]));
const lookup = (handler) => new ToolDef(new Tool('lookup', 'd', { type: 'object' }), handler);

test('a looping model is noted, then warned, by one layer however often it is set up', async () => {
  const agent = new Agent(scripted(...calls(4), says('done')), { tools: [lookup(async () => 'same')] });
  const guard = new LoopGuard(2, 3);
  guard.setup(agent);
  guard.setup(agent);
  const result = await agent.run('q');
  const seen = result.messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.deepEqual(seen, ['same', `${loopNote(2)}\nsame`, `${loopWarn()}\nsame`, `${loopWarn()}\nsame`]);
});

test('a raising handler ends its streak and reaches the model as before', async () => {
  let turn = 0;
  const handler = async () => {
    turn += 1;
    if (turn === 2) throw new Error('boom');
    return 'same';
  };
  const agent = new Agent(scripted(...calls(3), says('done')), { tools: [lookup(handler)] });
  const guard = new LoopGuard(2, 9);
  guard.setup(agent);
  const result = await agent.run('q');
  const seen = result.messages.filter((m) => m.role === 'tool').map((m) => m.content);
  assert.equal(seen[0], 'same');
  assert.match(seen[1], /boom/);
  assert.equal(seen[2], 'same');
});

test('the thresholds are refused in Python\'s sentences', () => {
  assert.throws(() => new LoopGuard(0), { message: 'inject_at must be >= 1, got 0' });
  assert.throws(() => new LoopGuard(6, 5), { message: 'inject_at must be <= warn_at, got inject_at=6 warn_at=5' });
});

test('a guard whose steps are async is awaited (J105-PT113)', async () => {
  class Slow extends LoopGuard {
    async _forget(tool) {
      await new Promise((resolve) => setImmediate(resolve));
      super._forget(tool);
      throw new Error('the guard failed');
    }
  }
  const handler = async () => {
    throw new Error('boom');
  };
  const agent = new Agent(scripted(...calls(1), says('done')), { tools: [lookup(handler)] });
  new Slow().setup(agent);
  const result = await agent.run('q');
  assert.match(result.messages.at(-2).content, /the guard failed/);
});
