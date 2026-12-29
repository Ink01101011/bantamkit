/**
 * The update record on disk, and the five-state line `bantamkit_status` prints from it.
 *
 * THE PORT OF `runtime-py/src/bantamkit/updatecheck.py`, AND THE SENTENCES ARE COPIED FROM IT
 * BYTE FOR BYTE. That module's docstring carries the whole argument — why no reader here may
 * reach the network (`selfupdate.py:29-31`, measured: one registry GET is 1.5x to 100x an
 * entire 0.09 s cold stdio boot), why a newer version existing is NOT a degraded condition,
 * why there is NO TTL in a reader, and why the date is sliced rather than rendered. It is not
 * restated here; read it there. What belongs HERE is the part that could not be copied. That
 * includes *Two stamps, and which one dates which number* (J62-13, 2026-09-21): an ENTRY may
 * carry a `checked_at` of its own — when that registry last answered — and the record's own
 * `checked_at` is the fallback for an entry that has none. `checkedDate` SELECTS one of the
 * two and then applies the single shape rule to whatever it selected.
 *
 * EXACTLY ONE THING DIFFERS FROM THE REFERENCE, and it is a genuinely different object rather
 * than a different spelling of one: `KEY` is `npm` here and `pypi` there, because npm and
 * PyPI are two registries that can disagree at one version number — job56 shipped a record
 * that day where they did. The record carries both, each runtime reads its own, and the split
 * is the `docs/porting.md` divergence row J57-5 registers, the same genuinely-different-object
 * as `--update`'s URL row.
 *
 * `PROGRAM` IS DECLARED HERE RATHER THAN IMPORTED, AND THAT IS NOT A SECOND SOURCE OF TRUTH.
 * `test/selfupdate.test.mjs` pins that `cli.ts` is the ONLY module in `src/` importing
 * `selfupdate.ts` — the structural half of AS-7(b), which says a dependency-free toolbox must
 * not grow a network call on a path a host reaches. This module is reached by
 * `bantamkit_status`, which is exactly such a path, so importing the module that owns the one
 * `fetch` in this runtime would break that gate for a five-word constant. The equality is
 * pinned in `test/updatecheck.test.mjs` instead, where importing both is free, the way the
 * reference pins `updatecheck.PROGRAM is selfupdate.PROGRAM`.
 *
 * `compareVersions` IS IMPORTED, because ordering is the part that can be WRONG. It comes from
 * `versioncmp.ts` (J97-2; `npminstall.ts` before), which is where it lives and which
 * `npminstall.ts` and `selfupdate.ts` re-export rather than own — so this is the same function
 * the flag uses, not a copy that agrees today. There is no second comparator in this codebase and
 * this module does not add one; `0.9.0` against `0.10.0` is the pair that says so, and
 * `test/updatecheck.test.mjs` both runs it and pins structurally that nothing comparator-shaped
 * is defined here.
 *
 * COMPILED TO PYTHON (#316 G9, J97-2): `_generated/updatecheck.py`, under the shim
 * `bantamkit/updatecheck.py`. The read, the JSON parse and the update command are
 * `updateseams.ts` (not compiled), where each runtime answers from its own library: U1-U4 of
 * J97-1 are as the owner ruled them on 2026-12-10, one answer on both (J97-L).
 *
 * NO NEW DEPENDENCY: `node:os`, `node:path` and modules of this package (`node:fs` and `node:url`
 * are reached through `updateseams.ts`). The `str.format` substitution of the sentences is
 * `versionseams.fill`, the one `--update` uses too.
 *
 * Layer 5 (Composition): this module reads one file off the operator's home directory and
 * exists to be called from `mcp/status.ts`. It imports no MCP surface and reaches no network.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

import { nestedDeeperThan, PARSE_JSON_DEPTH } from './jsondepth.js';
import { parseRecordText, readRecordText, RECORD_KEY, updateCommand } from './updateseams.js';
import { compareVersions } from './versioncmp.js';
import { fill, trimText } from './versionseams.js';

export { compareVersions, updateCommand };

/**
 * The command the operator types — the one word that is true on npm and on PyPI both.
 *
 * Equal to `selfupdate.PROGRAM` by construction and by a test, never by an import: see the
 * module docstring. A sentence naming a PACKAGE could not be byte-identical across runtimes,
 * because the PyPI distribution is `bantamkit` and the npm package is `bantamkit-mcp`.
 */
export const PROGRAM = 'bantamkit-mcp';

/**
 * The key of the record THIS runtime reads. Divergent by construction: the reference reads
 * `pypi`. Registered as a `docs/porting.md` divergence row by J57-5. Since J97-2 it is the seam
 * `updateseams.RECORD_KEY`, so the compiled Python module reads `pypi` as the reference does.
 */
export const KEY: string = RECORD_KEY;

/**
 * The two path components, spelled once. `.bantamkit` under a HOME is this toolbox's own
 * directory; `.bantamkit` under a cwd is a memory store, and this module never builds one.
 */
export const RECORD_DIR = '.bantamkit';
export const RECORD_NAME = 'update-check.json';

// --- the sentences ------------------------------------------------------------------------
// Copied from `runtime-py/src/bantamkit/updatecheck.py` byte for byte. Changing one is a
// change to both runtimes and to the conformance suite, never to this file alone.

/**
 * No record at all. The state of a machine that has never been checked and of one that has
 * been offline since it was installed — deliberately the same state, because they are the same
 * fact about what is known.
 */
export const UPDATE_NEVER = 'update: never checked.';

/**
 * The whole point of the feature. `{latest}` and `{installed}` are BOTH here so the reader can
 * falsify the claim, the same reason `selfupdate.COMPARISON` carries both.
 */
export const UPDATE_AVAILABLE =
  'update: {program} {installed} is running; the package index has {latest} — run ' +
  '`{command}`, then reconnect the host.';

/** Names the date because the record may be months old. */
export const UPDATE_CURRENT = 'update: {program} {installed} is current as of {date}.';

/**
 * A real state, not a curiosity: a checkout build, or a release not yet published, lands here —
 * the same pair `selfupdate.AHEAD` exists for.
 */
export const UPDATE_AHEAD =
  'update: {program} {installed} is ahead of the package index, which has {latest}.';

/**
 * One sentence for every malformed shape. It does not name WHICH shape: the operator cannot act
 * differently on any of them, and a per-shape sentence would be N more strings to port.
 */
export const UPDATE_UNREADABLE = 'update: the update record could not be read.';

// --- the states ----------------------------------------------------------------------------
// The names are what the non-ruled conformance companion compares: given one record and one
// running version, both runtimes must land in the SAME state, whichever key each one read.

export const STATE_NEVER = 'never';
export const STATE_AVAILABLE = 'available';
export const STATE_CURRENT = 'current';
export const STATE_AHEAD = 'ahead';
export const STATE_UNREADABLE = 'unreadable';
export const STATES = [
  STATE_NEVER,
  STATE_AVAILABLE,
  STATE_CURRENT,
  STATE_AHEAD,
  STATE_UNREADABLE,
] as const;

/** One of the five above. */
export type State = (typeof STATES)[number];

// --- what the loader found -------------------------------------------------------------------
// Three outcomes and not two, because "there is no file" and "there is a file I cannot read" are
// different sentences. Collapsing them would print `never checked` over a corrupted record,
// which is the one wrong thing a reader of this file can do.

export const SOURCE_ABSENT = 'absent';
export const SOURCE_UNREADABLE = 'unreadable';
export const SOURCE_RECORD = 'record';

/** One of the three above. */
export type Source = typeof SOURCE_ABSENT | typeof SOURCE_UNREADABLE | typeof SOURCE_RECORD;

/**
 * `0.36.0`, and `0.31.0rc1` too — a first component of digits and dotted parts after it.
 * NOT a PEP 440 or semver parse: a parser is a second, larger thing for two runtimes to
 * reproduce exactly, in service of strings neither writer can produce. `v1.2.3` and `nightly`
 * are not versions here, and neither registry serves either.
 */
const VERSION = /^[0-9]+(?:\.[0-9A-Za-z_+-]+)*$/;
/** A longer text is no version; a line that shows one holds a command after it. */
const VERSION_MAX = 64;
/** A larger record is not read: it holds two short entries. */
export const RECORD_MAX = 1024 * 1024;

/** Whether `text` is a version, for the record's reader and for `--update`, which hands it to an installer. */
export function isVersion(text: string): boolean {
  return text.length <= VERSION_MAX && VERSION.test(text);
}

/**
 * The `YYYY-MM-DD` prefix, and only the prefix. Whatever follows it is the writer's business:
 * this module never renders a date, it slices one. A rendered date would make the two runtimes
 * disagree on a machine set to another locale.
 */
const DATE_PREFIX = /^([0-9]{4}-[0-9]{2}-[0-9]{2})/;

// The read is `updateseams.readRecordText` (J97-2): a fatal UTF-8 decode that strips one BOM,
// as the reference's `utf-8-sig`. Its doc comment carries the argument for both settings.

/**
 * Which of the five states, and the one line that says so.
 *
 * Both halves are returned because the conformance gate needs the STATE (the bit that must not
 * differ between runtimes) while `bantamkit_status` needs the LINE (the bit an operator reads).
 * Deriving either from the other would be a second decision somewhere.
 */
export interface UpdateStatus {
  state: State;
  line: string;
}

/** What `loadRecord` found, and the record if it found one. */
export interface LoadedRecord {
  source: Source;
  record: Record<string, unknown> | null;
}

/**
 * `<homedir>/.bantamkit/update-check.json`. Never relative to a cwd.
 *
 * `homedir()` reads the environment on every call on every platform this ships to — `HOME` on
 * POSIX, `USERPROFILE` on Windows — which is both the seam the tests use and the reason the
 * path cannot follow a cwd. `.bantamkit` relative to a cwd is a MEMORY STORE, and creating one
 * by accident is a defect class this repo has already paid for (J54-3, `hostinstall.ts:362`).
 *
 * Returns a path whether or not anything is at it. Nothing here creates either component.
 */
export function recordPath(home: string = homedir()): string {
  return join(home, RECORD_DIR, RECORD_NAME);
}

/**
 * What is at the path, and what it holds. Opens one file, creates nothing, and never throws.
 *
 * `ENOENT` and `ENOTDIR` are ABSENT — in both, nothing is at the path, and a `.bantamkit` that
 * is a regular file leaves the operator in exactly the position of one who has never been
 * checked. Every other error (a directory where the record should be, a mode that cannot be
 * read) is UNREADABLE, because something IS there and this reader cannot use it. Undecodable
 * bytes, text that is not JSON, and JSON that is not an object are UNREADABLE for the same
 * reason.
 */
export function loadRecord(path: string = recordPath()): LoadedRecord {
  const [found, text] = readRecordText(path, RECORD_MAX);
  if (!found) return { source: SOURCE_ABSENT, record: null };
  // Everything else is a state, not an exception: `EISDIR`, `EACCES`, and bytes that are not
  // UTF-8 (`updateseams.readRecordText`).
  if (text === null) return { source: SOURCE_UNREADABLE, record: null };
  // U4 / U7 (#316 J103-A3): a record nested deeper than `PARSE_JSON_DEPTH` (512) levels is
  // unreadable on both runtimes, decided here before either parser recurses. The limit was 9,997
  // (CPython 3.12's own) and checked in each runtime's seam, so 3.11, 3.14 and the compiled build
  // (D16) answered differently in their own bands.
  if (nestedDeeperThan(text, PARSE_JSON_DEPTH)) return { source: SOURCE_UNREADABLE, record: null };
  const [parsed, payload] = parseRecordText(text);
  if (!parsed) return { source: SOURCE_UNREADABLE, record: null };
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    // A list or a bare number is well-formed JSON and is not a record. `typeof null` is
    // `'object'` in JavaScript and `null` is not a record either.
    return { source: SOURCE_UNREADABLE, record: null };
  }
  return { source: SOURCE_RECORD, record: payload as Record<string, unknown> };
}

/**
 * The parsed record, or `null` when there is not one. Creates nothing, never throws.
 *
 * `null` deliberately does NOT say which of absent-or-unreadable it was — a caller that needs
 * the difference calls `loadRecord`, which is the one this module's own decision uses. This is
 * the convenience surface for a caller that only wants the object.
 */
export function readRecord(path: string = recordPath()): Record<string, unknown> | null {
  const { record } = loadRecord(path);
  return record;
}

/** `record[key].latest` when it is a version string, else `null`. Throws for nothing. */
function latestIn(record: Record<string, unknown>, key: string): string | null {
  const entry = Object.hasOwn(record, key) ? record[key] : undefined;
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const latest = (entry as Record<string, unknown>)['latest'];
  if (typeof latest !== 'string') return null;
  const trimmed = trimText(latest);
  return isVersion(trimmed) ? trimmed : null;
}

/**
 * The `YYYY-MM-DD` prefix of a trimmed stamp, or `null`. The prefix
 * `DATE_PREFIX` admits is ten ASCII characters, so it is the first ten of the text: spelled as a
 * test and a slice rather than `exec(text)?.[1]`, which the generated Python paid a match array
 * for on every SessionStart line.
 */
function datePrefix(text: string): string | null {
  return DATE_PREFIX.test(text) ? text.slice(0, 10) : null;
}

/**
 * The `YYYY-MM-DD` prefix of the stamp that dates THIS key's number, or `null`. Sliced, never
 * rendered.
 *
 * ONE SELECTION, THEN ONE RULE — the reference's `_checked_date`, and its docstring carries
 * the argument. `Object.hasOwn` rather than `in` is how this side spells CPython's `in` on a
 * dict: `JSON.parse` hands back plain objects, so the two agree, and an entry that carries
 * the name is the entry's own answer even when the value is garbage. The entry itself is read
 * as an OWN key too (J97-2, `dict.get`): a key `Object.prototype` answers for (`toString`) was a
 * function here, and is `undefined` now; both are "not an entry", so no answer moved.
 */
function checkedDate(record: Record<string, unknown>, key: string): string | null {
  const entry = Object.hasOwn(record, key) ? record[key] : undefined;
  const own =
    typeof entry === 'object' &&
    entry !== null &&
    !Array.isArray(entry) &&
    Object.hasOwn(entry, 'checked_at');
  const checkedAt = own ? (entry as Record<string, unknown>)['checked_at'] : record['checked_at'];
  if (typeof checkedAt !== 'string') return null;
  return datePrefix(trimText(checkedAt));
}

/**
 * The five-state decision, pure: no filesystem, no clock, no network, no TTL.
 *
 * Split from the reading so the conformance harness and the tests can construct a state
 * directly and so the only thing that touches a disk is `loadRecord`.
 *
 * The SELECTED `checked_at` (see `checkedDate`) is validated in EVERY arm that reached a record
 * and not only on the `current` path: a record that cannot say when it was written is not a
 * record, and one rule is one thing for the two runtimes to reproduce instead of two.
 *
 * An omitted `command` is `updateCommand()`, asked only when the `available` sentence is
 * rendered (J97-2; it was a default parameter, asked on every call, with the same answer): the
 * reference's `update_command() if command is None else command` sits in that arm too.
 */
export function decide(
  installed: string,
  source: Source,
  record: Record<string, unknown> | null,
  key: string = KEY,
  command?: string,
): UpdateStatus {
  if (source === SOURCE_ABSENT) return { state: STATE_NEVER, line: UPDATE_NEVER };
  if (source !== SOURCE_RECORD || record === null) {
    return { state: STATE_UNREADABLE, line: UPDATE_UNREADABLE };
  }
  const date = checkedDate(record, key);
  const latest = latestIn(record, key);
  if (date === null || latest === null) {
    return { state: STATE_UNREADABLE, line: UPDATE_UNREADABLE };
  }
  const order = compareVersions(installed, latest);
  if (order < 0) {
    return {
      state: STATE_AVAILABLE,
      line: fill(UPDATE_AVAILABLE, {
        program: PROGRAM,
        installed,
        latest,
        command: command === undefined ? updateCommand() : command,
      }),
    };
  }
  if (order === 0) {
    return {
      state: STATE_CURRENT,
      line: fill(UPDATE_CURRENT, { program: PROGRAM, installed, date }),
    };
  }
  return {
    state: STATE_AHEAD,
    line: fill(UPDATE_AHEAD, { program: PROGRAM, installed, latest }),
  };
}

/** Read the record and decide. The whole reader, in one call, for `bantamkit_status`. */
export function updateStatus(
  installed: string,
  key: string = KEY,
  path: string = recordPath(),
  command?: string,
): UpdateStatus {
  const { source, record } = loadRecord(path);
  return decide(installed, source, record, key, command);
}

/** Exactly one of the five sentences. Always a line: there is no silent state here. */
export function updateLine(
  installed: string,
  key: string = KEY,
  path: string = recordPath(),
  command?: string,
): string {
  return updateStatus(installed, key, path, command).line;
}
