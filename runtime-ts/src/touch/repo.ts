/**
 * The git repository a hook or a recall runs in (#200). Finding it costs stats, never a
 * subprocess. Port of `runtime-py/src/bantamkit/touch/repo.py`; `touch-log` compares the two.
 *
 * `findRepo` walks up from a directory for `.git`: a directory, or a file `gitdir: <path>` (a
 * linked worktree or a submodule). `relPath` makes a path repo-relative with `/` separators on
 * every OS, or `null` outside the toplevel. `git` is the one way the hooks run git: argv, no
 * shell, what `gitStart` makes for the folder (`gitsafe.ts`), `core.quotepath=off`, a
 * `GIT_TIMEOUT_MS` bound, and `null` for every failure. `gitOnPath` answers whether a `git` on
 * PATH can actually run: a stat walk finds it, then `git --version` runs it once and the answer
 * is kept on disk for `GIT_PROBE_TTL_S` (the PostToolUse arm's 2 ms budget cannot pay a spawn
 * per call), so "no git" records nothing (spec, Error handling). `repoId` hashes the toplevel
 * with its drive letter upper-cased, so the two runtimes name one repository the same on
 * Windows whatever case each one's realpath gives (#208).
 *
 * `realpath` is `fs.realpathSync.native`: the name a case-insensitive filesystem folds is answered
 * as the filesystem spells it; a path that does not exist (yet) resolves its parent and keeps the
 * rest, so a missing cwd or file is never a divergence.
 *
 * Owner rulings 2026-12-04 (#316 G7, J95-4; generated into the Python since then):
 * - Q1, one path-spelling rule: `findRepo` and `relPath` answer the ON-DISK letter case (the
 *   native realpath), `relPath`'s answer NFC-normalised, and a `.git` file's BOM is stripped
 *   (`.trim()`), so a cwd or file spelled in another case or normalisation form names the
 *   repository and the touch row the disk names.
 * - Q7: a path that is not well-formed text (a lone surrogate, high or low) is outside every
 *   repository: no touch row can name a file no filesystem can hold.
 * - Q13 (#347 follow-up 1): a `git --version` probe that TIMES OUT is kept for
 *   `GIT_PROBE_TIMEOUT_TTL_S`, in memory and in `git-probe.json` (`{"key","timeout":true}`), so a
 *   hanging git costs `GIT_TIMEOUT_MS` once per TTL, not on every hook; a spawn failure or a
 *   signal that is not the timeout is still not kept (#347), and a completed exit is kept as before.
 * - Q14: `headPrint` reads `.git/HEAD` raw (a CR inside it is a CR).
 * - Q15: `git` answers null above `GIT_MAX_BUFFER` bytes of output (`maxBuffer`).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { findProgram, gitStart, gitProgram, PATHEXT_DEFAULT, programEnv } from '../gitsafe.js';
import { pyStrip } from '../pysem.js';
import { readRegular, readSmall } from '../regularfile.js';
import { writeOver } from '../storage/logsegment.js';

export const GIT_TIMEOUT_MS = 2000;
export const GIT_PATHEXT_DEFAULT = PATHEXT_DEFAULT;
export const GIT_PROBE_TTL_S = 600; // how long a `git --version` answer kept on disk stays good
export const GIT_PROBE_FILE = 'git-probe.json';
// Q13: how long a probe that timed out is kept (memory and disk). A minute bounds a hanging git to
// one `GIT_TIMEOUT_MS` (2 s, about 3% of the minute) however many hooks run, and a git that is
// fixed (or a machine that was only busy) is probed again within the minute.
export const GIT_PROBE_TIMEOUT_TTL_S = 60;
// Q15: the most output `git` reads (Node's `maxBuffer`); more answers null on both runtimes.
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;
// `path.sep` is `\\` exactly where `process.platform` is `win32` (Node picks `path.win32` there).
const IS_WIN = path.sep === '\\';

export interface Repo {
  /** realpath of the toplevel */
  readonly top: string;
  /** the repository's git directory (a worktree's own, for a linked worktree) */
  readonly gitdir: string;
  /** repoId(top) */
  readonly id: string;
}

/** `top` with a leading `X:` drive letter upper-cased; any other path unchanged (#208). */
function driveUpper(top: string): string {
  return /^[A-Za-z]:/.test(top) ? top[0]!.toUpperCase() + top.slice(1) : top;
}

/**
 * The `<repo-id>`: sha256 of the realpath'd toplevel, drive letter upper-cased, 16 hex. Port of
 * `repo_id`. `top` is already a realpath (`findRepo` makes it one), so on POSIX this is
 * `sha16(top)` and no existing id moves; on Windows `c:\x` and `C:\x` are one repository
 * (#208 item 8).
 */
export function repoId(top: string): string {
  return createHash('sha256').update(driveUpper(top), 'utf8').digest('hex').slice(0, 16);
}

/** Longer than any path a system takes (Windows: 32,767): a text above it names no file. */
const PATH_CHARS = 32_768;
/** The longest path of Linux, in bytes; macOS takes 1,024. */
const PATH_MAX = 4096;

function realpath(p: string): string {
  const abs = path.resolve(p);
  if (abs.length > PATH_CHARS) throw new Error('the path is too long');
  // no system takes the whole of a longer one: asking for each folder above it costs the square of its length
  let at = IS_WIN || abs.length <= PATH_MAX ? abs : abs.slice(0, Math.max(1, abs.lastIndexOf('/', PATH_MAX)));
  // the longest part that exists, resolved, with the rest as it is; a loop, since Python stops at 1,000 calls
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(at), abs.slice(at.length));
    } catch {
      const parent = path.dirname(at);
      if (parent === at) return abs;
      at = parent;
    }
  }
}

function kind(p: string): 'dir' | 'file' | '' {
  try {
    const st = fs.statSync(p);
    return st.isDirectory() ? 'dir' : st.isFile() ? 'file' : '';
  } catch {
    return '';
  }
}

const GIT_FOUND = new Map<string, boolean>();

function probeKey(cand: string): string | null {
  try {
    const st = fs.statSync(cand, { bigint: true });
    return createHash('sha256').update([cand, `${st.mtimeNs}:${st.size}`].join('\0'), 'utf8').digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

/**
 * The kept answer for `key`: `ok` while the file is under `GIT_PROBE_TTL_S` old, `'timeout'` for a
 * timed-out probe while it is under `GIT_PROBE_TIMEOUT_TTL_S` old (Q13), else null.
 */
function probeCached(stateDir: string, key: string): boolean | 'timeout' | null {
  const f = path.join(stateDir, GIT_PROBE_FILE);
  try {
    // abs: a file written this millisecond can read as a hair in the future
    const age = Math.abs((Date.now() - fs.statSync(f).mtimeMs) / 1000);
    if (!(age < GIT_PROBE_TTL_S)) return null;
    const v: unknown = JSON.parse(fs.readFileSync(f).toString('utf8'));
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      if (o['key'] !== key) return null;
      if (o['timeout'] === true) return age < GIT_PROBE_TIMEOUT_TTL_S ? 'timeout' : null;
      if (typeof o['ok'] === 'boolean') return o['ok'];
    }
  } catch {
    /* no cache */
  }
  return null;
}

/**
 * Whether `<cand> --version` exits 0; `'timeout'` when it ran past `GIT_TIMEOUT_MS` (killed);
 * null when no exit status was obtained otherwise (a spawn failure, a signal).
 */
function gitRuns(cand: string): boolean | 'timeout' | null {
  try {
    const r = spawnSync(cand, ['--version'], { env: programEnv(), timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: 'ignore' });
    if (r.error) return (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? 'timeout' : null;
    if (r.signal || r.status === null) return null;
    return r.status === 0;
  } catch {
    return null;
  }
}

/** `<stateDir>/git-probe.json` holding `record`; a failure leaves no cache (the next call spawns). */
function keepProbe(stateDir: string, record: Record<string, unknown>): void {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    writeOver(path.join(stateDir, GIT_PROBE_FILE), Buffer.from(JSON.stringify(record), 'utf8'));
  } catch {
    /* no cache: the next call spawns again */
  }
}

// Q13: `gitOnPath`'s per-process key -> when (`Date.now()`) its probe last timed out.
const GIT_TIMED_OUT = new Map<string, number>();

/**
 * Whether a `git` on PATH can run: found by a stat walk, then run once (#200 B2, #208). Port of
 * `git_on_path`. `findProgram` finds the first `git` on an absolute entry (POSIX `<dir>/git`, a regular file this
 * user may execute; Windows `<dir>/git<ext>` per `PATHEXT` extension, `GIT_PATHEXT_DEFAULT` when
 * unset or empty, `.exe`/`.com` only: a no-shell spawn cannot run a `git.cmd`); none is false
 * with no spawn. The candidate runs as `<candidate> --version` and must exit 0 within
 * `GIT_TIMEOUT_MS`. The answer is kept in `<stateDir>/git-probe.json` (`{"key","ok"}`, `key`
 * the sha256 of the candidate and its `mtime_ns:size`) while the file is under
 * `GIT_PROBE_TTL_S` old. A simulated platform never spawns. Cached per process, keyed by the
 * PATH and PATHEXT it read. A probe that times out answers false and is kept for
 * `GIT_PROBE_TIMEOUT_TTL_S` (Q13): in this process under its key, and on disk as
 * `{"key","timeout":true}` (no `ok`, so a reader from before the ruling ignores it and probes);
 * within the TTL no call spawns, after it the next call probes again. A failed spawn or a signal
 * answers false for this call without caching it, so a later call can retry (#347).
 */
export function gitOnPath(p: string | null = null, pathext: string | null = null, windows: boolean | null = null, stateDir: string | null = null): boolean {
  const real = IS_WIN;
  const win = windows === null ? real : windows;
  const pth = p === null ? (process.env['PATH'] ?? '') : p;
  const ext = pathext === null ? (process.env['PATHEXT'] ?? '') : pathext;
  const key = JSON.stringify([pth, win ? ext : '', win]);
  const hit = GIT_FOUND.get(key);
  if (hit !== undefined) return hit;
  const late = GIT_TIMED_OUT.get(key);
  if (late !== undefined && Math.abs(Date.now() - late) / 1000 < GIT_PROBE_TIMEOUT_TTL_S) return false;
  const cand = findProgram('git', pth, ext, win);
  let found: boolean;
  if (cand === null || win !== real) {
    found = cand !== null;
  } else {
    const pk = probeKey(cand);
    const cached = stateDir === null || pk === null ? null : probeCached(stateDir, pk);
    if (cached === 'timeout') return false;
    if (cached !== null) {
      found = cached;
    } else {
      const result = gitRuns(cand);
      if (result === 'timeout') {
        GIT_TIMED_OUT.set(key, Date.now());
        if (stateDir !== null && pk !== null) keepProbe(stateDir, { key: pk, timeout: true });
        return false;
      }
      if (result === null) return false;
      found = result;
      if (stateDir !== null && pk !== null) keepProbe(stateDir, { key: pk, ok: found });
    }
  }
  GIT_FOUND.set(key, found);
  return found;
}

export function findRepo(cwd: string): Repo | null {
  let here: string;
  try {
    here = realpath(cwd);
  } catch {
    return null;
  }
  for (;;) {
    const dot = path.join(here, '.git');
    try {
      const k = kind(dot);
      if (k === 'dir') return { top: here, gitdir: dot, id: repoId(here) };
      if (k === 'file') {
        // git itself refuses a `.git` file above 1 MB
        const first = (readRegular(dot, 1 << 20).toString('utf8').split('\n')[0] ?? '').trim();
        if (first.startsWith('gitdir:')) {
          const raw = first.slice('gitdir:'.length).trim();
          const gd = path.isAbsolute(raw) ? raw : path.join(here, raw);
          return { top: here, gitdir: realpath(gd), id: repoId(here) };
        }
      }
    } catch {
      return null;
    }
    const parent = path.dirname(here);
    if (parent === here) return null;
    here = parent;
  }
}

/** Whether `s` is well-formed text: no lone surrogate (UTF-8 would carry it as U+FFFD). */
function wellFormedText(s: string): boolean {
  return Buffer.from(s, 'utf8').toString('utf8') === s;
}

/**
 * `p` relative to `repo.top` with `/` separators, NFC-normalised (Q1), or null outside the
 * toplevel or for a path that is not well-formed text (Q7).
 */
export function relPath(repo: Repo, p: string): string | null {
  if (!wellFormedText(p)) return null;
  let rel: string;
  try {
    rel = path.relative(repo.top, realpath(p));
  } catch {
    return null;
  }
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/').normalize('NFC');
}

/** One run of git, not yet started. */
export interface GitCall {
  readonly program: string;
  readonly argv: string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
}

export function gitCall(repo: Repo, args: string[]): GitCall | null {
  const program = gitProgram();
  const start = program === null ? null : gitStart(repo.top);
  if (program === null || start === null) return null;
  return { program, argv: [...start.args, '-c', 'core.quotepath=off', ...args], cwd: repo.top, env: start.env };
}

export function git(repo: Repo, args: string[], timeoutMs: number = GIT_TIMEOUT_MS): string | null {
  const call = gitCall(repo, args);
  if (call === null) return null;
  try {
    const r = spawnSync(call.program, call.argv, {
      cwd: call.cwd,
      env: call.env,
      timeout: timeoutMs,
      windowsHide: true,
      encoding: 'buffer',
      maxBuffer: GIT_MAX_BUFFER,
    });
    if (r.error || r.signal || r.status !== 0) return null;
    return r.stdout.toString('utf8');
  } catch {
    return null;
  }
}

// ------------------------------------------------------- T200-2: files, renames, head print

/**
 * `path.join(base, ...parts)`, one part at a time (crabpot lowers no spread argument): `path.join`
 * normalizes, and normalizing is idempotent, so the answer is the same string.
 */
export function joinParts(base: string, parts: readonly string[]): string {
  let out = path.join(base);
  for (const part of parts) out = path.join(out, part);
  return out;
}

/**
 * `git status --porcelain=v1 -z -uall`. A submodule is listed when its commit
 * moved, never for the state of its files: that would be a git under the submodule's configuration.
 */
export const WORK_STATUS = ['status', '--porcelain=v1', '-z', '-uall', '--ignore-submodules=dirty'];

/** `null` when git fails. */
export function workStatus(repo: Repo): string | null {
  return git(repo, WORK_STATUS);
}

/** The tracked files, repo-relative (`git ls-files -z`); `null` when git fails. */
export function lsFiles(repo: Repo): string[] | null {
  const out = git(repo, ['ls-files', '-z']);
  return out === null ? null : out.split('\0').filter((p) => p !== '');
}

/**
 * old -> new for every rename in HEAD's history, the newest rename of a path winning; chains
 * are left as hops for `resolveRef`. The `i + 2 < f.length` guard is strict on purpose: a cut
 * last record (git killed by the timeout) is skipped, never read past the end. `null` when git
 * fails, which includes a repo with no commit yet. A `Map`, so a path named `__proto__` is a key.
 * A clone that left file contents out cannot compare them: it answers the renames of equal files.
 */
export function renames(repo: Repo): Map<string, string> | null {
  const ask = (how: string): string | null => git(repo, ['log', '--format=', '--name-status', how, '-z', '--diff-filter=R', 'HEAD']);
  const out = ask('-M') ?? ask('-M100%');
  if (out === null) return null;
  const f = out.split('\0').filter((x) => x !== '');
  const map = new Map<string, string>();
  let i = 0;
  while (i < f.length) {
    if (f[i]!.startsWith('R') && i + 2 < f.length) {
      // newest first: the first rename seen of a path is its latest
      if (!map.has(f[i + 1]!)) map.set(f[i + 1]!, f[i + 2]!);
      i += 3;
    } else {
      i += 1;
    }
  }
  return map;
}

/**
 * sha16 of `HEAD`'s text, the loose ref it names (or `packed-refs`' `mtime_ns:size`), and
 * `<gitdir>/index`'s `mtime_ns:size`, read from files, never a subprocess. A linked worktree's
 * refs live in the common dir its `commondir` names. `mtime_ns` is the exact bigint. Each file is
 * read raw (Q14): a CR inside `HEAD` is kept, not turned into a line end.
 */
export function headPrint(repo: Repo): string {
  const stat = (p: string): string => {
    try {
      const st = fs.statSync(p, { bigint: true });
      return `${st.mtimeNs}:${st.size}`;
    } catch {
      return '-';
    }
  };
  const read = (p: string): string => {
    try {
      return pyStrip(readSmall(p).toString('utf8'));
    } catch {
      return '-';
    }
  };
  let common = repo.gitdir;
  const cd = read(path.join(repo.gitdir, 'commondir'));
  if (cd !== '-') common = realpath(path.resolve(repo.gitdir, cd));
  const head = read(path.join(repo.gitdir, 'HEAD'));
  let ref = '';
  if (head.startsWith('ref: ')) {
    ref = read(joinParts(common, head.slice(5).split('/')));
    if (ref === '-') ref = `packed:${stat(path.join(common, 'packed-refs'))}`;
  }
  const key = [head, ref, stat(path.join(repo.gitdir, 'index'))].join('\0');
  return createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16);
}
