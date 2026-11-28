/**
 * #316 G5 (J93-4): the two places in shift-work's I/O half where the hand-written Python and this
 * port resolve a path differently today, kept apart so the generated module changes neither
 * side's answer. ts2py does not compile this file; each function reaches Python through an
 * adapter row (`tools/ts2py-bantamkit/ts2py.toml`) whose body is `shiftwork.py`'s code as it
 * stood before J93-4, so Python answers as it did and Node answers as it does.
 *
 * Both are UNRULED DIVERGENCES (J93-4), pinned in `--suite shiftwork` (`lib/shiftwork_j93.mjs`,
 * `unruled/...`) and reported to the orchestrator; neither is chosen here.
 *
 *   D1  a follow-up `brief_path` through `..`: Node joins with `path.join`, which folds
 *       `nosuch/..` away, and Python with `root / brief`, which leaves `..` to the OS, so
 *       `briefs/nosuch/../F1.md` is a file on Node and `not a file` on Python.
 *   D2  the repo root of a checkpoint path holding `..`: Node starts from `path.resolve`, which
 *       folds `..`, and Python from `Path.absolute()`, which keeps it, so the two walk different
 *       ancestors (a relay probe runs in a different directory, a follow-up brief is looked for
 *       under a different root).
 *   D3  the path a draft's write-side refusal names in its OS error: Node names it as the caller
 *       spelled it (`file//job.json`, `./b/./a.md`), Python as `pathlib` normalises it
 *       (`file/job.json`, `b/a.md`), because `_at` was handed `Path(checkpoint)`.
 */
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { pyExists, pyIsFile } from './memory/pyfs.js';

/** A lone surrogate: a high one not followed by a low one, or a low one not preceded by a high one. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/**
 * #260: where a follow-up's `brief_path` is resolved — the nearest ancestor of the checkpoint's
 * directory (itself included) holding a `.git` entry, else that directory. No `git` is run. D2.
 */
export function repoRoot(path: string): string {
  const start = dirname(resolve(path));
  for (let candidate = start; ; candidate = dirname(candidate)) {
    if (pyExists(join(candidate, '.git'))) return candidate;
    if (dirname(candidate) === candidate) return start;
  }
}

/**
 * #260/D2: is a follow-up's `brief`, under `root`, a file? J93-2: a path holding a NUL or a lone
 * surrogate names no file (`Path.is_file` answers False for both); a U+FFFD-substituted name is
 * never tested in its place, nor the OS call let throw. D1.
 */
export function followUpBriefIsFile(root: string, brief: string): boolean {
  const target = isAbsolute(brief) ? brief : join(root, brief);
  return !(target.includes('\0') || LONE_SURROGATE.test(target)) && pyIsFile(target);
}

/**
 * #226: the path a draft's write-side refusal names inside its OS error (`_at`'s filename slot):
 * as the caller spelled it. D3.
 */
export function draftErrorPath(path: string): string {
  return path;
}
