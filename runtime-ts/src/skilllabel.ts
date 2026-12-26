/**
 * The miner's label tokenizer (#289, #299), out of `skillmine` so `memory/component` can match a
 * trigger phrase (#301) without importing the miner: `skillmine` reaches `skillinstall` and
 * `skillpromote`, and that edge from the recall component closes an import cycle whose first
 * module evaluated (`skillfile`) is not yet initialised. `skillmine` re-exports all three names;
 * the reference kept them in `skillmine.py`, which since #316 G6 (J94-3) re-exports this module
 * compiled by crabpot (`_generated/skilllabel.py`). The CPython semantics it ports (NFKC and
 * `str.lower`, the `L`/`N`/`M` and `Mn`/`Mc` categories) are `pysem.ts` calls, so the adapter
 * seam maps each onto CPython; a unit and a word are gathered as a list of parts and joined once,
 * so a long run of joining characters stays linear in the compiled Python as in the reference.
 */
import { nospace } from './memory/retrieval.js';
import { pyMark, pyNfkcLower, pyWordchar } from './pysem.js';

/** #289: Thai words that only steer a session ("go on", "done", "please"); they never label one. */
export const LABEL_STOPWORDS: readonly string[] = [
  'ครับ', 'ค่ะ', 'แล้ว', 'ต่อ', 'ทำ', 'ให้', 'ที่', 'และ', 'ได้', 'หน่อย', 'ด้วย', 'เลย', 'นี้', 'ไหม', 'อีก', 'ก่อน', 'เป็น',
];
// Thai and Lao following vowels (SARA A, AA, AM, LAKKHANGYAO; Lao A, AA, AM): category Lo, yet
// they close the syllable before them, so they join the unit before them as a mark does.
const FOLLOWING: ReadonlySet<number> = new Set([0x0e30, 0x0e32, 0x0e33, 0x0e45, 0x0eb0, 0x0eb2, 0x0eb3]);
// Thai and Lao leading vowels: written before the consonant they follow in speech.
const leading = (cp: number): boolean => (cp >= 0x0e40 && cp <= 0x0e44) || (cp >= 0x0ec0 && cp <= 0x0ec4);
// NFKC decomposes SARA AM (U+0E33, U+0EB3) into NIKHAHIT + SARA AA; recompose it.
const labelFold = (text: string): string =>
  pyNfkcLower(text).split('\u0e4d\u0e32').join('\u0e33').split('\u0ecd\u0eb2').join('\u0eb3');

/**
 * A no-space run as units: a combining mark or a following vowel joins the unit before it, a
 * leading vowel the unit after it. `last` is the unit a joining character extends (the newest
 * one), so it is pushed to without reading the list back.
 */
function labelUnits(run: string): string[] {
  const units: string[][] = [];
  let last: string[] = [];
  let pend: string[] = [];
  for (const ch of run) {
    const cp = ch.codePointAt(0)!;
    // A character joins (a mark, `pyMark`, or a following vowel) only after a unit, with no
    // leading vowel pending.
    if (pend.length === 0 && units.length > 0 && (pyMark(ch) || FOLLOWING.has(cp))) last.push(ch);
    else if (leading(cp)) pend.push(ch);
    else {
      pend.push(ch);
      units.push(pend);
      last = pend;
      pend = [];
    }
  }
  if (pend.length > 0) units.push(pend);
  const out: string[] = [];
  for (const u of units) out.push(u.join(''));
  return out;
}

// Longest first (in units); a tie keeps `LABEL_STOPWORDS` order (the sort is stable).
const STOP_UNITS: readonly string[][] = LABEL_STOPWORDS.map((w) => labelUnits(labelFold(w))).sort(
  (a, b) => b.length - a.length,
);

/** `STOP_UNITS` under each one's first unit, in `STOP_UNITS` order (J94-3P). */
function stopIndex(): Map<string, string[][]> {
  const index = new Map<string, string[][]>();
  for (const w of STOP_UNITS) {
    const at = index.get(w[0]!);
    if (at === undefined) index.set(w[0]!, [w]);
    else at.push(w);
  }
  return index;
}
const STOP_BY_FIRST: ReadonlyMap<string, readonly string[][]> = stopIndex();

/**
 * The length in units of the first `STOP_UNITS` entry that `us` holds at `i`, or 0. Only the
 * entries whose first unit is `us[i]` can match, and `STOP_BY_FIRST` keeps their order, so this
 * is the entry `STOP_UNITS.find` would pick; the scan asks one Map per unit instead of trying
 * every stopword (J94-3P).
 */
function stopAt(us: readonly string[], i: number): number {
  const at = STOP_BY_FIRST.get(us[i]!);
  if (at === undefined) return 0;
  for (const w of at) {
    if (i + w.length > us.length) continue;
    let k = 1;
    while (k < w.length && us[i + k] === w[k]) k += 1;
    if (k === w.length) return k;
  }
  return 0;
}

/**
 * #299: English function words dropped from a label. Before this, a cluster mined from one
 * template carried `the`, `for`, `in`, `one` as keywords (the document-frequency cut cannot drop
 * a word every member shares), and the `[skill]` layer matched prompts on them. A word of one
 * character and a word of digits only are dropped too (`c`, `5`, `2026`).
 */
export const LABEL_STOPWORDS_EN: ReadonlySet<string> = new Set([
  'a',
  'about',
  'after',
  'all',
  'also',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'before',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'each',
  'every',
  'for',
  'from',
  'had',
  'has',
  'have',
  'he',
  'her',
  'here',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'may',
  'me',
  'might',
  'must',
  'my',
  'no',
  'not',
  'of',
  'on',
  'one',
  'only',
  'or',
  'our',
  'out',
  'over',
  'per',
  'she',
  'should',
  'so',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'up',
  'via',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

const labelWordKept = (word: string): boolean =>
  [...word].length > 1 && !/^[0-9]+$/.test(word) && !LABEL_STOPWORDS_EN.has(word);

/**
 * The miner's label tokens (#289): `tokenizeV2`'s words and runs, but a no-space run is cut into
 * units (a base character with its marks, its following vowel and its leading vowel), split at `LABEL_STOPWORDS`, and each
 * segment emits its one unit or its unit bigrams. `tokenizeV2` stays as it is: recall is
 * measured on it. ASCII text gives `tokenizeV2`'s list minus the #299 drops above.
 */
export function tokenizeLabel(text: string): string[] {
  const s = labelFold(text);
  const out: string[] = [];
  let word: string[] = [];
  let run: string[] = [];
  const flushWord = (): void => {
    if (word.length === 0) return;
    const w = word.join('');
    if (labelWordKept(w)) out.push(w);
    word = [];
  };
  const flushRun = (): void => {
    if (run.length === 0) return;
    const us = labelUnits(run.join(''));
    run = [];
    let seg: string[] = [];
    const emit = (): void => {
      if (seg.length === 1) out.push(seg[0]!);
      else for (let i = 0; i + 1 < seg.length; i++) out.push(seg[i]! + seg[i + 1]!);
      seg = [];
    };
    let i = 0;
    while (i < us.length) {
      const stop = stopAt(us, i);
      if (stop > 0) {
        emit();
        i += stop;
      } else {
        seg.push(us[i]!);
        i += 1;
      }
    }
    emit();
  };
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    // The open word (run) is flushed only when there is one: each flush tests that itself, and
    // a call per character of a long run is what the test saves (J94-3P).
    if (nospace(cp)) {
      if (word.length > 0) flushWord();
      run.push(ch);
    } else if (pyWordchar(ch)) {
      if (run.length > 0) flushRun();
      word.push(ch);
    } else {
      flushWord();
      flushRun();
    }
  }
  flushWord();
  flushRun();
  return out;
}
