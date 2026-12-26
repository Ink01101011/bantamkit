/**
 * #316 J105-PT58: `pydifflib.ts` against outputs of CPython 3.12's `difflib`, pinned; and the text
 * measures and the manifest of `criticpoints.ts`, which stands on it.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  PerturbationError,
  defaultManifestPath,
  keywordPositions,
  loadManifest,
  normalizeWhitespace,
  spansASentenceBoundary,
  unifiedDiff,
  wordSet,
} from '../dist/criticpoints.js';
import { SequenceMatcher, unifiedDiffLines } from '../dist/pydifflib.js';

const opcodes = (a, b) => new SequenceMatcher(a, b).getOpcodes();
const numbered = (letter, count) => Array.from({ length: count }, (_, i) => `${letter}${i}`);

test('blocks, opcodes and hunks are difflib\'s', () => {
  const a = [...'abcdefghijklmnop'];
  const b = [...'abXdefghijklmopQ'];
  assert.deepEqual(new SequenceMatcher(a, b).getMatchingBlocks(), [[0, 0, 2], [3, 3, 10], [14, 13, 2], [16, 16, 0]]);
  assert.deepEqual(opcodes(a, b), [
    ['equal', 0, 2, 0, 2],
    ['replace', 2, 3, 2, 3],
    ['equal', 3, 13, 3, 13],
    ['delete', 13, 14, 13, 13],
    ['equal', 14, 16, 13, 15],
    ['insert', 16, 16, 15, 16],
  ]);
  assert.deepEqual(unifiedDiffLines(a, b, 'old', 'new', 1, ''), [
    '--- old', '+++ new', '@@ -2,3 +2,3 @@', ' b', '-c', '+X', ' d', '@@ -13,4 +13,4 @@', ' m', '-n', ' o', ' p', '+Q',
  ]);
});

test('an empty side, an equal pair and the default line end', () => {
  assert.deepEqual(unifiedDiffLines([], ['x', 'y'], 'old', 'new'), ['--- old\n', '+++ new\n', '@@ -0,0 +1,2 @@\n', '+x', '+y']);
  assert.deepEqual(unifiedDiffLines(['x'], [], 'old', 'new'), ['--- old\n', '+++ new\n', '@@ -1 +0,0 @@\n', '-x']);
  assert.deepEqual(unifiedDiffLines(['x'], ['x']), []);
  assert.deepEqual(unifiedDiffLines([], []), []);
});

test('of two longest matches the first in a is taken', () => {
  assert.deepEqual(unifiedDiffLines(['a', 'b', 'a', 'b'], ['b', 'a', 'b', 'a'], 'old', 'new', 0, ''), [
    '--- old', '+++ new', '@@ -0,0 +1 @@', '+b', '@@ -4 +4,0 @@', '-b',
  ]);
});

test('from 200 lines on a popular line is no anchor, but lengthens a match', () => {
  const x3 = ['x', 'x', 'x'];
  const sides = (size) => [[...x3, ...numbered('l', size - 6), ...x3], [...numbered('m', size - 6), ...x3, ...x3]];
  assert.deepEqual(opcodes(...sides(199)), [
    ['insert', 0, 0, 0, 193],
    ['equal', 0, 3, 193, 196],
    ['delete', 3, 196, 196, 196],
    ['equal', 196, 199, 196, 199],
  ]);
  assert.deepEqual(opcodes(...sides(200)), [['replace', 0, 200, 0, 200]]);
  assert.deepEqual(opcodes(['x', 'k', 'x'], [...numbered('m', 195), 'x', 'x', 'k', 'x', 'x']), [
    ['insert', 0, 0, 0, 196],
    ['equal', 0, 3, 196, 199],
    ['insert', 3, 3, 199, 200],
  ]);
});

test('a lost final newline is a diff, with git\'s marker', () => {
  assert.equal(unifiedDiff('a\nb\n', 'a\nb'), '--- base\n+++ point\n@@ -2 +2,2 @@\n b\n+\\ No newline at end of file');
  assert.equal(unifiedDiff('a\n', 'a\n'), '');
});

test('the text measures of the guards', () => {
  assert.equal(normalizeWhitespace('\x1c a\u2028\n b\ufeff '), 'a b\ufeff');
  assert.deepEqual([...wordSet('On-call, ON 9x \u212aey')].sort(), ['call', 'key', 'on', 'x']);
  assert.equal(spansASentenceBoundary(' One sentence. '), false);
  assert.equal(spansASentenceBoundary('One.\nTwo'), true);
  assert.equal(spansASentenceBoundary('v1.2 is one'), false);
  assert.deepEqual(keywordPositions('any even when, NOT any anyone'), [['NOT', 3], ['any', 0], ['any', 4], ['even when', 1]]);
});

test('the shipped manifest is read; a broken one is refused', () => {
  const shipped = loadManifest(null, 'task-completion');
  assert.equal(shipped.path, defaultManifestPath('task-completion'));
  assert.equal(shipped.rubric, 'task-completion');
  assert.equal(shipped.points[0].point_class, 'identity');
  assert.deepEqual([shipped.points[0].replacements, shipped.points[0].swap], [[], null]);

  const dir = mkdtempSync(join(tmpdir(), 'criticpoints-'));
  try {
    const file = join(dir, 'm.yaml');
    const refusal = (points) => {
      writeFileSync(file, `rubric: r\nrequirement_inventory: []\npoints:\n${points}`);
      try {
        loadManifest(file);
      } catch (e) {
        return e;
      }
      return null;
    };
    const point = '- id: a\n  class: order\n  rule: r\n  op: swap\n';
    assert.equal(refusal(point), null);
    const twice = refusal(point + point);
    assert.ok(twice instanceof PerturbationError);
    assert.equal(twice.message, `duplicate point ids in ${file}`);
    assert.equal(refusal('- id: a\n  class: [x]\n').message, "point 'a' has unknown class ['x']");
    assert.equal(refusal('- class: order\n').name, 'KeyError');
    assert.throws(() => loadManifest(join(dir, 'none.yaml')), /^PerturbationError: perturbation manifest not found: /);
    assert.throws(() => loadManifest(), /load_manifest needs a path or a rubric name/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
