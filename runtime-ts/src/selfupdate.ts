/**
 * Ask the package index what the latest version is, and update when it differs — `--update`.
 *
 * THIS FILE IS NODE'S EDGE (#316 J105-PT26). The walk (`updateWalk`, `runUpdateWalk`), every
 * shared sentence and the record writer are `selfupdatecore.ts`, compiled to Python. What stays here
 * is what npm forces: the index question and its failures (`indexCommand`, `fetchIndex`), the npm
 * tree (`installEnvironment`, `upgradeCommand`, `readInstalledVersion`, `keptInstall`), `ROUTES`, and
 * the path into npm's answer. Why the flag exists at all, against `docs/roadmap-agent-stack.md`
 * AS-7, is argued in `runtime-py/src/bantamkit/selfupdate.py`.
 *
 * EXACTLY THREE THINGS DIFFER FROM PYTHON'S EDGE, and each is a genuinely different object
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
 * Layer 5 (Composition): this module reaches the network and shells out to an installer.
 * `cli.ts` is the ONLY module in `src/` that imports it — asserted structurally in
 * `test/selfupdate.test.mjs` — and it calls `runUpdate` from the flag and returns before a
 * memory store or a transport exists, the same shape `--assets-root` and `--install` use.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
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
  latestAt,
  type Origin,
  type Published,
  runUpdateWalk,
  type UpdateHost,
  updateWalk,
  writeRecord,
} from './selfupdatecore.js';
import { recordPath } from './updatecheck.js';
import { olderHooks } from './updatesignal.js';

export { compareVersions, PACKAGE, runInstaller, shlexJoin };
export {
  AHEAD,
  article,
  COMMAND_FAILED,
  COMPARISON,
  fill,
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
  seconds,
  SHAPE_UNKNOWN,
  TIMED_OUT,
  UNREACHABLE,
  UP_TO_DATE,
  UPDATED,
  UpdateRefused,
  UPDATING,
} from './selfupdatecore.js';

/** What the record and the routes call this package on npm. */
const PUBLISHED: Published = { field: 'package', name: PACKAGE };

/** Where `npm view --json` carries the version: at the top level. */
const VERSION_PATH = ['version'];

/**
 * Per shape, what the real update route is — the answer to "then how DO I update this?".
 * DIVERGENT BY CONSTRUCTION and registered in `docs/porting.md` by J46-31: the reference's
 * rows name pip and a Python tree; these name npm and a BUILT one.
 *
 * `registry` is absent on purpose, exactly as it is there. It is the one shape that HAS a
 * route through this flag, so a sentence telling its operator to go do it by hand would never
 * be reachable, and an unreachable sentence is one more thing for nobody to check.
 *
 * `{command}` is the SAME string `upgradeCommand` builds and `UPDATING` prints, never a second
 * spelling of it — `local-file` is the one row whose advice is an actual command, and the
 * README's measured fix for the real incident is exactly this: `npm i --prefix
 * ~/.local/share/bantamkit-mcp bantamkit-mcp@latest`.
 *
 * `linked` and `checkout` BOTH say "rebuild it". That is not padding and it is the difference
 * from the reference that matters most on this side: an editable Python install serves the
 * `.py` files a `git pull` just changed, and a Node install serves `dist/`, which is build
 * output. `README.md#updating`'s checkout row already says `git pull && npm ci && npm run
 * build`, and a route that stopped at `git pull` would be a remedy that changes nothing.
 *
 * `ephemeral` IS NOT A TRANSLATION OF THE REFERENCE'S ROW, and making it one would make it
 * false. There it says "the next run fetches {latest} by itself", which is true of a `pipx
 * run` environment; here the shape is an `npx` cache, and `README.md#silent-version-float`
 * measured that `npx -y bantamkit-mcp` RESOLVES `latest` ONCE AND CACHES IT — two people with
 * byte-identical config can be running builds resolved weeks apart. So this row is true of the
 * cache that actually exists rather than of a fresh resolve that does not happen, and it names
 * the only thing that changes it: the spec on the host's command line.
 *
 * Since J51-5 this row is reached only when there is NO kept install (`keptInstall`): with one,
 * `runUpdate` updates that install instead, so the sentence stays true of what it describes.
 */
export const ROUTES: Record<string, string> = {
  'local-file':
    'It was installed from the file {source}, which is not the package index: reinstall it ' +
    'from that path, or run {command} to move it onto the index.',
  linked:
    'It is a linked install of the tree at {source}: update that tree where it was cloned, ' +
    'with git pull, and rebuild it — dist/ is build output, so a pull alone changes nothing.',
  checkout:
    'It is running out of a source tree at {source} that no installer recorded: update that ' +
    'tree where it was cloned, with git pull, and rebuild it — dist/ is build output, so a ' +
    'pull alone changes nothing.',
  ephemeral:
    'It is running from an npx cache that is discarded after the run and never updated in ' +
    'place, so there is nothing here to update: the next run serves the same cached ' +
    '{installed} unless the host command line asks for {package}@latest.',
};

/** The version string out of `npm view --json`'s answer, or a named refusal. */
export function latestFromIndexPayload(text: string): string {
  return latestAt(text, VERSION_PATH);
}

/** Write npm's entry of the update record (`writeRecord`); whether it was written. */
export function recordUpdate(latest: string, now?: string): boolean {
  return writeRecord(latest, PUBLISHED, recordPath(), now);
}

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
 *     at the `lib` folder of a node 25.2.1 install, where `node_modules` holds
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
 * what the success line is allowed to say is what this returns, never what the index said. An
 * install without its `dist/cli.js` was cut off half way and has none.
 */
export function readInstalledVersion(environment: Environment): string | null {
  if (environment.root === '') return null;
  try {
    if (!existsSync(keptCli(environment.root))) return null;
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
 * The whole flag, by `updateWalk`, over npm.
 *
 * `fetch`, `installer` AND `installedVersion` ARE OPTIONS WITH REAL DEFAULTS rather than module
 * bindings a test rewrites. A test that reached the registry would fail on a plane and pass for the
 * wrong reason off a cache; a test that ran a real installer would rewrite the developer's own
 * `node_modules` mid-suite. So every arm is reachable offline and the npm command is CAPTURED.
 */
export async function update(
  installed: string,
  origin: Origin,
  options: UpdateOptions = {},
): Promise<string> {
  const ask = options.fetch ?? fetchIndex;
  const installedVersion = options.installedVersion ?? readInstalledVersion;
  const environment = options.environment ?? installEnvironment();
  const host: UpdateHost = {
    published: PUBLISHED,
    versionPath: VERSION_PATH,
    routes: ROUTES,
    indexCommand: () => indexCommand(environment),
    ask: async (command, timeout) => ask(command, timeout),
    failure: (e) => (e instanceof Error ? { timedOut: e instanceof IndexTimeout, reason: e.message } : null),
    upgradeCommand: (latest) => upgradeCommand(environment, latest),
    installer: options.installer ?? runInstaller,
    installedVersion: () => installedVersion(environment),
    recordPath: () => recordPath(),
  };
  return updateWalk(installed, origin, options.timeout ?? DEFAULT_TIMEOUT_SECONDS, host);
}

/**
 * `--update` on the CLI, by `runUpdateWalk`: `cli.ts` hands in the two real writers and exits with
 * the answer. The writers are arguments so this arm is testable without a subprocess; both receive
 * a string with LF on every platform.
 *
 * THE SHAPE IS `currentInstall()`'s ANSWER AND NOT A SECOND DETECTOR. `Undetermined` (a
 * `git+https://…` origin) already names the operator's next step, so its message is quoted.
 *
 * The tree of a shape that records no origin is the package's ROOT, walked up to from
 * `packageDirectory`, which is `dist/`: build output a pull alone does not change (#177).
 */
export async function runUpdate(
  out: (text: string) => void,
  err: (text: string) => void,
  installed: string,
  packageDirectory: string,
  options: UpdateOptions = {},
): Promise<number> {
  let environment = options.environment;
  return runUpdateWalk(out, err, installed, {
    install: () => {
      try {
        return (options.install ?? currentInstall)();
      } catch (e) {
        if (e instanceof Undetermined) return e.message;
        throw e;
      }
    },
    packageRoot: () => packageRoot(packageDirectory),
    kept: () => {
      const kept = keptInstall();
      if (kept === null) return null;
      environment = kept.environment;
      return { version: kept.version, source: kept.environment.root };
    },
    updateInstall: (version, origin) => update(version, origin, { ...options, environment }),
    olderHooks: () => olderHooks(homedir()),
  });
}
