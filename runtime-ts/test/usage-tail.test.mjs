// A process keeps the rows of a usage log it has read and parses only the new lines. Every answer must be the one a
// first read of the same bytes gives: each case asks the ledger that has read before, and a new ledger over a copy.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { Memory } from '../dist/memory/component.js';
import { UsageLedger } from '../dist/memory/usage.js';
import { KeptRows, LogSegment } from '../dist/storage/logsegment.js';

const NOW = '2026-10-15T00:00:00Z';
const LATER = '2026-11-02T03:04:05Z';
const tmp = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-tail-')));

const ev = (fact, kind = 'recall_hit', extra = {}, ts = '2026-10-02T00:00:00Z') => `${JSON.stringify({ ts, fact, kind, ...extra })}\n`;
const START =
  ev('alpha') +
  ev('bravo', 'body_read', {}, '2026-09-20T10:11:12Z') +
  '{damaged\n[1]\n' +
  ev('ความจำ', 'save', { keywords: ['ค้นหา', 7] }) +
  ev('alpha', 'folded', { weight: 2.123456789, last: '2026-10-01T00:00:00Z' }) +
  ev('alpha', 'recall_hit', {}, 'no stamp');

const FACTS = ['alpha', 'bravo', 'charlie', 'ความจำ', '__proto__'];
/** All a ledger answers; `skipped` as each read leaves it. */
function answers(led) {
  const out = {};
  for (const now of [NOW, LATER]) out[now] = [...led.weights(now)];
  out.last = [...led.lastUsedMap()];
  out.census = led.census();
  out.keywords = FACTS.map((f) => led.keywordsCopy(f));
  out.skipped = led.skipped;
  return out;
}

const files = (file) => {
  const out = existsSync(file) ? [''] : [];
  for (let n = 1; existsSync(`${file}.${n}.gz`); n += 1) out.push(`.${n}.gz`);
  return out;
};

/** A ledger over a copy of the files as they are now, at a path this process has not read. */
function copyOf(file) {
  const d = tmp();
  const led = new UsageLedger(d, join(d, 'store'));
  mkdirSync(dirname(led.path), { recursive: true });
  for (const f of files(file)) copyFileSync(file + f, led.path + f);
  return led;
}

function bed(text = START) {
  const home = tmp();
  const root = join(home, 'store');
  const make = (options) => new UsageLedger(home, root, options);
  const { path: file } = make();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  const same = () => {
    const got = answers(make());
    assert.deepEqual(got, answers(copyOf(file)));
    assert.deepEqual(answers(make()), got);
    return got;
  };
  return { home, root, make, file, same, events: () => make().events() };
}

test('only the new lines of the live file are parsed', () => {
  const { file, same, events } = bed();
  same();
  const first = events();
  assert.equal(events(), first);
  appendFileSync(file, ev('charlie') + '{damaged too\n');
  const next = events();
  assert.equal(next.length, first.length + 1);
  assert.equal(first.length, 4); // what an earlier read answered does not grow
  first.forEach((e, i) => assert.equal(next[i], e));
  assert.equal(same().skipped, 4);
});

test("this process's appends, its fold and its rotation are seen", () => {
  const { make, same, file } = bed();
  same();
  make().append('charlie', 'recall_hit', NOW);
  same();
  make().append('charlie', 'save', NOW, ['x']);
  assert.deepEqual(same().keywords[2], ['x']);
  make().fold(NOW);
  assert.equal(same().skipped, 0);
  make({ rotateBytes: 1 }).append('bravo', 'recall_hit', NOW);
  assert.ok(existsSync(`${file}.1.gz`));
  same();
  make().append('__proto__', 'recall_hit', NOW);
  same();
  make({ rotateBytes: 1 }).append('alpha', 'recall_hit', NOW);
  assert.ok(existsSync(`${file}.2.gz`));
  same();
});

test('a last line without a line end, then completed', () => {
  const whole = ev('charlie');
  const { file, same } = bed(START + whole.slice(0, 20));
  assert.equal(same().skipped, 4);
  appendFileSync(file, whole.slice(20));
  assert.equal(same().skipped, 3);
  appendFileSync(file, ev('bravo').slice(0, -1)); // whole, but for its line end
  same();
  appendFileSync(file, 'tail\n'); // and now it is damaged
  assert.equal(same().skipped, 4);
  // A character cut in the middle.
  const thai = Buffer.from(ev('ความจำ'));
  appendFileSync(file, thai.subarray(0, 48));
  same();
  appendFileSync(file, thai.subarray(48));
  same();
});

test('a file deleted, made again, emptied, or replaced', () => {
  const { file, same, make } = bed();
  same();
  rmSync(file);
  assert.deepEqual(same().census, [0, 0]);
  writeFileSync(file, '');
  assert.deepEqual(same().census, [0, 0]);
  writeFileSync(file, START + ev('charlie'));
  same();
  writeFileSync(file, ev('bravo')); // shorter
  assert.deepEqual(same().census, [1, 0]);
  writeFileSync(file, ev('delta')); // equally long
  assert.deepEqual([...make().weights(NOW).keys()], ['delta']);
  writeFileSync(file, ev('bravo') + ev('alpha')); // longer, with another start
  same();
  writeFileSync(file, START); // cut back to what was read once
  same();
});

test('an edit in place that keeps size and time stamp', () => {
  const { file, same } = bed();
  same();
  const { atime, mtime, ino } = statSync(file);
  const fd = fs.openSync(file, 'r+');
  fs.writeSync(fd, 'z', START.indexOf('alpha'));
  fs.closeSync(fd);
  utimesSync(file, atime, mtime);
  assert.equal(statSync(file).ino, ino);
  assert.ok(same()[NOW].some(([fact]) => fact === 'zlpha'));
});

test('segments: replaced, damaged, mended, gone', () => {
  const { file, same, events } = bed();
  const pack = (text) => gzipSync(text);
  writeFileSync(`${file}.1.gz`, pack(ev('old') + '{damaged\n'));
  writeFileSync(`${file}.2.gz`, pack(ev('older').slice(0, -1)));
  assert.equal(same().skipped, 4);
  const [first] = events();
  assert.equal(events()[0], first);
  const one = readFileSync(`${file}.1.gz`);
  writeFileSync(`${file}.1.gz`, one.subarray(0, 20));
  assert.equal(same().skipped, 4); // the segment is one skip, its damaged line is not counted
  writeFileSync(`${file}.1.gz`, Buffer.concat([one, pack(ev('second member'))]));
  same();
  writeFileSync(`${file}.1.gz`, one);
  same();
  rmSync(`${file}.1.gz`);
  assert.equal(same().skipped, 3); // the second is behind a gap now
});

test('what is kept has a ceiling, and a plain read keeps nothing', () => {
  const { file } = bed(ev('alpha'));
  const { size } = statSync(file);
  const seg = new LogSegment(file);
  const all = (rows) => rows;
  assert.notEqual(seg.read()[0], seg.read()[0]);
  const room = new KeptRows(all, 3 * size);
  const [row] = seg.read(room);
  appendFileSync(file, ev('bravo'));
  assert.equal(seg.read(room)[0], row);
  assert.equal(room.fileOf(file).size, statSync(file).size); // the whole file, not the new part
  // Past it: what is held stays, the rest is read each time.
  appendFileSync(file, ev('delta') + ev('gamma'));
  for (let i = 0; i < 2; i += 1) {
    const rows = seg.read(room);
    assert.equal(rows[0], row);
    assert.deepEqual(rows, seg.read());
    assert.equal(room.fileOf(file).size, 2 * size);
  }
  writeFileSync(`${file}.1.gz`, gzipSync(ev('older') + ev('older')));
  assert.deepEqual(seg.read(room), seg.read());
  assert.equal(room.fileOf(`${file}.1.gz`), undefined);
  // A file that shrinks gives its room back.
  writeFileSync(file, ev('omega'));
  seg.read(room);
  const [first] = seg.read(room);
  assert.equal(seg.read(room)[0], first);
  assert.ok(room.fileOf(`${file}.1.gz`));
  const none = new KeptRows(all, size - 1);
  seg.read(none);
  assert.equal(none.fileOf(file), undefined);
});

test('a file that cannot be read any more gives its share back', () => {
  const { file } = bed(ev('alpha'));
  const segments = [1, 2].map((n) => `${file}.${n}.gz`);
  for (const segment of segments) writeFileSync(segment, gzipSync(ev('older')));
  const seg = new LogSegment(file);
  const room = new KeptRows((rows) => rows);
  const held = () => [file, ...segments].map((f) => room.fileOf(f) !== undefined);
  seg.read(room);
  assert.deepEqual(held(), [true, true, true]);
  writeFileSync(segments[1], 'no gzip');
  seg.read(room);
  assert.deepEqual(held(), [true, true, false]);
  writeFileSync(segments[1], gzipSync(ev('older')));
  writeFileSync(segments[0], 'no gzip');
  seg.read(room);
  assert.deepEqual(held(), [true, false, true]);
  rmSync(segments[0]); // and the second is behind the gap
  rmSync(file);
  assert.deepEqual(seg.read(room), []);
  assert.deepEqual(held(), [false, false, false]);
});

/** `run()`, with `act` called once: before the file at `file` is opened, or after its bytes were read. */
function beside(file, when, act, run) {
  const { openSync, readFileSync: real } = fs;
  let fd = null;
  let left = 1;
  const once = (now) => {
    if (now === when && left > 0) {
      left -= 1;
      act();
    }
  };
  fs.openSync = (p, ...rest) => {
    if (p !== file) return openSync(p, ...rest);
    once('before');
    fd = openSync(p, ...rest);
    return fd;
  };
  fs.readFileSync = (p, ...rest) => {
    const got = real(p, ...rest);
    if (p === fd) once('after');
    return got;
  };
  syncBuiltinESMExports();
  try {
    return run();
  } finally {
    Object.assign(fs, { openSync, readFileSync: real });
    syncBuiltinESMExports();
    assert.equal(left, 0);
  }
}

test('a read that a rotation comes between misses no row and counts none twice', () => {
  for (const older of [false, true]) {
    for (const read of [(file) => new LogSegment(file).read(), (file, events) => events()]) {
      const { file, events } = bed();
      if (older) writeFileSync(`${file}.1.gz`, gzipSync(ev('older')));
      const want = read(file, events);
      assert.deepEqual(beside(file, 'before', () => assert.ok(new LogSegment(file).rotate(0)), () => read(file, events)), want);
      // The segment is there and the live file not yet emptied: a rotation half done.
      writeFileSync(file, ev('charlie'));
      const more = read(file, events);
      writeFileSync(`${file}.${older ? 3 : 2}.gz`, gzipSync(readFileSync(file)));
      const twice = [...more, ...JSON.parse(`[${ev('charlie')}]`)];
      assert.deepEqual(read(file, events), twice); // it never ends: read as it stands
      assert.deepEqual(beside(file, 'after', () => writeFileSync(file, ''), () => read(file, events)), more);
    }
  }
});

const USAGE = new URL('../dist/memory/usage.js', import.meta.url).href;

/** `count` processes that append one event after another until `stop` exists. */
async function writers(count, home, root, options, work) {
  const stop = join(home, 'stop');
  const code = `import { existsSync } from 'node:fs'; import { UsageLedger } from ${JSON.stringify(USAGE)};
    const [home, root, stop, me] = process.argv.slice(1);
    const until = Date.now() + 60000;
    for (let i = 0; !existsSync(stop) && Date.now() < until; i += 1) {
      new UsageLedger(home, root, ${JSON.stringify(options)}).append('w' + me, i % 5 ? 'recall_hit' : 'save', '${NOW}', i % 5 ? null : ['k' + i]);
      if (i === 0) process.stdout.write('on');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
    }`;
  const ends = [];
  const ready = [];
  for (let i = 0; i < count; i += 1) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, home, root, stop, String(i)], { stdio: ['ignore', 'pipe', 'inherit'] });
    ready.push(new Promise((done) => child.stdout.once('data', done)));
    ends.push(new Promise((done) => child.on('exit', done)));
  }
  await Promise.race([Promise.all(ready), Promise.all(ends)]);
  try {
    return work();
  } finally {
    writeFileSync(stop, '');
    assert.deepEqual(await Promise.all(ends), Array(count).fill(0));
  }
}

/** `run()` and the bytes of every whole file its last pass read: each pass ends with the live file. */
function watched(run) {
  const { readFileSync: real } = fs;
  let read = [];
  let ended = false;
  fs.readFileSync = (...args) => {
    const got = real(...args);
    if (typeof args[0] === 'number') {
      if (ended) read = [];
      read.push(Buffer.from(got));
      ended = got[0] !== 0x1f;
    }
    return got;
  };
  syncBuiltinESMExports();
  try {
    return [run(), read];
  } finally {
    fs.readFileSync = real;
    syncBuiltinESMExports();
  }
}

/** The answer of a new ledger over exactly these bytes. */
function parsedAgain(read) {
  const d = tmp();
  const led = new UsageLedger(d, join(d, 'store'));
  mkdirSync(dirname(led.path), { recursive: true });
  let n = 0;
  for (const raw of read) writeFileSync(raw[0] === 0x1f ? `${led.path}.${(n += 1)}.gz` : led.path, raw);
  const got = [[...led.weights(NOW)], led.skipped];
  rmSync(d, { recursive: true, force: true });
  return got;
}

for (const [name, options] of [['append', {}], ['append and fold', { foldLines: 40 }], ['append and rotate', { rotateBytes: 20_000 }]]) {
  test(`200 recalls while 8 processes ${name}`, async () => {
    const root = join(tmp(), 'store');
    mkdirSync(join(root, 'facts'), { recursive: true });
    for (const fact of ['alpha', 'bravo']) {
      writeFileSync(join(root, 'facts', `${fact}.md`), `---\nname: ${fact}\ndescription: walnut ${fact}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: null\nlinks: []\nkeywords:\n- own\n---\n\nbody\n`);
    }
    let asked = 0;
    const sizes = new Set();
    class Watched extends UsageLedger {
      weights(now) {
        const [got, read] = watched(() => super.weights(now));
        asked += 1;
        sizes.add(read.reduce((sum, raw) => sum + raw.length, 0));
        assert.deepEqual([[...got], this.skipped], parsedAgain(read));
        return got;
      }
    }
    const m = new Memory(root, { today: () => '2026-10-15', now: () => NOW, factories: { makeLedger: (home, store) => new Watched(home, store, options) } });
    await writers(8, homedir(), root, options, () => {
      for (let i = 0; i < 200; i += 1) assert.equal(m.recallOutcome('walnut', 2, 0, true).returned, 2);
    });
    assert.equal(asked, 200);
    assert.ok(sizes.size > 20, `the log changed under the reader: ${sizes.size}`);
  });
}

test('one recall makes one ledger, whichever way it takes', () => {
  const root = join(tmp(), 'store');
  mkdirSync(join(root, 'facts'), { recursive: true });
  // An old stamp and no keywords: the hit is written to the log and the fact is repaired.
  const text = "---\nname: walnut-oil\ndescription: walnut\ntype: project\ncreated: '2026-01-01'\nlast_recalled: '2026-01-02'\nlinks: []\n---\n\nbody\n";
  let made = 0;
  const makeLedger = (home, store) => {
    made += 1;
    return new UsageLedger(home, store);
  };
  for (const query of ['walnut', 'walnut-oil']) {
    writeFileSync(join(root, 'facts', 'walnut-oil.md'), text);
    const m = new Memory(root, { today: () => '2026-10-15', now: () => NOW, factories: { makeLedger } });
    for (const times of [1, 2]) {
      made = 0;
      assert.equal(m.recallOutcome(query, 2, 0, true).returned, 1);
      assert.equal(made, 1, `${query}, recall ${times}`);
    }
    assert.equal(m.repaired, 1);
  }
});
