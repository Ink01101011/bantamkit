/**
 * How a host's file is replaced (`src/hostfile.ts`, `writeHostFile`; #316 J105-PT87). The Python half
 * is `runtime-py/tests/test_hostfile_write.py`, test for test. A killed writer is a child process
 * that exits inside the write, so nothing of its clean-up runs.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { backup, InstallError, writeHostFile } from '../dist/hostfile.js';
import { parseJson } from '../dist/pyjson.js';

const MINE = '{"mcpServers": {"mine": {"env": {"KEY": "secret"}}}}\n';
const OURS = parseJson('{"ours": 1}');
const posix = { skip: process.platform === 'win32' };

/** Writes the host file `argv[1]` and dies in it: at the first byte, or before the mode is carried. */
const KILLED = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [path, at, hostfile, pyjson] = process.argv.slice(1);
const { writeHostFile } = await import(hostfile);
const { parseJson } = await import(pyjson);
process.umask(0o022);
fs[at] = (to) => {
  if (typeof to === 'string' && at === 'writeFileSync') fs.closeSync(fs.openSync(to, 'w'));
  process.exit(9);
};
syncBuiltinESMExports();
writeHostFile(path, parseJson('{"theirs": 1}'));
`;

function killedWriter(path, at) {
  const urls = ['hostfile', 'pyjson'].map((name) => new URL(`../dist/${name}.js`, import.meta.url).href);
  const done = spawnSync(process.execPath, ['--input-type=module', '-e', KILLED, path, at, ...urls], { encoding: 'utf8' });
  assert.equal(done.status, 9, done.stderr);
}

/** `body(path)` over a host file of mode 0600 in a folder of its own. */
function withFile(body) {
  const folder = fs.mkdtempSync(join(tmpdir(), 'bk-hostfile-'));
  const path = join(folder, 'mcp.json');
  fs.writeFileSync(path, MINE);
  fs.chmodSync(path, 0o600);
  try {
    body(path, folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** `body()` while `fs[name]` is `stub(the real one)`. */
function patched(name, stub, body) {
  const real = fs[name];
  fs[name] = stub(real);
  syncBuiltinESMExports();
  try {
    body();
  } finally {
    fs[name] = real;
    syncBuiltinESMExports();
  }
}

const text = (path) => fs.readFileSync(path, 'utf8');
const beside = (folder) => fs.readdirSync(folder).filter((n) => n !== 'mcp.json').sort();

test("another writer's half-written temp is never renamed onto the file", () => {
  withFile((path, folder) => {
    const secondWriterFirst = (real) => (from, to) => {
      killedWriter(path, 'writeFileSync');
      real(from, to);
    };
    patched('renameSync', secondWriterFirst, () => writeHostFile(path, OURS));
    assert.equal(text(path), '{\n  "ours": 1\n}\n');
    assert.equal(beside(folder).length, 1); // the killed writer's own
  });
});

test("the temp has the old file's mode from its first moment", posix, () => {
  withFile((path, folder) => {
    killedWriter(path, 'chmodSync');
    const left = beside(folder);
    assert.equal(left.length, 1);
    assert.equal(fs.statSync(join(folder, left[0])).mode & 0o777, 0o600);
    assert.equal(text(path), MINE);
  });
});

test("a new file gets the umask's mode", posix, () => {
  withFile((_path, folder) => {
    const before = process.umask(0o022);
    try {
      writeHostFile(join(folder, 'new.json'), OURS);
    } finally {
      process.umask(before);
    }
    assert.equal(fs.statSync(join(folder, 'new.json')).mode & 0o777, 0o644);
  });
});

test('a rename that fails leaves the file and no temp', () => {
  withFile((path, folder) => {
    const refuse = () => (from) => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES', errno: -13, syscall: 'rename', path: from });
    };
    patched('renameSync', refuse, () => {
      assert.throws(() => writeHostFile(path, OURS), (e) => e instanceof InstallError && e.message.startsWith('cannot write '));
    });
    assert.equal(text(path), MINE);
    assert.deepEqual(beside(folder), []);
  });
});

test('only a temp a killed run left is removed', () => {
  withFile((path, folder) => {
    const ended = spawnSync(process.execPath, ['-e', '']).pid;
    const old = new Date(Date.now() - 7_200_000);
    const gone = [`mcp.json.${ended}.0123abcd.bantamkit-tmp`, 'mcp.json.bantamkit-tmp'];
    const kept = [
      `mcp.json.${ended}.89abcdef.bantamkit-tmp`, // young: a writer on another machine
      `other.json.${ended}.0123abcd.bantamkit-tmp`,
      'mcp.json.mine.bantamkit-tmp',
    ];
    if (process.platform !== 'win32') kept.push(`mcp.json.${process.pid}.0123abcd.bantamkit-tmp`);
    for (const name of [...gone, ...kept]) {
      fs.writeFileSync(join(folder, name), '{}');
      if (!name.includes('89abcdef')) fs.utimesSync(join(folder, name), old, old);
    }
    writeHostFile(path, OURS);
    assert.deepEqual(beside(folder), kept.sort());
  });
});

test("a dangling link at the backup's name is passed over", (t) => {
  withFile((path, folder) => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const dated = `${path}.backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    try {
      fs.symlinkSync(join(folder, 'nowhere'), dated);
    } catch {
      t.skip('no right to make a link');
      return;
    }
    assert.equal(backup(path), `${dated}.1`);
    assert.equal(text(`${dated}.1`), MINE);
    assert.ok(!fs.existsSync(join(folder, 'nowhere')));
  });
});

// #316 J105-PT88: the backup holds the same keys. libuv makes the copy with the source's mode itself (the
// Python half kills a run between the copy and its mode); what can be asked here is that it makes it anew.
test("the backup has the file's mode, and never replaces another run's", posix, () => {
  withFile((path, folder) => {
    let mine = '';
    const otherFirst = (real) => (from, to, ...how) => {
      fs.writeFileSync(to, 'theirs');
      mine = to;
      real(from, to, ...how);
    };
    patched('copyFileSync', otherFirst, () => {
      assert.throws(() => backup(path), (e) => e instanceof InstallError && e.message === `cannot back up ${path}: [Errno 17] File exists: '${mine}'`);
    });
    assert.equal(text(mine), 'theirs');
    const made = backup(path);
    assert.equal(fs.statSync(made).mode & 0o777, 0o600);
    assert.deepEqual([text(made), text(path), beside(folder).length], [MINE, MINE, 2]);
  });
});
