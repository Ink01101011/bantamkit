/**
 * Ask the package index what the latest version is, and update when it differs — `--update`.
 *
 * THE PORT OF `runtime-py/src/bantamkit/selfupdate.py`, AND THE SENTENCES ARE COPIED FROM IT
 * BYTE FOR BYTE. That module's docstring carries the whole argument — why `docs/roadmap-agent-
 * stack.md` AS-7's "do NOT build `--update`" was reversed by the user on 2026-09-11, and why
 * three of AS-7's four reasons survive the reversal as facts that decide what the flag PRINTS
 * rather than whether it exists. It is not restated here; read it there. What belongs HERE is
 * the part that could not be copied.
 *
 * EXACTLY THREE THINGS DIFFER FROM THE REFERENCE, and each is a genuinely different object
 * rather than a different spelling of one object:
 *
 *   1. THE QUESTION ASKED OF THE INDEX, AND THE JSON PATH. Until J65-19 (#135) each runtime
 *      fetched one hard-coded URL itself — `pypi.org/pypi/bantamkit/json` with the version at
 *      `info.version`, `registry.npmjs.org/bantamkit-mcp/latest` with it at the top level —
 *      so `npm_config_registry`, `.npmrc` and a mandatory proxy were honoured by the
 *      `npm install` this flag then ran and ignored by the version check in front of it.
 *      Now each side asks ITS OWN PACKAGE MANAGER what the index holds, under whatever
 *      registry, proxy and auth config that manager already reads: `npm view bantamkit-mcp@latest
 *      --json` here (the manifest of the `latest` dist-tag, `version` at the top level;
 *      measured against a loopback registry, `test/selfupdate.test.mjs`), and a `pip install
 *      --dry-run --report -` there (the version at `install[0].metadata.version`). See
 *      `indexCommand` and `fetchIndex`.
 *   2. THE COMMAND. `pip install --upgrade bantamkit==<latest>` there; `npm install
 *      bantamkit-mcp@<latest>` here, and WHICH `npm install` is a measured question — see
 *      `upgradeCommand`. Both name the version they compared (J65-19, #128), never `latest`.
 *   3. THE FOUR `ROUTES` SENTENCES, which name those commands and the things they update.
 *      `ephemeral`'s is not a translation of the reference's and must not be made into one:
 *      see the note on that row.
 *
 * `COMPARISON`, `UP_TO_DATE`, `AHEAD`, `UPDATING`, `PRINTED`, `UPDATED`, `RESTART`, `NO_ROUTE`,
 * `TIMED_OUT`, `UNREACHABLE`, `NOT_A_VERSION`, `COMMAND_FAILED`, `SHAPE_UNKNOWN`, `NOT_JSON`,
 * `NO_VERSION_FIELD` and `NO_OUTPUT` are byte-for-byte identical to the reference's. They
 * deliberately say `bantamkit-mcp` and never a package name: the PyPI distribution is
 * `bantamkit`, the npm package is `bantamkit-mcp`, and only the COMMAND the operator typed is
 * the same word on both sides — so naming the command is what keeps these sentences identical
 * instead of ruled, and still names something true.
 *
 * NO NEW DEPENDENCY. The HTTP call is the platform's own `fetch` (Node >= 20, which
 * `package.json` already requires) with `AbortSignal.timeout`; the version comparison, the
 * `shlex.join` rendering and the `str.format` substitution are hand-rolled here in the
 * `pyyaml.ts` / `pyjson.ts` / `pyargparse.ts` idiom.
 *
 * SINCE J97-5 (#316 G9) THIS FILE IS THE ASYNC SHELL. The decision after the index has answered
 * (`updateDecide`: the parse, the record, the comparison, the route refusal, the installer call,
 * the read-back and every sentence) is `selfupdatecore.ts`, which ts2py compiles to the Python
 * runtime's `_generated/selfupdatecore.py`; what each runtime answers from its own library is
 * `selfupdateseams.ts`. What stays here is this runtime's own and is not compiled: the index
 * question (`indexCommand`, `fetchIndex`) and the mapping of its failures, the npm tree
 * (`installEnvironment`, `upgradeCommand`, `readInstalledVersion`, `keptInstall`), and `runUpdate`.
 * Every name this module exported before is still exported from here.
 *
 * Layer 5 (Composition): this module reaches the network and shells out to an installer.
 * `cli.ts` is the ONLY module in `src/` that imports it — asserted structurally in
 * `test/selfupdate.test.mjs` — and it calls `runUpdate` from the flag and returns before a
 * memory store or a transport exists, the same shape `--assets-root` and `--install` use.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { currentInstall, Undetermined } from './mcp/identity.js';
import {
  compareVersions,
  keptCli,
  keptManifest,
  keptPrefix,
  PACKAGE,
  runInstaller,
  shlexJoin,
  spawnCommand,
} from './npminstall.js';
import {
  AHEAD,
  COMMAND_FAILED,
  COMPARISON,
  type DecideSeams,
  latestFromIndexPayload,
  NO_INSTALLED_VERSION,
  NO_OUTPUT,
  NO_RECORDED_ROUTE,
  NO_ROUTE,
  NO_VERSION_FIELD,
  NOT_A_VERSION,
  NOT_INSTALLED,
  NOT_JSON,
  type Origin,
  PRINTED,
  PROGRAM,
  RESTART,
  SHAPE_UNKNOWN,
  TIMED_OUT,
  UNREACHABLE,
  UP_TO_DATE,
  UPDATED,
  updateDecide,
  UPDATING,
} from './selfupdatecore.js';
import { article, fill, recordUpdate, ROUTES, UpdateRefused } from './selfupdateseams.js';

// `PACKAGE`, `shlexJoin` and `runInstaller` moved to `npminstall.ts` in job51 so `--install` can
// share the npm spawner without importing this module (see that file's header). Re-exported so
// this module's surface — and every test importing these from `dist/selfupdate.js` — is unchanged.
// `compareVersions` followed in J51-9a, for the same reason: `--install` from an `npx` cache orders
// the kept install's version against its own, and must not import this module to do it.
export { compareVersions, PACKAGE, runInstaller, shlexJoin };

// J97-5: the decision and its sentences moved to `selfupdatecore.ts` (compiled to Python), and the
// per-runtime pieces it asks to `selfupdateseams.ts`. Re-exported so this module's surface — and
// every test importing these from `dist/selfupdate.js` — is unchanged.
export {
  AHEAD,
  article,
  COMMAND_FAILED,
  COMPARISON,
  type DecideSeams,
  fill,
  latestFromIndexPayload,
  NO_INSTALLED_VERSION,
  NO_OUTPUT,
  NO_RECORDED_ROUTE,
  NO_ROUTE,
  NO_VERSION_FIELD,
  NOT_A_VERSION,
  NOT_INSTALLED,
  NOT_JSON,
  type Origin,
  PRINTED,
  PROGRAM,
  recordUpdate,
  RESTART,
  ROUTES,
  SHAPE_UNKNOWN,
  TIMED_OUT,
  UNREACHABLE,
  UP_TO_DATE,
  UPDATED,
  updateDecide,
  UpdateRefused,
  UPDATING,
};

/**
 * The command that asks the index what `latest` is — npm itself, never a URL of this module's
 * own. Divergent by construction (the reference asks pip).
 *
 * WHY npm AND NOT `fetch` (J65-19, #135). The version check and the `npm install` that follows
 * it must agree about WHICH registry they mean, and only npm knows: `npm_config_registry`, the
 * project and user `.npmrc`, `proxy`/`https-proxy` and the `HTTPS_PROXY` environment, auth
 * tokens for a private mirror, `strict-ssl`, `cafile`. Measured 2026-10-13 (#135): with
 * `npm_config_registry=http://127.0.0.1:4873/` and `~/.npmrc registry=` set, the old `fetch`
 * still asked `https://registry.npmjs.org/bantamkit-mcp/latest`. Node's own `fetch` cannot
 * even honour `HTTPS_PROXY` without a dependency this toolbox refuses to add, so reading the
 * registry out of npm's config and fetching it here would have fixed half the report.
 *
 * `@latest` resolved by npm, `--json` so the answer is the manifest of that dist-tag with
 * `version` at the top level — the same document shape the old URL answered, measured against
 * a loopback registry in `test/selfupdate.test.mjs`, so `latestFromIndexPayload` is unchanged.
 * `--fetch-retries=0` because a registry that refuses the connection takes npm 70 seconds
 * under its default retry schedule (measured, npm 11.6.2), which is seven times this flag's
 * deadline: the operator would read "did not answer within 10 seconds" where the truth is
 * `ECONNREFUSED`, and that truth is what `UNREACHABLE` is for.
 *
 * `--prefix` / `--global` MIRROR `upgradeCommand` EXACTLY, because npm reads the project
 * `.npmrc` relative to the prefix it is given: a `view` asked from the operator's cwd and an
 * `install` pointed at the kept tree could read two different `registry=` lines, which is the
 * disagreement #135 is about.
 */
export function indexCommand(environment: Environment): string[] {
  return ['npm', 'view', ...npmLocation(environment), `${PACKAGE}@latest`, '--json', '--fetch-retries=0'];
}

/** The two words that point npm at the tree `--update` is about: `--global`, or `--prefix <root>`. */
function npmLocation(environment: Environment): string[] {
  return environment.global ? ['--global'] : ['--prefix', environment.root];
}

/**
 * Explicit, and short enough that a person who typed the flag does not think it hung.
 * AS-7(3): the network is not on any other path here, so nothing else inherits this.
 */
export const DEFAULT_TIMEOUT_SECONDS = 10;

/**
 * The clock ran out. THE CONTRACT BETWEEN `fetchIndex` AND `update` IS THIS TYPE.
 *
 * On the reference side the distinction is `TimeoutError` vs any other `OSError`, and the
 * ORDER of the two `except` clauses is load-bearing because `TimeoutError` IS an `OSError`.
 * The Node hazard is the same one with different names, and it is MEASURED (Node v25.2.1):
 * an `AbortSignal.timeout` abort arrives as a `DOMException` whose `name` is `'TimeoutError'`
 * — and `DOMException` IS `instanceof Error`. So a `catch` that tested `instanceof Error`
 * first would swallow every timeout into the unreachable arm, which names the wrong problem
 * and sends the operator to check a network that is working. `test/selfupdate.test.mjs` pins
 * both halves: that this class is an `Error`, and that the real abort reason is one too.
 */
export class IndexTimeout extends Error {}

/**
 * WHERE an `npm install` would have to point to replace THIS copy, and whether that is the
 * global tree. Not a second install-shape detector — it derives no shape and answers no shape
 * question; the shape comes from `currentInstall()` and from nowhere else.
 *
 * `global` IS A RECORD, NOT A GUESS, AND THE DIFFERENCE IS DESTRUCTIVE. Measured on this
 * machine 2026-09-11 with npm 11.6.2:
 *
 *   - `npm install --prefix <dir> <pkg>` installs into `<dir>/node_modules` and, when `<dir>`
 *     already has the `package.json` npm itself wrote there, leaves every sibling package
 *     alone.
 *   - with NO `package.json` in `<dir>` — which is exactly the global tree's shape, confirmed
 *     at `/Users/kktest/.local/share/mise/installs/node/25.2.1/lib`, where `node_modules` holds
 *     `@shopify`, `eas-cli` and `npm` and there is no `package.json` beside it — the same
 *     command PRUNES the siblings. A fixture with two packages came back with one.
 *
 * So the presence of that `package.json` is the discriminator, and it is a file npm writes for
 * a `--prefix` install and does not write for a global one. Getting this backwards would make
 * `--update` delete a developer's other global CLIs, which is worse than every failure this
 * flag has a sentence for.
 *
 * `root` is `''` when no `node_modules` ancestor exists at all. That arm cannot be reached
 * from the `registry` shape — `deriveInstall` answers `registry` only from inside a
 * `node_modules` — and the pairing is pinned in `test/selfupdate.test.mjs` rather than left as
 * a comment, because the global command it produces needs no root and would otherwise be
 * silently plausible.
 */
export interface Environment {
  readonly root: string;
  readonly global: boolean;
  /**
   * Whether the prefix tree's own `package.json` pins this package EXACTLY (`"0.35.7"`, not
   * `"^0.35.7"`). npm rewrites an exact pin to a caret range on `npm install <pkg>@<v>` unless
   * told `--save-exact` (observed in #128), so `upgradeCommand` carries the flag when the pin
   * was exact and the operator's record keeps its shape. Absent or `false` otherwise.
   */
  readonly exact?: boolean;
}

export function installEnvironment(
  runningFile: string = fileURLToPath(import.meta.url),
): Environment {
  let here = dirname(resolve(runningFile));
  for (;;) {
    if (basename(here) === 'node_modules') {
      const root = dirname(here);
      let owned = false;
      let exact = false;
      try {
        const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as unknown;
        owned = true;
        exact = pinsExactly(manifest);
      } catch {
        owned = false;
      }
      return { root, global: !owned, exact };
    }
    const parent = dirname(here);
    if (parent === here) return { root: '', global: true, exact: false };
    here = parent;
  }
}

/** Does this manifest pin `PACKAGE` to one version — a spec starting with a digit — in any dependency table? */
function pinsExactly(manifest: unknown): boolean {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return false;
  for (const table of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const deps = (manifest as Record<string, unknown>)[table];
    if (typeof deps !== 'object' || deps === null) continue;
    const spec = (deps as Record<string, unknown>)[PACKAGE];
    if (typeof spec === 'string' && /^\d/.test(spec.trim())) return true;
  }
  return false;
}

/**
 * The version the tree `--update` just pointed npm at reports NOW, read off its manifest, or
 * `null` when there is no readable one. The default `installedVersion` seam (J65-19, #128):
 * what the success line is allowed to say is what this returns, never what the index said.
 */
export function readInstalledVersion(environment: Environment): string | null {
  if (environment.root === '') return null;
  try {
    const manifest = JSON.parse(
      readFileSync(join(environment.root, 'node_modules', PACKAGE, 'package.json'), 'utf8'),
    ) as { version?: unknown };
    return typeof manifest.version === 'string' && manifest.version.trim() !== '' ? manifest.version.trim() : null;
  } catch {
    return null;
  }
}

/**
 * The package root above a running `dist/` — the directory whose `package.json` is the one this
 * build reads its version from — or `packageDirectory` itself when no manifest sits above it.
 * The `checkout` route names "a source tree", and `<tree>/dist` is that tree's build output, not
 * the tree (#177): `cli.ts` hands in `dirname(import.meta.url)`, which is `dist/`.
 */
export function packageRoot(packageDirectory: string): string {
  let here = resolve(packageDirectory);
  for (;;) {
    try {
      readFileSync(join(here, 'package.json'));
      return here;
    } catch {
      /* not here; look one level up */
    }
    const parent = dirname(here);
    if (parent === here) return packageDirectory;
    here = parent;
  }
}

/**
 * The ONLY path to the network in this runtime, and it goes through npm. One command, one
 * deadline, two failure words.
 *
 * NOT THE PLATFORM'S `fetch` ANY MORE (J65-19, #135): see `indexCommand` for why the question
 * is asked of npm. No new dependency either — `spawnCommand` is the spawner `--install` and the
 * installer below already use. The deadline is `spawnSync`'s own `timeout`: npm is killed when
 * it passes and the result carries `ETIMEDOUT`, which is the one fact that becomes
 * `IndexTimeout`. Measured in `test/selfupdate.test.mjs` with a command that sleeps.
 *
 * THE CONTRACT WITH `update` IS THE EXCEPTION TYPE — see `IndexTimeout`. Everything that is
 * not the deadline is a plain `Error` whose message is the sentence worth printing: with
 * `--json`, npm writes its failure to STDOUT as `{"error": {"code", "summary", "detail"}}`
 * (measured, npm 11.6.2: `E404` for a package the mirror does not carry, `ECONNREFUSED` with
 * `request to http://127.0.0.1:1/bantamkit-mcp failed, reason: connect ECONNREFUSED` for a
 * dead one), so `summary` is taken first — it names the URL npm actually asked, which is the
 * configured registry and the thing an operator behind a mirror needs to see — then `code`,
 * then the first line npm wrote to stderr, then the bare exit status. A missing `npm` is the
 * spawn error's own message (`spawnSync npm ENOENT`).
 *
 * Nothing here parses a version: a body that is not the manifest is not a version either and
 * is refused BY NAME in `latestFromIndexPayload`, through the real parser.
 */
export async function fetchIndex(
  command: readonly string[],
  timeout: number = DEFAULT_TIMEOUT_SECONDS,
): Promise<string> {
  const done = spawnCommand(command, Math.max(1, Math.round(timeout * 1000)));
  if (done.error !== null) {
    if (done.error.code === 'ETIMEDOUT') throw new IndexTimeout(done.error.message);
    throw new Error(done.error.message);
  }
  if (done.status !== 0) throw new Error(npmFailureReason(done));
  return done.stdout;
}

/** The one line of an npm failure worth printing, in the order `fetchIndex`'s docstring gives. */
function npmFailureReason(done: { status: number | null; stdout: string; stderr: string }): string {
  try {
    const parsed = JSON.parse(done.stdout) as { error?: { code?: unknown; summary?: unknown } };
    const error = parsed?.error;
    if (typeof error === 'object' && error !== null) {
      if (typeof error.summary === 'string' && error.summary.trim() !== '') return error.summary.trim();
      if (typeof error.code === 'string' && error.code.trim() !== '') return error.code.trim();
    }
  } catch {
    /* not npm's JSON error shape; fall through to stderr */
  }
  const line = done.stderr.split('\n').map((l) => l.trim()).find((l) => l !== '');
  return line ?? `exit ${done.status ?? 'unknown'}`;
}

/**
 * What a `registry` install upgrades with, ON THE TREE IT IS ACTUALLY IN.
 *
 * The reference's reason transfers exactly: "the server may be running from a venv whose `pip`
 * is not the one first on `PATH`, and upgrading the wrong environment is a failure that
 * reports success." Here the wrong environment is a different `node_modules`, and `--prefix` is
 * npm's own way of naming the right one.
 *
 * `--global` FOR THE GLOBAL TREE AND NEVER `--prefix`. See `installEnvironment`: on a tree with
 * no `package.json` beside `node_modules`, `npm install --prefix` prunes every sibling package.
 * Both arms are the rows `README.md#updating` already documents.
 *
 * `@<latest>` AND NOT `@latest` (J65-19, #128). A bare `npm install <pkg>` in a tree that
 * already declares `<pkg>` satisfies the existing range rather than moving it — a command that
 * exits 0 having changed nothing, the J46-4 defect through npm's semantics. `@latest` fixed that
 * and left a second hole: npm resolves the dist-tag AGAIN, at install time, against whatever
 * registry it is configured for, so a mirror behind the index, or a tag moved between the two
 * calls, installs something other than the version line 1 of the report compared — and the
 * success line was printed from the compared number regardless. The spec now names the version
 * this flag compared, and `update` reads the manifest back before it says `updated`.
 *
 * `--save-exact` WHEN THE PIN WAS EXACT: npm rewrites `"0.35.7"` to `"^0.35.7"` on this
 * command unless told otherwise (observed in #128), and an operator who pinned exactly did so
 * on purpose. The kept install `--install` makes carries npm's own caret, so it keeps it.
 */
export function upgradeCommand(environment: Environment, latest: string): string[] {
  const exact = environment.exact === true && !environment.global ? ['--save-exact'] : [];
  return ['npm', 'install', ...npmLocation(environment), ...exact, `${PACKAGE}@${latest}`];
}

/**
 * `10` rather than `10.0`, because the sentence is read by a person, not parsed.
 *
 * The reference spells this out so that Node's default rendering of a whole number is what
 * both sides print, which is what keeps `TIMED_OUT` byte-identical instead of ruled. Here it
 * is the identity function on a number, and it exists so the pairing is visible from both
 * files rather than only from one.
 */
export function seconds(timeout: number): string {
  return String(timeout);
}

export interface UpdateOptions {
  /** The index request: handed the command `indexCommand` built and the timeout, answers the body. */
  readonly fetch?: (command: string[], timeout: number) => Promise<string> | string;
  readonly installer?: (command: string[]) => [number, string];
  /**
   * What the tree reports AFTER the installer exited 0 — `readInstalledVersion` by default. A
   * seam so a test can hand in the manifest npm would have written without an npm, and the
   * `--update` conformance arms can drive the verify failure on both runtimes.
   */
  readonly installedVersion?: (environment: Environment) => string | null;
  readonly timeout?: number;
  readonly environment?: Environment;
  /**
   * Which install is running, as `runUpdate` asks it. Default: `currentInstall()`, and nothing
   * else in `src/` passes one. A seam so the `ephemeral` arms are reachable from a test running
   * in a checkout; `update()` itself never reads it.
   */
  readonly install?: () => { readonly shape: string; readonly source: string | null };
}

/** The kept install `--update` targets from an `npx` cache: its version and its `--prefix` tree. */
export interface KeptInstall {
  readonly version: string;
  readonly environment: Environment;
}

/**
 * The kept install `--install` left at `keptPrefix()` (J51-4), or `null` when there is none to
 * patch. A local read and nothing more — no network, no spawn.
 *
 * WHY `--update` LOOKS FOR IT. From an `npx` cache there is nothing to update in place, but the
 * hosts do not launch the cache: `--install` recorded the kept install's `cli.js`. So an operator
 * who types `npx -y bantamkit-mcp@latest --update` is asking about THAT install, and it is a
 * `--prefix` tree `npm install --prefix` updates in place (measured: 0.32.1 to 0.33.0, exit 0).
 *
 * THERE IS ONE ONLY WHEN ALL OF THIS HOLDS, and anything short of it is `null` — which leaves
 * today's `ephemeral` refusal exactly as it was:
 *
 *   - the kept manifest (`keptManifest`, never respelled) is readable JSON with a non-blank
 *     string `version`;
 *   - `installEnvironment` on the kept `cli.js` says it is NOT the global tree. npm writes a
 *     `package.json` at a `--prefix` it installed into, so a real kept install always passes.
 *     One without it would render `npm install --global`, which updates some other install and
 *     reports success about this one — worse than refusing.
 */
export function keptInstall(prefix: string = keptPrefix()): KeptInstall | null {
  let version: unknown;
  try {
    version = (JSON.parse(readFileSync(keptManifest(prefix), 'utf8')) as { version?: unknown }).version;
  } catch {
    return null;
  }
  if (typeof version !== 'string' || version.trim() === '') return null;
  const environment = installEnvironment(keptCli(prefix));
  if (environment.global) return null;
  return { version, environment };
}

/**
 * The whole flag: ask the index, then hand its answer to `updateDecide` — or refuse, by name.
 *
 * THE TWO SEAMS ARE `fetch` AND `installer`, and they are options with real defaults rather
 * than module bindings a test rewrites. A test that reached the registry would fail on a plane
 * and pass for the wrong reason off a cache; a test that ran a real installer would rewrite the
 * developer's own `node_modules` mid-suite. Both substitutes are handed in here, so every arm
 * is reachable offline and the npm command is CAPTURED, never run.
 *
 * THE INDEX IS ASKED BEFORE THE SHAPE IS JUDGED, and that order is the reference's and is
 * deliberate (`updateDecide`'s doc comment). This function owns the one `await` and the two
 * failure words of the question; everything after the answer is `updateDecide`'s (J97-5).
 */
export async function update(
  installed: string,
  origin: Origin,
  options: UpdateOptions = {},
): Promise<string> {
  const ask = options.fetch ?? fetchIndex;
  const installer = options.installer ?? runInstaller;
  const installedVersion = options.installedVersion ?? readInstalledVersion;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_SECONDS;
  const environment = options.environment ?? installEnvironment();

  let body: string;
  try {
    body = await ask(indexCommand(environment), timeout);
  } catch (e) {
    // ORDER IS LOAD-BEARING: `IndexTimeout` IS an `Error`, exactly as `TimeoutError` IS an
    // `OSError` in the reference. Swap these two and every timeout reads as "could not be
    // reached", which names the wrong problem and nobody notices.
    if (e instanceof IndexTimeout) {
      throw new UpdateRefused(fill(TIMED_OUT, { timeout: seconds(timeout) }));
    }
    if (e instanceof Error) throw new UpdateRefused(fill(UNREACHABLE, { reason: e.message }));
    throw e;
  }

  const seams: DecideSeams = {
    command: (latest) => upgradeCommand(environment, latest),
    installer,
    installedVersion: () => installedVersion(environment),
  };
  return updateDecide(installed, origin, body, seams);
}

/**
 * `--update` on the CLI: ask the package index, act on the answer, print what happened, exit.
 *
 * THE SENTENCES ARE NOT HERE. This function owns three things and nothing else: where the
 * shape comes from, which stream each outcome is written to, and the exit code.
 *
 * STDOUT + EXIT 0 IS ONLY FOR AN ANSWER THAT IS ALREADY TRUE — up to date, the index behind,
 * or an update that actually ran. Everything else is `error: <sentence>` on stderr and exit 1,
 * including the install shapes this flag will not touch: an operator who typed `--update`
 * asked for an update, and a command that exits 0 having changed nothing is the J46-4 defect
 * by name. Exit 1 rather than 2 because argparse already owns 2 for a usage error.
 *
 * THE SHAPE IS `currentInstall()`'s ANSWER AND NOT A SECOND DETECTOR. J46-12 (`c9372ca`)
 * shipped it as a module-level function taking no arguments and touching no server state,
 * explicitly so this flag could ask it before a store or a transport exists.
 *
 * `Undetermined` — a `git+https://…` origin, which is neither an index nor a path on this
 * machine — is a refusal and not a fallback. Its own message already names the route, so it is
 * quoted rather than paraphrased.
 *
 * THE WRITERS ARE ARGUMENTS so this arm is testable without a subprocess and without rewriting
 * `process.stdout`. `cli.ts` hands in the real two. Both receive a UTF-8 string, which is LF
 * on every platform — the same reason the reference goes through `sys.stdout.buffer`, where
 * `print` would emit CRLF on Windows and a byte-comparing conformance runner would read that
 * as a divergence belonging to the writer rather than to the product.
 */
export async function runUpdate(
  out: (text: string) => void,
  err: (text: string) => void,
  installed: string,
  packageDirectory: string,
  options: UpdateOptions = {},
): Promise<number> {
  let shape: string;
  let recorded: string | null;
  try {
    const install = (options.install ?? currentInstall)();
    shape = install.shape;
    recorded = install.source;
  } catch (e) {
    if (!(e instanceof Undetermined)) throw e;
    err(`error: ${fill(SHAPE_UNKNOWN, { reason: e.message })}\n`);
    return 1;
  }
  // `source` is `null` for the shapes that HAVE no recorded origin rather than for one whose
  // path could not be read — `registry`, where the route is this flag itself, and `checkout`,
  // whose tree IS the thing to update. The running package's ROOT is not a guess: it is the
  // directory whose manifest this build reads its version from, and it is the tree the route
  // says to `git pull`. `packageDirectory` itself is `dist/` — the build output the route says
  // a pull alone does not change — which is why it is walked up from (#177).
  let origin: Origin = { shape, source: recorded ?? packageRoot(packageDirectory) };
  let current = installed;
  let chosen = options;
  // J51-5: an `npx` cache WITH a kept install updates the kept install — its version is the one
  // compared and printed, and its prefix is where npm points — through exactly the registry
  // route's lines. Decided HERE and not in `update()`, so `update()` stays a function of its
  // arguments and never of whatever `~/.bantamkit/mcp` the machine running it happens to hold.
  // No kept install: nothing below changes and the `ephemeral` refusal is today's.
  if (shape === 'ephemeral') {
    const kept = keptInstall();
    if (kept !== null) {
      origin = { shape: 'registry', source: kept.environment.root };
      current = kept.version;
      chosen = { ...options, environment: kept.environment };
    }
  }
  try {
    out(`${await update(current, origin, chosen)}\n`);
  } catch (e) {
    if (!(e instanceof UpdateRefused)) throw e;
    err(`error: ${e.message}\n`);
    return 1;
  }
  return 0;
}
