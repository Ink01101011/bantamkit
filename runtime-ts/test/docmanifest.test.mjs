/**
 * `docmanifest.ts` (#316 J105-PT52) over the reader's own `Document`; the Python side is
 * `runtime-py/tests/test_docmanifest_port.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { documentManifest } from '../dist/contract.js';
import { documentNoRows, manifestEntries, packageEntries, renderManifest } from '../dist/docmanifest.js';
import { Document, Omission, Part } from '../dist/docread.js';

const MEDIA = new Omission('media', 2, 70, [], 'image/png');
const BLANK = new Omission('blank-rows', 3, 0, ['A'], 'x');
const MEDIA_DICT = { subject: 'media', count: 2, size: 70, where: [], what: 'image/png', facts: {} };
const BLANK_DICT = { subject: 'blank-rows', count: 3, size: 0, where: ['A'], what: 'x', facts: {} };
const book = new Document('xlsx', [new Part('S', 0, ['h', 'x'], [BLANK]), new Part('Empty', 1, [])], [MEDIA]);
const plain = new Document('docx', [new Part('body', 0, ['p'])]);

const ENTRIES = [
  { document: 'a', kind: 'xlsx', index: 0, part: 'S', row_count: 2, rows: ['h', 'x'], omissions: [BLANK_DICT] },
  { document: 'a', kind: 'xlsx', index: 1, part: 'Empty', row_count: 0, rows: [], omissions: [] },
];

test('one entry a part, and one a document that has omissions of its own', () => {
  assert.deepEqual(manifestEntries('a', book), ENTRIES);
  assert.deepEqual(packageEntries('a', book), [{ document: 'a', omissions: [MEDIA_DICT] }]);
  assert.deepEqual(packageEntries('b', plain), []);
});

test('renderManifest is documentManifest over the entries of every document, in order', () => {
  const pairs = new Map([['a', book], ['b', plain]]);
  assert.equal(
    renderManifest(pairs),
    documentManifest([...ENTRIES, ...manifestEntries('b', plain)], [{ document: 'a', omissions: [MEDIA_DICT] }]),
  );
  assert.equal(renderManifest([]), documentManifest([]));
});

test('a part with no rows is refused as such', () => {
  assert.equal(documentNoRows('Empty', '/d/a.xlsx'), 'error: "Empty" in /d/a.xlsx has no rows');
});
