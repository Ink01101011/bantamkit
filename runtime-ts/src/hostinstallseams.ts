/**
 * The seams of `hostinstall.ts` (#316 G9, J97-4): what each runtime answers from its own library or
 * its own launcher. This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml`. The host file's rules (paths, read, write, backup) were
 * seams too, with a hand-written Python half; since #316 J105-PT16 they are `hostfile.ts`, compiled.
 *
 * - `ownCommand`, `ownHookCommand`, `hookLine`: what a host should launch, the command a hook entry
 *   runs, and this install's own -> `this_command`, `_own_hook_command`, `hook_command` of
 *   `bantamkit/hostinstall.py`. Ruled different (docs/porting.md, "--install's recorded command"):
 *   each runtime names its own launcher, and only Node has a kept install (`ownCommand` below, the
 *   `npx`-cache arm);
 * - `olderCommands`: the commands an older release of THIS runtime wrote for the launcher that is
 *   running now (#316 J103-A5) -> `_older_commands` (a virtual environment's base interpreter,
 *   which `this_command` named until J97-L); none on Node (below, with its history);
 * - `runClaude`: the spawn of the `claude` CLI -> `shutil.which`, `subprocess.run`;
 * - `replacedRead`, `replacedWrite`: Python's `_read_config` and `_write_config`, which a test may
 *   replace; nothing on Node;
 * - `pathExists`: `existsSync` -> `stdlib312.path_exists` (D11: 3.12 re-raises EACCES);
 * - `sameEntry`, `entryText`, `wantedText`, `lift`: the entry comparison (`==`), the two JSON
 *   texts of the conflict message (`json.dumps(..., sort_keys=True)`) and a planned entry as a
 *   value of the file (the dict itself), over Python's own values;
 * - `truthy`: `not yes` / `not ask()` -> `bool`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { elsewhere, programEnv } from './gitsafe.js';
import { InstallError, type PyDict } from './hostfile.js';
import type { CommandOptions } from './hostinstall.js';
import { currentInstall, Undetermined } from './mcp/identity.js';
import { bantamkitDirFor, ensureBantamkitGitignore } from './memory/store.js';
import { compareVersions, keptCli, keptManifest, keptPrefix, PACKAGE, runInstaller, shlexJoin } from './npminstall.js';
import { dumpJson, fromJs, type PyValue } from './pyjson.js';
import { oneLine, truncate } from './textutil.js';

const dumps = (value: unknown, indent: number | null = null, sortKeys = false): string =>
  dumpJson(fromJs(value), { indent, sortKeys });

/** What a replaced `_read_config` answers for `path` (Python); `null` here, where nothing replaces it. */
export function replacedRead(_path: string): PyDict | null {
  return null;
}

/** Whether a replaced `_write_config` took the write (Python); never here. */
export function replacedWrite(_path: string, _data: PyValue): boolean {
  return false;
}

/** `existsSync`, where the reference asks `stdlib312.path_exists`. */
export function pathExists(path: string): boolean {
  return existsSync(path);
}

/** One run of the `claude` CLI: `found` is false where there is none on PATH that may be run. */
export interface ClaudeRun {
  readonly found: boolean;
  /** The program that was started, as a refusal names it. */
  readonly program: string;
  /** Why it could not be started, or `null` when it ran. */
  readonly failure: string | null;
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** `claude <argv>`, run to its end in `elsewhere()`: the entry is the user's, not a project's. */
export function runClaude(argv: string[]): ClaudeRun {
  // `shell: true` ON WINDOWS ONLY. An npm-installed `claude` is a `claude.cmd` shim, and
  // `spawnSync` refuses to launch a batch file without a shell — it returns ENOENT, which
  // the caller would report as "not on PATH", the one message guaranteed to send someone
  // looking in the wrong place. The reference has no such problem: `shutil.which` honours
  // PATHEXT and `CreateProcess` runs the shim. Arguments are quoted because `shell: true`
  // hands the string to `cmd.exe`, and a path with a space is the normal case on Windows.
  const win = process.platform === 'win32';
  const quotedArgv = win ? argv.map((a) => (/[\s"^&|<>]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : argv;
  const done = spawnSync('claude', quotedArgv, { cwd: elsewhere(), env: programEnv(), encoding: 'utf8', shell: win });
  const code = (done.error as NodeJS.ErrnoException | undefined)?.code;
  return {
    // EACCES: no `claude` on PATH that may be run (a file without its execute bit, a directory),
    // which `shutil.which` skips (D10, ruled 2026-12-10, J97-L).
    found: code !== 'ENOENT' && code !== 'EACCES',
    program: 'claude',
    failure: done.error ? done.error.message : null,
    status: done.status,
    stdout: done.stdout ?? '',
    stderr: done.stderr ?? '',
  };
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

/** What a host should run; `note`: a line for the report, where the form is not the usual one (Python's). */
export interface OwnCommand {
  readonly command: string;
  readonly args: string[];
  readonly note?: string | null;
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
export function ownCommand(options: CommandOptions = {}): OwnCommand {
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
  if (code !== 0) throw new InstallError(`${refused}: ${truncate(oneLine(lastLine(output)), 2000)}`);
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
