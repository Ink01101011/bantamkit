/** `structured` and `JsonAnswerGate` on Node (#316 J105-PT54). */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import test from 'node:test';

import { Agent } from '../dist/agent.js';
import { Message, Response, Usage } from '../dist/client.js';
import { jsonAnswerRetry } from '../dist/contractrender.js';
import { JsonAnswerGate, StructuredOutputError, structured } from '../dist/structured.js';

const says = (content) => new Response(new Message('assistant', content), new Usage(1, 1));
function scripted(...answers) {
  const client = {
    calls: [],
    async chat(messages) {
      client.calls.push([...messages]);
      return says(answers.shift());
    },
  };
  return client;
}
const SCHEMA = { type: 'object', required: ['a'], properties: { a: { type: 'integer' } } };

test('an answer is repaired once and accepted', async () => {
  const client = scripted('{}', '{"a": 1}');
  assert.deepEqual(await structured(client, 'p', SCHEMA), { a: 1 });
  assert.match(client.calls[1].at(-1).content, /'a' is a required property/);
});

test('one that runs out of attempts raises with the sentence', async () => {
  await assert.rejects(structured(scripted('no', 'no'), 'p', SCHEMA, 2), (e) => {
    assert.ok(e instanceof StructuredOutputError);
    assert.match(e.message, /^no valid output after 2 attempts; last error: /);
    return true;
  });
});

test('the gate asks once for JSON, then lets the answer through', async () => {
  const gate = new JsonAnswerGate();
  const agent = new Agent(scripted('prose', 'more prose'));
  gate.setup(agent);
  const result = await agent.run('q');
  assert.equal(result.output, 'more prose');
  assert.equal(result.messages.at(-2).content, jsonAnswerRetry());
  assert.equal(gate.retries_used, 1);
});
