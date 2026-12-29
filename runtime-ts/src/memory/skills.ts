/**
 * bantamkit's own learned skills as a read-only recall layer, tagged `[skill]` (#206, X8).
 * Port of the hand-written `runtime-py/src/bantamkit/memory/skills.py`, whose docstring is the
 * contract (roots, what is left out silently and what is named, read-only, no hot index). Since
 * #316 G6 (J94-6) the Python is generated from this file (`_generated/skills.py`, the shim
 * `memory/skills.py`); `tools/conformance/suites/skill-layer.mjs` compares the two.
 */
import * as fs from '../osfs.js';

import { BantamError } from '../errors.js';
import { cmpCodepoint, pyStrip } from '../pysem.js';
import { isSkillFileError, parseSkill, readState, validate } from '../lazymodules.js';
import { frame } from '../replynative.js';
import { tokenizeLabel } from '../skilllabel.js';
import { SKILL_FILE, skillsRoot } from '../skillpaths.js';
import { DUPLICATE } from '../storage/hotindex.js';
import { MAX_FACT_BYTES, type Fact } from './factfile.js';
import { asPyOSError, pyDecodeUtf8, pyHome, pyIsFile, pyJoin, pyName, pyParent, pyRealpath } from './pyfs.js';
import { poolOf, type Pool, type SkippedFact } from './store.js';
import { oneLine } from '../textutil.js';

/** The label the layer's hits carry: `[skill] [name] (skill) description`. */
export const SKILL_LAYER = 'skill';
/** The type every skill fact carries; absent from `W_TYPE`, so it weighs `W_TYPE_OTHER`. */
export const SKILL_TYPE = 'skill';
/** The metadata key whose comma-separated value is the fact's `keywords` (R9). */
export const KEYWORDS_KEY = 'bantamkit-keywords';
/** #301: the metadata key whose `|`-separated value is the skill's trigger phrases. */
export const TRIGGERS_KEY = 'bantamkit-triggers';
/**
 * #301: the switch for firing on one, read with the `BANTAMKIT_SKILL_AUTO` parse. The reference
 * names both in `skillinstall`; see the note above `TRIGGERS_KEY` there for why this port does not.
 */
export const TRIGGERS_ENV = 'BANTAMKIT_SKILL_TRIGGERS';
/** #301: the most trigger phrases a skill has; the miner writes no more, and no more are read. */
export const TRIGGERS_TOP = 5;
/** Set by the #301 ship-bar measurement (plan Task 8): true iff precision@inject passed. */
export const TRIGGERS_DEFAULT = false;
const ON: ReadonlySet<string> = new Set(['on', '1', 'true', 'yes']);

// What `skillfile`'s temp naming calls a directory it is building or has set aside: `<name>.tmp-<pid>-<n>`
// or `<name>.old-<pid>-<n>`, `<name>` any one or more characters (line terminators included).
// Spelled as tests on the last two `-` parts, not as `/^[\s\S]+\.(?:tmp|old)-[0-9]+-[0-9]+$/` (#316
// G6, J94-6: crabpot refuses `[\s\S]`, as J90-3's three were spelled): a digit run holds no `-`, so
// the two runs are the parts after the last two `-`, and what is before them ends `.tmp` or `.old`
// after at least one character. The same answer on Node over 300,000 seeded names.
const DIGITS = /^[0-9]+$/;
function notASkillDir(n: string): boolean {
  const parts = n.split('-');
  const k = parts.length;
  if (k < 3 || !DIGITS.test(parts[k - 1]!) || !DIGITS.test(parts[k - 2]!)) return false;
  const head = parts.slice(0, k - 2).join('-');
  return head.length > 4 && (head.endsWith('.tmp') || head.endsWith('.old'));
}
const EMPTY: ReadonlySet<string> = new Set();

/** One pool walk's offered skills, in listing order, and each one's trigger phrases (#302). */
export type Offer = readonly [Fact[], ReadonlyMap<string, string[][]>];

/** The layer's roots for a project store: its `.bantamkit/skills`, then the user's. */
export function skillRoots(projectStore: string, home: string): string[] {
  const roots: string[] = [];
  const parent = pyParent(projectStore);
  if (pyName(parent) === '.bantamkit') roots.push(pyJoin(parent, 'skills'));
  const user = skillsRoot(home);
  if (!roots.some((r) => same(user, r))) roots.push(user);
  return roots;
}

/** `os.path.realpath(a) == os.path.realpath(b)`: `pyRealpath`, the reference's own (J89-1F). */
function same(a: string, b: string): boolean {
  return pyRealpath(a) === pyRealpath(b);
}

/**
 * Names `skills-state.json` records as promoted: an entry whose `promoted` is set — present,
 * not `null` and not `false`. A state file that cannot be read excludes nothing.
 */
export function promotedNames(home: string): ReadonlySet<string> {
  let skills: Record<string, unknown>;
  try {
    skills = readState(home).skills;
  } catch (e) {
    if (isSkillFileError(e) || (e !== null && typeof e === 'object' && 'code' in e)) return EMPTY;
    throw e;
  }
  const out = new Set<string>();
  for (const [name, entry] of Object.entries(skills)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (!Object.hasOwn(entry, 'promoted')) continue;
    const value = (entry as Record<string, unknown>).promoted;
    if (value !== null && value !== undefined && value !== false) out.add(name);
  }
  return out;
}

/** `metadata.bantamkit-keywords` split on `,`, each stripped, the empty ones dropped. */
export function keywordsOf(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((part) => pyStrip(part))
    .filter((k) => k !== '');
}

/** `BANTAMKIT_SKILL_TRIGGERS`: unset or blank is `TRIGGERS_DEFAULT`; else on iff in `ON`. */
export function triggersEnabled(): boolean {
  // The parse `autoEnabled` uses for `BANTAMKIT_SKILL_AUTO`.
  const raw = (process.env[TRIGGERS_ENV] ?? '').trim().toLowerCase();
  return raw === '' ? TRIGGERS_DEFAULT : ON.has(raw);
}

/**
 * `metadata.bantamkit-triggers` split on `|`, each phrase split on spaces; empties dropped.
 * A phrase of fewer than two tokens is dropped: the miner never writes one (#301). At most
 * `TRIGGERS_TOP` phrases are kept, the first in file order after that filter: the miner never
 * writes more, and a hand-edited file must not buy more matching work or more ways in.
 */
export function triggersOf(value: unknown): string[][] {
  if (typeof value !== 'string') return [];
  const out: string[][] = [];
  for (const part of value.split('|')) {
    const toks = part.split(' ').filter((t) => t !== '');
    if (toks.length >= 2) {
      out.push(toks);
      if (out.length === TRIGGERS_TOP) break;
    }
  }
  return out;
}

export class SkillStore {
  readonly roots: string[];
  /** The store's identity for the queries sidecar and the unreadable-layer report. */
  readonly root: string;
  private readonly home: string | null;
  // Each offered skill's trigger phrases, by name, as the last `candidates` walk kept them;
  // `read` leaves the phrases of the file it just read in `lastTriggers`.
  private triggers = new Map<string, string[][]>();
  private lastTriggers: string[][] = [];
  // What that same walk offered, so a recall fires from the walk it pooled (#302).
  private offered: Fact[] = [];

  constructor(roots: readonly string[], home: string | null = null) {
    this.roots = [...roots];
    this.root = this.roots[0]!;
    this.home = home;
  }

  private stateHome(): string {
    return this.home ?? pyHome();
  }

  /** This layer keeps no hot index (see the reference's docstring). */
  index(): never {
    throw new BantamError('the skill layer keeps no hot index');
  }

  /** Every `<root>/<dir>/SKILL.md`, roots in order, directories in code-point order. */
  private listing(): string[] {
    const out: string[] = [];
    for (const root of this.roots) {
      let names: string[];
      try {
        names = fs.readdirSync(root);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') continue; // not there: nothing, silently
        throw asPyOSError(e, root);
      }
      const dirs = names
        .filter((n) => !n.startsWith('.') && !notASkillDir(n) && isDir(pyJoin(root, n)))
        .sort(cmpCodepoint);
      for (const n of dirs) {
        const p = pyJoin(root, n, SKILL_FILE);
        if (pyIsFile(p)) out.push(p);
      }
    }
    return out;
  }

  /** One `SKILL.md` as a `Fact`; throws `BantamError` with the `malformed skill` sentence. */
  private read(p: string): Fact {
    let raw: Buffer;
    let size = 0;
    try {
      size = fs.statSync(p).size;
    } catch {
      /* the read below says so */
    }
    if (size > MAX_FACT_BYTES) {
      throw new BantamError(
        oneLine(`malformed skill ${p}: SKILL.md has ${size} bytes, and at most ${MAX_FACT_BYTES} are read: move text into other files beside it`),
      );
    }
    try {
      raw = fs.readFileSync(p);
    } catch {
      throw new BantamError(oneLine(`malformed skill ${p}: SKILL.md could not be read`));
    }
    let text: string;
    try {
      text = pyDecodeUtf8(raw);
    } catch {
      throw new BantamError(oneLine(`malformed skill ${p}: SKILL.md is not UTF-8`));
    }
    let doc;
    try {
      doc = parseSkill(text);
    } catch (e) {
      if (isSkillFileError(e)) throw new BantamError(oneLine(`malformed skill ${p}: ${e.message}`));
      throw e;
    }
    const broken = validate(doc, pyName(pyParent(p)));
    if (broken.length > 0) throw new BantamError(oneLine(`malformed skill ${p}: ${broken.join('; ')}`));
    this.lastTriggers = triggersOf(doc.metadata[TRIGGERS_KEY]);
    return {
      name: doc.name,
      description: oneLine(doc.description),
      type: SKILL_TYPE,
      body: doc.body,
      links: [],
      last_recalled: null,
      source: p,
      keywords: keywordsOf(doc.metadata[KEYWORDS_KEY]),
    };
  }

  /**
   * Every offered skill, in listing order; the promoted and the shadowed left out. A skill that
   * cannot be offered, and the second one claiming a name, go to `skipped`.
   */
  candidates(skipped?: SkippedFact[], shadow: ReadonlySet<string> = EMPTY): Fact[] {
    const promoted = promotedNames(this.stateHome());
    const out: Fact[] = [];
    const held = new Map<string, string>();
    // Only the copy that holds a name lends it triggers, never a skipped duplicate (#301).
    const triggers = new Map<string, string[][]>();
    for (const p of this.listing()) {
      const file = `${pyName(pyParent(p))}/${SKILL_FILE}`;
      let fact: Fact;
      try {
        fact = this.read(p);
      } catch (e) {
        if (!(e instanceof BantamError)) throw e;
        if (skipped != null) skipped.push({ file, reason: e.message });
        continue;
      }
      const name = fact.name as string;
      const first = held.get(name);
      if (first !== undefined) {
        if (skipped != null) skipped.push({ file, reason: `${DUPLICATE} '${name}': ${first} holds it` });
        continue;
      }
      held.set(name, p);
      triggers.set(name, this.lastTriggers);
      if (!shadow.has(name) && !promoted.has(name)) out.push(fact);
    }
    this.triggers = triggers;
    this.offered = out;
    return out;
  }

  /** What the last `candidates` walk offered, and each offered skill's trigger phrases. */
  offer(): Offer {
    const triggers = new Map<string, string[][]>();
    for (const f of this.offered) triggers.set(f.name as string, this.triggers.get(f.name as string) ?? []);
    return [[...this.offered], triggers];
  }

  /**
   * The one skill a trigger phrase names in `tokens`: longest match, then name (#301).
   *
   * A trigger fires when it occurs as a contiguous run of `tokens`. A skill in `shown` never
   * fires, nor a promoted or a shadowed one: `offer` is what the recall's own pool walk
   * offered (`offer()`), which left those out. No file is read (#302): the walk that pooled
   * the prompt already parsed every `SKILL.md`, and reading them all again was ~11.5 ms of
   * the ~12 ms the #301 ship bar measured per prompt.
   */
  static fire(tokens: readonly string[], shown: ReadonlySet<string>, offer: Offer): Fact | null {
    let best: { k: number; name: string; fact: Fact } | null = null;
    const [offered, triggers] = offer;
    const starts = startsOf(tokens);
    for (const fact of offered) {
      const name = fact.name as string;
      if (shown.has(name)) continue;
      for (const ph of triggers.get(name) ?? []) {
        const k = ph.length;
        // A phrase that could not displace `best` is not looked for: every test here is pure.
        if (best !== null && (k < best.k || (k === best.k && cmpCodepoint(name, best.name) >= 0))) continue;
        if (occurs(ph, tokens, starts)) best = { k, name, fact };
      }
    }
    return best === null ? null : best.fact;
  }

  /** How many skill directories the roots list; 0 when none is there. */
  count(): number {
    return this.listing().length;
  }

  /** This layer's share of a pooled recall, the `shadow` names taken out before scoring. */
  pool(q: readonly string[], skipped?: SkippedFact[], shadow: ReadonlySet<string> = EMPTY, everyRow = false): Pool {
    return poolOf(this.candidates(skipped, shadow), q, everyRow);
  }

  /** The fact a row stands for: the files answered, so the pool holds it. */
  resolve(pool: Pool, row: number): Fact | null {
    return pool.facts![row]!;
  }

  /** The offered skill named exactly `name`, or `null`. `stamp` never writes. */
  lookup(name: string, _stamp = false, skipped?: SkippedFact[]): Fact | null {
    return this.candidates(skipped).find((f) => f.name === name) ?? null;
  }

  /** A skill has no archive this layer reads. */
  archivedRecall(_query: string, _k: number, _exclude: Iterable<string> = []): Fact[] {
    return [];
  }
}

/**
 * Whether a layer is the skill layer: `component.ts`'s `instanceof SkillStore`, named here
 * (#316 G3 U4, J89-6) so the compiled component reached it through one adapter row; compiled
 * itself since J94-6, it is `isinstance` of the generated class.
 */
export function isSkillStore(store: unknown): store is SkillStore {
  return store instanceof SkillStore;
}

/**
 * #301: the one skill a trigger phrase in `query` fires against `offer`, or `null` —
 * `SkillStore.fire(tokenizeLabel(frame(query)), shown, offer)`, the three calls `Memory.fire`
 * made, moved here unchanged (#316 G3 U4, J89-6) so the compiled component reached them through
 * one adapter row; compiled itself since J94-6, with `frame` the one adapter row.
 */
export function fireOn(query: string, shown: ReadonlySet<string>, offer: Offer): Fact | null {
  return SkillStore.fire(tokenizeLabel(frame(query)), shown, offer);
}

/**
 * Where each token stands in `tokens`, ascending, by the token (#316 G6, J94-6P). A `Map` groups
 * keys by SameValueZero, which every `===`-equal pair is, so a phrase whose first token is at `i`
 * finds `i` under that token; `occurs` still tests every token of the run with `===`.
 */
function startsOf(tokens: readonly string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const at = out.get(t);
    if (at === undefined) out.set(t, [i]);
    else at.push(i);
  }
  return out;
}

/**
 * Whether `ph` occurs as a contiguous run of `tokens` (`starts` is `startsOf(tokens)`): the answer
 * of `for (i = 0; i + k <= tokens.length; i++) if (ph.every((t, j) => tokens[i + j] === t))`, the
 * loop `fire` ran before J94-6P, without trying a window that does not start with `ph[0]`. An
 * empty phrase occurs (at 0, as `every` of nothing is true); the starts ascend, so the first one
 * whose run would pass the end ends the search.
 */
function occurs(ph: readonly string[], tokens: readonly string[], starts: ReadonlyMap<string, number[]>): boolean {
  const k = ph.length;
  if (k === 0) return true;
  const n = tokens.length;
  for (const i of starts.get(ph[0]!) ?? []) {
    if (i + k > n) return false;
    let j = 0;
    while (j < k && tokens[i + j] === ph[j]) j += 1;
    if (j === k) return true;
  }
  return false;
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
