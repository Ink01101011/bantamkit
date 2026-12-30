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
  'checking this output against the schema takes more than 1600000 steps, so it was not checked; a schema whose ' +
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
  for (const keyword of ['allOf', 'anyOf', 'oneOf']) assert.equal(schemaError('"a"', doubling(40, keyword)), TOO_MANY);
  assert.equal(schemaError('1', doubling(40, 'anyOf')), null); // the first branch is enough
  const names = { items: { required: Array.from({ length: 20000 }, (_, i) => `r${i}`) } };
  assert.equal(schemaError(JSON.stringify(Array(100).fill({})), names), TOO_MANY);
  const row = { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'string' } } };
  const rows = JSON.stringify(Array(10000).fill({ a: 1, b: 'x' }));
  assert.equal(schemaError(rows, { $defs: { row }, items: { $ref: '#/$defs/row' } }), null);
});

/** A list of nodes, each of one of `count` kinds, which hold nodes in their turn. */
function kinds(count) {
  const $defs = { node: { anyOf: Array.from({ length: count }, (_, i) => ({ $ref: `#/$defs/k${i}` })) } };
  for (let i = 0; i < count; i += 1) {
    const children = { type: 'array', items: { $ref: '#/$defs/node' } };
    $defs[`k${i}`] = { type: 'object', properties: { type: { const: `K${i}` }, children }, required: ['type'], additionalProperties: false };
  }
  return { $defs, items: { $ref: '#/$defs/node' } };
}

test('both runtimes refuse at the same item', () => {
  // The two numbers stand in `test_contract_bounds.py` too: each engine spends the same.
  const nodes = Array.from({ length: 10786 }, (_, i) => ({ type: `K${i % 30}` }));
  assert.equal(schemaError(JSON.stringify(nodes.slice(0, 10785)), kinds(30)), null);
  assert.equal(schemaError(JSON.stringify(nodes), kinds(30)), TOO_MANY);
  const items = { allOf: [{ properties: { a: true } }], properties: { b: { uniqueItems: true } }, unevaluatedProperties: false };
  const rows = (n) => JSON.stringify(Array(n).fill({ a: 1, b: [1, 1, 'x'] }));
  assert.match(schemaError(rows(56266), { items }), /non-unique/);
  assert.equal(schemaError(rows(56267), { items }), TOO_MANY);
});

test('an honest recursive schema is checked, and a circle that is not entered is no circle', () => {
  let deep = { type: 'K7' };
  for (let i = 0; i < 4; i += 1) deep = { type: 'K7', children: [deep] };
  assert.equal(schemaError(JSON.stringify([deep]), kinds(8)), null);
  const whole = { $ref: '#/$defs/json' };
  const scalars = ['null', 'boolean', 'number', 'string'].map((type) => ({ type }));
  const json = { anyOf: [...scalars, { type: 'array', items: whole }, { type: 'object', additionalProperties: whole }] };
  const rows = Array.from({ length: 3000 }, (_, i) => ({ id: i, name: `n${i}`, tags: ['a', 'b'], ok: true }));
  assert.equal(schemaError(JSON.stringify(rows), { $defs: { json }, ...whole }), null);
  const inner = { type: 'object', properties: { inner: { $ref: '#/$defs/e' } }, required: ['inner'] };
  const e = { anyOf: [{ type: 'number' }, { type: 'string' }, { $ref: '#/$defs/paren' }] };
  const schema = { $defs: { e, paren: { anyOf: [inner, { $ref: '#/$defs/e' }] } }, items: { $ref: '#/$defs/e' } };
  assert.equal(schemaError(JSON.stringify(Array(100).fill([1, 'a', { inner: 1 }]).flat()), schema), null);
});

test('long texts are paid for by the character', () => {
  const long = 'n'.repeat(200_000);
  const twins = Array.from({ length: 5000 }, (_, i) => [i]);
  for (const [output, schema] of [
    [{ [long]: 1 }, { propertyNames: { allOf: Array(5000).fill({ maxLength: 1 }) } }],
    [Array(1000).fill({}), { items: { required: [long] } }],
    [Array(1000).fill(1), { items: { oneOf: [{ description: long }, {}] } }],
    [twins, { allOf: Array(1600).fill({ uniqueItems: true }) }],
  ]) {
    assert.equal(schemaError(JSON.stringify(output), schema), TOO_MANY);
  }
});

test('a circle keeps its sentence, and its other way out', () => {
  assert.match(schemaError('1', { $ref: '#' }), /^the schema refers back to itself/);
  assert.match(schemaError('1', { allOf: [{ $ref: '#' }, { $ref: '#' }] }), /^the schema refers back to itself/);
  assert.equal(schemaError('"a"', { anyOf: [{ type: 'string' }, { $ref: '#' }] }), null);
});

test('long names and numbers are paid for', () => {
  const numbers = `[${Array.from({ length: 50 }, (_, i) => String(10n ** 4000n + BigInt(i))).join(',')}]`;
  assert.equal(schemaError(numbers, { uniqueItems: true }), null);
  assert.equal(schemaError(numbers, { allOf: Array(10_000).fill({ uniqueItems: true }) }), TOO_MANY);
  const names = JSON.stringify(Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['n'.repeat(300_000) + i, 1])));
  assert.equal(schemaError(names, { additionalProperties: {} }), null);
  assert.equal(schemaError(names, { allOf: Array(1000).fill({ additionalProperties: {} }) }), TOO_MANY);
  const long = 'x'.repeat(100_000);
  assert.equal(schemaError('1', { allOf: Array(5000).fill({ $schema: `http://e/${long}` }) }), TOO_MANY);
  const t = { enum: [...'abcdefghijklmnopqrst'].map((c) => long + c) };
  assert.equal(schemaError(JSON.stringify(`${long}t`), { $defs: { t }, allOf: Array(15_000).fill({ $ref: '#/$defs/t' }) }), TOO_MANY);
});

test('a chain of references is no circle', () => {
  const $defs = { e: { enum: Array.from({ length: 10_000 }, (_, i) => i) }, c100: { allOf: Array(2000).fill({ $ref: '#/$defs/e' }) } };
  for (let i = 0; i < 100; i += 1) $defs[`c${i}`] = { $ref: `#/$defs/c${i + 1}` };
  assert.equal(schemaError('1', { $defs, $ref: '#/$defs/c0' }), TOO_MANY);
});

test('a circle of dear laps is still a circle, and a list of 506 links is followed', () => {
  for (const length of [30_000, 400_000]) {
    const dear = { enum: Array.from({ length }, (_, i) => i), $ref: '#' };
    assert.match(schemaError('1', dear), /^the schema refers back to itself/);
  }
  const node = { type: 'object', properties: { value: { type: 'integer' }, next: { $ref: '#/$defs/n' } }, required: ['value', 'next'] };
  let list = null;
  for (let i = 0; i < 506; i += 1) list = { value: i, next: list };
  assert.equal(schemaError(JSON.stringify(list), { $defs: { n: { anyOf: [{ type: 'null' }, node] } }, $ref: '#/$defs/n' }), null);
});

test('more errors than a call takes arguments are still errors', () => {
  const schema = { items: { type: 'object', properties: { a: { type: 'string' } } } };
  assert.match(schemaError(JSON.stringify(Array(140000).fill(1)), { items: { type: 'string' } }) ?? '', /is not of type 'string'/);
  assert.match(schemaError('[{"a":1}]', schema), /at '0\/a'/);
});

test('twins are found as Python finds them', () => {
  const unique = (items) => schemaError(items, { uniqueItems: true }) === null;
  for (const items of ['[1, true, "1", null]', '[[1], [true]]', '[9007199254740993, 9007199254740992.0]']) assert.ok(unique(items), items);
  for (const items of ['[1, {}, 1.0]', '[{"a": 1, "b": [2]}, {"b": [2.0], "a": 1}]', '[NaN, NaN]', '[0.0, -0.0]']) assert.ok(!unique(items), items);
  assert.throws(() => schemaError('1', { $schema: D4, enum: [1, true, '1', 1.5, 1.5] }), /enum must have unique items, got 1\.5 twice/);
});
