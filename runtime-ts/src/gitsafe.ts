/**
 * How this package starts a program in a folder it did not make. Compiled into the Python
 * (`_generated/gitsafe.py`).
 *
 * - `programEnv()`: the environment for any program. `PATH` and `PYTHONPATH` keep their absolute
 *   entries only: an empty entry, `.` or `bin` names a place in the working folder.
 * - `findProgram(name, ...)`: the first such program on a `PATH`, by its absolute path.
 * - `elsewhere()`: the folder to start a program in when it needs none.
 * - `gitStart(folder)`: the arguments that stand before the git command and the environment, for a
 *   `git` that runs in `folder`, or `null` when they cannot be made, and then git is not to be run. What the USER configured (the system and the global file)
 *   counts as it always did. What the FOLDER configures cannot name a program: git answers from its
 *   own code and the files alone, and it reaches no other repository, no pager and no network.
 *
 * One thing the caller's own arguments must say: `git status` and `git diff` need
 * `--ignore-submodules=dirty` (or `all`), since git starts itself in each submodule under that
 * submodule's own configuration. A diff the folder gives to a program fails; `--no-ext-diff` helps.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';

export const PATHEXT_DEFAULT = '.COM;.EXE;.BAT;.CMD'; // Windows' own default when PATHEXT is unset
const IS_WIN = path.sep === '\\';
const X_OK = 1; // `fs.constants.X_OK`, spelled out for the compiler
// A no-shell spawn runs only these on Windows: a `git.cmd` / `git.bat` needs `cmd.exe` (#208).
const WIN_SPAWNABLE = ['.exe', '.com'];
const ASK_MS = 2000;
const ASK_BYTES = 1024 * 1024;

/** Where the user's own configuration and git's own programs are: the `GIT_*` names that stay. */
const KEPT = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM', 'GIT_EXEC_PATH'];

/**
 * Set over whatever the folder says, as `-c` arguments: a git before 2.31 reads no configuration from
 * the environment, and reads these. A key here has one name; `filter.<name>.*` is `foldersOwn`'s.
 */
const FIXED: readonly string[] = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.pager=cat',
  '-c', 'core.sshCommand=false',
  '-c', 'credential.helper=',
  '-c', 'gpg.program=false',
  '-c', 'gpg.ssh.program=false',
  '-c', 'gpg.x509.program=false',
  '-c', 'log.showSignature=false',
  '-c', 'safe.bareRepository=explicit',
];

/** The key that shows, in git's own answer, that it reads the environment's entries (2.31 and later). */
const ASKED = 'bantamkit.asked';

/** Whether a PATH entry names one place, whatever the working folder is. */
function absolute(entry: string, win: boolean): boolean {
  return win ? /^(?:[A-Za-z]:)?[\\/]/.test(entry) : entry.startsWith('/');
}

/** `pth` without the entries that name a place in the working folder. */
export function searchPath(pth: string, win: boolean = IS_WIN): string {
  const sep = win ? ';' : ':';
  const kept = pth.split(sep).filter((entry) => absolute(entry, win));
  // An empty PATH would itself mean the working folder.
  return kept.length === 0 && !win ? '/usr/bin:/bin' : kept.join(sep);
}

/**
 * `<d>/<n>` with the PATH entry `d` exactly as written: never normalized (#208 N1). One separator
 * (this OS's) goes between them unless `d` already ends with one (`/` on POSIX, `/` or `\` on
 * Windows). `/usr//bin` and `/a/../bin` are kept as spelled, which is what the kernel resolves when
 * it runs the path, and the string (so the `git-probe.json` key) is the same in both runtimes.
 */
function entryJoin(d: string, n: string): string {
  const ends = IS_WIN ? ['/', '\\'] : ['/'];
  return ends.some((e) => d.endsWith(e)) ? d + n : d + path.sep + n;
}

/** The first `name` this user may run on the absolute entries of `pth`, or null. */
export function findProgram(name: string, pth: string, ext: string, win: boolean = IS_WIN): string | null {
  const names = win
    ? (ext || PATHEXT_DEFAULT)
        .split(';')
        .filter((e) => e && WIN_SPAWNABLE.includes(e.toLowerCase()))
        .map((e) => `${name}${e}`)
    : [name];
  for (const d of pth.split(win ? ';' : ':')) {
    if (!absolute(d, win)) continue;
    for (const n of names) {
      const c = entryJoin(d, n);
      try {
        if (!fs.statSync(c).isFile()) continue;
        if (!win) fs.accessSync(c, X_OK);
        return c;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/** `git` on this process's PATH, by its absolute path, or null. */
export function gitProgram(): string | null {
  return findProgram('git', process.env['PATH'] ?? '', process.env['PATHEXT'] ?? '');
}

/** The absolute entries of a path list of this platform. */
function absoluteEntries(list: string): string {
  const sep = IS_WIN ? ';' : ':';
  return list.split(sep).filter((entry) => absolute(entry, IS_WIN)).join(sep);
}

/** This process's environment, its PATH through `searchPath`, its PYTHONPATH the absolute entries. */
export function programEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (name.toUpperCase() === 'PYTHONPATH') {
      const kept = absoluteEntries(value);
      if (kept !== '') env[name] = kept;
      continue;
    }
    env[name] = name.toUpperCase() === 'PATH' ? searchPath(value) : value;
  }
  return env;
}

/** A folder for a program that needs none: the user's home, whose files are the user's own. */
export function elsewhere(): string {
  const home = homedir();
  try {
    if (path.isAbsolute(home) && fs.statSync(home).isDirectory()) return home;
  } catch {
    // no such folder
  }
  return path.resolve('/');
}

/** `programEnv()` for git, before the folder's own configuration is looked at. */
function gitBase(folder: string): Record<string, string> {
  const all = programEnv();
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(all)) {
    if (!name.toUpperCase().startsWith('GIT_') || KEPT.includes(name)) env[name] = value;
  }
  env['LC_ALL'] = 'C';
  env['GIT_OPTIONAL_LOCKS'] = '0';
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GIT_PAGER'] = 'cat';
  // No transport at all: a clone with objects left out would fetch them in the middle of a question.
  env['GIT_ALLOW_PROTOCOL'] = '';
  env['GIT_NO_LAZY_FETCH'] = '1';
  if (fs.existsSync(path.join(folder, '.git'))) env['GIT_CEILING_DIRECTORIES'] = path.dirname(path.resolve(folder));
  return env;
}

/** `env` with `entries` as git's highest configuration. */
function withConfig(env: Record<string, string>, entries: readonly (readonly [string, string])[]): Record<string, string> {
  const out: Record<string, string> = { ...env };
  let n = 0;
  for (const [key, value] of entries) {
    out[`GIT_CONFIG_KEY_${n}`] = key;
    out[`GIT_CONFIG_VALUE_${n}`] = value;
    n += 1;
  }
  out['GIT_CONFIG_COUNT'] = String(n);
  return out;
}

/** The text of a small regular file, `''` when nothing is there, null when it is anything else. */
function smallText(p: string): string | null {
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size <= ASK_BYTES ? fs.readFileSync(p).toString('utf8') : null;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null;
  }
}

/**
 * The name a small file of git's holds after `head`, null when it is not to be read as text: git takes
 * the bytes, and bytes that are no UTF-8 are not the name this text would give.
 */
function namedIn(text: string | null, head: string): string | null {
  if (text === null || !text.startsWith(head) || text.includes('\ufffd')) return null;
  return /^([^\r\n]+)\r?\n?$/.exec(text.slice(head.length))?.[1] ?? null;
}

/** Whether the folder holds an entry of that name, a link to nothing included. */
function present(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** `named` from `folder`, left as written: `a/..` is the system's to follow, not a text to shorten. */
function below(folder: string, named: string): string {
  return path.isAbsolute(named) ? named : `${folder}/${named}`;
}

/** A section that can name a program by a name of its own, or bring another file in. */
const SPEAKS = /filter|include|lfs|textconv|external|\bcommand|\bdriver/i;

/**
 * Whether the configuration files of the repository at `folder` are seen, as text, to hold no such
 * section: then git need not be asked, which is a process per question. `false` when in doubt. A
 * section's name is written out in the file; git has no escape for it.
 */
function plainConfig(folder: string): boolean {
  // `HEAD` beside `.git`: git could take the folder itself for a bare repository, with its own config.
  if (path.resolve(folder).includes(IS_WIN ? ';' : ':') || present(path.join(folder, 'HEAD'))) return false;
  const dot = path.join(folder, '.git');
  let own = dot;
  try {
    if (!fs.statSync(dot).isDirectory()) {
      const named = namedIn(smallText(dot), 'gitdir: ');
      if (named === null) return false;
      own = below(folder, named);
    }
  } catch {
    return false;
  }
  const common = smallText(`${own}/commondir`);
  let shared = own;
  if (common !== '') {
    const named = namedIn(common, '');
    if (named === null) return false;
    shared = below(own, named);
  }
  const text = smallText(`${shared}/config`);
  const more = smallText(`${own}/config.worktree`);
  return text !== null && text !== '' && more !== null && !SPEAKS.test(text) && !SPEAKS.test(more);
}

/**
 * What the folder's configuration names by a name of its own, turned off: `[key, value]` pairs, or
 * null when git gave no answer. A filter of the user's own (Git LFS, as `git lfs install` sets it
 * up) stays, with the user's values where the folder has others, unless the folder tells that program what to start (`lfs.extension.*`,
 * `lfs.customtransfer.*`): then every filter is off, and a file whose time changed and whose
 * content did not is listed as changed. A merge the folder gives to a program conflicts.
 *
 * These go into the environment, whatever their number, since a name may hold a `=`, which ends the
 * name in a `-c`. A git that does not read them there gives no answer here.
 */
function foldersOwn(folder: string, env: Record<string, string>): [string, string][] | null {
  const program = gitProgram();
  if (program === null) return null;
  const argv = ['config', '--null', '--show-scope', '--get-regexp', '^(filter|diff|merge|hook|lfs|bantamkit)\\.'];
  let stdout: Buffer;
  try {
    const r = spawnSync(program, [...FIXED, ...argv], {
      cwd: folder,
      env: withConfig(env, [[ASKED, 'yes']]),
      timeout: ASK_MS,
      windowsHide: true,
      encoding: 'buffer',
      maxBuffer: ASK_BYTES,
    });
    if (r.error || r.signal || r.status !== 0) return null;
    stdout = r.stdout;
  } catch {
    return null;
  }
  // scope NUL key [LF value] NUL ...
  const fields = stdout.toString('utf8').split('\0');
  let asked = false;
  let all = false;
  const users = new Map<string, string>();
  // the folder's own keys: one it does not set is left alone, since an empty `process` stops `clean` too
  const folders: string[] = [];
  const texts: string[] = [];
  const others: [string, string][] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const own = fields[i] !== 'system' && fields[i] !== 'global';
    const entry = fields[i + 1]!;
    const line = entry.indexOf('\n');
    const key = line < 0 ? entry : entry.slice(0, line);
    if (key === ASKED) {
      asked = true;
      continue;
    }
    // A name the environment might carry in other bytes than the file holds is not guessed at.
    if (own && !/^[ -~]+$/.test(key)) return null;
    if (own && /^lfs\.(?:extension|customtransfer|.*standalonetransferagent)/i.test(key)) all = true;
    // Nothing that a diff could start in its place says the same: such a diff fails.
    if (own && /^diff\.(?:external$|.*\.command$)/.test(key)) others.push([key, 'false']);
    const first = key.indexOf('.');
    const last = key.lastIndexOf('.');
    if (last <= first) continue;
    const named = key.slice(0, last);
    if (key.startsWith('filter.')) {
      if (own) folders.push(key);
      else users.set(key, line < 0 ? 'true' : entry.slice(line + 1));
    }
    if (own && key.startsWith('merge.') && key.endsWith('.driver')) others.push([key, 'false']);
    if (own && key.startsWith('hook.')) others.push([`${named}.enabled`, 'false']);
    if (own && key.startsWith('diff.') && key.endsWith('.textconv')) texts.push(named);
  }
  if (!asked) return null;
  if (all) {
    for (const key of users.keys()) folders.push(key);
    users.clear();
  }
  const out: [string, string][] = [];
  for (const key of new Set(folders)) {
    const required = `${key.slice(0, key.lastIndexOf('.'))}.required`;
    if (key !== required) out.push([key, users.get(key) ?? '']);
    // a required filter without a program is an error
    out.push([required, users.get(required) ?? 'false']);
  }
  for (const named of new Set(texts)) out.push([`${named}.textconv`, 'cat']);
  return [...out, ...others];
}

// What `foldersOwn` answered for each folder, while one hook event runs. Null at any other time: a
// server lives on while the folder's configuration changes, so it asks each time.
let answers: Map<string, [string, string][] | null> | null = null;

/** From here to `dropGitAnswers`, a folder's own configuration is asked for once. */
export function keepGitAnswers(): void {
  answers = new Map();
}

export function dropGitAnswers(): void {
  answers = null;
}

function ownOnce(folder: string, env: Record<string, string>): [string, string][] | null {
  if (answers === null) return foldersOwn(folder, env);
  const kept = answers.get(folder);
  if (kept !== undefined) return kept;
  const own = foldersOwn(folder, env);
  answers.set(folder, own);
  return own;
}

export interface GitStart {
  /** what stands between `git` and its command */
  args: readonly string[];
  env: Record<string, string>;
}

/** How to start a `git` in `folder`; null: do not start it. */
export function gitStart(folder: string): GitStart | null {
  if (folder.includes('\0')) return null;
  const env = gitBase(folder);
  if (plainConfig(folder)) return { args: FIXED, env };
  const own = ownOnce(folder, env);
  return own === null ? null : { args: FIXED, env: withConfig(env, own) };
}
