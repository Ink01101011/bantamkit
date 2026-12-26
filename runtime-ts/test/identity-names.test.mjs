// The digest of a tree that holds a file name that is not UTF-8 (POSIX; APFS refuses to create one,
// so the filesystem is stood in for). The name goes into the digest as its real bytes, as
// `runtime-py/tests/test_build_identity.py` holds for Python over a real file.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';

import { packFileCount, treeDigest } from '../dist/mcp/identity.js';

test('a name that is not UTF-8 is opened and hashed as its bytes', { skip: process.platform === 'win32' }, () => {
  const root = '/stand-in';
  const name = Buffer.from([0x61, 0xff, 0x2e, 0x70, 0x79]); // b'a\xff.py'
  const real = { readdirSync: fs.readdirSync, statSync: fs.statSync, readFileSync: fs.readFileSync };
  const entry = (shown) => ({
    name: shown,
    isDirectory: () => false,
    isFile: () => true,
    isSymbolicLink: () => false,
  });
  fs.statSync = (path, ...rest) => (path === root ? { isDirectory: () => true } : real.statSync(path, ...rest));
  fs.readdirSync = (path, options) =>
    path === root || path === `${root}/`
      ? [entry(options.encoding === 'buffer' ? name : name.toString('utf8'))]
      : real.readdirSync(path, options);
  fs.readFileSync = (path, ...rest) =>
    Buffer.isBuffer(path) && path.equals(Buffer.concat([Buffer.from(`${root}/`), name]))
      ? Buffer.from('x')
      : real.readFileSync(path, ...rest);
  syncBuiltinESMExports();
  try {
    const expected = createHash('sha256').update(name).update('\0' + '1\0').update('x').digest('hex');
    assert.deepEqual(treeDigest(root), { digest: `sha256:${expected}`, files: 1 });
    assert.equal(packFileCount(root), 1);
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
});
