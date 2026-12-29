/**
 * What a caller's schema may make the validator do: open no address, take no more than a counted
 * number of steps, and mean by a keyword only what its dialect does. `test_contract_bounds.py` pins the
 * same sentences on Python.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { schemaError } = await import(new URL('../dist/contract.js', import.meta.url));

const TOO_MANY =
  'checking this output against the schema takes more than 250000 steps, so it was not checked; a schema whose ' +
  '$ref or anyOf branches multiply does that: flatten it, or check a smaller output';
const D4 = 'http://json-schema.org/draft-04/schema#';

function doubling(levels, keyword = 'allOf') {
  const defs = { d0: { type: 'integer' } };
  for (let i = 1; i <= levels; i += 1) defs[`d${i}`] = { [keyword]: [{ $ref: `#/$defs/d${i - 1}` }, { $ref: `#/$defs/d${i - 1}` }] };
  return { $defs: defs, $ref: `#/$defs/d${levels}` };
}

test('a word that every object inherits is a keyword of no dialect', () => {
  const words = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__defineGetter__', 'isPrototypeOf', 'toLocaleString'];
  for (const word of words) {
    assert.equal(schemaError('1', { [word]: 1 }), null, word);
    assert.match(schemaError('1', { not: { [word]: 1 } }), /should not be valid under/, word);
  }
  assert.equal(schemaError('1', JSON.parse('{"__proto__": 1}')), null);
});

test('a reference that leaves the schema is refused wherever it stands', () => {
  for (const address of ['http://127.0.0.1:1/x.json', 'file:///x.json', 'x.json']) {
    assert.equal(
      schemaError('1', { custom: { k: { $ref: address } }, $ref: '#/custom/k' }),
      `the reference "${address}" cannot be resolved: only references into this schema ("#", "#/..." and "#name") are supported`,
    );
  }
  assert.equal(schemaError('{"$ref":"http://x/"}', { const: { $ref: 'http://x/' }, default: { $ref: 'http://x/' } }), null);
});

test('a check that multiplies is refused by count, and an honest one is made', () => {
  assert.equal(schemaError('1', doubling(10)), null);
  for (const keyword of ['allOf', 'anyOf', 'oneOf']) assert.equal(schemaError('1', doubling(40, keyword)), TOO_MANY);
  let again = { type: 'object' };
  for (let i = 0; i < 25; i += 1) again = { allOf: [again], unevaluatedProperties: false };
  assert.equal(schemaError('{"a":1}', again), TOO_MANY);
  const names = { items: { required: Array.from({ length: 20000 }, (_, i) => `r${i}`) } };
  assert.equal(schemaError(JSON.stringify(Array(100).fill({})), names), TOO_MANY);
  const row = { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'string' } } };
  const rows = JSON.stringify(Array(10000).fill({ a: 1, b: 'x' }));
  assert.equal(schemaError(rows, { $defs: { row }, items: { $ref: '#/$defs/row' } }), null);
});

test('reading one target under many names counts', () => {
  const wide = { properties: Object.fromEntries(Array.from({ length: 4000 }, (_, i) => [`p${i}`, { type: 'integer' }])) };
  const spell = (i) => [...'target'].map((c, n) => ((i >> n) & 1 ? `%${c.charCodeAt(0).toString(16)}` : c)).join('');
  const refs = Array.from({ length: 64 }, (_, i) => ({ $ref: `#/custom/${spell(i)}` }));
  assert.equal(schemaError('{}', { custom: { target: wide }, allOf: refs.slice(0, 8) }), null);
  assert.equal(schemaError('{}', { custom: { target: wide }, allOf: refs }), TOO_MANY);
});

test('a circle keeps its sentence, and its other way out', () => {
  assert.match(schemaError('1', { $ref: '#' }), /^the schema refers back to itself/);
  assert.match(schemaError('1', { allOf: [{ $ref: '#' }, { $ref: '#' }] }), /^the schema refers back to itself/);
  assert.equal(schemaError('"a"', { anyOf: [{ type: 'string' }, { $ref: '#' }] }), null);
});

test('more errors than a call takes arguments are still errors', () => {
  const schema = { items: { type: 'object', properties: { a: { type: 'string' } } } };
  assert.match(schemaError(JSON.stringify(Array(150000).fill(1)), { items: { type: 'string' } }) ?? '', /is not of type 'string'/);
  assert.match(schemaError('[{"a":1}]', schema), /at '0\/a'/);
});

test('twins are found as Python finds them', () => {
  const unique = (items) => schemaError(items, { uniqueItems: true }) === null;
  for (const items of ['[1, true, "1", null]', '[[1], [true]]', '[9007199254740993, 9007199254740992.0]']) assert.ok(unique(items), items);
  for (const items of ['[1, {}, 1.0]', '[{"a": 1, "b": [2]}, {"b": [2.0], "a": 1}]', '[NaN, NaN]', '[0.0, -0.0]']) assert.ok(!unique(items), items);
  assert.throws(() => schemaError('1', { $schema: D4, enum: [1, true, '1', 1.5, 1.5] }), /enum must have unique items, got 1\.5 twice/);
});
