/**
 * The CPython `re` patterns `dream.py` compiled, kept apart from `dream.ts` (#316 G3 U3, J89-5c)
 * and compiled into the Python runtime (#316, J105-PT93), so the scans are written once.
 *
 * Every pattern below is built at run time from CPython's classes (`pyclasses.ts`: `PY_WS`,
 * `PY_WORD_CLASS`, `PY_DIGIT_CLASS`, `pyCaseless`) under the `u` flag, with named groups, so that Node
 * matches what CPython's `\s`, `\b`, `\d` and `re.IGNORECASE` match (`dream.ts`'s header, notes 1-4).
 * The patterns are a port of `dream.py`'s `_RELATIVE`, `_UNRESOLVED`, `_STAMPED`, `_BULLET` and
 * `_SLOT`, so Python IS the reference for their answers. The letters, numbers and digits are
 * `unicodetables.ts`'s (UCD 15.0) on both runtimes, whatever a CPython's own database says.
 *
 * Three CPython spellings the runtimes do by hand are `dreamseams.ts`'s, passed on here.
 */
import { pyCaseless, PY_DIGIT_CLASS, PY_WORD_CLASS, PY_WS, PY_WS_CLASS } from '../pyclasses.js';

import { formatFixed3 as fixed3, pyIntDigits as intDigits, pySubSpaces as subSpaces } from './dreamseams.js';

// -------------------------------------------------------------- CPython's character classes

/** `\w` for a `str` pattern (`dream.ts`, note 3), compiled WITHOUT `i` (#316 G3, J89-1F). */
const WORD = PY_WORD_CLASS;
/** `\b` where the neighbouring token character is a word character — which is every one below. */
const NB = `(?<!${WORD})`;
const NA = `(?!${WORD})`;
/** `\s`, CPython's. See note 1. */
const WS = PY_WS_CLASS;
/** `\S`, CPython's — the same 29 codepoints, negated. */
const NOT_WS = `[^${PY_WS.replace(/[\]\\^-]/g, '\\$&')}]`;
/** `\d`, CPython's. See note 2. */
const ND = PY_DIGIT_CLASS;
/** `.` without `DOTALL`, CPython's. See note 4. */
const DOT = '[^\\n]';

const ci = pyCaseless;

/** `dream.py`'s `_RELATIVE`: relative terms whose resolution is exact day arithmetic. */
const RELATIVE = new RegExp(
  `${NB}(?<simple>${ci('today|tonight|yesterday|tomorrow')})${NA}` +
    `|${NB}(?<now>${ci('right')}${WS}+${ci('now')}|${ci('just')}${WS}+${ci('now')})${NA}` +
    `|${NB}(?<count>${ND}+)${WS}+(?<unit>${ci('days?|weeks?')})${WS}+${ci('ago')}${NA}`,
  'gu',
);

/** `dream.py`'s `_UNRESOLVED`: relative terms the pass reports and never resolves. */
const UNRESOLVED = new RegExp(
  `${NB}${ci('recently')}${NA}` +
    `|${NB}(?:${ci('last|this|next')})${WS}+(?:${ci('week|month|year|quarter|night|session|time')})${NA}` +
    `|${NB}${ND}+${WS}+(?:${ci('months?|years?')})${WS}+${ci('ago')}${NA}`,
  'gu',
);

/**
 * `dream.py`'s `_STAMPED`, a date the pass has already stamped. Anchored with `^` and applied to
 * the text AFTER the match, which is `re.match`'s semantics.
 */
const STAMPED = new RegExp(`^${WS}*\\(${ND}{4}-${ND}{2}-${ND}{2}\\)`, 'u');

/** `dream.py`'s `_BULLET`: a leading markdown bullet or heading marker. */
const BULLET = new RegExp(`^(?:[-*+]${WS}+|#+${WS}+)`, 'u');

/** `dream.py`'s `_SLOT`: `Subject: value` on ONE line (`dream.ts`'s `claimSlot` says why so narrow). */
const SLOT = new RegExp(
  `^(?<subject>[^:\\n]{1,60}?)${WS}*:${WS}*(?<value>${NOT_WS}${DOT}*)$`,
  'u',
);

// ------------------------------------------------------------------------------- the scans

/** One astral character as its two UTF-16 units. No `u` flag: the pair is what is matched. */
const PAIR = /[\ud800-\udbff][\udc00-\udfff]/g;
const WORD_ONLY = new RegExp(`^${WORD}$`, 'u');
const DIGIT_ONLY = new RegExp(`^${ND}$`, 'u');

/**
 * `body` with every astral character that is not a `\d` written as two BMP characters of its
 * kind: a `\w` as `中中`, any other (an emoji) as two U+0001. `RELATIVE`, `UNRESOLVED` and
 * `STAMPED` answer the same on it, at the same UTF-16 positions: a term is spelled without astral
 * characters, and none of the three counts characters (`SLOT` does, `{1,60}`: it is not given
 * this text). The reason is speed in the compiled Python: a `u` pattern runs on `re` only when
 * its subject holds no surrogate, and on the runtime's own engine, about 50 times slower, when it
 * does. An astral digit stays: it can be part of a match (`count`).
 */
function masked(body: string): string {
  return body.replace(PAIR, (pair) => {
    if (!WORD_ONLY.test(pair)) return '\x01\x01';
    return DIGIT_ONLY.test(pair) ? pair : '中中';
  });
}

/**
 * One `_RELATIVE` match. `lead` is the body from the end of the previous match (or the start) to
 * the end of this one, so the leads of every match and the scan's `tail` concatenate to the body:
 * the caller rebuilds the body without a string position (a position is a UTF-16 unit here and a
 * code point in CPython). `stamped` is `_STAMPED.match(body[match.end():])`. The groups are the
 * pattern's own: `simple` and `unit` as matched, or `null`; `digits` is the `count` group.
 */
export interface RelativeMatch {
  readonly lead: string;
  readonly term: string;
  readonly stamped: boolean;
  readonly simple: string | null;
  readonly now: boolean;
  readonly digits: string | null;
  readonly unit: string | null;
}

/** Every `_RELATIVE` match in order, and the body after the last one. */
export interface RelativeScan {
  readonly matches: readonly RelativeMatch[];
  readonly tail: string;
}

/** `_RELATIVE.finditer(body)`, each match with the text it ends and whether a stamp follows it. */
export function pyRelativeScan(body: string): RelativeScan {
  const matches: RelativeMatch[] = [];
  let position = 0;
  const scanned = masked(body);
  for (const match of scanned.matchAll(RELATIVE)) {
    const end = match.index + match[0].length;
    const groups = match.groups!;
    matches.push({
      lead: body.slice(position, end),
      term: match[0],
      stamped: STAMPED.test(scanned.slice(end)),
      simple: groups['simple'] ?? null,
      now: groups['now'] !== undefined,
      digits: groups['count'] ?? null,
      unit: groups['unit'] ?? null,
    });
    position = end;
  }
  return { matches, tail: body.slice(position) };
}

/** `[match.group(0) for match in _UNRESOLVED.finditer(body)]`. */
export function pyUnresolvedTerms(body: string): string[] {
  const out: string[] = [];
  for (const match of masked(body).matchAll(UNRESOLVED)) out.push(match[0]);
  return out;
}

/**
 * `_SLOT.match(_BULLET.sub('', text))` as `[subject, value]` (the two groups as matched), or
 * `null` when the text is not one `Subject: value` line.
 */
export function pySlotGroups(text: string): [string, string] | null {
  const match = SLOT.exec(text.replace(BULLET, ''));
  if (match === null) return null;
  return [match.groups!['subject']!, match.groups!['value']!];
}

// ------------------------------------------------------------------------ CPython's own (seam)

/** `re.sub(r"\s+", " ", text)`: every run of CPython whitespace one space. */
export function pySubSpaces(text: string): string {
  return subSpaces(text);
}

/** `int(text)` for a run of `\d` digits. */
export function pyIntDigits(text: string): number {
  return intDigits(text);
}

/** `f"{value:.3f}"`. */
export function formatFixed3(value: number): string {
  return fixed3(value);
}
