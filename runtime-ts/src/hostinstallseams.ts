/**
 * The seams of `hostinstall.ts` (#316 G9, J97-4): every piece where each runtime answers from its
 * own library or its own launcher, cut out so that `hostinstall.ts` can be compiled to Python
 * (`_generated/hostinstall.py`) while the Python installer keeps the answers it has always given.
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/ts2py-bantamkit/ts2py.toml` whose Python half is the hand-written `bantamkit/hostinstall.py`
 * code the TypeScript was ported from, read from that module at call time (so a caller who rebinds
 * one of its names there is answered as before).
 *
 * What is here, and what the Python half is:
 *
 * - `configPath`, `settingsPath`: the host file and `~/.claude/settings.json` -> the hand-written
 *   `host_config_path` / `claude_settings_path` (`Path.home()`, `platform.system()`, `pathlib`'s
 *   own joining, which keeps a `..` that `path.join` folds);
 * - `readConfig`: the read, the decode, the empty test, the parse and the refusals ->
 *   `_read_config`, as the owner ruled on 2026-12-10 (J97-L): a file that is not UTF-8 refused on
 *   both (D2, D3), empty only when it holds nothing but what both `trim()` and `strip()` take (D4
 *   as Python, D5 as Node), the bytes as read (D7 as Node), a presence that cannot be told refused
 *   as unreadable (D11) and a file nested deeper than `DEPTH_LIMIT` refused (D12);
 * - `writeConfig`: the mkdir, the temp file, the carried mode, the indent and the text, the
 *   rename -> `_write_config` (D8 as Python: no re-indent inside a string after U+2028; D13: a
 *   parent that cannot be made refused as a write that fails; D14: the OS text is CPython's
 *   `str(OSError)` on both since J103-A2, `pyOSErrorMessage` here; it was ruled different);
 * - `backupTarget`, `backup`: the dated name and the copy -> `_backup_target` / `_backup`
 *   (`shutil.copy2`; D14's OS sentences, CPython's on both since J103-A2); `pathExists`:
 *   `existsSync` -> `stdlib312.path_exists`
 *   (D11: 3.12 re-raises EACCES);
 * - `claudeAdd`: `claude mcp add` and the line the report prints -> `_install_via_claude_cli`
 *   (`shutil.which`, `subprocess.run`; D10: a `claude` that cannot be run for want of the right is
 *   not on PATH, Python's sentence, ruled 2026-12-10);
 * - `ownCommand`, `ownHookCommand`, `hookLine`: what a host should launch, the command a hook entry
 *   runs, and this install's own -> `this_command`, `hook_command`, `_own_hook_command`. Ruled
 *   different (docs/porting.md, "--install's recorded command"): each runtime names its own
 *   launcher, and only Node has a kept install (`thisCommand` below, the `npx`-cache arm);
 * - `olderCommands`: the commands an older release of THIS runtime wrote for the launcher that is
 *   running now (#316 J103-A5) -> `_older_commands` (a virtual environment's base interpreter,
 *   which `this_command` named until J97-L); none on Node (below, with its history);
 * - `quoted`: a name in a refusal between single quotes, as given (ruled as Node 2026-12-10; the
 *   hand-written `repr` until J97-L);
 * - `commandLine`: the report's `command:` line, trimmed at the end of JavaScript's `\s` (D15,
 *   ruled as Node 2026-12-10; Python's `str.rstrip` took U+001C-U+001F and U+0085 until J97-L);
 * - `noServers`: never: a JSON `null` under the server key is a value that is not an object (D1,
 *   ruled as Node 2026-12-10; the hand-written `install` took it for no server table);
 * - `keepsEntry`: a hook list keeps an entry unless `withoutOurs` gave back `null`, a user's JSON
 *   `null` entry included (D9, ruled as Node 2026-12-10; Python dropped it until J97-L);
 * - `sameEntry`, `entryText`, `wantedText`, `lift`: the entry comparison (`==`), the two JSON
 *   texts of the conflict message (`json.dumps(..., sort_keys=True)`) and a planned entry as a
 *   value of the file (the dict itself), over Python's own values;
 * - `truthy`: `not yes` / `not ask()` -> `bool`;
 * - `probeSettings`: `hasBantamkitHooks`' read, which answers no instead of refusing ->
 *   `_read_config` with the four exception classes `has_bantamkit_hooks` caught.
 *
 * D1-D5 and D7-D15 are J97-1's and J97-4's, ruled by the owner on 2026-12-10 and landed by J97-L
 * (`tools/conformance/lib/g9_j97.pins.json`). D14, the OS text, was ruled each runtime's own; the
 * 2026-12-11 definition superseded that and J103-A2 made it CPython's `str(OSError)` on both.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CommandOptions, ENTRY, type Host, InstallError, type PyDict } from './hostinstall.js';
import { currentInstall, Undetermined } from './mcp/identity.js';
import { asPyOSError, pyOSErrorMessage } from './memory/pyfs.js';
import { bantamkitDirFor, ensureBantamkitGitignore } from './memory/store.js';
import { compareVersions, keptCli, keptManifest, keptPrefix, PACKAGE, runInstaller, shlexJoin } from './npminstall.js';
import { dumpJson, fromJs, parseJsonHostDepth, PyJSONDecodeError, type PyValue } from './pyjson.js';

const pyDict = (entries?: Iterable<readonly [string, PyValue]>): PyDict => ({ t: 'dict', v: new Map(entries) });

const dumps = (value: unknown, indent: number | null = null, sortKeys = false): string =>
  dumpJson(fromJs(value), { indent, sortKeys });

/**
 * The file `--install <host>` would write, on THIS platform.
 *
 * Resolved from `homedir()` and `APPDATA` and nothing else — point `HOME`/`USERPROFILE` at a
 * temporary directory and every path moves with it, which is what makes the tests possible.
 *
 * `claude` has no entry here: its arm shells out to `claude mcp add` and never names a path.
 */
export function configPath(host: Host): string {
  const home = homedir();
  const appdata = process.env.APPDATA;
  const roaming = appdata !== undefined && appdata !== '' ? appdata : join(home, 'AppData', 'Roaming');
  if (host === 'claude-desktop') {
    if (process.platform === 'darwin') {
      return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
    }
    if (process.platform === 'win32') return join(roaming, 'Claude', 'claude_desktop_config.json');
    return join(home, '.config', 'Claude', 'claude_desktop_config.json');
  }
  if (host === 'copilot') {
    if (process.platform === 'darwin') {
      return join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
    }
    if (process.platform === 'win32') return join(roaming, 'Code', 'User', 'mcp.json');
    return join(home, '.config', 'Code', 'User', 'mcp.json');
  }
  if (host === 'cursor') return join(home, '.cursor', 'mcp.json');
  throw new InstallError(`no configuration file is written for ${host}`);
}

/** `~/.claude/settings.json`, resolved from `homedir()` and nothing else. */
export function settingsPath(): string {
  return join(homedir(), '.claude', 'settings.json');
}

/**
 * `type(x).__name__` for the values `json.loads` can return.
 *
 * The reference prints CPython's type name and this sentence is compared byte for byte, so
 * `typeof` is wrong in five of the six cases: `string`/`str`, `number`/`int`, `boolean`/`bool`.
 * The first version of this translated only `list` and `NoneType` — and both unit tests used
 * `[1, 2, 3]`, the ONE input where the two vocabularies happen to agree, so neither suite
 * could see it. Review measured `"hello"` and `5`.
 *
 * Since #118 the value is tagged by the same split `json` makes — a JSON number with no
 * fraction and no exponent is `int`, everything else `float` — so the tag IS the name.
 */
function pyTypeName(value: PyValue): string {
  switch (value.t) {
    case 'null':
      return 'NoneType';
    case 'bool':
      return 'bool';
    case 'int':
      return 'int';
    case 'float':
      return 'float';
    case 'str':
      return 'str';
    case 'list':
      return 'list';
    case 'dict':
      return 'dict';
  }
}

/**
 * The first non-finite float in `value`, with where it sits, or `null`. Depth-first, in
 * document order, so both runtimes name the same number when a file holds two.
 */
function nonFiniteIn(value: PyValue, trail: readonly (string | number)[]): { where: string; value: number } | null {
  if (value.t === 'float' && !Number.isFinite(value.v)) return { where: whereIs(trail), value: value.v };
  if (value.t === 'dict') {
    for (const [key, item] of value.v) {
      const found = nonFiniteIn(item, [...trail, key]);
      if (found !== null) return found;
    }
  } else if (value.t === 'list') {
    for (const [index, item] of value.v.entries()) {
      const found = nonFiniteIn(item, [...trail, index]);
      if (found !== null) return found;
    }
  }
  return null;
}

/** `mcpServers.other.huge`, `servers.list[2]`: keys joined by `.`, indexes in brackets. */
function whereIs(trail: readonly (string | number)[]): string {
  let out = '';
  for (const segment of trail) {
    if (typeof segment === 'number') out += `[${segment}]`;
    else out += out === '' ? segment : `.${segment}`;
  }
  return out === '' ? 'the top level' : out;
}

/**
 * THE HOST FILE IS HELD AS THE REFERENCE HOLDS IT (#118): a tagged `PyValue` from
 * `parseJson`, never a `JSON.parse` object. The difference is the user's own data: through a
 * JS number `12345678901234567890` becomes `1.2345678901234567e+19`, `1.0` becomes `1`, and
 * `1e400` becomes `Infinity` and is written back as that bare word, which no JSON parser —
 * Cursor's included — will read. Through a JS object an integer-like key such as `"9"` moves
 * to the front. A `Map` of `PyValue`s keeps the int/float split, the arbitrary precision and
 * the key order the file had, so `dumpJson` writes back the bytes `json.dumps` writes.
 *
 * `member` names the one top-level key the caller reads (`hooks`, or the host's server key),
 * and `within`, when given, the one key of that member's object it reads (the server entry):
 * every other value is only carried to `writeConfig`. Node reads the whole file either way. The
 * Python half tags what is read and holds the rest as `json.loads` read it, so a large host file
 * is not converted to tagged values and back for keys nothing reads (J97-P).
 */
/**
 * Whether `path` is there, as CPython 3.12's `Path.exists()` answers: no for ENOENT, ENOTDIR, EBADF
 * and ELOOP, and for anything that is not an OS error; any other OS error (EACCES on a directory
 * that cannot be searched) is a file that cannot be read (D11, ruled 2026-12-10, J97-L: Node took
 * it for absent and crashed on the write).
 */
function present(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (typeof err.errno !== 'number' || ['ENOENT', 'ENOTDIR', 'EBADF', 'ELOOP'].includes(err.code ?? '')) {
      return false;
    }
    throw new InstallError(`cannot read ${path}: ${pyOSErrorMessage(err, path)}`);
  }
}

/** The characters both `trim()` and Python's `str.strip()` take (D4, D5): `trim()`'s less U+FEFF. */
const BOTH_SPACE = new Set(
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000',
);

function bothTrimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && BOTH_SPACE.has(text[start] as string)) start += 1;
  while (end > start && BOTH_SPACE.has(text[end - 1] as string)) end -= 1;
  return text.slice(start, end);
}

/**
 * The deepest a host file may nest, the top-level object counted (D12, ruled 2026-12-10, J97-L):
 * what CPython 3.12 read and wrote from the command line before the ruling. One level deeper is
 * refused on both runtimes before either parser recurses.
 */
const DEPTH_LIMIT = 988;

function tooDeep(path: string): InstallError {
  return new InstallError(`${path} is nested too deeply (more than ${DEPTH_LIMIT} levels), so this refuses to touch it`);
}

function nestedDeeperThan(text: string, limit: number): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) {
      inString = true;
    } else if (c === 0x5b || c === 0x7b) {
      depth += 1;
      if (depth > limit) return true;
    } else if (c === 0x5d || c === 0x7d) {
      depth -= 1;
    }
  }
  return false;
}

export function readConfig(path: string, member?: string, within?: string): PyDict {
  void member;
  void within;
  if (!present(path)) return pyDict();
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (e) {
    throw new InstallError(`cannot read ${path}: ${pyOSErrorMessage(e, path)}`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new InstallError(`${path} is not UTF-8, so this refuses to touch it`);
  }
  if (bothTrimmed(text) === '') return pyDict();
  if (nestedDeeperThan(text, DEPTH_LIMIT)) throw tooDeep(path);
  let loaded: PyValue;
  try {
    loaded = parseJsonHostDepth(text);
  } catch (e) {
    if (e instanceof RangeError) throw tooDeep(path);
    if (!(e instanceof PyJSONDecodeError)) throw e;
    // The reference reports CPython's message, line and column, and so does this parser —
    // the ruling that once covered V8's `Unexpected token …` wording retired with #118.
    throw new InstallError(
      `${path} is not valid JSON, so this refuses to touch it: ${e.msg} (line ${e.lineno}, column ${e.colno})`,
    );
  }
  if (loaded.t !== 'dict') {
    throw new InstallError(`${path} holds ${pyTypeName(loaded)}, not an object; refusing to touch it`);
  }
  // A NUMBER JSON CANNOT CARRY IS REFUSED HERE, before anything is planned (#118). `1e400`
  // decodes to `Infinity` and `dumpJson` — faithful to `json.dumps` — would write it back as
  // that bare word, which no JSON parser accepts: the host then cannot read ANY of its
  // servers, and the next run of this very command refuses its own output. The literals
  // `NaN`/`Infinity` that CPython's decoder tolerates take the same door.
  const found = nonFiniteIn(loaded, []);
  if (found !== null) {
    const spelled = dumpJson({ t: 'float', v: found.value });
    throw new InstallError(`${path} has a number at ${found.where} that JSON cannot carry (${spelled}); refusing to touch it`);
  }
  return loaded;
}

/**
 * Where the bytes land: the file ITSELF, through any symlink (#136).
 *
 * A dotfiles user keeps `~/.cursor/mcp.json` as a link into a repository. Writing a temp file
 * beside the LINK and renaming it onto the link's name replaces the link with a detached
 * regular file: the repository copy never gets the entry and the next sync reverts it without
 * a word. `realpathSync` wants the target to exist; a link whose target is not there yet is
 * followed by hand (the reference's `os.path.realpath` is non-strict), so the write creates
 * the target and the link stays a link either way.
 */
function writeTarget(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    // ENOENT: a fresh file, or a link whose target does not exist yet.
  }
  let at = path;
  for (let hops = 0; hops < 40; hops += 1) {
    let link: string;
    try {
      if (!lstatSync(at).isSymbolicLink()) return at;
      link = readlinkSync(at);
    } catch {
      return at;
    }
    at = resolve(dirname(at), link);
  }
  return at;
}

/**
 * Write the whole document, atomically, leaving no half-file behind on a crash — and atomic
 * ONTO THE REAL FILE: the temp file is made beside `writeTarget(path)` and renamed onto it, so
 * a symlinked config is written through rather than swapped for a regular file.
 */
export function writeConfig(path: string, data: PyValue): void {
  let target: string;
  try {
    mkdirSync(dirname(path), { recursive: true });
    target = writeTarget(path);
    if (target !== path) mkdirSync(dirname(target), { recursive: true });
  } catch (e) {
    throw new InstallError(`cannot write ${path}: ${pyOSErrorMessage(e, path)}`);
  }
  const tmp = `${target}.bantamkit-tmp`;
  // The mode of the file being replaced, carried onto its replacement. A host config holds
  // API keys in per-server `env` blocks, and a user who chmod'ed theirs to 0600 had it come
  // back 0644, because a fresh temp file gets the process umask. Measured on both runtimes
  // before this line existed.
  const mode = existsSync(target) ? statSync(target).mode & 0o7777 : null;
  try {
    writeFileSync(tmp, `${hostJsonText(data, detectedIndent(target))}\n`, 'utf8');
    if (mode !== null) chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new InstallError(`cannot write ${path}: ${pyOSErrorMessage(e, tmp)}`);
  }
}

/**
 * The indent unit the file already uses: a tab, or N spaces; two for a new file (#118).
 *
 * Read off the FIRST line that starts with whitespace and has something after it. A JSON
 * string cannot hold a raw newline, so every line start is structural and that line is a
 * depth-one member. A file with no such line (absent, empty, all on one line) gets two
 * spaces, which is what this writer always used. The reference's `_detected_indent` applies
 * the same rule to the same text.
 *
 * Lines break where Python's universal newlines break them — `\r\n`, a bare `\r`, or `\n` —
 * because the reference reads through `Path.read_text`, which translates all three. Splitting
 * on `\n` alone saw a classic-Mac (CR-only) file as one line, fell back to two spaces, and so
 * wrote different bytes from the reference and lost the file's indent (#118, review J66-12 B1).
 */
function detectedIndent(path: string): string {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return '  ';
  }
  for (const line of text.split(/\r\n|\r|\n/)) {
    if ((line[0] !== ' ' && line[0] !== '\t') || !/[^ \t\r]/.test(line)) continue;
    if (line[0] === '\t') return '\t';
    return ' '.repeat(line.length - line.replace(/^ +/, '').length);
  }
  return '  ';
}

/**
 * The host file's text: the user's indent unit, non-ASCII as literal UTF-8 (#118) — the
 * bytes the reference's `json.dumps(data, indent=<unit>, ensure_ascii=False)` writes.
 *
 * Built from `dumpJson`'s `ensure_ascii` output at indent 2, which is already CPython's in
 * every other respect, by two rewrites that cannot touch a string's meaning:
 *   - indentation: every line start in that output is structural (a string holds no raw
 *     newline), and its leading spaces are exactly 2 × depth, so they become unit × depth;
 *   - escapes: each `\uXXXX` at 0x7f or above goes back to the character itself — a valid
 *     surrogate PAIR as one astral character — which is what `ensure_ascii=False` writes
 *     (it escapes only `"`, `\` and C0). A LONE surrogate stays escaped: UTF-8 cannot carry
 *     it, and the reference writes it back the same way. A `\\` pair is consumed first, so
 *     the text `ก` inside a string (an escaped backslash) is never mistaken for one.
 */
function hostJsonText(data: PyValue, indent: string): string {
  const ascii = dumpJson(data, { indent: 2 });
  const unescaped = ascii.replace(
    /\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})|\\u([0-9a-f]{4})|\\[^u]/g,
    (whole, high?: string, low?: string, single?: string) => {
      if (high !== undefined && low !== undefined) {
        return String.fromCharCode(parseInt(high, 16), parseInt(low, 16));
      }
      if (single === undefined) return whole;
      const unit = parseInt(single, 16);
      if (unit < 0x7f || (unit >= 0xd800 && unit <= 0xdfff)) return whole;
      return String.fromCharCode(unit);
    },
  );
  if (indent === '  ') return unescaped;
  // Line by line at LF only: a multiline `^` also matched after a literal U+2028 / U+2029 and
  // re-indented the spaces inside a string (D8, ruled as Python 2026-12-10, J97-L).
  return unescaped
    .split('\n')
    .map((line) => line.replace(/^((?: {2})+)/, (lead: string) => indent.repeat(lead.length / 2)))
    .join('\n');
}

/** `date.today().isoformat()` — the LOCAL date, which is what the reference takes. */
function today(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** `os.path.lexists`: there is SOMETHING at this name, a dangling link included. */
function lexists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The name the next backup of `path` gets: the first one that is not taken.
 *
 * `<name>.backup-<date>` when nothing holds that name, then `<name>.backup-<date>.1`, `.2`,
 * ... on the same day. The plan lines print this same name before the write, so what the
 * plan says and what the write does are one computation.
 */
export function backupTarget(path: string): string {
  const stamp = today();
  let candidate = `${path}.backup-${stamp}`;
  for (let n = 1; lexists(candidate); n += 1) candidate = `${path}.backup-${stamp}.${n}`;
  return candidate;
}

/**
 * Copy the file aside before changing it. Returns the copy, or `null` if there was none.
 *
 * Dated, so a person looking at their own config directory a week later can tell when it
 * happened — and NEVER OVERWRITTEN (#138). Until job65 a second run on the same day wrote the
 * same `<name>.backup-<date>` on purpose, "rather than growing a pile nobody prunes"; the
 * README's undo promise is that the backup restores the file as it was BEFORE bantamkit
 * touched it, and the second run was overwriting exactly that copy with the first run's
 * output. A pile of dated copies is the price of an undo that works; the counter suffix is
 * the price of keeping the documented name for the first one.
 *
 * `copyFileSync` follows a symlink on the source, so the copy holds the REAL file's bytes and
 * sits beside the path the report names.
 */
export function backup(path: string): string | null {
  if (!existsSync(path)) return null;
  const target = backupTarget(path);
  try {
    copyFileSync(path, target);
  } catch (e) {
    throw new InstallError(`cannot back up ${path}: ${copyErrorText(e, path, target)}`);
  }
  return target;
}

/**
 * `str(OSError)` of the copy that failed, as `shutil.copy2` raises it (J103-A2; D14's OS text,
 * ruled different until then): libuv's `copyfile` names both files, CPython's copy opens the source
 * and then creates the copy, and its error names the one file the failing `open` was given. So the
 * source is opened first here, and a copy that fails after that names the copy.
 */
function copyErrorText(e: unknown, source: string, target: string): string {
  try {
    closeSync(openSync(source, 'r'));
  } catch (opened) {
    return pyOSErrorMessage(opened, source);
  }
  const err = e as NodeJS.ErrnoException;
  if (typeof err?.errno === 'number' && typeof err.code === 'string' && typeof err.syscall === 'string') {
    return asPyOSError({ code: err.code, errno: err.errno }, target).message;
  }
  return pyOSErrorMessage(e);
}

/** `existsSync`, where the reference asks `stdlib312.path_exists`. */
export function pathExists(path: string): boolean {
  return existsSync(path);
}

function installViaClaudeCli(command: string, args: string[]): string[] {
  const argv = ['mcp', 'add', ENTRY, '-s', 'user', '--', command, ...args];
  // `shell: true` ON WINDOWS ONLY. An npm-installed `claude` is a `claude.cmd` shim, and
  // `spawnSync` refuses to launch a batch file without a shell — it returns ENOENT, which
  // this function would report as "not on PATH", the one message guaranteed to send someone
  // looking in the wrong place. The reference has no such problem: `shutil.which` honours
  // PATHEXT and `CreateProcess` runs the shim. Arguments are quoted because `shell: true`
  // hands the string to `cmd.exe`, and a path with a space is the normal case on Windows.
  const win = process.platform === 'win32';
  const quotedArgv = win ? argv.map((a) => (/[\s"^&|<>]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : argv;
  const done = spawnSync('claude', quotedArgv, { encoding: 'utf8', shell: win });
  if (done.error) {
    const code = (done.error as NodeJS.ErrnoException).code;
    // EACCES: no `claude` on PATH that may be run (a file without its execute bit, a directory),
    // which `shutil.which` skips: Python's sentence (D10, ruled 2026-12-10, J97-L).
    if (code === 'ENOENT' || code === 'EACCES') {
      throw new InstallError(
        'the `claude` command is not on PATH, so this cannot register with Claude Code. ' +
          'Install Claude Code, or add the entry by hand — `docs/install.md` gives the shape.',
      );
    }
    throw new InstallError(`could not run claude: ${done.error.message}`);
  }
  if (done.status !== 0) {
    const detail = (done.stderr || done.stdout || '').trim();
    throw new InstallError(
      `\`claude mcp add\` failed (exit ${done.status})${detail ? `\n${detail}` : ''}`,
    );
  }
  return argv;
}

/** `claude mcp add ...` run, and the command line the report prints for it. */
export function claudeAdd(command: string, args: string[]): string {
  return `claude ${installViaClaudeCli(command, args).join(' ')}`;
}

function ownVersion(): string {
  return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
    .version;
}

/** The kept install's version, or `null` when there is no readable manifest with one. */
function keptVersion(prefix: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(keptManifest(prefix), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : null;
  } catch {
    return null;
  }
}

/** The installer's last non-blank line — stderr's, when npm wrote any, since it is appended last. */
function lastLine(output: string): string {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  return lines.length === 0 ? 'it printed nothing' : (lines[lines.length - 1] ?? '');
}

/**
 * What a host should run to get THIS server: `<absolute node> <absolute dist/cli.js>`.
 *
 * NOT `npx -y bantamkit-mcp` ANY MORE — see `hostinstall.ts`'s header for the measurement: with
 * a warm cache and no network that command hangs silently, so a host that launches it offline
 * sees a handshake timeout. Not a bare `node` either, because a GUI host's PATH need not have
 * one, and not a `.bin` shim, whose `#!/usr/bin/env node` fails the same way (measured: exit
 * 127). `process.execPath` is the node binary running THIS process, which is known to work.
 *
 * WHICH `cli.js` DEPENDS ON THE INSTALL SHAPE, and the shape is `currentInstall()`'s answer:
 *
 *   - `ephemeral` (an `npx` cache): this process's own `cli.js` lives in a cache npm may discard,
 *     so the recorded one is the KEPT install at `keptPrefix()`. If its manifest already reports
 *     this version OR A NEWER ONE and its `cli.js` is there, nothing runs — a second `--install`
 *     for another host works offline, and a stale `npx` cache never moves a kept install that
 *     `--update` took further back to its own version (J51-9a). Otherwise `npm install --prefix <kept> bantamkit-mcp@<this version>`
 *     runs once, through the same spawner `--update` uses, and the `cli.js` is confirmed after.
 *     npm creates a missing prefix directory itself (measured, npm 11.6.2), so nothing is made
 *     here first and a failed install leaves no empty directory of this module's making.
 *   - every other shape (`registry`, `local-file`, `linked`, `checkout`) is already kept, so it
 *     is this process's own `dist/cli.js`.
 *
 * Every failure is an `InstallError` thrown BEFORE any host configuration is read or written.
 * `hostinstall.ts`' `thisCommand` is this function; the Python half is `this_command()`.
 */
export function ownCommand(options: CommandOptions = {}): { command: string; args: string[] } {
  let shape: string;
  try {
    shape = (options.shape ?? ((): string => currentInstall().shape))();
  } catch (e) {
    if (!(e instanceof Undetermined)) throw e;
    // AN ORIGIN THIS BUILD CANNOT READ (a git or tarball URL) IS NOT A REFUSAL OUTSIDE AN `npx`
    // CACHE (#316 J103-AY, J103-AR (3e)): every shape but `ephemeral` launches this process's own
    // `cli.js`, which needs no origin, so the entry is written as the reference writes one from a
    // git install (`this_command()` asks no shape). Inside an `npx` cache the kept install it
    // would make is a registry build, not this one, so it still refuses (J103-AR (3c)).
    if (!e.inNpxCache) shape = 'checkout';
    else {
      throw new InstallError(
        `--install could not tell how this install was made, so it will not guess which copy a host should launch: ${e.message}`,
      );
    }
  }
  const node = process.execPath;
  if (shape !== 'ephemeral') {
    return { command: node, args: [fileURLToPath(new URL('./cli.js', import.meta.url))] };
  }

  const version = options.version ?? ownVersion();
  const prefix = keptPrefix();
  const cli = keptCli(prefix);
  const kept = keptVersion(prefix);
  // NEVER LOWER THE KEPT INSTALL (J51-9a). An `npx` cache can be older than the kept install —
  // `--update` moved the kept install on, and this cache was filled weeks ago — and every host
  // already launches the kept one, so installing THIS version over it would move them all back.
  // A kept version at or above this one is recorded as it is. `compareVersions` is total: a
  // component that is not all digits sorts after every number, so a version it cannot read as
  // numbers counts as newer and is left alone rather than overwritten. A blank one is no version.
  if (kept !== null && kept.trim() !== '' && compareVersions(kept, version) >= 0 && existsSync(cli)) {
    return { command: node, args: [cli] };
  }

  const command = ['npm', 'install', '--prefix', prefix, `${PACKAGE}@${version}`];
  const rendered = shlexJoin(command);
  // THE THIRD `.bantamkit` CREATOR (J54-3), and the one that creates the most of it: npm makes
  // a missing `--prefix` itself, so this line — not `MemoryStore`, not `EventLog` — is what
  // brings `<homedir>/.bantamkit` into existence on a machine that has never saved a memory.
  // Measured on the machine this was found on: 28 MB of install tree under a `~/.bantamkit`
  // with no `.gitignore`, every byte of it untracked in a `$HOME` that is a git repository.
  //
  // Checked BEFORE npm runs, per user ruling #2, for the reason both other creators check it
  // before their own mkdir: afterwards the directory exists either way and the question
  // "did THIS call create it" is unanswerable. A `~/.bantamkit` that was already there —
  // holding an older kept install, a memory store, or an ignore file the operator deleted on
  // purpose — is left exactly as it is.
  const bantamkitDir = bantamkitDirFor(prefix);
  const bantamkitDirExistedBefore = bantamkitDir !== null && existsSync(bantamkitDir);
  const [code, output] = (options.installer ?? runInstaller)(command);
  // BEFORE THE REFUSALS, AND THAT ORDER IS MEASURED, not tidy. A `npm install --prefix` that
  // FAILS still leaves the prefix behind: measured 2026-09-18 with `npm_config_offline=true`
  // against an empty cache — exit 1, and `<home>/.bantamkit/mcp` there afterwards. A refusal
  // that returned first would leave exactly the directory this closes over: made by bantamkit's
  // own command, holding nothing anybody asked for, and visible to git. The helper never
  // creates `bantamkitDir` itself, so an installer that made nothing writes nothing here.
  if (bantamkitDir !== null) ensureBantamkitGitignore(bantamkitDir, !bantamkitDirExistedBefore);
  const refused = `could not make the kept install at ${prefix}, so no host configuration was changed: ${rendered} exited ${code}`;
  if (code !== 0) throw new InstallError(`${refused}: ${lastLine(output)}`);
  if (!existsSync(cli)) throw new InstallError(`${refused} but left no ${cli}`);
  return { command: node, args: [cli] };
}

/** A command an older release of this runtime wrote into a host for the launcher running now. */
export interface OlderCommand {
  readonly command: string;
  readonly args: string[];
}

/**
 * The commands an OLDER RELEASE OF THIS RUNTIME wrote for the launcher that is running now, which
 * `install` replaces without `--force` (#316 J103-A5). Each one is an entry this process's own
 * launcher would have written before a fix changed the spelling, so it is ours and stale, never
 * somebody else's. Hook entries need none of this: every command the Python package ever wrote
 * for a hook names `bantamkit` and ends in ` --hook`, so `isLegacyOurs` already claims one without
 * its marker (measured from a scratch venv on the starting SHA: seven entries, not eight).
 *
 * NONE ON NODE, AND THAT IS READ OFF THE HISTORY (`git log -L` over `thisCommand`):
 *
 *   - v0.29.0 to v0.33.x wrote `npx -y bantamkit-mcp` (73758e58). Its ARGS differ from every entry
 *     written since, so it is not the same launcher's entry with another command: it is still the
 *     ordinary "different settings" refusal;
 *   - v0.34.0 (24c0e76a, J51-4) on wrote `<process.execPath> <dist/cli.js>`, the kept install's
 *     `cli.js` on an `npx` cache (J51-9a), and that is what this release writes for the same
 *     launcher. A different node binary or a moved `cli.js` is another launcher, not an older
 *     spelling of this one.
 *
 * The Python half is `_older_commands()`: from a virtual environment, the base interpreter
 * `this_command()` resolved the venv's link to until J97-L, with the same args.
 */
export function olderCommands(_options: CommandOptions = {}): OlderCommand[] {
  return [];
}

/** The one command all seven hook entries run: `shlexJoin([command, ...args, '--hook'])`. */
export function hookLine(command: string, args: readonly string[]): string {
  return shlexJoin([command, ...args, '--hook']);
}

/**
 * The command this install writes, for `--remove-hooks`' ownership test; `null` on any failure.
 *
 * Removal still does not need to know what a host should launch. It reads this only to
 * recognise an entry the host has stripped (`isExactlyOurs`), and NOTHING HERE RUNS npm:
 * on an `npx` cache the answer is `null`, because the kept install `thisCommand` would make
 * lives under `node_modules/bantamkit-mcp` and its entries name us already. A shape that cannot
 * be determined is `null` too. A failure here must never stand between an operator and the
 * ability to undo, so the removal goes on with the entry-local tests alone.
 */
export function ownHookCommand(options: CommandOptions): string | null {
  try {
    const shape = (options.shape ?? ((): string => currentInstall().shape))();
    if (shape === 'ephemeral') return null;
    return hookLine(process.execPath, [fileURLToPath(new URL('./cli.js', import.meta.url))]);
  } catch {
    return null;
  }
}

/** A name in a refusal, single-quoted (the reference: `repr`). */
export function quoted(text: string): string {
  return `'${text}'`;
}

/** The report's `command:` line, trailing whitespace cut. */
export function commandLine(command: string, args: string[]): string {
  return `  command: ${command} ${args.join(' ')}`.replace(/\s+$/, '');
}

/** Whether a value under the server key stands for no table at all (never, here: `null` is refused). */
export function noServers(_raw: PyValue): boolean {
  return false;
}

/** Whether a hook list keeps what `withoutOurs` gave back for one of its entries. */
export function keepsEntry(trimmed: PyValue | null): boolean {
  return trimmed !== null;
}

/** Whether the entry in the file is the entry this run would write. */
export function sameEntry(existing: PyValue, wanted: Record<string, unknown>): boolean {
  return dumpJson(existing, { sortKeys: true }) === dumps(wanted, null, true);
}

/** The entry in the file, as the conflict message prints it. */
export function entryText(existing: PyValue): string {
  return dumpJson(existing, { sortKeys: true });
}

/** The entry this run would write, as the conflict message prints it. */
export function wantedText(wanted: Record<string, unknown>): string {
  return dumps(wanted, null, true);
}

/** A planned entry as a value of the file. */
export function lift(value: Record<string, unknown>): PyValue {
  return fromJs(value);
}

/** JavaScript's truthiness, where the reference asks Python's. */
export function truthy(value: unknown): boolean {
  return Boolean(value);
}

/**
 * The settings file for `hasBantamkitHooks`, or `null` where reading it would be a refusal: not
 * there is an empty object, and a file that is not UTF-8, not JSON, not an object, or not
 * readable is `null`. Its `read_text` refuses bytes that are not UTF-8, so this does too.
 * `member` is `readConfig`'s.
 */
export function probeSettings(path: string, member?: string): PyDict | null {
  try {
    if (existsSync(path)) new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    return readConfig(path, member);
  } catch {
    return null;
  }
}
