/**
 * Do two memory stores hold the same facts? A read-only instrument, owning no writer.
 *
 * Ported from `runtime-py/src/bantamkit/memory/divergence.py` and compiled back to
 * `runtime-py/src/bantamkit/_generated/divergence.py` by crabpot (`tools/crabpot`) (#316, J103-K1: the owner's
 * 2026-12-11 order that the Python-only agent library is ported and generated). The Python module
 * is a shim over that code since; its four `ast` self-inspection functions and the register they
 * serve moved to `runtime-py/tests/_writer_env.py` (they inspect the Python package's own source,
 * which has no meaning on Node).
 *
 * This machine keeps the same knowledge in two stores with two layouts, and neither writer knows
 * about the other. `MemoryStore` cannot read across the gap: pointed at the native root it finds
 * 0 facts (it reads `facts/*.md` and the native store is flat), and a single native-shaped file
 * placed under `facts/` is refused on its missing `type`. So the comparison needs its own parser,
 * and this module is it: additive, read-only, and it does not touch the store's read or write.
 *
 * Shapes measured 2026-08-22 over the two live stores (64 bantamkit facts, 59 native facts plus
 * `MEMORY.md`):
 *
 *                 bantamkit                     native
 *     root        <repo>/.bantamkit/memory      ~/.claude/projects/<slug>/memory
 *     facts       facts/*.md                    flat *.md
 *     index       index.md                      MEMORY.md
 *     type        top level, 64/64              metadata.type, 57/59
 *
 * Shape is decided per file and never per directory: two native files carried a top-level `type`.
 *
 * NOT `storage/nativefact.ts`. `parseNative` (the hot index's and the native layer's reader of a
 * native fact) began as a port of this module's `parse_fact` and makes the same shape decision,
 * but it splits with `pySplit` and reads `metadata:` with its own outdent pass, where this reads
 * with `splitFactText` and the whole codec, as the store does (J103-BX). They are two functions
 * with two contracts, and the shape rule is now written in both (J103-K1 report).
 *
 * Every path is a string here; the Python shim hands back `pathlib.Path` where the Python API did
 * (owner ruling Q3b, 2026-12-11: a language difference, the string values are equal). Every input
 * path is read as `str(Path(p))` (`pyJoin`), which is what the Python module printed.
 */
import { cmpCodepoint, pyLower, pyRepr, pyStrip } from '../pysem.js';
import { readRegularText } from '../regularfile.js';
import { statSync } from '../osfs.js';
import { FactParseError, parseFrontmatter, splitFactText, tooLongFile, MAX_FACT_BYTES } from './factfile.js';
import { MEMORY_DIR_ENV, resolveProjectStore } from './layers.js';
import {
  PyOSError,
  PyUnicodeDecodeError,
  matchesMd,
  pyCwd,
  pyExists,
  pyHome,
  pyIsAbsolute,
  pyIsDir,
  pyIsFile,
  pyJoin,
  pyLexists,
  pyName,
  pyOSErrorText,
  pyParent,
  pyParents,
  pyResolve,
  pyScandirNames,
  pyScandirProbe,
  sortedPathNames,
} from './pyfs.js';
import { MemoryValidationError, refusedByStore } from './store.js';

/**
 * Both stores keep a generated roll-up beside the facts. It is derived from them and carries no
 * frontmatter, so it is not compared. MS4 measured what filtering it by NAME costs: `index` and
 * `memory` are valid fact names, a fact so named was dropped from both scans, and a store holding
 * two such facts compared CLEAN against an empty one. So these names are only CANDIDATES, and
 * IDENTITY decides: a candidate is the store's own index only if it does not parse as a fact
 * (`isGeneratedIndex`). Compared against the name lowered, as `str.lower()` lowers it.
 */
export const INDEX_CANDIDATE_NAMES: readonly string[] = ['index.md', 'memory.md'];

/**
 * Claude Code names a project directory by rewriting its absolute path: every character outside
 * `[A-Za-z0-9]` becomes `-` (measured over 26 slugs, 2026-08-22). One `-` per CODE POINT, as
 * CPython's `re.sub` counts: an astral character is one `-`, not two, so the string is walked by
 * code point (`for...of`) rather than replaced by a regex over UTF-16 units.
 */
function slugOf(path: string): string {
  let slug = '';
  for (const ch of path) slug += /^[A-Za-z0-9]$/.test(ch) ? ch : '-';
  return slug;
}

/**
 * The native root is keyed on the session's launch cwd, which no file in the repo records. The
 * default reconstructs it from the canonical checkout; anything else has to say so, and this is
 * how. It is the INSTRUMENT's knob, not the writer's.
 */
export const NATIVE_ROOT_ENV = 'BANTAMKIT_NATIVE_MEMORY';

/** One fact as it sits on disk, with the shape it was found in recorded. */
export class StoredFact {
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly body: string;
  /** `"bantamkit"` or `"native"`: which frontmatter this file carried. */
  readonly shape: string;
  readonly path: string;

  constructor(name: string, description: string, type: string, body: string, shape: string, path: string) {
    this.name = name;
    this.description = description;
    this.type = type;
    this.body = body;
    this.shape = shape;
    this.path = path;
  }
}

/** A file that claimed to be a fact and is not. Reported, never skipped silently. */
export class UnparseableFact {
  readonly path: string;
  readonly reason: string;

  constructor(path: string, reason: string) {
    this.path = path;
    this.reason = reason;
  }
}

/** One name both stores hold, disagreeing about the text under the frontmatter. */
export class BodyDiff {
  readonly name: string;
  readonly aPath: string;
  readonly bPath: string;
  /** The UTF-8 length of each body. */
  readonly aBytes: number;
  readonly bBytes: number;

  constructor(name: string, aPath: string, bPath: string, aBytes: number, bBytes: number) {
    this.name = name;
    this.aPath = aPath;
    this.bPath = bPath;
    this.aBytes = aBytes;
    this.bBytes = bBytes;
  }
}

/**
 * One name both stores hold, agreeing about the body and disagreeing about the line that gets it
 * recalled. MS2 hit four of these that the report called clean. Kept apart from `BodyDiff`
 * because the remedy is cheaper (only the recall key differs). `description` is the one other
 * field both shapes carry at the top level and the one recall matches on.
 */
export class DescriptionDiff {
  readonly name: string;
  readonly aPath: string;
  readonly bPath: string;
  readonly aDescription: string;
  readonly bDescription: string;

  constructor(name: string, aPath: string, bPath: string, aDescription: string, bDescription: string) {
    this.name = name;
    this.aPath = aPath;
    this.bPath = bPath;
    this.aDescription = aDescription;
    this.bDescription = bDescription;
  }
}

/**
 * Can this store be read at all? Three answers, not two. ABSENT means this machine is not the one
 * the real-pair tripwire is for; UNREADABLE (a file, a dangling symlink or an unlistable
 * directory where a store belongs) is a finding, and reporting it as absent would let a real
 * breakage buy itself a green skip.
 */
export const PRESENT = 'present';
export const ABSENT = 'absent';
export const UNREADABLE = 'unreadable';

/** Whether a store root can be read, and, when it cannot, which kind of cannot. */
export class StoreAvailability {
  readonly root: string;
  /** `PRESENT`, `ABSENT` or `UNREADABLE`. */
  readonly state: string;
  readonly reason: string;

  constructor(root: string, state: string, reason: string) {
    this.root = root;
    this.state = state;
    this.reason = reason;
  }

  get present(): boolean {
    return this.state === PRESENT;
  }
}

/**
 * Probe a store root without reading a single fact out of it. Separate from `readStore`, which
 * raises on a missing root: a caller that must tell "not this machine" from "broken on this
 * machine" cannot get that out of an exception it must catch to survive.
 */
export function storeAvailability(root: string): StoreAvailability {
  const r = pyJoin(root);
  let exists: boolean;
  try {
    exists = pyExists(r);
  } catch (e) {
    if (e instanceof PyOSError) return new StoreAvailability(r, UNREADABLE, `cannot stat ${r}: ${pyOSErrorText(e)}`);
    throw e;
  }
  if (!exists) {
    if (pyLexists(r)) {
      return new StoreAvailability(r, UNREADABLE, `a symlink at ${r} points at nothing -- a store was expected here`);
    }
    return new StoreAvailability(r, ABSENT, `no directory at ${r}`);
  }
  if (!pyIsDir(r)) return new StoreAvailability(r, UNREADABLE, `${r} exists but is not a directory`);
  try {
    pyScandirProbe(r);
  } catch (e) {
    if (e instanceof PyOSError) {
      return new StoreAvailability(r, UNREADABLE, `${r} is a directory that cannot be listed: ${pyOSErrorText(e)}`);
    }
    throw e;
  }
  return new StoreAvailability(r, PRESENT, '');
}

/**
 * The five ways two stores can disagree, named separately, because the remedies differ: copy
 * A->B, copy B->A, resolve the body by hand, reconcile the recall key, and go look at the file.
 */
export class DivergenceReport {
  readonly aRoot: string;
  readonly bRoot: string;
  readonly aCount: number;
  readonly bCount: number;
  readonly onlyInA: string[];
  readonly onlyInB: string[];
  readonly bodyDiffers: BodyDiff[];
  readonly descriptionDiffers: DescriptionDiff[];
  readonly unparseable: UnparseableFact[];

  constructor(
    aRoot: string,
    bRoot: string,
    aCount: number,
    bCount: number,
    onlyInA: string[] = [],
    onlyInB: string[] = [],
    bodyDiffers: BodyDiff[] = [],
    descriptionDiffers: DescriptionDiff[] = [],
    unparseable: UnparseableFact[] = [],
  ) {
    this.aRoot = aRoot;
    this.bRoot = bRoot;
    this.aCount = aCount;
    this.bCount = bCount;
    this.onlyInA = onlyInA;
    this.onlyInB = onlyInB;
    this.bodyDiffers = bodyDiffers;
    this.descriptionDiffers = descriptionDiffers;
    this.unparseable = unparseable;
  }

  get clean(): boolean {
    return (
      this.onlyInA.length === 0 &&
      this.onlyInB.length === 0 &&
      this.bodyDiffers.length === 0 &&
      this.descriptionDiffers.length === 0 &&
      this.unparseable.length === 0
    );
  }

  summary(): string {
    return (
      `A ${this.aRoot} (${this.aCount} facts) vs B ${this.bRoot} ` +
      `(${this.bCount} facts): only_in_a=${this.onlyInA.length} ` +
      `only_in_b=${this.onlyInB.length} body_differs=${this.bodyDiffers.length} ` +
      `description_differs=${this.descriptionDiffers.length} ` +
      `unparseable=${this.unparseable.length} clean=${this.clean ? 'True' : 'False'}`
    );
  }

  /**
   * Every diverging fact BY NAME, with the path to each side of it. The counts are the headline
   * and the names are the body, and every name is printed: there is no elision at N, because the
   * one line that got elided is the one nobody goes and looks up. A description is quoted as
   * Python's `repr` quotes it (`pyRepr`).
   */
  explain(): string {
    const lines = [this.summary(), `  A = ${this.aRoot}`, `  B = ${this.bRoot}`];
    if (this.clean) {
      lines.push('  no divergence.');
      return lines.join('\n');
    }
    if (this.onlyInA.length > 0) {
      lines.push(`  only in A (${this.onlyInA.length}) -- B is owed a copy:`);
      for (const name of this.onlyInA) lines.push(`    ${name}`);
    }
    if (this.onlyInB.length > 0) {
      lines.push(`  only in B (${this.onlyInB.length}) -- A is owed a copy:`);
      for (const name of this.onlyInB) lines.push(`    ${name}`);
    }
    if (this.bodyDiffers.length > 0) {
      lines.push(
        `  body differs (${this.bodyDiffers.length}) -- resolve by hand, never by ` +
          'mtime; recall() rewrites the stamps:',
      );
      for (const d of this.bodyDiffers) {
        lines.push(`    ${d.name}  (${d.aBytes} B vs ${d.bBytes} B)`);
        lines.push(`      A: ${d.aPath}`);
        lines.push(`      B: ${d.bPath}`);
      }
    }
    if (this.descriptionDiffers.length > 0) {
      lines.push(`  description differs (${this.descriptionDiffers.length}) -- same body, different recall key:`);
      for (const d of this.descriptionDiffers) {
        lines.push(`    ${d.name}`);
        lines.push(`      A: ${pyRepr(d.aDescription)}`);
        lines.push(`      B: ${pyRepr(d.bDescription)}`);
      }
    }
    if (this.unparseable.length > 0) {
      lines.push(`  unparseable (${this.unparseable.length}) -- go look at the file:`);
      for (const u of this.unparseable) {
        lines.push(`    ${u.path}`);
        lines.push(`      ${u.reason}`);
      }
    }
    return lines.join('\n');
  }
}

// ---- roots ----

/**
 * The main checkout, even when called from one of its worktrees. A linked worktree's `.git` is a
 * FILE reading `gitdir: <main>/.git/worktrees/<n>`; following that pointer here keeps the module
 * free of a `git` subprocess. A `.git` file that cannot be read raises (`OSError`, or CPython's
 * `UnicodeDecodeError`), as the Python module did.
 */
function canonicalRepoRoot(start?: string | null): string {
  const base = pyResolve(start === undefined || start === null ? pyCwd() : start);
  for (const directory of [base, ...pyParents(base)]) {
    const marker = pyJoin(directory, '.git');
    if (pyIsDir(marker)) return directory;
    if (pyIsFile(marker)) {
      const text = pyStrip(readRegularText(marker, MAX_FACT_BYTES));
      if (!text.startsWith('gitdir:')) return directory;
      let gitdir = pyJoin(pyStrip(text.slice(text.indexOf(':') + 1)));
      if (!pyIsAbsolute(gitdir)) gitdir = pyResolve(pyJoin(directory, gitdir));
      for (const parent of [gitdir, ...pyParents(gitdir)]) {
        if (pyName(parent) === '.git') return pyParent(parent);
      }
      return directory;
    }
  }
  return base;
}

/**
 * `<repo>/.bantamkit/memory`, anchored on the repo: never hardcoded, never guessed.
 *
 * The repo's own store wins whenever it exists; the writer's ancestor walk is the fallback for a
 * checkout with no `.git` marker. A PIN OUTRANKS BOTH, and whether one is set is the WRITER's
 * answer (`resolveProjectStore`'s `origin === 'pin'`), never this module's own reading of the
 * environment: a second copy of the writer's precedence is the false green MS4 measured.
 *
 * Raises `MemoryValidationError`, from the writer, when a pin is set and unusable. Callers that
 * must survive it use `bantamkitStoreAvailability`.
 */
export function bantamkitStoreRoot(start?: string | null): string {
  const binding = resolveProjectStore(start);
  if (binding.origin === 'pin') return binding.path;
  const anchored = pyJoin(canonicalRepoRoot(start), '.bantamkit', 'memory');
  if (pyIsDir(anchored)) return anchored;
  // `binding.path` for a walk binding is what the ancestor walk returns; "designated" is its way of
  // saying the walk found nothing anywhere up the tree.
  if (binding.state !== 'designated') return binding.path;
  return anchored;
}

/**
 * `storeAvailability` for the bantamkit store, with the pin's raise folded in: a typo'd pin is a
 * finding (UNREADABLE), not an absence.
 */
export function bantamkitStoreAvailability(start?: string | null): StoreAvailability {
  let root: string;
  try {
    root = bantamkitStoreRoot(start);
  } catch (e) {
    if (e instanceof MemoryValidationError) {
      const raw = process.env[MEMORY_DIR_ENV] ?? '';
      return new StoreAvailability(
        raw === '' ? "<the writer's store>" : raw,
        UNREADABLE,
        `the store the writer is bound to cannot be resolved: ${e.message}`,
      );
    }
    throw e;
  }
  return storeAvailability(root);
}

/**
 * `~/.claude/projects/<slug>/memory`, from the canonical checkout or `NATIVE_ROOT_ENV`. The slug
 * encodes the session's launch cwd, which the repo does not record, so this is a good default and
 * not a derivation.
 */
export function nativeStoreRoot(start?: string | null): string {
  const override = process.env[NATIVE_ROOT_ENV] ?? '';
  if (override !== '') return pyJoin(override);
  const slug = slugOf(canonicalRepoRoot(start));
  return pyJoin(pyHome(), '.claude', 'projects', slug, 'memory');
}

// ---- parsing ----

/**
 * Read one fact file, deciding its shape from its own frontmatter.
 *
 * Raises `MemoryValidationError` for a file that is not what it claims to be; `readStore` turns
 * that into a reported row. Split and read as the store does (J103-BX): `splitFactText`, then the
 * codec. A refusal of the codec's own (`FactParseError`) is the file's finding; anything else the
 * codec raises (a timestamp no calendar holds, `YamlConstructError`) is not caught, as the Python
 * module did not catch it.
 */
export function parseFact(path: string): StoredFact {
  const p = pyJoin(path);
  let bytes = 0;
  try {
    bytes = statSync(p).size;
  } catch {
    /* the read below says why */
  }
  const long = tooLongFile(bytes);
  if (long !== null) throw refusedByStore(`malformed fact file ${p}: ${long}`);
  let text: string;
  try {
    text = readRegularText(p);
  } catch (e) {
    // `str(e)`: CPython's own text for an `OSError` (`pyOSErrorText`), the decoder's for the other.
    if (e instanceof PyOSError) throw refusedByStore(`unreadable fact file ${p}: ${pyOSErrorText(e)}`);
    if (e instanceof PyUnicodeDecodeError) throw refusedByStore(`unreadable fact file ${p}: ${e.message}`);
    throw e;
  }
  const parts = splitFactText(text);
  if (parts.length !== 3) throw refusedByStore(`malformed fact file ${p}: no frontmatter fences`);
  const head = parts[0]!;
  const front = parts[1]!;
  const body = parts[2]!;
  if (pyStrip(head) !== '') {
    throw refusedByStore(`malformed fact file ${p}: frontmatter is not at the top of the file`);
  }
  let meta: Record<string, unknown>;
  try {
    // `parseFrontmatter`, the store's own read: on Python the adapter row is the codec behind the
    // package's text-keyed read cache (J86-5), which the module read through before the port.
    meta = parseFrontmatter(front) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof FactParseError) throw refusedByStore(`malformed fact file ${p}: ${e.message}`);
    // The Python adapter answers an empty frontmatter with the store's sentence instead of `{}`.
    if (e instanceof Error && e.message === 'frontmatter is not a mapping') {
      throw refusedByStore(`malformed fact file ${p}: frontmatter is not a mapping`);
    }
    throw e;
  }
  // An empty answer (`''`, a comment-only frontmatter) is `None` to the Python API.
  if (Object.keys(meta).length === 0) {
    throw refusedByStore(`malformed fact file ${p}: frontmatter is not a mapping`);
  }
  const name = meta['name'];
  if (typeof name !== 'string' || pyStrip(name) === '') {
    throw refusedByStore(`malformed fact file ${p}: no usable 'name'`);
  }
  // Shape is read off the file, not off the directory it was found in. A top-level `type` wins if
  // a file carries both, because that is the shape `MemoryStore` would itself honour.
  const md = meta['metadata'];
  const metadata: Record<string, unknown> =
    md !== null && typeof md === 'object' && Object.getPrototypeOf(md) === Object.prototype
      ? (md as Record<string, unknown>)
      : {};
  const top = meta['type'];
  const nested = metadata['type'];
  let shape: string;
  let type: string;
  if (typeof top === 'string') {
    shape = 'bantamkit';
    type = top;
  } else if (typeof nested === 'string') {
    shape = 'native';
    type = nested;
  } else {
    throw refusedByStore(
      `malformed fact file ${p}: no 'type' at the top level and none under ` +
        `'metadata:' — this file matches neither store's shape`,
    );
  }
  const description = meta['description'];
  // The body is stripped as `MemoryStore` strips it, so a fact copied through that writer compares
  // equal to the one it was copied from.
  return new StoredFact(
    pyStrip(name),
    typeof description === 'string' ? description : '',
    type,
    pyStrip(body),
    shape,
    p,
  );
}

/**
 * `Path.glob("*.md")` as CPython 3.12 runs it over ONE directory: nothing when it is not a
 * directory (a stat that fails other than "nothing there" raises, as `Path.is_dir()` does), nothing
 * when it cannot be listed (pathlib swallows that `OSError`), and otherwise every entry whose
 * name matches, dot-files and directories included, case-sensitively off Windows (`matchesMd`).
 * Sorted as `Path`s sort (`sortedPathNames`).
 */
function globMd(directory: string): string[] {
  if (!pyIsDir(directory)) return [];
  let names: string[];
  try {
    names = pyScandirNames(directory);
  } catch (e) {
    if (e instanceof PyOSError) return [];
    throw e;
  }
  return sortedPathNames(names.filter((n) => matchesMd(n))).map((n) => pyJoin(directory, n));
}

/**
 * Every candidate fact file in a store, in both layouts. `archive/` is excluded by construction
 * (only the root and `facts/` are read): it is where `compact()` moves a fact, and counting it
 * would put every archived fact in `only_in_*`. Flat files come first, so a name held in both
 * layouts keeps the flat copy and reports the nested one. Nothing under `facts/` is filtered:
 * neither store puts its roll-up there.
 */
function factFiles(root: string): string[] {
  const flat = globMd(root).filter(
    (p) => !INDEX_CANDIDATE_NAMES.includes(pyLower(pyName(p))) || !isGeneratedIndex(p),
  );
  return [...flat, ...globMd(pyJoin(root, 'facts'))];
}

/**
 * Is this the store's own roll-up, or a fact that happens to be called `index`? Decided by reading
 * the file: neither live index carries frontmatter, a fact so named does. On a case-insensitive
 * filesystem a native fact named `memory` and the native index `MEMORY.md` are the same path, and
 * only the contents can separate them. The residue: a CORRUPT fact named `index` or `memory` is
 * dropped here rather than reported unparseable.
 */
function isGeneratedIndex(path: string): boolean {
  try {
    parseFact(path);
  } catch (e) {
    if (e instanceof MemoryValidationError) return true;
    throw e;
  }
  return false;
}

/**
 * Every fact in a store, plus every file that looked like one and was not. A store that cannot be
 * OPENED still raises: an empty result and a missing directory are opposite facts.
 */
export function readStore(root: string): [StoredFact[], UnparseableFact[]] {
  const r = pyJoin(root);
  if (!pyIsDir(r)) throw refusedByStore(`memory store directory does not exist: ${r}`);
  const facts = new Map<string, StoredFact>();
  const unparseable: UnparseableFact[] = [];
  for (const path of factFiles(r)) {
    let fact: StoredFact;
    try {
      fact = parseFact(path);
    } catch (e) {
      // One unreadable file must not cost the others.
      if (e instanceof MemoryValidationError) {
        unparseable.push(new UnparseableFact(path, e.message));
        continue;
      }
      throw e;
    }
    const held = facts.get(fact.name);
    if (held !== undefined) {
      unparseable.push(
        new UnparseableFact(path, `duplicate fact name '${fact.name}' inside one store; already read from ${held.path}`),
      );
      continue;
    }
    facts.set(fact.name, fact);
  }
  const names = [...facts.keys()].sort(cmpCodepoint);
  return [names.map((n) => facts.get(n)!), unparseable];
}

// ---- comparison ----

/**
 * Compare two stores by fact NAME, then by BODY and description. With no stores named, the real
 * two (`bantamkitStoreRoot(start)` and `nativeStoreRoot(start)`).
 *
 * Deliberately not compared: `last_recalled`, `created` and the file mtime (they record who READ
 * a fact), and the frontmatter beyond the name and the description (the two shapes disagree about
 * the rest by construction). Descriptions are compared stripped: one writer hard-wraps the YAML
 * scalar and the other does not.
 */
export function compareStores(a?: string | null, b?: string | null, start?: string | null): DivergenceReport {
  const aRoot = a === undefined || a === null ? bantamkitStoreRoot(start) : pyJoin(a);
  const bRoot = b === undefined || b === null ? nativeStoreRoot(start) : pyJoin(b);
  const [aFacts, aBad] = readStore(aRoot);
  const [bFacts, bBad] = readStore(bRoot);
  const aByName = new Map<string, StoredFact>();
  for (const f of aFacts) aByName.set(f.name, f);
  const bByName = new Map<string, StoredFact>();
  for (const f of bFacts) bByName.set(f.name, f);

  const bodyDiffers: BodyDiff[] = [];
  const descriptionDiffers: DescriptionDiff[] = [];
  const shared = [...aByName.keys()].filter((n) => bByName.has(n)).sort(cmpCodepoint);
  for (const name of shared) {
    const left = aByName.get(name)!;
    const right = bByName.get(name)!;
    if (left.body !== right.body) {
      bodyDiffers.push(
        new BodyDiff(name, left.path, right.path, Buffer.byteLength(left.body, 'utf8'), Buffer.byteLength(right.body, 'utf8')),
      );
    }
    const leftDescription = pyStrip(left.description);
    const rightDescription = pyStrip(right.description);
    if (leftDescription !== rightDescription) {
      descriptionDiffers.push(new DescriptionDiff(name, left.path, right.path, leftDescription, rightDescription));
    }
  }
  return new DivergenceReport(
    aRoot,
    bRoot,
    aFacts.length,
    bFacts.length,
    [...aByName.keys()].filter((n) => !bByName.has(n)).sort(cmpCodepoint),
    [...bByName.keys()].filter((n) => !aByName.has(n)).sort(cmpCodepoint),
    bodyDiffers,
    descriptionDiffers,
    [...aBad, ...bBad],
  );
}
