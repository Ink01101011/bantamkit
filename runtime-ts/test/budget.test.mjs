/**
 * `budget.ts` and its seam (#316 J105-PT52) against literals recorded from the hand-written Python
 * `budget.py`; `runtime-py/tests/test_budget.py` pins the same table on the compiled side.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TokenBudget } from '../dist/budget.js';
import { BudgetedClient } from '../dist/budgetseams.js';
import { Usage } from '../dist/client.js';

test('an argument left out is the profile\'s, and an explicit one wins', () => {
  const budget = new TokenBudget();
  assert.deepEqual([budget.ceiling, budget.optional_cutoff, budget.spent, budget.exhausted], [6000, 0.75, 0, false]);
  const own = new TokenBudget(0, 0);
  assert.deepEqual([own.ceiling, own.optional_cutoff], [0, 0]);
});

test('the threshold table', () => {
  for (const [spent, required, optional] of [
    [0, true, true],
    [74, true, true],
    [75, true, false],
    [90, true, false],
    [100, false, false],
    [250, false, false],
  ]) {
    const budget = new TokenBudget(100, 0.75);
    budget.record(new Usage(spent, 0));
    assert.deepEqual([budget.allow('required'), budget.allow('optional')], [required, optional], String(spent));
  }
  for (const [ceiling, required, optional] of [
    [0.5, true, true],
    [true, true, true],
    [false, false, false],
    [-5, false, false],
    [Infinity, true, true],
    [NaN, true, false],
  ]) {
    const budget = new TokenBudget(ceiling, 0.75);
    assert.deepEqual([budget.allow('required'), budget.allow('optional')], [required, optional], String(ceiling));
  }
});

test('exhausted latches when the ceiling denies, not when the cutoff does', () => {
  const budget = new TokenBudget(100, 0.75);
  budget.record(new Usage(70, 10));
  assert.equal(budget.allow('optional'), false);
  assert.equal(budget.exhausted, false);
  budget.record(new Usage(30, 0));
  assert.equal(budget.allow('optional'), false);
  assert.equal(budget.exhausted, true);
});

test('what is no number or no priority is refused in CPython\'s words', () => {
  const budget = new TokenBudget(100);
  assert.throws(() => new TokenBudget('100').allow('required'), {
    name: 'TypeError',
    message: "'>=' not supported between instances of 'int' and 'str'",
  });
  assert.throws(() => budget.record(new Usage(null, 3)), {
    name: 'TypeError',
    message: "unsupported operand type(s) for +: 'NoneType' and 'int'",
  });
  assert.throws(() => budget.record(null), { name: 'AttributeError', message: "'NoneType' object has no attribute 'total'" });
  assert.throws(() => budget.allow("it's"), { name: 'ValueError', message: 'unknown budget priority "it\'s"' });
  assert.equal(budget.spent, 0);
});

/** A client whose `chat` answers a usage of 15 and which keeps its state in a private field. */
class Inner {
  #calls = [];
  seed = 7;
  _response_format_unsupported = false;
  async chat(...args) {
    this.#calls.push(args);
    return { message: null, usage: new Usage(10, 5) };
  }
  calls() {
    return this.#calls;
  }
}

test('setup wraps the client once, books each chat once and resets the count', async () => {
  const inner = new Inner();
  const agent = { client: inner, budget: null };
  const first = new TokenBudget(6000);
  first.record(new Usage(9000, 0));
  first.allow('required');
  first.setup(agent);
  assert.deepEqual([first.spent, first.exhausted], [0, false]);
  const second = new TokenBudget(6000);
  second.setup(agent);
  assert.ok(agent.client instanceof BudgetedClient);
  assert.equal(agent.client.inner, inner);
  assert.equal(agent.budget, second);
  await agent.client.chat(['m'], { tools: null });
  assert.deepEqual(inner.calls(), [[['m'], { tools: null }]]);
  assert.deepEqual([first.spent, second.spent], [0, 15]);
});

test('the wrapper reads the inner client live and invents nothing', () => {
  const inner = new Inner();
  const agent = { client: inner };
  new TokenBudget(100).setup(agent);
  assert.equal(agent.client.seed, 7);
  inner._response_format_unsupported = true;
  assert.equal(agent.client._response_format_unsupported, true);
  assert.deepEqual(agent.client.calls(), [], 'a method keeps the inner client as its this');
  assert.ok('seed' in agent.client);
  assert.ok(!('model' in agent.client));
  assert.equal(agent.client.model, undefined);
  agent.client.seed = 9;
  assert.deepEqual([agent.client.seed, inner.seed], [9, 7], 'a name written on the wrapper stays there');
});

test('a subclass that overrides record and allow is the one asked', async () => {
  class Spy extends TokenBudget {
    seen = [];
    record(usage) {
      this.seen.push(usage.total);
      super.record(usage);
    }
  }
  const budget = new Spy(100);
  const agent = { client: new Inner() };
  budget.setup(agent);
  await agent.client.chat([]);
  assert.deepEqual([budget.seen, budget.spent], [[15], 15]);
});

// J105-PT113.
test('a negative or NaN total never lowers what is spent; a huge one ends the run', () => {
  for (const total of [-1000, -0.5, NaN, -Infinity]) {
    const budget = new TokenBudget(10);
    budget.record(new Usage(6, 0));
    budget.record({ total });
    assert.equal(budget.spent, 6, String(total));
    budget.record(new Usage(4, 0));
    assert.equal(budget.allow('required'), false, String(total));
  }
  for (const total of [Infinity, 1e300]) {
    const budget = new TokenBudget(10);
    budget.record({ total });
    assert.equal(budget.allow('required'), false, String(total));
  }
});

test('a record that is async is awaited before the answer goes on', async () => {
  class Slow extends TokenBudget {
    async record(usage) {
      await new Promise((resolve) => setImmediate(resolve));
      super.record(usage);
    }
  }
  const budget = new Slow(100);
  const agent = { client: new Inner() };
  budget.setup(agent);
  await agent.client.chat([]);
  assert.equal(budget.spent, 15);
});
