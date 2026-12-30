/**
 * The text of a postings part of the index (`src/storage/rowparts.ts`) and the helpers beside it (`indexdoc.ts`): a
 * patched text is the text built whole from the same history, and a damaged one is refused.
 * `tests/python/test_storage_rowparts.py` compares the answers of Node and Python.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as hotindex from '../dist/storage/hotindex.js';
import * as indexdoc from '../dist/storage/indexdoc.js';
import { PostingTable } from '../dist/octopick.js';
import {
  CODE_DESCRIPTION, CODE_KEYWORDS, CODE_NAME, DamagedPart, freeRows, parseRun, patchPart, printed, runIn, tableOf,
  termRun, touchedParts,
} from '../dist/storage/rowparts.js';

/** A names column of 2,000 rows, none free. */
const NAMES = Array.from({ length: 2000 }, (_, i) => `n${i}`);

const { SHARDS, shardOf } = indexdoc;
const src = join(dirname(dirname(fileURLToPath(import.meta.url))), 'src');

function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p) => next() < p, below: (n) => Math.floor(next() * n) };
}

const ODD = [
  '__proto__', 'constructor', 'toString', '\0', 'a\0b', '\r', 'a\r', '1,1,1', ',', ' ', '\u2028', 'é', 'ไทย', 'ไท',
  '\u{1f600}', 'a\u{1f600}', '\u{20000}\u{20001}', '\ue000', '\ufffd', '\ufeff',
];
const WORDS = [...ODD, ...Array.from({ length: 60 }, (_, i) => `w${i}`), 'w', '0', '10', '9'];

/** The sixteen texts of an index, made whole from its rows; `order` holds the terms in the order they came. */
function whole(rows, order) {
  const bodies = Array.from({ length: SHARDS }, () => '');
  const ascending = [...rows.keys()].sort((a, b) => a - b);
  for (const term of order) {
    const run = [];
    for (const row of ascending) {
      const code = rows.get(row).get(term);
      if (code === undefined) continue;
      const n = run.length;
      if (n > 0 && run[n - 1] === code && run[n - 3] + run[n - 2] === row) run[n - 2] += 1;
      else run.push(row, 1, code);
    }
    bodies[shardOf(term)] += `${term}\t${run.join(',')}\n`;
  }
  return bodies.map(printed);
}

/** Bring `rows` and `order` after `changes`: a term without a row leaves, one that is new to this step comes last. */
function step(rows, order, changes) {
  const came = [];
  for (const { row, before, after } of changes) {
    if (after.size > 0) rows.set(row, after);
    else rows.delete(row);
    const moved = [...new Set([...before.keys(), ...after.keys()])].filter((t) => before.get(t) !== after.get(t));
    for (const t of moved.sort()) if (!order.includes(t) && !came.includes(t)) came.push(t);
  }
  const held = new Set([...rows.values()].flatMap((terms) => [...terms.keys()]));
  return [...order, ...came].filter((t) => held.has(t));
}

function someTerms(r) {
  const out = new Map();
  for (let n = 1 + r.below(12); n > 0; n -= 1) {
    const code = (1 + r.below(2)) * CODE_DESCRIPTION + r.below(2) * CODE_NAME + r.below(2) * CODE_KEYWORDS;
    out.set(WORDS[r.below(WORDS.length)], code);
  }
  return out;
}

function someChanges(r, rows) {
  const now = new Map(rows);
  const changes = [];
  for (let n = r.chance(0.7) ? 1 : 2 + r.below(5); n > 0; n -= 1) {
    const row = r.chance(0.9) ? r.below(24) : 1000 + r.below(3);
    const before = now.get(row) ?? new Map();
    let after = r.chance(0.3) ? new Map() : someTerms(r);
    if (r.chance(0.3)) after = new Map([...before, ...[...after].slice(0, 2)]);
    now.set(row, after);
    changes.push({ row, before, after });
  }
  return changes;
}

const patched = (texts, changes) => {
  const out = [...texts];
  for (const i of touchedParts(changes, shardOf)) out[i] = patchPart(out[i], changes, shardOf, i, NAMES);
  return out;
};

test('300 series of changes: the patched texts are the texts built whole', () => {
  let left = 0;
  let back = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = random(seed);
    const rows = new Map();
    const gone = new Set();
    let order = [];
    let texts = whole(rows, order);
    for (let n = 0; n < 15; n += 1) {
      const changes = someChanges(r, rows);
      const old = order;
      order = step(rows, order, changes);
      for (const t of old) if (!order.includes(t)) { gone.add(t); left += 1; }
      for (const t of order) if (gone.delete(t)) back += 1;
      texts = patched(texts, changes);
      assert.deepEqual(texts, whole(rows, order), `seed ${seed}, step ${n}`);
    }
  }
  assert.ok(left > 1000 && back > 1000, `the series let terms go (${left}) and come back (${back})`);
});

const one = (row, before, after) => [{ row, before: new Map(before), after: new Map(after) }];
const all = () => 3;
const body = (text) => text.slice(17);

test('a new term comes last, a term that lost its last row is gone', () => {
  let text = patchPart(printed(''), one(4, [], [['b', 1], ['a', 2]]), all, 3, NAMES);
  assert.equal(body(text), 'a\t4,1,2\nb\t4,1,1\n');
  text = patchPart(text, one(5, [], [['b', 1], ['Z', 7]]), all, 3, NAMES);
  assert.equal(body(text), 'a\t4,1,2\nb\t4,2,1\nZ\t5,1,7\n');
  text = patchPart(text, one(4, [['a', 2], ['b', 1]], []), all, 3, NAMES);
  assert.equal(body(text), 'b\t5,1,1\nZ\t5,1,7\n');
  text = patchPart(text, one(0, [], [['a', 1]]), all, 3, NAMES);
  assert.equal(body(text), 'b\t5,1,1\nZ\t5,1,7\na\t0,1,1\n');
  assert.equal(patchPart(text, one(5, [['b', 1], ['Z', 7]], []), all, 3, NAMES), printed('a\t0,1,1\n'));
  assert.equal(patchPart(text, one(9, [], [['c', 1]]), all, 2, NAMES), text, 'a term of another part');
});

test('a run is read out of a text as numbers', () => {
  const text = printed('ab\t0,1,2\nb\t4,2,1,9,1,17179869184\n');
  assert.equal(termRun(text, 'b'), '4,2,1,9,1,17179869184');
  assert.deepEqual(parseRun(termRun(text, 'b'), NAMES, []), [4, 2, 1, 9, 1, CODE_KEYWORDS]);
  for (const none of ['a', '', 'ab\t0', body(text).slice(0, 1), text.slice(0, 16)]) assert.equal(termRun(text, none), null);
  for (const bad of ['', '1', '1,1', '1,1,1,1', '1,1,', ',1,1', '1,,1', '01,1,1', '-1,1,1', '1.5,1,1', '1e2,1,1', '1, 1,1', '1,1,x', 'null,1,1', '[1],1,1', '1,1,1\r']) {
    assert.throws(() => parseRun(bad, NAMES, []), DamagedPart, JSON.stringify(bad));
  }
  assert.throws(() => termRun(text.slice(0, -1), 'b'), DamagedPart);
});

test('a run that is none of the rows there are is refused, read or patched', () => {
  const names = ['a', 'b', '', 'd', 'e', '', 'g'];
  const read = (run) => parseRun(run, names, freeRows(names));
  for (const [run, what] of [
    ['7,1,1', 'starts past the last row'], ['6,2,1', 'ends past it'], ['0,8,1', 'is longer than the rows'], ['0,1,1,9,1,1', 'its second is past it'],
    ['9007199254740993,1,1', 'no safe row'], ['0,9007199254740993,1', 'no safe count'], ['0,1,9007199254740992', 'no safe code'],
    [`${'9'.repeat(400)},1,1`, 'more than a number holds'], ['-1,1,1', 'starts below 0'], ['0,0,1', 'no row'], ['0,1,0', 'no code'],
    ['0,1,1,0,1,1', 'a row twice'], ['3,2,1,0,1,1', 'rows that do not ascend'], ['0,1,1,3,1', 'no triples'],
    ['2,1,1', 'a free row'], ['1,2,1', 'a free row at its end'], ['4,3,1', 'a free row inside'], ['0,1,1,3,1,1,5,1,1', 'a free row in its last'],
  ]) {
    assert.throws(() => read(run), DamagedPart, what);
    const text = printed(`a\t${run}\n`);
    assert.throws(() => patchPart(text, one(3, [], [['a', 1]]), all, 3, names), DamagedPart, `patched: ${what}`);
  }
  for (const run of ['0,2,1,3,2,1,6,1,1', '6,1,1', '0,1,1,1,1,2']) assert.equal(read(run).join(','), run);
  assert.deepEqual(parseRun('0,7,1', names.map((n) => n || 'x'), []), [0, 7, 1], 'every row, none free');
});

test('a free row is found in a run of any length, wherever it is', () => {
  // 200 triples: rows 2-4, 8-9, 13, 16-18, ...; what is between is free, or all but a few of it is not
  const run = [];
  for (let at = 2, i = 0; i < 200; i += 1, at += 5) run.push(at + (i % 3 === 1 ? 1 : 0), 3 - (i % 3), 1);
  const taken = new Set();
  for (let j = 0; j < run.length; j += 3) for (let k = 0; k < run[j + 1]; k += 1) taken.add(run[j] + k);
  const text = run.join(',');
  const rows = 1010;
  const column = (free) => Array.from({ length: rows }, (_, i) => (free.has(i) ? '' : `n${i}`));
  const others = Array.from({ length: rows }, (_, i) => i).filter((i) => !taken.has(i));
  for (const spare of [new Set(), new Set([0, 1, 7, rows - 1]), new Set(others)]) {
    const names = column(spare);
    assert.deepEqual(freeRows(names), [...spare]);
    assert.deepEqual(parseRun(text, names, freeRows(names)), run, `${spare.size} free rows, none in the run`);
    for (let row = 0; row < rows; row += 1) {
      const more = column(new Set([...spare, row]));
      const read = () => parseRun(text, more, freeRows(more));
      if (taken.has(row)) assert.throws(read, DamagedPart, `row ${row} beside ${spare.size}`);
      else assert.deepEqual(read(), run, `row ${row} beside ${spare.size}`);
    }
  }
});

test('only the terms of the changed rows are parsed', () => {
  const from = PostingTable.from;
  const seen = [];
  const text = printed(Array.from({ length: 500 }, (_, i) => `t${i}\t${i},1,1\n`).join(''));
  PostingTable.from = (entries) => {
    seen.push(...entries.map(([term]) => term));
    return from.call(PostingTable, entries);
  };
  try {
    patchPart(text, one(7, [['t7', 1]], [['t9', 1], ['new', 1]]), all, 3, NAMES);
  } finally {
    PostingTable.from = from;
  }
  assert.deepEqual(seen, ['t7', 't9']);
});

// Row 2 holds `b` and `c`; `a`, `d` and `e` are in lines the change does not touch.
const GOOD = 'a\t0,2,1\nb\t1,2,1,5,1,131073\nc\t2,1,3\nd\t4,1,1\ne\t0,1,1,3,2,2\n';
const CHANGE = one(2, [['b', 1], ['c', 3]], [['b', 2], ['f', 1]]);

test('a damaged text is refused, wherever the damage is', () => {
  const good = printed(GOOD);
  const refused = (text, what) => assert.throws(() => patchPart(text, CHANGE, all, 3, NAMES), DamagedPart, what);
  assert.equal(patchPart(good, CHANGE, all, 3, NAMES), printed('a\t0,2,1\nb\t1,1,1,2,1,2,5,1,131073\nd\t4,1,1\ne\t0,1,1,3,2,2\nf\t2,1,1\n'));
  for (let n = 0; n < good.length; n += 1) {
    refused(good.slice(0, n), `cut at ${n}`);
    refused(good.slice(0, n) + good.slice(n + 1), `without place ${n}`);
    for (const c of ['0', 'b', '\n', '\t', ',']) {
      if (good[n] !== c) refused(good.slice(0, n) + c + good.slice(n + 1), `${JSON.stringify(c)} at ${n}`);
    }
  }
  const lines = GOOD.split('\n').slice(0, -1);
  for (let i = 0; i < lines.length; i += 1) {
    const other = (...now) => `${good.slice(0, 17)}${[...lines.slice(0, i), ...now, ...lines.slice(i + 1)].join('\n')}\n`;
    refused(other(lines[i], lines[i]), 'a line twice');
    refused(other(), 'a line gone');
    refused(other(`${lines[i]}\r`), 'one CRLF');
    refused(other(lines[i], 'other\t0,1,1'), 'a term of another part');
  }
  refused(good.replaceAll('\n', '\r\n'), 'CRLF');
  refused(GOOD, 'no print');
  refused(`\ufeff${good}`, 'a mark before the print');
});

test('a line the print vouches for but no run can be is refused', () => {
  const runs = [
    '1,2', '1,2,x', '', '5,1,1,1,2,1', '1,2,1,2,1,1', '1,0,1', '1,2,0', '1,2,9007199254740992', `1,${'9'.repeat(400)},1`,
    `${'9'.repeat(5000)},1,1`, '0,1,1', '5,1,1', '1,2,1\r', '1,2,1,', '01,2,1', '1;2;1',
  ];
  for (const run of runs) {
    const text = printed(GOOD.replace('1,2,1,5,1,131073', run));
    assert.throws(() => patchPart(text, CHANGE, all, 3, NAMES), DamagedPart, run.slice(0, 40));
  }
  assert.throws(() => patchPart(printed(GOOD.slice(0, -1)), CHANGE, all, 3, NAMES), DamagedPart, 'no end of the last line');
});

test('a term no line can hold is refused before there is a text', () => {
  for (const term of ['', '\t', 'a\tb', '\n', 'a\nb', '\ud800', 'a\udc00', '\udc00\ud800', '\ud83d\ud83d\ude00']) {
    const said = { name: 'TypeError', message: 'invalid term' };
    assert.throws(() => patchPart(printed(''), one(0, [], [['a', 1], [term, 1]]), all, 3, NAMES), said, JSON.stringify(term));
    assert.throws(() => patchPart(printed('a\t0,1,1\nb\t0,1,1\n'), one(0, [[term, 1]], []), all, 3, NAMES), said);
  }
  for (const term of ODD) {
    const text = patchPart(printed('w\t1,1,1\n'), one(0, [], [[term, 5]]), all, 3, NAMES);
    assert.equal(text, printed(`w\t1,1,1\n${term}\t0,1,5\n`));
    assert.equal(termRun(Buffer.from(text, 'utf8').toString('utf8'), term), '0,1,5');
    assert.equal(patchPart(text, one(0, [[term, 5]], []), all, 3, NAMES), printed('w\t1,1,1\n'));
  }
});

test('the largest counts fit in a code', () => {
  const most = 32768;
  const code = most * CODE_DESCRIPTION + most * CODE_NAME + most * CODE_KEYWORDS;
  assert.ok(code < 2 ** 53);
  const text = patchPart(printed(''), one(0, [], [['a', code], ['b', most * CODE_KEYWORDS + 1]]), all, 3, NAMES);
  const got = parseRun(termRun(text, 'a'), NAMES, [])[2];
  assert.equal(got, code);
  assert.deepEqual([got % CODE_NAME, Math.floor(got / CODE_NAME) % (CODE_KEYWORDS / CODE_NAME), Math.floor(got / CODE_KEYWORDS)], [most, most, most]);
  assert.equal(termRun(text, 'b'), '0,1,562949953421313');
  for (const bad of [0, -1, 1.5, 2 ** 53, NaN]) {
    assert.throws(() => patchPart(printed(''), one(0, [], [['a', bad]]), all, 3, NAMES), DamagedPart, String(bad));
  }
});

test('hotindex.ts hands on the helpers of indexdoc.ts, which nothing leads back from', () => {
  for (const name of ['DUPLICATE', 'SHARDS', 'dumpIndex', 'sha16', 'shardOf']) assert.equal(hotindex[name], indexdoc[name], name);
  const reached = new Set();
  const walk = (file) => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const [, to] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)(?! type)[^;]*?\bfrom '(\.[^']+)\.js'/gm)) {
      walk(normalize(join(dirname(file), `${to}.ts`)));
    }
  };
  for (const file of ['indexdoc.ts', 'rowparts.ts']) walk(join(src, 'storage', file));
  const names = [...reached].map((file) => relative(src, file));
  assert.ok(names.includes('octopick.ts') && names.includes('pyjson.ts'));
  assert.deepEqual(names.filter((name) => /hotindex|memory.store/.test(name)), []);
});

test('a table of a part has the runs that a search for each term finds', () => {
  const text = printed([...WORDS, 'ab', 'b', 'ab'].map((t, i) => `${t}\t${i},1,1\n`).join(''));
  const table = tableOf(text);
  for (const t of [...WORDS, 'ab', 'b', 'absent', 'a', '1', text.slice(0, 16), '']) assert.equal(runIn(table, t), termRun(text, t), JSON.stringify(t));
  assert.equal(table[1].size, WORDS.length + 2);
  assert.equal(tableOf(printed(''))[1].size, 0);
  for (const bad of ['a\t0,1,1', 'a\t0,1,1\nb\n', 'a\t0,1,1\n\n', 'a\t0\t1\n']) assert.throws(() => tableOf(printed(bad)), DamagedPart, JSON.stringify(bad));
});

test('a row with many terms changes a part as many rows with one term each do', () => {
  const terms = (from, to, code) => Array.from({ length: to - from }, (_, i) => [`t${from + i}`, code]);
  const text = printed(terms(0, 300, 1).map(([t]) => `${t}\t0,2,1\n`).join(''));
  // Of the terms of row 1 100 leave, 50 change, 150 stay and 40 are new: in one step, and term by term.
  const after = [...terms(100, 150, 2), ...terms(150, 300, 1), ...terms(300, 340, 1)];
  let slow = text;
  for (const [t, code] of terms(0, 300, 1)) slow = patchPart(slow, one(1, [[t, code]], after.filter(([u]) => u === t)), all, 3, NAMES);
  for (const [t, code] of terms(300, 340, 1).sort(([a], [b]) => (a < b ? -1 : 1))) slow = patchPart(slow, one(1, [], [[t, code]]), all, 3, NAMES);
  assert.equal(patchPart(text, one(1, terms(0, 300, 1), after), all, 3, NAMES), slow);
});

test('a patch of many terms costs by the part, not by the term and the part', () => {
  const n = 60_000;
  const terms = (code) => Array.from({ length: n }, (_, i) => [`term${i}`, code]);
  const text = printed(terms(1).map(([t]) => `${t}\t0,1,1\n`).join(''));
  const start = Date.now();
  const got = patchPart(text, one(0, terms(1), terms(2)), all, 3, NAMES);
  assert.equal(got, printed(terms(1).map(([t]) => `${t}\t0,1,2\n`).join('')));
  assert.ok(Date.now() - start < 10_000, `${Date.now() - start} ms`);
});
