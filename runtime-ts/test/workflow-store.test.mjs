// The lock and the store of a job (J105-BA1). Each test works in a folder of its own; the writers
// that race or die are processes of their own, because the lock is between processes.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fsMod, { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const STORE = new URL('../dist/workflow/store.js', import.meta.url).href;
const { createJob, jobPath, listJobs, readJob, StoreError, withJob } = await import(STORE);

const fresh = (t) => {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-store-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  return repo;
};
const job = (repo, id = 'job1', text = '{"n":0}\n') => {
  const path = jobPath(repo, id);
  createJob(path, text);
  return path;
};
const names = (repo) => readdirSync(join(repo, '.workflow', 'jobs')).sort();
/** The message of the StoreError that `call` throws. */
const refusal = (call) => {
  try {
    call();
  } catch (e) {
    assert.ok(e instanceof StoreError, e?.stack);
    return e.message;
  }
  return assert.fail('nothing was refused');
};
/** Replace functions of node:fs until the answer is called. */
const swap = (patch) => {
  const saved = Object.fromEntries(Object.keys(patch).map((k) => [k, fsMod[k]]));
  Object.assign(fsMod, patch);
  syncBuiltinESMExports();
  return () => {
    Object.assign(fsMod, saved);
    syncBuiltinESMExports();
  };
};
/** A module text run by a Node process of its own; `store` is the module under test. */
const child = (t, body, ...args) => {
  const source = `import * as store from ${JSON.stringify(STORE)};\nconst args = process.argv.slice(1);\n${body}`;
  const proc = spawn(process.execPath, ['--input-type=module', '-e', source, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  // platform-checked: SIGKILL only has to end the process, which TerminateProcess does too.
  t.after(() => proc.kill('SIGKILL'));
  let err = '';
  proc.stderr.on('data', (d) => (err += d));
  const closed = once(proc, 'close').then(([code, signal]) => ({ code, signal, err }));
  return { proc, closed, said: () => once(proc.stdout, 'data') };
};
/** The bytes of a lock as `lockContent` writes them. */
const lockLine = (pid, host = hostname()) => `${pid}\n${host}\n0123456789abcdef\n`;
const age = (path, seconds) => {
  const then = new Date(Date.now() - seconds * 1000);
  utimesSync(path, then, then);
};
/** The pid of a process that has ended and was waited for. */
const deadPid = async (t) => {
  const { proc, closed } = child(t, '');
  await closed;
  return proc.pid;
};

test('jobPath is one safe file per id; listJobs gives the ids and nothing else', (t) => {
  const repo = fresh(t);
  assert.equal(jobPath(repo, 'job.1'), join(repo, '.workflow', 'jobs', 'job.1.json'));
  for (const bad of ['../x', 'a/b', '', '.hidden', 'CON']) assert.throws(() => jobPath(repo, bad), { code: 'invalid-input' });
  assert.deepEqual(listJobs(repo), []);
  job(repo, 'b');
  job(repo, 'a');
  for (const other of ['a.json.lock', 'a.json.12.0123abcd.tmp', 'notes.txt', '.x.json']) {
    writeFileSync(join(repo, '.workflow', 'jobs', other), 'x');
  }
  assert.deepEqual(listJobs(repo), ['a', 'b']);
});

test('createJob makes the folder and never overwrites', (t) => {
  const repo = fresh(t);
  const path = job(repo, 'job1', '{"é":1}\n');
  assert.equal(readFileSync(path, 'utf8'), '{"é":1}\n');
  assert.equal(refusal(() => createJob(path, 'new')), `${path} exists; a job is never overwritten: use another job.id`);
  assert.equal(readJob(path), '{"é":1}\n');
  assert.deepEqual(names(repo), ['job1.json']);
});

test('createJob: of two processes that create one job, one wins', async (t) => {
  const repo = fresh(t);
  const path = jobPath(repo, 'job1');
  const body = `try { store.createJob(args[0], args[1]); console.log('made'); } catch (e) { console.log(e.message); }`;
  const runs = ['one', 'two', 'three', 'four'].map((text) => {
    const c = child(t, body, path, text);
    return Promise.all([c.said(), c.closed]).then(([[out]]) => ({ text, out: String(out).trim() }));
  });
  const done = await Promise.all(runs);
  const made = done.filter((d) => d.out === 'made');
  assert.equal(made.length, 1, JSON.stringify(done));
  assert.equal(readJob(path), made[0].text);
  for (const d of done) if (d !== made[0]) assert.match(d.out, / exists; a job is never overwritten/);
});

test('createJob: a file that appears while it waits for the lock is kept', (t) => {
  // Mutation: drop the second `refuseExisting`, the one under the lock.
  const repo = fresh(t);
  const path = jobPath(repo, 'job1');
  const { openSync } = fsMod;
  const restore = swap({
    openSync: (p, ...rest) => {
      if (String(p).endsWith('.lock')) writeFileSync(path, 'theirs');
      return openSync(p, ...rest);
    },
  });
  try {
    assert.match(refusal(() => createJob(path, 'ours')), / exists; /);
  } finally {
    restore();
  }
  assert.equal(readJob(path), 'theirs');
  assert.deepEqual(names(repo), ['job1.json']);
});

test('withJob writes what change gives, leaves the file alone for null, and lets go when change throws', (t) => {
  const repo = fresh(t);
  const path = job(repo);
  assert.equal(withJob(path, (text) => `${text}x`), '{"n":0}\nx');
  assert.equal(readJob(path), '{"n":0}\nx');
  const { ino, mtimeNs } = statSync(path, { bigint: true });
  assert.equal(withJob(path, () => null), null);
  assert.throws(() => withJob(path, () => { throw new TypeError('mine'); }), { name: 'TypeError', message: 'mine' });
  const now = statSync(path, { bigint: true });
  assert.deepEqual([now.ino, now.mtimeNs], [ino, mtimeNs]);
  assert.deepEqual(names(repo), ['job1.json']);
});

test('two processes that write at once lose no change (200 rounds)', async (t) => {
  // Mutation: read the text before the lock and hand that to `change`.
  const repo = fresh(t);
  const path = job(repo);
  const body = `for (let i = 0; i < 100; i++) store.withJob(args[0], (text) => JSON.stringify({ n: JSON.parse(text).n + 1 }) + '\\n', { lockWaitMs: 60000 });`;
  const ends = await Promise.all([child(t, body, path).closed, child(t, body, path).closed]);
  for (const end of ends) assert.equal(end.code, 0, end.err);
  assert.equal(readJob(path), '{"n":200}\n');
  assert.deepEqual(names(repo), ['job1.json']);
});

test('a reader during writes sees a whole file each time', async (t) => {
  // Mutation: write `real` itself instead of a temp file.
  const repo = fresh(t);
  const whole = (c) => `${c.repeat(300_000)}\n`;
  const path = job(repo, 'job1', whole('a'));
  const body = `for (let i = 0; i < 150; i++) store.withJob(args[0], () => (i % 2 ? 'a' : 'b').repeat(300000) + '\\n');`;
  const writer = child(t, body, path);
  let ended = null;
  writer.closed.then((end) => (ended = end));
  const seen = new Set();
  while (ended === null) {
    const text = readJob(path);
    assert.ok(text === whole('a') || text === whole('b'), `a part of a file: ${text.length} characters`);
    seen.add(text[0]);
    await new Promise((go) => setImmediate(go));
  }
  assert.equal(ended.code, 0, ended.err);
  assert.deepEqual([...seen].sort(), ['a', 'b'], 'the reader ran during the writes');
});

test('a stale lock is taken over: its process is gone, or it is old and from another host', async (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const lock = `${path}.lock`;
  writeFileSync(lock, lockLine(await deadPid(t)));
  withJob(path, () => 'one');
  writeFileSync(lock, lockLine(1, 'another-host'));
  age(lock, 31);
  withJob(path, () => 'two');
  assert.equal(readJob(path), 'two');
  assert.deepEqual(names(repo), ['job1.json']);
});

test('a lock that is held: the wait ends with the holder and the time, and nothing is written', async (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const holder = child(t, `store.withJob(args[0], () => { process.stdout.write('held'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); return null; });`, path);
  await holder.said();
  let ran = false;
  const said = refusal(() => withJob(path, () => { ran = true; return 'x'; }, { lockWaitMs: 1100 }));
  const found = said.match(/^(.*) is locked by process (\d+) for (\d+) s; nothing was written; call again$/);
  assert.ok(found, said);
  assert.deepEqual([found[1], Number(found[2])], [path, holder.proc.pid]);
  assert.ok(Number(found[3]) >= 1, said);
  assert.equal(ran, false);
  assert.equal(readJob(path), '{"n":0}\n', 'a reader needs no lock');
  assert.ok(existsSync(`${path}.lock`), 'the lock of the other process stays');
  // platform-checked: SIGKILL only has to end the process, which TerminateProcess does too.
  holder.proc.kill('SIGKILL');
  await holder.closed;
  withJob(path, () => 'after');
  assert.equal(readJob(path), 'after');
});

test('the time in "locked" is not shortened by the heartbeat of the holder', (t) => {
  // Mutation: use `seen.ageMs` alone.
  const repo = fresh(t);
  const path = job(repo);
  const lock = `${path}.lock`;
  writeFileSync(lock, lockLine(process.pid));
  const { openSync } = fsMod;
  const restore = swap({
    openSync: (p, ...rest) => {
      if (p === lock) age(lock, 0);
      return openSync(p, ...rest);
    },
  });
  try {
    assert.match(refusal(() => withJob(path, () => 'x', { lockWaitMs: 1050 })), / for 1 s; /);
  } finally {
    restore();
  }
  age(lock, 40);
  assert.match(refusal(() => withJob(path, () => 'x', { lockWaitMs: 0 })), / for 40 s; /);
});

test('a lock lost before the rename: nothing is written, and the lock of the winner stays', (t) => {
  // Mutation: drop the `stillHeld` test in `land`.
  const repo = fresh(t);
  const path = job(repo);
  const theirs = lockLine(1, 'another-host');
  const said = refusal(() => withJob(path, () => { writeFileSync(`${path}.lock`, theirs); return 'late'; }));
  assert.equal(said, `the lock on ${path} was taken over; nothing was written; call again`);
  assert.equal(readJob(path), '{"n":0}\n');
  assert.equal(readFileSync(`${path}.lock`, 'utf8'), theirs);
  assert.deepEqual(names(repo), ['job1.json', 'job1.json.lock']);
});

test('a lock lost between the check and the rename, its temp swept by the winner, reads as lock lost', (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const { renameSync, unlinkSync } = fsMod;
  const restore = swap({
    renameSync: (from, to) => {
      unlinkSync(from);
      writeFileSync(`${path}.lock`, lockLine(1, 'another-host'));
      return renameSync(from, to);
    },
  });
  try {
    assert.equal(refusal(() => withJob(path, () => 'late')), `the lock on ${path} was taken over; nothing was written; call again`);
  } finally {
    restore();
  }
  assert.equal(readJob(path), '{"n":0}\n');
});

test('a writer killed before its rename leaves no temp file after the next call', async (t) => {
  // platform-checked: SIGKILL only has to end the process, which TerminateProcess does too.
  // Mutation: drop `sweepLeftovers`.
  const repo = fresh(t);
  const path = job(repo);
  const killed = child(
    t,
    `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
     fs.renameSync = () => process.kill(process.pid, 'SIGKILL'); syncBuiltinESMExports();
     store.withJob(args[0], () => 'half done');`,
    path,
  );
  await killed.closed;
  assert.deepEqual(names(repo).map((n) => n.replace(/\.\d+\.[0-9a-f]{8}\./, '.PID.HEX.')), ['job1.json', 'job1.json.PID.HEX.tmp', 'job1.json.lock']);
  assert.equal(readJob(path), '{"n":0}\n');
  withJob(path, () => null);
  assert.deepEqual(names(repo), ['job1.json']);
});

test('the temp file is synced before the rename and the folder after it', { skip: process.platform === 'win32' }, (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const events = [];
  const { fsyncSync, fstatSync, renameSync } = fsMod;
  const restore = swap({
    fsyncSync: (fd) => {
      events.push(fstatSync(fd).isDirectory() ? 'sync folder' : 'sync file');
      return fsyncSync(fd);
    },
    renameSync: (from, to) => {
      events.push('rename');
      return renameSync(from, to);
    },
  });
  try {
    withJob(path, () => 'x');
  } finally {
    restore();
  }
  assert.deepEqual(events, ['sync file', 'rename', 'sync folder']);
});

test('no file, a folder, or bytes that are not UTF-8: refused with no lock made', (t) => {
  const repo = fresh(t);
  const folder = join(repo, '.workflow', 'jobs');
  const missing = jobPath(repo, 'gone');
  const none = `no job at ${missing}; open one with workflow_draft, or see the jobs with workflow_status {}`;
  assert.equal(refusal(() => readJob(missing)), none);
  assert.equal(refusal(() => withJob(missing, () => 'x')), none);
  assert.equal(existsSync(join(repo, '.workflow')), false);
  mkdirSync(folder, { recursive: true });
  assert.match(refusal(() => withJob(folder, () => 'x')), /could not be read: .*; nothing was changed; correct that, then call again$/);
  writeFileSync(jobPath(repo, 'bad'), Buffer.from([0x7b, 0xff]));
  assert.match(refusal(() => withJob(jobPath(repo, 'bad'), () => 'x')), /is not a valid job: it is not UTF-8 text; nothing was changed; restore the file from a copy$/);
  assert.deepEqual(names(repo), ['bad.json']);
  assert.deepEqual(readdirSync(join(repo, '.workflow')), ['jobs']);
});

test('a file at the place of the lock that is no lock is named and kept', (t) => {
  const repo = fresh(t);
  const path = job(repo);
  writeFileSync(`${path}.lock`, '# my notes\n');
  assert.equal(refusal(() => withJob(path, () => 'x')), `${path}.lock is not a lock of bantamkit; nothing was written; move that file away, then call again`);
  assert.equal(readFileSync(`${path}.lock`, 'utf8'), '# my notes\n');
});

test('a folder that takes no new file: refused before change runs', { skip: process.platform === 'win32' || process.getuid() === 0 }, (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const folder = join(repo, '.workflow', 'jobs');
  chmodSync(folder, 0o555);
  let ran = false;
  try {
    assert.match(refusal(() => withJob(path, () => { ran = true; return 'x'; })), /\.lock could not be made; nothing was written; /);
  } finally {
    chmodSync(folder, 0o755);
  }
  assert.equal(ran, false);
  assert.deepEqual(names(repo), ['job1.json']);
});

test('a link that leads out of the project: read, never written', { skip: process.platform === 'win32' }, (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const text = readJob(path);
  const inProject = (name, make) => {
    const folder = join(repo, 'other', name);
    mkdirSync(folder, { recursive: true });
    make(folder);
    return join(folder, '.workflow', 'jobs', 'job1.json');
  };
  const state = join(repo, '.workflow');
  const out = [
    inProject('all', (f) => symlinkSync(state, join(f, '.workflow'))),
    inProject('jobs', (f) => (mkdirSync(join(f, '.workflow')), symlinkSync(join(state, 'jobs'), join(f, '.workflow', 'jobs')))),
    inProject('file', (f) => (mkdirSync(join(f, '.workflow', 'jobs'), { recursive: true }), symlinkSync(path, join(f, '.workflow', 'jobs', 'job1.json')))),
  ];
  for (const link of out) {
    assert.equal(readJob(link), text);
    let ran = false;
    assert.match(refusal(() => withJob(link, () => { ran = true; return 'x'; })), /job1\.json leads out of the project, to .*; nothing was written; delete the link/);
    assert.equal(ran, false);
  }
  const none = join(repo, 'gone');
  const dangling = inProject('dangling', (f) => symlinkSync(none, join(f, '.workflow')));
  assert.match(refusal(() => createJob(dangling, 'x')), / leads out of the project, to /);
  assert.match(refusal(() => createJob(out[0].replace('job1', 'job2'), 'x')), / leads out of the project, to /);
  assert.equal(existsSync(none), false);
  assert.deepEqual(names(repo), ['job1.json']);
  assert.equal(readJob(path), text);
  // a link to itself leads nowhere: the error of the system, also below another name of the project
  symlinkSync(repo, join(repo, 'alias'));
  const loop = inProject('loop', (f) => symlinkSync('.workflow', join(f, '.workflow'))).replace(repo, join(repo, 'alias'));
  assert.match(refusal(() => createJob(loop, 'x')), / could not be written: /);
  // inside the project a link is a place like any other
  const inside = inProject('inside', (f) => (mkdirSync(join(f, 'state')), symlinkSync('state', join(f, '.workflow'))));
  createJob(inside, 'x');
  withJob(inside, () => 'y');
  assert.equal(readJob(inside), 'y');
});

test('a job reached by a link: the link stays, and both names share one lock', { skip: process.platform === 'win32' }, (t) => {
  const repo = fresh(t);
  const path = job(repo);
  const link = join(repo, 'link.json');
  symlinkSync(path, link);
  withJob(link, () => {
    assert.ok(existsSync(`${path}.lock`));
    return 'x';
  });
  assert.equal(fsMod.lstatSync(link).isSymbolicLink(), true);
  assert.equal(readJob(path), 'x');
});
