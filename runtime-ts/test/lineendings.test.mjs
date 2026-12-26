import './_sandbox.mjs';

// J105-PT76 (owner ruling Q2, 2026-12-12): one line ending. Every writer puts LF on disk on every
// platform, and every reader still accepts CRLF. The win32 arm is forced by `process.platform`,
// which the writers read at the call.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const pyfs = await import('../dist/memory/pyfs.js');
const { pyWriteTextAtomic } = await import('../dist/memory/atomicwrite.js');

function onWin32(run) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
  try {
    return run();
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
}

test('every text writer puts LF on disk on win32 too', () => {
  const bed = mkdtempSync(join(tmpdir(), 'bk-lf-'));
  try {
    const writers = {
      pyWriteText: (p) => pyfs.pyWriteText(p, 'a\nb\n'),
      pyAppendText: (p) => pyfs.pyAppendText(p, 'a\nb\n'),
      pyWriteTextExclusive: (p) => pyfs.pyWriteTextExclusive(p, 'a\nb\n'),
      pyWriteExclusiveSynced: (p) => pyfs.pyWriteExclusiveSynced(p, 'a\nb\n', true),
      pyWriteTextAtomic: (p) => pyWriteTextAtomic(p, 'a\nb\n'),
    };
    for (const [name, write] of Object.entries(writers)) {
      const path = join(bed, name);
      onWin32(() => write(path));
      assert.equal(readFileSync(path, 'utf8'), 'a\nb\n', name);
    }
    assert.equal(onWin32(() => pyfs.pyNewlineOut('a\nb')), 'a\nb');
  } finally {
    rmSync(bed, { recursive: true, force: true });
  }
});

test('a CRLF file and a lone CR read as LF', () => {
  const bed = mkdtempSync(join(tmpdir(), 'bk-lf-'));
  try {
    const path = join(bed, 'x.md');
    writeFileSync(path, 'a\r\nb\rc\n');
    assert.equal(pyfs.pyReadText(path), 'a\nb\nc\n');
  } finally {
    rmSync(bed, { recursive: true, force: true });
  }
});

// `atomicwrite.ts` asked `path.sep`, which no test can turn: the source is held instead.
test('no writer translates LF to CRLF', () => {
  for (const file of ['atomicwrite.ts', 'pyfs.ts']) {
    const source = readFileSync(new URL(`../src/memory/${file}`, import.meta.url), 'utf8');
    const found = source.match(/replace\(\/\\n\/g, '\\r\\n'\)/g) ?? [];
    assert.equal(found.length, file === 'pyfs.ts' ? 1 : 0, `${file}: only toCrlf may`);
  }
});
