/**
 * J95-2 (#316 G7: statusline): the adapter row generating it needed, run by Node (which strips
 * the types) and by the generated Python; `tests/j95_2.rs` holds Node's printed answer
 * (`fixtures/j95_2_probe.node.txt`):
 *
 * - `Buffer.allocUnsafe(n)`: a writable buffer of `n` bytes, filled by `readSync` and cut with
 *   `subarray(0, filled)`, as statusline's `readTail` does: the last `cap` bytes of a file, a
 *   partial first line dropped, the bytes the size `fstat` reported (never read past it);
 * - the error code a directory (EISDIR on the read) and a missing file (ENOENT on the open)
 *   answer.
 *
 * `probe(dir)` answers one JSON line; no answer names `dir`. `dir` holds, made beforehand: the
 * files `empty` (no bytes), `small` (`ab\ncd`), `long` (`xyz\n0123456789\nlast`) and `nonl`
 * (thirteen `a`), and the directory `sub`.
 *
 *   node -e "import('./tools/crabpot-bantamkit/tests/fixtures/j95_2_probe.ts')
 *     .then((m) => console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

function tail(path: string, cap: number): Buffer {
  const fd = openSync(path, 'r');
  let data: Buffer;
  try {
    const size = fstatSync(fd).size;
    const start = size > cap ? size - cap : 0;
    const length = size - start;
    const buffer = Buffer.allocUnsafe(length);
    let filled = 0;
    while (filled < length) {
      const got = readSync(fd, buffer, filled, length - filled, start + filled);
      if (got === 0) break;
      filled += got;
    }
    data = buffer.subarray(0, filled);
    if (start > 0) {
      const cut = data.indexOf(0x0a);
      data = cut < 0 ? Buffer.alloc(0) : data.subarray(cut + 1);
    }
  } finally {
    closeSync(fd);
  }
  return data;
}

function answer(path: string, cap: number): string {
  try {
    const data = tail(path, cap);
    const bytes: number[] = [];
    for (let i = 0; i < data.length; i++) bytes.push(data[i]!);
    return `${data.length}:${bytes.join(',')}`;
  } catch (e) {
    return `throw ${String((e as { code?: unknown }).code)}`;
  }
}

export function probe(dir: string): Record<string, string | number> {
  return {
    unsafeLength: Buffer.allocUnsafe(7).length,
    empty: answer(join(dir, 'empty'), 8),
    small: answer(join(dir, 'small'), 8),
    smallCut: answer(join(dir, 'small'), 4),
    long: answer(join(dir, 'long'), 8),
    longWhole: answer(join(dir, 'long'), 64),
    nonl: answer(join(dir, 'nonl'), 4),
    sub: answer(join(dir, 'sub'), 8),
    missing: answer(join(dir, 'missing'), 8),
  };
}
