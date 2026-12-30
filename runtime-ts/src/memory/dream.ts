/**
 * Bounded consolidation ACROSS the memory layers. The Node half of `dream.py`.
 *
 * WHAT THIS IS AND WHY THE KEY IS THE NAME. J45-1 measured the live population before a
 * line of either half was written: ZERO duplicate pairs inside either store at
 * `DUPLICATE_JACCARD` 0.5 or at a 0.35 floor (`MemoryStore.save` already refuses at 0.5, so
 * a store built through `save` is duplicate-free by construction), 14 name collisions
 * ACROSS the project and profile layers, 13 of them byte-identical, and ZERO cross-layer
 * pairs above 0.35 that do not already share a name. The fourteenth has DIVERGED and its
 * two bodies score 0.333 — BELOW the threshold this runtime calls a duplicate. So the key
 * is NAME EQUALITY, similarity is computed and REPORTED (`DreamResult.similarUnmerged`) and
 * never acted on, and the merge runs between two stores rather than inside one.
 *
 * WHAT IT DOES NOT BUY, said here because the reply, the docs and the CHANGELOG must not
 * claim otherwise: IT DOES NOT SAVE MEANINGFUL TOKENS. The profile store has no `index.md`
 * on disk and never has — its index is derived by `indexText()` at read time and is not
 * loaded from a file — so deduplicating it frees approximately zero prompt bytes. What it
 * buys is CORRECTNESS: one copy of a user ruling instead of two that have already diverged.
 *
 * ---------------------------------------------------------------------------------------
 * THE PORT CONTRACT, AND THE SIX PLACES THE TWO LANGUAGES WOULD HAVE DISAGREED BY DEFAULT
 * ---------------------------------------------------------------------------------------
 * `tools/conformance/` compares this module's answer against `dream.py`'s byte for byte, so
 * every regex class, every sort and every number format below is PINNED to CPython's
 * semantics rather than left to JavaScript's. Each was measured over all 1,114,112
 * codepoints (or, for the last, over the exact binary value) before it was written:
 *
 *  1. `\s` — CPython's `\s` for a `str` pattern is `Py_UNICODE_ISSPACE`, which is `pysem`'s
 *     `PY_WS`: 29 codepoints. JS `\s` is 25 and the two DISAGREE ON SIX (Python also has
 *     U+001C..U+001F and U+0085, JS also has U+FEFF). Measured symmetric difference of
 *     `PY_WS_CLASS` against CPython's `\s`: **0**. Every `\s` below is `PY_WS_CLASS`.
 *  2. `\d` — CPython's is `isdecimal()`, JS's is `[0-9]`. The class is `pysem`'s
 *     `PY_DIGIT_CLASS`, from the UCD 15.0 table both runtimes read (`unicodetables.ts`), so
 *     neither side's own Unicode version decides. A count captured that way then has to be
 *     READ like Python's `int()`, which accepts any decimal digit — see `pyIntDigits`.
 *  3. `\b` — CPython's `\w` for a `str` pattern is `isalnum() or '_'`: `PY_WORD_CLASS`, from
 *     the same table. JS's `\b` without `u` is ASCII-only,
 *     so `étoday` would match there and not in Python. Spelled as lookarounds below.
 *  4. `.` — CPython's `.` without `DOTALL` is `[^\n]`. JS's also excludes `\r`, U+2028 and
 *     U+2029, and U+2028/9 SURVIVE `splitBlocks` (they are whitespace, not line ends, to
 *     `split`). `[^\n]` is written out rather than `.`.
 *  5. `sorted()` on `str` — CPython orders by CODEPOINT, `Array.prototype.sort` by UTF-16
 *     code unit. `cmpCodepoint`, as everywhere else in this package.
 *  6. `f"{x:.3f}"` — CPython rounds HALF TO EVEN on the exact binary value;
 *     `Number.prototype.toFixed` rounds ties AWAY from zero. They disagree on four of the
 *     eight reachable ties (`1/16` prints `0.062` there and `0.063` here, and `5/16`,
 *     `9/16`, `13/16` likewise). `formatFixed3` does the exact BigInt arithmetic.
 *
 * `str.lower()` is NOT on that list: this module is compiled to Python (`_generated/dream.py`,
 * #316 G3 J89-5c), and crabpot lowers `toLowerCase()` through its runtime's `_js_m_toLowerCase`,
 * which answers as Node does on every code point, final sigma included (`ΟΔΟΣ` -> `οδος`;
 * J89-7b). So both runtimes run Node's table, and CPython's own
 * `lower()` (which differs from Node 26.13 on 55 code points on CPython 3.11-3.13 and 28 on 3.14)
 * is never consulted. `toLowerCase()` is used as-is.
 */
import { cmpCodepoint, pyStrip } from '../pysem.js';
import {
  formatFixed3,
  pyIntDigits,
  pyRelativeScan,
  pySlotGroups,
  pySubSpaces,
  pyUnresolvedTerms,
} from './dreamre.js';
import { BantamError } from '../errors.js';
import type { Fact, FactValue } from './factfile.js';
import { formatFact } from './factfile.js';
import { movedAway, moveToNew } from './atomicwrite.js';
import {
  pyJoin,
  pyLexists,
  pyMkdirParents,
  pyMtimeDate,
  PyOSError,
  pyOSErrorStrerror,
  pyParent,
  pyRealpath,
} from './pyfs.js';
import {
  DUPLICATE_JACCARD,
  jaccard,
  jaccardOf,
  MemoryStore,
  refusedByStore,
  pyCompareLt,
  pyEqualValue,
  pyHashKey,
  pyText,
  tokens,
} from './store.js';
import { statSync } from '../osfs.js';
import { oneLine } from '../textutil.js';

/**
 * The two layer names this pass knows. A read-only GRANT is deliberately not one of them: a
 * grant is another operator's store, and consuming a fact out of it is not this person's to
 * do. Grants are neither merged nor scanned.
 */
export const PROJECT_LAYER = 'project';
export const PROFILE_LAYER = 'profile';

/**
 * The heading the union writes above claims a contradiction retired. Distinctive on
 * purpose: a body that already contains an ordinary `## superseded` section must not be
 * mistaken for one this pass wrote.
 */
export const SUPERSEDED_HEADING = '## superseded by a dream merge';

// ------------------------------------------------------------- CPython's patterns, elsewhere

/**
 * The patterns built from CPython's character classes (`_RELATIVE`, `_UNRESOLVED`, `_STAMPED`,
 * `_BULLET`, `_SLOT`, `\s+`) live in `dreamre.ts`, which is compiled; what stays CPython's own on
 * Python is in `dreamseams.ts`. `pyIntDigits` and `formatFixed3` are exported from here too.
 */
export { formatFixed3, pyIntDigits };

/** `dream.py`'s `_resolve` day table: the offset of each `simple` term, by its lowercased spelling. */
const DAY_OFFSET: Readonly<Record<string, number>> = { today: 0, tonight: 0, yesterday: -1, tomorrow: 1 };

/**
 * Blocks are paragraphs: runs of text separated by a blank line. Line endings are normalised
 * first so a CRLF body blocks identically to an LF one on every platform. No `\s` here on
 * purpose — the reference spells `[ \t]` and a widening would eat a U+2028 that is INSIDE a
 * paragraph.
 */
const BLOCK_SPLIT = /\n[ \t]*\n+/;

/**
 * The subject a claim slot accepts: ASCII only, so the `u` flag the reference port carried changed
 * nothing and is not spelled (J89-5c: every atom is one ASCII character, and no `.` or class
 * escape reads a surrogate).
 */
const SUBJECT_OK = /^[A-Za-z][A-Za-z0-9 ._'()\[\]-]*$/;
/** J95-3: `scan.tail` read through a binding: crabpot takes `x.tail` for the method of that name
 * (touch/log.ts's `TouchLog.tail`; J86-R, J94-5's `labelOf`); the same own-property read. */
const TAIL = 'tail';
/** J95-1C: `scan.matches` read the same way: touch/refs.ts's `FileSet.matches` is a method now
 * compiled in the same call. */
const MATCHES = 'matches';

// ------------------------------------------------------------------------- the result shapes

/**
 * One relative term found in a body, and what — if anything — it resolved to.
 *
 * `resolved` is `''` for a term in `UNRESOLVED`: the term was FOUND and REPORTED and the body
 * was not touched. `basis` is always the ISO date the arithmetic ran against, which is the
 * fact file's own mtime and never today's date — a fact written in August that says "today"
 * means a day in August, and resolving it against the day the dream runs is how a
 * consolidation pass invents history.
 */
export interface DateHit {
  readonly name: FactValue;
  readonly layer: string;
  readonly term: string;
  readonly resolved: string;
  readonly basis: string;
}

/** A claim that lost a contradiction, kept verbatim so nothing is silently dropped. */
export interface Superseded {
  readonly subject: string;
  readonly kept: string;
  readonly keptLayer: string;
  readonly keptDate: string;
  readonly lost: string;
  readonly lostLayer: string;
  readonly lostDate: string;
}

/** One consolidated name: what it was, what it became, and where each half went. */
export interface DreamMerge {
  readonly name: FactValue;
  readonly kind: 'identical' | 'diverged';
  readonly jaccard: number;
  readonly survivorLayer: string;
  readonly consumedLayer: string;
  readonly bodyBefore: number;
  readonly bodyAfter: number;
  readonly blocksAdded: number;
  readonly superseded: readonly Superseded[];
}

/**
 * A cross-layer pair similarity would have merged and NAME EQUALITY DID NOT FIND.
 *
 * Reported, never acted on. J45-1 measured this population at ZERO on the live stores. It is
 * carried so a future store that grows a paraphrase is visible rather than silently
 * unmerged, and so that "similarity contributes nothing today" is a number a reader can
 * check instead of a sentence they have to trust.
 */
export interface SimilarPair {
  readonly projectName: FactValue;
  readonly profileName: FactValue;
  readonly jaccard: number;
}

/**
 * The diff. Everything a caller needs to see what a dream did, or would do.
 *
 * `applied` is FALSE for a dry run and for a plan refused by the budget, and it is the only
 * field that says whether anything on disk moved. The byte fields are projections computed
 * the same way in both modes, so a preview and the run it previews report the same
 * arithmetic rather than two numbers a reader has to reconcile.
 *
 * `overBudget`, `changes` and `superseded` are `@property` on the reference and plain fields
 * here — the values are the same and nothing mutates the result.
 */
export interface DreamResult {
  readonly applied: boolean;
  readonly dryRun: boolean;
  readonly merged: readonly DreamMerge[];
  readonly refused: readonly (readonly [FactValue, string])[];
  readonly absolutised: readonly DateHit[];
  readonly unresolved: readonly DateHit[];
  readonly similarUnmerged: readonly SimilarPair[];
  readonly consumed: readonly FactValue[];
  readonly rewritten: readonly FactValue[];
  readonly archiveDir: string;
  readonly indexBefore: number;
  readonly indexAfter: number;
  readonly budget: number;
  readonly profileIndexBefore: number;
  readonly profileIndexAfter: number;
  readonly factBytesBefore: number;
  readonly factBytesAfter: number;
  readonly projectRoot: string;
  readonly profileRoot: string;
  /** Would the project index not fit after this merge? Then nothing is written. */
  readonly overBudget: boolean;
  /** Merges plus rewritten facts — the count that decides `nothing-to-consolidate`. */
  readonly changes: number;
  readonly superseded: readonly Superseded[];
}

// ------------------------------------------------- CPython semantics this module needs alone

/** A Python `TypeError`/`AttributeError`, raised where CPython raises one and with its sentence. */
function pyError(kind: 'TypeError' | 'AttributeError', message: string): Error {
  const e = kind === 'TypeError' ? new TypeError(message) : new Error(message);
  e.name = kind;
  return e;
}

const typeName = (v: FactValue): string =>
  v === null ? 'NoneType' : typeof v === 'string' ? 'str' : v.pyType;

/**
 * `value.strip()` where `value` came out of frontmatter with no type check.
 *
 * `_facts` puts `yaml.safe_load`'s answer straight into the dataclass, so `description: 2026`
 * really does give the store an `int` in a `str` field. `here.description.strip()` on one is
 * an `AttributeError` in the reference and escapes `dream()` uncaught; it is reproduced
 * rather than smoothed over, because a caller that catches `MemoryValidationError` would
 * swallow the smoothed version and not this one.
 */
function pyAttrStrip(value: FactValue): string {
  if (typeof value !== 'string') {
    throw pyError('AttributeError', `'${typeName(value)}' object has no attribute 'strip'`);
  }
  return pyStrip(value);
}

/**
 * The text `re.sub` would accept. `collapse` is `re.sub(r"\s+", " ", text)`, and CPython's
 * `re` refuses a non-string with this sentence before it looks at the pattern.
 */
function pyReText(value: FactValue): string {
  if (typeof value !== 'string') {
    throw pyError(
      'TypeError',
      `expected string or bytes-like object, got '${typeName(value)}'`,
    );
  }
  return value;
}

/**
 * `sorted(values)` over what a `Fact.name` can hold — CPython's `listsort` for a single run.
 *
 * Every name a `str` is the total order `cmpCodepoint` gives. Anything else can RAISE, and
 * then WHICH pair CPython happened to probe decides the sentence, so the slow path is
 * `count_run` + `binarysort` exactly as `sortScored` spells it: pivot on the LEFT of every
 * probe, midpoint `l + ((r - l) >> 1)`, `==` short-circuiting `<` so two facts both named
 * `None` order rather than raise.
 *
 * THE EDGE, STATED: the reference sorts a `set`, whose iteration order is hash-derived, so
 * for a list that RAISES the two runtimes can name a different pair of types. Where the
 * order exists — every name a `str`, which is every store `save` has ever written — the
 * answer is identical.
 */
export function sortedNames(values: readonly FactValue[]): FactValue[] {
  if (values.every((v) => typeof v === 'string')) {
    return [...values].sort((a, b) => cmpCodepoint(a as string, b as string));
  }
  const lt = (x: FactValue, y: FactValue): boolean =>
    pyEqualValue(x, y) ? false : pyCompareLt(x, y);
  let a = [...values];
  const n = a.length;
  if (n < 2) return a;
  let k: number;
  if (lt(a[1]!, a[0]!)) {
    let i = 2;
    while (i < n && lt(a[i]!, a[i - 1]!)) i += 1;
    k = i;
    a = [...a.slice(0, k).reverse(), ...a.slice(k)];
  } else {
    let i = 2;
    while (i < n && !lt(a[i]!, a[i - 1]!)) i += 1;
    k = i;
  }
  for (let start = Math.max(k, 1); start < n; start += 1) {
    const pivot = a[start]!;
    let l = 0;
    let r = start;
    while (l < r) {
      const p = l + ((r - l) >> 1);
      if (lt(pivot, a[p]!)) r = p;
      else l = p + 1;
    }
    a.copyWithin(l + 1, l, start);
    a[l] = pivot;
  }
  return a;
}

// --------------------------------------------------------- proleptic Gregorian day arithmetic

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** `datetime.MAXYEAR`'s last day as an ordinal: `date.max.toordinal()`. */
const MAX_ORDINAL = 3652059;
/** `timedelta`'s own cap, which it raises about before any date is touched. */
const TIMEDELTA_MAX_DAYS = 999999999;

function isLeap(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  return month === 2 && isLeap(year) ? 29 : DAYS_IN_MONTH[month]!;
}

/** `date.toordinal()`: 0001-01-01 is 1. */
function toOrdinal(year: number, month: number, day: number): number {
  const y = year - 1;
  let days = y * 365 + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400);
  for (let m = 1; m < month; m += 1) days += daysInMonth(year, m);
  return days + day;
}

/** `date.fromordinal(n).isoformat()`. */
function isoFromOrdinal(ordinal: number): string {
  let remaining = ordinal;
  let year = 1;
  // Walk in 400-year cycles first so a far-future ordinal does not loop a million times.
  const CYCLE = 146097;
  const cycles = Math.floor((remaining - 1) / CYCLE);
  year += cycles * 400;
  remaining -= cycles * CYCLE;
  for (;;) {
    const size = isLeap(year) ? 366 : 365;
    if (remaining <= size) break;
    remaining -= size;
    year += 1;
  }
  let month = 1;
  for (;;) {
    const size = daysInMonth(year, month);
    if (remaining <= size) break;
    remaining -= size;
    month += 1;
  }
  const pad = (n: number, w: number): string => String(n).padStart(w, '0');
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(remaining, 2)}`;
}

/**
 * `date.fromisoformat(text)` for the shape an mtime produces, or `null` where the reference
 * raises `ValueError` and `_resolve` returns `None`.
 *
 * Deliberately narrow: `basis` is always `pyMtimeDate`'s output, which is `YYYY-MM-DD` with
 * a four-digit year. CPython 3.11+ accepts more spellings, and none of them can arrive here.
 */
function ordinalFromIso(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1 || month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return toOrdinal(year, month, day);
}

/**
 * `basis + timedelta(days=delta)`, or `null` where CPython's arithmetic leaves the calendar.
 *
 * GUARDED IN J45-4, AND THE GUARD IS WHAT MAKES THE TWO SIDES AGREE. `\d+` has no upper
 * bound, so a body a person can legitimately write raised `OverflowError` out of `dream()`
 * on BOTH runtimes — preview included. Worse, the two did not even raise the same thing:
 * CPython has THREE refusals here and this file reproduced two, so at `2147483648 days ago`
 * the reference said `Python int too large to convert to C int` and this port said
 * `days=-2147483648; must have magnitude <= 999999999`. MEASURED 2026-09-06, both sides.
 *
 * The repair is not a third sentence. `_resolve` and this function now answer "no day" at
 * exactly the same two boundaries — magnitude past `timedelta`'s cap, and a result outside
 * `date.min .. date.max` — and `absolutise` routes that to the home an unresolvable
 * relative term already had: reported in `unresolved`, body untouched. No sentence to
 * spell means no sentence to keep in step, and the boundaries themselves are pinned by
 * `tools/conformance/suites/dream.mjs`.
 */
function addDays(ordinal: number, delta: number): string | null {
  if (!Number.isFinite(delta) || Math.abs(delta) > TIMEDELTA_MAX_DAYS) return null;
  const moved = ordinal + delta;
  if (moved < 1 || moved > MAX_ORDINAL) return null;
  return isoFromOrdinal(moved);
}

// ------------------------------------------- the pure algorithm, function for function

/** One line, single-spaced. The basis of every comparison key in this module. */
export function collapse(text: string): string {
  return pyStrip(pySubSpaces(text));
}

/**
 * The identity of a block for set-union purposes: collapsed whitespace, lowercased.
 *
 * Punctuation is deliberately NOT stripped. A rule that ignored it would call two sentences
 * the same because one ends in a question mark, and this pass is allowed to repeat a claim
 * but never to drop one.
 */
export function blockKey(text: string): string {
  return collapse(text).toLowerCase();
}

/**
 * Paragraphs: non-empty runs separated by a blank line, each stripped.
 *
 * Line endings are normalised first, so the same body blocks identically whether it was
 * written on Windows or on POSIX — the two runtimes must agree on the block list before they
 * can agree on the union of two of them.
 */
export function splitBlocks(text: string): string[] {
  const normalised = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const out: string[] = [];
  for (const block of normalised.split(BLOCK_SPLIT)) {
    const stripped = pyStrip(block);
    if (stripped !== '') out.push(stripped);
  }
  return out;
}

/**
 * `[subject key, value key]` when a block is a single-line `Subject: value`, else `null`.
 *
 * See `SLOT` for why this is narrow. It exists only so that a genuine CONTRADICTION — the
 * same slot given two different values — can be told apart from two claims that are merely
 * different, which is the whole of what union already handles.
 */
export function claimSlot(block: string): [string, string] | null {
  if (block.includes('\n')) return null;
  const groups = pySlotGroups(pyStrip(block));
  if (groups === null) return null;
  const [rawSubject, rawValue] = groups;
  const subject = pyStrip(pyStrip(rawSubject).replace(/^\*+|\*+$/g, ''));
  const value = pyStrip(rawValue);
  if (subject === '' || !SUBJECT_OK.test(subject) || value.startsWith('//')) return null;
  return [collapse(subject).toLowerCase(), collapse(value).toLowerCase()];
}

/**
 * `[body, resolved hits, unresolved hits]` — a relative date annotated with its day.
 *
 * THE TERM IS KEPT AND THE DATE IS ADDED: `today` becomes `today (2026-08-27)`. Deleting the
 * word would rewrite the sentence a person wrote; appending the day says which date was
 * substituted and leaves the reader able to disagree with it. A term already carrying a
 * stamp is skipped, which is what makes a second dream over the same body a no-op.
 *
 * A term whose arithmetic leaves the calendar (see `addDays`) is REPORTED as unresolved and
 * the body is left alone — the same treatment `recently` and `last month` get, for the same
 * reason: this pass may say which day it substituted, or say it could not, and never invent
 * one. Those hits come FIRST in the unresolved list, in the order the relative scan met
 * them, followed by the `UNRESOLVED` matches in the order the second scan met them, which
 * is the order `dream.py` builds the same list in.
 */
/** `first` in order, then each entry of `second` not already taken, compared exactly. */
export function unionKeywords(first: readonly string[], second: readonly string[]): string[] {
  const out = [...first];
  for (const word of second) if (!out.includes(word)) out.push(word);
  return out;
}

/** `{**here, **(there's keys here lacks)}` as `Fact.extra`, absent when both are empty. */
function unionExtra(here: NonNullable<Fact['extra']>, there: NonNullable<Fact['extra']>): Pick<Fact, 'extra'> {
  const keys = new Set(here.map(([k]) => k));
  const out = [...here, ...there.filter(([k]) => !keys.has(k))];
  return out.length > 0 ? { extra: out } : {};
}

export function absolutise(
  body: string,
  basis: string,
  name: FactValue,
  layer: string,
): [string, DateHit[], DateHit[]] {
  const pieces: string[] = [];
  const hits: DateHit[] = [];
  const outOfRange: DateHit[] = [];
  // The body since the last term this pass stamped: the leads of the matches it skipped.
  let pending = '';
  const ordinal = ordinalFromIso(basis);
  const scan = pyRelativeScan(body);
  for (const match of scan[MATCHES]) {
    pending += match.lead;
    if (match.stamped) continue;
    if (ordinal === null) continue; // `_resolve` answers None and the reference skips it
    let delta: number;
    if (match.simple !== null) {
      delta = DAY_OFFSET[match.simple.toLowerCase()] as number;
    } else if (match.now) {
      delta = 0;
    } else {
      const count = pyIntDigits(match.digits!);
      delta = -count * (match.unit!.toLowerCase().startsWith('week') ? 7 : 1);
    }
    const resolved = addDays(ordinal, delta);
    if (resolved === null) {
      outOfRange.push({ name, layer, term: match.term, resolved: '', basis });
      continue;
    }
    pieces.push(pending);
    pieces.push(` (${resolved})`);
    pending = '';
    hits.push({ name, layer, term: match.term, resolved, basis });
  }
  pieces.push(pending + scan[TAIL]);
  const unresolved: DateHit[] = [...outOfRange];
  for (const term of pyUnresolvedTerms(body)) {
    unresolved.push({ name, layer, term, resolved: '', basis });
  }
  return [pieces.join(''), hits, unresolved];
}

/**
 * Both descriptions, `; `-joined, unless they are the same line of text.
 *
 * The description is what `recall` SCORES against, so dropping one side's would cost the
 * survivor the query vocabulary that half of the pair used to answer. Equality is on the
 * collapsed, lowercased key — the same key every other comparison here uses — and nothing
 * cleverer: a containment or similarity rule would be a second thing to reproduce byte for
 * byte, and the index budget already bounds the cost of being literal.
 */
export function mergeDescriptions(base: FactValue, other: FactValue): string {
  if (blockKey(pyReText(base)) === blockKey(pyReText(other))) return pyStrip(base as string);
  return `${pyStrip(base as string)}; ${pyStrip(other as string)}`;
}

/** Ordered set union, base first, exact string identity. Order is the port's contract. */
export function mergeLinks(base: readonly FactValue[], other: readonly FactValue[]): FactValue[] {
  // `dict.fromkeys(...)` dedupes on HASH; `link not in out` below scans a LIST with `==`.
  // The two are the reference's own two spellings and are kept apart deliberately.
  const out: FactValue[] = [];
  const seen = new Set<string>();
  for (const link of base) {
    if (!truthy(link)) continue;
    const key = pyHashKey(link);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  for (const link of other) {
    if (!truthy(link)) continue;
    if (out.some((held) => pyEqualValue(held, link))) continue;
    out.push(link);
  }
  return out;
}

/** `bool(value)` for a frontmatter value — `store.pyTruthy`, which is not exported. */
function truthy(value: FactValue): boolean {
  if (value === null) return false;
  if (typeof value === 'string') return value !== '';
  return value.truthy;
}

/**
 * UNION, never a winner. `[body, blocks taken from other, superseded records]`.
 *
 * THE ALGORITHM, stated as the contract both runtimes reproduce exactly:
 *
 * 1. Split both bodies into blocks (`splitBlocks`).
 * 2. Find CONTRADICTIONS: a `claimSlot` subject present on both sides with two different
 *    value keys. The side whose FACT FILE has the later mtime wins; a tie goes to `base`,
 *    which is the writable project layer. The loser is removed from the body sequence and
 *    recorded in a `Superseded` entry — never dropped.
 * 3. Emit every surviving BASE block in source order, skipping any whose `blockKey` has
 *    already been emitted.
 * 4. Emit every surviving OTHER block in source order, same skip. Count these.
 * 5. If anything was superseded, append one block: `SUPERSEDED_HEADING`, a blank line, and
 *    one `- from <layer> (<date>): <collapsed text>` line per record, sorted by subject.
 * 6. Join with a blank line.
 *
 * WHY MTIME AND NOT `created` DECIDES A CONTRADICTION. J45-1 measured all three obvious
 * clocks on the real diverged pair and every one picks wrong: newest `created` and longest
 * body each pick the profile copy and lose the project copy's amended paragraph,
 * project-layer-wins drops ~1.7 kB of the profile copy, and `last_recalled` is the same date
 * on both. `created` is FIRST-LANDING and the older-created fact there holds the NEWER
 * content, so it is actively backwards. The file's mtime is the only clock on disk that
 * records when the text was last written, and it is the same clock `absolutise` uses.
 *
 * WHY UNION MAY REPEAT A CLAIM. Two paragraphs that say the same thing in different words
 * have different `blockKey`s and both survive. That is the deliberate direction of the
 * error: a repeated claim is something the user can delete in one edit, and a dropped ruling
 * is not recoverable from the merged fact at all.
 */
export function mergeBodies(
  baseBody: string,
  otherBody: string,
  baseLayer: string,
  otherLayer: string,
  baseDate: string,
  otherDate: string,
): [string, number, Superseded[]] {
  const baseBlocks = splitBlocks(baseBody);
  const otherBlocks = splitBlocks(otherBody);

  const slotsOf = (blocks: readonly string[]): Map<string, [number, string]> => {
    const slots = new Map<string, [number, string]>();
    blocks.forEach((block, index) => {
      const slot = claimSlot(block);
      if (slot !== null && !slots.has(slot[0])) slots.set(slot[0], [index, slot[1]]);
    });
    return slots;
  };
  const baseSlots = slotsOf(baseBlocks);
  const otherSlots = slotsOf(otherBlocks);

  const superseded: Superseded[] = [];
  const dropBase = new Set<number>();
  const dropOther = new Set<number>();
  const shared = [...baseSlots.keys()].filter((subject) => otherSlots.has(subject));
  shared.sort(cmpCodepoint);
  for (const subject of shared) {
    const [baseIndex, baseValue] = baseSlots.get(subject)!;
    const [otherIndex, otherValue] = otherSlots.get(subject)!;
    if (baseValue === otherValue) continue;
    // A STRING compare on two ISO dates, which is the reference's `other_date > base_date`.
    if (cmpCodepoint(otherDate, baseDate) > 0) {
      dropBase.add(baseIndex);
      superseded.push({
        subject,
        kept: collapse(otherBlocks[otherIndex]!),
        keptLayer: otherLayer,
        keptDate: otherDate,
        lost: collapse(baseBlocks[baseIndex]!),
        lostLayer: baseLayer,
        lostDate: baseDate,
      });
    } else {
      dropOther.add(otherIndex);
      superseded.push({
        subject,
        kept: collapse(baseBlocks[baseIndex]!),
        keptLayer: baseLayer,
        keptDate: baseDate,
        lost: collapse(otherBlocks[otherIndex]!),
        lostLayer: otherLayer,
        lostDate: otherDate,
      });
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  baseBlocks.forEach((block, index) => {
    if (dropBase.has(index)) return;
    const key = blockKey(block);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(block);
  });
  let added = 0;
  otherBlocks.forEach((block, index) => {
    if (dropOther.has(index)) return;
    const key = blockKey(block);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(block);
    added += 1;
  });

  if (superseded.length > 0) {
    const lines = [SUPERSEDED_HEADING, ''];
    for (const record of superseded) {
      lines.push(`- from ${record.lostLayer} (${record.lostDate}): ${record.lost}`);
    }
    out.push(lines.join('\n'));
  }
  return [out.join('\n\n'), added, superseded];
}

// ------------------------------------------------------------------- the pass over two stores

/**
 * Rebuild `index.md` ONLY where one is already on disk. The first of J45-1's two traps.
 *
 * The profile store has never had an `index.md`: its index is derived by `indexText()` and
 * `rebuildIndex` — the only writer — is never reached, because `Memory.layered` mounts that
 * store read-only. A merge that quietly created one would put a new file in the user's home
 * directory as a side effect, and that has to be a decision somebody makes rather than a
 * consequence of tidying two copies of a fact into one.
 *
 * `pyLexists` and not `pyExists`: an `index.md` that is a dangling symlink is an entry that
 * is THERE, and rebuilding through it is the behaviour `save` already has.
 */
function rebuildIfPresent(store: MemoryStore): void {
  if (!pyLexists(pyJoin(store.root, 'index.md'))) return;
  const { rebuildIndex } = store.internals();
  rebuildIndex();
}

/**
 * Move one fact into this store's `archive/` WITHOUT touching its index.
 *
 * `MemoryStore.archive` cannot be used here and the difference is exactly trap 1: it ends in
 * `rebuildIndex()` unconditionally, so archiving out of the profile store through it would
 * create the `index.md` that store has never had. The answer is `moveToNew`'s: false when an
 * earlier archived copy is at the destination, and then nothing moved.
 */
function consume(store: MemoryStore, name: FactValue): boolean {
  const destination = archivePath(store, name);
  pyMkdirParents(pyParent(destination));
  const { factPath, look } = store.internals();
  look();
  return moveToNew(factPath(name), destination);
}

function archivePath(store: MemoryStore, name: FactValue): string {
  return pyJoin(store.root, 'archive', `${pyText(name)}.md`);
}

/**
 * Whether the two stores keep their facts in one directory, by its resolved path, or on POSIX by
 * its inode, which a case-insensitive disk's other spelling shares.
 */
function sameFacts(a: MemoryStore, b: MemoryStore): boolean {
  const left = pyJoin(a.root, 'facts');
  const right = pyJoin(b.root, 'facts');
  if (pyRealpath(left) === pyRealpath(right)) return true;
  if (process.platform === 'win32') return false;
  try {
    const x = statSync(left);
    const y = statSync(right);
    return x.ino === y.ino && x.mtimeMs === y.mtimeMs;
  } catch {
    return false; // one of them is not there
  }
}

/** Whether the file at `path` reads as one of `facts`. */
function holds(store: MemoryStore, path: string, facts: readonly Fact[]): boolean {
  let now: Fact;
  try {
    now = store.readFact(path);
  } catch (e) {
    if (!(e instanceof BantamError || e instanceof PyOSError)) throw e;
    return false;
  }
  const text = formatFact(now);
  return facts.some((fact) => formatFact(fact) === text);
}

/**
 * Why the plan's `fact` may not be written to or moved from `path`, `''` when it may. A hand-edited
 * file can hold another fact's name: then `path` is not the file the plan read.
 */
function reasonToLeave(store: MemoryStore, path: string, fact: Fact): string {
  const source = fact.source ?? path;
  if (source !== path) return `the fact '${pyText(fact.name)}' was read from ${source}, not from ${path}; both are left as they are — rename one`;
  return holds(store, path, [fact]) ? '' : changedSince(path);
}

const changedSince = (path: string): string => `${path} changed after this pass read it; it is left as it is — run again`;

const alreadyThere = (path: string): string =>
  `${path} already exists; refusing to overwrite an earlier ` +
  `archived copy — restore or remove it and run again`;

/** The day the file was written; null when another process has moved it away since it was read. */
function dayOf(path: string): string | null {
  try {
    return pyMtimeDate(path);
  } catch (e) {
    if (movedAway(e, path)) return null;
    throw e;
  }
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/**
 * Consolidate the facts the two layers hold under the same NAME. Reversible, bounded.
 *
 * `dryRun` defaults to TRUE because this pass writes into the user's home directory and a
 * destructive consolidation nobody can preview is not shippable. A dry run performs every
 * read, every merge and every projection and writes nothing.
 *
 * THE BUDGET IS `compact()`'s BUDGET AND NOT A SECOND CAP. The only index this pass can grow
 * is the project one, and it can grow it only by the bytes a unioned DESCRIPTION adds —
 * every merged name is already a line in that index, so no line is ever added. The projected
 * index is measured exactly the way `checkIndexBudget` measures it, and a plan that would
 * not fit is returned unapplied with `overBudget` set, for the caller to report. It is not
 * raised: a preview whose answer is an exception has told the operator nothing about the
 * plan they asked to see.
 *
 * WRITE ORDER IS SURVIVORS FIRST, CONSUMPTION SECOND, and it is chosen for the direction of
 * its failure. If the process dies between the two, the survivor holds everything and the
 * profile copy is still live — a duplicate that the next dream consolidates. The other order
 * would leave a window in which the profile copy is archived and the union has not landed.
 *
 * WHAT IS WRITTEN IS WHAT WAS READ. The writes run under both stores' locks, taken in the order of
 * their resolved roots, and each fact is read again before it is written or moved: one that changed
 * since the plan is left alone and named in `refused`, and the result counts only what was done.
 * Two stores over one directory are refused before anything is read: each fact is its own copy there.
 */
export function dream(project: MemoryStore, profile: MemoryStore, dryRun = true): DreamResult {
  if (sameFacts(project, profile)) {
    throw refusedByStore(
      `the project store ${project.root} and the profile store ${profile.root} are one directory, ` +
        'where every fact would be consolidated into itself and archived; nothing was done',
    );
  }
  // `internals()` is read into locals and each called as a function, never as a property of
  // the object: crabpot dispatches a property call whose name a compiled class declares as a
  // method (`facts`, `factPath`, ...), and these are the store's own (#316 G3 U3, J89-5c).
  const {
    facts: projectFactsOf,
    factPath: projectPath,
    indexLine: projectLine,
    writeFact: writeProjectFact,
    afterWrite: afterProjectWrite,
    locked: projectLocked,
  } = project.internals();
  const {
    facts: profileFactsOf,
    factPath: profilePath,
    indexLine: profileLine,
    afterWrite: afterProfileWrite,
    locked: profileLocked,
  } = profile.internals();
  const projectFacts = projectFactsOf();
  const profileFacts = profileFactsOf();

  // `{fact.name: fact}` — the key is Python's HASH key, so a fact named `7` and one named
  // `'7'` are two names and `7`/`7.0`/`True` are one, exactly as the reference's dict is.
  const byProject = new Map<string, Fact>();
  for (const fact of projectFacts) byProject.set(pyHashKey(fact.name), fact);
  const byProfile = new Map<string, Fact>();
  for (const fact of profileFacts) byProfile.set(pyHashKey(fact.name), fact);

  const planned = new Map<string, Fact>();
  const merged: DreamMerge[] = [];
  const refused: [FactValue, string][] = [];
  const hits: DateHit[] = [];
  const unresolved: DateHit[] = [];
  const consumed: FactValue[] = [];

  const bothKeys = [...byProject.keys()].filter((key) => byProfile.has(key));
  for (const name of sortedNames(bothKeys.map((key) => byProject.get(key)!.name))) {
    const key = pyHashKey(name);
    const here = byProject.get(key)!;
    const there = byProfile.get(key)!;
    const destination = archivePath(profile, name);
    if (pyLexists(destination)) {
      refused.push([name, alreadyThere(destination)]);
      continue;
    }
    const hereDate = dayOf(here.source ?? projectPath(name));
    const thereDate = dayOf(there.source ?? profilePath(name));
    if (hereDate === null || thereDate === null) continue; // not in both any more
    // `and` short-circuits in the reference, so a non-`str` description is only reached
    // when the bodies already matched. The order is load-bearing for which error escapes.
    const identical =
      pyStrip(here.body) === pyStrip(there.body) &&
      pyAttrStrip(here.description) === pyAttrStrip(there.description) &&
      pyEqualValue(here.type, there.type) &&
      here.links.length === there.links.length &&
      here.links.every((link, i) => pyEqualValue(link, there.links[i]!));
    let [body, resolvedHits, unresolvedHits] = absolutise(
      here.body,
      hereDate,
      name,
      PROJECT_LAYER,
    );
    for (const hit of resolvedHits) hits.push(hit);
    for (const hit of unresolvedHits) unresolved.push(hit);
    let description: FactValue;
    let links: FactValue[];
    let added: number;
    let records: Superseded[];
    let kind: 'identical' | 'diverged';
    if (identical) {
      // The profile copy is byte-identical, so it carries no claim the survivor does not
      // already hold and no date the survivor's own absolutisation did not reach. Scanning
      // it would report the same relative date twice for one edit.
      description = here.description;
      links = [...here.links];
      added = 0;
      records = [];
      kind = 'identical';
    } else {
      const [otherBody, otherResolved, otherUnresolved] = absolutise(
        there.body,
        thereDate,
        name,
        PROFILE_LAYER,
      );
      for (const hit of otherResolved) hits.push(hit);
      for (const hit of otherUnresolved) unresolved.push(hit);
      [body, added, records] = mergeBodies(
        body,
        otherBody,
        PROJECT_LAYER,
        PROFILE_LAYER,
        hereDate,
        thereDate,
      );
      description = mergeDescriptions(here.description, there.description);
      links = mergeLinks(here.links, there.links);
      kind = 'diverged';
    }
    // `created` is FIRST-LANDING (see `MemoryStore.save`), so the union of two copies landed
    // first on the earlier of the two dates. `last_recalled` is the opposite question — the
    // most recent evidence anyone wanted this — so it takes the later. Neither is a tie-break
    // for content; both are facts about the pair.
    const createdCandidates = [here.created ?? null, there.created ?? null].filter(truthy);
    const recalledCandidates = [here.last_recalled, there.last_recalled].filter(truthy);
    const survivor: Fact = {
      ...here,
      description,
      body,
      links,
      created: createdCandidates.length > 0 ? pyMin(createdCandidates) : null,
      last_recalled: recalledCandidates.length > 0 ? pyMax(recalledCandidates) : null,
      // #199 Task 6 (J68-3 ruling, orchestrator default 2026-10-15): the keywords are the UNION —
      // the project's in order, then each profile keyword not already there, compared exactly —
      // and a hand-written key either copy carries survives, the project's value winning.
      keywords: unionKeywords(here.keywords ?? [], there.keywords ?? []),
      ...unionExtra(here.extra ?? [], there.extra ?? []),
    };
    planned.set(key, survivor);
    consumed.push(name);
    merged.push({
      name,
      kind,
      jaccard: jaccard(
        tokens(`${pyText(here.name)} ${pyText(here.description)}`),
        tokens(`${pyText(there.name)} ${pyText(there.description)}`),
      ),
      survivorLayer: PROJECT_LAYER,
      consumedLayer: PROFILE_LAYER,
      bodyBefore: Buffer.byteLength(here.body, 'utf8'),
      bodyAfter: Buffer.byteLength(body, 'utf8'),
      blocksAdded: added,
      superseded: records,
    });
  }

  // Facts only the project layer holds: nothing to merge, but their relative dates are this
  // pass's to resolve. A PROFILE-ONLY fact is deliberately left alone — it is not consumed by
  // any merge, so editing it would be a write into the user's home directory that buys
  // nothing this pass promised.
  const projectOnly = [...byProject.keys()].filter((key) => !byProfile.has(key));
  for (const name of sortedNames(projectOnly.map((key) => byProject.get(key)!.name))) {
    const key = pyHashKey(name);
    const fact = byProject.get(key)!;
    const basis = dayOf(fact.source ?? projectPath(name));
    if (basis === null) continue;
    const [body, resolvedHits, unresolvedHits] = absolutise(fact.body, basis, name, PROJECT_LAYER);
    for (const hit of resolvedHits) hits.push(hit);
    for (const hit of unresolvedHits) unresolved.push(hit);
    if (body !== fact.body) planned.set(key, { ...fact, body });
  }

  const similar: SimilarPair[] = [];
  const tokensOf = (fact: Fact): Set<string> => tokens(`${pyText(fact.name)} ${pyText(fact.description)}`);
  const profileTokens = profileFacts.map(tokensOf);
  for (const here of projectFacts) {
    const hereTokens = [...tokensOf(here)];
    for (const [at, there] of profileFacts.entries()) {
      if (pyEqualValue(here.name, there.name)) continue;
      const score = jaccardOf(hereTokens, profileTokens[at]!);
      if (score >= DUPLICATE_JACCARD) {
        similar.push({ projectName: here.name, profileName: there.name, jaccard: score });
      }
    }
  }
  // `sorted(key=lambda pair: (-score, project_name, profile_name))` — a stable sort over a
  // total key, so `Array.prototype.sort` is the same answer where the names are strings.
  similar.sort(
    (a, b) =>
      b.jaccard - a.jaccard ||
      cmpCodepoint(pyText(a.projectName), pyText(b.projectName)) ||
      cmpCodepoint(pyText(a.profileName), pyText(b.profileName)),
  );

  const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');
  const indexBefore = bytes(projectFacts.map((f) => projectLine(f)).join(''));
  const profileIndexBefore = bytes(profileFacts.map((f) => profileLine(f)).join(''));
  const projectSizes = new Map<string, number>();
  for (const fact of projectFacts) {
    projectSizes.set(pyHashKey(fact.name), fileSize(projectPath(fact.name)));
  }
  const profileSizes = new Map<string, number>();
  for (const fact of profileFacts) {
    profileSizes.set(pyHashKey(fact.name), fileSize(profilePath(fact.name)));
  }
  const sum = (values: Iterable<number>): number => {
    let total = 0;
    for (const v of values) total += v;
    return total;
  };
  const factBytesBefore = sum(projectSizes.values()) + sum(profileSizes.values());

  /** The result when `written` is what the project gets, `moved` what the profile loses, and `left` is left out. */
  const report = (
    applied: boolean,
    written: ReadonlyMap<string, Fact>,
    moved: readonly FactValue[],
    left: ReadonlySet<string>,
  ): DreamResult => {
    const indexAfter = bytes(
      projectFacts.map((f) => projectLine(written.get(pyHashKey(f.name)) ?? f)).join(''),
    );
    const movedKeys = new Set(moved.map((n) => pyHashKey(n)));
    const profileIndexAfter = bytes(
      profileFacts
        .filter((f) => !movedKeys.has(pyHashKey(f.name)))
        .map((f) => profileLine(f))
        .join(''),
    );
    let factBytesAfter = factBytesBefore - sum(moved.map((n) => profileSizes.get(pyHashKey(n))!));
    for (const [key, fact] of written) {
      factBytesAfter += bytes(formatFact(fact)) - projectSizes.get(key)!;
    }
    const rewritten = sortedNames([...written.values()].map((fact) => fact.name));
    const kept = merged.filter((merge) => !left.has(pyHashKey(merge.name)));
    const allSuperseded: Superseded[] = [];
    for (const merge of kept) for (const s of merge.superseded) allSuperseded.push(s);
    return {
      applied,
      dryRun,
      merged: kept,
      refused,
      absolutised: hits.filter((hit) => !left.has(pyHashKey(hit.name))),
      unresolved: unresolved.filter((hit) => !left.has(pyHashKey(hit.name))),
      similarUnmerged: similar,
      consumed: moved,
      rewritten,
      archiveDir: pyJoin(profile.root, 'archive'),
      indexBefore,
      indexAfter,
      budget: project.indexBudget,
      profileIndexBefore,
      profileIndexAfter,
      factBytesBefore,
      factBytesAfter,
      projectRoot: project.root,
      profileRoot: profile.root,
      overBudget: indexAfter > project.indexBudget,
      changes: kept.length + rewritten.length,
      superseded: allSuperseded,
    };
  };
  const plan = report(false, planned, consumed, new Set<string>());
  if (dryRun || plan.overBudget || plan.changes === 0) return plan;

  const written = new Map<string, Fact>();
  const moved: FactValue[] = [];
  const left = new Set<string>();
  const pairs = new Set(consumed.map((n) => pyHashKey(n)));
  let noIndex = '';
  const apply = (): void => {
    for (const [key, survivor] of planned) {
      if (written.has(key) || left.has(key)) continue; // by a turn whose lock was taken over
      const name = survivor.name;
      let why = reasonToLeave(project, projectPath(name), byProject.get(key)!);
      if (why === '' && pairs.has(key)) {
        why = reasonToLeave(profile, profilePath(name), byProfile.get(key)!);
        const destination = archivePath(profile, name);
        if (why === '' && pyLexists(destination)) why = alreadyThere(destination);
      }
      if (why === '') {
        writeProjectFact(survivor);
        written.set(key, survivor);
      } else {
        refused.push([name, why]);
        left.add(key);
      }
    }
    for (const name of consumed) {
      const key = pyHashKey(name);
      if (left.has(key) || moved.includes(name)) continue;
      const there = profilePath(name);
      // A profile copy that is a link to the project's file reads as the survivor by now.
      if (!holds(profile, there, [byProfile.get(key)!, written.get(key)!])) refused.push([name, changedSince(there)]);
      else if (consume(profile, name)) moved.push(name);
      else refused.push([name, alreadyThere(archivePath(profile, name))]);
    }
    if (written.size === 0) return;
    noIndex = '';
    for (const store of [project, profile]) {
      try {
        rebuildIfPresent(store);
      } catch (e) {
        if (!(e instanceof PyOSError)) throw e;
        noIndex += `, but ${pyJoin(store.root, 'index.md')} is not written: ${pyOSErrorStrerror(e)}`;
      }
    }
    // The hot index follows the files (#204): `rebuildIfPresent` reaches it only where an
    // `index.md` exists, and the profile store never has one.
    afterProjectWrite();
    afterProfileWrite();
  };
  // Always in this order, so that two passes over the same two stores never each hold one.
  if (cmpCodepoint(pyRealpath(project.root), pyRealpath(profile.root)) < 0) {
    projectLocked(() => profileLocked(() => apply()));
  } else {
    profileLocked(() => projectLocked(() => apply()));
  }
  if (noIndex !== '') {
    const names = (of: readonly FactValue[]): string => of.map((name) => `'${oneLine(pyText(name))}'`).join(', ');
    const gone = moved.length === 0 ? '' : ` and archived the profile's ${names(moved)}`;
    throw refusedByStore(`rewrote ${names([...written.values()].map((f) => f.name))}${gone}${noIndex}; the next save to that store writes it`);
  }
  return report(written.size > 0, written, moved, left);
}

/** `min(...)` / `max(...)` over frontmatter values, with CPython's `<` and its TypeErrors. */
function pyMin(values: readonly FactValue[]): FactValue {
  let best: FactValue = values[0] as FactValue;
  for (const value of values.slice(1)) if (pyCompareLt(value, best)) best = value;
  return best;
}

function pyMax(values: readonly FactValue[]): FactValue {
  let best: FactValue = values[0] as FactValue;
  for (const value of values.slice(1)) if (pyCompareLt(best, value)) best = value;
  return best;
}

// The whole diff as prose: what merged, what was dated, what moved, what it cost.
//
// THE HONESTY SENTENCE AT THE END IS NOT DECORATION. Row 5 was planned as a token saving
// and J45-1 measured that it is not one: the profile store has no `index.md` on disk, its
// index is derived at read time, and nothing loads it into a prompt — so deduplicating it
// frees approximately zero prompt bytes. The value is that one ruling now has one copy
// instead of two that can disagree, and the reply says which of those two things the
// operator just bought.
//
// `formatFixed3` and not `toFixed(3)` for the two similarity figures: see the header of
// this file. CPython's `.3f` rounds ties to EVEN and they are reachable.
export function dreamReply(status: string, result: DreamResult): string {
  const lines: string[] = [];
  if (status === 'nothing-to-consolidate' && result.refused.length > 0) {
    lines.push(
      `nothing was consolidated: ${result.refused.length} fact(s) of ${result.projectRoot} and ` +
        `${result.profileRoot} were left alone, each named below with the reason.`,
    );
  } else if (status === 'nothing-to-consolidate') {
    lines.push(
      `nothing to consolidate: ${result.projectRoot} and ${result.profileRoot} ` +
        'hold no fact under the same name, and no project fact carries a relative ' +
        'date this pass will resolve.',
    );
  } else {
    const identical = result.merged.filter((merge) => merge.kind === 'identical').length;
    const diverged = result.merged.length - identical;
    const verb = status === 'consolidated' ? 'consolidated' : 'would consolidate';
    lines.push(
      `${verb} ${result.merged.length} cross-layer name collision(s) — ${identical} ` +
        `byte-identical, ${diverged} diverged and unioned — and rewrote ` +
        `${result.rewritten.length} project fact(s). The survivor stays in the ` +
        `project layer; the profile copy moves to ${result.archiveDir} and is NOT ` +
        'deleted: restore it by name.',
    );
  }
  for (const merge of result.merged) {
    lines.push(
      `- ${pyText(merge.name)} (${merge.kind}, name+description similarity ` +
        `${formatFixed3(merge.jaccard)}) — body ${merge.bodyBefore} -> ${merge.bodyAfter} ` +
        `bytes, ${merge.blocksAdded} block(s) kept from the ${merge.consumedLayer} ` +
        `copy, survivor in ${merge.survivorLayer}`,
    );
    if (merge.kind === 'diverged') {
      lines.push(
        `- ${pyText(merge.name)} leaves the profile store, so it answers in no other project; what stays is the ` +
          "project's text with what the profile copy adds. If this store came with a repository, read that text first",
      );
    }
  }
  for (const record of result.superseded) {
    lines.push(
      `- superseded '${record.subject}': the ${record.lostLayer} copy ` +
        `(${record.lostDate}) lost to the ${record.keptLayer} copy ` +
        `(${record.keptDate}); the older claim is kept verbatim under ` +
        `'${SUPERSEDED_HEADING}'`,
    );
  }
  for (const hit of result.absolutised) {
    lines.push(
      `- dated ${pyText(hit.name)} (${hit.layer}): '${hit.term}' -> ${hit.resolved}, ` +
        `resolved against that fact's own mtime ${hit.basis}, not today`,
    );
  }
  for (const hit of result.unresolved) {
    lines.push(
      `- left alone in ${pyText(hit.name)} (${hit.layer}): '${hit.term}' — no exact day ` +
        'follows from an mtime, so nothing was substituted',
    );
  }
  for (const [name, reason] of result.refused) {
    lines.push(`- refused ${pyText(name)}: ${reason}`);
  }
  for (const pair of result.similarUnmerged) {
    lines.push(
      `- similar but NOT merged: ${pyText(pair.projectName)} (project) and ` +
        `${pyText(pair.profileName)} (profile) score ${formatFixed3(pair.jaccard)}; this pass merges ` +
        'on name equality only, so nothing was done about it',
    );
  }
  lines.push(
    `project index ${result.indexBefore} -> ${result.indexAfter} bytes against a ` +
      `${result.budget}-byte budget; the profile index (derived, no file on disk) ` +
      `${result.profileIndexBefore} -> ${result.profileIndexAfter}; fact bytes ` +
      `across both layers ${result.factBytesBefore} -> ${result.factBytesAfter}.`,
  );
  if (status === 'refused-budget') {
    lines.push(
      `NOTHING WAS WRITTEN: the merged index would be ${result.indexAfter} bytes ` +
        `against a ${result.budget}-byte budget. Call \`memory_compact\` to archive ` +
        'the stalest facts, then run this again.',
    );
  } else if (result.dryRun) {
    lines.push('DRY RUN: nothing was written. Re-run with dry_run false to apply it.');
  }
  lines.push(
    'This is a correctness pass, not a token saving: the profile index is derived ' +
      'at read time and is not loaded from a file, so consolidating it frees ' +
      'approximately no prompt bytes. What it buys is one copy of a ruling instead ' +
      'of two that can diverge.',
  );
  return lines.map((line) => oneLine(line)).join('\n');
}
