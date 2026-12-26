/**
 * J94-7 (#316 G6: skilldraftcore): the two adapter rows generating it needed, run by Node (which
 * strips the types) and by the generated Python; `tests/j94_7.rs` holds Node's printed answers
 * (`fixtures/j94_7_probe.node.txt`, one line per environment the test sets):
 *
 * - `os.tmpdir()` under TMPDIR, TMP and TEMP set, unset, empty, with trailing slashes, `/`, `//`
 *   and a relative text;
 * - `fs.mkdtempSync(prefix)`: the name made (`p-` and six characters of `[A-Za-z0-9]`, as the
 *   answer's shape), and the error code of a prefix under a missing directory (ENOENT), under a
 *   file (ENOTDIR) and under a directory the caller cannot write (EACCES).
 *
 * `probe(dir)` answers one JSON line; no answer names `dir` or the six random characters. `dir`
 * holds, made beforehand: the directory `w`, the file `f` and the directory `ro` (mode 0o500). The
 * directory `mkdtempSync` makes is left in `w` for the test to check its mode (0o700).
 *
 *   TMPDIR=... TMP=... TEMP=... node -e "import('./tools/crabpot-bantamkit/tests/fixtures/j94_7_probe.ts')
 *     .then((m) => console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const SHAPE = /^p-[A-Za-z0-9]{6}$/;

function code(prefix: string): string {
  try {
    fs.mkdtempSync(prefix);
    return 'made';
  } catch (e) {
    return String((e as { code?: unknown }).code);
  }
}

export function probe(dir: string): Record<string, unknown> {
  const made = fs.mkdtempSync(path.join(dir, 'w', 'p-'));
  return {
    tmpdir: os.tmpdir(),
    made: path.dirname(made) === path.join(dir, 'w') && SHAPE.test(path.basename(made)),
    missing: code(path.join(dir, 'missing', 'p-')),
    file: code(path.join(dir, 'f', 'p-')),
    readOnly: code(path.join(dir, 'ro', 'p-')),
  };
}
