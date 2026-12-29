/**
 * What the workflow tools ask of the operating system (J105-BA3): the only file of `workflow/`
 * that does. An ADAPTER onto CPython as `lockhost.ts` is: `facts.ts` and `cleanup.ts` are
 * compiled, this module is not, and each function here needs a CPython body in
 * `tools/crabpot-bantamkit/adapters.py`.
 *
 * Every question has a plain answer, and `null` for "cannot tell"; nothing here throws, not for a
 * path with a NUL in it either. The callers never delete on a `null`. Commands run without a shell
 * and with a time limit.
 *
 * A path is given and answered with `/` between its parts, on Windows too.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findProgram, gitStart, gitProgram, programEnv } from '../gitsafe.js';
import { renameSync } from '../osfs.js';

const MAC = process.platform === 'darwin';
const LINUX = process.platform === 'linux';
const WINDOWS = process.platform === 'win32';

const COMMAND_MS = 30_000;
/** `git worktree remove` deletes the files itself, so it needs longer than a question. */
const REMOVE_MS = 300_000;
const MAX_OUTPUT = 256 * 1024 * 1024;

const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException).code ?? '');
const slashes = (p: string): string => (WINDOWS ? p.replaceAll('\\', '/') : p);

interface Ran {
  code: number;
  out: string;
  err: string;
}

/** The command's answer; `null` when it did not start, was stopped, or ran out of time. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Ran | null {
  try {
    const r = spawnSync(command, args, {
      env,
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: MAX_OUTPUT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      encoding: 'utf8',
    });
    if (r.error !== undefined || r.status === null) return null;
    return { code: r.status, out: r.stdout, err: r.stderr };
  } catch {
    // an argument with a NUL
    return null;
  }
}

/** A system command: by its fixed place first, since a server's PATH may lack `/usr/sbin`. */
function system(places: string[], args: string[]): Ran | null {
  for (const p of places) {
    if (p.startsWith('/') && !fs.existsSync(p)) continue;
    const found = p.startsWith('/') ? p : findProgram(p, process.env['PATH'] ?? '', '');
    return found === null ? null : run(found, args, { ...programEnv(), LC_ALL: 'C' }, COMMAND_MS);
  }
  return null;
}

/** git in `folder` as `gitStart` lets it run there; `null` also when that has no answer. `more`: entries over it. */
function git(folder: string, args: string[], more: Record<string, string> = {}): Ran | null {
  const program = gitProgram();
  const start = gitStart(folder);
  if (program === null || start === null) return null;
  return run(program, [...start.args, '-C', folder, ...args], { ...start.env, ...more }, COMMAND_MS);
}

/**
 * git looked in every folder above and found nothing. A repository that is broken says otherwise, and
 * so does a `.git` that git takes for none: the folders above it were not asked then.
 */
const noRepository = (folder: string, r: Ran): boolean =>
  r.code === 128 && r.err.includes('not a git repository (or any') && pathKind(`${folder}/.git`) === 'missing';

/** No repository, or a bare one, which has no files of its own; `git` enters none by itself. */
const noFiles = (folder: string, r: Ran): boolean =>
  noRepository(folder, r) ||
  (r.code === 128 && (r.err.includes('must be run in a work tree') || r.err.includes('cannot use bare repository')));

// --------------------------------------------------------------------------- files of our own

/**
 * The size of the file, links followed. -1: a device or a pipe, which a read could wait on for ever.
 * `null`: nothing there, a folder, or it cannot be told.
 */
export function fileSize(p: string): number | null {
  try {
    const s = fs.statSync(p);
    if (s.isDirectory()) return null;
    return s.isFile() ? s.size : -1;
  } catch {
    return null;
  }
}

/** Makes the folder, or finds it, and sees that only its owner, this user, gets in. */
export function privateFolder(p: string): boolean {
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    try {
      fs.mkdirSync(p, 0o700);
    } catch (e) {
      if (codeOf(e) !== 'EEXIST') return false;
    }
    const s = fs.lstatSync(p);
    if (!s.isDirectory()) return false;
    if (WINDOWS) return true;
    if (s.uid !== process.getuid!()) return false;
    if ((s.mode & 0o077) !== 0) fs.chmodSync(p, 0o700);
    return true;
  } catch {
    return false;
  }
}

/** Replaces the file as a whole, readable by its owner alone, through a name `sweepLeftovers` knows. */
export function savePrivate(p: string, text: string): boolean {
  const temp = `${p}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameSync(temp, p);
    return true;
  } catch {
    fs.rmSync(temp, { force: true });
    return false;
  }
}

// -------------------------------------------------------------------------------- the machine

/**
 * Free bytes for this user on the disk of `folder`, or of the nearest folder above that exists.
 * `bavail` counts fragments (`frsize`). An older Node does not give their size: then `bsize` is
 * taken, which is the same on most disks; on Linux it can be larger, and the answer is too large.
 */
export function freeDisk(folder: string): number | null {
  let at = path.resolve(folder);
  for (;;) {
    try {
      const s: fs.StatsFs & { frsize?: number } = fs.statfsSync(at);
      return s.bavail * (s.frsize || s.bsize);
    } catch (e) {
      const up = path.dirname(at);
      if (codeOf(e) !== 'ENOENT' || up === at) return null;
      at = up;
    }
  }
}

/**
 * Memory a new process can get. macOS: free + inactive + purgeable pages, because `os.freemem()`
 * leaves out what is free on demand.
 */
export function freeMemory(): number | null {
  if (WINDOWS) return os.freemem();
  if (LINUX) {
    try {
      const m = /^MemAvailable:\s+(\d+) kB$/m.exec(fs.readFileSync('/proc/meminfo', 'utf8'));
      return m === null ? null : Number(m[1]) * 1024;
    } catch {
      return null;
    }
  }
  if (!MAC) return null;
  const r = system(['/usr/bin/vm_stat', 'vm_stat'], []);
  if (r === null || r.code !== 0) return null;
  const size = /page size of (\d+) bytes/.exec(r.out);
  let pages = 0;
  for (const name of ['free', 'inactive', 'purgeable']) {
    const m = new RegExp(`^Pages ${name}:\\s+(\\d+)\\.$`, 'm').exec(r.out);
    if (m === null) return null;
    pages += Number(m[1]);
  }
  return size === null ? null : pages * Number(size[1]);
}

/** 0 to 100, from the load of the last minute. Windows has no load: not measured. */
export function idleCpu(): number | null {
  if (WINDOWS) return null;
  const cpus = os.cpus().length;
  const load = os.loadavg()[0];
  if (cpus === 0 || load === undefined) return null;
  return Math.min(100, Math.max(0, Math.floor(100 * (1 - load / cpus))));
}

// ---------------------------------------------------------------------------------- one path

/** What is at the path itself; a link is not followed. */
export function pathKind(p: string): 'missing' | 'link' | 'folder' | 'file' | null {
  try {
    const s = fs.lstatSync(p);
    if (s.isSymbolicLink()) return 'link';
    return s.isDirectory() ? 'folder' : 'file';
  } catch (e) {
    const code = codeOf(e);
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : null;
  }
}

const idText = (s: fs.BigIntStats): string => `${s.dev}:${s.ino}`;

/** The same text for the same folder or file, whatever the path is called. Links are followed. */
export function fileId(p: string): string | null {
  try {
    return idText(fs.statSync(p, { bigint: true }));
  } catch {
    return null;
  }
}

/**
 * Is it certain that what stands there was made after `at`, in ms? Not for a birth time of whole seconds: a
 * coarse clock, or a time that somebody set. `null`: this disk of Linux gives none. Elsewhere a missing one
 * looks like a time that was set, so the answer is `false`.
 */
export function bornAfter(p: string, at: number): boolean | null {
  try {
    const born = fs.lstatSync(p, { bigint: true }).birthtimeNs;
    // where Node cannot ask for the birth it answers a later time, here too: `/proc` has none
    if (LINUX && (born === 0n || fs.statSync('/proc', { bigint: true }).birthtimeNs !== 0n)) return null;
    const ms = Number(born / 1_000_000n);
    return born % 1_000_000_000n !== 0n && ms > at && ms <= Date.now();
  } catch {
    return false;
  }
}

export function deviceOf(p: string): string | null {
  try {
    return String(fs.lstatSync(p, { bigint: true }).dev);
  } catch {
    return null;
  }
}

/**
 * The path with every link followed and each part spelled as the disk has it: upper and lower case
 * on macOS and Windows, long names on Windows. (CPython's `os.path.realpath` keeps the case it was
 * given on macOS; the C function `realpath`, which this calls, does not.) macOS shows the data
 * volume at two places, and the short one is answered, because that is how `lsof` writes it.
 */
export function realPath(p: string): string | null {
  try {
    const real = slashes(fs.realpathSync.native(p));
    const data = '/System/Volumes/Data';
    if (MAC && real.startsWith(`${data}/`)) {
      const short = real.slice(data.length);
      const id = fileId(real);
      if (id !== null && fileId(short) === id) return short;
    }
    return real;
  } catch {
    return null;
  }
}

/**
 * A mount that is the path or lies in it, `''` for none. Only Linux is asked: it can mount a folder
 * of the same disk, which the device number does not show. Elsewhere the device number is enough.
 */
export function mountIn(real: string): string | null {
  if (real.includes('\0')) return null;
  if (!LINUX) return '';
  try {
    for (const line of fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n')) {
      const field = line.split(' ')[4];
      if (field === undefined) continue;
      const at = field.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
      if (at === real || at.startsWith(`${real}/`)) return at;
    }
    return '';
  } catch {
    return null;
  }
}

/** What lsof writes for these bytes; the other control characters are `^` and a letter. */
const LSOF: Record<number, string> = { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r', 92: '\\\\' };

/**
 * The name as macOS's lsof writes it in the C locale, measured with a file for each byte. A name with
 * `^A` in it is written like one with the control character: then a process too many is found, never
 * one too few.
 */
function asLsofWrites(name: string): string {
  let out = '';
  for (const b of Buffer.from(name, 'utf8')) {
    if (LSOF[b] !== undefined) out += LSOF[b];
    else if (b < 0x20) out += `^${String.fromCharCode(b + 0x40)}`;
    else out += b < 0x7f ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return out;
}

/**
 * Processes that have their working directory, their program or an open file at or below the path.
 * The systems name what a process holds by its real path, so any other path is `null`: it would look
 * free. Not seen: what the system does not show of other users' processes, and on Linux a process in a
 * container, which names the same folder in its own way. Windows: always none, because there the
 * rename of a path in use is refused.
 */
export function usersOf(real: string): number[] | null {
  if (realPath(real) !== real) return null;
  if (WINDOWS) return [];
  const holds = (name: string, at: string): boolean => name === at || name.startsWith(`${at}/`);
  const found = new Set<number>();
  if (LINUX) {
    try {
      fs.readlinkSync('/proc/self/cwd');
      for (const pid of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(pid)) continue;
        const names: string[] = [];
        const mapped: string[] = [];
        const link = (l: string): void => {
          try {
            names.push(fs.readlinkSync(`/proc/${pid}/${l}`));
          } catch {
            // ended meanwhile, or another user's
          }
        };
        link('cwd');
        link('exe');
        link('root');
        try {
          for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) link(`fd/${fd}`);
        } catch {
          // as above
        }
        try {
          for (const line of fs.readFileSync(`/proc/${pid}/maps`, 'utf8').split('\n')) {
            const at = line.indexOf('/');
            if (at >= 0) mapped.push(line.slice(at));
          }
        } catch {
          // as above
        }
        // `maps` writes a line break as \012 and nothing else in another way
        const inMaps = real.replaceAll('\n', '\\012');
        if (names.some((n) => holds(n, real)) || mapped.some((n) => holds(n, inMaps))) found.add(Number(pid));
      }
      return [...found].sort((a, b) => a - b);
    } catch {
      return null;
    }
  }
  // how the lsof of another system writes the rest is not known
  if (!MAC && !/^[ -[\]-~]*$/.test(real)) return null;
  const r = system(['/usr/sbin/lsof', '/usr/bin/lsof', 'lsof'], ['-n', '-P', '-w', '-F', 'pn']);
  if (r === null) return null;
  const shown = asLsofWrites(real);
  let pid = 0;
  let sawSelf = false;
  for (const line of r.out.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1));
      if (pid === process.pid) sawSelf = true;
    } else if (line.startsWith('n') && holds(line.slice(1), shown)) {
      found.add(pid);
    }
  }
  // a list without this process is not a list of the processes
  return sawSelf ? [...found].sort((a, b) => a - b) : null;
}

/** What a folder holds, read in one walk that follows no link and enters no mount. */
export interface Contents {
  /** The sizes of the files, added up. */
  bytes: number;
  /** The first folder with a name of `STATE`, or `''`. */
  state: string;
  /** The folders `.bantamkit`: facts, which a user may have put into git. */
  memories: string[];
  /** Folders with a `.git` file: worktrees and submodules, whose repository is elsewhere. */
  worktrees: string[];
  /** Folders that hold a repository themselves. */
  repos: string[];
  /** The first folder on another disk, or `''`. */
  mount: string;
}

/** The machine's memory in bytes: `workflow_draft` takes its default limit from it. */
export function totalMemory(): number {
  return os.totalmem();
}

/** Folders with the state of jobs; the last one lies in a `workspace_root`. */
const STATE = ['.workflow', '.shiftwork', '.workflow-jobs'];

export function lookInto(p: string): Contents | null {
  const seen: Contents = { bytes: 0, state: '', memories: [], worktrees: [], repos: [], mount: '' };
  try {
    const top = fs.lstatSync(p, { bigint: true });
    if (!top.isDirectory()) {
      seen.bytes = Number(top.size);
      return seen;
    }
    const folders = [{ at: p, inGit: false }];
    for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
      const { at, inGit } = next;
      const names = fs.readdirSync(at).sort();
      if (!inGit && ['HEAD', 'objects', 'refs'].every((n) => names.includes(n))) seen.repos.push(at);
      for (const name of names) {
        const full = `${at}/${name}`;
        const s = fs.lstatSync(full, { bigint: true });
        const low = name.toLowerCase();
        if (!inGit && seen.state === '' && STATE.includes(low)) seen.state = full;
        if (!inGit && low === '.bantamkit') seen.memories.push(full);
        if (!inGit && low === '.git') (s.isDirectory() ? seen.repos : seen.worktrees).push(at);
        if (!s.isDirectory()) {
          seen.bytes += Number(s.size);
        } else if (s.dev !== top.dev) {
          if (seen.mount === '') seen.mount = full;
        } else {
          folders.push({ at: full, inGit: inGit || low === '.git' });
        }
      }
    }
    return seen;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------------------- git

/**
 * The records of `git status` without the untracked ones of the folder's own `.workflow`: the job
 * file that is being written there is no part of the work. Paths are given from the top folder.
 */
function withoutState(folder: string, out: string): string[] | null {
  const records = out.split('\0').filter((l) => l !== '');
  if (!records.some((l) => l.startsWith('?? ') && l.includes('.workflow/'))) return records;
  const prefix = git(folder, ['rev-parse', '--show-prefix']);
  if (prefix === null || prefix.code !== 0) return null;
  const state = `?? ${prefix.out.replace(/\r?\n$/, '')}.workflow/`;
  return records.filter((l) => !l.startsWith(state));
}

/** git reads no more than this of a file that it was told not to look at. */
const HASH_MAX_BYTES = 64_000_000;

/** Is it a file that git may read, and no link, pipe or device in the place of one? */
function hashable(p: string): boolean {
  try {
    const s = fs.lstatSync(p);
    return s.isFile() && s.size <= HASH_MAX_BYTES;
  } catch {
    return false;
  }
}

/** Those of the files whose content is not that of the index: the rows of `ls-files -v -s`, without the tag. What cannot be read safely counts. */
function rewritten(top: string, rows: string[]): string[] | null {
  const nameIn = (l: string): string => l.slice(l.indexOf('\t') + 1);
  const files: string[] = [];
  const out: string[] = [];
  for (const l of rows) {
    if (hashable(`${top}/${nameIn(l)}`)) files.push(l);
    else out.push(nameIn(l));
  }
  for (let at = 0; at < files.length; at += 500) {
    const part = files.slice(at, at + 500);
    const r = git(top, ['hash-object', '--', ...part.map(nameIn)]);
    if (r === null) return null;
    const now = r.out.split('\n');
    // one that is gone meanwhile ends the command
    for (const [i, l] of part.entries()) if (r.code !== 0 || l.slice(7, l.indexOf(' ', 7)) !== now[i]) out.push(nameIn(l));
  }
  return out;
}

/**
 * What `git status` does not say. First the files that the index tells git not to look at
 * (`assume-unchanged`, `skip-worktree`) and that differ from it; one that a sparse checkout left out does
 * not. Then the submodules that `spec` finds from `folder` and whose own files differ from their commit.
 * All by their paths from the top folder. git would start itself in each under the submodule's own
 * configuration, so each is asked here, and those below it.
 */
function changedUnseen(folder: string, options: string[], spec: string, untracked: string): string[] | null {
  const files = git(folder, [...options, 'ls-files', '-v', '-s', '-z', '--full-name', '--', spec]);
  if (files === null || files.code !== 0) return null;
  const rows = files.out.split('\0');
  const links = rows.filter((l) => l.startsWith('160000 ', 2));
  const unseen = rows.filter((l) => /^[a-zS] (?!160000)/.test(l));
  if (links.length === 0 && unseen.length === 0) return [];
  const place = gitPlace(folder);
  if (place === null || place.top === '') return null;
  const top = place.top;
  const there = unseen.filter((l) => !/^s/i.test(l) || pathKind(`${top}/${l.slice(l.indexOf('\t') + 1)}`) !== 'missing');
  const changed = rewritten(top, there.map((l) => l.slice(2)));
  if (changed === null) return null;
  // one with a conflict is listed more than once
  for (const name of new Set(links.map((l) => l.slice(l.indexOf('\t') + 1)))) {
    const below = `${top}/${name}`;
    // not checked out
    if (pathKind(`${below}/.git`) === 'missing') continue;
    // through a link it is another folder
    if (realPath(below) !== below) {
      changed.push(name);
      continue;
    }
    const s = git(below, ['status', '--porcelain', '-z', untracked, '--ignore-submodules=dirty']);
    const deeper = changedUnseen(below, [], ':/', untracked);
    if (s === null || s.code !== 0 || deeper === null) return null;
    if (s.out !== '' || deeper.length > 0) changed.push(name);
  }
  return changed;
}

/**
 * The hash of the tree of HEAD, and whether the folder holds exactly that (untracked files too, but
 * for the state folder of the jobs).
 */
export function treeOf(folder: string): { tree: string; clean: boolean } | null {
  const head = git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD^{tree}']);
  if (head === null || head.code !== 0) return null;
  const untracked = '--untracked-files=normal';
  const s = git(folder, ['status', '--porcelain', '-z', untracked, '--ignore-submodules=dirty']);
  if (s === null || s.code !== 0) return null;
  const changes = withoutState(folder, s.out);
  const below = changedUnseen(folder, [], ':/', untracked);
  if (changes === null || below === null) return null;
  return { tree: head.out.trim(), clean: changes.length === 0 && below.length === 0 };
}

/**
 * Files at or below the path that differ from HEAD of the repository the path lies in, staged or
 * not, then the submodules with such files; with `untracked` also those git does not know (never the
 * ignored ones). None when the path lies in no repository.
 */
export function changedFiles(p: string, untracked: boolean): string[] | null {
  const whole = pathKind(p) === 'folder';
  const folder = whole ? p : path.posix.dirname(p);
  const spec = whole ? '.' : path.posix.basename(p);
  const mode = `--untracked-files=${untracked ? 'normal' : 'no'}`;
  const options = ['--literal-pathspecs'];
  const r = git(folder, [...options, 'status', '--porcelain', '-z', '--no-renames', mode, '--ignore-submodules=dirty', '--', spec]);
  if (r === null) return null;
  if (noFiles(folder, r)) return [];
  if (r.code !== 0) return null;
  const found = r.out.split('\0').filter((l) => l !== '').map((l) => l.slice(3));
  const below = changedUnseen(folder, options, spec, mode);
  return below === null ? null : [...found, ...below.filter((name) => !found.includes(name))];
}

/**
 * The first file at or below the path that the repository around it tracks, or `''`. A repository
 * that begins at the path is not asked. Upper and lower case count as one, as they do on a disk that
 * calls a folder `src` which git knows as `Src`.
 */
export function trackedIn(p: string): string | null {
  const folder = path.posix.dirname(p);
  const r = git(folder, ['ls-files', '-z', '--full-name', '--', `:(icase,literal)${path.posix.basename(p)}`]);
  if (r === null) return null;
  if (noFiles(folder, r)) return '';
  return r.code === 0 ? r.out.split('\0')[0]! : null;
}

/** The first file at or below the path that git ignores in the worktree, from its top, or `''`. */
export function ignoredIn(worktree: string, p: string): string | null {
  const r = git(worktree, ['--literal-pathspecs', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', p]);
  return r === null || r.code !== 0 ? null : r.out.split('\0')[0]!;
}

/** Does the repository hold a commit, a stash included, that none of its remotes had? */
export function hasOwnCommits(repo: string): boolean | null {
  // a bare one has to be named, and `gitStart` did not see its config: this command reads commits only
  const bare = ['HEAD', 'objects', 'refs'].every((n) => pathKind(`${repo}/${n}`) !== 'missing') ? ['--git-dir=.'] : [];
  const r = git(repo, [...bare, 'rev-list', '--max-count=1', '--all', '--not', '--remotes']);
  return r === null || r.code !== 0 ? null : r.out.trim() !== '';
}

/** The top folder of the working tree the folder lies in, and the repository's own folder. */
export interface GitPlace {
  top: string;
  /** Shared by all worktrees of one repository. */
  common: string;
}

/** Both `''` when the folder lies in no repository. */
export function gitPlace(folder: string): GitPlace | null {
  // two calls: a folder name may hold a line break
  const top = git(folder, ['rev-parse', '--show-toplevel']);
  if (top === null) return null;
  if (noRepository(folder, top)) return { top: '', common: '' };
  const common = git(folder, ['rev-parse', '--git-common-dir']);
  if (top.code !== 0 || common === null || common.code !== 0) return null;
  const realTop = realPath(top.out.replace(/\r?\n$/, ''));
  const realCommon = realPath(path.resolve(folder, common.out.replace(/\r?\n$/, '')));
  return realTop === null || realCommon === null ? null : { top: realTop, common: realCommon };
}

/**
 * Is the work of the worktree in `into` (`HEAD`, or `refs/heads/<name>`) of the repo? Either its HEAD
 * is in the history, or merging it once more would change nothing: a squash or rebase merge. The
 * second counts only on a branch, which keeps the commits when the worktree goes. The branch that the
 * worktree has checked out is no other place: nothing is merged there.
 */
export function isMerged(repo: string, worktree: string, into: string): boolean | null {
  const head = git(worktree, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head === null || head.code !== 0) return null;
  if (into !== 'HEAD') {
    // the name of a branch, not one of git's other ways to name a commit
    const named = git(repo, ['show-ref', '--verify', '--quiet', into]);
    if (named === null || named.code !== 0) return null;
    const own = git(worktree, ['symbolic-ref', '--quiet', 'HEAD']);
    if (own === null || own.code > 1) return null;
    if (own.out.trim() === into) return false;
  }
  const r = git(repo, ['merge-base', '--is-ancestor', head.out.trim(), into]);
  if (r === null || r.code > 1) return null;
  if (r.code === 0) return true;
  const branch = git(worktree, ['symbolic-ref', '--quiet', 'HEAD']);
  if (branch === null || branch.code > 1) return null;
  if (branch.code === 1) return false;
  const tree = git(repo, ['rev-parse', '--verify', '--quiet', `${into}^{tree}`]);
  if (tree === null || tree.code !== 0) return null;
  const merged = plainMerge(repo, into, head.out.trim());
  return merged === null ? null : merged !== '' && merged === tree.out.trim();
}

/** The text of a regular file up to 1 MB; anything else is refused, and nothing waits for a pipe (`regularfile.ts`). */
function readFile(p: string): string {
  const fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0) | (fs.constants.O_NOCTTY ?? 0));
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.size > 1_000_000) throw new Error('Not a regular file, or too large');
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The tree of the merge, `''` when it conflicts. A merge driver may not answer:
 * one that always takes "ours" makes unmerged work look merged. So no attributes are read, but for
 * `info/attributes`, which git cannot leave out: when that names a merge, the answer is `''`. A git
 * before 2.41 has no `--attr-source` and answers `''` too: then only the history counts. The default
 * is a name without a driver, which is git's own merge: `text` could be given one.
 */
function plainMerge(repo: string, into: string, commit: string): string | null {
  const own = git(repo, ['rev-parse', '--git-path', 'info/attributes']);
  const empty = git(repo, ['hash-object', '-t', 'tree', '--stdin']);
  if (own === null || own.code !== 0 || empty === null || empty.code !== 0) return null;
  try {
    if (readFile(path.resolve(repo, own.out.replace(/\r?\n$/, ''))).includes('merge')) return '';
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') return null;
  }
  const merged = git(
    repo,
    [
      `--attr-source=${empty.out.trim()}`,
      '-c',
      'core.attributesFile=',
      '-c',
      'merge.default=bantamkit-none',
      'merge-tree',
      '--write-tree',
      '--no-messages',
      into,
      commit,
    ],
    { GIT_ATTR_NOSYSTEM: '1' },
  );
  if (merged === null) return null;
  return merged.code === 0 ? merged.out.trim() : '';
}

/**
 * Without `--force`, so git looks for changes once more: in the worktree, whose configuration counts
 * then. `''` when it worked, else why not. git removes none with a submodule that is checked out.
 */
export function removeWorktree(repo: string, worktree: string): string {
  const program = gitProgram();
  const start = gitStart(worktree);
  const from = gitStart(repo);
  if (program === null) return 'git did not run, or took too long';
  if (start === null || from === null) return 'git cannot tell what the configuration of the worktree starts';
  // where the search for the repository ends is the matter of the folder git starts in
  const ends = from.env['GIT_CEILING_DIRECTORIES'] ?? '';
  const asked = [...start.args, '-C', repo, 'worktree', 'remove', '--', worktree];
  const r = run(program, asked, { ...start.env, GIT_CEILING_DIRECTORIES: ends }, REMOVE_MS);
  if (r === null) return 'git did not run, or took too long';
  if (r.code === 0) return '';
  return r.err.trim().split('\n')[0] || `git ended with ${r.code}`;
}

// ------------------------------------------------------------------------- move and delete

/** A name nobody else uses. */
export function newName(): string {
  return randomBytes(8).toString('hex');
}

/** Makes the folder and those above it; `false` when it is not there afterwards. */
export function makeFolder(p: string): boolean {
  try {
    fs.mkdirSync(p, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

/** Deletes the folder if it is empty; `false`: it is still there, or never was. */
export function removeEmpty(p: string): boolean {
  try {
    fs.rmdirSync(p);
    return true;
  } catch {
    return false;
  }
}

/** `busy`: a process holds it (Windows refuses the rename then). `null`: refused for another reason. */
export function rename(from: string, to: string): 'moved' | 'busy' | null {
  try {
    fs.renameSync(from, to);
    return 'moved';
  } catch (e) {
    const code = codeOf(e);
    if (code === 'EBUSY') return 'busy';
    return WINDOWS && (code === 'EPERM' || code === 'EACCES') ? 'busy' : null;
  }
}

/** Gives the owner back the right to change every folder below; follows no link. */
function unlockFolders(p: string): void {
  if (!fs.lstatSync(p).isDirectory()) return;
  fs.chmodSync(p, 0o700);
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.isDirectory()) unlockFolders(path.join(p, e.name));
  }
}

/** Deletes the folder with all it holds; links are deleted, not followed. `false`: some of it stays. */
export function removeTree(p: string): boolean {
  const remove = (): void => fs.rmSync(p, { recursive: true, force: true, maxRetries: 2 });
  try {
    remove();
    return true;
  } catch {
    try {
      // a module cache is often read only
      unlockFolders(p);
      remove();
      return true;
    } catch {
      return false;
    }
  }
}
