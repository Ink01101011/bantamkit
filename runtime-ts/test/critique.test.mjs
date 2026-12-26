/** The critique gates on Node (#316 J105-PT56). */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import test from 'node:test';

import { Agent, ToolDef } from '../dist/agent.js';
import { Message, Response, Tool, ToolCall, Usage } from '../dist/client.js';
import { CritiqueExhausted, CritiqueGate, GroundedCritiqueGate, loadRubric, Rubric } from '../dist/critique.js';
import { formatPrompt } from '../dist/critiqueseams.js';
import { BantamError } from '../dist/errors.js';

const says = (content, calls = []) => new Response(new Message('assistant', content, calls), new Usage(1, 1));
const verdict = (score, feedback) => JSON.stringify({ score, feedback });
function scripted(...answers) {
  const client = {
    calls: [],
    async chat(messages) {
      client.calls.push([...messages]);
      await new Promise((resolve) => setImmediate(resolve));
      const answer = answers.shift();
      return typeof answer === 'string' ? says(answer) : answer;
    },
  };
  return client;
}
const rubric = (prompt = 'Task:{task} Answer:{output}') => new Rubric('r', 7, prompt, { type: 'object' });

test('a low score sends the feedback back, a high one lets the answer stand', async () => {
  const client = scripted('draft', verdict(4, 'no total'), 'final', verdict(8, 'ok'));
  const gate = new CritiqueGate(rubric());
  const agent = new Agent(client);
  gate.setup(agent);
  const result = await agent.run('t');
  assert.equal(result.output, 'final');
  assert.match(result.messages.at(-2).content, /no total/);
  assert.equal(client.calls[1].at(-1).content, 'Task:t Answer:draft');
  assert.equal(gate.rounds_used, 1);
});

test('exhaustion raises with the transcript', async () => {
  const gate = new CritiqueGate(rubric(), { client: scripted(verdict(1, 'bad'), verdict(2, 'bad')), maxRounds: 2 });
  const agent = new Agent(scripted('a', 'b'));
  gate.setup(agent);
  await assert.rejects(agent.run('t'), (e) => {
    assert.ok(e instanceof CritiqueExhausted && e instanceof BantamError);
    assert.equal(e.message, 'below threshold 7 after 2 rounds; last feedback: bad');
    assert.deepEqual(e.messages.filter((m) => m.role === 'assistant').map((m) => m.content), ['a', 'b']);
    return true;
  });
  assert.equal(gate.rounds_used, 2);
});

test('the grounded gate shows its critic the evidence', async () => {
  const critic = scripted(JSON.stringify({ reasoning: 'r', score: 9, feedback: '' }));
  const gate = new GroundedCritiqueGate(undefined, { client: critic });
  assert.equal(gate.rubric.name, 'grounded-completion');
  const agent = new Agent(scripted(says(null, [new ToolCall('1', 'look', { n: 1 })]), 'done'), {
    tools: [new ToolDef(new Tool('look', 'd', {}), () => 'saw')],
  });
  gate.setup(agent);
  assert.equal((await agent.run('t')).output, 'done');
  assert.match(critic.calls[0].at(-1).content, /look\(\{"n": 1\}\) -> saw/);
});

test('an unchanged answer is not judged again when sampling is affirmed and pinned', async () => {
  for (const [seed, affirmed, calls] of [[1, true, 1], [null, true, 2], [1, false, 2]]) {
    const inner = scripted(verdict(1, 'x'), verdict(1, 'x'));
    inner.seed = seed;
    const client = { inner, chat: (...given) => inner.chat(...given) };
    const gate = new CritiqueGate(rubric(), { client, maxRounds: 5, deterministicSampling: affirmed });
    await gate.critique('t', 'o');
    await gate.critique('t', 'o');
    assert.equal(inner.calls.length, calls);
    assert.equal(gate.rounds_used, 2);
  }
});

test('a round the budget denies is not spent', async () => {
  const gate = new CritiqueGate(rubric(), { client: scripted() });
  const asked = [];
  const agent = new Agent(scripted('a'), { budget: { allow: (p) => asked.push(p) && p === 'required' } });
  gate.setup(agent);
  assert.equal((await agent.run('t')).output, 'a');
  assert.deepEqual([asked, gate.rounds_used], [['required', 'optional'], 0]);
});

test('a rubric is refused with the sentence', () => {
  assert.throws(() => new CritiqueGate(rubric('x')), { message: "rubric 'r' prompt missing placeholder(s): {task}, {output}" });
  assert.throws(() => new GroundedCritiqueGate(rubric()), { message: "rubric 'r' prompt missing placeholder(s): {evidence}" });
  assert.throws(() => loadRubric('nope'), { name: 'AssetNotFound', message: /^rubric asset not found: .*nope\.yaml$/ });
});

test('a prompt is filled as str.format fills it', () => {
  assert.equal(formatPrompt('{{{a}}} {b}', { a: '{b}', b: '$&' }), '{{b}} $&');
  for (const [prompt, name, message] of [
    ['{c}', 'KeyError', "'c'"],
    ['{constructor}', 'KeyError', "'constructor'"],
    ['a }', 'ValueError', "Single '}' encountered in format string"],
    ['a {', 'ValueError', "Single '{' encountered in format string"],
    ['{a', 'ValueError', "expected '}' before end of string"],
    ['{a!r}', 'BantamError', /is not a plain \{name\}/],
    ['{0}', 'BantamError', /is not a plain \{name\}/],
  ]) {
    assert.throws(() => formatPrompt(prompt, { a: '1' }), { name, message }, prompt);
  }
});

test('a round an async budget denies is not spent (J105-PT113)', async () => {
  const critic = scripted(verdict(1, 'bad'));
  const agent = new Agent(scripted('a'), { budget: { allow: async (priority) => priority === 'required' } });
  new CritiqueGate(rubric(), { client: critic }).setup(agent);
  assert.equal((await agent.run('t')).output, 'a');
  assert.equal(critic.calls.length, 0);
});
