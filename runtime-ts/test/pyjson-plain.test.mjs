/**
 * J103-D7: `parseJsonPlainHostDepth`, the asset loaders' one read, answers what
 * `plainValue(parseJsonHostDepth(s))` answers (the tagged read it replaced), value and error.
 * Its fast path is `JSON.parse` for a text that holds no 16-digit run, no int `-0` and nests at
 * most 256 deep; every other text takes the tagged read. Pinned over the texts each guard exists
 * for and seeded random JSON.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJsonHostDepth, parseJsonPlainHostDepth, plainValue } from '../dist/pyjson.js';

function answer(read, text) {
  try {
    return { ok: read(text) };
  } catch (error) {
    return { error: error.name, message: error.message };
  }
}

const tagged = (text) => plainValue(parseJsonHostDepth(text));

/** Strict comparison: -0 against 0, a BigInt against a number, own keys in order. */
function same(a, b) {
  if (typeof a !== typeof b) return false;
  if (typeof a === 'number') return Object.is(a, b);
  if (a === null || typeof a !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  return ka.every((k) => same(a[k], b[k]));
}

const EDGE = [
  '-0', '[-0]', '{"a": -0}', '[ -0 ]', '-0.0', '[1,-0e1]', '"x-0"', '0', '-1', '1.0', '1e400', '-1e-400',
  '9007199254740991', '9007199254740992', '9007199254740993', '123456789012345678901234567890',
  '0.1234567890123456789', '1234567890123456.0', '[1e999, -1e999]',
  '{"__proto__": 1}', '{"__proto__": {"x": 1}, "y": 2}', '{"a": 1, "a": 2, "b": 3}', '{"b": 1, "a": 2}',
  'NaN', 'Infinity', '-Infinity', '[NaN]', '﻿{}', '', ' ', '{', '[1,]', '{"a":1,}', '"\\ud800"',
  '" "', '"\t"', 'tru', 'true', 'null', '"é"', '{"k": "\\u0000"}', ' \n[1, 2]\r\t',
  `${'['.repeat(256)}${']'.repeat(256)}`,
  `${'['.repeat(257)}${']'.repeat(257)}`,
  `${'['.repeat(3000)}${']'.repeat(3000)}`,
  `${'{"a":'.repeat(300)}1${'}'.repeat(300)}`,
];

test('J103-D7: the plain read answers as the tagged read on every guard input', () => {
  for (const text of EDGE) {
    const got = answer(parseJsonPlainHostDepth, text);
    const want = answer(tagged, text);
    assert.ok(same(got, want), `${JSON.stringify(text).slice(0, 80)}: ${String(got.ok ?? got.message)}`);
  }
});

test('J103-D7: the plain read answers as the tagged read on seeded random JSON', () => {
  let seed = 1037;
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const atoms = ['0', '-0', '1', '-7', '0.5', '-0.0', '1e3', '2E-2', '12345678901234567', '"a"', '""', 'true', 'false', 'null', '"\\u00e9"'];
  const value = (depth) => {
    const pick = rnd(depth > 4 ? 1 : 3);
    if (pick === 0) return atoms[rnd(atoms.length)];
    const n = rnd(4);
    const items = [];
    for (let i = 0; i < n; i += 1) items.push(pick === 1 ? value(depth + 1) : `"${'kab'[rnd(3)]}": ${value(depth + 1)}`);
    return pick === 1 ? `[${items.join(', ')}]` : `{${items.join(', ')}}`;
  };
  for (let i = 0; i < 3000; i += 1) {
    const text = value(0);
    const got = answer(parseJsonPlainHostDepth, text);
    const want = answer(tagged, text);
    assert.ok(same(got, want), text);
  }
});
