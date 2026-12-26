/**
 * J95-7B (#316 G7: the hook dispatch): the adapter rows generating it needed, run by Node (which
 * strips the types) and by the generated Python; `tests/j95_7b.rs` holds Node's printed answer
 * (`fixtures/j95_7b_probe.node.txt`):
 *
 * - `fs.writeFileSync(fd, string)`: the string's UTF-8 (a lone surrogate as U+FFFD's bytes) at the
 *   descriptor's position, the descriptor left open (a second call writes after the first), as
 *   the hook's ledger write does inside `openSync(tmp, 'wx')` / `closeSync`;
 * - `fs.writeFileSync(path, string)` with no options: Node's default encoding, `'utf8'`;
 * - `hash.update(string)` with no encoding, on a hash held in a variable (a chain lowers to one
 *   call): `'utf8'`, the same digest as naming it;
 * - `hash.update(string, 'latin1')`: the low byte of each UTF-16 code unit, over a buffer walked
 *   as latin1 (every byte its own character), a character past U+00FF and an astral one.
 *
 * `probe(dir)` answers one JSON line; no answer names `dir`. `dir` holds, made beforehand, the
 * file `bytes.bin` (the five bytes FF 00 80 0A 41).
 *
 *   node -e "import('./tools/crabpot-bantamkit/tests/fixtures/j95_7b_probe.ts')
 *     .then((m) => console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function probe(dir: string): Record<string, string> {
  const fdFile = join(dir, 'fd.txt');
  const fd = openSync(fdFile, 'wx');
  try {
    writeFileSync(fd, 'aé');
    writeFileSync(fd, '\ud800z');
  } finally {
    closeSync(fd);
  }
  const plain = join(dir, 'plain.txt');
  writeFileSync(plain, 'é\ud800\ud83d\ude00');
  const text = 'a\u0000é\ud83d\ude00';
  const walked = readFileSync(join(dir, 'bytes.bin')).toString('latin1');
  const h = createHash('sha256');
  for (const line of walked.split('\n')) {
    h.update(line, 'latin1');
    h.update('\n', 'latin1');
  }
  const d = createHash('sha256');
  d.update(text);
  return {
    fd: readFileSync(fdFile).toString('hex'),
    plain: readFileSync(plain).toString('hex'),
    utf8Default: d.digest('hex'),
    utf8Named: createHash('sha256').update(text, 'utf8').digest('hex'),
    latin1Walk: h.digest('hex'),
    latin1Wide: createHash('sha256').update('Āx\ud83d\ude00', 'latin1').digest('hex'),
  };
}
