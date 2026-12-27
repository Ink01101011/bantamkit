/**
 * A head's first line is read on its own; the second is read when something asks for it, and only
 * from a file that still begins with that first line. The same tests in Python:
 * runtime-py/tests/test_storage_hotindex_prefix.py.
 *
 * The answers are compared with a whole-file reader's: the same module with the head's reads from an
 * offset refused, which reads every head whole. `BANTAMKIT_BASE_DIST=<a release's runtime-ts/dist>`
 * compares with that build instead.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HotIndex, dumpIndex, headText } from '../dist/storage/index.js';

const BASE = process.env.BANTAMKIT_BASE_DIST
  ? (await import(pathToFileURL(path.join(process.env.BANTAMKIT_BASE_DIST, 'storage/index.js')).href)).HotIndex
  : null;

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'headline-')));
const real = { openSync: fs.openSync, readSync: fs.readSync, readFileSync: fs.readFileSync, closeSync: fs.closeSync };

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

function frozen(fn) {
  const now = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    return fn();
  } finally {
    Date.now = now;
  }
}

function fact(dir, name, desc) {
  fs.writeFileSync(
    path.join(dir, 'facts', `${name}.md`),
    `---\nname: ${name}\ndescription: ${desc}\ntype: project\ncreated: '2026-10-15'\nlast_recalled: null\nlinks: []\n---\n\nbody\n`,
  );
}

/** A store of `n` facts with its index built; `nameOf` names them. */
function bed(n, nameOf = (i) => `fact-${String(i).padStart(5, '0')}`) {
  const t = tmp();
  const store = path.join(t, 's');
  fs.mkdirSync(path.join(store, 'facts'), { recursive: true });
  for (let i = 0; i < n; i += 1) fact(store, nameOf(i), `release notes topic${i % 7} ปล่อย`);
  const make = (Class = HotIndex) => new Class(store, 'facts', path.join(t, 'home'));
  const first = make();
  frozen(() => first.refresh('full'));
  return { t, store, make, head: first.path, dir: path.dirname(first.path), nameOf, n };
}

const snapshot = (dir) => new Map(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f))]));
function restore(dir, held) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, bytes] of held) fs.writeFileSync(path.join(dir, f), bytes);
}

/** Everything a caller can ask, first line first; then the head left on disk. */
function observe(b, hi) {
  const out = { refresh: hi.refresh('fast') };
  out.names = [...hi.names()];
  out.cols = hi.cols();
  out.segments = [...hi.segments(['release', 'topic3', 'ปล', 'absent'])];
  out.lensTotal = hi.lensTotal();
  out.headPrint = hi.headPrint();
  out.skipped = [...hi.skipped];
  out.docs = [...hi.docs()].map(([name, d]) => [name, { ...d }]);
  out.df = [...hi.df()];
  out.lens = out.names.slice(0, 3).map(([name]) => hi.lens(name));
  out.full = hi.refresh('full');
  out.head = fs.readFileSync(hi.path, 'utf8');
  return out;
}

/** The reader under test and the whole-file reader answer `b`'s index, as it stands, alike. */
function same(b) {
  const held = snapshot(b.dir);
  const got = frozen(() => observe(b, b.make()));
  restore(b.dir, held);
  const want = frozen(() => {
    if (BASE !== null) return observe(b, b.make(BASE));
    // The first-line read alone names an offset; `readFileSync` reads on from where it is.
    const refused = (...args) => {
      if (args.length === 5) throw Object.assign(new Error('refused'), { code: 'EACCES' });
      return real.readSync(...args);
    };
    return withFs({ readSync: refused }, () => observe(b, b.make()));
  });
  restore(b.dir, held);
  assert.deepEqual(got, want);
  return got;
}

/** What a lookup reads of the head, and that every handle it opened is closed. */
function measured(b, fn, over = {}) {
  const open = new Set();
  const headFds = new Set();
  let bytes = 0;
  const result = withFs(
    {
      openSync: (p, ...rest) => {
        const fd = real.openSync(p, ...rest);
        open.add(fd);
        if (p === b.head) headFds.add(fd);
        return fd;
      },
      closeSync: (fd) => {
        open.delete(fd);
        headFds.delete(fd);
        real.closeSync(fd);
      },
      readSync: (fd, ...rest) => {
        const got = (over.readSync ?? real.readSync)(fd, ...rest);
        if (headFds.has(fd)) bytes += got;
        return got;
      },
      readFileSync: (p, ...rest) => {
        const got = real.readFileSync(p, ...rest);
        if (p === b.head) bytes += got.length;
        return got;
      },
    },
    fn,
  );
  assert.equal(open.size, 0, 'a handle was left open');
  return { result, bytes };
}

const lineLength = (file) => real.readFileSync(file).indexOf(0x0a) + 1;
const block = (len) => {
  let size = 4096;
  while (size < len) size *= 2;
  return size;
};

for (const n of [1, 97, 1000, 10000]) {
  test(`${n} facts: a lookup reads the first line's blocks, and the answers are the same`, () => {
    const b = bed(n);
    const size = fs.statSync(b.head).size;
    const { result, bytes } = measured(b, () => b.make().names().size);
    assert.equal(result, n);
    assert.equal(bytes, Math.min(size, block(lineLength(b.head))));
    same(b);
    fact(b.store, 'added', 'a new one');
    same(b);
  });
}

const DAMAGE = {
  'version 4': (raw) => Buffer.from(raw.toString('utf8').replace('"version":5', '"version":4')),
  'truncated in line 1': (raw) => raw.subarray(0, raw.indexOf(0x0a) >> 1),
  'truncated before the newline': (raw) => raw.subarray(0, raw.indexOf(0x0a)),
  'truncated in line 2': (raw) => raw.subarray(0, raw.indexOf(0x0a) + 40),
  'line 1 alone': (raw) => raw.subarray(0, raw.indexOf(0x0a) + 1),
  empty: () => Buffer.alloc(0),
  'NUL in line 1': (raw) => Buffer.concat([raw.subarray(0, 20), Buffer.alloc(3), raw.subarray(23)]),
  'NUL in line 2': (raw) => Buffer.concat([raw.subarray(0, raw.length - 20), Buffer.alloc(3), raw.subarray(raw.length - 17)]),
  'all NUL': (raw) => Buffer.alloc(raw.length),
  'line 1 not UTF-8': (raw) => Buffer.concat([raw.subarray(0, 20), Buffer.from([0xff]), raw.subarray(21)]),
  'line 2 not UTF-8': (raw) => Buffer.concat([raw.subarray(0, raw.length - 20), Buffer.from([0xff]), raw.subarray(raw.length - 19)]),
  'one line': (raw) => Buffer.from(dumpIndex(JSON.parse(raw.toString('utf8')))),
  'one line and a newline': (raw) => Buffer.from(`${dumpIndex(JSON.parse(raw.toString('utf8')))}\n`),
  'one line and more': (raw) => Buffer.from(`${dumpIndex(JSON.parse(raw.toString('utf8')))}\nmore`),
  'not a head': () => Buffer.from('{"a":1,\n"b":2}'),
  'a newline first': (raw) => Buffer.concat([Buffer.from('\n'), raw]),
};

for (const [what, damage] of Object.entries(DAMAGE)) {
  test(`${what}: the same answers as a whole read`, () => {
    for (const n of [1, 97]) {
      const b = bed(n);
      fs.writeFileSync(b.head, damage(fs.readFileSync(b.head)));
      measured(b, () => {
        const hi = b.make();
        hi.refresh('fast');
      });
      fs.writeFileSync(b.head, damage(fs.readFileSync(b.head)));
      same(b);
    }
  });
}

test('a head that cannot be read, or is a folder, is as for a whole read', () => {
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

test('a first line without an end is looked for in 8 MB, then the file is read whole', () => {
  const b = bed(3);
  const size = 20 * 1024 * 1024;
  fs.writeFileSync(b.head, Buffer.alloc(size, 0x20));
  const first = [];
  const readSync = (...args) => {
    if (args.length === 5) first.push(args[3]);
    return real.readSync(...args);
  };
  const { result } = measured(b, () => b.make().refresh('fast'), { readSync });
  assert.equal(result, 'rebuilt');
  assert.equal(first.reduce((sum, n) => sum + n, 0), 8 * 1024 * 1024);
  // One longer than what is held while looking, and one past the limit, which the whole read finds.
  const raw = bed(3);
  const text = fs.readFileSync(raw.head, 'utf8');
  for (const [mb, whole] of [[3, false], [9, true]]) {
    fs.writeFileSync(raw.head, text.replace('{', `{${' '.repeat(mb * 1024 * 1024)}`));
    fs.appendFileSync(raw.head, Buffer.alloc(20 * 1024 * 1024, 0x20));
    const seen = measured(raw, () => raw.make().refresh('fast'));
    assert.equal(seen.result, 'fresh');
    assert.equal(seen.bytes > 20 * 1024 * 1024, whole);
  }
});

test('Thai names with a character cut by the block edge are read as written', () => {
  let cut = false;
  // Each more `x` shifts every later byte, so some width puts a Thai character across byte 4096.
  for (let pad = 0; pad < 3; pad += 1) {
    const b = bed(160, (i) => `${i === 0 ? '0'.repeat(pad + 1) : 'บันทึกความจำ'}-${i}`);
    const raw = fs.readFileSync(b.head);
    assert.ok(raw.indexOf(0x0a) > 4096);
    cut ||= (raw[4096] & 0xc0) === 0x80;
    same(b);
  }
  assert.ok(cut, 'no width cut a character');
});

test('a short or failing read falls back to a whole read and closes the handle', () => {
  const b = bed(97);
  const short = (fd, buf, offset, length, position) => real.readSync(fd, buf, offset, Math.min(length, 100), position);
  let failed = false;
  // The first read only: the whole read that follows it reads through `readSync` too.
  const failing = (...args) => {
    if (failed) return real.readSync(...args);
    failed = true;
    throw Object.assign(new Error('boom'), { code: 'EIO' });
  };
  for (const readSync of [short, failing]) {
    const { result } = measured(b, () => b.make().names().size, { readSync });
    assert.equal(result, 97);
  }
});

/** The head's text with `tag` as every doc's description, and as the only type when `line1`. */
function version(text, tag, { line1 = true } = {}) {
  const v = JSON.parse(text);
  if (line1) v.cols.types = [tag];
  for (const d of Object.values(v.docs)) d.description = tag;
  return headText(v);
}

/** A head put in place as the index writes it: a new file renamed over the old. */
function replace(file, text) {
  fs.writeFileSync(`${file}.next`, text);
  fs.renameSync(`${file}.next`, file);
}

/** The docs' tag and then the columns', from the data held once the second line is in. */
function held(hi) {
  const docs = new Set([...hi.docsUnchecked().values()].map((d) => d.description));
  return { type: hi.cols().types[0], docs };
}

test('a head replaced between the two reads is read again as a whole', () => {
  const b = bed(5);
  const text = fs.readFileSync(b.head, 'utf8');
  replace(b.head, version(text, 'v1'));
  const hi = b.make();
  assert.equal(hi.cols().types[0], 'v1');
  replace(b.head, version(text, 'v2'));
  assert.equal(hi.docs().values().next().value.description, 'v2');
  assert.equal(hi.cols().types[0], 'v2');
  assert.equal(fs.readFileSync(b.head, 'utf8'), version(text, 'v2'));
});

test('a head with the same first line and another second is that file', () => {
  const b = bed(5);
  const text = fs.readFileSync(b.head, 'utf8');
  replace(b.head, version(text, 'v1', { line1: false }));
  const hi = b.make();
  hi.cols();
  replace(b.head, version(text, 'v2', { line1: false }));
  const got = held(hi);
  assert.deepEqual([got.type, [...got.docs]], ['project', ['v2']]);
});

test('a refresh that patches takes both lines from the head on disk', () => {
  const b = bed(5);
  const text = fs.readFileSync(b.head, 'utf8');
  const hi = b.make();
  assert.equal(hi.refresh('fast'), 'fresh');
  replace(b.head, version(text, 'v2'));
  assert.equal(frozen(() => hi.withTail(hi.data)).cols.types[0], 'v2');
});

test('a head deleted between the two reads is rebuilt from the files', () => {
  const b = bed(5);
  const hi = b.make();
  assert.equal(hi.cols().name.length, 5);
  fs.rmSync(b.head);
  assert.equal(hi.docs().size, 5);
  assert.ok(fs.existsSync(b.head));
});

const WRITER = `
const fs = require('node:fs');
const [head, stop, ...files] = process.argv.slice(1);
const texts = files.map((f) => fs.readFileSync(f));
const nap = new Int32Array(new SharedArrayBuffer(4));
for (let i = 0; i < 1000; i += 1) {
  fs.writeFileSync(head + '.next', texts[i % texts.length]);
  fs.renameSync(head + '.next', head);
  Atomics.wait(nap, 0, 0, 1);
}
fs.writeFileSync(stop, '');
`;

test('a writer replaces the head 1,000 times while a reader loads and completes it', async () => {
  const b = bed(97);
  const text = fs.readFileSync(b.head, 'utf8');
  const tags = ['v0', 'v1', 'v2', 'v3'];
  const files = tags.map((tag) => {
    const file = path.join(b.t, tag);
    fs.writeFileSync(file, version(text, tag));
    return file;
  });
  replace(b.head, version(text, 'v0'));
  const stop = path.join(b.t, 'stop');
  const writer = spawn(process.execPath, ['-e', WRITER, b.head, stop, ...files], { stdio: 'inherit' });
  const exit = new Promise((done) => writer.on('exit', done));
  const nap = new Int32Array(new SharedArrayBuffer(4));
  let loads = 0;
  let moved = 0;
  const deadline = Date.now() + 120_000;
  while (!fs.existsSync(stop) && Date.now() < deadline) {
    const hi = b.make();
    const before = hi.cols().types[0];
    assert.ok(tags.includes(before));
    Atomics.wait(nap, 0, 0, 1);
    const got = held(hi);
    assert.deepEqual([...got.docs], [got.type], 'a first line of one version with a second of another');
    loads += 1;
    if (got.type !== before) moved += 1;
  }
  assert.equal(await exit, 0);
  assert.ok(loads > 20 && moved > 0, `loads ${loads}, moved ${moved}`);
});
