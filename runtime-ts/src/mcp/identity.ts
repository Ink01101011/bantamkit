/**
 * The Node edge of `build_identity`: what npm, this process and this module's own URL know. What the
 * tool says, the digest, `build_id` and the shapes of an install are `identitycore.ts`, one text for
 * both runtimes; `runtime-py/src/bantamkit/_mcp_identity.py` is the Python edge.
 *
 * `code_digest` cannot mean one thing on both runtimes: this build has `.js` files and that one
 * `.py`. So this edge adds a field `runtime`, folds it into `build_id` (two builds of two languages
 * never have one id by accident), and says so in `cross_runtime`, beside the fields it is about.
 * `assets_digest` is the field that compares: the pack is one, and so is the walk over it.
 */
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Undetermined,
  checkoutInstall,
  identityFields,
  localInstall,
  neitherIndexNorPath,
  originState,
  registryInstall,
} from './identitycore.js';
import type { Install, Unavailable } from './identitycore.js';

export {
  INSTALL_SHAPES,
  SERVER_NAME,
  Undetermined,
  buildIdFor,
  notBytecodeCache,
  originState,
  packFileCount,
  treeDigest,
} from './identitycore.js';
export type { Install } from './identitycore.js';

// ---------------------------------------------------------------------------------------
// WHICH INSTALL SHAPE IS RUNNING — offline, from this server's own location.
//
// THE DEFECT IS A NODE DEFECT AND IT IS MEASURED (`docs/roadmap-agent-stack.md` AS-7). A
// Claude Desktop entry sat on 0.25.0 from 2026-08-24 through five releases with nothing in
// the config, the logs or any tool reply saying so — and its `package.json` declared the
// dependency as `"bantamkit-mcp": "file:/private/tmp/.../scratchpad/bantamkit-mcp-0.25.0.tgz"`,
// a local tarball in a temp directory that no longer existed. An update run where that install
// lives is a no-op BY CONSTRUCTION, and nothing anywhere said which of those two things was
// wrong. Four of those caches are still on this machine under `~/.npm/_npx/*/`.
//
// WHY THIS IS A REFUSAL AND NOT A LOOKUP. The origin is written down by the installer, on this
// disk, in `node_modules/.package-lock.json` — npm's hidden lockfile, the Node counterpart of
// PEP 610's `direct_url.json`. Whether that path still exists is a `stat`. NO NETWORK IS
// TOUCHED ON ANY PATH BELOW: comparing the running version against a registry is AS-7(b), a
// separate unit, gated behind this one, and deliberately opt-in because an offline toolbox
// must not grow a network call in its health check.
//
// AMENDED 2026-09-11, J46-31: AS-7(b) HAS SHIPPED, as `--update`, and the first sentence
// above is still exactly true — that is the point of recording it here. The registry
// comparison lives in `selfupdate.ts`, reached only from the flag in `cli.ts`, never from any
// path below and never from `bantamkit_status`. The clause that is now dated is "gated behind
// this one": the user reversed AS-7 on 2026-09-11 and the gate was overridden rather than met.
// "Deliberately opt-in" survived the reversal intact and is the reason `--update` is a CLI
// flag and not an MCP tool — see the ruling appended to AS-7.
//
// SHAPE IS LOCATION, NEVER IDENTITY. It is reported for the same reason `package_path` and
// `interpreter` are — it is what a person acts on — and it is kept OUT of `build_id` for the
// same reason they are: one build installed two ways is ONE build, and
// `test/install-shape.test.mjs` recomputes the hash from its five named inputs to prove it.
//
// WHAT NPM ACTUALLY WRITES, MEASURED AGAINST npm 11.6.2 BEFORE ANY OF THIS WAS WRITTEN — every
// branch below is a record that was read off this machine, not a shape recalled from docs:
//
//   tarball      `{"resolved": "file:../x.tgz"}` — `file:` then a RAW path, relative to the
//                directory that owns `node_modules`, and NOT percent-encoded (measured with a
//                space in the directory name, which is the case that actually turns up).
//   `file:` dir  `{"resolved": "../src", "link": true}` — no `file:` prefix at all, and the
//                package directory under `node_modules` is a real symlink.
//   registry     `{"resolved": "https://registry.npmjs.org/…"}`.
//   global       `<npm prefix -g>/lib/node_modules` carries NO `.package-lock.json` at all,
//                and npm 7+ writes no `_resolved` into the installed `package.json` either.
//   npx          the cache project's own `package.json` carries `"_npx": {"packages": [...]}`;
//                npm 10.8.2 and 10.9.8 (Node 20 and 22) write no such key, and the folder's
//                place, `<cache>/_npx/<16 hex digits>`, is what tells.
// ---------------------------------------------------------------------------------------

const NODE_MODULES = 'node_modules';

const REGISTRY = (): Install =>
  registryInstall(
    'npm writes a local origin into `node_modules/.package-lock.json` only for a `file:` path or a link',
  );

const EPHEMERAL_REASON =
  'an ephemeral install records no origin path on this machine: npm resolves the `npx` cache ' +
  'again on the next run rather than updating it in place, so there is nothing here to ' +
  'refresh. Change the spec the host command line names to move it.';

/** Parsed JSON from a file, or `null` when the file is missing, unreadable or not an object. */
function readJsonObject(path: string): Record<string, unknown> | null {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

/**
 * A recorded origin as a path on this machine, or `null` when it names neither.
 *
 * TWO FORMS, AND THE DIFFERENCE IS MEASURED. npm writes `file:` followed by a RAW path — a
 * space in a person's own directory arrives as a space, not as `%20`, so decoding that form
 * would corrupt any real filename containing a literal `%`. The `file://` URL form IS
 * percent-encoded, carries a leading slash before a Windows drive letter that is not part of
 * the path, and may name `localhost`; `url.fileURLToPath` handles it, and is not used here
 * because it throws on the bare form npm actually writes and would have to be guarded either
 * way. A `file://` URL with a real authority (`file://otherhost/share`) names a path on a
 * machine that is not this one, so it is not a local origin and the caller is told so.
 */
function localOriginPath(resolved: string, base: string): string | null {
  if (!resolved.startsWith('file:')) return null;
  const rest = resolved.slice('file:'.length);
  if (!rest.startsWith('//')) return resolve(base, rest);
  let path = rest.slice(2);
  if (path.startsWith('localhost/')) path = path.slice('localhost'.length);
  if (!path.startsWith('/')) return null;
  path = decodeURIComponent(path);
  // `/C:/x` is `C:/x`; a POSIX path never matches this shape.
  if (path.length > 2 && /[A-Za-z]/.test(path[1] as string) && path[2] === ':') path = path.slice(1);
  return resolve(base, path);
}

/** `Path.is_relative_to`, tolerating a `parent` that is a symlink or does not exist. */
function isWithin(child: string, parent: string): boolean {
  for (const candidate of [parent, safeRealpath(parent)]) {
    if (candidate === null) continue;
    const step = relative(candidate, child);
    if (step === '' || (!step.startsWith('..') && !step.startsWith(`${sep}`))) return true;
  }
  return false;
}

/** `Path.is_symlink()`: false for a missing path and for anything that is not a link. */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === undefined) throw e;
    return false;
  }
}

function safeRealpath(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/**
 * The package that OWNS the running file: the nearest `package.json` above it.
 *
 * The nearest one and not a named one, so a rename of the published package does not silently
 * turn every install into a `checkout`. It is the same question `_dist_owns` asks on the
 * Python side — which distribution put the file that is running on disk — answered the way
 * Node's own resolver answers it.
 */
function packageRootFor(startDir: string): { root: string; name: string } | null {
  let here = resolve(startDir);
  for (;;) {
    const manifest = readJsonObject(join(here, 'package.json'));
    if (manifest !== null) {
      const name = manifest['name'];
      return { root: here, name: typeof name === 'string' ? name : '' };
    }
    const parent = dirname(here);
    if (parent === here) return null;
    here = parent;
  }
}

interface Installed {
  readonly projectRoot: string;
  readonly nodeModules: string;
  readonly key: string;
}

/**
 * Every `node_modules` this package sits under, nearest first, with the lockfile key each one
 * would use.
 *
 * There can be more than one: a nested `a/node_modules/b/node_modules/c` is keyed from the
 * OUTERMOST project, which is the only place npm writes the hidden lockfile, while a plain
 * install is keyed from the nearest. Both are tried rather than guessed between.
 */
function nodeModulesAncestors(packageRoot: string): Installed[] {
  const found: Installed[] = [];
  let here = dirname(packageRoot);
  for (;;) {
    if (basename(here) === NODE_MODULES) {
      const projectRoot = dirname(here);
      found.push({
        projectRoot,
        nodeModules: here,
        key: relative(projectRoot, packageRoot).split(sep).join('/'),
      });
    }
    const parent = dirname(here);
    if (parent === here) return found;
    here = parent;
  }
}

/** npm's own record for this package, from the hidden lockfile, or `null` when there is none. */
function lockfileEntry(place: Installed): Record<string, unknown> | null {
  const lock = readJsonObject(join(place.nodeModules, '.package-lock.json'));
  const packages = lock?.['packages'];
  if (typeof packages !== 'object' || packages === null) return null;
  const entry = (packages as Record<string, unknown>)[place.key];
  return typeof entry === 'object' && entry !== null && !Array.isArray(entry)
    ? (entry as Record<string, unknown>)
    : null;
}

/**
 * An `npx` cache project: npm 11 records it (`_npx` in its `package.json`). The npm 10 of Node 20
 * and 22 records nothing, so there the place says it: `<cache>/_npx/<16 hex digits>`, the folder
 * npm makes for one set of specs.
 */
function isNpxProject(projectRoot: string): boolean {
  if (basename(dirname(projectRoot)) === '_npx' && /^[0-9a-f]{16}$/.test(basename(projectRoot))) return true;
  const manifest = readJsonObject(join(projectRoot, 'package.json'));
  return manifest !== null && typeof manifest['_npx'] === 'object' && manifest['_npx'] !== null;
}

/**
 * What the project that installed this package asked for, from its own `package.json`: the spec
 * npm was handed (`^1.0.0`, `file:../x.tgz`, `https://…/x.tgz`), or `null` when the project has no
 * manifest or does not name the package.
 */
function dependencySpec(projectRoot: string, name: string): string | null {
  const manifest = readJsonObject(join(projectRoot, 'package.json'));
  if (manifest === null) return null;
  for (const field of ['dependencies', 'optionalDependencies', 'devDependencies', 'peerDependencies']) {
    const table = manifest[field];
    if (typeof table !== 'object' || table === null || Array.isArray(table)) continue;
    const spec = (table as Record<string, unknown>)[name];
    if (typeof spec === 'string') return spec;
  }
  return null;
}

/** The origin npm wrote down, as one of the five words. */
function originFromEntry(entry: Record<string, unknown>, place: Installed): Install {
  const projectRoot = place.projectRoot;
  const raw = entry['resolved'];
  const recorded = typeof raw === 'string' ? raw : '';
  if (entry['link'] === true && recorded !== '') {
    // A link entry carries a bare relative path with no `file:` prefix at all (measured).
    return localInstall(resolve(projectRoot, recorded), true);
  }
  // AN http(s) ORIGIN (F21 D2, #316 J103-AY on J103-AR's probes). npm writes the same https
  // `resolved` URL for a registry install and for an explicit tarball URL, but the project that
  // asked for it says which in its own `package.json`: `"bantamkit-mcp": "^1.0.0"` against
  // `"bantamkit-mcp": "http://…/bantamkit-mcp-1.0.0.tgz"` (measured, npm 11.6.2, a loopback
  // registry). An explicit URL is refused in the reference's sentence, as an http `direct_url.json`
  // is there; a range, or a project that names no spec, is `registry`.
  if (/^https?:\/\//i.test(recorded)) {
    const name = place.key.slice(place.key.lastIndexOf(`${NODE_MODULES}/`) + NODE_MODULES.length + 1);
    const spec = dependencySpec(projectRoot, name);
    if (spec !== null && /^https?:\/\//i.test(spec)) throw neitherIndexNorPath(recorded);
    return REGISTRY();
  }
  const path = localOriginPath(recorded, projectRoot);
  if (path !== null) return localInstall(path, false);
  if (recorded === '') return REGISTRY();
  throw neitherIndexNorPath(recorded);
}

/** Every path a symlink chain passes through, starting with the one it was handed. */
function symlinkChain(start: string): string[] {
  const chain: string[] = [];
  let here = resolve(start);
  for (let step = 0; step < 40; step += 1) {
    chain.push(here);
    let target: string;
    try {
      target = readlinkSync(here);
    } catch {
      break;
    }
    here = resolve(dirname(here), target);
    if (chain.includes(here)) break;
  }
  return chain;
}

/** Does this path pass through `node_modules/<name>` — the entry npm's link would occupy? */
function passesThroughEntry(path: string, name: string): boolean {
  const parts = path.split(/[\\/]/);
  const wanted = name.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] !== NODE_MODULES) continue;
    if (wanted.every((segment, j) => parts[i + 1 + j] === segment)) return true;
  }
  return false;
}

/**
 * Is this tree being SERVED through an `npm link`, even though it does not sit in node_modules?
 *
 * MEASURED, AND IT IS THE REASON THIS FUNCTION EXISTS AT ALL. Node realpaths ESM specifiers,
 * so a linked install's `import.meta.url` names the SOURCE tree and the `node_modules` ancestor
 * is gone from it — which would make every `npm link` and every `file:` directory dependency
 * report `checkout`. `process.argv[1]` is the half Node does NOT resolve: driving the same file
 * through a `file:` dir install printed `import.meta.url = …/src/dist/index.js` beside
 * `argv[1] = …/node_modules/bantamkit-mcp/dist/index.js`. So the pair is the evidence, and both
 * halves are location — neither is server state, and both are fixed for the life of a process.
 *
 * The entry has to actually BE this tree (its realpath lands inside the package root) and it
 * has to pass through `node_modules/<this package>` (npm's link, not somebody else's): a
 * checkout keeps its own `node_modules` for devDependencies, so the bare segment proves nothing.
 */
function servedThroughNodeModules(entryPath: string, packageRoot: string, name: string): boolean {
  if (name === '') return false;
  const chain = symlinkChain(entryPath);
  const last = chain[chain.length - 1];
  if (last === undefined) return false;
  const landing = safeRealpath(last);
  if (landing === null || !isWithin(landing, packageRoot)) return false;
  return chain.some((step) => passesThroughEntry(step, name));
}

/**
 * The whole diagnosis, over a running file and the path the process was launched through.
 *
 * Taken as ARGUMENTS rather than read from the process so that every shape can be built as a
 * real `node_modules` tree with a real hidden lockfile, a real symlink and a really-absent
 * tarball, and read back through the same code the server runs. A stubbed filesystem here
 * would assert this function's own reasoning back at it, and the entire question is what npm
 * actually writes down.
 */
export function deriveInstall(runningFile: string, entryPath: string | null): Install {
  const owner = packageRootFor(dirname(resolve(runningFile)));
  // NO package.json ABOVE THE RUNNING FILE (F21 D3, #316 J103-AY on J103-AR's probes): Node 26
  // loads and runs such a build, and no installer put it there, so it is what the reference calls
  // a tree on its import path that no installer RECORD lists: a `checkout`. It was refused.
  if (owner === null) return checkoutInstall();
  const places = nodeModulesAncestors(owner.root);
  for (const place of places) {
    const entry = lockfileEntry(place);
    if (entry === null) continue;
    let origin: Install;
    try {
      origin = originFromEntry(entry, place);
    } catch (e) {
      if (!(e instanceof Undetermined)) throw e;
      throw new Undetermined(e.message, places.some((p) => isNpxProject(p.projectRoot)));
    }
    return withEnvironment(origin, places);
  }
  // Under `node_modules` with no record anywhere: the global-install shape measured above. The
  // ABSENCE is positive evidence, because the two alternatives both leave a trace — a `file:`
  // origin in the lockfile, or a symlink where the package directory should be — and an
  // installed copy that left neither came from an index.
  if (places.length > 0) {
    // A package directory that IS a symlink is npm's link, whatever the lockfile says or fails
    // to say. Reached only where the symlink survived to here — Node realpaths ESM specifiers,
    // so in practice that is `--preserve-symlinks` — and it is checked before falling back to
    // the absence-is-evidence branch, because an absence proves nothing next to a symlink.
    const linkedTarget = safeRealpath(owner.root);
    if (linkedTarget !== null && isSymlink(owner.root)) {
      return localInstall(linkedTarget, true);
    }
    return withEnvironment(REGISTRY(), places);
  }
  if (entryPath !== null && servedThroughNodeModules(entryPath, owner.root, owner.name)) {
    return localInstall(owner.root, true);
  }
  return checkoutInstall();
}

/**
 * `ephemeral` is the ENVIRONMENT and the origin is the ORIGIN — two axes, and only one word.
 *
 * The environment wins the word, because it is the half that is true whatever the origin was:
 * an `npx` cache is not updated in place at all, so what has to change is the spec on the
 * host's command line. The origin is NOT lost with it — `source` and `install_source_exists`
 * still carry it, and `install-source-missing` still fires and still names the path. Collapsing
 * the two would have thrown away exactly the fact AS-7 was filed about, since the measured
 * incident is both at once: an `npx` cache filled from a tarball that no longer exists.
 */
function withEnvironment(origin: Install, places: readonly Installed[]): Install {
  if (!places.some((place) => isNpxProject(place.projectRoot))) return origin;
  return {
    shape: 'ephemeral',
    source: origin.source,
    sourceReason: origin.source === null ? EPHEMERAL_REASON : '',
  };
}

let installOnce: { readonly install: Install | null; readonly error: Undetermined | null } | null = null;

/**
 * Which install shape is running. Importable, and NOT owned by the status path.
 *
 * DERIVED ONCE, because the bytes that were imported cannot change under a process. The footer
 * runs `degradedConditions` on every tool call and `docs/status.md` promises what that costs;
 * walking `node_modules` for a hidden lockfile is not on that list. So the SHAPE is memoised
 * and only the EXISTENCE of the recorded path is re-read — which is the half that can actually
 * change while a server is running, and the half the measured defect is about. The failure is
 * memoised too: a derivation that already failed would fail identically a second time.
 *
 * Deliberately a module-level function taking no arguments and touching no server state: the
 * `--update` flag planned as J46-29 has to be shape-aware — two of the five shapes have no
 * registry route at all — and it must be able to ask this question from the CLI, before a
 * memory store or a transport exists, without building an MCP server to do it.
 */
export function currentInstall(): Install {
  if (installOnce === null) {
    try {
      installOnce = {
        install: deriveInstall(fileURLToPath(import.meta.url), process.argv[1] ?? null),
        error: null,
      };
    } catch (e) {
      if (!(e instanceof Undetermined)) throw e;
      installOnce = { install: null, error: e };
    }
  }
  if (installOnce.install === null) {
    throw installOnce.error ?? new Undetermined('the install shape was not derived');
  }
  return installOnce.install;
}

/**
 * #316 G4 (J90-P8). The Python runtime ships a mypyc-compiled wheel and a pure one built from
 * the same `.py` files, so its `code_digest` and `build_id` cannot tell them apart and its
 * `compiled` field does: `mypyc (59 compiled, 1 interpreted)` or `none (0 compiled, 60
 * interpreted)` (the 58 generated modules and `crabpot_runtime`, as of #316 J103-AX). This runtime answers the same field in the same `<kind> (<detail>)` shape,
 * as a string rather than an `{unavailable}` object: nothing failed to be derived here, there
 * is no compiled build of a JavaScript package to report.
 */
const COMPILED_NOT_APPLICABLE = 'not applicable (the Node runtime runs JavaScript; it has no compiled build)';

const CROSS_RUNTIME =
  'assets_digest is comparable across runtimes: the asset pack is language-agnostic and ' +
  'both endpoints digest the same files, in sorted(Path) order, with the same per-file ' +
  'feed. code_digest and build_id are NOT comparable across runtimes. This endpoint ' +
  'digests dist/**/*.js and folds runtime="node" into build_id; the Python endpoint ' +
  'digests **/*.py and folds no runtime at all, so the two build_id values are domain-' +
  'separated by construction and cannot agree for any release. Compare build_id only ' +
  'between endpoints whose `runtime` agrees; across runtimes compare `version` and ' +
  '`assets_digest`.';

/** The folder of the running code: this module is `<root>/mcp/identity.js`. */
const codeRoot = (): string => dirname(dirname(fileURLToPath(import.meta.url)));

/** The tool body, in the order of the wire. */
export function buildIdentity(version: string, sdkVersion: string | Unavailable): Map<string, unknown> {
  return new Map(
    identityFields({
      runtime: 'node',
      version,
      codeRoot,
      codeSuffix: '.js',
      install: currentInstall,
      originState,
      packageKind: 'npm tarball',
      environment: [
        [
          'interpreter',
          process.execPath || {
            unavailable: 'process.execPath is empty; this process cannot name its own binary',
          },
        ],
        ['node_version', process.versions.node],
        ['v8_version', process.versions.v8],
        ['compiled', COMPILED_NOT_APPLICABLE],
        ['mcp_sdk_version', sdkVersion],
      ],
      crossRuntime: CROSS_RUNTIME,
    }),
  );
}
