/**
 * The store on the index of rows (`src/storage/hotindex.ts` over `rowindex.ts`): a recall, a lookup and a save answer as
 * the files do, whatever rows were freed; the files of a 1.0.0 index are left alone; a place that cannot be written costs
 * no wait. `tests/python/test_storage_switch.py` has the Python fronts.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { NativeStore } from '../dist/memory/native.js';
import { MemoryStore, allNames, inNameOrder, pickHits, poolOf, poolWithout, pooledRanking } from '../dist/memory/store.js';
import { HotIndex, sha16 } from '../dist/storage/hotindex.js';
import { indexLines } from '../dist/storage/tiers.js';

const scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'switch-')));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

const OPTIONS = { today: () => '2026-12-01', now: () => '2026-12-01T00:00:00Z', indexBudget: 1e6 };
let made = 0;

/** A store whose index is in `where`. */
function open(root, where) {
  const before = process.env.BANTAMKIT_INDEX_DIR;
  process.env.BANTAMKIT_INDEX_DIR = where;
  try {
    const store = new MemoryStore(root, OPTIONS);
    store.index();
    return store;
  } finally {
    process.env.BANTAMKIT_INDEX_DIR = before;
  }
}

function bed() {
  const root = join(scratch, `s${(made += 1)}`);
  fs.mkdirSync(join(root, 'facts'), { recursive: true });
  const where = join(root, 'index');
  const put = (file, text) => {
    fs.writeFileSync(join(root, 'new'), text);
    fs.renameSync(join(root, 'new'), join(root, 'facts', file));
  };
  const add = (name, description, type = 'project', keywords = '') => put(`${name}.md`, `---\nname: ${name === '' ? '""' : name}\ndescription: ${description}\ntype: ${type}\nkeywords: [${keywords}]\n---\nbody ${name}\n`);
  return { root, where, put, add, drop: (name) => fs.rmSync(join(root, 'facts', `${name}.md`)), open: () => open(root, where) };
}

/** Rows freed and used again: names in no order, equal texts so that ties are many. */
function worn() {
  const b = bed();
  for (let i = 0; i < 20; i += 1) b.add(`n${String(i).padStart(2, '0')}`, `alpha w${i % 3}`, i % 2 ? 'user' : 'project');
  const store = b.open();
  store.index().refresh();
  for (const n of ['n01', 'n04', 'n05', 'n11']) b.drop(n);
  store.index().refresh();
  b.add('zz', 'alpha w1');
  b.add('a0', 'STALE alpha w2', 'odd');
  assert.equal(store.index().refresh(), 'patched');
  const names = store.index().cols().name;
  assert.ok(names.includes('') && names.indexOf('zz') < names.indexOf('n19'), 'a free row, and rows in no order');
  return { ...b, store };
}

const ranked = (pool, q, usage = new Map()) => [...pooledRanking([pool], q, 0, () => usage)].map(([, row]) => pool.names[row]);

/** A name before the others came last: no row is free, and the order is gone all the same. */
function mixed() {
  const b = bed();
  for (let i = 1; i < 9; i += 1) b.add(`n${i}`, 'alpha', 'user', i % 3 ? '' : 'w1, w2');
  const store = b.open();
  assert.equal(store.pool(['alpha']).rowOf, null, 'just built, the rows stand in name order');
  b.add('a0', 'alpha', 'user', 'alpha');
  b.add('n10', 'alpha w1', 'user');
  assert.equal(store.index().refresh(), 'patched');
  assert.deepEqual(store.index().cols().name.slice(8), ['a0', 'n10']);
  return { ...b, store };
}

/** The rows as a whole build leaves them, in name order: the pool has no `rowOf`. */
function built() {
  const b = worn();
  b.store.index().invalidate();
  fs.rmSync(b.where, { recursive: true });
  b.store.index().refresh();
  assert.equal(b.store.pool(['alpha']).rowOf, null);
  return b;
}

for (const [what, make] of [['free rows', worn], ['names in no order', mixed], ['just built', built]]) test(`a pool of the index ranks as a pool of the files, ${what}: ties, usage, names`, () => {
  const { store } = make();
  for (const q of [['alpha'], ['w1', 'alpha'], ['w2'], ['absent']]) {
    const got = store.pool(q);
    assert.equal(got.indexed, true);
    const want = poolOf(store.candidates(), q, true);
    assert.deepEqual([got.n, got.total, [...got.df]], [want.n, want.total, [...want.df]]);
    assert.deepEqual([...allNames(got)].sort(), [...allNames(want)].sort());
    for (const usage of [new Map(), new Map([['n07', 3], ['zz', 2], ['gone', 9], ['', 9]])]) {
      assert.deepEqual(ranked(got, q, usage), ranked(want, q, usage), `${q} ${usage.size}`);
    }
  }
  const rowOf = store.pool(['alpha']).rowOf ?? (() => undefined);
  assert.deepEqual([rowOf('absent'), rowOf('')], [undefined, undefined]);
});

test('layers of every kind tie as layers of the files: order known, names alone, rows in name order', () => {
  const [one, two, three] = [worn().store, mixed().store, built().store];
  const q = ['alpha'];
  const out = new Set(['n02', 'n3']);
  const index = [one.pool(q), two.pool(q), three.pool(q), poolWithout(one.pool(q), out), poolWithout(two.pool(q), out)];
  const files = [one, two, three, one, two].map((s, i) => poolOf(s.candidates().filter((f) => i < 3 || !out.has(f.name)), q, true));
  assert.deepEqual(index.map((p) => [(p.rowOf ?? null) !== null, (p.order ?? null) !== null]), [[true, true], [true, true], [false, false], [true, false], [true, false]]);
  const names = (pools, usage) => [...pooledRanking(pools, q, 0, () => usage)].map(([layer, row]) => [layer, pools[layer].names[row]]);
  for (const pick of [[0], [0, 1], [0, 2, 1], [3, 0], [2, 4, 0], [0, 1, 2, 3, 4]]) {
    for (const usage of [new Map(), new Map([['n07', 3], ['n4', 1], ['a0', 2]])]) {
      assert.deepEqual(names(pick.map((i) => index[i]), usage), names(pick.map((i) => files[i]), usage), `${pick}`);
    }
  }
});

test('the name order is made once for a head, and a term asked again gives the same runs', () => {
  const b = mixed();
  const q = ['alpha', 'w1', 'absent'];
  const first = b.store.pool(q);
  const { order } = first;
  assert.equal(order.kept, null);
  const plain = ({ rowOf, order: _, ...pool }) => pool;
  const want = plain(inNameOrder({ ...first, order: null }));
  assert.deepEqual(want.names, [...want.names].sort());
  assert.deepEqual(plain(inNameOrder(first)), want);
  const next = b.store.pool(['w1', 'alpha', 'absent']);
  assert.equal(next.order, order);
  assert.deepEqual(plain(inNameOrder(next)).segs.get('alpha'), want.segs.get('alpha'));
  assert.deepEqual(plain(inNameOrder(b.store.pool(q))), want);
  // One fact changed in its row: the names are the same, the head is not.
  b.add('n4', 'w1 w1 more', 'project');
  const after = b.store.pool(q);
  assert.deepEqual(after.names, first.names);
  assert.notEqual(after.order, order);
  assert.deepEqual(plain(inNameOrder(after)), plain(inNameOrder({ ...after, order: null })));
  assert.notDeepEqual(plain(inNameOrder(after)), want);
});

test('a pool reads on in its own head while the index goes on', () => {
  const b = worn();
  const pool = b.store.pool(['alpha']);
  const want = ranked(pool, ['alpha'], new Map([['n07', 3]]));
  b.drop('n07');
  b.drop('n00');
  b.add('new1', 'alpha');
  b.add('new2', 'alpha');
  b.store.index().refresh();
  assert.notDeepEqual(b.store.index().cols().name, pool.names);
  assert.deepEqual(ranked(pool, ['alpha'], new Map([['n07', 3]])), want);
  // A hit whose file is gone hands the layer to the files.
  const hits = pickHits([b.store], [pool], ['alpha'], 50, 0, () => new Map(), () => poolOf(b.store.candidates(), ['alpha']));
  assert.deepEqual(hits.map(([, f]) => f.name).sort(), b.store.candidates().map((f) => f.name).sort());
});

test('a lookup asks the index for the file, a miss parses nothing', () => {
  const b = worn();
  b.put('other-file.md', '---\nname: named\ndescription: alpha\ntype: user\n---\nhere\n');
  assert.equal(b.store.lookup('named', false).body.trim(), 'here');
  assert.equal(b.store.lookup('n04', false), null);
  b.store.candidates = () => assert.fail('the files were read');
  assert.equal(b.store.lookup('absent', false), null);
});

test('while a document has no name the files answer, and after it the index again', () => {
  const b = worn();
  const without = b.store.recall('alpha', 50, false).map((f) => f.name);
  b.add('', 'alpha');
  const pool = b.store.pool(['alpha']);
  assert.deepEqual([pool.indexed, pool.n, pool.rowOf ?? null], [false, 19, null]);
  assert.deepEqual(b.store.recall('alpha', 50, false).map((f) => f.name), ['', ...without].sort((x, y) => without.indexOf(x) - without.indexOf(y)));
  assert.equal(b.store.lookup('', false).name, '');
  assert.equal(b.store.lookup('n00', false).name, 'n00');
  b.drop('');
  assert.equal(b.store.pool(['alpha']).indexed, true);
  assert.deepEqual(b.store.recall('alpha', 50, false).map((f) => f.name), without);
});

test('the native layer answers from rows too, the shadowed names out', () => {
  const dir = join(scratch, 'native');
  fs.mkdirSync(dir);
  const put = (name) => fs.writeFileSync(join(dir, `${name}.md`), `---\nname: ${name}\ndescription: alpha\nmetadata:\n  type: user\n---\nbody\n`);
  for (const n of ['b', 'c', 'd']) put(n);
  const store = new NativeStore(dir);
  store.pool(['alpha']);
  fs.rmSync(join(dir, 'b.md'));
  store.pool(['alpha']);
  put('a');
  const pool = store.pool(['alpha'], undefined, new Set(['c']));
  assert.deepEqual([pool.indexed, pool.n, [...allNames(pool)].sort(), ranked(pool, ['alpha'])], [true, 2, ['a', 'd'], ['a', 'd']]);
  assert.equal(store.lookup('d').name, 'd');
  assert.equal(store.lookup('b'), null);
});

test('the files of a 1.0.0 index are neither read, changed nor removed', () => {
  const b = bed();
  for (let i = 0; i < 5; i += 1) b.add(`f${i}`, `alpha w${i}`);
  fs.mkdirSync(b.where);
  const old = [`${sha16(b.root)}.json`];
  for (let i = 0; i < 16; i += 1) for (const family of ['postings', 'words']) old.push(`${sha16(b.root)}.${family}-${String(i).padStart(2, '0')}.json`);
  for (const f of old) {
    fs.writeFileSync(join(b.where, f), `what 1.0.0 wrote in ${f}`);
    fs.utimesSync(join(b.where, f), 1_700_000_000, 1_700_000_000);
  }
  const state = () => old.map((f) => [fs.readFileSync(join(b.where, f), 'utf8'), fs.statSync(join(b.where, f)).mtimeMs, fs.statSync(join(b.where, f)).ino]);
  const before = state();
  const first = b.open();
  assert.equal(first.recall('alpha', 9, false).length, 5);
  assert.equal(first.index().rows.builds, 1);
  const second = b.open();
  assert.equal(second.index().refresh(), 'fresh');
  assert.equal(second.recall('alpha', 9, false).length, 5);
  assert.equal(second.index().rows.builds, 0);
  second.save('user', 'more', 'alpha more', 'body', [], []);
  assert.deepEqual([second.index().rows.builds, second.index().rows.patches], [0, 1]);
  assert.deepEqual(state(), before);
  const mine = fs.readdirSync(b.where).filter((f) => !old.includes(f)).sort();
  assert.deepEqual(mine, second.index().paths().map((p) => p.slice(b.where.length + 1)).sort());
});

test('a save makes no index where there is none', () => {
  const b = bed();
  b.open().save('user', 'one', 'alpha', 'body', [], []);
  assert.equal(fs.existsSync(b.where), false);
});

/** What a user gets of a save, a recall, a lookup and another save. */
function session(store) {
  const out = [store.recall('alpha', 9, false).map((f) => f.name)];
  out.push(store.save('user', 'more', 'alpha zeta', 'body', [], []).status);
  out.push(store.recall('zeta alpha', 9, false).map((f) => [f.name, f.body]));
  out.push(store.save('user', 'again', 'alpha eta', 'body', [], []).status, store.archive('f1') !== undefined, store.lookup('again', false).body);
  out.push(store.recall('alpha', 9, false).map((f) => f.name));
  return out;
}

// platform-checked: a mode refuses nobody on Windows, and nothing to root.
const modes = process.platform !== 'win32' && process.getuid() !== 0;
const facts = (b) => {
  for (let i = 0; i < 4; i += 1) b.add(`f${i}`, `alpha w${i}`);
  return b;
};
/** `session` of a store like that, under half the time one lock is waited for. */
function unwaited(b, store, what) {
  const start = performance.now();
  const got = session(store);
  const took = performance.now() - start;
  assert.ok(took < 1000, `${what}: ${took} ms`);
  const good = facts(bed());
  assert.deepEqual(got, session(good.open()), what);
}

test('an index folder that cannot be made: the same answers, and no wait for a lock', () => {
  const b = facts(bed());
  fs.writeFileSync(join(b.root, 'file'), '');
  const store = open(b.root, join(b.root, 'file', 'index'));
  unwaited(b, store, 'a file in the way');
  assert.deepEqual([store.index().persisted, store.index().exists()], [false, true]);
});

test('an index folder that refuses to be written: the same answers, and no wait', { skip: !modes }, () => {
  for (const held of [false, true]) {
    const b = facts(bed());
    fs.mkdirSync(b.where);
    if (held) b.open().index().refresh();
    const before = fs.readdirSync(b.where);
    fs.chmodSync(b.where, 0o555);
    try {
      const store = b.open();
      unwaited(b, store, `an index there: ${held}`);
      assert.equal(store.index().persisted, false);
      assert.deepEqual(fs.readdirSync(b.where), before);
    } finally {
      fs.chmodSync(b.where, 0o755);
    }
    assert.equal(b.open().recall('alpha', 9, false).length, 5, 'the old head left there is caught up with');
  }
});

test('a store on a read-only folder is indexed and read without a wait', { skip: !modes }, () => {
  const b = facts(bed());
  fs.chmodSync(join(b.root, 'facts'), 0o555);
  try {
    const start = performance.now();
    const store = open(b.root, join(scratch, `apart${made}`));
    assert.deepEqual(store.recall('alpha', 9, false).map((f) => f.name), ['f0', 'f1', 'f2', 'f3']);
    assert.equal(store.lookup('f2', false).name, 'f2');
    assert.equal(store.index().persisted, true);
    assert.ok(performance.now() - start < 1000);
  } finally {
    fs.chmodSync(join(b.root, 'facts'), 0o755);
  }
});

test('the status line counts the head and every part', () => {
  const b = bed();
  for (let i = 0; i < 130; i += 1) b.add(`f${i}`, `alpha w${i}`);
  const store = b.open();
  const memory = { layers: [['project', store, true]] };
  const [line] = indexLines(memory);
  const files = fs.readdirSync(b.where);
  assert.equal(files.length, 1 + 16 + 2);
  const bytes = files.reduce((sum, f) => sum + fs.statSync(join(b.where, f)).size, 0);
  assert.equal(line, `index facts project: 130 docs, ${bytes} bytes, persisted`);
});

test('the public reads of the index: what they say, and in which order', () => {
  const { store } = worn();
  const index = store.index();
  const names = store.candidates().map((f) => f.name).sort();
  assert.deepEqual([...index.docs().keys()], names, 'by name');
  assert.deepEqual([...index.docsUnchecked().keys()], names);
  assert.deepEqual(index.query(['w1', 'absent']).get('w1').map(([n]) => n), names.filter((n) => index.doc(n).description.includes('w1')));
  assert.deepEqual([...index.query(['w1', 'absent']).keys()], ['w1']);
  assert.deepEqual(index.queryWords(['alpha']).get('alpha'), names);
  const [row, count] = index.segments(['w2']).get('w2');
  assert.ok(count >= 1 && index.doc(index.cols().name[row]).description.includes('w2'));
  assert.deepEqual([index.docCount(), index.fileOf('a0'), index.fileOf('n01')], [18, 'a0.md', null]);
  assert.match(index.shardPath('postings', 3), /\.v6\.p3$/);
  assert.throws(() => index.shardPath('words', 3), /no such family/);
  assert.throws(() => index.refresh('slow'), /unknown refresh mode/);
  assert.throws(() => new HotIndex(scratch, 'other', scratch), /unknown index kind/);
  const print = index.headPrint();
  index.invalidate();
  assert.equal(index.headPrint(), print, 'read again from the disk');
});
