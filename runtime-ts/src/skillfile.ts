/**
 * The Agent Skills file (#206, X9): parse, validate, hash, render, atomic write, undo.
 *
 * Port of `runtime-py/src/bantamkit/skillfile.py`; the module docstring there is the design
 * note (the directory shape, the hash reading R8, why one refusal sentence covers every
 * unreadable frontmatter). `tools/conformance/suites/skill-file.mjs` compares the two.
 *
 * Every count here is in CODE POINTS (`[...s].length`), never UTF-16 units or bytes, and
 * every sort is by code point (`cmpCodepoint`), because Python's `len` and `sorted` are.
 */
import { oneLine } from './textutil.js';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { isInside } from './memory/atomicwrite.js';
import { FactParseError, isTextKey, MAX_FRONTMATTER, parseFrontmatterFlat, wellFormed } from './memory/factfile.js';
import { pyHome, pyRealpath } from './memory/pyfs.js';
import { PyScalar } from './memory/pyyaml.js';
import { isOsError } from './oserror.js';
import { renameSync } from './osfs.js';
import { dumpJsonJs, parseJsonJs, type PyJsDocument } from './pyjson.js';
import { cmpCodepoint, pyRepr, pyRstripChars, pyStrip } from './pysem.js';
import { readRegular } from './regularfile.js';
import { exclusive, removeDeadTemp } from './storage/lock.js';
import { parseNow } from './storage/retention.js';

export const NAME_MAX = 64;
export const DESC_MAX = 1024;
export const BODY_MAX_LINES = 500;
export const GENERIC_NAMES: readonly string[] = ['helper', 'helpers', 'util', 'utils'];
export const HASH_KEY = 'bantamkit-sha256';
export const KEY_PREFIX = 'bantamkit-';
export const SKILL_FILE = 'SKILL.md';
export const ABSENT_MARKER = '.bantamkit-absent';
export const STATE_NAME = 'skills-state.json';
export const STATE_VERSION = 1;

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PLAIN_WORDS: readonly string[] = ['yes', 'no', 'on', 'off', 'true', 'false', 'null'];
const HASH_LINE = /^[ \t]*bantamkit-sha256:/;
const HEADING_BREAK = /^#{1,2}(?:[ \t]|$)/;
const BACKUP_NAME = /^(\d{8}T\d{6}\.\d{3}Z)(?:-(\d+))?$/;

/** One counter per process: a temp name is `<target>.<kind>-<pid>-<n>`, never random. */
let counter = 0;

export class SkillFileError extends Error {
  override name = 'SkillFileError';
}

/** A metadata value as the frontmatter reader produced it; `validate` judges it. */
export type MetaValue = unknown;

export interface SkillDoc {
  name: string;
  description: string;
  metadata: Record<string, MetaValue>;
  body: string;
}

const cpLen = (s: string): number => [...s].length;
const lf = (s: string): string => s.split('\r\n').join('\n');

function isMapping(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof PyScalar);
}

/** `well_formed_value` over a metadata value the store's reader left nested (#212). */
function wellFormedDeep(v: unknown): unknown {
  if (typeof v === 'string') return wellFormed(v);
  if (Array.isArray(v)) return v.map(wellFormedDeep);
  if (isMapping(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[wellFormed(k)] = wellFormedDeep(x);
    return out;
  }
  return v;
}

// ---------------------------------------------------------------------------- parse

export function parseSkill(text: string): SkillDoc {
  text = lf(text);
  if (text.startsWith('﻿')) text = text.slice(1);
  const parts = splitFront(text);
  if (parts === null || parts[0] !== '') {
    throw new SkillFileError('SKILL.md has no frontmatter at the top of the file');
  }
  if (parts[1].length > MAX_FRONTMATTER) {
    throw new SkillFileError(`SKILL.md frontmatter has ${parts[1].length} characters, and at most ${MAX_FRONTMATTER} are read`);
  }
  // #316 G6 (J94-2, owner ruling 2026-11-29, items 1-9: Node as Python): what PyYAML refuses
  // in a frontmatter is refused here with the reference's sentence, before the codec reads it.
  if (!printable(parts[1])) throw new SkillFileError(UNREADABLE);
  let front = placeNonTextKeys(parts[1]);
  let got = readFront(front.text);
  // a placeholder read as text, not as a key, stood inside a quoted scalar: read it unplaced
  if (front.placed.length > 0 && holdsText(got.meta, NONTEXT)) {
    front = { text: parts[1], placed: [] };
    got = readFront(front.text);
  }
  const meta = got.meta;
  if (breakRefused(got.seen)) throw new SkillFileError(UNREADABLE);
  // a key PyYAML reads as a bool or a null (`yes:`, `null:`) is no `str` key there
  if (!Object.keys(meta).every((k) => isTextKey(k))) throw new SkillFileError(UNREADABLE);
  const name = meta.name;
  if (typeof name !== 'string') throw new SkillFileError('SKILL.md has no string name');
  let description = meta.description;
  if (description === undefined || description === null) description = '';
  if (typeof description !== 'string') throw new SkillFileError('SKILL.md description is not a string');
  let metadata = meta.metadata;
  if (metadata === undefined || metadata === null) metadata = {};
  if (!isMapping(metadata)) throw new SkillFileError('SKILL.md metadata is not a mapping');
  // a metadata key PyYAML reads as no `str` (`1:`, `~:`, `yes:`): the reference's sentence
  if (!Object.keys(metadata).every((k) => !front.placed.includes(k) && isTextKey(k))) {
    throw new SkillFileError('SKILL.md metadata is not a mapping');
  }
  // a `__proto__:` key is never one of `md`'s own keys (assigning it sets the prototype, or is
  // ignored for a string): skipped by name, the same record (#316 G6, J94-4: the generated Python
  // has no prototype to set; owner ruling 2026-11-30 (c), Python as Node)
  const md: Record<string, MetaValue> = {};
  for (const [k, v] of Object.entries(metadata)) if (k !== '__proto__') md[k] = wellFormedDeep(v);
  return { name, description, metadata: md, body: pyStrip(parts[2]) };
}

// ------------------------------------------------- what PyYAML refuses (J94-2, ruling 1)
//
// The reference reads a frontmatter with PyYAML (`yaml.scan` + `yaml.safe_load`), the port
// with the fact-file codec. Owner ruling 2026-11-29 (#316 G6, J94-1 items 1-9, Node as
// Python): what PyYAML refuses is refused here too, with the reference's sentences. Three
// rules, each measured against the reference (`docs/porting.md`, G6):
//   1. PyYAML's reader refuses the whole stream when it holds a character outside
//      `Reader.NON_PRINTABLE`'s complement: NUL and the C0 controls but tab, LF and CR; DEL;
//      the C1 controls but U+0085; a lone surrogate; U+FFFE and U+FFFF (`printable`).
//   2. A key PyYAML resolves to no `str` (`1`, `~`, `1.5`, `yes`, `null`, ...): at the top the
//      frontmatter is unreadable, under `metadata` the metadata is not a mapping. The codec
//      only takes letter keys, so such a nested key is read here under a placeholder name
//      first and named afterwards, where the reference names it (`placeNonTextKeys`).
//   3. CR, U+0085, U+2028 and U+2029 are LINE BREAKS to YAML 1.1 and plain characters to the
//      codec. Where the break puts what follows at a column PyYAML cannot read (a plain
//      scalar, a comment or a block scalar broken onto column 0 with no `key:` there), the
//      reference refuses the file (`breakRefused`). Where PyYAML reads on (a folded
//      continuation, a quoted scalar, a flow sequence), the port keeps reading as it did: the
//      values differ there, a divergence J94-2 reported and did not rule on.

const UNREADABLE = 'SKILL.md frontmatter is not a readable mapping';
/** The placeholder key's prefix (`placeNonTextKeys`). */
const NONTEXT = '__bantamkit_nontext_';
/** The characters YAML 1.1 breaks a line at, besides LF (CRLF is LF by now). */
const YAML11_BREAKS = '\r\u0085\u2028\u2029';
const isBreak = (ch: string | undefined): boolean => ch !== undefined && ch !== '' && YAML11_BREAKS.includes(ch);
const TOP_KEY = /^([A-Za-z_][A-Za-z0-9_-]*):/;
const EMPTY_VALUE = /^(?: +(?:#[^\n]*)?)?$/;
const BLANK_LINE = /^ *(?:#[^\n]*)?$/;
const NESTED_KEY = /^( +)([A-Za-z_][A-Za-z0-9_-]*):(?= |$)/;
/** A plain YAML key the codec's pattern does not take: no indicator first, the first `: ` ends it. */
const PLAIN_KEY = /^( +)((?:[^ \t\r\u0085\u2028\u2029\-?:,[\]{}#&*!|>'"%@`]|[-?:](?=[^ \t\r\u0085\u2028\u2029]))[^\n]*?) *:(?= |$)/;

/** False when `text` holds a character PyYAML's reader refuses (rule 1). */
function printable(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c === 0x09 || c === 0x0a || c === 0x0d || c === 0x85) continue;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || c >= 0x10000) continue;
    return false;
  }
  return true;
}

/** Whether a plain key resolves to no `str` in PyYAML; a key its resolver raises on is left alone. */
function nonText(key: string): boolean {
  if (key.includes(' #') || key.includes('\t')) return false;
  try {
    return !isTextKey(key);
  } catch {
    return false;
  }
}

interface Front {
  /** The frontmatter with each nested non-`str` key renamed, for the codec. */
  text: string;
  /** The placeholder names, in order. */
  placed: string[];
}

/**
 * Rule 2's nested half: each line of a nested mapping (the lines right below an empty-valued
 * top-level key, at one indent, as the codec reads them) whose key PyYAML resolves to no
 * `str` gets a placeholder key the codec reads, so the rest is read exactly as it was and the
 * reference's sentence is answered at the reference's step.
 */
function placeNonTextKeys(front: string): Front {
  const lines = front.split('\n');
  const placed: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const key = TOP_KEY.exec(lines[i]!);
    if (key === null || !EMPTY_VALUE.test(lines[i]!.slice(key[0].length))) continue;
    let indent = -1;
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j]!;
      const known = NESTED_KEY.exec(line);
      let at: number;
      if (known !== null) {
        at = known[1]!.length;
        if (indent !== -1 && at !== indent) break;
      } else {
        const m = PLAIN_KEY.exec(line);
        if (m === null || !nonText(m[2]!)) break;
        at = m[1]!.length;
        if (indent !== -1 && at !== indent) break;
        const ph = `${NONTEXT}${placed.length}__`;
        placed.push(ph);
        lines[j] = `${m[1]!}${ph}:${line.slice(m[0].length)}`;
      }
      indent = at;
      i = j;
    }
  }
  if (placed.length === 0 || placed.some((ph) => front.includes(ph))) return { text: front, placed: [] };
  return { text: lines.join('\n'), placed };
}

/** Where a break stands, as PyYAML scans it: what the line after it may hold. */
interface BreakAt {
  /** `quoted`: a quoted scalar or a flow sequence; `plain`, `comment`, `block` (a block scalar's content). */
  kind: 'quoted' | 'plain' | 'comment' | 'block';
  /** The indent of the mapping the value belongs to (0 at the top, the nested indent below). */
  m: number;
  /** A block scalar's content indent. */
  b: number;
  /** Inside a block sequence, where a `- ` at column 0 is the next item. */
  seq: boolean;
  /** A plain scalar the codec wraps onto the next line (a comment cutting it is refused). */
  wraps: boolean;
  /** After a key whose value has not started: a deeper line or a `- ` is its value. */
  pending: boolean;
}

/** Rule 3: whether a YAML 1.1 line break in `front` makes PyYAML refuse it (the codec read it). */
function breakRefused(front: string): boolean {
  const found = breaksOf(front);
  for (let i = 0; i < found.length; i += 1) {
    const [p, at] = found[i]!;
    if (at.kind === 'quoted') {
      if (marksDocument(front, p + 1)) return true;
      continue;
    }
    // `:` and a break is a value indicator to PyYAML: `mapping values are not allowed here`
    if (at.kind === 'plain' && !at.seq && front[p - 1] === ':') return true;
    // Breaks with nothing but spaces between them are followed by the same line: judged once.
    const next = found[i + 1];
    if (next !== undefined && next[1] === at && spacesFrom(front, p + 1) === next[0]) continue;
    if (judge(front, p, at)) return true;
  }
  return false;
}

/** Whether `---` or `...` and a blank stand at `s`. */
function marksDocument(front: string, s: number): boolean {
  const mark = front.slice(s, s + 3);
  return (mark === '---' || mark === '...') && (s + 3 >= front.length || ' \t\n'.includes(front[s + 3]!) || isBreak(front[s + 3]));
}

/** The index after the spaces that start at `s`. */
function spacesFrom(front: string, s: number): number {
  let at = s;
  while (front[at] === ' ') at += 1;
  return at;
}

/**
 * `front` with each line break that ends a COMMENT, or stands before a value's first
 * character, made a `\n`: what PyYAML scans there is then what the codec reads (what follows
 * is a line of its own). Answered unchanged when there is none.
 */
function cutComments(front: string): string {
  const cuts = breaksOf(front).filter((x) => x[1].kind === 'comment').map((x) => x[0]);
  if (cuts.length === 0) return front;
  let out = '';
  let from = 0;
  for (const p of cuts) {
    out += front.slice(from, p) + '\n';
    from = p + 1;
  }
  return out + front.slice(from);
}

/** Every YAML 1.1 line break in `front`, in order, with where it stands (`BreakAt`). */
function breaksOf(front: string): Array<[number, BreakAt]> {
  const found: Array<[number, BreakAt]> = [];
  let any = false;
  for (const ch of YAML11_BREAKS) if (front.includes(ch)) any = true;
  if (!any) return found;
  const lines = front.split('\n');
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }
  /** Every break in `lines[li]` from column `from` to `to`, standing `at`. */
  const scan = (li: number, from: number, to: number, at: BreakAt): void => {
    const l = lines[li]!;
    for (let c = from; c < to && c < l.length; c += 1) {
      if (isBreak(l[c])) found.push([starts[li]! + c, at]);
    }
  };
  /** A value from column `col` of line `li`; answers the line after it. */
  const value = (li: number, col: number, m: number, seq: boolean, wrap: boolean): number => {
    const l = lines[li]!;
    let c = col;
    while (l[c] === ' ') c += 1;
    const ch = l[c];
    if (ch === undefined) return li + 1;
    if (isBreak(ch)) {
      // a break before the value's first character: the value starts on the line after it
      scan(li, c, c + 1, { kind: 'comment', m, b: 0, seq, pending: true, wraps: false });
      return li + 1;
    }
    if (ch === '#') {
      scan(li, c, l.length, { kind: 'comment', m, b: 0, seq, pending: true, wraps: false });
      return li + 1;
    }
    if (ch === '"' || ch === "'") {
      // to the closing quote, over lines when the codec reads it so
      let k = li;
      let p = c + 1;
      for (;;) {
        const t = lines[k]!;
        let close = -1;
        for (let q = p; q < t.length; q += 1) {
          if (ch === '"' && t[q] === '\\') {
            q += 1;
            continue;
          }
          if (t[q] === ch) {
            if (ch === "'" && t[q + 1] === "'") {
              q += 1;
              continue;
            }
            close = q;
            break;
          }
        }
        scan(k, p, close === -1 ? t.length : close, { kind: 'quoted', m, b: 0, seq, wraps: false, pending: false });
        if (close !== -1) {
          scan(k, close + 1, t.length, { kind: 'comment', m, b: 0, seq, wraps: false, pending: false });
          return k + 1;
        }
        if (!wrap || k + 1 >= lines.length) return k + 1;
        k += 1;
        p = 0;
      }
    }
    if (ch === '[') {
      const close = l.indexOf(']', c);
      scan(li, c, close === -1 ? l.length : close, { kind: 'quoted', m, b: 0, seq, wraps: false, pending: false });
      if (close !== -1) scan(li, close + 1, l.length, { kind: 'comment', m, b: 0, seq, wraps: false, pending: false });
      return li + 1;
    }
    if (ch === '|' || ch === '>') {
      if (!wrap) return li + 1;
      // an explicit indentation indicator is relative to the mapping (`|2`, `|-2`, `|2-`)
      const digit = /^[|>](?:[+-]?([1-9])|([1-9])[+-]?)/.exec(l.slice(c));
      let k = li + 1;
      let b = digit === null ? -1 : m + Number(digit[1] ?? digit[2]);
      while (k < lines.length && (lines[k]!.startsWith(' ') || lines[k] === '')) {
        const t = lines[k]!;
        if (b === -1 && !/^ *$/.test(t)) b = t.length - t.replace(/^ +/, '').length;
        k += 1;
      }
      for (let q = li + 1; q < k; q += 1) scan(q, 0, lines[q]!.length, { kind: 'block', m, b: b === -1 ? 1 : b, seq, wraps: false, pending: false });
      return k;
    }
    // plain, and its wrapped lines
    let k = li;
    let p = c;
    for (;;) {
      const t = lines[k]!;
      const hash = t.indexOf(' #', p);
      const wraps = hash === -1 && wrap && k + 1 < lines.length && lines[k + 1]!.startsWith(' ') && !/^[ \t]*$/.test(lines[k + 1]!);
      scan(k, p, hash === -1 ? t.length : hash, { kind: 'plain', m, b: 0, seq, wraps, pending: false });
      if (hash !== -1) {
        scan(k, hash, t.length, { kind: 'comment', m, b: 0, seq, wraps: false, pending: false });
        return k + 1;
      }
      if (!wraps) return k + 1;
      k += 1;
      p = 0;
    }
  };
  let pending = false; // a key whose value has not started: what follows a break may be its value
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (BLANK_LINE.test(l)) {
      scan(i, 0, l.length, { kind: 'comment', m: 0, b: 0, seq: false, pending, wraps: false });
      i += 1;
      continue;
    }
    const key = TOP_KEY.exec(l);
    if (key === null) {
      i += 1;
      continue;
    }
    pending = false;
    const rest = l.slice(key[0].length);
    if (!EMPTY_VALUE.test(rest)) {
      i = rest.startsWith(' ') ? value(i, key[0].length, 0, false, true) : i + 1;
      continue;
    }
    // an empty value: a block sequence (after blank lines), a nested mapping, or null
    scan(i, key[0].length, l.length, { kind: 'comment', m: 0, b: 0, seq: false, pending: true, wraps: false });
    let g = i + 1;
    while (g < lines.length && BLANK_LINE.test(lines[g]!)) g += 1;
    if (g < lines.length && /^-(?: |$)/.test(lines[g]!)) {
      for (let q = i + 1; q < g; q += 1) scan(q, 0, lines[q]!.length, { kind: 'comment', m: 0, b: 0, seq: false, pending: true, wraps: false });
      let k = g;
      while (k < lines.length) {
        const t = lines[k]!;
        if (/^-(?: |$)/.test(t)) k = value(k, 1, 0, true, true);
        else if (BLANK_LINE.test(t)) {
          scan(k, 0, t.length, { kind: 'comment', m: 0, b: 0, seq: true, wraps: false, pending: false });
          k += 1;
        } else break;
      }
      i = k;
      continue;
    }
    let k = i + 1;
    let indent = -1;
    while (k < lines.length) {
      const n = NESTED_KEY.exec(lines[k]!);
      if (n === null || (indent !== -1 && n[1]!.length !== indent)) break;
      indent = n[1]!.length;
      value(k, n[0].length, indent, false, false);
      k += 1;
    }
    if (k === i + 1) pending = true;
    i = k;
  }
  return found;
}

/**
 * Whether PyYAML refuses the line a break at `p` starts, outside a quoted scalar (inside one only
 * a document marker at column 0 is refused: `breakRefused`). PyYAML reads the text after the
 * break (blank lines stepped over) as a new line at column `n`, and refuses it unless it is:
 * a plain scalar's continuation (deeper than its mapping), a block scalar's content (at its
 * indent), a comment (not cutting a plain scalar the codec wraps on), the next sequence item, a
 * complex key, a final document end, or a key holding its `:` at its mapping's column (or at
 * column 0). After a key whose value has not started, a line deeper than column 0, a `- ` or a
 * block scalar is that value: read on, as the reference reads it (a value divergence J94-2
 * reported).
 */
function judge(front: string, p: number, at: BreakAt): boolean {
  let s = p + 1;
  let n = 0;
  for (;;) {
    n = spacesFrom(front, s) - s;
    if (isBreak(front[s + n])) {
      s = s + n + 1;
      continue;
    }
    break;
  }
  const t = front[s + n];
  if (t === undefined || t === '\n') return false;
  if (t === '#') return at.kind === 'plain' && at.wraps;
  if (at.kind === 'plain' && n > at.m) return false;
  if (at.kind === 'block' && n >= at.b) return false;
  if (t === '\t' && at.kind === 'plain') return false;
  let e = s + n;
  while (e < front.length && front[e] !== '\n' && !isBreak(front[e])) e += 1;
  const r = front.slice(s + n, e);
  // the value of a key that has none yet: a deeper node, a sequence at its column, or a block
  // scalar at column 0 under a top-level key; refused when it starts with what PyYAML refuses
  // as a node (an anchor, an alias, a tag, a flow mapping: the tokens `parse_skill` refuses;
  // `@` and a backquote: no token at all) or a block scalar header PyYAML cannot read
  if (at.pending && t !== '\t') {
    const item = /^-(?= |$)/.test(r);
    if (n > at.m || (n === at.m && item) || (n === 0 && at.m === 0 && /^[|>]/.test(r))) {
      const node = item ? r.slice(1).replace(/^ +/, '') : r;
      if (/^[&*!{@`]/.test(node)) return true;
      return /^[|>]/.test(node) && !/^[|>](?:[+-]?[1-9]?|[1-9][+-])(?:[ \t]+(?:#.*)?)?$/.test(node);
    }
  }
  // a line deeper than its mapping that is no continuation: PyYAML finds a node where a key belongs
  if (n > at.m) return true;
  const kv = /^(.*?) *:(?=[ \t]|$)/.exec(r);
  // a key at column 0 that is empty or no `str` (`1:`, `yes:`) is a top-level key the reference refuses
  if (kv !== null) return n === 0 ? kv[1] === '' || nonText(kv[1]!) : n !== at.m;
  // a complex key (`? x`): refused when the key is empty or no `str`, as a `key:` is
  const complex = /^\?(?:[ \t]+(.*))?$/.exec(r);
  if (complex !== null) {
    const k = pyRstripChars(complex[1] ?? '', ' \t');
    return n === 0 && (k === '' || nonText(k));
  }
  if (at.seq && n === 0 && /^-(?= |$)/.test(r)) return false;
  if (n === 0 && /^\.\.\.(?:[ \t]+(?:#[^\n]*)?)?$/.test(r)) {
    // a document end: read on when nothing but blank and comment lines follows it
    return !front.slice(e).split(/[\n\r\u0085\u2028\u2029]/).every((l) => /^[ \t]*(?:#.*)?$/.test(l));
  }
  return true;
}

/**
 * The codec's read of a frontmatter, and the text it read. A comment ends at a YAML 1.1 break:
 * what follows it is read as the line PyYAML reads (`cutComments`) when the codec reads that;
 * else the text as it stands is read and its breaks are judged (`judge`).
 */
function readFront(text: string): { meta: Record<string, unknown>; seen: string } {
  const cut = cutComments(text);
  if (cut !== text) {
    try {
      return { meta: parseFrontmatterFlat(cut) as Record<string, unknown>, seen: cut };
    } catch (e) {
      if (!(e instanceof FactParseError)) throw e;
    }
  }
  try {
    return { meta: parseFrontmatterFlat(text) as Record<string, unknown>, seen: text };
  } catch (e) {
    if (e instanceof FactParseError) throw new SkillFileError(UNREADABLE);
    throw e;
  }
}

/** Whether any string value (at any depth, in a list too) holds `needle`. */
function holdsText(v: unknown, needle: string): boolean {
  if (typeof v === 'string') return v.includes(needle);
  if (Array.isArray(v)) return v.some((x) => holdsText(x, needle));
  if (isMapping(v)) return Object.keys(v).some((k) => holdsText(v[k], needle));
  return false;
}

/** `text.split("---\n", 2)` when it yields three parts, else null. */
function splitFront(text: string): [string, string, string] | null {
  const a = text.indexOf('---\n');
  if (a === -1) return null;
  const b = text.indexOf('---\n', a + 4);
  if (b === -1) return null;
  return [text.slice(0, a), text.slice(a + 4, b), text.slice(b + 4)];
}

export function bodyLines(body: string): number {
  return body === '' ? 0 : body.split('\n').length;
}

export function hasSteps(body: string): boolean {
  // One pass (J94-4P): the first `## Steps` line opens the section; past it, a heading break
  // answers false (only a line starting `#` can be one) and a line holding anything but blanks
  // (anything left once its leading `[ \t]` run is gone) true.
  let inSteps = false;
  for (const line of body.split('\n')) {
    if (!inSteps) {
      inSteps = line.startsWith('## Steps') && line.slice(8).replace(/^[ \t]+/, '') === '';
      continue;
    }
    if (line.startsWith('#') && HEADING_BREAK.test(line)) return false;
    if (line.replace(/^[ \t]+/, '') !== '') return true;
  }
  return false;
}

export function validate(doc: SkillDoc, dirname: string | null = null): string[] {
  // The record's fields read once each, in the order the rules read them (J94-4P: `doc` is a
  // plain record; in `validateFields` the three strings are proven `str`s in the generated Python).
  return validateFields(doc.name, doc.description, doc.body, doc.metadata, dirname);
}

function validateFields(
  name: string,
  description: string,
  body: string,
  metadata: Record<string, unknown>,
  dirname: string | null,
): string[] {
  const out: string[] = [];
  if (cpLen(name) > NAME_MAX || !NAME_RE.test(name)) {
    out.push(`name ${pyRepr(name)} must be 1-${NAME_MAX} characters of a-z, 0-9 and single inner hyphens`);
  } else if (GENERIC_NAMES.includes(name)) {
    out.push(`name ${pyRepr(name)} is a generic word; name the action instead`);
  }
  if (dirname !== null && dirname !== name) {
    out.push(`name ${pyRepr(name)} does not match its directory ${pyRepr(dirname)}`);
  }
  const d = cpLen(description);
  if (d > DESC_MAX) out.push(`description is ${d} characters; at most ${DESC_MAX}`);
  const n = bodyLines(body);
  if (n > BODY_MAX_LINES) out.push(`body is ${n} lines; at most ${BODY_MAX_LINES}`);
  for (const key of Object.keys(metadata).sort(cmpCodepoint)) {
    if (typeof metadata[key] !== 'string') out.push(`metadata ${key} must be a string`);
  }
  if (!hasSteps(body)) out.push('## Steps is missing or empty');
  return out;
}

// ----------------------------------------------------------------------------- hash

export function canonicalHash(text: string): string {
  text = wellFormed(lf(text));
  const parts = splitFront(text);
  if (parts !== null && (parts[0] === '' || parts[0] === '﻿')) {
    // A for-of, not `.map` (J94-4P): each `l` is then a proven string where it is read.
    const lines: string[] = [];
    for (const l of parts[1].split('\n')) {
      const m = HASH_LINE.exec(l);
      lines.push(m === null ? l : `${m[0]} ""`);
    }
    text = `${parts[0]}---\n${lines.join('\n')}---\n${parts[2]}`;
  }
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

export function isEdited(text: string): boolean {
  let stored: unknown;
  try {
    stored = parseSkill(text).metadata[HASH_KEY];
  } catch (e) {
    if (e instanceof SkillFileError) return true;
    throw e;
  }
  return typeof stored !== 'string' || stored !== canonicalHash(text);
}

export function stamp(text: string, metadataUpdates: Record<string, string>): string {
  const doc = parseSkill(text);
  for (const key of Object.keys(metadataUpdates).sort(cmpCodepoint)) {
    if (!key.startsWith(KEY_PREFIX)) throw new SkillFileError(`metadata key ${pyRepr(key)} is not a ${KEY_PREFIX} key`);
    if (typeof metadataUpdates[key] !== 'string') throw new SkillFileError(`metadata ${key} must be a string`);
  }
  const metadata: Record<string, MetaValue> = { ...doc.metadata, ...metadataUpdates };
  metadata[HASH_KEY] = '';
  const draft: SkillDoc = { name: doc.name, description: doc.description, metadata, body: doc.body };
  metadata[HASH_KEY] = canonicalHash(render(draft));
  return render(draft);
}

// --------------------------------------------------------------------------- render

const ESCAPES: Record<string, string> = {
  '"': '\\"',
  '\\': '\\\\',
  '\n': '\\n',
  '\t': '\\t',
  '\r': '\\r',
  '\b': '\\b',
  '\f': '\\f',
};
const ESCAPED = new Set([0x2028, 0x2029, 0xfeff, 0xfffe, 0xffff]);
// Every unit `yamlQuote`'s loop does not copy as it is (`ESCAPES`' keys are `"`, `\\` and controls).
const QUOTE_CHANGES = /["\\\x00-\x1f\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff\ud800-\udfff]/;

/** A one-line YAML double-quoted scalar both readers take back as `s` (see the reference). */
export function yamlQuote(s: string): string {
  // J94-4P: a string holding no unit the loop below would write otherwise (an `ESCAPES` key, a
  // control, C1, an `ESCAPED` code point or any surrogate unit, an astral pair's included) is its
  // characters as they are, between the quotes.
  if (!QUOTE_CHANGES.test(s)) return `"${s}"`;
  // Gathered as parts and joined once, as the reference gathers it (J94-4P).
  const parts: string[] = ['"'];
  for (const ch of s) {
    const o = ch.codePointAt(0)!;
    const esc = ESCAPES[ch];
    if (esc !== undefined) parts.push(esc);
    else if (o < 0x20 || (o >= 0x7f && o <= 0x9f) || (o >= 0x2028 && ESCAPED.has(o)) || (o >= 0xd800 && o <= 0xdfff)) {
      parts.push(`\\u${o.toString(16).padStart(4, '0')}`);
    } else parts.push(ch);
  }
  parts.push('"');
  return parts.join('');
}

function nameScalar(name: string): string {
  const plain = NAME_RE.test(name) && name[0]! >= 'a' && name[0]! <= 'z' && !PLAIN_WORDS.includes(name);
  return plain ? name : yamlQuote(name);
}

export function render(doc: SkillDoc): string {
  const lines = ['---', `name: ${nameScalar(doc.name)}`, `description: ${yamlQuote(doc.description)}`];
  const metadata = doc.metadata;
  const keys = Object.keys(metadata).sort(cmpCodepoint);
  if (keys.length > 0) {
    lines.push('metadata:');
    for (const key of keys) {
      const value = metadata[key];
      if (!KEY_RE.test(key)) throw new SkillFileError(`metadata key ${pyRepr(key)} cannot be written`);
      if (typeof value !== 'string') throw new SkillFileError(`metadata ${key} must be a string`);
      lines.push(`  ${key}: ${yamlQuote(value)}`);
    }
  }
  lines.push('---', '');
  return `${lines.join('\n')}\n${doc.body}\n`;
}

// ------------------------------------------------------------------- a step that failed

/** The errno name of an OS error (`EEXIST`), `EUNKNOWN` without one: Python's `_code`. */
export const codeOf = (e: unknown): string => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' && c !== '' ? c : 'EUNKNOWN';
};

/** What stopped a step, in a reply: a refusal's own words, an OS error's name (`ENOSPC`). */
export const whyOf = (e: unknown): string => (e instanceof SkillFileError ? e.message : codeOf(e));

/** A step that failed and could not be undone: the first error's words, then what is left and why. */
export class BackOutError extends SkillFileError {
  override name = 'BackOutError';
  /** The error the step failed with. */
  readonly first: unknown;

  constructor(first: unknown, left: string) {
    super(`${whyOf(first)}; ${left}`);
    this.first = first;
  }
}

/** The error to hand on after a back-out: `first` itself when nothing is `left`, or when it is a bug's. */
export function backedOut(first: unknown, left: string | null): unknown {
  return left === null || !(isOsError(first) || first instanceof SkillFileError) ? first : new BackOutError(first, left);
}

// ------------------------------------------------------------------------ the writes

function fsyncSeam(fd: number): void {
  fs.fsyncSync(fd);
}

function writeSeam(file: string, data: Uint8Array): void {
  // 'wx': a temp name is predictable, so an entry already at it (a planted symlink, a
  // file another writer owns) is refused, never truncated or followed (#250).
  let fd: number;
  try {
    fd = fs.openSync(file, 'wx', 0o644);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw taken(file);
    throw e;
  }
  try {
    let off = 0;
    while (off < data.length) off += fs.writeSync(fd, data, off, data.length - off);
    seams.fsync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function renameSeam(src: string, dst: string): void {
  renameSync(src, dst);
}

function tempSeam(target: string, kind: string): string {
  counter += 1;
  return `${target}.${kind}-${process.pid}-${counter}`;
}

/**
 * The seams tests and the conformance suite replace to inject a failure at a step. Each is a
 * named function so crabpot compiles the object (#316 G6, J94-4: a call `seams.f(...)` of a
 * module object of functions is `seams["f"](...)`, which the Python shim's `_write`,
 * `_rename`, `_fsync` and `_temp` replace as these are replaced here).
 */
export const seams = {
  fsync: fsyncSeam,
  write: writeSeam,
  rename: renameSeam,
  temp: tempSeam,
};

const temp = (target: string, kind: string): string => seams.temp(target, kind);

/** A temp name already held by an entry this call did not make. */
class Taken extends SkillFileError {}

const taken = (p: string): SkillFileError =>
  new Taken(`temp path ${p} already exists; refusing to write through it`);

/** A fresh temp dir, refused like `seams.write` when its name is already taken. */
function mkdirTemp(p: string): void {
  try {
    fs.mkdirSync(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw taken(p);
    throw e;
  }
}

/**
 * How many temp names one write tries before it refuses. A taken name is passed over, never
 * written through (#250): an orphan a killed writer left under a recycled pid must not block
 * every later writer, so only a run of taken names this long is refused.
 */
export const TEMP_TRIES = 8;

/** A temp name beside `target` that `make` created exclusively; the last refusal if none. */
function claim(target: string, kind: string, make: (p: string) => void): string {
  for (let i = 1; i < TEMP_TRIES; i += 1) {
    const p = temp(target, kind);
    try {
      make(p);
    } catch (e) {
      if (e instanceof Taken) continue;
      throw e;
    }
    return p;
  }
  const p = temp(target, kind);
  make(p);
  return p;
}

const rmTree = (p: string): void => {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* best effort, as the reference's ignore_errors */
  }
};

const lexists = (p: string): boolean => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

function checkRel(rel: string): string[] {
  const parts = rel.split('/');
  if (
    rel === '' ||
    rel.includes('\\') ||
    rel.startsWith('/') ||
    parts.some((p) => p === '' || p === '.' || p === '..') ||
    parts[0]!.includes(':')
  ) {
    throw new SkillFileError(`file path ${pyRepr(rel)} is not a plain relative path`);
  }
  return parts;
}

function build(target: string, files: Record<string, Uint8Array>): string {
  const rels = Object.keys(files).sort(cmpCodepoint);
  for (const rel of rels) checkRel(rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = claim(target, 'tmp', mkdirTemp);
  try {
    for (const rel of rels) {
      let file = tmp;
      for (const part of rel.split('/')) file = path.join(file, part);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      seams.write(file, files[rel]!);
    }
  } catch (e) {
    rmTree(tmp);
    throw e;
  }
  return tmp;
}

/**
 * Why the skill directory `<base>/<.bantamkit or .claude>/skills/<name>` takes no writes, or null: its
 * `skills` folder really is outside `base`, and a project's link must not carry a write out of the
 * project. In the home folder the links are the user's own, and are followed.
 */
export function leadsOut(target: string): string | null {
  const skills = path.dirname(target);
  const base = path.dirname(path.dirname(skills));
  if (isInside(skills, base) || pyRealpath(base) === pyRealpath(pyHome())) return null;
  return oneLine(`${skills} leads out of its project, to ${pyRealpath(skills)}, so nothing was written; replace the link with a folder`);
}

export function stayInProject(target: string): void {
  const why = leadsOut(target);
  if (why !== null) throw new SkillFileError(why);
}

export function writeDirAtomic(target: string, files: Record<string, Uint8Array>): void {
  stayInProject(target);
  if (lexists(target)) throw new SkillFileError(`a skill already exists at ${target}`);
  const tmp = build(target, files);
  try {
    seams.rename(tmp, target);
  } catch (e) {
    rmTree(tmp);
    throw e;
  }
}

/** Directories and regular files into the existing `dst`; a symlink is not followed or copied. */
function copyTree(src: string, dst: string): void {
  for (const entry of fs.readdirSync(src).sort(cmpCodepoint)) {
    const s = path.join(src, entry);
    const d = path.join(dst, entry);
    const st = fs.lstatSync(s);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      fs.mkdirSync(d);
      copyTree(s, d);
    } else if (st.isFile()) seams.write(d, fs.readFileSync(s));
  }
}

/**
 * `target` moved into a fresh dir only this call made; [that dir, where `target` now is].
 * A rename onto the bare temp name would replace an empty dir planted there (POSIX allows it),
 * so the name is claimed by an exclusive mkdir and `target` goes inside it (#250).
 */
function setAside(target: string): [string, string] {
  const old = claim(target, 'old', mkdirTemp);
  const moved = path.join(old, path.basename(target));
  try {
    seams.rename(target, moved);
  } catch (e) {
    rmTree(old);
    throw e;
  }
  return [old, moved];
}

function swapIn(tmp: string, target: string): void {
  if (!lexists(target)) {
    seams.rename(tmp, target);
    return;
  }
  const [old, moved] = setAside(target);
  try {
    seams.rename(tmp, target);
  } catch (e) {
    try {
      seams.rename(moved, target);
    } catch (e2) {
      // the old skill stays where it is now, and the error says where that is
      throw backedOut(e, `${path.basename(target)} is no longer at ${target}, its files are in ${moved}: ${whyOf(e2)}`);
    }
    rmTree(old);
    throw e;
  }
  rmTree(old);
}

export function backupStamp(now: string): string {
  let ms: number;
  try {
    ms = parseNow(now);
  } catch {
    throw new SkillFileError(`not a timestamp: ${pyRepr(String(now))}`);
  }
  // `parseNow` answers years 1-9999 only, which `toISOString` spells `YYYY-MM-DDTHH:mm:ss.sssZ`:
  // the stamp is that less its `-` and `:` (J94-4P; each field zero-padded as before).
  return new Date(ms).toISOString().replace(/[-:]/g, '');
}

function newBackup(root: string, name: string, now: string, fill: (tmp: string) => void): string {
  const base = backupStamp(now);
  const home = path.join(root, name);
  fs.mkdirSync(home, { recursive: true });
  let final = path.join(home, base);
  let n = 1;
  while (lexists(final)) {
    n += 1;
    final = path.join(home, `${base}-${n}`);
  }
  const tmp = claim(final, 'tmp', mkdirTemp); // outside the try: a taken name is not ours to remove
  try {
    fill(tmp);
    seams.rename(tmp, final);
  } catch (e) {
    rmTree(tmp);
    throw e;
  }
  return final;
}

export function backupAbsent(root: string, name: string, now: string): string {
  return newBackup(root, name, now, (tmp) => seams.write(path.join(tmp, ABSENT_MARKER), Buffer.alloc(0)));
}

export function backupDir(root: string, target: string, now: string): string {
  return newBackup(root, path.basename(target), now, (tmp) => copyTree(target, tmp));
}

export function replaceDirAtomic(
  target: string,
  files: Record<string, Uint8Array>,
  root: string,
  now: string,
): string {
  stayInProject(target);
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(target);
  } catch {
    st = null;
  }
  if (st === null || !st.isDirectory()) throw new SkillFileError(`no skill at ${target}`);
  const backup = backupDir(root, target, now);
  try {
    const tmp = build(target, files);
    try {
      swapIn(tmp, target);
    } catch (e) {
      rmTree(tmp);
      throw e;
    }
  } catch (e) {
    // kept when the skill is not back in place: `undo` restores it from here
    if (!(e instanceof BackOutError)) rmTree(backup);
    throw e;
  }
  return backup;
}

/**
 * The existing directory `target` replaced by `files` in one rename, no backup (#244). The new
 * tree is built in an exclusively claimed temp dir beside `target`, the old one is set aside
 * into another (#250), and on any failure the old directory is back in place.
 */
export function rewriteDirAtomic(target: string, files: Record<string, Uint8Array>): void {
  stayInProject(target);
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(target);
  } catch {
    st = null;
  }
  if (st === null || !st.isDirectory()) throw new SkillFileError(`no skill at ${target}`);
  const tmp = build(target, files);
  try {
    swapIn(tmp, target);
  } catch (e) {
    rmTree(tmp);
    throw e;
  }
}

function backups(root: string, name: string): string[] {
  const home = path.join(root, name);
  let entries: string[];
  try {
    entries = fs.readdirSync(home);
  } catch {
    return [];
  }
  const found: Array<[string, number, string]> = [];
  for (const entry of entries) {
    const m = BACKUP_NAME.exec(entry);
    if (m === null) continue;
    try {
      if (!fs.statSync(path.join(home, entry)).isDirectory()) continue;
    } catch {
      continue;
    }
    found.push([m[1]!, Number(m[2] ?? '1'), entry]);
  }
  found.sort((a, b) => cmpCodepoint(a[0], b[0]) || a[1] - b[1]);
  return found.map((f) => f[2]);
}

export function undo(root: string, name: string, target: string): string {
  const found = backups(root, name);
  if (found.length === 0) throw new SkillFileError(`no backup of ${name} to undo`);
  stayInProject(target);
  const entry = found[found.length - 1]!;
  const backup = path.join(root, name, entry);
  let absent = false;
  try {
    absent = fs.statSync(path.join(backup, ABSENT_MARKER)).isFile();
  } catch {
    absent = false;
  }
  if (absent) {
    if (lexists(target)) rmTree(setAside(target)[0]);
    rmTree(backup);
    return `removed ${name}; it did not exist before ${entry}`;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = claim(target, 'tmp', mkdirTemp); // outside the try: a taken name is not ours to remove
  try {
    copyTree(backup, tmp);
    swapIn(tmp, target);
  } catch (e) {
    rmTree(tmp);
    throw e;
  }
  rmTree(backup);
  return `restored ${name} from its backup of ${entry}`;
}

/** J94-8: `undo` under the name `skillinstall.ts` calls it by, since that module exports an `undo`
 * of its own (crabpot compiles no renamed import). */
export function undoDir(root: string, name: string, target: string): string {
  return undo(root, name, target);
}

export function historyAdd(skillDir: string, version: number): void {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new SkillFileError(`version must be a whole number from 1, not ${version}`);
  }
  const data = readRegular(path.join(skillDir, SKILL_FILE));
  const dst = path.join(skillDir, 'references', 'history', `v${version}.md`);
  if (lexists(dst)) throw new SkillFileError(`history already holds v${version} of ${path.basename(skillDir)}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  writeFileAtomic(dst, data);
}

const unlinkQuietly = (p: string): void => {
  try {
    fs.unlinkSync(p);
  } catch {
    /* nothing was written */
  }
};

function writeFileAtomic(file: string, data: Uint8Array): void {
  const tmp = claim(file, 'tmp', (p) => {
    try {
      seams.write(p, data);
    } catch (e) {
      if (!(e instanceof Taken)) unlinkQuietly(p); // what sits at a taken name is not ours to unlink
      throw e;
    }
  });
  try {
    seams.rename(tmp, file);
  } catch (e) {
    unlinkQuietly(tmp);
    throw e;
  }
}

// ---------------------------------------------------------------------------- paths

export const skillsRoot = (home: string): string => path.join(home, '.bantamkit', 'skills');
export const projectSkillsRoot = (top: string): string => path.join(top, '.bantamkit', 'skills');
export const backupRoot = (home: string): string => path.join(home, '.bantamkit', 'skill-backups');
export const statePath = (home: string): string => path.join(home, '.bantamkit', STATE_NAME);

export type SkillsState = Record<string, unknown> & { version: number; skills: Record<string, unknown> };

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function readState(home: string): SkillsState {
  let raw: Buffer;
  try {
    raw = fs.readFileSync(statePath(home));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { version: STATE_VERSION, skills: {} };
    throw e;
  }
  let got: PyJsDocument;
  try {
    got = parseJsonJs(STRICT.decode(raw));
  } catch {
    throw new SkillFileError(`${STATE_NAME} is not readable JSON`);
  }
  // A Python `int` 1 (not `1.0`, not `true`): the tag says `int`, and `toJs` of an int is 1
  // only for the int 1 (J94-4P: the tags of the top level, not the whole tagged tree).
  const doc = got.value as SkillsState;
  if (got.t !== 'dict' || got.tags.get('version') !== 'int' || doc.version !== STATE_VERSION || got.tags.get('skills') !== 'dict') {
    throw new SkillFileError(`${STATE_NAME} is not a version ${STATE_VERSION} skills state`);
  }
  return doc;
}

export function stateBytes(state: Record<string, unknown>): Buffer {
  const doc = { ...state, version: STATE_VERSION };
  return Buffer.from(`${dumpJsonJs(doc, { indent: 2, sortKeys: true, ensureAscii: false })}\n`, 'utf8');
}

const STATE_TEMP = /^([0-9]+)-[0-9]+$/;

/** The state's temps that killed writers left beside it (`tempSeam` names them), removed. */
function sweepStateTemps(file: string): void {
  const dir = path.dirname(file);
  const head = `${path.basename(file)}.tmp-`;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(head)) continue;
    const m = STATE_TEMP.exec(name.slice(head.length));
    if (m !== null) removeDeadTemp(path.join(dir, name), Number(m[1]));
  }
}

/** The state's file replaced, with its lock held. */
function putState(file: string, data: Uint8Array): void {
  sweepStateTemps(file);
  writeFileAtomic(file, data);
}

export function writeState(home: string, state: Record<string, unknown>): void {
  const file = statePath(home);
  const data = stateBytes(state);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  exclusive(file, () => putState(file, data));
}

export function updateState(
  home: string,
  change: (state: SkillsState) => SkillsState | void,
): SkillsState {
  const file = statePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return exclusive(file, () => {
    let state = readState(home);
    const changed = change(state);
    if (changed) state = changed;
    putState(file, stateBytes(state));
    return { ...state, version: STATE_VERSION };
  });
}
