/**
 * What `build_identity` says, written once for both runtimes. Compiled to
 * `runtime-py/src/bantamkit/_generated/identitycore.py`; the edges are `identity.ts` on Node and
 * `bantamkit/_mcp_identity.py` on Python.
 *
 * Here: the walk over a tree and its order, the digest, the shapes of an install, the order of the
 * fields, `build_id`, and every sentence both runtimes say. What a runtime forces is handed in by
 * its edge as an `IdentityHost`: where the package's own files are and which of them are code, how
 * an installer records where a package came from (npm's hidden lockfile and links there,
 * `direct_url.json` there), and the versions of the interpreter and the SDK.
 *
 * `build_id` is refused when one of its inputs could not be derived (`RB-P84`): a partial identity
 * would agree with every other build that lost the same input.
 */
import { createHash } from 'node:crypto';
import { sep } from 'node:path';

import { AssetNotFound, assetsRoot } from '../assets.js';
import { asPyOSError, pyJoin, pyOSErrorText, sortedPathParts } from '../memory/pyfs.js';
import { readFileSync, statSync } from '../osfs.js';
import { directoryEntries, pathBytes } from './identityseams.js';

export const SERVER_NAME = 'bantamkit';

/**
 * A build fact that could not be derived, carrying why. Never becomes a value: `bantamkit_status`
 * and `--update` tell "this install could not be classified" from a real fault by this class.
 *
 * `inNpxCache` (#316 J103-AY, J103-AR (3e)): whether the install whose origin could not be read
 * sits in an `npx` cache, which npm records (`_npx`) without the origin. `--install` needs only
 * that: outside one it writes this build's own command; inside one it refuses, since the kept
 * install it would make is not this build (J103-AR (3c)). Python never sets it.
 */
export class Undetermined extends Error {
  constructor(
    message: string,
    readonly inNpxCache: boolean = false,
  ) {
    super(message);
  }
}

/**
 * The shape an underivable fact takes on the wire (`RB-P51`). A sentinel string (`""`, `"unknown"`)
 * would sit in a field typed as a path or a digest and be read as one. An object cannot: every
 * derivable field is a string, an integer or a boolean.
 */
export interface Unavailable {
  readonly unavailable: string;
}

function unavailable(reason: string): Unavailable {
  return { unavailable: reason };
}

// ------------------------------------------------------------------------------- the digest

export interface TreeDigest {
  readonly digest: string;
  readonly files: number;
}

/** A tree's digest and the folder it was taken of. */
interface Fingerprint {
  readonly digest: string;
  readonly files: number;
  readonly root: string;
}

/**
 * Whether a path is part of what was SHIPPED: every file but the bytecode caches an interpreter
 * leaves. The asset pack holds `.py` fixtures, which `pip install` compiles into `__pycache__`, and
 * the digest of the installed pack then differed from the npm pack of the same content (0.27.0: 98
 * files against 87). `cross_runtime` tells a caller to compare `assets_digest`, so the rule holds on
 * both runtimes, though only one of them makes the folder. The path is relative to the root: a pack
 * below a folder of that name is read, not emptied.
 */
export function notBytecodeCache(parts: string[]): boolean {
  return !parts.includes('__pycache__');
}

/** The entries of a directory; one the process may not list has none, as `Path.rglob` answers. */
function listing(directory: string): [string, string][] {
  try {
    return directoryEntries(directory);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM') return [];
    throw e;
  }
}

/** `path` is there, seen through links, and is a regular file. */
function leadsToFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** `pyJoin(root)` with a separator behind it: what the path of an entry starts with. */
function prefixOf(root: string): string {
  const path = pyJoin(root);
  return path.endsWith(sep) ? path : path + sep;
}

function descend(
  here: string,
  above: string[],
  keep: (parts: string[]) => boolean,
  found: string[][],
): void {
  for (const [name, kind] of listing(here)) {
    const parts = [...above, name];
    if (!keep(parts)) continue;
    if (kind === 'dir') {
      descend(here + name + sep, parts, keep, found);
    } else if (kind === 'file' || (kind === 'link' && leadsToFile(here + name))) {
      found.push(parts);
    }
  }
}

/**
 * Every file under `root` as its path components, in `sorted(Path)` order. A link to a file is
 * listed; a linked directory is not entered; a link to nothing is not a file. A root that is not a
 * directory has no files. `keep` is asked for directories too: one it refuses is not entered.
 */
function walkFiles(root: string, keep: (parts: string[]) => boolean): string[][] {
  const found: string[][] = [];
  if (isDirectory(root)) descend(prefixOf(root), [], keep, found);
  return sortedPathParts(found);
}

/**
 * sha256 over (relative path, size, bytes) of every file. The path is folded in so that a move is
 * another build, the size so that a concatenation cannot be cut into the same stream; the root is
 * not, so one build at two places has one digest. The separator is `/` on every system.
 */
function digestOf(root: string, files: string[][]): string {
  const running = createHash('sha256');
  const prefix = prefixOf(root);
  for (const parts of files) {
    const payload = readFileSync(prefix + parts.join(sep));
    running.update(pathBytes(parts.join('/')));
    running.update(`\0${payload.length}\0`);
    running.update(payload);
  }
  return `sha256:${running.digest('hex')}`;
}

/** The digest of the files under `root` that `keep` accepts (`walkFiles`), and their number. */
export function treeDigest(root: string, keep: (parts: string[]) => boolean = () => true): TreeDigest {
  const files = walkFiles(root, keep);
  return { digest: digestOf(root, files), files: files.length };
}

/** The number of files in the pack as shipped: what `--assets-root` prints. */
export function packFileCount(root: string): number {
  return walkFiles(root, notBytecodeCache).length;
}

/**
 * The digest of the code that is running: the files under the package's own folder that end in
 * `suffix`. Not `assets/`: a wheel has the pack inside the package and a checkout beside it, the
 * pack holds `.py` files, and one build in two places must have one digest. The pack is counted
 * once, under `assets_digest`.
 */
function codeFingerprint(root: string, suffix: string): Fingerprint {
  const files = walkFiles(root, (parts) => notBytecodeCache(parts) && parts[0] !== 'assets').filter(
    (parts) => parts[parts.length - 1]!.endsWith(suffix),
  );
  // A digest over nothing is a constant, and two servers that both computed one would agree.
  if (files.length === 0) throw new Undetermined(`no ${suffix} source found under ${root}`);
  try {
    return { digest: digestOf(root, files), files: files.length, root };
  } catch (e) {
    throw new Undetermined(`unreadable source under ${root}: ${pyOSErrorText(asPyOSError(e, root))}`);
  }
}

/**
 * The digest of the asset pack this build would load: every file, not only those a loader knows.
 * `contracts/default.yaml` is the reason: it was the one asset that differed between two live builds
 * while no surface showed it (`RB-P84`).
 */
function assetsFingerprint(): Fingerprint {
  let root: string;
  try {
    root = assetsRoot();
  } catch (e) {
    if (e instanceof AssetNotFound) {
      throw new Undetermined(`assets_root() could not resolve a pack: ${e.message}`);
    }
    throw e;
  }
  const files = walkFiles(root, notBytecodeCache);
  if (files.length === 0) throw new Undetermined(`asset pack at ${root} contains no files`);
  try {
    return { digest: digestOf(root, files), files: files.length, root };
  } catch (e) {
    throw new Undetermined(`unreadable asset under ${root}: ${pyOSErrorText(asPyOSError(e, root))}`);
  }
}

// ------------------------------------------------------------------------------ the install

/**
 * The closed vocabulary. It answers one question: what would updating this install mean?
 *
 *   registry     came from a package index. Reinstall by name.
 *   local-file   copied from a path on THIS machine, an archive or a directory. The path is
 *                recorded and may be gone.
 *   linked       a directory on this machine is still the source being read. Update that tree.
 *   checkout     no installer recorded this tree at all. Git.
 *   ephemeral    a temporary environment discarded after the run. Nothing to update.
 *
 * Only Node answers `ephemeral`: npm marks an `npx` cache in its `package.json`, while a `pipx run`
 * or `uvx` environment is known only by the name of its folder, and a guess is not given here.
 *
 * The shape is location, never identity: one build installed two ways is one build, so it stays out
 * of `build_id`. No shape needs the network; `--update` alone asks a registry.
 */
export const INSTALL_SHAPES = ['registry', 'local-file', 'linked', 'checkout', 'ephemeral'] as const;

/**
 * Where the running code came from. `source` is `null` for a shape that HAS no origin path, and
 * `sourceReason` says so. An install that could not be classified is an `Undetermined`, never a
 * sixth word.
 */
export interface Install {
  readonly shape: string;
  readonly source: string | null;
  readonly sourceReason: string;
}

/** `records` says what this runtime's installer writes for an origin that is no index. */
export function registryInstall(records: string): Install {
  return {
    shape: 'registry',
    source: null,
    sourceReason:
      `a registry install records no origin path on this machine: ${records}, and this ` +
      'install has none. Reinstall by name to move it.',
  };
}

export function checkoutInstall(): Install {
  return {
    shape: 'checkout',
    source: null,
    sourceReason:
      'no installer recorded this tree, so there is no origin path to check — the source IS ' +
      '`package_path`, and it is updated where it was cloned.',
  };
}

/** An origin on this machine: `linked` when its tree is read in place, else a copy of `source`. */
export function localInstall(source: string, linked: boolean): Install {
  return { shape: linked ? 'linked' : 'local-file', source, sourceReason: '' };
}

/** The refusal of a recorded origin that is neither an index nor a path here: git, or a URL. */
export function neitherIndexNorPath(recorded: string): Undetermined {
  return new Undetermined(
    `this install records its origin as ${recorded || 'an empty URL'}, which is neither a package ` +
      `index nor a path on this machine, so its shape is not one of ${INSTALL_SHAPES.join(', ')}. ` +
      'A git or http origin is updated by reinstalling from that same URL.',
  );
}

/** Whether a recorded origin is still on disk; `present` is `null` when that could not be checked. */
export interface OriginState {
  readonly present: boolean | null;
  readonly reason: string;
}

/** An origin that could not be looked at: not the same as one that is gone. `why` is the OS's. */
export function uncheckedOrigin(why: string): OriginState {
  return { present: null, reason: `the recorded origin path could not be checked: ${why}` };
}

/**
 * The errnos that mean "not there" and not "could not look": those `Path.exists()` ignores, and a name no file can
 * have. Any other is a check that did not happen, and `false` for one would report a deleted origin where the truth
 * is a folder nobody may read.
 */
const NOT_THERE = ['ENOENT', 'ENOTDIR', 'EBADF', 'ELOOP', 'EINVAL', 'ENAMETOOLONG'];

/** Is the recorded origin still on disk? `present: null` when that could not be looked at. */
export function originState(path: string): OriginState {
  try {
    statSync(path);
    return { present: true, reason: '' };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === undefined) throw e;
    if (NOT_THERE.includes(code)) return { present: false, reason: '' };
    return uncheckedOrigin(pyOSErrorText(asPyOSError(e, path)));
  }
}

// ----------------------------------------------------------------------------- the identity

/** What a runtime alone knows. */
export interface IdentityHost {
  /** Folded into `build_id` as its first field when it is not `null`; Python has no such field. */
  readonly runtime: string | null;
  readonly version: string;
  /** The folder of the running package's code. Throws `Undetermined`. */
  readonly codeRoot: () => string;
  readonly codeSuffix: string;
  /** Throws `Undetermined`. */
  readonly install: () => Install;
  readonly originState: (path: string) => OriginState;
  /** What an installed package is called: `npm tarball`, `wheel`. */
  readonly packageKind: string;
  /** The interpreter, its versions, `compiled` and the SDK's version, in the order they are told. */
  readonly environment: [string, unknown][];
  readonly crossRuntime: string | null;
}

/** `sha256(json.dumps(inputs, sort_keys=True, separators=(",", ":")))`. */
export function buildIdFor(inputs: Record<string, string>): string {
  const members = Object.keys(inputs)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${JSON.stringify(inputs[key])}`);
  return `sha256:${createHash('sha256').update(`{${members.join(',')}}`, 'utf8').digest('hex')}`;
}

function gitCommitRefusal(packageKind: string): string {
  return (
    `refused, not missing. An installed ${packageKind} carries no repository at all, and ` +
    "reading a checkout's HEAD would describe the TREE rather than the bytes that " +
    'were imported — an edited working copy serves different code under an unchanged ' +
    'sha, which is precisely the confusion RB-P84 filed. A commit reported that way ' +
    'would be a value that is sometimes a lie; `code_digest` is derived from the ' +
    'bytes themselves and cannot be.'
  );
}

/** The three fields `<name>_digest`, `<name>_files` and `at`, or the one reason for all three. */
function fingerprintFields(name: string, at: string, take: () => Fingerprint): [string, unknown][] {
  try {
    const found = take();
    return [
      [`${name}_digest`, found.digest],
      [`${name}_files`, found.files],
      [at, found.root],
    ];
  } catch (e) {
    if (!(e instanceof Undetermined)) throw e;
    const reason = e.message;
    return [`${name}_digest`, `${name}_files`, at].map((field) => [field, unavailable(reason)]);
  }
}

function installFields(host: IdentityHost): [string, unknown][] {
  let install: Install;
  try {
    install = host.install();
  } catch (e) {
    if (!(e instanceof Undetermined)) throw e;
    const reason = e.message;
    return ['install_shape', 'install_source', 'install_source_exists'].map((field) => [
      field,
      unavailable(reason),
    ]);
  }
  if (install.source === null) {
    const nothing = `a ${install.shape} install records no origin path, so there is nothing here to check for.`;
    return [
      ['install_shape', install.shape],
      ['install_source', unavailable(install.sourceReason)],
      ['install_source_exists', unavailable(nothing)],
    ];
  }
  const origin = host.originState(install.source);
  return [
    ['install_shape', install.shape],
    ['install_source', install.source],
    ['install_source_exists', origin.present === null ? unavailable(origin.reason) : origin.present],
  ];
}

/** The identity of the inputs, or why there is none: every input has to be there. */
function buildId(inputs: [string, unknown][]): string | Unavailable {
  const known: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, value] of inputs) {
    if (typeof value === 'string') known[name] = value;
    else missing.push(name);
  }
  if (missing.length === 0) return buildIdFor(known);
  const names = inputs.map(([name]) => name);
  return unavailable(
    `computed from ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}; could ` +
      `not derive ${missing.sort().join(', ')}. A build_id short of an input would agree ` +
      'with every other build that lost the same input, so none is reported.',
  );
}

/**
 * The fields of the answer, in the order of the wire: what this build is, where it lives, what is
 * refused, the environment, the identity.
 *
 * `build_id` is computed from content alone. The paths, the install and the interpreter are
 * reported because a person acts on them, and stay out of it: one build at two paths is one build.
 */
export function identityFields(host: IdentityHost): [string, unknown][] {
  const named: [string, unknown][] = [
    ['server_name', SERVER_NAME],
    ['version', host.version],
  ];
  if (host.runtime !== null) named.unshift(['runtime', host.runtime]);
  const code = fingerprintFields('code', 'package_path', () =>
    codeFingerprint(host.codeRoot(), host.codeSuffix),
  );
  const pack = fingerprintFields('assets', 'assets_root', assetsFingerprint);
  const fields: [string, unknown][] = [
    ...named,
    ...code,
    ...pack,
    // Whether the operator or the package chose the pack: a boolean, never taken for a missing one.
    ['assets_root_from_env', Boolean(process.env.BANTAMKIT_ASSETS)],
    ...installFields(host),
    ['git_commit', unavailable(gitCommitRefusal(host.packageKind))],
    ...host.environment,
    ['build_id', buildId([...named, code[0]!, pack[0]!])],
  ];
  if (host.crossRuntime !== null) fields.push(['cross_runtime', host.crossRuntime]);
  const refused = fields.filter(([, value]) => isUnavailable(value)).map(([name]) => name);
  return [...fields, ['unavailable', refused.sort()]];
}

function isUnavailable(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, 'unavailable');
}
