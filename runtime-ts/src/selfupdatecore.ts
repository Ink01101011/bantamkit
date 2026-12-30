/**
 * `--update`, written once for both runtimes (#316 J105-PT26): the order of its checks, every
 * sentence, the record it leaves and the exit code. Compiled to Python
 * (`runtime-py/src/bantamkit/_generated/selfupdatecore.py`); `selfupdate.ts` and
 * `bantamkit/selfupdate.py` are the two edges that call it.
 *
 * WHAT A RUNTIME FORCES IS AN ARGUMENT (`UpdateHost`, `RunHost`), never a branch here: the command
 * its package manager is asked with and updates with, the place of the version in that manager's
 * answer, the name it is published under, its route sentences, how its failures look, and where
 * the record is. Only the JSON parser is a seam (`selfupdateseams.parseIndexText`).
 *
 * The sentences deliberately say `bantamkit-mcp` and never a package name: the PyPI distribution is
 * `bantamkit`, the npm package is `bantamkit-mcp`, and only the COMMAND the operator typed is the
 * same word on both sides.
 */
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

import { nestedDeeperThan, PARSE_JSON_DEPTH } from './jsondepth.js';
import { closeSync, openSync, renameSync, statSync, unlinkSync, writeFileSync } from './osfs.js';
import { readRegular } from './regularfile.js';
import { parseIndexText } from './selfupdateseams.js';
import { shlexJoin } from './shellwords.js';
import { exclusive } from './storage/lock.js';
import { oneLine, shownText, truncate } from './textutil.js';
import { isVersion, KEY, loadRecord, RECORD_MAX, SOURCE_ABSENT } from './updatecheck.js';
import { parseRecordText } from './updateseams.js';
import { compareVersions } from './versioncmp.js';
import { fill, trimText } from './versionseams.js';

export { fill };

/**
 * The command the operator typed, on BOTH runtimes. Not the package name — see the module
 * docstring: PyPI has `bantamkit`, npm has `bantamkit-mcp`, and only this word is the same on
 * both, so only this word can appear in a sentence the reference and this file share verbatim.
 */
export const PROGRAM = 'bantamkit-mcp';

/**
 * What stands in for an installer that printed nothing, so the report has ONE shape rather
 * than a line that is sometimes there. A conditional line is a second thing to port.
 */
export const NO_OUTPUT = '(nothing)';

// --- the sentences ------------------------------------------------------------------

/**
 * Line 1 of every report, and the opening of the no-route refusal. It carries BOTH numbers
 * because "up to date" without them is unfalsifiable by the person reading it.
 */
export const COMPARISON = '{program} {installed} is installed; the package index has {latest}.';

/** The user asked for this word specifically: "ถ้า match ให้แสดงคำ uptodate". */
export const UP_TO_DATE = 'up to date.';

/**
 * The registry BEHIND the installed version. A real state, not a curiosity: a checkout build,
 * or a release that has not been published yet, both land here.
 */
export const AHEAD =
  'the installed version is ahead of the package index; there is nothing to update to.';

/** What the command is about to run. The command itself is divergent; this line is not. */
export const UPDATING = 'updating from the package index: {command}';

/** The installer's own words, never summarised. Both runtimes print the block the same way. */
export const PRINTED = 'the command printed:';

export const UPDATED = 'updated {program} from {installed} to {latest}.';

/** AS-7(1), measured. This is the line that makes the success true rather than plausible. */
export const RESTART =
  'restart the server: a running {program} keeps serving the code it loaded at startup, ' +
  'so bantamkit_status will report {installed} until the host reconnects.';

// --- the refusals -------------------------------------------------------------------
// Thrown as `UpdateRefused`; `runUpdate` prints `error: <message>` on stderr and exits 1.
// Exit 1 and not 0 for ALL of them, including the no-route one: an operator who typed
// `--update` asked for an update, and a command that exits 0 having changed nothing is the
// J46-4 defect. Exit 1 and not 2, because argparse already owns 2 for a usage error and
// `--update` is not one.

/**
 * `{article}` is `a` or `an` by the shape word's first letter (`article`): "a ephemeral
 * install" shipped in every release up to 0.35.7 (#177), because the template carried the
 * article and the shape was substituted after it.
 */
export const NO_ROUTE =
  '{program} {installed} is installed and the package index has {latest}, but this is ' +
  '{article} {shape} install, which --update will not touch. {route}';

export const TIMED_OUT =
  'the package index did not answer within {timeout} seconds; --update needs the network, ' +
  'and nothing was changed.';

export const UNREACHABLE =
  'the package index could not be reached: {reason}; --update needs the network, and ' +
  'nothing was changed.';

export const NOT_A_VERSION =
  'the package index answered, but not with a version for {program}: {why}; nothing was ' +
  'changed.';

/**
 * Multi-line on purpose. The installer's output is the only thing that says WHY it failed,
 * and a refusal that swallowed it would send the operator to re-run the command by hand.
 */
export const COMMAND_FAILED =
  'the update command exited {code}: {command}\n' +
  '{program} {installed} is still installed; nothing was changed.\n' +
  '{printed}\n' +
  '{output}';

/** The same where the install read back is not the one there was: it was stopped between two steps. */
const CUT_OFF =
  'the update command exited {code}: {command}\n' +
  '{program} now reports {found}, not {installed}: the update was stopped half way. Run the command above to repair it.\n' +
  '{printed}\n' +
  '{output}';

/** The most shown of an installer's words, their end (npm says there what failed), and of an index's reason. */
const WORDS_MAX = 65536;
const REASON_MAX = 2000;

/** Another program's words, shown as data: no control characters. */
function said(text: string): string {
  return shownText(text.replaceAll('\r\n', '\n'));
}

/**
 * The installer exited 0 and the install does not report the version it was told to install
 * (J65-19, #128). The same shape as `COMMAND_FAILED` — the command on line 1, the installer's
 * own words last — because it is the same kind of failure read off the disk instead of off
 * the exit code. Measured 2026-10-13 (#128): with the index stubbed to 9.9.9 and an `npm`
 * that recorded its argv and changed nothing, 0.35.7 printed `updated bantamkit-mcp from 0.35.7
 * to 9.9.9.` and exited 0 with 0.35.7 still on disk. `{found}` is the version the manifest
 * reports now, or `NO_INSTALLED_VERSION` when there is no readable manifest at all.
 */
export const NOT_INSTALLED =
  'the update command exited 0 but did not install {latest}: {command}\n' +
  '{program} now reports {found}, not {latest}; the tree the command names did not take the update.\n' +
  '{printed}\n' +
  '{output}';

/** What `{found}` reads when no manifest could be read back after the installer ran. */
export const NO_INSTALLED_VERSION = 'no readable version';

/**
 * The install shape itself could not be derived — `identity.Undetermined`, which is what an
 * origin that is neither an index nor a path on this machine raises (`git+https://…`). That
 * exception already carries the operator's next step, so this sentence quotes it rather than
 * paraphrasing it, and refuses rather than picking a route.
 */
export const SHAPE_UNKNOWN =
  '--update could not tell how this install was made, so it will not guess an update ' +
  'route: {reason}';

/**
 * The two ways a well-formed answer can still not carry a version, as the `{why}` of
 * `NOT_A_VERSION`. Both runtimes ask a different question and read a different JSON path, so
 * what is compared is that the same two failures produce the same two sentences.
 */
export const NOT_JSON = 'the response is not JSON';
export const NO_VERSION_FIELD = 'the response carries no version string';

/**
 * The fallthrough for a shape word `ROUTES` has never heard of — `INSTALL_SHAPES` growing a
 * sixth word. Not divergent: it names no package manager, so it is the reference's sentence.
 */
export const NO_RECORDED_ROUTE =
  'There is no recorded update route for {article} {shape} install, so --update will not guess one.';

/**
 * The install shape and the path it can be pointed at, as `--update` needs them.
 *
 * DELIBERATELY NOT `identity.Install`. That record carries `sourceReason`, which is the
 * `build_identity` wire shape's business and not this flag's; and this keeps the whole
 * decision table testable by constructing a shape directly, including shape words this
 * runtime would never derive. `runUpdate` does the one-line translation.
 */
export interface Origin {
  readonly shape: string;
  readonly source: string;
}

/**
 * A refusal carrying the sentence the operator should read. Never a stack trace.
 *
 * The same contract `hostinstall.InstallError` has, and for the same reason: `--update` can
 * fail for reasons that are all somebody else's to fix, and a stack trace names none.
 */
export class UpdateRefused extends Error {}

/** The name this runtime's package is published under, and what the record calls that name. */
export interface Published {
  /** `package` on npm, `distribution` on PyPI: the record's field, and the routes' placeholder. */
  readonly field: string;
  /** `bantamkit-mcp` on npm, `bantamkit` on PyPI. */
  readonly name: string;
}

/** Why the index gave no answer. */
export interface IndexFailure {
  /** The deadline passed. The two failures send the operator to look at different things. */
  readonly timedOut: boolean;
  readonly reason: string;
}

/** What `update` asks of the runtime it runs in. Each edge builds one. */
export interface UpdateHost {
  readonly published: Published;
  /** Where the version sits in the index's answer: `['version']`, or pip's report's path. */
  readonly versionPath: readonly (string | number)[];
  /** Per shape, how an install of that shape is updated instead (`routeFor`). */
  readonly routes: Readonly<Record<string, string>>;
  readonly indexCommand: () => string[];
  /** The one step that reaches the network. */
  readonly ask: (command: string[], timeout: number) => Promise<string>;
  /** What `ask` threw, read as a failure of the index; `null` for anything else, thrown on. */
  readonly failure: (error: unknown) => IndexFailure | null;
  readonly upgradeCommand: (latest: string) => string[];
  /** Captured, never run, in every test. */
  readonly installer: (command: string[]) => [number, string];
  /** What the install reports after the installer ran. */
  readonly installedVersion: () => string | null;
  readonly recordPath: () => string;
}

/**
 * `a` or `an` for the word that follows, by its first letter. A letter test and not a table,
 * because `INSTALL_SHAPES` can grow a word this file has never seen.
 */
export function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

/** The timeout as the sentence names it: `10`, never `10.0`, because a person reads it. */
export function seconds(timeout: number): string {
  return String(timeout);
}

/**
 * The version string out of the index's answer, or a named refusal. Pure: no network here, so the
 * garbage case is tested through the real parser. A captive portal's login page answered with a
 * 200 is the realistic shape of "the index answered and it was not the index".
 *
 * An answer nested deeper than `PARSE_JSON_DEPTH` levels is not JSON this reads, decided before
 * either parser recurses.
 */
export function latestAt(text: string, path: readonly (string | number)[]): string {
  const [parsed, payload] = nestedDeeperThan(text, PARSE_JSON_DEPTH) ? [false, null] : parseIndexText(text);
  if (!parsed) throw notAVersion(NOT_JSON);
  const version = versionAt(payload, path);
  // What is no version (`npm:other@1`, a URL, `file:`) would have the installer fetch something else.
  if (!isVersion(version)) throw notAVersion(NO_VERSION_FIELD);
  return version;
}

function notAVersion(why: string): UpdateRefused {
  return new UpdateRefused(fill(NOT_A_VERSION, { program: PROGRAM, why }));
}

/** The string at `path`, trimmed, or `''` when any step of it is missing or of another shape. */
function versionAt(payload: unknown, path: readonly (string | number)[]): string {
  let at: unknown = payload;
  for (const step of path) {
    if (typeof step === 'number') {
      if (!Array.isArray(at)) return '';
      at = at[step];
    } else {
      if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, step)) return '';
      at = (at as Record<string, unknown>)[step];
    }
  }
  return typeof at === 'string' ? trimText(at) : '';
}

/** The route sentence for a shape this flag will not touch. */
function routeFor(shape: string, source: string, installed: string, latest: string, host: UpdateHost): string {
  // An unknown shape word is a fact about THIS code being behind `INSTALL_SHAPES`, not about the
  // operator's machine, and inventing a route for it would be a guess.
  const route = Object.hasOwn(host.routes, shape) ? host.routes[shape]! : NO_RECORDED_ROUTE;
  return fill(route, {
    source,
    [host.published.field]: host.published.name,
    command: shlexJoin(host.upgradeCommand(latest)),
    installed,
    latest,
    article: article(shape),
    shape,
  });
}

/**
 * The whole flag: ask the index, record its answer, compare, and act, or refuse by name.
 *
 * THE INDEX IS ASKED BEFORE THE SHAPE IS JUDGED, deliberately. An operator on a checkout five
 * releases behind is owed that number even though this flag will not be the thing that installs
 * it. The shape decides the ACTION, never whether the question is asked.
 */
export async function updateWalk(
  installed: string,
  origin: Origin,
  timeout: number,
  host: UpdateHost,
): Promise<string> {
  let body: string;
  try {
    body = await host.ask(host.indexCommand(), timeout);
  } catch (e) {
    const failed = host.failure(e);
    if (failed === null) throw e;
    if (failed.timedOut) throw new UpdateRefused(fill(TIMED_OUT, { timeout: seconds(timeout) }));
    throw new UpdateRefused(fill(UNREACHABLE, { reason: truncate(said(failed.reason), REASON_MAX) }));
  }
  const latest = latestAt(body, host.versionPath);

  // THE RECORD IS WRITTEN HERE AND NOT IN ONE OF THE ARMS BELOW: what it records is "the index
  // said X on this date", which is true whatever this flag then decides. The answer is dropped: a
  // record that could not be written is not a reason to fail an update that worked.
  writeRecord(latest, host.published, host.recordPath());

  const header = fill(COMPARISON, { program: PROGRAM, installed, latest });
  const order = compareVersions(installed, latest);
  if (order === 0) return `${header}\n${UP_TO_DATE}`;
  if (order > 0) return `${header}\n${AHEAD}`;

  const { shape, source } = origin;
  if (shape !== 'registry') {
    throw new UpdateRefused(
      fill(NO_ROUTE, {
        program: PROGRAM,
        installed,
        latest,
        article: article(shape),
        shape,
        route: routeFor(shape, source, installed, latest, host),
      }),
    );
  }

  const command = host.upgradeCommand(latest);
  const rendered = shlexJoin(command);
  const [code, output] = host.installer(command);
  const whole = trimText(output);
  const words = said(whole.length > WORDS_MAX ? `[truncated]\n${whole.slice(-WORDS_MAX)}` : whole);
  const printed = words === '' ? NO_OUTPUT : words;
  const found = host.installedVersion();
  const reported = found === null ? NO_INSTALLED_VERSION : truncate(oneLine(found), REASON_MAX);
  if (code !== 0) {
    // "Nothing was changed" is read off the disk too: npm takes the old files away before it writes.
    const same = found !== null && compareVersions(found, installed) === 0;
    throw new UpdateRefused(
      fill(same ? COMMAND_FAILED : CUT_OFF, {
        code,
        command: rendered,
        program: PROGRAM,
        installed,
        found: reported,
        printed: PRINTED,
        output: printed,
      }),
    );
  }
  // THE SUCCESS LINE IS READ OFF THE DISK, NOT OFF THE INDEX (J65-19, #128). An installer that
  // exited 0 has said nothing about which version it left behind. So the install is read back and
  // compared by the same comparator (`0.30` and `0.30.0` are one release), and a mismatch, or
  // nothing readable at all, is a refusal carrying the installer's words.
  if (found === null || compareVersions(found, latest) !== 0) {
    throw new UpdateRefused(
      fill(NOT_INSTALLED, {
        latest,
        command: rendered,
        program: PROGRAM,
        found: reported,
        printed: PRINTED,
        output: printed,
      }),
    );
  }
  return [
    header,
    fill(UPDATING, { command: rendered }),
    PRINTED,
    printed,
    fill(UPDATED, { program: PROGRAM, installed, latest }),
    fill(RESTART, { program: PROGRAM, installed }),
  ].join('\n');
}

// --- the record -----------------------------------------------------------------------

/** `YYYY-MM-DDTHH:MM:SSZ`: the one shape of a `checked_at` stamp, whichever runtime wrote it. */
function stamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Put the version this flag just fetched into the record `bantamkit_status` reads.
 *
 * NO SECOND NETWORK CALL AND NO NEW FAILURE MODE: `updateWalk` already holds `latest`.
 * `updatecheck.ts` is the READER and never writes; the split is gated on both sides.
 *
 * IT CREATES NO DIRECTORY. `<homedir>/.bantamkit` is made by an install, and `--update` does not
 * get to decide where this toolbox's home lives.
 *
 * THE OTHER RUNTIME'S ENTRY IS LEFT EXACTLY AS FOUND: npm and PyPI can disagree at one version
 * number. A record whose TEXT is no record is replaced; there is nothing in it to preserve. One whose
 * bytes cannot be read (`EIO`, `EACCES`) may hold the other registry's answer, so it is left alone.
 *
 * READ TO RENAME IS ONE STEP against another writer that takes the same lock (`<path>.lock`). The
 * wait is at most two seconds, after which the write goes ahead; no session waits for this writer.
 *
 * THIS WRITER STAMPS ITS OWN ENTRY AND NEVER THE RECORD'S `checked_at` (J62-13), which means "a
 * writer refreshed the whole record" and dates every entry without a stamp of its own. `--update`
 * holds one registry's answer. `tools/hooks/update-probe.mjs` asks both and is the only writer of
 * that field; a record without it is due for the probe, which then fills the other half.
 *
 * A temp file in the SAME directory and a rename, so no reader sees half a record; 0600 less the
 * umask. RETURNS whether it wrote, and a write that fails does not throw: the install was updated
 * either way, and the worst case is a status line that still says `never checked`.
 */
export function writeRecord(latest: string, published: Published, path: string, now?: string): boolean {
  const directory = dirname(path);
  try {
    if (!statSync(directory).isDirectory()) return false;
  } catch {
    return false;
  }
  return exclusive(path, () => putEntry(latest, published, path, now));
}

function putEntry(latest: string, published: Published, path: string, now: string | undefined): boolean {
  const payload = heldRecord(path);
  if (payload === null) return false;
  payload[KEY] = { [published.field]: published.name, latest, checked_at: now ?? stamp() };
  const temporary = join(dirname(path), `.update-check-${process.pid}-${randomBytes(4).toString('hex')}.json`);
  let landed = false;
  try {
    writePrivate(temporary, `${JSON.stringify(payload, null, 2)}\n`);
    renameSync(temporary, path);
    landed = true;
  } catch {
    return false;
  } finally {
    // `finally`, not only `catch`: an interrupt on Python removes the temp file too
    if (!landed) discard(temporary);
  }
  return true;
}

/** The record to add an entry to: `{}` when there is none, null when its bytes cannot be read. */
function heldRecord(path: string): Record<string, unknown> | null {
  const { source, record } = loadRecord(path);
  if (record !== null) return { ...record };
  if (source === SOURCE_ABSENT) return {};
  let text: string;
  try {
    const raw = readRegular(path);
    if (raw.length > RECORD_MAX) return {}; // kept, it would stay too large for its reader
    text = raw.toString('utf8');
  } catch {
    return null;
  }
  // The bytes can be read: either the text is no record, or only the loader's own read failed.
  const [parsed, payload] = nestedDeeperThan(text, PARSE_JSON_DEPTH) ? [false, null] : parseRecordText(text);
  const holds = parsed && typeof payload === 'object' && payload !== null && !Array.isArray(payload);
  return holds ? { ...(payload as Record<string, unknown>) } : {};
}

/** `text` to the new file `path`, readable by its owner alone. */
function writePrivate(path: string, text: string): void {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

function discard(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* it was never made, or is already gone */
  }
}

// --- the flag on the command line -------------------------------------------------------

/** What `runUpdateWalk` asks of the runtime it runs in. */
export interface RunHost {
  /**
   * Which install is running; `source` is `null` for a shape that records no origin. A string is
   * why the shape could not be derived.
   */
  readonly install: () => { readonly shape: string; readonly source: string | null } | string;
  /** The running package's own tree: the source of a shape that records none. */
  readonly packageRoot: () => string;
  /** The install `--update` patches from an `npx` cache instead of the cache; `null` for none. */
  readonly kept: () => { readonly version: string; readonly source: string } | null;
  /** `updateWalk` with this runtime's `UpdateHost`, for the kept install once `kept` answered one. */
  readonly updateInstall: (installed: string, origin: Origin) => Promise<string>;
  /** `updatesignal.olderHooks` for this user: a line after the report, `null` for none. */
  readonly olderHooks: () => string | null;
}

/**
 * `--update` on the command line: which install, which stream, which exit code.
 *
 * STDOUT + EXIT 0 IS ONLY FOR AN ANSWER THAT IS ALREADY TRUE: up to date, the index behind, or an
 * update that ran. Everything else is `error: <sentence>` on stderr and exit 1, the shapes this
 * flag will not touch included: a command that exits 0 having changed nothing is the J46-4 defect.
 * Exit 1 and not 2, which argparse owns for a usage error.
 */
export async function runUpdateWalk(
  out: (text: string) => void,
  err: (text: string) => void,
  installed: string,
  host: RunHost,
): Promise<number> {
  const install = host.install();
  if (typeof install === 'string') {
    err(`error: ${fill(SHAPE_UNKNOWN, { reason: install })}\n`);
    return 1;
  }
  let origin: Origin = { shape: install.shape, source: install.source ?? host.packageRoot() };
  // J51-5: an `npx` cache WITH a kept install updates the kept install: its version is the one
  // compared and printed. Decided here and not in `updateWalk`, which stays a function of its
  // arguments and never of what the machine running it happens to hold.
  const kept = origin.shape === 'ephemeral' ? host.kept() : null;
  const current = kept === null ? installed : kept.version;
  if (kept !== null) origin = { shape: 'registry', source: kept.source };
  let report: string;
  try {
    report = await host.updateInstall(current, origin);
  } catch (e) {
    if (!(e instanceof UpdateRefused)) throw e;
    err(`error: ${e.message}\n`);
    return 1;
  }
  out(`${report}\n`);
  const hooks = host.olderHooks();
  if (hooks !== null) out(`${hooks}\n`);
  return 0;
}
