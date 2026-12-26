/**
 * The seam of `criticpoints.ts` and `criticvariants.ts` (#316 J105-PT63): the CPython string methods
 * those two apply to values a manifest holds, and the one call that starts `git`; and of
 * `criticverdict.ts` and `criticrun.ts` (J105-PT64): the transcripts, the text a payload sha hashes, a
 * caller's row hook, the order of point ids (`criticstats.ts` too).
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml` whose Python half IS the CPython call, and whose Node half
 * below ports it.
 *
 * FORCED: a JS number is a double, so a whole float in a payload is written `1`, not `1.0`, and
 * integer-like keys of an object come first.
 */
import { spawnSync } from 'node:child_process';
import { constants } from 'node:os';

import { pyBelow } from './budgetseams.js';
import { pyEq, pyHashable, pyInt, pyTypeName } from './contractseams.js';
import type { ReplayRow } from './criticstats.js';
import { BantamError } from './errors.js';
import { gitStart, gitProgram, programEnv } from './gitsafe.js';
import {
  parseWindowsPath,
  pyDecodeUtf8,
  pyIsDir,
  pyJoin,
  pyOSErrorMessage,
  pyReadText,
  pyScandirNames,
  PyUnicodeDecodeError,
  sortedPathNames,
} from './memory/pyfs.js';
import { dumpJsValue, parseJsonPlainHostDepth, PyBuiltinValueError, PyJSONDecodeError } from './pyjson.js';
import { cmpCodepoint, pyRepr } from './pysem.js';

function typeError(sentence: string): Error {
  const error = new Error(sentence);
  error.name = 'TypeError';
  return error;
}

/** `text.count(part)`: the empty string stands once before each code point and once at the end. */
export function pyCount(text: string, part: unknown): number {
  if (typeof part !== 'string') throw typeError(`must be str, not ${pyTypeName(part)}`);
  return part === '' ? Array.from(text).length + 1 : text.split(part).length - 1;
}

/** `text.replace(old, new)`: every occurrence, `new` taken literally. */
export function pySubstitute(text: string, old: unknown, replacement: unknown): string {
  for (const [at, value] of [old, replacement].entries()) {
    if (typeof value !== 'string') {
      throw typeError(`replace() argument ${at + 1} must be str, not ${pyTypeName(value)}`);
    }
  }
  if (old === '') return ['', ...Array.from(text), ''].join(replacement as string);
  return text.split(old as string).join(replacement as string);
}

/** `value in holder`. */
export function pyIn(value: unknown, holder: unknown): boolean {
  if (typeof holder === 'string') {
    if (typeof value === 'string') return holder.includes(value);
    throw typeError(`'in <string>' requires string as left operand, not ${pyTypeName(value)}`);
  }
  if (Array.isArray(holder)) return holder.some((item) => pyEq(item, value));
  if (pyTypeName(holder) !== 'dict') throw typeError(`argument of type '${pyTypeName(holder)}' is not iterable`);
  pyHashable(value);
  return typeof value === 'string' && Object.hasOwn(holder as object, value);
}

/** `str(e)` of the KeyError, TypeError or ValueError that `read()` raises, null when it raises none. */
export function pyRefusal(read: () => void): string | null {
  try {
    read();
  } catch (error) {
    if (error instanceof Error && ['KeyError', 'TypeError', 'ValueError'].includes(error.name)) return error.message;
    throw error;
  }
  return null;
}

/** `PureWindowsPath(path).root` and whether `..` is one of its `parts`, on every host. */
export function pyWindowsShape(path: string): [string, boolean] {
  const { root, tail } = parseWindowsPath(path);
  return [root, tail.includes('..')];
}

/** Why `gitShow` did not run: `gitStart` had no answer for the working folder. */
const GIT_UNREAD = "git could not read this folder's configuration";

/**
 * `subprocess.run(["git", "show", "--end-of-options", spec], capture_output=True, text=True,
 * encoding="utf-8", check=True)`: `[stdout, null]`, or `[null, str(e)]` for the `OSError` or `CalledProcessError` it
 * raises. It starts as `gitStart` says; the message leaves those arguments out. As CPython's text mode, both streams are strict UTF-8 with
 * universal newlines.
 */
export function gitShow(spec: string): [string, null] | [null, string] {
  const argv = ['git', 'show', '--end-of-options', spec];
  const start = gitProgram() === null ? { args: [], env: programEnv() } : gitStart(process.cwd());
  if (start === null) return [null, GIT_UNREAD];
  const done = spawnSync(argv[0]!, [...start.args, ...argv.slice(1)], {
    env: start.env,
    stdio: ['inherit', 'pipe', 'pipe'],
    maxBuffer: Infinity,
    windowsHide: true,
  });
  if (done.error) return [null, pyOSErrorMessage(done.error, argv[0])];
  const stdout = pyDecodeUtf8(done.stdout).replace(/\r\n?/g, '\n');
  pyDecodeUtf8(done.stderr);
  if (done.status === 0) return [stdout, null];
  const command = `Command '[${argv.map(pyRepr).join(', ')}]'`;
  if (done.signal === null) return [null, `${command} returned non-zero exit status ${done.status}.`];
  return [null, `${command} died with <Signals.${done.signal}: ${constants.signals[done.signal]}>.`];
}

/** `sorted(Path(directory).glob("*.json"))` as strings: none for a folder that is not there. */
export function transcriptFiles(directory: string): string[] {
  if (!pyIsDir(directory)) return [];
  const names = pyScandirNames(directory).filter((name) => name.endsWith('.json'));
  return sortedPathNames(names).map((name) => pyJoin(directory, name));
}

/** `json.loads(Path(path).read_text(encoding="utf-8"))`: `[value, null]`, or `[null, str(e)]` of its `ValueError`. */
export function readTranscript(path: string): [unknown, string | null] {
  try {
    return [parseJsonPlainHostDepth(pyReadText(path)), null];
  } catch (error) {
    if (
      error instanceof PyJSONDecodeError ||
      error instanceof PyBuiltinValueError ||
      error instanceof PyUnicodeDecodeError
    ) {
      return [null, error.message];
    }
    throw error;
  }
}

/** `int(value)`. FORCED: a whole number no double holds is refused, for a rounded seed is another seed. */
export function recordedInt(value: unknown): number {
  const read = typeof value === 'bigint' ? Number.NaN : pyInt(value);
  if (typeof value === 'bigint' || (typeof value === 'string' && !Number.isSafeInteger(read))) {
    throw new BantamError(`a transcript records the number ${value}, which JavaScript cannot hold exactly`);
  }
  return read;
}

/** `json.dumps(payload, ensure_ascii=False, sort_keys=sort_keys)`: the text a payload sha hashes. */
export function payloadText(payload: unknown, sortKeys: boolean): string {
  return dumpJsValue(payload, { ensureAscii: false, sortKeys });
}

/** `sorted(ids)` of point ids, the manifest's own values: texts by code point, numbers by size, no mix. */
export function sortedIds(ids: readonly unknown[]): unknown[] {
  return [...ids].sort((a, b) => {
    if (typeof a === 'string' && typeof b === 'string') return cmpCodepoint(a, b);
    if (pyBelow(a, b)) return -1;
    return pyBelow(b, a) ? 1 : 0;
  });
}

/** `on_row(row)`; a promise it answers is awaited. */
export async function tellRow(onRow: unknown, row: ReplayRow): Promise<void> {
  await (onRow as (row: ReplayRow) => unknown)(row);
}
