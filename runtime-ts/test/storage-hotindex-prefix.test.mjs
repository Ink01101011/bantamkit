/**
 * What a query reads of an index of format 6: the head, and the postings parts its terms live in; a
 * documents part only when a document is asked for. A file of the index that is damaged, missing or of
 * another state costs a read of the source's files, never a wrong answer.
 *
 * Every answer is compared with that of an index built from the files elsewhere. The file keeps its name
 * from format 5, whose head was read in two prefixes.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { HotIndex, SHARDS, shardOf } from '../dist/storage/index.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'headline-')));
const real = { openSync: fs.openSync, closeSync: fs.closeSync };

/** `fs` with `over`'s functions, for the length of `fn`. */
function withFs(over, fn) {
  Object.assign(fs, over);
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

const NOW = Date.now(); // the index is as old as the run: a stamp to come would be refreshed
function frozen(fn) {
  const now = Date.now;
  Date.now = () => NOW;
  try {
    return fn();
  } finally {
    Date.now = now;
  }
}

function fact(dir, name, desc, type = 'project') {
  fs.writeFileSync(
    path.join(dir, 'facts', `${name}.md`),
    `---\nname: ${name}\ndescription: ${desc}\ntype: ${type}\ncreated: '2026-10-15'\nlast_recalled: null\nlinks: []\n---\n\nbody\n`,
  );
}

/** A store of `n` facts with its index built; `nameOf` names them. */
function bed(n, nameOf = (i) => `fact-${String(i).padStart(5, '0')}`) {
  const t = tmp();
  const store = path.join(t, 's');
  fs.mkdirSync(path.join(store, 'facts'), { recursive: true });
  for (let i = 0; i < n; i += 1) fact(store, nameOf(i), `release notes topic${i % 7} ปล่อย`);
  const make = (home = 'home') => new HotIndex(store, 'facts', path.join(t, home));
  const first = make();
  frozen(() => first.refresh('full'));
  const head = first.path;
  const stem = head.slice(0, -'.head'.length);
  return { t, store, make, head, stem, dir: path.dirname(head), nameOf, n };
}

const TERMS = ['release', 'topic3', 'ปล', 'absent'];

/** Everything a caller can ask that does not depend on which row a document has. */
function answers(hi) {
  return {
    names: [...hi.names().keys()].sort(),
    runs: [...hi.segments(TERMS).keys()].sort(),
    lensTotal: hi.lensTotal(),
    skipped: [...hi.skipped],
    docs: [...hi.docs()].map(([name, d]) => [name, { ...d }]),
    postings: [...hi.postings()].sort(([a], [b]) => (a < b ? -1 : 1)),
    df: [...hi.df()].sort(([a], [b]) => (a < b ? -1 : 1)),
    avgdl: hi.avgdl(),
  };
}

let builds = 0;
/** The index of `b` as it stands answers as one built from the files. */
function same(b, hi = b.make()) {
  const got = frozen(() => (hi.refresh('fast'), answers(hi)));
  builds += 1;
  const fresh = b.make(`fresh-${builds}`);
  assert.deepEqual(got, frozen(() => (fresh.refresh('full'), answers(fresh))));
  return got;
}

/** The files of the index that `fn` opens, by the key after the stem; every handle it opened is closed. */
function measured(b, fn) {
  const open = new Set();
  const read = [];
  const result = withFs(
    {
      openSync: (p, ...rest) => {
        const fd = real.openSync(p, ...rest);
        open.add(fd);
        const flags = rest[0];
        if (typeof p === 'string' && p.startsWith(`${b.stem}.`) && flags !== 'wx') read.push(p.slice(b.stem.length + 1));
        return fd;
      },
      closeSync: (fd) => {
        open.delete(fd);
        real.closeSync(fd);
      },
    },
    fn,
  );
  assert.equal(open.size, 0, 'a handle was left open');
  return { result, read };
}

for (const n of [1, 97, 1000]) {
  test(`${n} facts: a query reads the head and the parts of its terms, and the answers are the same`, () => {
    const b = bed(n);
    const hi = b.make();
    const part = (term) => `p${shardOf(term)}`;
    assert.notEqual(part('release'), part('topic0'), 'the two terms must live apart for the count to say anything');
    const one = measured(b, () => [...hi.view(['release']).runs.keys()]);
    assert.deepEqual(one.result, ['release']);
    assert.deepEqual(one.read, ['head', part('release')]);
    assert.deepEqual(measured(b, () => hi.view(['release'])).read, [], 'held, and the head has not moved');
    assert.deepEqual(measured(b, () => hi.view(['release', 'topic0'])).read, [part('topic0')]);
    assert.deepEqual(measured(b, () => [hi.refresh('fast'), hi.names().size]), { result: ['fresh', n], read: [] });
    assert.deepEqual(measured(b, () => hi.doc(b.nameOf(n - 1)).name).read, [`d${Math.floor((n - 1) / 128)}`]);
    same(b);
    fact(b.store, 'added', 'a new one');
    same(b);
  });
}

test('10000 facts: a query still reads the head and one part', () => {
  const b = bed(10000);
  const { result, read } = measured(b, () => b.make().view(['topic3']).runs.has('topic3'));
  assert.equal(result, true);
  assert.deepEqual(read, ['head', `p${shardOf('topic3')}`]);
});

test('Thai names and terms are read as written', () => {
  const b = bed(160, (i) => `บันทึกความจำ-${i}`);
  assert.equal(same(b).names.length, 160);
});

const print = (body) => createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 16);
const printed = (body) => `${print(body)}\n${body}`;
const text = (raw) => raw.toString('utf8');

const HEAD_DAMAGE = {
  'version 5, printed right': (raw) => Buffer.from(printed(text(raw).slice(17).replace('"version":6', '"version":5'))),
  'a column short, printed right': (raw) => Buffer.from(printed(text(raw).slice(17).replace(/\n\["[^\n]*\]\n/, '\n[]\n'))),
  'truncated in line 2': (raw) => raw.subarray(0, 40),
  'truncated before the last newline': (raw) => raw.subarray(0, raw.length - 1),
  'the print alone': (raw) => raw.subarray(0, 17),
  empty: () => Buffer.alloc(0),
  'NUL in line 2': (raw) => Buffer.concat([raw.subarray(0, 40), Buffer.alloc(3), raw.subarray(43)]),
  'NUL in a column': (raw) => Buffer.concat([raw.subarray(0, raw.length - 4), Buffer.alloc(3), raw.subarray(raw.length - 1)]),
  'all NUL': (raw) => Buffer.alloc(raw.length),
  'not UTF-8': (raw) => Buffer.concat([raw.subarray(0, 40), Buffer.from([0xff]), raw.subarray(41)]),
  'not a head': () => Buffer.from('{"a":1,\n"b":2}'),
  'a newline first': (raw) => Buffer.concat([Buffer.from('\n'), raw]),
  'a line more, printed right': (raw) => Buffer.from(printed(`${text(raw).slice(17)}more\n`)),
};

for (const [what, damage] of Object.entries(HEAD_DAMAGE)) {
  test(`head, ${what}: the same answers as from the files`, () => {
    for (const n of [1, 97]) {
      const b = bed(n);
      const raw = fs.readFileSync(b.head);
      const bad = damage(raw);
      assert.ok(!bad.equals(raw), 'the damage changes the head');
      fs.writeFileSync(b.head, bad);
      assert.equal(measured(b, () => frozen(() => b.make().refresh('fast'))).result, 'rebuilt');
      fs.writeFileSync(b.head, bad);
      same(b);
    }
  });
}

const PART_DAMAGE = {
  gone: (file) => fs.rmSync(file),
  empty: (file) => fs.writeFileSync(file, ''),
  'cut short': (file) => fs.writeFileSync(file, fs.readFileSync(file).subarray(0, -2)),
  'not UTF-8': (file) => fs.appendFileSync(file, Buffer.from([0xff])),
  // its own print is right, and it is not the one the head names
  'of another state': (file) => fs.writeFileSync(file, printed(`${fs.readFileSync(file, 'utf8').slice(17)}zzz\t0,1,1\n`)),
};

for (const [what, damage] of Object.entries(PART_DAMAGE)) {
  test(`a part that is ${what}: the same answers as from the files`, () => {
    for (const key of [`p${shardOf('release')}`, 'd0']) {
      const b = bed(97);
      damage(`${b.stem}.${key}`);
      same(b);
    }
  });
}

test('a head that cannot be read, or is a folder', () => {
  const b = bed(3);
  // platform-checked: not for root, whom no mode stops, nor on Windows, where a mode takes no read away.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    fs.chmodSync(b.head, 0o000);
    const { result } = measured(b, () => frozen(() => b.make().refresh('fast')));
    assert.equal(result, 'rebuilt');
    fs.chmodSync(b.head, 0o600);
  }
  fs.rmSync(b.head);
  fs.mkdirSync(b.head);
  const { result } = measured(b, () => {
    const hi = b.make();
    return [hi.refresh('fast'), hi.persisted, hi.names().size];
  });
  assert.deepEqual(result, ['rebuilt', false, 3]);
});

test('a pipe at the head\'s path is a damaged head, and nobody waits for a writer', { skip: process.platform === 'win32' }, () => {
  const b = bed(3);
  const waits = `import { HotIndex } from ${JSON.stringify(new URL('../dist/storage/index.js', import.meta.url).href)};
    const hi = new HotIndex(${JSON.stringify(b.store)}, 'facts', ${JSON.stringify(path.join(b.t, 'home'))});
    if (process.argv[1] === 'later') {
      hi.cols();
      (await import('node:fs')).rmSync(${JSON.stringify(b.head)});
      (await import('node:child_process')).execFileSync('mkfifo', [${JSON.stringify(b.head)}]);
      console.log(hi.docs().size);
    } else console.log(hi.refresh('fast'), hi.names().size, hi.docs().size);`;
  const ask = (...when) => spawnSync(process.execPath, ['--input-type=module', '-e', waits, ...when], { timeout: 20_000, encoding: 'utf8' }).stdout;
  fs.rmSync(b.head);
  execFileSync('mkfifo', [b.head]);
  assert.equal(ask(), 'rebuilt 3 3\n');
  assert.ok(fs.lstatSync(b.head).isFile());
  assert.equal(ask('later'), '3\n');
});

test('a part replaced after the head was read is read under the new head', () => {
  const b = bed(5);
  const hi = b.make();
  assert.equal(hi.cols().name.length, 5);
  fact(b.store, b.nameOf(0), 'another description');
  const writer = b.make();
  assert.equal(writer.refresh('full'), 'patched');
  assert.equal(hi.docs().get(b.nameOf(0)).description, 'another description');
  assert.equal(hi.headPrint(), writer.headPrint());
});

test('a refresh that patches starts from the head on disk', () => {
  const b = bed(5);
  const hi = b.make();
  assert.equal(hi.refresh('fast'), 'fresh');
  fact(b.store, 'theirs', 'saved by another process');
  assert.equal(b.make().refresh('fast'), 'patched');
  fact(b.store, 'ours', 'saved here');
  assert.equal(hi.refresh('full'), 'patched');
  assert.equal(same(b, hi).names.length, 7);
});

test('a head deleted while it is held is rebuilt from the files by the next refresh', () => {
  const b = bed(5);
  const hi = b.make();
  assert.equal(hi.cols().name.length, 5);
  fs.rmSync(b.head);
  assert.equal(hi.docs().size, 5);
  assert.equal(hi.refresh('fast'), 'rebuilt');
  assert.ok(fs.existsSync(b.head));
});

/** Replaces the files of the index with those of one built state after another, parts first and the head last. */
const WRITER = `
const fs = require('node:fs');
const [stem, stop, ...states] = process.argv.slice(1);
const texts = states.map((dir) => JSON.parse(fs.readFileSync(dir)));
const nap = new Int32Array(new SharedArrayBuffer(4));
for (let i = 0; i < 1000; i += 1) {
  for (const [key, text] of texts[i % texts.length]) {
    fs.writeFileSync(stem + '.' + key + '.next', text);
    fs.renameSync(stem + '.' + key + '.next', stem + '.' + key);
  }
  Atomics.wait(nap, 0, 0, 1);
}
fs.writeFileSync(stop, '');
`;

test('a writer replaces the index 1,000 times while a reader asks: the columns and the runs are of one head', async () => {
  const b = bed(97);
  const tags = ['v0', 'v1', 'v2', 'v3'];
  const keys = [...Array.from({ length: SHARDS }, (_, i) => `p${i}`), 'd0', 'head'];
  // each state has its tag as the only type and as a word of every description
  const states = tags.map((tag) => {
    for (let i = 0; i < b.n; i += 1) fact(b.store, b.nameOf(i), `release word${tag}`, tag);
    frozen(() => b.make().refresh('full'));
    const file = path.join(b.t, tag);
    fs.writeFileSync(file, JSON.stringify(keys.map((key) => [key, fs.readFileSync(`${b.stem}.${key}`, 'utf8')])));
    return file;
  });
  const words = tags.map((tag) => `word${tag}`);
  const stop = path.join(b.t, 'stop');
  const writer = spawn(process.execPath, ['-e', WRITER, b.stem, stop, ...states], { stdio: 'inherit' });
  const exit = new Promise((done) => writer.on('exit', done));
  const seen = new Set();
  let loads = 0;
  const deadline = Date.now() + 120_000;
  while (!fs.existsSync(stop) && Date.now() < deadline) {
    const view = b.make().view(words);
    if (view === null) continue; // two damaged turns: the files answer
    assert.equal(view.cols.types.length, 1);
    assert.deepEqual([...view.runs.keys()], [`word${view.cols.types[0]}`], 'columns of one state with runs of another');
    seen.add(view.cols.types[0]);
    loads += 1;
  }
  assert.equal(await exit, 0);
  assert.ok(loads > 20 && seen.size > 1, `loads ${loads}, states ${seen.size}`);
});
