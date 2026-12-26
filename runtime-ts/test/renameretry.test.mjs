/**
 * A rename over a file another process has open (`renameretry.ts`), with the platform and the rename
 * given. The Python half is in `runtime-py/tests/test_regularfile.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { RENAME_WAITS, renameRetried } from '../dist/renameretry.js';

const failing = (codes) => {
  const calls = [];
  const rename = () => {
    const code = codes[Math.min(calls.push(1), codes.length) - 1];
    if (code) throw Object.assign(new Error(code), { code });
  };
  return { calls, rename };
};

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`${code} on Windows is tried again until the rename goes through`, () => {
    const { calls, rename } = failing([code, code, null]);
    const waits = [];
    renameRetried(rename, 'win32', (ms) => waits.push(ms));
    assert.equal(calls.length, 3);
    assert.deepEqual(waits, RENAME_WAITS.slice(0, 2));
  });
}

test('a target that stays open: the refusal itself, after about a second in all', () => {
  const { calls, rename } = failing(['EPERM']);
  const started = performance.now();
  assert.throws(() => renameRetried(rename, 'win32'), { code: 'EPERM' });
  const ms = performance.now() - started;
  assert.equal(calls.length, RENAME_WAITS.length + 1);
  assert.equal(RENAME_WAITS.reduce((a, b) => a + b), 1000);
  assert.ok(RENAME_WAITS.every((w, i) => i === 0 || w > RENAME_WAITS[i - 1]));
  assert.ok(ms >= 950, String(ms));
});

test('another error is not tried again, and elsewhere nothing is', () => {
  for (const [code, platform] of [['ENOENT', 'win32'], ['EXDEV', 'win32'], ['EPERM', 'linux'], ['EBUSY', 'darwin']]) {
    const { calls, rename } = failing([code]);
    assert.throws(() => renameRetried(rename, platform, () => assert.fail('waited')), { code });
    assert.equal(calls.length, 1);
  }
});

test('every write that goes through osfs.renameSync has it', () => {
  // The platform is read once, when the module is loaded: a process of its own.
  const at = new URL('../dist/osfs.js', import.meta.url).href;
  const count = (platform) => {
    const code = `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
      Object.defineProperty(process, 'platform', { value: '${platform}' }); let n = 0;
      fs.renameSync = () => { if (++n < 3) throw Object.assign(new Error('x'), { code: 'EPERM' }); }; syncBuiltinESMExports();
      const { renameSync } = await import('${at}'); let threw = false;
      try { renameSync('a', 'b'); } catch { threw = true; } process.stdout.write(JSON.stringify([n, threw]));`;
    return JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).stdout);
  };
  assert.deepEqual(count('win32'), [3, false]);
  assert.deepEqual(count('linux'), [1, true]);
});
