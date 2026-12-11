/**
 * One fixed JSON depth (#316 J103-A3: F11, P6, U7 / D16): `PARSE_JSON_DEPTH`, the prescan
 * `nestedDeeperThan`, and `pyjson.parseJson` stopping at the same 512 the generated Python's
 * `parse_json` adapter stops at. The cross-runtime answers are in the `recall-queries`,
 * `shiftwork` and `updatecheck` suites; this file pins the TypeScript alone.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const { PARSE_JSON_DEPTH, nestedDeeperThan } = await import(new URL('jsondepth.js', dist));
const pyjson = await import(new URL('pyjson.js', dist));

const lists = (n) => '['.repeat(n) + ']'.repeat(n);
const objects = (n) => '{"a":'.repeat(n) + '1' + '}'.repeat(n);
const STACK = 'Maximum call stack size exceeded';

test('the one limit is 512', () => {
  assert.equal(PARSE_JSON_DEPTH, 512);
});

test('parseJson reads 512 levels and throws the stack RangeError at the 513th opener', () => {
  for (const nest of [lists, objects]) {
    assert.doesNotThrow(() => pyjson.parseJson(nest(512)));
    for (const n of [513, 1000, 1563, 9998]) {
      assert.throws(() => pyjson.parseJson(nest(n)), (e) => e instanceof RangeError && e.message === STACK);
    }
    // The count is restored after a throw: the next read starts at depth 0.
    assert.doesNotThrow(() => pyjson.parseJson(nest(512)));
  }
  // A text malformed before the 513th opener keeps its own refusal, as `_json_too_deep` does.
  assert.throws(() => pyjson.parseJson(`[1,,${lists(600)}]`), (e) => !(e instanceof RangeError));
});

test('the hand-written readers keep the host depth: parseJsonHostDepth and rawDecode read past 512', () => {
  assert.doesNotThrow(() => pyjson.parseJsonHostDepth(lists(1000)));
  assert.doesNotThrow(() => pyjson.rawDecode(lists(1000)));
  // and a bounded read after them is bounded again
  assert.throws(() => pyjson.parseJson(lists(513)), RangeError);
});

test('nestedDeeperThan counts brackets outside strings, escapes included', () => {
  assert.equal(nestedDeeperThan(lists(512), 512), false);
  assert.equal(nestedDeeperThan(lists(513), 512), true);
  assert.equal(nestedDeeperThan(objects(513), 512), true);
  assert.equal(nestedDeeperThan(`"${'['.repeat(2000)}"`, 512), false);
  assert.equal(nestedDeeperThan(`["\\"${'['.repeat(2000)}"]`, 512), false);
  assert.equal(nestedDeeperThan(`["\\\\"${'['.repeat(600)}`, 512), true);
  // well-formed or not: an unclosed run past the limit is past it
  assert.equal(nestedDeeperThan('['.repeat(513), 512), true);
  assert.equal(nestedDeeperThan('', 512), false);
});
