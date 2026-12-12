// #351 (J101-1): the shift-work checkpoint's write and lock durability, one test per item. Each
// test names the mutation that turns it red; the cross-runtime half is `--suite shiftwork` /
// `--suite shiftwork-draft` (`j101/...` specs). Every test works in a fresh temporary directory.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const sw = await import(new URL('shiftwork.js', dist));
const { fromJs, toJs } = await import(new URL('pyjson.js', dist));

const fresh = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-durability-')));
const unit = (id) => ({ id, title: id, brief_path: `briefs/${id}.md`, status: 'todo', role: 'implementer', depends_on: [], verify: 'true' });
const checkpoint = (path, ids = ['A']) => {
  const doc = {
    version: 1,
    job: { id: 'j', goal: 'g', done_definition: 'd', constraints: [] },
    plan: { cursor: ids[0], units: ids.map(unit) },
    state: { repo: { branch: 'b', head_sha: 'abc1234', dirty: false }, artifacts: [], external: [] },
    handoff: { next_action: 'n', open_questions: [], do_not: [] },
    history: [],
    retro: [],
  };
  writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
  return path;
};
const out = (path, id = 'A', options = {}) =>
  toJs(sw.clockOut(path, id, 'done', fromJs({}), fromJs({ unit: id, outcome: 'x' }), null, options));
const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
const TICKET = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };

// ------------------------------------------------------------------------------------- item 7

test('#351 item 7: a checkpoint path of "" or "." is refused before any lock is taken', () => {
  // clock_out locked `<cwd>.lock` in the PARENT before the read refused the path. Mutation: drop
  // `workingDirectoryRefusal` and each clock_out waits on the parent's lock and answers `locked`.
  const root = fresh();
  const work = join(root, 'work');
  mkdirSync(work);
  writeFileSync(join(root, 'work.lock'), '1\n');
  const home = process.cwd();
  process.chdir(work);
  try {
    for (const cp of ['', '.', './']) {
      for (const answer of [out(cp, 'A', { lockWaitMs: 50 }), toJs(sw.status(cp)), toJs(sw.planBatches(cp)), toJs(sw.clockIn(cp, null, {}))]) {
        assert.equal(answer.result, 'error', JSON.stringify(answer));
        assert.ok(answer.reason.startsWith('checkpoint unreadable: '), answer.reason);
      }
    }
    for (const cp of ['.', './']) {
      const drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs(cp), briefsDir: fromJs('b'), write: fromJs(true) }));
      assert.deepEqual(drafted, { result: 'error', reason: `checkpoint ${cp} already exists; shiftwork_draft never overwrites a job`, written: [] });
    }
  } finally {
    process.chdir(home);
  }
  assert.equal(readFileSync(join(root, 'work.lock'), 'utf8'), '1\n');
  assert.deepEqual(readdirSync(root).sort(), ['work', 'work.lock']);
  assert.deepEqual(readdirSync(work), []);
  rmSync(root, { recursive: true, force: true });
});

test('J101-X: a draft to an existing job with a trailing slash is refused', () => {
  // Item 4 of J101-R. Mutation: drop the `pyLexists(real)` test in `draftWriteLocked`: `cp.json`
  // holds the drafted job.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const before = readFileSync(path);
  const cp = `${path}/`;
  const drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs(cp), briefsDir: fromJs(join(root, 'b')), write: fromJs(true) }));
  assert.deepEqual(drafted, { result: 'error', reason: `checkpoint ${cp} already exists; shiftwork_draft never overwrites a job`, written: [] });
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(root), ['cp.json']);
  rmSync(root, { recursive: true, force: true });
});

test('J101-X: a directory checkpoint is refused before any lock', () => {
  // Item 6 of J101-R. Mutation: drop `targetIsDirectory` from `workingDirectoryRefusal`: the
  // clock_outs below create `a.lock`, `a/b.lock` and `sub.lock` beside the directories.
  const root = fresh();
  const work = join(root, 'a', 'b');
  mkdirSync(join(work, 'x'), { recursive: true });
  mkdirSync(join(root, 'sub'));
  const home = process.cwd();
  process.chdir(work);
  try {
    for (const cp of ['..', 'x/..', join(root, 'sub'), `${join(root, 'sub')}/`]) {
      for (const answer of [out(cp, 'A', { lockWaitMs: 50 }), toJs(sw.status(cp)), toJs(sw.planBatches(cp)), toJs(sw.clockIn(cp, null, {}))]) {
        assert.equal(answer.result, 'error', JSON.stringify([cp, answer]));
        assert.ok(answer.reason.startsWith('checkpoint unreadable: '), answer.reason);
      }
    }
    for (const cp of ['..', join(root, 'sub')]) {
      const drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs(cp), briefsDir: fromJs('bb'), write: fromJs(true) }));
      assert.ok(drafted.reason.endsWith(' already exists; shiftwork_draft never overwrites a job'), drafted.reason);
    }
  } finally {
    process.chdir(home);
  }
  assert.deepEqual(readdirSync(root).sort(), ['a', 'sub']);
  assert.deepEqual(readdirSync(join(root, 'a')), ['b']);
  assert.deepEqual(readdirSync(work), ['x']);
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 1

const fsMod = (await import('node:fs')).default;
const { syncBuiltinESMExports } = await import('node:module');
const swap = (patch) => {
  const saved = Object.fromEntries(Object.keys(patch).map((k) => [k, fsMod[k]]));
  Object.assign(fsMod, patch);
  syncBuiltinESMExports();
  return () => {
    Object.assign(fsMod, saved);
    syncBuiltinESMExports();
  };
};

test('#351 item 1: the temp is fsynced before the rename and the directory after it', () => {
  // Mutation: write the temp without `fsyncSync` or drop `pyFsyncDir`, and the order breaks.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const events = [];
  const { fsyncSync, fstatSync, renameSync } = fsMod;
  const restore = swap({
    fsyncSync: (fd) => {
      events.push(`fsync ${fstatSync(fd).isDirectory() ? 'dir' : 'file'}`);
      return fsyncSync(fd);
    },
    renameSync: (a, b) => {
      events.push(`replace ${String(b).split('/').pop()}`);
      return renameSync(a, b);
    },
  });
  try {
    assert.equal(out(path).result, 'ok');
  } finally {
    restore();
  }
  assert.deepEqual(events, ['fsync file', 'replace cp.json', 'fsync dir']);
  rmSync(root, { recursive: true, force: true });
});

test('#351 item 1: a failed fsync refuses with the checkpoint path and leaves the checkpoint', () => {
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const before = readFileSync(path);
  const restore = swap({
    fsyncSync: () => {
      throw Object.assign(new Error('EIO: i/o error, fsync'), { code: 'EIO', errno: -5, syscall: 'fsync' });
    },
  });
  let answer;
  try {
    answer = out(path);
  } finally {
    restore();
  }
  assert.deepEqual(answer, { result: 'error', reason: `checkpoint unwritable, last log line uncommitted: [Errno 5] Input/output error: '${path}'` });
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readdirSync(root).sort(), ['cp.json', 'cp.json.log.jsonl']);
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 5

test('#351 item 5: a lock whose pid line cannot be written is removed', () => {
  // Mutation: drop the `unlinkSync(lock)` in `acquireLock`: the lock stays and the next clock_out
  // waits and answers `checkpoint locked by another clock-out`.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'), ['A', 'B']);
  writeFileSync(`${path}.log.jsonl`, '{"event": "brief", "role": "implementer", "ts": "x", "unit": "B"}\n');
  const lock = `${path}.lock`;
  const { fstatSync, statSync, writeSync } = fsMod;
  const inoOf = (p) => {
    try {
      return statSync(p).ino;
    } catch {
      return null;
    }
  };
  const restore = swap({
    writeSync: (fd, ...rest) => {
      if (fstatSync(fd).ino === inoOf(lock)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', errno: -28, syscall: 'write' });
      return writeSync(fd, ...rest);
    },
  });
  const before = readFileSync(path);
  const logBefore = readFileSync(`${path}.log.jsonl`);
  let first;
  try {
    first = out(path);
  } finally {
    restore();
  }
  // J101-X (item 5 of J101-R): refused, nothing written (76a5d8a4 went on unlocked: `ok`)
  assert.deepEqual(first, { result: 'error', reason: `checkpoint lock unwritable, nothing written: ${lock}` });
  assert.deepEqual(readFileSync(path), before);
  assert.deepEqual(readFileSync(`${path}.log.jsonl`), logBefore);
  assert.equal(readdirSync(root).includes('cp.json.lock'), false);
  assert.equal(out(path, 'B', { lockWaitMs: 50 }).result, 'ok');
  assert.equal(out(path, 'A', { lockWaitMs: 50 }).result, 'ok');
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 2

const { spawnSync } = await import('node:child_process');
const { hostname } = await import('node:os');
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid;

test('#351 item 2: a dead holder on this host is taken at once', () => {
  // Mutation: drop the `pidAlive(...) === false` arm of `lockIsStale`: this clock_out waits and
  // answers `checkpoint locked by another clock-out`.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  writeFileSync(`${path}.lock`, `${deadPid()}\n${hostname()}\n0123456789abcdef\n`);
  const began = performance.now();
  assert.equal(out(path, 'A', { lockWaitMs: 3000 }).result, 'ok');
  assert.ok(performance.now() - began < 2500);
  assert.equal(readdirSync(root).includes('cp.json.lock'), false);
  rmSync(root, { recursive: true, force: true });
});

test('#351 item 2: a holder that is not provably dead is waited on', () => {
  for (const text of [
    `${process.pid}\n${hostname()}\n0123456789abcdef\n`,
    `${deadPid()}\nhost-that-is-not-this-one.invalid\n0123456789abcdef\n`,
    `${deadPid()}\n`,
  ]) {
    const root = fresh();
    const path = checkpoint(join(root, 'cp.json'));
    writeFileSync(`${path}.lock`, text);
    const answer = out(path, 'A', { lockWaitMs: 50 });
    assert.ok(String(answer.reason).startsWith('checkpoint locked by another clock-out'), JSON.stringify([text, answer]));
    assert.equal(readFileSync(`${path}.lock`, 'utf8'), text);
    rmSync(root, { recursive: true, force: true });
  }
});

test('#351 item 2: a live 0.40.x holder is given ten windows', () => {
  // Mutation: drop the `holder.legacy` arm of `lockIsStale`: the 100 s old lock is taken.
  const { utimesSync } = fsMod;
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  writeFileSync(`${path}.lock`, `${process.pid}\n`);
  let old = Date.now() / 1000 - 100;
  utimesSync(`${path}.lock`, old, old);
  assert.ok(String(out(path, 'A', { lockWaitMs: 50 }).reason).startsWith('checkpoint locked by another clock-out'));
  old = Date.now() / 1000 - 400;
  utimesSync(`${path}.lock`, old, old);
  assert.equal(out(path, 'A', { lockWaitMs: 50 }).result, 'ok');
  rmSync(root, { recursive: true, force: true });
});

test("J101-X: a user's lock file is refused at once and kept", () => {
  // Item 3 of J101-R: `clockOut('yarn')` beside an hour-old `yarn.lock` deleted it. Mutation: drop
  // the `lockForeign` test in `acquireLock` and `yarn.lock` is gone.
  const { utimesSync } = fsMod;
  const root = fresh();
  const user = join(root, 'yarn.lock');
  writeFileSync(user, '# THIS IS AN AUTOGENERATED FILE.\n# yarn lockfile v1\n');
  const old = Date.now() / 1000 - 3600;
  utimesSync(user, old, old);
  const home = process.cwd();
  process.chdir(root);
  let answer;
  let drafted;
  try {
    answer = toJs(sw.clockOut('yarn', 'A', 'done', fromJs({}), fromJs(null), null, { lockWaitMs: 50 }));
    drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs('yarn'), briefsDir: fromJs('b'), write: fromJs(true) }));
  } finally {
    process.chdir(home);
  }
  assert.deepEqual(answer, { result: 'error', reason: `checkpoint lock is a file no clock-out wrote, nothing written: ${user}` });
  assert.deepEqual(drafted, { result: 'error', reason: answer.reason, written: [] });
  assert.ok(readFileSync(user, 'utf8').startsWith('# THIS IS'));
  assert.deepEqual(readdirSync(root), ['yarn.lock']);
  for (const text of ['', '4242\nho']) {
    const path = checkpoint(join(root, 'cp.json'));
    writeFileSync(`${path}.lock`, text);
    utimesSync(`${path}.lock`, old, old);
    assert.equal(out(path, 'A', { lockWaitMs: 50 }).result, 'ok', JSON.stringify(text));
    assert.equal(readdirSync(root).includes('cp.json.lock'), false);
  }
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 3

test('#351 item 3: a steal waits for the marker another waiter holds', () => {
  // Mutation: unlink the stale lock without `<lock>.steal` (2ea1bd8e's steal): the first
  // clock_out takes the lock while another waiter (this process, alive) holds the marker.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  writeFileSync(`${path}.lock`, `${deadPid()}\n${hostname()}\n0123456789abcdef\n`);
  writeFileSync(`${path}.lock.steal`, `${process.pid}\n${hostname()}\nfedcba9876543210\n`);
  assert.ok(String(out(path, 'A', { lockWaitMs: 50 }).reason).startsWith('checkpoint locked by another clock-out'));
  assert.deepEqual(readdirSync(root).sort(), ['cp.json', 'cp.json.lock', 'cp.json.lock.steal']);
  writeFileSync(`${path}.lock.steal`, `${deadPid()}\n${hostname()}\nfedcba9876543210\n`);
  assert.equal(out(path, 'A', { lockWaitMs: 50 }).result, 'ok');
  assert.deepEqual(readdirSync(root).sort(), ['cp.json', 'cp.json.log.jsonl']);
  rmSync(root, { recursive: true, force: true });
});

test('#351 item 3: a holder whose lock was taken writes nothing and leaves the other lock', () => {
  // Mutation: drop the `stillHeld` check before the temp (the answer is ok) or in `releaseLock`
  // (the other writer's lock is unlinked).
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const before = readFileSync(path);
  const lock = `${path}.lock`;
  const robber = '1\nrobber.invalid\nfedcba9876543210\n';
  const { fstatSync, statSync, writeSync } = fsMod;
  const inoOf = (p) => {
    try {
      return statSync(p).ino;
    } catch {
      return null;
    }
  };
  const restore = swap({
    writeSync: (fd, ...rest) => {
      const n = writeSync(fd, ...rest);
      if (fstatSync(fd).ino === inoOf(lock)) writeFileSync(lock, robber);
      return n;
    },
  });
  let answer;
  try {
    answer = out(path);
  } finally {
    restore();
  }
  assert.deepEqual(answer, { result: 'error', reason: `checkpoint lock lost to another clock-out, last log line uncommitted: ${lock}` });
  assert.deepEqual(readFileSync(path), before);
  assert.equal(readFileSync(lock, 'utf8'), robber);
  const last = JSON.parse(readFileSync(`${path}.log.jsonl`, 'utf8').trim().split('\n').pop());
  assert.equal(last.event, 'uncommitted');
  rmSync(root, { recursive: true, force: true });
});

test('J101-X: a live holder on this host is waited on below the cap, taken past it', () => {
  // BLOCKER 1 of J101-R. Mutation: drop the `alive === true` arm of `lockIsStale`: the 100 s old
  // lock is taken (a holder frozen after its fence would then overwrite the taker's update).
  const { utimesSync } = fsMod;
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const text = `${process.pid}\n${hostname()}\n0123456789abcdef\n`;
  writeFileSync(`${path}.lock`, text);
  let old = Date.now() / 1000 - 100;
  utimesSync(`${path}.lock`, old, old);
  assert.ok(String(out(path, 'A', { lockWaitMs: 50 }).reason).startsWith('checkpoint locked by another clock-out'));
  assert.equal(readFileSync(`${path}.lock`, 'utf8'), text);
  old = Date.now() / 1000 - 400;
  utimesSync(`${path}.lock`, old, old);
  assert.equal(out(path, 'A', { lockWaitMs: 50 }).result, 'ok');
  assert.equal(readdirSync(root).includes('cp.json.lock'), false);
  rmSync(root, { recursive: true, force: true });
});

test('J101-X: a holder whose temp was swept before its rename answers lock lost', () => {
  // Mutation: drop the `stillHeld` test in `clockOutLocked`'s catch: the answer names the
  // checkpoint as missing (`[Errno 2] No such file or directory`).
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const before = readFileSync(path);
  const lock = `${path}.lock`;
  const robber = '1\nrobber.invalid\nfedcba9876543210\n';
  const { renameSync, unlinkSync } = fsMod;
  const restore = swap({
    renameSync: (a, b) => {
      if (String(b) === path) {
        writeFileSync(lock, robber);
        unlinkSync(a);
      }
      return renameSync(a, b);
    },
  });
  let answer;
  try {
    answer = out(path);
  } finally {
    restore();
  }
  assert.deepEqual(answer, { result: 'error', reason: `checkpoint lock lost to another clock-out, last log line uncommitted: ${lock}` });
  assert.deepEqual(readFileSync(path), before);
  assert.equal(readFileSync(lock, 'utf8'), robber);
  assert.deepEqual(readdirSync(root).sort(), ['cp.json', 'cp.json.lock', 'cp.json.log.jsonl']);
  rmSync(root, { recursive: true, force: true });
});

test('J101-X: a draft whose lock was taken writes no checkpoint', () => {
  // Item 7 of J101-R. Mutation: drop the `held` fence in `landed`: the answer is a written draft.
  const root = fresh();
  const lock = join(root, 'job.json.lock');
  const robber = '1\nrobber.invalid\nfedcba9876543210\n';
  const { fstatSync, statSync, writeSync } = fsMod;
  const inoOf = (p) => {
    try {
      return statSync(p).ino;
    } catch {
      return null;
    }
  };
  const restore = swap({
    writeSync: (fd, ...rest) => {
      const n = writeSync(fd, ...rest);
      if (fstatSync(fd).ino === inoOf(lock)) writeFileSync(lock, robber);
      return n;
    },
  });
  let drafted;
  try {
    drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs(join(root, 'job.json')), briefsDir: fromJs(join(root, 'b')), write: fromJs(true) }));
  } finally {
    restore();
  }
  assert.equal(drafted.result, 'error');
  assert.equal(drafted.reason, `checkpoint lock lost to another clock-out, checkpoint not written: ${lock}`);
  assert.equal(readdirSync(root).includes('job.json'), false);
  assert.equal(readFileSync(lock, 'utf8'), robber);
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 4

test('#351 item 4: a holder slower than the window keeps its lock young', () => {
  // Mutation: drop the `beatStart` in `acquireLock`: the lock is about 900 ms old when the
  // rename, which sleeps three windows (`lockStaleMs` 300), wakes.
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const lock = `${path}.lock`;
  const { renameSync, statSync } = fsMod;
  const ages = [];
  const restore = swap({
    renameSync: (a, b) => {
      if (String(b) === path) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
        ages.push(Date.now() - statSync(lock).mtimeMs);
      }
      return renameSync(a, b);
    },
  });
  let answer;
  try {
    answer = out(path, 'A', { lockStaleMs: 300 });
  } finally {
    restore();
  }
  assert.equal(answer.result, 'ok');
  assert.equal(ages.length, 1);
  assert.ok(ages[0] < 300, JSON.stringify(ages));
  assert.equal(readdirSync(root).includes('cp.json.lock'), false);
  rmSync(root, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------- item 6

test("#351 item 6: only a dead or old writer's temp of this checkpoint is swept", () => {
  // Mutation: drop `sweepLeftovers`: the dead writer's temp stays.
  const { utimesSync } = fsMod;
  const root = fresh();
  const path = checkpoint(join(root, 'cp.json'));
  const dead = deadPid();
  const live = process.pid === 1 ? 2 : 1;
  const names = {
    [`cp.json.${dead}.0badc0de.tmp`]: false,
    [`cp.json.${live}.0badc0de.tmp`]: true,
    [`cp.json.${live}.0badc0df.tmp`]: false,
    [`other.json.${dead}.0badc0de.tmp`]: true,
    [`cp.json.${dead}.notahex.tmp`]: true,
  };
  for (const name of Object.keys(names)) writeFileSync(join(root, name), '{"half":');
  const old = Date.now() / 1000 - 100;
  utimesSync(join(root, `cp.json.${live}.0badc0df.tmp`), old, old);
  mkdirSync(join(root, `cp.json.${dead}.0badc0dd.tmp`));
  assert.equal(out(path).result, 'ok');
  const left = readdirSync(root);
  for (const [name, kept] of Object.entries(names)) assert.equal(left.includes(name), kept, name);
  assert.ok(left.includes(`cp.json.${dead}.0badc0dd.tmp`));
  rmSync(root, { recursive: true, force: true });
});
