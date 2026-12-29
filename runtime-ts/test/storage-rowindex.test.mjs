/**
 * The index of rows: its head (`src/storage/indexhead.ts`), its parts and its reads (`rowindex.ts`), against the index
 * in use on the same files. `tests/python/test_storage_rowindex.py` compares Node and Python.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cmpCodepoint } from '../dist/pysem.js';
import { tokens } from '../dist/memory/store.js';
import { HotIndex } from '../dist/storage/hotindex.js';
import { SHARDS, shardOf } from '../dist/storage/indexdoc.js';
import { BLOCK, headOf } from '../dist/storage/indexhead.js';
import { RowIndex } from '../dist/storage/rowindex.js';
import { DamagedPart, printed } from '../dist/storage/rowparts.js';

const scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'rowindex-')));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { chance: (p) => next() < p, below, of: (list) => list[below(list.length)] };
}

const WORDS = [
  'alpha', 'beta', 'gamma', 'delta', 'release', 'index', '__proto__', 'constructor', 'was', 'old', '10', '9', 'ไทย', 'ค้นหา', 'é', 'Straße',
  '\u{1f600}', '\u{20000}x', '\ue000', '日本語', "it's", 'a-b', 'runtime-ts/src/cli.ts',
];
const HEADS = ['', 'was ', 'superseded: ', 'old ', 'no longer '];

/** A folder of fact files, some of them no fact, without a name, or with a name another file has. */
function store(root, seed, kind) {
  const r = random(seed);
  const dir = kind === 'facts' ? join(root, 'facts') : root;
  fs.mkdirSync(dir, { recursive: true });
  const some = (n) => Array.from({ length: r.below(n) }, () => r.of(WORDS)).join(' ');
  for (let i = r.below(seed % 20 === 0 ? 300 : 30); i > 0; i -= 1) {
    const stem = r.of(['f', 'g', '10', 'ไทย', '\ue000', '\u{1f600}']) + i;
    const kinds = { name: stem, description: JSON.stringify(r.of(HEADS) + some(9)), type: r.of(['project', 'user', 'feedback', 'odd']) };
    if (r.chance(0.05)) kinds.name = 'f1';
    if (r.chance(0.03)) kinds.name = r.of(['7', '""', '"a name"', '__proto__']);
    if (r.chance(0.4)) kinds.keywords = JSON.stringify(some(5).split(' ').filter(Boolean));
    if (r.chance(0.2)) kinds.tags = '[t1, t2]';
    if (r.chance(0.2)) kinds.links = '[f1]';
    if (r.chance(0.03)) delete kinds.type;
    const front = Object.entries(kinds).map(([k, v]) => `${k}: ${v}\n`).join('');
    fs.writeFileSync(join(dir, `${stem}.md`), r.chance(0.03) ? 'no fact\n' : `---\n${front}---\n${some(9)} [[f2]]\n`);
  }
  return root;
}

const plain = (v) => (v instanceof Map ? [...v].map(([k, x]) => [k, x]).sort((a, b) => (a[0] < b[0] ? -1 : 1)) : v);
const QUERY = [...WORDS.map((w) => w.toLowerCase()), 'ไท', 'f1', 'absent', ''];

/** Every read both indexes have. */
function reads(index) {
  const names = [...index.names().keys()].sort();
  return {
    names, doc: [...names, 'absent'].map((n) => index.doc(n)), all: plain(index.docs()),
    fileOf: [...names, 'absent'].map((n) => index.fileOf(n)), lens: [...names, 'absent'].map((n) => index.lens(n)),
    skipped: plain(index.skipped), loose: index.loose, df: plain(index.df()), avgdl: index.avgdl(), lensTotal: index.lensTotal(),
    docCount: index.docCount(), postings: plain(index.postings()), queryWords: plain(index.queryWords(QUERY, tokens)),
  };
}

function stamps(hot, docs) {
  const { dir_mtime_ns } = JSON.parse(hot.headPrint());
  const skipped = new Map([...hot.skipped].map(([file, why]) => [file, [why, '1700000000000000001', 5]]));
  return { docs, rest: { dir_mtime_ns, full_at: '2026-12-01T00:00:00Z', loose: hot.loose, skipped } };
}

const write = (stem, texts) => {
  for (const [key, text] of texts) fs.writeFileSync(`${stem}.${key}`, text);
};

test('200 random stores answer as the index in use does, held and read from disk', () => {
  let apart = 0;
  let skipped = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const kind = seed % 4 === 0 ? 'native' : 'facts';
    const root = store(join(scratch, `s${seed}`), seed, kind);
    const hot = new HotIndex(root, kind, scratch, join(root, 'index'));
    const { docs, rest } = stamps(hot, [...hot.docs().values()]);
    const want = reads(hot);
    apart += want.names.includes('') ? 1 : 0;
    skipped += want.skipped.length;
    const r = random(seed);
    for (let i = docs.length - 1; i > 0; i -= 1) {
      const j = r.below(i + 1);
      [docs[i], docs[j]] = [docs[j], docs[i]];
    }
    const stem = join(root, 'index', 'rows.v6');
    const held = new RowIndex(stem, kind, hot.real);
    const texts = held.build(docs, rest);
    assert.equal(texts.at(-1)[0], 'head');
    write(stem, texts);
    const read = new RowIndex(stem, kind, hot.real);
    assert.equal(read.load(), true, `seed ${seed}`);
    for (const index of [held, read]) {
      assert.deepEqual(reads(index), want, `seed ${seed}`);
      assert.equal(index.headPrint(), held.headPrint());
      assert.deepEqual([...index.docs().keys()], [...want.names].sort(cmpCodepoint));
      const view = index.view(QUERY);
      const cols = hot.cols();
      const rowed = docs.filter((d) => d.name !== '').map((d) => d.name);
      assert.deepEqual(view.cols.name, rowed, 'rows in the order given');
      assert.deepEqual([view.live, view.total], [docs.length, hot.lensTotal()]);
      for (const [id, name] of cols.name.entries()) {
        const row = view.rowOf(name);
        assert.equal(row, rowed.indexOf(name));
        if (name === '') continue;
        const col = (c, at) => [c.file[at], c.length[at], c.types[c.type[at]], c.stale.includes(at)];
        assert.deepEqual(col(view.cols, row), col(cols, id), name);
      }
      const without = want.postings.map(([t, rows]) => [t, rows.filter(([name]) => name !== '')]).filter(([t, rows]) => rows.length > 0 && QUERY.includes(t));
      assert.deepEqual([...view.runs.keys()].sort(), without.map(([t]) => t).sort());
      for (const [t, rows] of without) {
        const run = view.runs.get(t);
        const found = [];
        for (let j = 0; j < run.length; j += 3) for (let k = 0; k < run[j + 1]; k += 1) found.push(rowed[run[j] + k]);
        assert.deepEqual(found.sort(), [...new Set(rows.map(([name]) => name))].sort());
      }
    }
  }
  assert.ok(apart > 5 && skipped > 50, `stores with a document apart (${apart}), files skipped (${skipped})`);
});

const doc = (i) => ({
  file: i === 3 ? 'other.md' : `n${i}.md`, name: `n${i}`, description: `${i % 5 === 0 ? 'was ' : ''}w${i % 4} é common`, type: i % 2 ? 'user' : 'project',
  keywords: ['kw', `k${i % 3}`], links: ['n1'], tags: [], refs: ['a/b.ts'], mtime_ns: `17000000000000000${10 + i}`, size: 100 + i,
});
const REST = { dir_mtime_ns: '1700000000000000099', full_at: '2026-12-01T00:00:00Z', loose: ['n3.md'], skipped: new Map([['bad.md', ['no fact', '1700000000000000001', 5]]]) };
const TWELVE = Array.from({ length: 12 }, (_, i) => doc(i));
const place = (name) => join(fs.mkdtempSync(join(scratch, `${name}-`)), 'x.v6');
const fresh = (stem) => new RowIndex(stem, 'facts', '/src');

/** `bytes` with the one at `at` as another of its class, and as a newline. */
function changed(bytes, at) {
  const c = bytes[at];
  const turned = c >= 48 && c <= 57 ? 48 + ((c - 45) % 10) : c >= 97 && c <= 122 ? 97 + ((c - 92) % 26) : c === 120 ? 121 : 120;
  return [turned, 10].filter((b) => b !== c).map((b) => Buffer.concat([bytes.subarray(0, at), Buffer.from([b]), bytes.subarray(at + 1)]));
}

test('one byte changed at every place of the head: there is no head', () => {
  const stem = place('head');
  write(stem, fresh(stem).build(TWELVE, REST));
  const good = fs.readFileSync(`${stem}.head`);
  assert.equal(fresh(stem).load(), true);
  let tried = 0;
  for (let at = 0; at < good.length; at += 1) {
    for (const bytes of changed(good, at)) {
      fs.writeFileSync(`${stem}.head`, bytes);
      const index = fresh(stem);
      assert.equal(index.load(), false, `place ${at}`);
      assert.throws(() => index.view(['w1']), DamagedPart);
      tried += 1;
    }
  }
  for (let n = 0; n < good.length; n += 1) assert.equal(headOf(good.toString().slice(0, n), 'facts', '/src'), null);
  assert.equal(headOf(good.toString().replaceAll('\n', '\r\n'), 'facts', '/src'), null);
  fs.rmSync(`${stem}.head`);
  assert.equal(fresh(stem).load(), false);
  assert.ok(tried > 1500, String(tried));
});

test('one byte changed at every place of a part: the reads that need it say so', () => {
  const stem = place('part');
  const texts = new Map(fresh(stem).build(TWELVE, REST));
  write(stem, texts);
  const at = shardOf('common');
  const asks = {
    [`p${at}`]: [(x) => plain(x.view(['common']).runs), (x) => plain(x.df()), (x) => plain(x.postings())],
    d0: [(x) => plain(x.docs()), (x) => x.doc('n7'), (x) => x.lens('n7'), (x) => plain(x.queryWords(['w1'], tokens))],
  };
  const other = new Map(fresh(stem).build(TWELVE.map((d) => ({ ...d, description: 'common common' })), REST));
  for (const [key, calls] of Object.entries(asks)) {
    const file = `${stem}.${key}`;
    const good = Buffer.from(texts.get(key));
    const refused = (what) => {
      for (const call of calls) {
        const index = fresh(stem);
        assert.equal(index.load(), true);
        assert.throws(() => call(index), (e) => e instanceof DamagedPart && e.message === key, `${key}: ${what}`);
      }
    };
    for (let n = 0; n < good.length; n += 1) {
      for (const bytes of changed(good, n)) {
        fs.writeFileSync(file, bytes);
        refused(`place ${n}`);
      }
    }
    for (const [what, text] of [['empty', ''], ['cut', good.subarray(0, -1)], ['not UTF-8', Buffer.concat([good, Buffer.from([0xff])])], ['CRLF', good.toString().replaceAll('\n', '\r\n')], ['of another head', other.get(key)]]) {
      fs.writeFileSync(file, text);
      refused(what);
    }
    fs.rmSync(file);
    refused('missing');
    const index = fresh(stem);
    index.load();
    assert.equal(index.fileOf('n3'), 'other.md', 'a read that needs no part');
    fs.writeFileSync(file, good);
    for (const call of calls) assert.doesNotThrow(() => call(index), 'after the file is right again');
  }
});

test('a head with the right print but not the shape written is no head', () => {
  const stem = place('shape');
  const lines = fresh(stem).build(TWELVE, REST).at(-1)[1].split('\n').slice(1, -1);
  const head = (now) => printed(`${now.join('\n')}\n`);
  const ok = (now) => headOf(head(now), 'facts', '/src') !== null;
  assert.ok(ok(lines));
  const rest = JSON.parse(lines[0]);
  for (const [key, values] of Object.entries({
    version: [5, '6', null], kind: ['native', 1], source: ['/other', null], boost: [[2, 1], [2, 1, 3], null], full_at: [1, null],
    loose: [null, 'x'], lens_total: [[1, 2], null], posts: [[], rest.posts.slice(1), null], blocks: [[], [...rest.blocks, 'x'], null],
    types: ['user', null], stale: [{}, null], skipped: [null],
  })) {
    for (const value of [...values, undefined]) {
      assert.equal(ok([JSON.stringify({ ...rest, [key]: value }), ...lines.slice(1)]), false, `${key} = ${JSON.stringify(value)}`);
    }
  }
  for (let i = 1; i < 5; i += 1) {
    const column = JSON.parse(lines[i]);
    for (const value of [column.slice(1), [...column, column[0]], [], {}, null, 'x'.repeat(12), { length: 12 }]) {
      assert.equal(ok(lines.map((l, k) => (k === i ? JSON.stringify(value) : l))), false, `line ${i}: ${JSON.stringify(value)}`);
    }
  }
  assert.equal(ok(lines.slice(0, 4)), false);
  assert.equal(ok([...lines, '[]']), false);
  assert.equal(ok(['{', ...lines.slice(1)]), false);
  assert.equal(headOf(printed(lines.join('\n')), 'facts', '/src'), null, 'no newline at the end');
});

test('a view reads on in the head it was given', () => {
  const index = fresh('/none');
  index.build(TWELVE, REST);
  const [used, unused] = [index.view(['common']), index.view(['common'])];
  assert.equal(used.rowOf('n2'), 2);
  index.build([...TWELVE].reverse().slice(0, 11), REST);
  for (const view of [used, unused]) {
    assert.deepEqual([view.rowOf('n2'), view.rowOf('n0'), view.rowOf('absent'), view.rowOf('')], [2, 0, undefined, undefined]);
    assert.deepEqual([view.cols.name[2], view.live, view.runs.get('common')], ['n2', 12, [0, 12, 1]]);
  }
  assert.equal(index.view([]).rowOf('n2'), 9);
});

test('the document without a name stands apart, and a memo of the documents knows it', () => {
  const stem = place('apart');
  const nameless = { ...doc(20), file: 'x.md', name: '', description: 'first alone' };
  const index = fresh(stem);
  const texts = index.build([...TWELVE, nameless], REST);
  assert.equal(index.docs().get('').description, 'first alone');
  const next = index.build([...TWELVE, { ...nameless, description: 'second alone' }], REST);
  assert.deepEqual(next.slice(0, -1), texts.slice(0, -1), 'no part holds it');
  assert.equal(index.docs().get('').description, 'second alone');
  write(stem, next);
  const read = fresh(stem);
  assert.equal(read.load(), true);
  assert.deepEqual([read.doc('').description, read.fileOf(''), read.docCount(), read.names().get('')], ['second alone', 'x.md', 13, -1]);
  assert.deepEqual(read.postings().get('second'), [['', 'description', 1]]);
  assert.deepEqual(plain(read.skipped), [['bad.md', 'no fact']]);
  assert.deepEqual(headOf(next.at(-1)[1], 'facts', '/src').skipped.get('x.md'), [null, nameless.mtime_ns, nameless.size]);
});

test('documents lie in parts of 128 rows', () => {
  for (const n of [0, 1, BLOCK, BLOCK + 1, 3 * BLOCK]) {
    const stem = place('blocks');
    const docs = Array.from({ length: n }, (_, i) => doc(i));
    const texts = fresh(stem).build(docs, REST);
    assert.deepEqual(texts.map(([key]) => key), [
      ...Array.from({ length: SHARDS }, (_, i) => `p${i}`), ...Array.from({ length: Math.ceil(n / BLOCK) }, (_, i) => `d${i}`), 'head',
    ]);
    write(stem, texts);
    const index = fresh(stem);
    assert.equal(index.load(), true);
    assert.deepEqual([index.docCount(), index.docs().size], [n, n]);
    for (const i of [0, BLOCK - 1, BLOCK, n - 1]) if (i >= 0 && i < n) assert.deepEqual(index.doc(`n${i}`), docs[i]);
  }
});

test('nothing leads from the new files to the index in use or the store', () => {
  const src = join(dirname(dirname(fileURLToPath(import.meta.url))), 'src');
  const reached = new Set();
  const walk = (file) => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const [, to] of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)(?! type)[^;]*?\bfrom '(\.[^']+)\.js'/gm)) walk(normalize(join(dirname(file), `${to}.ts`)));
  };
  walk(join(src, 'storage', 'rowindex.ts'));
  const names = [...reached].map((file) => relative(src, file));
  assert.ok(names.includes('storage/indexhead.ts') && names.includes('storage/rowparts.ts'));
  assert.deepEqual(names.filter((name) => /hotindex|memory.store/.test(name)), []);
});

test('the lock is taken wherever something can be written, and only there', () => {
  const seen = [];
  const at = (stem) => new RowIndex(stem, 'facts', '/src', {
    listing: () => {
      seen.push(fs.existsSync(`${stem}.head.lock`));
      return [];
    },
    parse: () => 'no fact',
    dirMtime: () => null,
  });
  /** One whole build: was the lock there, where the head is, and that nobody waited. */
  const one = (stem) => {
    seen.length = 0;
    const index = at(stem);
    assert.equal(index.where(), 'nowhere');
    const start = performance.now();
    index.refresh();
    assert.ok(performance.now() - start < 1000, 'no wait');
    return [...seen, index.where()];
  };
  const free = join(scratch, 'lock', 'made', 'x.v6');
  assert.deepEqual(one(free), [true, 'disk']);
  assert.equal(fs.existsSync(`${free}.head.lock`), false);
  fs.writeFileSync(join(scratch, 'lock', 'file'), '');
  assert.deepEqual(one(join(scratch, 'lock', 'file', 'x.v6')), [false, 'memory'], 'a folder that cannot be made');
  // platform-checked: a mode refuses nobody on Windows, and nothing to root.
  if (process.platform === 'win32' || process.getuid() === 0) return;
  const shut = join(scratch, 'lock', 'shut');
  fs.mkdirSync(shut, { mode: 0o555 });
  assert.deepEqual(one(join(shut, 'x.v6')), [false, 'memory'], 'a folder that refuses the lock file');
});

test('a view of many terms is the views of each, new and asked again', () => {
  const docs = Array.from({ length: 40 }, (_, i) => ({ ...doc(i), file: `n${i}.md`, keywords: Array.from({ length: 30 }, (__, k) => `k${i % 7}x${k}`) }));
  const terms = [...new Set(docs.flatMap((d) => d.keywords)), 'common', 'n5', 'absent', ...Array.from({ length: 400 }, (_, i) => `none${i}`)];
  const index = fresh(place('many'));
  index.build(docs, REST);
  const single = fresh(place('each'));
  single.build(docs, REST);
  const each = terms.flatMap((t) => [...single.view([t]).runs]);
  assert.equal(each.length, 212);
  for (const _ of [1, 2]) assert.deepEqual([...index.view(terms).runs], each);
  const half = fresh(place('half'));
  half.build(docs, REST);
  half.view(terms.slice(0, 60));
  assert.deepEqual([...half.view(terms).runs], each, 'some of them held');
  // Another index under the same object: what was held of the old one is not asked.
  const other = docs.slice(1).map((d, i) => ({ ...d, keywords: [...d.keywords, `new${i}`] }));
  half.build(other, REST);
  single.build(other, REST);
  const wanted = [...terms, ...Array.from({ length: 39 }, (_, i) => `new${i}`)];
  assert.deepEqual([...half.view(wanted).runs], wanted.flatMap((t) => [...single.view([t]).runs]));
});

test('a query of many words costs by the store and by the query, not by both at once', () => {
  const docs = Array.from({ length: 200 }, (_, i) => ({ ...doc(i), file: `n${i}.md`, keywords: Array.from({ length: 1500 }, (__, k) => `f${i}k${k}`) }));
  const index = fresh(place('long'));
  index.build(docs, REST);
  const start = Date.now();
  const got = index.view([...Array.from({ length: 150_000 }, (_, i) => `z${i}`), 'f7k7']);
  assert.deepEqual([...got.runs.keys()], ['f7k7']);
  assert.ok(Date.now() - start < 8_000, `${Date.now() - start} ms`);
});
