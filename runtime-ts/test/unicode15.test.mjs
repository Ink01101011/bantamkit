/**
 * Which characters `repr()` prints and which a group name takes, over every scalar value: CPython
 * 3.12's answers (Unicode 15.0), whatever Unicode this Node carries. The literals are the count and
 * the sha256 of the code points, joined with commas, for which CPython 3.12.13 answers yes.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const { pyRepr } = await import(new URL('pysem.js', dist));
const { translatePyPattern } = await import(new URL('pyjsonschema.js', dist));

const PRINTABLE = [148998, '10b5f46bedb61a928deb0a2c72a82666908bbc58a8346a78201cf7f45c5fb747'];
const STARTS = [136323, '5906d63259918d7c15ec242720913e45823d48ea25f721432112dce2f32cd599'];
const CONTINUES = [139463, 'c86806109d9a9301b20dfc04366a1340adc92b732db16f08589ae7e51a64ad27'];

function held(answer) {
  const found = [];
  for (let cp = 0; cp < 0x110000; cp += 1) {
    if ((cp < 0xd800 || cp > 0xdfff) && answer(String.fromCodePoint(cp))) found.push(cp);
  }
  return [found.length, createHash('sha256').update(found.join(',')).digest('hex')];
}
const isGroupName = (name) => {
  try {
    translatePyPattern(`(?P<${name}>x)`);
    return true;
  } catch {
    return false;
  }
};

test('repr prints the characters of str.isprintable()', () => {
  // The quote is printable, and `repr` escapes none of it here: a lone `'` is quoted with `"`.
  assert.deepEqual(held((ch) => ch === '\\' || pyRepr(ch).slice(1, -1) === ch), PRINTABLE);
  assert.equal(pyRepr('a\u{1c89}\u{1fae9}\u{2ebf0}é\ud800'), "'a\\u1c89\\U0001fae9\\U0002ebf0é\\ud800'");
});

test('a group is named by the characters of str.isidentifier()', () => {
  // `>` ends the name, so `(?P<a>>x)` names `a`.
  assert.deepEqual(held((ch) => ch !== '>' && isGroupName(ch)), STARTS);
  assert.deepEqual(held((ch) => ch !== '>' && isGroupName(`a${ch}`)), CONTINUES);
  assert.throws(() => translatePyPattern('(?P<\u{1c89}>x)'), { message: "bad character in group name '\\u1c89'" });
});
