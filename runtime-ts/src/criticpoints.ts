/**
 * The perturbation points of `criticreplay`: the manifest, the text measures its guards use, the
 * route from a point to a template and the guards on it.
 *
 * #316 J105-PT58: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/criticpoints.py`). A manifest is read by the pack's YAML
 * reader (`contractdoc.parseAssetDocument`): YAML outside its subset is refused with the line. The
 * fields of `Point` and `Manifest` are spelled as Python's, but for `replacements`.
 */
import { createHash } from 'node:crypto';

import { assetsRoot } from './assets.js';
import { parseAssetDocument } from './contractdoc.js';
import { pyBool, pyEq, pyGet, pyHashable, pyItem, pyIter, pyLen, pyStr } from './contractseams.js';
import { pyCount, pyIn, pySubstitute } from './criticseams.js';
import { pySplit, pySplitlines } from './docseams.js';
import { BantamError } from './errors.js';
import { pyIsFile, pyJoin, pyReadText } from './memory/pyfs.js';
import { unifiedDiffLines } from './pydifflib.js';
import { cmpCodepoint, pyLower, pyRepr, pyStartsWithSpace, pyStrip } from './pysem.js';

/**
 * §3.3 step 3, guard 1. The schema keys, the JSON braces and the band digits are the rubric's
 * contract with the wire; a point that moves one is a requirement edit.
 */
export const FROZEN_LITERALS: readonly string[] = ['"score"', '"feedback"', '9-10', '5-8', '0-4', '{{', '}}'];

/**
 * §3.3 step 3, guard 3. "should not" for "do NOT" changes the force of a directive, so a paraphrase
 * that moves any of these is a requirement edit wearing a paraphrase's clothes.
 */
export const FROZEN_KEYWORDS: readonly string[] = [
  'ONLY',
  'NOT',
  'never',
  'every',
  'any',
  'must',
  'should',
  'even when',
  'instead',
];

/**
 * `FROZEN_KEYWORDS` at word boundaries and case-sensitively: counting substrings reported `every` as
 * moved when `itself` became `everything`. No keyword lies inside another, so one scan counts all.
 */
const FROZEN_KEYWORD =
  /(?<![A-Za-z0-9_])(?:ONLY|NOT|never|every|any|must|should|even when|instead)(?![A-Za-z0-9_])/g;

/** The two readings of §3.3 guard 2's "added or removed word"; see `movedWords`. */
export const READINGS: readonly string[] = ['whole-text', 'substitution-pair'];

/** The point classes §3 admits. `identity` is a mandatory member, not a perturbation class. */
export const CLASSES: readonly string[] = ['identity', 'whitespace', 'order', 'paraphrase'];

export const NO_NEWLINE = '\\ No newline at end of file';

/**
 * §3.3 guard 2's "tokenize on word boundaries". A HYPHEN IS A WORD BOUNDARY: with it word-internal,
 * `requests-per-minute` was one token, and the guard could not see `requests` inside it.
 */
const WORD = /[A-Za-z_][A-Za-z0-9_]*/g;

/** The instrument cannot report a number it would be able to defend. */
export class PerturbationError extends BantamError {}

// ---- small helpers ----

export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * §3.1's admissibility predicate, one half of it: collapse runs and strip. Two strings are in class
 * W of each other iff their normalizations are byte-identical; nothing else is class W.
 */
export function normalizeWhitespace(text: string): string {
  return pySplit(text).join(' ');
}

/**
 * Lines for a unified diff, with git's explicit missing-trailing-newline marker. Without it a
 * trailing-newline edit, the null control, diffs as no change: both sides have identical lines.
 */
export function diffLines(text: string): string[] {
  const lines = pySplitlines(text);
  if (!text.endsWith('\n')) lines.push(NO_NEWLINE);
  return lines;
}

export function unifiedDiff(base: string, changed: string, fromLabel = 'base', toLabel = 'point'): string {
  if (base === changed) return '';
  return unifiedDiffLines(diffLines(base), diffLines(changed), fromLabel, toLabel, 1, '').join('\n');
}

/** Every word of `text` in order, as written. */
function wordList(text: string): string[] {
  return text.match(WORD) ?? [];
}

/** The words of `text`, lowercased, each once. */
export function wordSet(text: string): Set<string> {
  return new Set(wordList(pyLower(text)));
}

/**
 * Whether `text` continues past a sentence terminator (§3.3 step 3, guard 4). A sentence ends at
 * `.`, `!` or `?` before whitespace (a NEWLINE is whitespace: the template is hard-wrapped) or at the
 * end of the string. One whole sentence is admitted; what runs into a second one is not.
 */
export function spansASentenceBoundary(text: string): boolean {
  const stripped = pyStrip(text);
  for (const match of stripped.matchAll(/[.!?]/g)) {
    // `stripped` ends in no whitespace, so a terminator before whitespace is never the last one.
    if (pyStartsWithSpace(stripped.slice(match.index + 1, match.index + 2))) return true;
  }
  return false;
}

/**
 * Every frozen keyword in `text` with its ordinal position in the word sequence, sorted. Counting
 * can only see a keyword appear or vanish: `Judge ONLY whether` -> `Judge whether ONLY` changes what
 * `ONLY` scopes over and leaves every count identical.
 */
export function keywordPositions(text: string): [string, number][] {
  const words = wordList(text);
  const found: [string, number][] = [];
  for (const keyword of [...FROZEN_KEYWORDS].sort(cmpCodepoint)) {
    const parts = keyword.split(' ');
    for (let index = 0; index + parts.length <= words.length; index += 1) {
      if (parts.every((part, at) => words[index + at] === part)) found.push([keyword, index]);
    }
  }
  return found;
}

// ---- the manifest (§3, §4.1) ----

/** One declared, text-anchored transformation. The values are the manifest's own, unchecked. */
export class Point {
  readonly id: unknown;
  /** `class` in the manifest and in the JSONL row. */
  readonly point_class: unknown;
  readonly rule: unknown;
  readonly op: unknown;
  /** `replace` in the manifest. Not named so here: crabpot would then guard every `.replace()` call. */
  readonly replacements: unknown;
  readonly swap: unknown;
  readonly justification: unknown;
  readonly variants: unknown;

  constructor(
    id: unknown,
    pointClass: unknown,
    rule: unknown,
    op: unknown,
    replacements: unknown,
    swap: unknown,
    justification: unknown,
    variants: unknown,
  ) {
    this.id = id;
    this.point_class = pointClass;
    this.rule = rule;
    this.op = op;
    this.replacements = replacements;
    this.swap = swap;
    this.justification = justification;
    this.variants = variants;
  }
}

export class Manifest {
  readonly rubric: unknown;
  readonly requirement_inventory: unknown[];
  readonly points: Point[];
  readonly materialized_variants: unknown;
  readonly sha256: string;
  readonly path: string;

  constructor(
    rubric: unknown,
    requirementInventory: unknown[],
    points: Point[],
    materializedVariants: unknown,
    sha256: string,
    path: string,
  ) {
    this.rubric = rubric;
    this.requirement_inventory = requirementInventory;
    this.points = points;
    this.materialized_variants = materializedVariants;
    this.sha256 = sha256;
    this.path = path;
  }
}

/**
 * `assets/evals/perturbations/<rubric-name>.yaml`. Measurement INPUT, not a Contract asset: no
 * product code path loads it, and it lives where measurement input lives (`tasks/`, `fixtures/`).
 */
export function defaultManifestPath(rubricName: string): string {
  return pyJoin(assetsRoot(), 'evals', 'perturbations', `${rubricName}.yaml`);
}

/** `v.get(key) or fallback`. */
function getOr(value: unknown, key: string, fallback: unknown): unknown {
  const held = pyGet(value, key, null);
  return pyBool(held) ? held : fallback;
}

/** `repr(v)`. */
function reprOf(value: unknown): string {
  return typeof value === 'string' ? pyRepr(value) : pyStr(value);
}

/** The manifest at `path`, else the shipped one of `rubricName`. */
export function loadManifest(path: string | null = null, rubricName: string | null = null): Manifest {
  if (path === null && rubricName === null) {
    throw new PerturbationError('load_manifest needs a path or a rubric name');
  }
  const file = path === null ? defaultManifestPath(rubricName!) : pyJoin(path);
  if (!pyIsFile(file)) throw new PerturbationError(`perturbation manifest not found: ${file}`);
  const raw = pyReadText(file);
  const data: unknown = parseAssetDocument(raw);
  const points: Point[] = [];
  for (const entry of pyIter(pyItem(data, 'points'))) {
    const pointClass = pyItem(entry, 'class');
    if (!CLASSES.some((known) => pyEq(known, pointClass))) {
      throw new PerturbationError(`point '${pyStr(pyItem(entry, 'id'))}' has unknown class ${reprOf(pointClass)}`);
    }
    points.push(
      new Point(
        pyItem(entry, 'id'),
        pointClass,
        pyItem(entry, 'rule'),
        pyItem(entry, 'op'),
        getOr(entry, 'replace', []),
        pyGet(entry, 'swap', null),
        pyGet(entry, 'justification', null),
        getOr(entry, 'variants', {}),
      ),
    );
  }
  for (const point of points) pyHashable(point.id);
  if (points.some((point, at) => points.slice(0, at).some((before) => pyEq(before.id, point.id)))) {
    throw new PerturbationError(`duplicate point ids in ${file}`);
  }
  return new Manifest(
    pyItem(data, 'rubric'),
    pyIter(pyItem(data, 'requirement_inventory')),
    points,
    getOr(data, 'materialized_variants', {}),
    sha256Text(raw),
    file,
  );
}

// ---- from a point to a template (§3.3, §4.1) ----

/**
 * One declared transformation applied to one template: the perturbed template, or null when the
 * point's anchor is absent from it (§4.1: `applicable: false`). A transformation that fires and
 * changes nothing is an error, and so is an anchor that matches in more places than it claims.
 *
 * Guards 1, 3 and 4 are properties of the point, so they run here, on the public route. Guard 2 is a
 * property of a (point, cell) pair and cannot. `check = false` is the deliberate bypass.
 */
export function applyPoint(point: Point, template: string, check = true): string | null {
  const changed = transform(point, template);
  if (changed === null) return null;
  if (changed === template && point.op !== 'identity') {
    throw new PerturbationError(
      `point '${pyStr(point.id)}' is a no-op on a variant whose anchor it matched — ` +
        'a transformation that changes nothing is an error, not a point',
    );
  }
  if (check) {
    const problems = pointAdmissibilityViolations(point, template, changed);
    if (problems.length > 0) {
      throw new PerturbationError(
        `point '${pyStr(point.id)}' is inadmissible (spec §3.3 step 3): it ` +
          `${problems.join('; it ')} — a point that is not meaning-preserving ` +
          'measures a requirement edit, not a perturbation. Pass check=False to apply it anyway.',
      );
    }
  }
  return changed;
}

/** The perturbed template before any check, null where the anchor is absent: what guard 2 measures. */
export function transform(point: Point, template: string): string | null {
  const op = point.op;
  if (op === 'identity') return template;
  if (op === 'strip-trailing-newline') return template.endsWith('\n') ? template.slice(0, -1) : null;
  if (op === 'append-trailing-newline') return `${template}\n`;
  if (op === 'replace') {
    let changed = template;
    for (const pair of pyIter(point.replacements)) {
      const next = replaceOnce(point.id, changed, pair);
      if (next === null) return null;
      changed = next;
    }
    return changed;
  }
  if (op === 'swap') return swapSides(point.id, template, pyBool(point.swap) ? point.swap : {});
  throw new PerturbationError(`point '${pyStr(point.id)}' has unknown op ${reprOf(op)}`);
}

/** One `from` -> `to` pair applied, or null when `from` is absent. */
function replaceOnce(pointId: unknown, template: string, pair: unknown): string | null {
  const anchor = pyItem(pair, 'from');
  const replacement = pyItem(pair, 'to');
  const count = pyCount(template, anchor);
  if (count === 0) return null;
  if (pyGet(pair, 'occurrences', 1) !== 'all' && count !== 1) {
    throw new PerturbationError(
      `point '${pyStr(pointId)}' anchor occurs ${count} times but claims one — ` +
        'an ambiguous anchor silently perturbs the wrong place',
    );
  }
  return pySubstitute(template, anchor, replacement);
}

const SENTINEL = '\x00bantamkit-swap\x00';

function swapSides(pointId: unknown, template: string, swap: unknown): string | null {
  const a = pyItem(swap, 'a');
  const b = pyItem(swap, 'b');
  if (!pyIn(a, template) || !pyIn(b, template)) return null;
  for (const side of [a, b]) {
    const count = pyCount(template, side);
    if (count !== 1) {
      throw new PerturbationError(`point '${pyStr(pointId)}' swap anchor occurs ${count} times but claims one`);
    }
  }
  if (template.includes(SENTINEL)) {
    throw new PerturbationError(`point '${pyStr(pointId)}': template contains the swap sentinel`);
  }
  return pySubstitute(pySubstitute(pySubstitute(template, a, SENTINEL), b, a), SENTINEL, b);
}

// ---- the guards (§3.3 step 3) ----

/** The words in one set and not in the other. */
function differingWords(left: Set<string>, right: Set<string>): string[] {
  return [...[...left].filter((word) => !right.has(word)), ...[...right].filter((word) => !left.has(word))];
}

/** Each word once, in code point order. */
function sortedWords(words: string[]): string[] {
  return [...new Set(words)].sort(cmpCodepoint);
}

/**
 * Reading 1 of "the words this point moves": the symmetric difference of the base and perturbed
 * TEMPLATE word sets, §3.3's Test sentence read literally. A word dropped from one clause that still
 * occurs elsewhere has not left the critic's input, so it is not counted.
 */
export function wholeTextMovedWords(base: string, perturbed: string): string[] {
  return sortedWords(differingWords(wordSet(base), wordSet(perturbed)));
}

/**
 * Reading 2: the symmetric difference of the point's own `from`/`to` strings (§3.3 step 4). It is
 * blind to any op but `replace`, and to a substitution that lands inside a word.
 */
export function substitutionPairMovedWords(point: Point): string[] {
  const moved: string[] = [];
  for (const pair of pyIter(point.replacements)) {
    moved.push(...differingWords(wordSet(pyItem(pair, 'from') as string), wordSet(pyItem(pair, 'to') as string)));
  }
  return sortedWords(moved);
}

/**
 * Both readings, by name. Ruled 2026-08-12, after they were found to disagree on `P2-asks-requests`:
 * compute both, report both, declare neither wrong. Neither is a superset of the other.
 */
export function movedWords(point: Point, base: string, perturbed: string): Record<string, string[]> {
  return {
    'whole-text': wholeTextMovedWords(base, perturbed),
    'substitution-pair': substitutionPairMovedWords(point),
  };
}

/**
 * The decision rule when the readings disagree: taint if EITHER flags. A tainted point that reads
 * clean is what guard 2 exists to prevent; a false taint only costs the attribution claim a point.
 */
export function guardUnion(readings: Record<string, string[]>): string[] {
  const words: string[] = [];
  for (const reading of Object.values(readings)) words.push(...reading);
  return sortedWords(words);
}

/**
 * Guard 2 against one text, both readings: a paraphrase that changes a token shared with the task
 * changes the mechanism under test (RB-P4). `cellGuardViolations` is what a run calls.
 */
export function sharedTokenViolations(
  point: Point,
  text: string,
  base: string,
  perturbed: string | null = null,
): Record<string, string[]> {
  // An absent anchor: this point moves nothing here.
  const changed = perturbed ?? transform(point, base) ?? base;
  const held = wordSet(text);
  const moved = movedWords(point, base, changed);
  const shared: Record<string, string[]> = {};
  for (const reading of READINGS) shared[reading] = moved[reading]!.filter((word) => held.has(word));
  return shared;
}

/** How often each frozen keyword stands in `text`. */
function keywordCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of text.match(FROZEN_KEYWORD) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/**
 * Guards 1, 3 and 4: what makes a point inadmissible on ANY cell. Unlike guard 2 they need no cell,
 * and a run has nothing to salvage from such a point, so they are raised, not reported.
 */
export function pointAdmissibilityViolations(point: Point, base: string, perturbed: string): string[] {
  const problems: string[] = [];
  for (const literal of FROZEN_LITERALS) {
    if (pyCount(perturbed, literal) !== pyCount(base, literal)) {
      problems.push(`moves the frozen contract literal ${pyRepr(literal)}`);
    }
  }
  if (point.point_class !== 'paraphrase') return problems;
  const before = keywordCounts(base);
  const after = keywordCounts(perturbed);
  for (const word of FROZEN_KEYWORDS) {
    if ((after.get(word) ?? 0) !== (before.get(word) ?? 0)) problems.push(`moves the frozen keyword ${pyRepr(word)}`);
  }
  if (point.op !== 'replace' || pyLen(point.replacements) !== 1) {
    problems.push('is not one sentence expressed as one literal from -> to pair');
    return problems;
  }
  const pair = pyItem(point.replacements, 0);
  const anchor = pyItem(pair, 'from') as string;
  const replacement = pyItem(pair, 'to') as string;
  if (!pyEq(keywordPositions(anchor), keywordPositions(replacement))) {
    problems.push(
      'moves a frozen keyword within the instance it edits, changing what the directive scopes over',
    );
  }
  if (spansASentenceBoundary(anchor)) problems.push('spans more than one sentence (the from side)');
  if (spansASentenceBoundary(replacement)) problems.push('spans more than one sentence (the to side)');
  return problems;
}

/** What guard 2 reads of a cell: the frozen task's prompt and the recorded answer. */
export interface CellText {
  readonly prompt: string;
  readonly output: string;
}

/** Guard 2 against a whole cell: §3.3 names the `{task}` AND the `{output}`, and a run holds both. */
export function cellGuardViolations(
  point: Point,
  cell: CellText,
  base: string,
  perturbed: string | null = null,
): Record<string, string[]> {
  const task = sharedTokenViolations(point, cell.prompt, base, perturbed);
  const output = sharedTokenViolations(point, cell.output, base, perturbed);
  const found: Record<string, string[]> = {};
  for (const reading of READINGS) found[reading] = sortedWords([...task[reading]!, ...output[reading]!]);
  return found;
}

/** One (point, variant) entry of a materialized manifest. */
export interface Materialized {
  applicable: boolean;
  sha256?: string;
  diff?: string;
}

/**
 * Per point, per variant: applicability, the resulting template's sha and a diff, so that a reader
 * audits the exact bytes without running anything. `[id, [label, entry][]]` rows in the order given:
 * an id is the manifest's own value, and an object would put `1` before `W1`.
 */
export function materializeManifest(
  points: readonly Point[],
  templates: readonly (readonly [string, string])[],
): [unknown, [string, Materialized][]][] {
  const rows: [unknown, [string, Materialized][]][] = [];
  for (const point of points) {
    pyHashable(point.id);
    const variants: [string, Materialized][] = [];
    for (const [label, base] of templates) {
      const changed = applyPoint(point, base);
      if (changed === null) variants.push([label, { applicable: false }]);
      else {
        const diff = unifiedDiff(base, changed, label, pyStr(point.id));
        variants.push([label, { applicable: true, sha256: sha256Text(changed), diff }]);
      }
    }
    rows.push([point.id, variants]);
  }
  return rows;
}
