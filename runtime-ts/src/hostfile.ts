/**
 * A host's configuration file: where it is, how it is read, copied aside and written back.
 *
 * `hostinstall.ts` decides what goes into the file; this module holds the file's own rules, once for
 * both runtimes (#316 J105-PT16, compiled to `_generated/hostfile.py`). Until then each rule was
 * written twice, here in `hostinstallseams.ts` and by hand in `bantamkit/hostinstall.py`. D1-D15
 * (docs/porting.md, "G9 as it stands") answer as the owner ruled them on 2026-12-10.
 */
import { carryMode, copyAside, homeDir, hostPlatform, modeOf, parseHostText } from './hostfileseams.js';
import { HOST_FILE_DEPTH, nestedDeeperThan } from './jsondepth.js';
import { pidAlive } from './lockhost.js';
import {
  asPyOSError,
  pyDecodeUtf8,
  pyExists,
  pyJoin,
  pyLexists,
  pyMkdirParents,
  pyName,
  PyOSError,
  pyOSErrorText,
  pyParent,
  pyRealpath,
  pyReplace,
  pyUnlink,
} from './memory/pyfs.js';
import { randomBytes } from 'node:crypto';
import { closeSync, openSync, readdirSync, statSync, writeFileSync } from './osfs.js';
import { readRegular, readRegularText } from './regularfile.js';
import { dumpJson, PyJSONDecodeError, type PyValue } from './pyjson.js';

/** A refusal, carrying the sentence the operator should read. Never a stack. */
export class InstallError extends Error {}

/** A host file's object as pyjson holds it. */
export type PyDict = { readonly t: 'dict'; readonly v: Map<string, PyValue> };

/** `str(OSError)` of a failed file call, `path` named where the error names no file (D14, J103-A2). */
function osText(error: unknown, path: string): string {
  return pyOSErrorText(error instanceof PyOSError ? error : asPyOSError(error, path));
}

/**
 * The file `--install <host>` would write, on THIS platform.
 *
 * Resolved from the home directory and `APPDATA` and nothing else — point `HOME`/`USERPROFILE` at a
 * temporary directory and every path moves with it, which is what makes the tests possible.
 *
 * `claude` has no entry here on purpose: its arm shells out to `claude mcp add` and never names a
 * path, because naming one would be this module claiming to know a layout the host is free to change.
 */
export function configPath(host: string): string {
  if (host === 'cursor') return pyJoin(homeDir(), '.cursor', 'mcp.json');
  if (host === 'claude-desktop') return pyJoin(applicationData(), 'Claude', 'claude_desktop_config.json');
  if (host === 'copilot') return pyJoin(applicationData(), 'Code', 'User', 'mcp.json');
  throw new InstallError(`no configuration file is written for ${host}`);
}

/** Where this platform's desktop applications keep their settings. */
function applicationData(): string {
  const platform = hostPlatform();
  if (platform === 'darwin') return pyJoin(homeDir(), 'Library', 'Application Support');
  if (platform !== 'win32') return pyJoin(homeDir(), '.config');
  const appdata = process.env['APPDATA'];
  return appdata !== undefined && appdata !== '' ? appdata : pyJoin(homeDir(), 'AppData', 'Roaming');
}

/** `~/.claude/settings.json`, from the home directory and nothing else. */
export function settingsPath(): string {
  return pyJoin(homeDir(), '.claude', 'settings.json');
}

/** Claude Code's own file, where `claude mcp add -s user` puts an entry. Read here, never written. */
export function claudeOwnPath(): string {
  return pyJoin(homeDir(), '.claude.json');
}

/** The characters both `trim()` and Python's `str.strip()` take (D4, D5): `trim()`'s less U+FEFF. */
const BOTH_SPACE = new Set(
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000',
);

/** Whether a file of this text is an empty one. */
function isBlank(text: string): boolean {
  for (const char of text) if (!BOTH_SPACE.has(char)) return false;
  return true;
}

/** `type(x).__name__` for the values `json.loads` can return: the refusal prints it. */
const TYPE_NAMES: Record<PyValue['t'], string> = {
  null: 'NoneType',
  bool: 'bool',
  int: 'int',
  float: 'float',
  str: 'str',
  list: 'list',
  dict: 'dict',
};

/** The most of a host file that is read: held as values it takes some 40 times as much memory. */
const HOST_FILE_BYTES = 16 * 1024 * 1024;

/** A host file nested deeper than `HOST_FILE_DEPTH` (`jsondepth.ts`, D12): the refusal. */
function tooDeep(path: string): InstallError {
  return new InstallError(`${path} is nested too deeply (more than ${HOST_FILE_DEPTH} levels), so this refuses to touch it`);
}

/** CPython's `str(JSONDecodeError)`, which `PyJSONDecodeError.message` is: message, line, column. */
const DECODE_ERROR = /^([^]*): line (\d+) column (\d+) \(char \d+\)$/;

/**
 * The file as an object, or a refusal that says why — never a partially-read file.
 *
 * A file that does not parse is NOT overwritten. It is somebody's configuration, the parse error
 * names the place, and replacing it would destroy the only copy of whatever they were in the middle
 * of writing.
 *
 * As the owner ruled on 2026-12-10 (#316 G9, J97-L): a file whose presence cannot be told is refused
 * as unreadable (D11); the bytes are read as they are, so a bare CR is a line end only where JSON
 * says it is (D7); bytes that are not UTF-8 are refused (D2, D3); only what both runtimes call
 * whitespace makes a file empty (D4, D5); and a file nested deeper than `HOST_FILE_DEPTH` is refused
 * before it is parsed (D12).
 *
 * THE FILE IS HELD AS CPYTHON HOLDS IT (#118): a tagged `PyValue`, never a `JSON.parse` object. The
 * difference is the user's own data: through a JS number `12345678901234567890` becomes
 * `1.2345678901234567e+19`, `1.0` becomes `1`, and `1e400` becomes `Infinity`, written back as that
 * bare word, which no JSON parser will read. Through a JS object an integer-like key such as `"9"`
 * moves to the front.
 */
export function readHostFile(path: string): PyDict {
  let bytes: Uint8Array;
  try {
    if (!pyExists(path)) return { t: 'dict', v: new Map() };
    bytes = readRegular(path, HOST_FILE_BYTES);
  } catch (e) {
    throw new InstallError(`cannot read ${path}: ${osText(e, path)}`);
  }
  let text: string;
  try {
    text = pyDecodeUtf8(bytes);
  } catch {
    throw new InstallError(`${path} is not UTF-8, so this refuses to touch it`);
  }
  if (isBlank(text)) return { t: 'dict', v: new Map() };
  if (nestedDeeperThan(text, HOST_FILE_DEPTH)) throw tooDeep(path);
  let loaded: PyValue;
  try {
    loaded = parseHostText(text);
  } catch (e) {
    if (e instanceof RangeError) throw tooDeep(path);
    const found = e instanceof PyJSONDecodeError ? DECODE_ERROR.exec(e.message) : null;
    if (found === null) throw e;
    throw new InstallError(
      `${path} is not valid JSON, so this refuses to touch it: ${found[1]} (line ${found[2]}, column ${found[3]})`,
    );
  }
  if (loaded.t !== 'dict') {
    throw new InstallError(`${path} holds ${TYPE_NAMES[loaded.t]}, not an object; refusing to touch it`);
  }
  // A NUMBER JSON CANNOT CARRY IS REFUSED HERE, before anything is planned (#118). `1e400` decodes to
  // an infinity, which would be written back as the bare word `Infinity`: the host then cannot read
  // ANY of its servers, and the next run of this very command refuses its own output. The literals
  // `NaN` and `Infinity` that CPython's decoder tolerates take the same door.
  if (MAY_NOT_BE_FINITE.test(text)) refuseNonFinite(path, loaded);
  return loaded;
}

/**
 * What every text with a non-finite number holds: one of the words, an exponent, or more digits in a
 * row than a double has room for (309). Few files hold any, so few are walked.
 */
const MAY_NOT_BE_FINITE = /NaN|Infinity|[0-9][eE]|[0-9]{300}/;

/**
 * Refuse the first non-finite number of `loaded`, naming where it sits: `mcpServers.other.huge`,
 * `servers.list[2]`. Document order, so both runtimes name the same one when a file holds two, and a
 * stack of its own, so no depth a file is let through at can exhaust the runtime's.
 */
function refuseNonFinite(path: string, loaded: PyDict): void {
  const work: { value: PyValue; where: string }[] = [{ value: loaded, where: '' }];
  while (work.length > 0) {
    const { value, where } = work.pop() as { value: PyValue; where: string };
    const inside: { value: PyValue; where: string }[] = [];
    if (value.t === 'float' && !Number.isFinite(value.v)) {
      throw new InstallError(
        `${path} has a number at ${where} that JSON cannot carry (${dumpJson(value)}); refusing to touch it`,
      );
    } else if (value.t === 'dict') {
      for (const [key, item] of value.v) inside.push({ value: item, where: where === '' ? key : `${where}.${key}` });
    } else if (value.t === 'list') {
      for (const [index, item] of value.v.entries()) inside.push({ value: item, where: `${where}[${index}]` });
    }
    for (let i = inside.length - 1; i >= 0; i -= 1) work.push(inside[i] as { value: PyValue; where: string });
  }
}

/**
 * Write the whole object, atomically, leaving no half-file behind on a crash.
 *
 * Atomic ONTO THE REAL FILE (#136): a dotfiles user keeps `~/.cursor/mcp.json` as a link into a
 * repository. Renaming a temp file onto the LINK's name would replace the link with a detached
 * regular file: the repository copy never gets the entry and the next sync reverts it without a
 * word. So the temp file is made beside the link's target and renamed onto that; a link whose target
 * does not exist yet has it created, and stays a link either way.
 *
 * The mode of the file being replaced is carried onto its replacement: a host config holds API keys
 * in per-server `env` blocks, and a user who chmod'ed theirs to 0600 had it come back 0644, because a
 * fresh temp file gets the process umask. The temp file has that mode, or a narrower one, from the
 * moment it exists: it holds the same keys (#316 J105-PT87). A new file gets 0666 under the umask.
 *
 * The temp file is this writer's own: `<file>.<pid>.<8 hex>.bantamkit-tmp`, created exclusively. With
 * one name for every process, a writer could rename another's half-written file onto the live one.
 *
 * Line ends are written as `\n` on every platform (docs/install.md).
 *
 * With `seen`, the bytes `data` was made from (`hostBytes`), the host may write too: `false`, and
 * nothing written, where the file no longer holds them just before the rename; `false` also where it
 * does not hold what was written just after it.
 */
export function writeHostFile(path: string, data: PyValue, seen?: Buffer | null): boolean {
  let target: string;
  try {
    pyMkdirParents(pyParent(path));
    target = pyRealpath(path);
    if (target !== path) pyMkdirParents(pyParent(target));
  } catch (e) {
    throw new InstallError(`cannot write ${path}: ${osText(e, path)}`);
  }
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.bantamkit-tmp`;
  const text = `${hostJsonText(data, detectedIndent(target))}\n`;
  let made = false;
  let stands = true;
  // `finally` too, not only `catch`: a KeyboardInterrupt on Python removes the temp file as well
  try {
    const replaces = pyExists(target);
    const fd = openSync(tmp, 'wx', replaces ? modeOf(target) & 0o777 : 0o666);
    made = true;
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    if (replaces) carryMode(target, tmp); // the bits the umask took
    stands = seen === undefined || sameBytes(hostBytes(target), seen);
    if (stands) {
      pyReplace(tmp, target);
      made = false;
      if (seen !== undefined) stands = sameBytes(hostBytes(target), Buffer.from(text, 'utf8'));
    }
  } catch (e) {
    throw new InstallError(`cannot write ${path}: ${osText(e, tmp)}`);
  } finally {
    if (made) removeQuietly(tmp);
  }
  sweepTemps(target);
  return stands;
}

/** What the host file holds now; `null` where there is none, or none that can be read. */
export function hostBytes(path: string): Buffer | null {
  try {
    return readRegular(path, HOST_FILE_BYTES);
  } catch {
    return null;
  }
}

function sameBytes(a: Buffer | null, b: Buffer | null): boolean {
  return a === null || b === null ? a === null && b === null : a.equals(b);
}

/** Remove a file, best effort. */
function removeQuietly(path: string): void {
  try {
    pyUnlink(path);
  } catch {
    /* gone, or not ours to remove */
  }
}

/** What follows the host file's name in a temp file's; without the pid, the name used before J105-PT87. */
const TEMP_TAIL = /^(?:\.([0-9]+)\.[0-9a-f]{8})?\.bantamkit-tmp$/;

/** How old a temp file is before it counts as left behind: a write takes milliseconds. */
const TEMP_LEFT_MS = 3_600_000;

/**
 * Remove the temp files killed runs left beside `target`, best effort: they hold the user's keys.
 * Never another live writer's: one whose pid runs here is kept, and so is any younger than an hour
 * (Windows answers no pid, and the writer may be on another machine).
 */
function sweepTemps(target: string): void {
  const dir = pyParent(target);
  const name = pyName(target);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of names) {
    if (!entry.startsWith(name)) continue;
    const tail = TEMP_TAIL.exec(entry.slice(name.length));
    if (tail === null) continue;
    const pid = tail[1];
    if (pid !== undefined && pidAlive(Number(pid)) === true) continue;
    const left = pyJoin(dir, entry);
    let age: number;
    try {
      age = Date.now() - statSync(left).mtimeMs;
    } catch {
      continue;
    }
    if (age > TEMP_LEFT_MS) removeQuietly(left);
  }
}

/**
 * The indent unit the file already uses: a tab, or N spaces; two for a new file (#118).
 *
 * Read off the FIRST line that starts with whitespace and has something after it. A JSON string
 * cannot hold a raw newline, so every line start is structural and that line is a depth-one member. A
 * file with no such line (absent, empty, all on one line) gets two spaces, which is what this writer
 * always used. Lines break at `\r\n`, a bare `\r` or `\n`: `pyReadText` makes `\n` of all three.
 */
function detectedIndent(path: string): string {
  let text: string;
  try {
    text = readRegularText(path);
  } catch {
    return '  ';
  }
  for (const line of text.split('\n')) {
    if (!/^[ \t][ \t]*[^ \t]/.test(line)) continue;
    return line.startsWith('\t') ? '\t' : ' '.repeat(line.length - line.replace(/^ +/, '').length);
  }
  return '  ';
}

/** One container being written: its items from `at` on, their keys, and what a line of them starts with. */
interface Open {
  readonly close: string;
  readonly keys: readonly string[];
  readonly items: readonly PyValue[];
  readonly line: string;
  at: number;
}

/**
 * The host file's text: the bytes of `json.dumps(data, indent=<unit>, ensure_ascii=False)`, the
 * user's indent unit and non-ASCII text as itself (#118), so `"ไทย"` stays `"ไทย"`.
 *
 * Only the layout is written here, with a stack of its own: `json.dumps` with an indent recurses in
 * Python and met the recursion limit on a file the read lets through (`HOST_FILE_DEPTH`; J97-X). The
 * keys, scalars and empty containers are `dumpJson`'s own spelling (`leafTexts`).
 */
function hostJsonText(data: PyValue, indent: string): string {
  const leaves: PyValue[] = [];
  const before: string[] = []; // the layout in front of each leaf
  let layout = '';
  const open: Open[] = [];
  let next: PyValue | null = data;
  while (next !== null) {
    const line: string = `${open.length === 0 ? '\n' : (open[open.length - 1] as Open).line}${indent}`;
    if (next.t === 'dict' && next.v.size > 0) {
      layout += '{';
      open.push({ close: '}', keys: [...next.v.keys()], items: [...next.v.values()], line, at: 0 });
    } else if (next.t === 'list' && next.v.length > 0) {
      layout += '[';
      open.push({ close: ']', keys: [], items: next.v, line, at: 0 });
    } else {
      leaves.push(next);
      before.push(layout);
      layout = '';
    }
    next = null;
    while (next === null && open.length > 0) {
      const top = open[open.length - 1] as Open;
      const at = top.at;
      if (at === top.items.length) {
        open.pop();
        layout += `${open.length === 0 ? '\n' : (open[open.length - 1] as Open).line}${top.close}`;
        continue;
      }
      layout += at === 0 ? top.line : `,${top.line}`;
      if (top.keys.length > 0) {
        leaves.push({ t: 'str', v: top.keys[at] as string });
        before.push(layout);
        layout = ': ';
      }
      top.at = at + 1;
      next = top.items[at] as PyValue;
    }
  }
  const texts = leafTexts(leaves);
  return before.map((gap, i) => gap + (texts[i] as string)).join('') + layout;
}

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Each leaf as `dumpJson` spells it, all in one call: they are written as one list with a newline
 * between them, and no JSON text holds a raw newline inside a string.
 *
 * A LONE surrogate is all `ensure_ascii=False` leaves that UTF-8 cannot carry (`"\ud800"` in the file
 * decodes to one): it goes back out as the escape it came in as.
 */
function leafTexts(leaves: PyValue[]): string[] {
  return dumpJson({ t: 'list', v: leaves }, { ensureAscii: false, separators: ['\n', ': '] })
    .slice(1, -1)
    .replace(LONE_SURROGATE, (lone) => `\\u${lone.charCodeAt(0).toString(16)}`)
    .split('\n');
}

/** The LOCAL date, `YYYY-MM-DD`. */
function today(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The name the next backup of `path` gets: the first one that is not taken, a dangling link's
 * included.
 *
 * `<name>.backup-<date>` when nothing holds that name, then `<name>.backup-<date>.1`, `.2`, ... on
 * the same day. The plan lines print this same name before the write, so what the plan says and what
 * the write does are one computation.
 */
export function backupTarget(path: string): string {
  const dated = `${path}.backup-${today()}`;
  let candidate = dated;
  for (let n = 1; pyLexists(candidate); n += 1) candidate = `${dated}.${n}`;
  return candidate;
}

/**
 * Copy the file aside before changing it. Returns the copy, or `null` if there was none.
 *
 * Dated, so a person looking at their own config directory a week later can tell when it happened —
 * and NEVER OVERWRITTEN (#138). Until job65 a second run on the same day wrote the same
 * `<name>.backup-<date>` on purpose, "rather than growing a pile nobody prunes"; the README's undo
 * promise is that the backup restores the file as it was BEFORE bantamkit touched it, and the second
 * run was overwriting exactly that copy with the first run's output. A pile of dated copies is the
 * price of an undo that works; the counter suffix is the price of keeping the documented name for the
 * first one.
 *
 * The copy follows a symlink on the source, so it holds the REAL file's bytes and sits beside the
 * path the report names.
 */
export function backup(path: string): string | null {
  if (!pyExists(path)) return null;
  const target = backupTarget(path);
  const failed = copyAside(path, target);
  if (failed !== null) throw new InstallError(`cannot back up ${path}: ${failed}`);
  return target;
}
