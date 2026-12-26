/**
 * What the machine under the harness decides and neither runtime does: how its disk compares two
 * spellings of one name, and which sort its V8 has. A literal that depends on one of these is held
 * for each answer; it is never left out without a note.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Whether the disk of `dir` opens the folder `made` under the name `asked`. */
function opens(dir, made, asked) {
  const probe = join(dir, 'spelling-probe');
  rmSync(probe, { recursive: true, force: true });
  mkdirSync(join(probe, made), { recursive: true });
  const yes = existsSync(join(probe, asked));
  rmSync(probe, { recursive: true, force: true });
  return yes;
}

/** `CaseProbe` and `caseprobe` are one name (macOS and Windows as they come; not Linux). */
export const foldsCase = (dir) => opens(dir, 'CaseProbe', 'caseprobe');

/** A composed and a decomposed letter are one name (APFS; not Linux, whose names are bytes). */
export const foldsNormalForms = (dir) => opens(dir, 'cafe\u0301', 'caf\u00e9');

/**
 * Whether this V8's sort makes the calls the compiled Python makes. The runtime follows the V8 of
 * Node 26, which sorts these three with 3 calls; the V8 of Node 20 and 22 needs 4. Both orders are
 * the same for a comparator that is consistent; with NaN each V8 has an order of its own.
 */
export const V8_SORTS_AS_THE_RUNTIME = (() => {
  let calls = 0;
  [24, 36, 9].sort((a, b) => {
    calls += 1;
    return a - b;
  });
  return calls === 3;
})();
