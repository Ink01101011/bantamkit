/**
 * The Node-only halves of the hook dispatch (#316 G7, J95-7): everything `hookadapter.ts` does that
 * reaches the PROCESS rather than the files, moved here so that the dispatch itself is generated
 * into the Python (`bantamkit/_generated/hookadapter.py`) and this module is not.
 *
 * NOT COMPILED. Each export is an adapter row in `tools/ts2py-bantamkit/ts2py.toml`, and its Python
 * half (`tools/ts2py-bantamkit/adapters.py`) is the hand-written hook's own code for the same step,
 * so each runtime keeps its own answer where the two were never the same program:
 *
 * - `writeStdout`: the one object (or the plain steering text) on stdout. Node's
 *   `process.stdout.write`; Python's `sys.stdout.buffer` write and flush (`_emit`).
 * - `setEnv`: the winning registration's store pin, applied to this process's environment (J50-1).
 * - `updateSignal`: the stale-install line and its detached probe, node-only by RULING Q2.4 (the
 *   kept install is an npm install and the probe a Node script): the Python row answers
 *   `{line: null, state: null, probe: 'node-only'}`, as the hand-written hook logged it.
 * - `compactChild`: the auto-compact child, each runtime's own memory CLI (`cli.js compact` here,
 *   `python -m bantamkit.memory compact` there), whose printed lines `--suite memory` compares.
 * - `dreamChild`: the dream preview child, `node -e` here and `python -c` there, each over its own
 *   `Memory.layered(cwd).dreamOutcome(true)`.
 * - `contextWeight`: `retrieval.W_CONTEXT` read at call time (an `export let` the eval sets; the
 *   Python half reads the shim's `bantamkit.memory.retrieval.W_CONTEXT`, which is what it sets).
 * - `nativeRealpath`: `os.path.realpath` as each runtime has it for the native-mirror check: the
 *   J74-4 port here (`realDir` on win32), `os.path.realpath` there (`ntpath`'s on win32).
 * - `sameStore`: SessionStart's "the project store is not the profile store": `path.resolve` of
 *   both here, `os.path.realpath` of both there (a link to the profile is the same store on the
 *   reference and a second one here; not ruled, kept as each runtime had it).
 * - `cutOut`: the auto-compact report's cut, in UTF-16 code units here and code points there
 *   (job62 row 7, a ruled difference that stays until a ruling repairs it in both).
 * - `promptChars`: the prompt fingerprint's `chars`, UTF-16 code units here and code points there
 *   (the ruled `promptFingerprint.chars` row, row 7's class, kept until the same repair; J95-7B).
 * - `mirrorRefusal`: which throw out of the native mirror's save is a `mirror-refused` line. Every
 *   one here (a bare `catch`); there, every one but an `OSError`, which the hand-written arm let
 *   propagate (it caught `BantamError` only; J95-7B, pinned UNRULED as H3).
 *
 * `import.meta.url` / `fileURLToPath` (`HERE`, `DIST`, `UPDATE_PROBE`), `spawn`, `Date.parse` and
 * `process.execPath` live here and nowhere in the generated dispatch.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { realDir } from './hooknative.js';
import { message } from './hookmessage.js';
import { W_CONTEXT } from './memory/retrieval.js';
import { keptCli, keptManifest, keptPrefix } from './npminstall.js';
import { capBytes } from './touch/summary.js';
import {
  decide as decideUpdate,
  KEY as UPDATE_KEY,
  loadRecord,
  PROGRAM as UPDATE_PROGRAM,
  recordPath,
  STATE_AVAILABLE,
  type State as UpdateState,
} from './updatecheck.js';

/** This module's own directory: `<package>/dist` in an install, `runtime-ts/dist` in a checkout. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The built memory layer, beside this module. Was `<repo>/runtime-ts/dist/memory`. */
const DIST = path.join(HERE, 'memory');

/** The one object (or the plain text) a hook writes on stdout. */
export function writeStdout(text: string): void {
  process.stdout.write(text);
}

/** `process.env[name] = value`: the registration's store pin, for `pinnedStore()` (J50-1). */
export function setEnv(name: string, value: string): void {
  process.env[name] = value;
}

/** What the auto-compact child answered: its exit status (`null` when it did not exit) and its output. */
export interface CompactChild {
  status: number | null;
  out: string;
}


/**
 * `cli.js compact --store <root> --budget <budget> --reserve <reserve>`, bounded at 8 s. `out` is
 * stdout then stderr, trimmed (moved from `compactIfNeeded`, unchanged).
 */
export function compactChild(storeRoot: string, budget: number, reserve: number): CompactChild {
  const r = spawnSync(
    process.execPath,
    [path.join(DIST, 'cli.js'), 'compact', '--store', storeRoot, '--budget', String(budget), '--reserve', String(reserve)],
    { encoding: 'utf8', timeout: 8000 },
  );
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

// The host kills the WHOLE hook at 10 s (`timeout: 10` in the registration), so the child's
// bound has to sit under that. A measured consolidation of the 121 facts on this machine
// took 72 ms, so the headroom is two orders of magnitude.
//
// THE ENV OVERRIDE IS A TEST SEAM AND NOTHING ELSE. Without it the timeout is a constant no
// test can reach, and this repo has been bitten twice by arithmetic in this file that drifted
// because nothing ran it. With it, `hooks.test.mjs` sets a 1 ms bound and exercises a REAL
// SIGTERM kill of a real child, which is the only way to show that a slow pass degrades to a
// log line instead of eating the session.
function dreamTimeoutMs(): number {
  return Number(process.env['BANTAMKIT_DREAM_TIMEOUT_MS']) || 8000;
}

/** What the dream preview child left: everything `maybeDream` logs, read off `spawnSync`. */
export interface DreamChild {
  stdout: string;
  status: number | null;
  signal: string | null;
  timedOut: boolean;
  /** stderr, trimmed and cut at 400, else the spawn error's message. */
  error: string;
}

/**
 * `node -e <script> <cwd>`, bounded at `dreamTimeoutMs()` (moved from `maybeDream`, unchanged): a DRY RUN
 * of `Memory.layered(cwd).dreamOutcome(true)`, by the ruling of 2026-09-12 (J50-2A).
 */
export function dreamChild(cwd: string): DreamChild {
  const script = `(async () => {
    const { Memory } = await import(${JSON.stringify(path.join(DIST, 'component.js'))});
    // DRY RUN, by the ruling of 2026-09-12 (J50-2A). Passing \`false\` here is what archived
    // the user's profile facts; \`true\` is the J45 default and the only value this arm may pass.
    const o = Memory.layered(process.argv[1]).dreamOutcome(true);
    process.stdout.write(JSON.stringify({ status: o.status, dryRun: o.dryRun, merged: o.merged, consumed: o.consumed,
      absolutised: o.absolutised, superseded: o.superseded, changes: o.result ? o.result.changes : 0,
      indexBefore: o.indexBefore, indexAfter: o.indexAfter, budget: o.budget }));
  })().catch((e) => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });`;
  const r = spawnSync(process.execPath, ['-e', script, cwd], { encoding: 'utf8', timeout: dreamTimeoutMs() });
  // `timedOut` AND NOT `signal`. `spawnSync` reports the timeout kill as an `ETIMEDOUT` error on
  // every platform, whereas `signal` is a POSIX notion: on Windows the kill is `TerminateProcess`
  // and there is no SIGTERM to report.
  const err = r.error as (Error & { code?: string }) | undefined;
  return {
    stdout: r.stdout || '',
    status: r.status,
    signal: r.signal ?? null,
    timedOut: err !== undefined && err.code === 'ETIMEDOUT',
    error: `${r.stderr || ''}`.trim().slice(0, 400) || String(err?.message || ''),
  };
}

// ------------------------------------------------------- the stale-install signal
// Reader 2 and Writer 1 of `docs/superpowers/specs/2026-09-19-stale-version-signal-design.md`.
// One line at SessionStart when the install this hook can SEE is older than what the package
// index serves, and a detached probe that keeps the record it reads from fresh.
//
// NOTHING ON THIS PATH REACHES THE NETWORK. The line is decided from one file on disk; the
// only thing here that asks a registry anything is `update-probe.mjs`, which is spawned
// `detached` with `stdio: 'ignore'` and never waited for. That is the whole design: measured
// 2026-09-19, one registry GET is 0.14-0.46 s on a good network and 10.0 s on a captive one,
// against a 0.09 s cold server boot, so a fetch anywhere on this function's path would be a
// visible pause at the top of every session for a fact that is not urgent.

/**
 * The detached writer, which lives in the CHECKOUT and not in the package.
 *
 * `tools/hooks/update-probe.mjs` is 239 lines that no operator running `npx bantamkit-mcp`
 * has on disk, for the same measured reason this module moved: `files: ["dist","assets"]`.
 * Resolved relative to THIS module, `../../tools/hooks/update-probe.mjs` is the repo path in
 * a checkout (`<repo>/runtime-ts/dist` → `<repo>/tools/hooks`) and is simply absent in an
 * install — where `maybeProbe` already answers `'missing'` and the SessionStart arm is
 * otherwise unchanged. That degradation is DELIBERATE and named rather than hidden: porting
 * the probe into the package is a separate surface with its own network reach, and a unit
 * that quietly gave an npx install a background registry fetch would be the opposite of the
 * "defaults off" rule `--update` is registered under.
 */
const UPDATE_PROBE = path.resolve(HERE, '..', '..', 'tools', 'hooks', 'update-probe.mjs');

/**
 * At most one probe per 24 h, decided from the `checked_at` of the record already in hand.
 *
 * THE TTL LIVES HERE AND NOWHERE ELSE. Neither runtime's reader has one, deliberately: the
 * comparison is between the version that is RUNNING and the version the record last saw, so an
 * old record cannot manufacture a false "you are stale" — if the operator updated since,
 * running >= recorded and the line goes quiet by itself. Freshness is the writer's problem, and
 * this is the writer's side of the fence.
 */
const UPDATE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The line's byte budget, the same mechanism `SESSION_INJECT_MAX` and `PROMPT_INJECT_MAX` are:
 * nothing this file injects is unbounded. The sentence itself is 137 bytes plus two version
 * numbers; the one component that is not fixed is the operator's home path inside `{path}`, so
 * the cap is generous and exists to bound that, not to trim the sentence.
 *
 * AMENDED 2026-10-15 (job66/#171): 500 → 1024. The line now carries THREE absolute paths (the
 * manifest, `process.execPath`, the kept `cli.js`), and a cap that cuts the line cuts the
 * command the operator is told to run — a truncated command is worse than none. Measured: the
 * conformance bed's home (a long `$TMPDIR` scratch path) put the line past 500 and the printed
 * command was cut before its closing backtick. 1024 still bounds it.
 */
const UPDATE_LINE_MAX = 1024;

/**
 * THE SENTENCE. Only in the stale state, silent in the other four.
 *
 * It is NOT `updatecheck.UPDATE_AVAILABLE` and must not be made into it: that one is the status
 * tool's, prefixed `update:` and naming no path, because a caller of `bantamkit_status` already
 * knows which endpoint answered it. This hook does not — the host may talk to any registered
 * endpoint, and this line names the install it ACTUALLY compared so the claim can be checked.
 * Same reason `_install_source_condition` is the one condition allowed to name a path.
 *
 * `{program}` is `updatecheck.PROGRAM` — the COMMAND, `bantamkit-mcp`, never a package name:
 * the PyPI distribution is `bantamkit` and the npm package is `bantamkit-mcp`, and the command
 * is the one word that is true on both sides.
 *
 * "then reconnect the host" is measured reason 1 in `selfupdate.py:13-20`: a running server
 * keeps serving the code it loaded at startup, so an updated install does nothing for THIS
 * session.
 *
 * THE COMMAND IS THE KEPT INSTALL'S OWN `cli.js`, RUN WITH NODE — not the bare `{program}`
 * (2026-09-26). `--install` puts `bantamkit-mcp` in `<prefix>/node_modules/.bin`, which is on
 * nobody's PATH, so the bare word this line used to print answered `command not found` on the
 * machine it was measured on. `node "<cli>"` is what a host is already told to run
 * (`npminstall.keptCli`), needs no PATH and no `.cmd` shim on Windows, and the double quotes
 * hold a home directory with a space in it in zsh, bash, cmd and PowerShell alike.
 *
 * AMENDED 2026-10-15 (job66/#171): "needs no PATH" was true of `{cli}` and false of `node`.
 * Run through `/bin/sh` with `PATH=/usr/bin:/bin` — a GUI-launched host's PATH — the bare
 * `node` answered `exit 127, node: command not found`. `{node}` is `process.execPath`, the
 * absolute interpreter running THIS hook (the one the hook registration launched), quoted
 * like `{cli}`. A quoted first word is a string in PowerShell, which runs it with `& `
 * in front; zsh, bash, sh and cmd run it as printed.
 */
const UPDATE_LINE =
  '[bantamkit] {program} {installed} at {path} is running; the package index has {latest} — run `"{node}" "{cli}" --update`, then reconnect the host.';

/** `{name}` substitution. A missing key is left alone rather than rendered `undefined`. */
function fillLine(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z]+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/**
 * The kept install's `{path, version}`, or `null`.
 *
 * `<homedir>/.bantamkit/mcp/node_modules/bantamkit-mcp/package.json` — the install `--install`
 * makes and a host launches. It is the only install this hook can see; the endpoint the host
 * actually talks to may be another one entirely, which is exactly why the line names this path
 * instead of claiming to speak for all of them. No manifest means no line: a machine with no
 * kept install has nothing here to be stale.
 *
 * `keptPrefix`/`keptManifest` are IMPORTED rather than respelled, and that is the point:
 * `npminstall` owns the kept install's paths and `updatecheck` owns the record path, the
 * record key and the five-state decision. Writing any of those a second time here would be a
 * second thing to keep in step with two runtimes. There is no comparator in this file.
 */
function keptInstall(home: string): { path: string; cli: string; version: string } | null {
  const prefix = keptPrefix(home);
  const manifest = keptManifest(prefix);
  try {
    const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { version?: unknown };
    const version = parsed && typeof parsed.version === 'string' ? parsed.version.trim() : '';
    return version === '' ? null : { path: manifest, cli: keptCli(prefix), version };
  } catch {
    return null;
  }
}

export interface UpdateSignal {
  line: string | null;
  state: UpdateState | null;
  probe: string;
}

/**
 * The line to inject (or `null`), and what was done about the record. Never throws.
 *
 * ORDER IS DELIBERATE: the record is read ONCE, the line is decided from it, and the probe
 * decision is made from the SAME load. A second read would be a second answer.
 */
export function updateSignal(home: string, warn: (text: string) => void): UpdateSignal {
  const file = recordPath(home);
  const { source, record } = loadRecord(file);

  let line: string | null = null;
  let state: UpdateState | null = null;
  const kept = keptInstall(home);
  if (kept) {
    // `updatecheck.KEY` is `npm` in this runtime, which is the registry the kept install came
    // from — so the key the reader picks is right by construction, not by a choice made here.
    const status = decideUpdate(kept.version, source, record, UPDATE_KEY);
    state = status.state;
    if (state === STATE_AVAILABLE) {
      const entry = record ? (record[UPDATE_KEY] as { latest?: unknown } | undefined) : undefined;
      const latest = entry ? String(entry.latest) : '';
      line = capBytes(
        fillLine(UPDATE_LINE, {
          program: UPDATE_PROGRAM,
          installed: kept.version,
          path: kept.path,
          cli: kept.cli,
          node: process.execPath,
          latest,
        }),
        UPDATE_LINE_MAX,
      );
    }
  }

  return { line, state, probe: maybeProbe(record, warn) };
}

/**
 * Fork the probe and forget it, at most once per 24 h. Returns the word the log records.
 *
 * `detached: true` + `stdio: 'ignore'` + `.unref()` is the whole mechanism, and each third of
 * it is load-bearing: `detached` puts the child in its own process group so the host reaping
 * this hook does not reap it, `stdio: 'ignore'` means nothing it might ever print can reach the
 * host's screen or hold a pipe open, and `unref()` releases the event loop so THIS process can
 * exit while the child keeps running. Take any one away and SessionStart waits on a registry.
 *
 * A record that cannot say when it was written is treated as due, not as fresh — the same
 * direction `updatecheck` takes it (an unparseable `checked_at` is not a record), and the safe
 * one: the cost of an extra probe is a detached GET nobody waits for.
 */
function maybeProbe(record: Record<string, unknown> | null, warn: (text: string) => void): string {
  const stamp = record && typeof record['checked_at'] === 'string' ? record['checked_at'] : null;
  const checkedAt = stamp === null ? NaN : Date.parse(stamp);
  if (Number.isFinite(checkedAt) && Date.now() - checkedAt < UPDATE_TTL_MS) return 'fresh';
  if (!fs.existsSync(UPDATE_PROBE)) return 'missing';
  try {
    const child = spawn(process.execPath, [UPDATE_PROBE], { detached: true, stdio: 'ignore' });
    child.unref();
    return 'spawned';
  } catch (e) {
    // A spawn this hook cannot make is a log line, never a session that fails to start.
    warn(`update-probe: ${message(e)}`);
    return 'failed';
  }
}


/** `retrieval.W_CONTEXT`, read at call time. */
export function contextWeight(): number {
  return W_CONTEXT;
}

/** Whether SessionStart's project store is the profile store, as this runtime has always judged it. */
export function sameStore(store: string, profile: string): boolean {
  return path.resolve(store) === path.resolve(profile);
}

/** `text.slice(0, n)`: UTF-16 code units (the reference cuts code points; job62 row 7). */
export function cutOut(text: string, n: number): string {
  return text.slice(0, n);
}

/** `prompt.length`: UTF-16 code units (the reference counts code points; `promptFingerprint.chars`). */
export function promptChars(prompt: string): number {
  return prompt.length;
}

/** Whether a throw out of the mirror's save is a refusal to log: here, every throw. */
export function mirrorRefusal(_e: unknown): boolean {
  return true;
}

/**
 * `os.path.realpath` (POSIX, `strict=False`), ported component for component (J74-4).
 *
 * NOT `realpathSync.native`, measured twice on one bed: (1) for a path whose tail does not
 * exist it throws, and `realDir`'s `path.resolve` fallback then keeps every link in the
 * prefix (`/tmp` stays `/tmp` on macOS), so an Edit of a missing file under a linked native
 * directory was `not-native` here and `frontmatter` on the reference; (2) on a
 * case-insensitive volume it answers the ON-DISK spelling, so `HOST/memory/x.md` was mirrored
 * here and `not-native` on the reference. Python lstat's each component, follows only links,
 * appends a component it cannot lstat as is, and never changes case. win32 keeps `realDir`:
 * `ntpath.realpath` is a different algorithm.
 */
export function nativeRealpath(filename: string): string {
  if (process.platform === 'win32') return realDir(filename);
  const seen = new Map<string, string | null>();
  const joinReal = (start: string, rest: string): [string, boolean] => {
    let p = start;
    if (rest.startsWith('/')) {
      rest = rest.slice(1);
      p = '/';
    }
    while (rest) {
      const at = rest.indexOf('/');
      const name = at === -1 ? rest : rest.slice(0, at);
      rest = at === -1 ? '' : rest.slice(at + 1);
      if (!name || name === '.') continue;
      if (name === '..') {
        if (p) {
          // `posixpath.split`: head keeps its slashes only when it is nothing but slashes
          const i = p.lastIndexOf('/') + 1;
          let head = p.slice(0, i);
          const tail = p.slice(i);
          if (head && !/^\/+$/.test(head)) head = head.replace(/\/+$/, '');
          p = tail === '..' ? path.posix.join(head, '..', '..') : head;
        } else p = '..';
        continue;
      }
      const next = p ? path.posix.join(p, name) : name;
      let isLink = false;
      try {
        isLink = fs.lstatSync(next).isSymbolicLink();
      } catch {
        isLink = false;
      }
      if (!isLink) {
        p = next;
        continue;
      }
      if (seen.has(next)) {
        const known = seen.get(next)!;
        if (known !== null) {
          p = known;
          continue;
        }
        return [path.posix.join(next, rest), false];
      }
      seen.set(next, null);
      const [resolved, ok] = joinReal(p, fs.readlinkSync(next));
      if (!ok) return [path.posix.join(resolved, rest), false];
      p = resolved;
      seen.set(next, p);
    }
    return [p, true];
  };
  return path.resolve(joinReal('', filename)[0] || '.');
}
