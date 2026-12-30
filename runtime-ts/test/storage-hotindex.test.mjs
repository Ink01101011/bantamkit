/**
 * HotIndex (#204, Task 2): the same tests as runtime-py/tests/test_storage_hotindex.py.
 * `storage-index` conformance compares the two runtimes byte for byte.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { docTerms } from '../dist/memory/retrieval.js';
import { FULL_REFRESH_EVERY_S, HotIndex, INDEX_VERSION, SHARDS, dumpIndex, sha16, shardOf } from '../dist/storage/index.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hotindex-')));

function fact(d, name, desc, { kw = null, body = 'b', links = null } = {}) {
  const kwl = (kw ?? []).map((k) => `- ${k}\n`).join('');
  fs.mkdirSync(path.join(d, 'facts'), { recursive: true });
  const ls = links && links.length ? `[${links.map((l) => `'${l}'`).join(', ')}]` : '[]';
  fs.writeFileSync(
    path.join(d, 'facts', `${name}.md`),
    `---\nname: ${name}\ndescription: ${desc}\ntype: project\ncreated: '2026-10-15'\nlast_recalled: null\n` +
      `links: ${ls}\n` +
      (kw ? `keywords:\n${kwl}` : '') +
      `---\n\n${body}\n`,
    'utf8',
  );
}

const hiOf = (t, mode = 'fast') => {
  const hi = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
  hi.refresh(mode);
  return hi;
};

// Format 6: `<sha16>.v6.head`, `.p<0..15>` and `.d<n>`; every file opens with, or holds, the print of the rest.
const printed = (body) => `${createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 16)}\n${body}`;
const stemOf = (hi) => hi.path.slice(0, -'.head'.length);
const headLines = (hi) => fs.readFileSync(hi.path, 'utf8').split('\n');
/** The head with its second line's object changed by `edit`, printed anew. */
const headWith = (hi, edit) => {
  const lines = headLines(hi);
  const v = JSON.parse(lines[1]);
  edit(v);
  lines[1] = dumpIndex(v);
  return printed(lines.slice(1).join('\n'));
};
const readIndex = (hi) => JSON.parse(headLines(hi)[1]);
const editIndex = (hi, key, value) => fs.writeFileSync(hi.path, headWith(hi, (v) => (v[key] = value)), 'utf8');
/** The files of `hi`'s index on disk, by the key after the stem. */
const keys = (hi) => {
  const dir = path.dirname(hi.path);
  const own = `${path.basename(stemOf(hi))}.`;
  return fs.readdirSync(dir).filter((n) => n.startsWith(own)).map((n) => n.slice(own.length)).sort();
};
const WHOLE = ['head', 'd0', ...Array.from({ length: SHARDS }, (_, i) => `p${i}`)].sort();
function frozen(fn) {
  const now = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    return fn();
  } finally {
    Date.now = now;
  }
}

test('build then fast is fresh', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'release tag', { kw: ['ปล่อย'] });
  const hi = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
  assert.equal(hi.refresh('fast'), 'rebuilt');
  assert.equal(hi.refresh('fast'), 'fresh');
  assert.deepEqual(hi.docs().get('a').keywords, ['ปล่อย']);
  assert.ok(hi.postings().has('ปล'));
});

test('new file via rename is seen by fast', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  const hi = hiOf(t);
  fact(path.join(t, 's'), 'b', 'y');
  assert.ok(['patched', 'rebuilt'].includes(hi.refresh('fast')));
  assert.ok(hi.docs().has('b'));
});

test('in-place edit missed by fast, caught by full', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'old words');
  const dir = path.join(t, 's', 'facts');
  // Whole seconds: Node's utimes cannot restore a nanosecond mtime exactly.
  fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
  const hi = hiOf(t, 'full');
  const p = path.join(dir, 'a.md');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('old words', 'new words'), 'utf8');
  // an editor that writes in place: the directory mtime does not move
  fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
  assert.equal(hi.refresh('fast'), 'fresh');
  assert.ok(hi.postings().has('old'));
  assert.equal(hi.refresh('full'), 'patched');
  assert.ok(hi.postings().has('new') && !hi.postings().has('old'));
});

test('corrupt index is rebuilt', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  const hi = hiOf(t);
  fs.writeFileSync(hi.path, '{not json', 'utf8');
  assert.equal(hi.refresh('fast'), 'rebuilt');
  assert.ok(hi.docs().has('a'));
});

test('wiki links are indexed', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x', { body: 'see [[release-lessons]] and [[b]]', links: ['c'] });
  const hi = hiOf(t);
  assert.deepEqual(hi.docs().get('a').links, ['c', 'release-lessons', 'b']);
});

test('native source is never written', () => {
  const t = tmp();
  const n = path.join(t, 'native');
  fs.mkdirSync(n);
  fs.writeFileSync(path.join(n, 'MEMORY.md'), '- [x](x.md)\n');
  fs.writeFileSync(path.join(n, 'x.md'), '---\nname: x\ndescription: d\nmetadata:\n  type: feedback\n---\n\nb\n');
  const snap = () => Object.fromEntries(fs.readdirSync(n).map((f) => [f, fs.readFileSync(path.join(n, f), 'hex')]));
  const before = snap();
  const hi = new HotIndex(n, 'native', path.join(t, 'home'));
  hi.refresh('full');
  assert.deepEqual(snap(), before);
  assert.equal(hi.docs().get('x').type, 'feedback');
});

// ------------------------------------------------------------------- beyond the plan's six

test('index lives under home named by the source realpath', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  fs.symlinkSync(path.join(t, 's'), path.join(t, 'link'), 'dir');
  const hi = new HotIndex(path.join(t, 'link'), 'facts', path.join(t, 'home'));
  hi.refresh('fast');
  assert.equal(hi.path, path.join(t, 'home', '.bantamkit', 'index', `${sha16(path.join(t, 's'))}.v6.head`));
  assert.ok(!fs.existsSync(path.join(t, 's', '.bantamkit')) && hi.persisted);
});

test('the files are a printed head and printed parts, the same bytes for the same store', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'b', 'beta ไทย', { kw: ['k'] });
  fact(path.join(t, 's'), 'a', 'alpha');
  const hi = frozen(() => hiOf(t));
  const raw = fs.readFileSync(hi.path, 'utf8');
  const lines = raw.split('\n');
  assert.ok(lines.length === 7 && lines[6] === '', 'six lines, each with its newline');
  assert.equal(raw, printed(lines.slice(1).join('\n')));
  const v = readIndex(hi);
  assert.equal(lines[1], dumpIndex(v));
  assert.deepEqual(Object.keys(v), [
    'apart', 'blocks', 'boost', 'dir_mtime_ns', 'full_at', 'kind', 'lens_total', 'loose', 'posts', 'skipped', 'source',
    'stale', 'types', 'version',
  ]);
  assert.equal(v.version, INDEX_VERSION);
  assert.equal(v.kind, 'facts');
  assert.equal(v.source, fs.realpathSync(path.join(t, 's')));
  // by row: name, file ('' for `<name>.md`), length, type
  assert.deepEqual(lines.slice(2, 6).map((l) => JSON.parse(l)), [['a', 'b'], ['', ''], hi.cols().length, [0, 0]]);
  assert.deepEqual(v.types, ['project']);
  assert.deepEqual(keys(hi), WHOLE);
  const text = (key) => fs.readFileSync(`${stemOf(hi)}.${key}`, 'utf8');
  for (const [key, print] of [...v.posts.map((p, i) => [`p${i}`, p]), ['d0', v.blocks[0]]]) {
    assert.equal(text(key), printed(text(key).slice(17)), key);
    assert.equal(text(key).slice(0, 16), print, key);
  }
  // a term's line stands in the part its hash names
  assert.ok(text(`p${shardOf('alpha')}`).includes('\nalpha\t0,1,1\n'));
  // the mtime is written exactly, as a decimal string: it is past 2**53
  const [, stats, ...rows] = text('d0').split('\n');
  const st = fs.statSync(path.join(t, 's', 'facts', 'a.md'), { bigint: true });
  assert.deepEqual(JSON.parse(stats).slice(0, 2), [st.mtimeNs.toString(), Number(st.size)]);
  assert.deepEqual(rows.slice(0, 2).map((l) => JSON.parse(l).slice(0, 2)), [['a.md', 'a'], ['b.md', 'b']]);
  const again = frozen(() => {
    const other = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home2'));
    other.refresh('fast');
    return other;
  });
  for (const key of WHOLE) assert.equal(fs.readFileSync(`${stemOf(again)}.${key}`, 'utf8'), text(key), key);
});

test('a patch rewrites the parts it changes and leaves the others alone', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'alpha');
  const hi = hiOf(t);
  const inodes = () => Object.fromEntries(keys(hi).map((k) => [k, fs.statSync(`${stemOf(hi)}.${k}`).ino]));
  const before = inodes();
  fact(path.join(t, 's'), 'b', 'beta');
  assert.equal(hi.refresh('fast'), 'patched');
  const after = inodes();
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]).sort();
  const parts = new Set(['b', 'beta'].map((term) => `p${shardOf(term)}`));
  assert.deepEqual(changed, ['d0', 'head', ...parts].sort());
  const v = readIndex(hi);
  for (const [key, print] of [...v.posts.map((p, i) => [`p${i}`, p]), ['d0', v.blocks[0]]]) {
    assert.equal(fs.readFileSync(`${stemOf(hi)}.${key}`, 'utf8').slice(0, 16), print, key);
  }
});

test('df, avgdl and postings follow FIELD_BOOST', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'tag tag');
  fact(path.join(t, 's'), 'b', 'tag', { kw: ['zz'] });
  const hi = hiOf(t);
  assert.equal(hi.avgdl(), 4.5);
  assert.equal(hi.df().get('tag'), 2);
  assert.equal(hi.df().get('zz'), 1);
  assert.deepEqual(hi.postings().get('tag'), [
    ['a', 'description', 2],
    ['b', 'description', 1],
  ]);
  assert.deepEqual(hi.postings().get('zz'), [['b', 'keywords', 1]]);
});

test('gone file is dropped', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  fact(path.join(t, 's'), 'b', 'y');
  const hi = hiOf(t);
  fs.unlinkSync(path.join(t, 's', 'facts', 'b.md'));
  assert.equal(hi.refresh('fast'), 'patched');
  assert.deepEqual([...hi.docs().keys()], ['a']);
  assert.ok(!hi.postings().has('y'));
});

test("unparsable file is skipped with the store's sentence", () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  fs.writeFileSync(path.join(t, 's', 'facts', 'bad.md'), '---\nname: bad\n---\n\nb\n', 'utf8');
  const hi = hiOf(t);
  assert.deepEqual(Object.fromEntries(hi.skipped), { 'bad.md': "malformed fact file bad.md: 'description'" });
  assert.deepEqual([...hi.docs().keys()], ['a']);
});

test('a duplicate name keeps the first file and hands over when it goes', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'first');
  const a = path.join(t, 's', 'facts', 'a.md');
  fs.writeFileSync(path.join(t, 's', 'facts', 'z.md'), fs.readFileSync(a, 'utf8').replace('first', 'second'), 'utf8');
  const hi = hiOf(t);
  assert.equal(hi.docs().get('a').file, 'a.md');
  assert.deepEqual(Object.fromEntries(hi.skipped), { 'z.md': "duplicate name 'a': a.md holds it" });
  fs.unlinkSync(a);
  hi.refresh('fast');
  assert.equal(hi.docs().get('a').file, 'z.md');
  assert.equal(hi.skipped.size, 0);
});

test('version mismatch and another source rebuild', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  const hi = hiOf(t);
  for (const [key, value] of [
    ['version', INDEX_VERSION + 1],
    ['source', '/elsewhere'],
    ['kind', 'native'],
  ]) {
    editIndex(hi, key, value);
    assert.equal(hi.refresh('fast'), 'rebuilt', key);
  }
});

test('an expired full_at makes fast behave as full', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'old words');
  const dir = path.join(t, 's', 'facts');
  fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
  const hi = hiOf(t, 'full');
  const p = path.join(dir, 'a.md');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('old words', 'new words'), 'utf8');
  fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
  editIndex(hi, 'full_at', '2000-01-01T00:00:00Z');
  assert.equal(FULL_REFRESH_EVERY_S, 600);
  assert.equal(hi.refresh('fast'), 'patched');
  assert.ok(hi.postings().has('new'));
});

test('an unwritable index dir keeps the answer in memory', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  fs.mkdirSync(path.join(t, 'home', '.bantamkit'), { recursive: true });
  fs.writeFileSync(path.join(t, 'home', '.bantamkit', 'index'), 'a file, not a dir');
  const hi = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
  assert.equal(hi.refresh('fast'), 'rebuilt');
  assert.equal(hi.persisted, false);
  assert.ok(hi.docs().has('a'));
});

test('native tags, links, and MEMORY.md excluded', () => {
  const t = tmp();
  const n = path.join(t, 'native');
  fs.mkdirSync(n);
  fs.writeFileSync(path.join(n, 'MEMORY.md'), '---\nname: m\ntype: x\n---\n');
  fs.writeFileSync(
    path.join(n, 'y.md'),
    '---\nname: y\ndescription: d\ntags:\n- t1\nlinks:\n- l1\nmetadata:\n  type: user\n---\n\n[[w]]\n',
  );
  fs.writeFileSync(path.join(n, 'bad.md'), '---\nname: bad\ndescription: d\n---\n\nb\n');
  const hi = new HotIndex(n, 'native', path.join(t, 'home'));
  hi.refresh('fast');
  assert.deepEqual([...hi.docs().keys()], ['y']);
  assert.deepEqual(hi.docs().get('y').tags, ['t1']);
  assert.deepEqual(hi.docs().get('y').links, ['l1', 'w']);
  assert.deepEqual([...hi.skipped.keys()], ['bad.md']);
});

// ---------------------------------------------------------------- v4 (#199, J68-5)

const runs = (t) => {
  fact(path.join(t, 's'), 'a', 'release tag');
  fact(path.join(t, 's'), 'b', 'release');
  fact(path.join(t, 's'), 'c', 'tag release', { kw: ['release'] });
  fact(path.join(t, 's'), 'd', 'notes');
};

test('postings are run-length segments over doc ids', () => {
  const t = tmp();
  runs(t);
  const hi = hiOf(t);
  assert.deepEqual(hi.cols().name, ['a', 'b', 'c', 'd']);
  // [row, count, code, ...], code = description + 2^17 name + 2^34 keywords: a and b share one run
  assert.deepEqual(Object.fromEntries(hi.segments(['release', 'tag', 'nope'])), {
    release: [0, 2, 1, 2, 1, 1 + 2 ** 34],
    tag: [0, 1, 1, 2, 1, 1],
  });
  assert.deepEqual(hi.query(['release']).get('release'), [
    ['a', 'description', 1],
    ['b', 'description', 1],
    ['c', 'description', 1],
    ['c', 'keywords', 1],
  ]);
  assert.deepEqual(hi.cols().length, [4, 3, 6, 3]);
  assert.equal(hi.docCount(), 4);
});

test('a recall reads no documents part', async () => {
  const { MemoryStore } = await import('../dist/memory/store.js');
  const t = tmp();
  runs(t);
  const was = process.env.BANTAMKIT_INDEX_DIR;
  process.env.BANTAMKIT_INDEX_DIR = path.join(t, 'idx');
  try {
    const store = new MemoryStore(path.join(t, 's'), { create: false });
    const first = store.recall('release tag', null, false).map((f) => f.name);
    const d0 = `${stemOf(store.index())}.d0`;
    fs.writeFileSync(d0, 'not a part');
    const again = new MemoryStore(path.join(t, 's'), { create: false });
    assert.deepEqual(again.recall('release tag', null, false).map((f) => f.name), first);
    assert.equal(fs.readFileSync(d0, 'utf8'), 'not a part'); // nothing needed it
    assert.deepEqual([...again.index().docs().keys()].sort(), ['a', 'b', 'c', 'd']); // this read did: rebuilt
    assert.ok(!fs.readFileSync(d0, 'utf8').includes('not a part'));
  } finally {
    if (was === undefined) delete process.env.BANTAMKIT_INDEX_DIR;
    else process.env.BANTAMKIT_INDEX_DIR = was;
  }
});

/** Everything asked of an index that does not depend on which row a document has. */
const answers = (hi) => ({
  // less the mtime, which each rewrite of the saved fact moves
  docs: [...hi.docs()].map(([name, d]) => [name, { ...d, mtime_ns: '' }]),
  postings: [...hi.postings()].sort(([a], [b]) => (a < b ? -1 : 1)),
  names: [...hi.names().keys()].sort(),
  avgdl: hi.avgdl(),
  lens: hi.lensTotal(),
  skipped: [...hi.skipped],
  runs: [...hi.segments(['release', 'tag']).keys()].sort(),
});

test('one byte changed at every place of the head and of a part of each kind changes no answer', () => {
  const t = tmp();
  runs(t);
  const source = path.join(t, 's');
  const make = (home = 'home') => new HotIndex(source, 'facts', path.join(t, home));
  const added = path.join(source, 'facts', 'e.md');
  const dirAt = path.join(source, 'facts');
  const rest = () => fs.utimesSync(dirAt, 1_700_000_000, 1_700_000_000);
  /** A save and the answers after it; then the save taken back. */
  const afterSave = (hi) => {
    fact(source, 'e', 'release notes');
    hi.refresh('fast');
    const got = answers(hi);
    fs.unlinkSync(added);
    rest();
    return got;
  };
  rest();
  const hi = make();
  hi.refresh('fast');
  const held = keys(hi).map((k) => [`${stemOf(hi)}.${k}`, fs.readFileSync(`${stemOf(hi)}.${k}`)]);
  const restore = () => held.forEach(([file, bytes]) => fs.writeFileSync(file, bytes));
  const clean = answers(hi);
  const saved = afterSave(hi);
  let places = 0;
  for (const key of ['head', `p${shardOf('release')}`, 'd0']) {
    const file = `${stemOf(hi)}.${key}`;
    const bytes = held.find(([f]) => f === file)[1];
    for (let at = 0; at < bytes.length; at += 1) {
      const changed = Buffer.from(bytes);
      changed[at] ^= 1;
      for (const [save, want] of [[false, clean], [true, saved]]) {
        restore();
        fs.writeFileSync(file, changed);
        const reader = make();
        // at once, or with the save as the first thing that meets the changed byte
        assert.deepEqual(save ? afterSave(reader) : (reader.refresh('fast'), answers(reader)), want, `${key} byte ${at}, save ${save}`);
      }
      places += 1;
    }
  }
  assert.ok(places > 500, `${places}`);
});

test('a head summed with other boosts is rebuilt', () => {
  const t = tmp();
  runs(t);
  const hi = hiOf(t);
  assert.deepEqual(readIndex(hi).boost, [2, 1, 2]);
  editIndex(hi, 'boost', [1, 1, 1]);
  assert.equal(new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home')).refresh('fast'), 'rebuilt');
});

test('refs hold the path references of a fact (#200)', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'plain words', { kw: ['store.py#recall'], body: 'see docs/memory.md:3' });
  const hi = hiOf(t);
  assert.equal(INDEX_VERSION, 6);
  assert.deepEqual(hi.docs().get('a').refs, ['store.py#recall', 'docs/memory.md']);
});

test('a head of an older version is rebuilt (#200)', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x', { body: 'see docs/memory.md' });
  const hi = hiOf(t);
  editIndex(hi, 'version', 4);
  assert.equal(hi.refresh('fast'), 'rebuilt');
  assert.equal(readIndex(hi).version, 6);
  assert.deepEqual(hi.docs().get('a').refs, ['docs/memory.md']);
});

test('native refs read the description, then the body (#200)', () => {
  const t = tmp();
  const d = path.join(t, 'native');
  fs.mkdirSync(d);
  fs.writeFileSync(
    path.join(d, 'n.md'),
    '---\nname: n\ndescription: touches src/a.ts\nmetadata:\n  type: user\n---\n\nand b.py#f, src/a.ts:9\n',
    'utf8',
  );
  const hi = new HotIndex(d, 'native', path.join(t, 'home'));
  hi.refresh('full');
  assert.deepEqual(hi.docs().get('n').refs, ['src/a.ts', 'b.py#f']);
});

test('a persist removes its own stale temps, no other index\'s, and nothing of the other version (J90-3F)', () => {
  // a writer killed between a temp's write and its rename left `<file>.<pid>.tmp` forever (red on
  // 2cca2564); the next persist removes this index's own once older than the lock's window
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'x');
  const hi = hiOf(t);
  const d = path.dirname(hi.path);
  const head = path.basename(hi.path);
  const stem = path.basename(stemOf(hi));
  const sha = stem.slice(0, -'.v6'.length);
  const old = fs.statSync(hi.path).mtimeMs / 1000 - 3600;
  const kept = [`${head}.2000000033.tmp`, '0000000000000000.v6.head.2000000034.tmp'];
  // what a 1.0.0 on the same home has: its files and the temps of its writers
  const other = [`${sha}.json`, `${sha}.postings-00.json`, `${sha}.words-00.json`, `${sha}.json.2000000035.tmp`, `${sha}.postings-00.json.2000000036.tmp`];
  const plant = [`${head}.2000000031.tmp`, `${stem}.p0.2000000032.tmp`, `${stem}.d0.2000000037.tmp`, ...kept, ...other];
  for (const name of plant) {
    fs.writeFileSync(path.join(d, name), 'partial');
    if (name !== kept[0]) fs.utimesSync(path.join(d, name), old, old);
  }
  fact(path.join(t, 's'), 'b', 'y');
  assert.ok(['patched', 'rebuilt'].includes(hi.refresh('full')) && hi.docs().has('b'));
  assert.deepEqual(fs.readdirSync(d).filter((n) => n.endsWith('.tmp')).sort(), [...kept, ...other.filter((n) => n.endsWith('.tmp'))].sort());
  for (const name of other) assert.equal(fs.readFileSync(path.join(d, name), 'utf8'), 'partial', name);
});

test('a head replaced with the same mtime and size is reloaded (J90-P4)', () => {
  // the held-head check is `${mtimeNs}:${size}:${ino}`; the generated Python read `ino` off an
  // adapter Stats that did not carry it, so such a head stayed held there (red on efda7291)
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'first fact AAAA');
  const hi = hiOf(t);
  const head = hi.path;
  const T0 = 1_700_000_000; // whole seconds: utimes sets them exactly
  fs.utimesSync(head, T0, T0);
  hi.refresh('fast');
  assert.equal(hi.doc('a').description, 'first fact AAAA');
  const st = fs.statSync(head, { bigint: true });
  const swap = path.join(path.dirname(head), 'swap');
  // another document and the head that names it, each as long as before
  const d0 = `${stemOf(hi)}.d0`;
  const part = printed(fs.readFileSync(d0, 'utf8').slice(17).replace('AAAA', 'BBBB'));
  const next = headWith(hi, (v) => (v.blocks = [part.slice(0, 16)]));
  fs.writeFileSync(d0, part);
  fs.writeFileSync(swap, next, 'utf8');
  fs.utimesSync(swap, T0, T0);
  fs.renameSync(swap, head);
  const now = fs.statSync(head, { bigint: true });
  assert.ok(now.mtimeNs === st.mtimeNs && now.size === st.size && now.ino !== st.ino);
  hi.refresh('fast');
  assert.equal(hi.doc('a').description, 'first fact BBBB');
});

/** The run of `term` made `run`, its part and the head printed anew: only the rows it names are wrong. */
function editRun(hi, term, run) {
  const part = `p${shardOf(term)}`;
  const file = `${stemOf(hi)}.${part}`;
  const lines = fs.readFileSync(file, 'utf8').split('\n').slice(1);
  const text = printed(lines.map((l) => (l.startsWith(`${term}\t`) ? `${term}\t${run}` : l)).join('\n'));
  fs.writeFileSync(file, text);
  fs.writeFileSync(hi.path, headWith(hi, (v) => (v.posts[Number(part.slice(1))] = text.slice(0, 16))), 'utf8');
}

test('a run that names a row past the last or a free one is no run: the index is made anew, in a query and in a patch', () => {
  // rows: a, b, (free), d
  for (const run of ['4,1,1', '3,2,1', '0,1,1,9,1,1', '9007199254740993,1,1', '0,0,1', '2,1,1', '1,2,1', '0,4,1']) {
    const t = tmp();
    runs(t);
    const first = hiOf(t);
    fs.unlinkSync(path.join(t, 's', 'facts', 'c.md'));
    assert.equal(first.refresh('fast'), 'patched');
    const clean = [...first.query(['release', 'tag'])];
    assert.deepEqual(first.cols().name, ['a', 'b', '', 'd']);
    const good = new Map(keys(first).map((k) => [k, fs.readFileSync(`${stemOf(first)}.${k}`)]));
    const whole = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'whole'));
    whole.refresh('fast');
    const cleanSegs = [...whole.segments(['release', 'tag'])];
    editRun(first, 'release', run);
    const asked = hiOf(t);
    assert.deepEqual([...asked.query(['release', 'tag'])], clean, run);
    assert.deepEqual(asked.cols().name, ['a', 'b', 'd'], `${run}: made anew`);
    const back = () => {
      for (const [k, bytes] of good) fs.writeFileSync(`${stemOf(first)}.${k}`, bytes);
      editRun(first, 'release', run);
    };
    back();
    const all = hiOf(t);
    assert.deepEqual(all.postings().get('release'), clean[0][1], `${run}: all postings`);
    assert.deepEqual(all.cols().name, ['a', 'b', 'd'], `${run}: made anew by a read of all postings`);
    back();
    const recalled = hiOf(t);
    const segs = [...recalled.segments(['release', 'tag'])];
    assert.deepEqual(segs, cleanSegs, `${run}: what a recall reads`);
    assert.deepEqual(recalled.cols().name, ['a', 'b', 'd'], `${run}: made anew by a recall's read`);
    back();
    fact(path.join(t, 's'), 'e', 'release notes');
    const saved = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
    assert.equal(saved.refresh('fast'), 'rebuilt', `${run}: a patch of that term`);
    assert.deepEqual(saved.query(['release']).get('release').map(([n]) => n), ['a', 'b', 'e'], run);
  }
});

test('a full_at that is no stamp makes fast behave as full; one to come too: the clock was set back', () => {
  const seen = (stamp) => {
    const t = tmp();
    fact(path.join(t, 's'), 'a', 'old words');
    const dir = path.join(t, 's', 'facts');
    fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
    const hi = hiOf(t, 'full');
    fact(path.join(t, 's'), 'a', 'words edited in place');
    fs.utimesSync(dir, 1_700_000_000, 1_700_000_000);
    editIndex(hi, 'full_at', stamp);
    const got = hiOf(t).postings().has('edited');
    assert.equal(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(readIndex(hi).full_at), true, stamp);
    return got;
  };
  for (const stamp of ['junk', '', 'z', '2999-01-01t00:00:00z', '2999-02-30T00:00:00Z', '2999-01-01T24:00:00Z', '2999-01-01T00:00:00.000Z', '2999-01-01T00:00:00Z\n']) {
    assert.equal(seen(stamp), true, JSON.stringify(stamp));
  }
  assert.equal(seen('2999-01-01T00:00:00Z'), true);
});

test('a run that names a free row is met by a patch that leaves that row free', () => {
  const t = tmp();
  runs(t);
  const hi = hiOf(t);
  fs.unlinkSync(path.join(t, 's', 'facts', 'c.md'));
  assert.equal(hi.refresh('fast'), 'patched');
  const [start, , code] = hi.segments(['release']).get('release');
  assert.equal(start, 0);
  editRun(hi, 'release', `0,4,${code}`);
  fact(path.join(t, 's'), 'a', 'other words');
  const saved = hiOf(t, 'full');
  assert.deepEqual(saved.cols().name, ['a', 'b', 'd'], 'made anew');
  assert.deepEqual(saved.query(['release']).get('release').map(([n]) => n), ['b']);
});

/** A store with the rows a, b, d (in `other.md`, not live), a file that is no fact and one outside of it; and what is asked of it. */
function valued() {
  const t = tmp();
  const d = path.join(t, 's');
  fact(d, 'a', 'release tag notes');
  fact(d, 'b', 'release notes');
  fact(d, 'd', 'SUPERSEDED tag');
  fs.renameSync(path.join(d, 'facts', 'd.md'), path.join(d, 'facts', 'other.md'));
  fs.writeFileSync(path.join(d, 'facts', 'q.md'), 'no fact');
  fs.writeFileSync(path.join(d, 'outside.md'), fs.readFileSync(path.join(d, 'facts', 'a.md'), 'utf8').replace('\nb\n', '\nOUTSIDE\n'));
  return t;
}
/** The lines of the head after its print, as values. */
const headValues = (hi) => headLines(hi).slice(1, -1).map((l) => JSON.parse(l));
const putHead = (hi, values) => fs.writeFileSync(hi.path, printed(values.map((v) => `${dumpIndex(v)}\n`).join('')), 'utf8');
const told = (hi) => ({ ...answers(hi), files: ['a', 'b', 'd', ''].map((n) => hi.fileOf(n)), skipped: [...hi.skipped] });
/** `value` put at the place `keys` of `values`. */
const put = (values, keys, value) => {
  let at = values;
  for (const k of keys.slice(0, -1)) at = at[k];
  at[keys.at(-1)] = value;
};

// [place in the lines, values]: a name is of line 1, a file of 2, a length of 3, a type of 4. test_storage_hotindex.py has the same.
const NO_HEAD = [
  [[1, 0], [null, 5, ['a']]], [[1, 0], ['../../outside', '../outside', 'x\0']],
  [[2, 0], [5, null, 'a', 'a.txt', '../outside.md', 'x/../a.md', '/a.md', 'x\0.md', '..']],
  [[3, 0], ['x', 1e300, 2 ** 53 - 1, 1e15, -1, 1.5, null, true]], [[3, 1], [1e15]], [[4, 0], ['0', 99, 1, -1, 0.5, null]],
  [[0, 'types'], [[], [5], 'user']], [[0, 'loose'], [[5], [null]]],
  [[0, 'stale'], [[99], [-1], [0.5], ['2'], [null], [2, 2], [2, 0]]],
  [[0, 'skipped'], [
    { 'q.md': 5 }, { 'q.md': null }, { 'q.md': [5, '5', 1] }, { 'q.md': [null, '5', 1] }, { 'q.md': ['w', 5, 1] }, { 'q.md': ['w', '5', -1] },
    { 'q.md': ['w', '5'] },
  ]],
  [[0, 'lens_total'], [[-1, 0, 0], [1.5, 0, 0], ['1', 0, 0], [1e300, 0, 0]]],
  [[0, 'posts'], [Array(16).fill(5), Array(16).fill('')]], [[0, 'blocks'], [[''], [5]]], [[0, 'dir_mtime_ns'], [5, {}]],
  [[0, 'apart'], [5, [], 'x', ['z.md', '', '', '', [], [], [], [], '5', 1, 0, 0, 0]]],
  // Another kind of value in the place of a list or an object: it is asked nothing.
  ...['types', 'loose', 'stale', 'lens_total', 'posts', 'blocks', 'apart'].map((key) => [[0, key], [5, 'abc', {}, true]]),
  ...[0, 1, 2, 3, 4].map((line) => [[line], [null, 5, 'abc', {}, [], true]]), [[0, 'skipped'], [null, 5, 'abc', ['x']]],
];

test('a head that holds a value no document could have given it is no head, whatever its print', () => {
  const t = valued();
  const clean = told(hiOf(t));
  for (const [keys, values] of NO_HEAD) {
    for (const value of values) {
      const what = `${keys} = ${JSON.stringify(value)}`;
      const hi = hiOf(t, 'full');
      const lines = headValues(hi);
      put(lines, keys, value);
      putHead(hi, lines);
      const asked = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
      assert.equal(asked.refresh('fast'), 'rebuilt', what);
      assert.deepEqual(told(asked), clean, what);
    }
  }
});

test('a name twice, or lengths that do not add up to the total, make the index anew', () => {
  const t = valued();
  const clean = told(hiOf(t));
  let hi = hiOf(t);
  let lines = headValues(hi);
  lines[1][1] = 'a';
  putHead(hi, lines);
  assert.deepEqual([...hiOf(t).names().keys()].sort(), clean.names, 'a name twice: no documents part is read');
  assert.deepEqual(told(hiOf(t)), clean);
  for (const keys of [[3, 0], [0, 'lens_total', 1]]) {
    hi = hiOf(t, 'full');
    lines = headValues(hi);
    put(lines, keys, 1);
    putHead(hi, lines);
    const asked = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
    assert.equal(asked.refresh('fast'), 'fresh', 'of the right form: seen where it would be written on');
    assert.equal(asked.refresh('full'), 'rebuilt', String(keys));
    assert.deepEqual(told(asked), clean, String(keys));
  }
});

test('the document without a name is judged as the rows are', () => {
  const t = valued();
  const file = path.join(t, 's', 'facts', 'z.md');
  fs.writeFileSync(file, "---\nname: ''\ndescription: release\ntype: project\n---\n\nb\n");
  const clean = told(hiOf(t));
  assert.equal(clean.files[3], 'z.md');
  assert.equal(new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home')).refresh('fast'), 'fresh');
  for (const [k, value] of [[0, '../outside.md'], [0, 'a.md'], [0, 5], [1, 'z'], [4, 'x'], [9, -1], [10, 'x']]) {
    const hi = hiOf(t, 'full');
    const lines = headValues(hi);
    lines[0].apart[k] = value;
    if (value === '../outside.md') lines[0].skipped = { ...lines[0].skipped, [value]: [null, '5', 1], 'z.md': ['w', '5', 1] }; // it agrees
    putHead(hi, lines);
    const asked = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
    assert.equal(asked.refresh('fast'), 'rebuilt', `${k} = ${JSON.stringify(value)}`);
    assert.deepEqual(told(asked), clean);
  }
});

/** The lines of the first documents part changed by `edit`, it and the head printed anew. */
function editDocs(hi, edit) {
  const file = `${stemOf(hi)}.d0`;
  const lines = edit(fs.readFileSync(file, 'utf8').split('\n').slice(1, -1));
  const text = printed(lines.map((l) => `${l}\n`).join(''));
  fs.writeFileSync(file, text);
  fs.writeFileSync(hi.path, headWith(hi, (v) => (v.blocks[0] = text.slice(0, 16))), 'utf8');
}
const at = (i, line) => (lines) => lines.map((l, k) => (k === i ? line : l));
const field = (k, value) => (lines) => {
  const row = JSON.parse(lines[1]);
  row[k] = value;
  return at(1, JSON.stringify(row))(lines);
};
const NO_ROW = {
  'no object': at(1, '5'), 'not JSON': at(1, '{'), 'free, and the head names one': at(1, 'null'), short: at(1, '["a.md","a"]'),
  'another name': field(1, 'b'), 'another file': field(0, '../outside.md'), 'a number for a text': field(2, 5), 'a text for a list': field(4, 'x'),
  'a number in a list': field(5, [5]), 'a number for a time': field(8, 5), 'a size below 0': field(9, -1), 'a count that is none': field(10, 'x'),
  'a row less': (l) => l.slice(0, -1), 'a row more': (l) => [...l, 'null'],
};
const NO_STATS = { 'no list': at(0, '{}'), 'not JSON': at(0, '['), short: at(0, '["5",1]') };

test('a documents part whose rows are not those the head names is damaged, whatever its print', () => {
  const t = valued();
  const clean = told(hiOf(t));
  for (const [what, edit] of Object.entries(NO_ROW)) {
    editDocs(hiOf(t, 'full'), edit);
    assert.deepEqual(told(hiOf(t)), clean, `${what}: a read`);
    editDocs(hiOf(t, 'full'), edit);
    assert.equal(hiOf(t).doc('a').description, 'release tag notes', `${what}: one document`);
  }
  for (const [what, edit] of Object.entries({ ...NO_ROW, ...NO_STATS, 'counts that are not the length': field(10, 7) })) {
    editDocs(hiOf(t, 'full'), edit);
    fact(path.join(t, 's'), 'a', 'release tag notes', { body: `for ${what}` });
    fact(path.join(t, 's'), 'e', 'release');
    const saved = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
    assert.equal(saved.refresh('full'), 'rebuilt', `${what}: a patch`);
    const whole = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'whole'));
    whole.refresh('full');
    assert.deepEqual(told(saved), told(whole), what);
    fs.unlinkSync(path.join(t, 's', 'facts', 'e.md'));
    fact(path.join(t, 's'), 'a', 'release tag notes');
  }
});

test('a save and an outside edit write on a part whose rows hold a million and a half links', () => {
  const t = tmp();
  const d = path.join(t, 's');
  const body = Array.from({ length: 95000 }, (_, i) => `[[${i.toString(16)}"]]`).join(' ');
  for (let i = 0; i < 16; i += 1) fact(d, `n${i}`, 'alpha', { body });
  assert.equal(hiOf(t).refresh('fast'), 'fresh');
  fact(d, 'zz', 'release');
  const hi = hiOf(t);
  assert.deepEqual([...hi.query(['release']).keys()], ['release']);
  assert.equal(hi.doc('n15').links.length, 95000);
  fact(d, 'zz', 'quilt');
  const asked = new HotIndex(d, 'facts', path.join(t, 'home'));
  assert.equal(asked.refresh('full'), 'patched');
  assert.deepEqual(asked.query(['quilt']).get('quilt').map(([n]) => n), ['zz']);
});

/** `body` with the indexes of its stores under `home`. */
async function under(home, body) {
  const { MemoryStore } = await import('../dist/memory/store.js');
  const was = process.env.BANTAMKIT_INDEX_DIR;
  process.env.BANTAMKIT_INDEX_DIR = home;
  try {
    return body((d) => new MemoryStore(d, { create: false }));
  } finally {
    if (was === undefined) delete process.env.BANTAMKIT_INDEX_DIR;
    else process.env.BANTAMKIT_INDEX_DIR = was;
  }
}

test('no head sends a recall or a lookup out of the facts folder', async () => {
  const t = valued();
  await under(path.join(t, 'home'), (open) => {
    const d = path.join(t, 's');
    fs.unlinkSync(path.join(d, 'facts', 'q.md')); // a recall names it
    const ask = () => [open(d).recall('release tag', null, false).map((f) => [f.name, f.body]), open(d).lookup('a', false)?.body];
    const clean = ask();
    for (const edit of [(l) => (l[2][0] = '../outside.md'), (l) => (l[1][0] = '../../outside'), (l) => (l[1][0] = '../outside')]) {
      const hi = open(d).index();
      hi.refresh('full');
      const lines = headValues(hi);
      edit(lines);
      putHead(hi, lines);
      assert.deepEqual(ask(), clean);
    }
  });
});

test('a caller who changes every list of a pool changes no index and no later pool', async () => {
  const { inNameOrder, MemoryStore } = await import('../dist/memory/store.js');
  const t = tmp();
  const d = path.join(t, 's');
  const spoil = (pool) => {
    for (const list of [pool.names, pool.lengths, pool.types, pool.typeNames, pool.stale, pool.files, ...pool.segs.values()]) {
      list.reverse();
      list.push(list[0]);
      list[0] = 7;
    }
    pool.segs.clear();
    pool.df.clear();
  };
  await under(path.join(t, 'home'), (open) => {
    for (const [name, text] of [['c', 'release tag'], ['a', 'SUPERSEDED release'], ['b', 'notes tag']]) fact(d, name, text);
    fs.renameSync(path.join(d, 'facts', 'a.md'), path.join(d, 'facts', 'x.md')); // so the rows are not in name order
    const store = open(d);
    const seen = (pool) => JSON.stringify({ ...pool, order: null, df: [...pool.df], segs: [...pool.segs] });
    const asked = ['release', 'tag'];
    const clean = [seen(store.pool(asked)), seen(inNameOrder(store.pool(asked)))];
    spoil(store.pool(asked));
    spoil(inNameOrder(store.pool(asked)));
    assert.deepEqual([seen(store.pool(asked)), seen(inNameOrder(store.pool(asked)))], clean);
    const other = open(d);
    spoil(inNameOrder(other.pool(asked))); // the first of its head
    assert.equal(seen(inNameOrder(other.pool(asked))), clean[1]);
    spoil(store.pool(asked));
    fact(d, 'e', 'release notes'); // a save, from the index this store holds
    assert.equal(store.index().refresh('fast'), 'patched');
    const whole = new HotIndex(d, 'facts', '', path.join(t, 'whole'));
    whole.refresh('fast');
    const opened = new HotIndex(d, 'facts', '', path.join(t, 'home'));
    assert.equal(opened.refresh('fast'), 'fresh');
    assert.deepEqual(answers(opened), answers(whole));
    const byName = (hi) => seen(inNameOrder(MemoryStore.poolIndexed(hi, asked)));
    assert.equal(byName(opened), byName(whole));
  });
});

test('a file that lands while the folder is listed is seen by the next look, after a build and after a patch', () => {
  for (const first of ['rebuilt', 'patched']) {
    const t = tmp();
    const d = path.join(t, 's');
    fact(d, 'a', 'release tag');
    if (first === 'patched') hiOf(t);
    fact(d, 'b', 'release notes');
    const hi = new HotIndex(d, 'facts', path.join(t, 'home'));
    const files = hi.rows.files;
    const listing = files.listing.bind(files);
    files.listing = () => {
      const got = listing();
      fact(d, 'late', 'release late');
      return got;
    };
    assert.equal(hi.refresh('fast'), first);
    assert.deepEqual([...hi.names().keys()], ['a', 'b']);
    const next = new HotIndex(d, 'facts', path.join(t, 'home'));
    assert.equal(next.refresh('fast'), 'patched', `after it was ${first}`);
    assert.deepEqual([...next.names().keys()], ['a', 'b', 'late']);
  }
});

test('a head that lands right after the read of the one before is read at the next look', () => {
  const t = tmp();
  fact(path.join(t, 's'), 'a', 'release tag');
  hiOf(t);
  const hi = new HotIndex(path.join(t, 's'), 'facts', path.join(t, 'home'));
  const rows = hi.rows;
  const onDisk = rows.onDisk.bind(rows);
  let landed = false;
  rows.onDisk = (key) => {
    const text = onDisk(key);
    if (key === 'head' && !landed) {
      landed = true;
      fact(path.join(t, 's'), 'b', 'release notes');
      assert.equal(hiOf(t).refresh('fast'), 'fresh'); // another process: its head is there now
    }
    return text;
  };
  rows.load();
  assert.deepEqual([...hi.names().keys()], ['a']);
  assert.equal(hi.refresh('fast'), 'fresh', 'the head on disk is taken, not patched');
  assert.deepEqual([...hi.names().keys()], ['a', 'b']);
});

test('a word weighs in the index what it weighs in the file, whatever fields hold it', async () => {
  const { MemoryStore } = await import('../dist/memory/store.js');
  const t = tmp();
  const d = path.join(t, 's');
  fs.mkdirSync(path.join(d, 'facts'), { recursive: true });
  const want = new Map();
  for (let i = 0; i < 27; i += 1) {
    const [inName, inText, inKeywords] = [i % 3, Math.floor(i / 3) % 3, Math.floor(i / 9)];
    const name = `f${i}${'-tag'.repeat(inName)}`;
    const description = `fact${' tag'.repeat(inText)}`;
    const keywords = Array.from({ length: inKeywords }, () => 'tag');
    fs.writeFileSync(path.join(d, 'facts', `${name}.md`), `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: null\nlinks: []\nkeywords: [${keywords.join(', ')}]\n---\n\nbody\n`);
    want.set(name, docTerms({ name, description, keywords })[0].get('tag'));
  }
  const hi = new HotIndex(d, 'facts', path.join(t, 'home'));
  hi.refresh('fast');
  const { names, segs } = MemoryStore.poolIndexed(hi, ['tag']);
  const seg = segs.get('tag');
  const got = new Map(names.filter((n) => n !== '').map((n) => [n, undefined]));
  for (let j = 0; j < seg.length; j += 3) for (let i = 0; i < seg[j + 1]; i += 1) got.set(names[seg[j] + i], seg[j + 2]);
  assert.deepEqual([...got].sort(), [...want].sort());
});
