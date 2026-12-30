// The lock behaviours of #351 (J101-1, J101-X) that `workflow-store.test.mjs` does not hold, on
// the store of a job. They were tested through the Shiftwork checkpoint until J105-BA7 removed it.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsMod, { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const { createJob, jobPath, readJob, withJob } = await import('../dist/workflow/store.js');

const job = (t) => {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-lock-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const path = jobPath(repo, 'job1');
  createJob(path, 'before');
  return { path, folder: join(repo, '.workflow', 'jobs') };
};
const swap = (patch) => {
  const saved = Object.fromEntries(Object.keys(patch).map((k) => [k, fsMod[k]]));
  Object.assign(fsMod, patch);
  syncBuiltinESMExports();
  return () => {
    Object.assign(fsMod, saved);
    syncBuiltinESMExports();
  };
};
const age = (path, seconds) => {
  const then = Date.now() / 1000 - seconds;
  utimesSync(path, then, then);
};
const line = (pid, host = hostname()) => `${pid}\n${host}\n0123456789abcdef\n`;
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid;
const write = (path, waitMs = 50) => withJob(path, () => 'after', { lockWaitMs: waitMs });
const locked = /is locked by /;

test('a lock whose line cannot be written is removed, and nothing is written', (t) => {
  const { path, folder } = job(t);
  const refuse = (code, syscall) => () => {
    throw Object.assign(new Error(code), { code, errno: -28, syscall });
  };
  const full = { writeSync: refuse('ENOSPC', 'write') };
  for (const patch of [full, { ...full, linkSync: refuse('EPERM', 'link') }]) {
    const restore = swap(patch);
    try {
      assert.throws(() => write(path), /job1\.json\.lock could not be made; nothing was written/);
    } finally {
      restore();
    }
    assert.equal(readJob(path), 'before');
    assert.deepEqual(readdirSync(folder), ['job1.json']);
  }
  write(path);
  assert.equal(readJob(path), 'after');
});

test('a holder that is not provably dead is waited on', (t) => {
  const { path } = job(t);
  for (const text of [line(process.pid), line(deadPid(), 'host-that-is-not-this-one.invalid'), `${deadPid()}\n`]) {
    writeFileSync(`${path}.lock`, text);
    assert.throws(() => write(path), locked, JSON.stringify(text));
    assert.equal(readFileSync(`${path}.lock`, 'utf8'), text);
  }
});

for (const [who, text] of [['a live 0.40.x holder', `${process.pid}\n`], ['a live holder on this host', line(process.pid)]]) {
  test(`${who} is waited on for ten windows, then taken`, (t) => {
    const { path } = job(t);
    const lock = `${path}.lock`;
    writeFileSync(lock, text);
    age(lock, 100);
    assert.throws(() => write(path), locked);
    age(lock, 400);
    write(path);
    assert.equal(readJob(path), 'after');
  });
}

test('an old lock with no line, or a part of one, is taken', (t) => {
  const { path, folder } = job(t);
  for (const text of ['', '4242\nho']) {
    writeFileSync(`${path}.lock`, text);
    age(`${path}.lock`, 3600);
    write(path);
    assert.deepEqual(readdirSync(folder), ['job1.json'], JSON.stringify(text));
  }
});

test('what is no lock is named at once, whatever stands there, and is never read to its end', { skip: process.platform === 'win32' }, (t) => {
  const { path, folder } = job(t);
  const lock = `${path}.lock`;
  const foreign = /is not a lock of bantamkit; nothing was written; move that file away, then call again$/;
  const things = {
    'a device': () => symlinkSync('/dev/zero', lock),
    'a pipe': () => assert.equal(spawnSync('mkfifo', [lock]).status, 0),
    'a folder': () => mkdirSync(lock),
    'a link to nothing': () => symlinkSync('nowhere', lock),
    'a huge file': () => {
      writeFileSync(lock, `${process.pid}\n`);
      truncateSync(lock, 3e9);
    },
    'a long host': () => writeFileSync(lock, `1\n${'h'.repeat(600)}`),
  };
  for (const [what, make] of Object.entries(things)) {
    make();
    const from = performance.now();
    assert.throws(() => write(path, 5000), foreign, what);
    assert.ok(performance.now() - from < 2500, `${what} is not waited for`);
    assert.deepEqual(readdirSync(folder), ['job1.json', 'job1.json.lock']);
    rmSync(lock, { recursive: true });
  }
  // the marker of a steal is judged by its age, as before
  writeFileSync(lock, line(deadPid()));
  symlinkSync('/dev/zero', `${lock}.steal`);
  try {
    write(path);
  } catch (e) {
    assert.match(e.message, locked);
  }
});

test('a steal waits for the marker another waiter holds', (t) => {
  const { path, folder } = job(t);
  writeFileSync(`${path}.lock`, line(deadPid()));
  writeFileSync(`${path}.lock.steal`, line(process.pid));
  assert.throws(() => write(path), locked);
  assert.deepEqual(readdirSync(folder).sort(), ['job1.json', 'job1.json.lock', 'job1.json.lock.steal']);
  writeFileSync(`${path}.lock.steal`, line(deadPid()));
  write(path);
  assert.deepEqual(readdirSync(folder), ['job1.json']);
});

test('a holder slower than the stale window keeps its lock young', (t) => {
  const { path } = job(t);
  const lock = `${path}.lock`;
  const { renameSync, statSync } = fsMod;
  const ages = [];
  const restore = swap({
    renameSync: (a, b) => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
      ages.push(Date.now() - statSync(lock).mtimeMs);
      return renameSync(a, b);
    },
  });
  try {
    withJob(path, () => 'after', { lockStaleMs: 300 });
  } finally {
    restore();
  }
  assert.equal(ages.length, 1);
  assert.ok(ages[0] < 300, JSON.stringify(ages));
});

test("only a dead or old writer's temp of this job is swept", (t) => {
  const { path, folder } = job(t);
  const dead = deadPid();
  const live = process.pid === 1 ? 2 : 1;
  const names = {
    [`job1.json.${dead}.0badc0de.tmp`]: false,
    [`job1.json.${live}.0badc0de.tmp`]: true,
    [`job1.json.${live}.0badc0df.tmp`]: false,
    [`other.json.${dead}.0badc0de.tmp`]: true,
    [`job1.json.${dead}.notahex.tmp`]: true,
  };
  for (const name of Object.keys(names)) writeFileSync(join(folder, name), '{"half":');
  age(join(folder, `job1.json.${live}.0badc0df.tmp`), 100);
  mkdirSync(join(folder, `job1.json.${dead}.0badc0dd.tmp`));
  write(path);
  const left = readdirSync(folder);
  for (const [name, kept] of Object.entries(names)) assert.equal(left.includes(name), kept, name);
  assert.ok(left.includes(`job1.json.${dead}.0badc0dd.tmp`), 'a folder is left');
});

test('a lock is never there without its line, and a disk without hard links has one all the same', (t) => {
  const { path, folder } = job(t);
  const lock = `${path}.lock`;
  const { existsSync, linkSync, statSync, writeSync } = fsMod;
  let writes = 0;
  let empty = 0;
  const looking = {
    writeSync: (...args) => {
      writes += 1;
      if (existsSync(lock) && statSync(lock).size === 0) empty += 1; // killed here, it would stay so
      return writeSync(...args);
    },
  };
  const links = [];
  const run = (more) => {
    const restore = swap({ ...looking, ...more });
    try {
      return withJob(path, () => {
        links.push(readFileSync(lock, 'utf8').split('\n')[0]);
        return 'after';
      });
    } finally {
      restore();
    }
  };
  run({});
  assert.ok(writes > 0);
  assert.equal(empty, 0);
  run({
    linkSync: () => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM', errno: -1, syscall: 'link' });
    },
  });
  assert.equal(empty, 1);
  assert.equal(fsMod.linkSync, linkSync);
  assert.deepEqual(links, [`${process.pid}`, `${process.pid}`]);
  assert.deepEqual(readdirSync(folder), ['job1.json']);
});
