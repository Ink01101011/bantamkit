// What the tool texts tell a caller to do can be done: each sentence here once sent one the wrong way.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { toToolWords } from '../dist/workflow/engine.js';

const text = (name) =>
  JSON.parse(readFileSync(new URL(`../../assets/tools/workflow_${name}.json`, import.meta.url), 'utf8')).description;

test('a stop of the job is answered with resume, not with answer', () => {
  for (const name of ['next', 'plan']) assert.match(text(name), /result=stopped.*op=resume/, name);
});

test('waiting does not say that nothing was written: the clean-up may have run', () => {
  assert.doesNotMatch(text('next'), /or written/);
  assert.match(text('next'), /waiting: nothing was started; .*clean-up/);
});

test('the row ids of measure are named', () => {
  assert.match(text('change'), /measure \{[^}]*\}: `row` is R1, R2.*`closes` the unit/);
  assert.match(toToolWords('name an item that closes it, or measure again'), /the unit .* args\.closes/);
});

test('a refused close names no field that cleanup does not take', () => {
  const said = toToolWords('delete "/w/A" or keep it with a reason, and report it with the ceremony cleanup');
  assert.doesNotMatch(said, /with a reason/);
  assert.match(said, /workflow_change op cleanup, which records .* as kept/);
});
