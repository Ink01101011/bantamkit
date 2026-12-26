/**
 * `memory/atomicwrite.ts`: a file is replaced as a whole or not at all (J105-PT24). The Python twin
 * is `runtime-py/tests/test_atomicwrite.py`. `osfs.ts` reads each fs function when it is called, so a
 * test replaces it on `node:fs` and syncs the module's exports.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { pyWriteTextAtomic } from '../dist/memory/atomicwrite.js';
import { MemoryStore } from '../dist/memory/store.js';

const posix = { skip: process.platform === 'win32' ? 'signals and mode bits are POSIX' : false };
const url = (p) => JSON.stringify(new URL(`../dist/${p}`, import.meta.url).href);

function bed(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomicwrite-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Run `body` with `fs[name]` throwing `error`. */
function failing(name, error, body) {
  const real = fs[name];
  fs[name] = () => {
    throw error;
  };
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

const files = (dir) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true })
      .filter((p) => fs.statSync(path.join(dir, p)).isFile())
      .map((p) => [path.basename(p), fs.readFileSync(path.join(dir, p), 'utf8')]),
  );

test('a kill between the write and the rename leaves the old file', posix, (t) => {
  // platform-checked: `posix` skips this on Windows, where there is no SIGKILL.
  const dir = bed(t);
  const fact = ['project', 'one', 'the one fact of this store'];
  new MemoryStore(dir).save(...fact, 'old');
  const before = files(dir);
  const script = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { MemoryStore } from ${url('memory/store.js')};
fs.renameSync = () => { process.kill(process.pid, 'SIGKILL'); };
syncBuiltinESMExports();
new MemoryStore(process.argv[1]).save(...${JSON.stringify([...fact, 'new'])});`;
  const done = spawnSync(process.execPath, ['--input-type=module', '-e', script, dir], { encoding: 'utf8' });
  assert.equal(done.signal, 'SIGKILL', done.stderr);
  const after = files(dir);
  const left = Object.keys(after).filter((name) => !(name in before));
  for (const name of Object.keys(before)) assert.equal(after[name], before[name], name);
  // the killed save held the store's lock, which the next save takes over once it is stale
  assert.equal(left.filter((name) => name === 'store.lock').length, 1);
  // the temp holds the whole new file: the kill came after the write
  const temps = left.filter((name) => name !== 'store.lock');
  assert.equal(temps.length, 1);
  assert.match(temps[0], /^one\.md\.\d+\.[0-9a-f]{8}\.tmp$/);
  assert.ok(after[temps[0]].includes('new'));
});

test('a rename that fails leaves the old file and no temp', (t) => {
  const dir = bed(t);
  const target = path.join(dir, 'f.md');
  fs.writeFileSync(target, 'old');
  const error = Object.assign(new Error('EACCES: permission denied, rename'), { code: 'EACCES', errno: -13, syscall: 'rename' });
  failing('renameSync', error, () => assert.throws(() => pyWriteTextAtomic(target, 'new'), { name: 'PermissionError' }));
  assert.deepEqual(files(dir), { 'f.md': 'old' });
});

test('a write that fails names no file and leaves no temp', (t) => {
  const dir = bed(t);
  const error = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', errno: -28, syscall: 'write' });
  failing('writeSync', error, () =>
    assert.throws(() => pyWriteTextAtomic(path.join(dir, 'f.md'), 'new'), { message: '[Errno 28] No space left on device' }),
  );
  assert.deepEqual(files(dir), {});
});

test('an open that fails names the temp', (t) => {
  assert.throws(() => pyWriteTextAtomic(path.join(bed(t), 'none', 'f.md'), 'new'), {
    name: 'FileNotFoundError',
    filename: /f\.md\.\d+\.[0-9a-f]{8}\.tmp$/,
  });
});

test("the mode is the umask's", posix, (t) => {
  const dir = bed(t);
  for (const [mask, mode] of [[0o022, 0o644], [0o077, 0o600]]) {
    const old = process.umask(mask);
    try {
      pyWriteTextAtomic(path.join(dir, `${mask}.md`), 'x');
    } finally {
      process.umask(old);
    }
    assert.equal(fs.statSync(path.join(dir, `${mask}.md`)).mode & 0o777, mode);
  }
});
