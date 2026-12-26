/** `pyIntText`: `int(text)` as CPython answers it, and the two ports that read an integer with it. */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pyInt } from '../dist/contractseams.js';
import { pyIntText } from '../dist/pyint.js';
import { schemaFailure } from '../dist/pyjsonschema.js';
import { fromJs } from '../dist/pyjson.js';

const invalid = (shown) => `invalid literal for int() with base 10: ${shown}`;

test('digits, a sign, underscores and whitespace', () => {
  for (const [text, want] of [
    ['7', 7n], [' +1_000\n', 1000n], ['-0', 0n], ['\u0663', 3n], ['\u00851\u3000', 1n],
    ['', invalid("''")], ['1__0', invalid("'1__0'")], ['_1', invalid("'_1'")], ['1_', invalid("'1_'")],
    ['+-1', invalid("'+-1'")], ['1\x1c', invalid("'1\\x1c'")], ['\ufeff1', invalid("'\\ufeff1'")], ['\u00b2', invalid("'\u00b2'")],
  ]) assert.equal(pyIntText(text), want, JSON.stringify(text));
});

test('more than 4300 digits are refused, zeros in front included', () => {
  assert.equal(pyIntText('9'.repeat(4300)), BigInt('9'.repeat(4300)));
  for (const digit of ['0', '9']) {
    const says = 'Exceeds the limit (4300 digits) for integer string conversion: value has 4301 digits; use sys.set_int_max_str_digits() to increase the limit';
    assert.equal(pyIntText(digit.repeat(4301)), says);
    assert.throws(() => pyInt(digit.repeat(4301)), { message: says });
  }
});

test('the index of a $ref into an array is read the same way', () => {
  const failure = (index) => schemaFailure(fromJs('x'), fromJs({ allOf: [{ type: 'integer' }], $ref: `#/allOf/${index}` }), 2020);
  assert.ok(failure('0') !== null);
  assert.ok(failure('\u0660') !== null);
  assert.throws(() => failure('0%1C'), /invalid literal for int\(\) with base 10: '0\\x1c'/);
});
