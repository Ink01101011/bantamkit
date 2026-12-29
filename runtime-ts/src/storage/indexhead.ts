/**
 * The head of an index of rows: its text, and what is read back from it. No file is read or written here.
 *
 * Six lines, each with its newline: the print of all that follows; one object with everything but the columns; then a
 * column each, by row: `name` (`''` = a free row), `file`, `length`, `type`. A patch copies the columns on, so a head that
 * is not to the byte what was written is no head.
 */
import * as path from 'node:path';

import { matchesMd } from '../memory/pyfs.js';
import { FIELD_BOOST } from '../memory/retrieval.js';
import { SHARDS, dumpIndex } from './indexdoc.js';
import { printed } from './rowparts.js';

export const ROW_VERSION = 6;
/** Rows of one documents part. */
export const BLOCK = 128;

/** A document as its row holds it; the last three are the token counts of name, description and keywords. */
export type DocRow = [
  file: string, name: string, description: string, type: string, keywords: string[], links: string[], tags: string[],
  refs: string[], mtimeNs: string, size: number, nameTokens: number, descriptionTokens: number, keywordTokens: number,
];

/** What a recall reads of the documents, by row. */
export interface RowCols {
  /** `''` = a free row. */
  name: string[];
  /** `''` when the file is `<name>.md`. */
  file: string[];
  /** `Σ boost·count` over FIELD_BOOST. */
  length: number[];
  /** An index into `types`. */
  type: number[];
  types: string[];
  /** The rows whose description opens with a stale word, ascending. */
  stale: number[];
}

/** What the listing of the source says beside the documents. */
export interface HeadStamps {
  dir_mtime_ns: string | null;
  full_at: string;
  /** Files whose fact name is not a string. */
  loose: string[];
  /** file -> [why it is no document, or `null` for the one kept apart; mtime_ns; size]. */
  skipped: Map<string, [string | null, string, number]>;
}

/** One state of the index. Never changed once made: a view reads on in the head it was given. */
export interface IndexHead extends HeadStamps {
  cols: RowCols;
  /** The document named `''`, which no row can hold. */
  apart: DocRow | null;
  /** Token counts of name, description and keywords over all documents, the one apart too. */
  lens_total: [number, number, number];
  /** The print of each postings part, and of each documents part. */
  posts: string[];
  blocks: string[];
}

const boosts = (): number[] => FIELD_BOOST.map(([, b]) => b);

export function headText(h: IndexHead, kind: string, source: string): string {
  const rest = dumpIndex({
    apart: h.apart, blocks: h.blocks, boost: boosts(), dir_mtime_ns: h.dir_mtime_ns, full_at: h.full_at, kind,
    lens_total: h.lens_total, loose: h.loose, posts: h.posts, skipped: h.skipped, source, stale: h.cols.stale,
    types: h.cols.types, version: ROW_VERSION,
  });
  const columns = [h.cols.name, h.cols.file, h.cols.length, h.cols.type].map((c) => `${JSON.stringify(c)}\n`);
  return printed(`${rest}\n${columns.join('')}`);
}

/** The second line as parsed. */
interface Rest extends Omit<IndexHead, 'cols' | 'skipped'> {
  boost: number[];
  kind: string;
  skipped: Record<string, [string | null, string, number]>;
  source: string;
  stale: number[];
  types: string[];
  version: number;
}

/** `ms` as the index stamps it, whole seconds; as text it orders as the times do. */
export const isoAt = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;

const STAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;

/** `s` when it is a stamp `isoAt` can write, else `''`: older than any, so the next refresh looks at every file. */
function stampOf(s: string): string {
  const at = STAMP.test(s) ? Date.parse(s) : NaN;
  return Number.isFinite(at) && isoAt(at) === s ? s : ''; // `02-30` may be read as a later day
}

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

// Whether each of `rows` is a `DocRow`. By column, as that is quicker; and no pattern over their text: for a row of very
// many links it needs a stack that Node does not have, and much memory in Python.
export function areDocRows(rows: readonly DocRow[]): boolean {
  if (!rows.every((d) => Array.isArray(d) && d.length === 13)) return false;
  const texts: unknown[] = [];
  const lists: unknown[][] = [];
  const counts: unknown[] = [];
  for (const d of rows) {
    texts.push(d[0], d[1], d[2], d[3], d[8]);
    lists.push(d[4], d[5], d[6], d[7]);
    counts.push(d[9], d[10], d[11], d[12]);
  }
  return isTexts(texts) && lists.every((v) => Array.isArray(v)) && isTexts(lists.flat()) && /^\[[0-9,]*\]$/.test(JSON.stringify(counts));
}

/** The head `text` is, for this kind of source and this source; `null` when it is none. */
export function headOf(text: string, kind: string, source: string): IndexHead | null {
  // A print does not vouch for what a hand wrote under it: a value no document could have given makes this no head, too.
  // `RowIndex` sees a name twice. A column is looked at by its line where that is quicker, as every first recall comes here.
  const lines = text.split('\n');
  if (text !== printed(text.slice(17)) || lines.length !== 7) return null;
  try {
    const m = JSON.parse(lines[1]!) as Rest;
    if (m.version !== ROW_VERSION || m.kind !== kind || m.source !== source || String(m.boost) !== String(boosts())) return null;
    const [name, file, length, type] = lines.slice(2, 6).map((l) => JSON.parse(l) as unknown) as [string[], string[], number[], number[]];
    const { apart, blocks, lens_total: total, loose, posts, stale, types } = m;
    // Mostly every file has the name of its document: a line of empty texts.
    const named = /^\[[",]*\]$/.test(lines[3]!) ? [] : file;
    // What a list is asked below it must be a list for.
    if (
      ![name, named, types, loose, posts, blocks, [m.dir_mtime_ns ?? '', m.full_at]].every((v) => isTexts(v)) ||
      ![length, type, stale, total].every((v) => Array.isArray(v)) || typeof m.skipped !== 'object' ||
      !(apart === null || (areDocRows([apart]) && apart[1] === ''))
    ) return null;
    const n = name.length;
    const skipped = new Map(Object.entries(m.skipped));
    const files = named.filter((f) => f !== '');
    // Of the names that stand for a file only one with a separator or an escape can give a wrong one.
    if (lines[2]!.includes('/') || lines[2]!.includes('\\')) name.forEach((x, i) => file[i] === '' && files.push(`${x}.md`));
    if (apart !== null) files.push(apart[0]);
    const right = file.length === n && length.length === n && type.length === n && total.length === 3
      && posts.length === SHARDS && blocks.length === Math.ceil(n / BLOCK)
      // No length has 16 digits: no document is that long.
      && /^\[[0-9,]*\]$/.test(lines[4]!) && !/,[0-9]{16}/.test(`,${lines[4]!.slice(1)}`)
      // Mostly each type is one digit.
      && (types.length < 11 && lines[5]!.length === 2 * n + 1
        ? new RegExp(`^\\[[0-${types.length - 1},]*\\]$`).test(lines[5]!) : type.every((t) => isCount(t) && t < types.length))
      // A file is a name the listing of a source gives, never a path out of its directory.
      && files.every((f) => matchesMd(f) && path.basename(f) === f && !f.includes('\0'))
      && stale.every((r, i) => isCount(r) && !!name[r] && (i === 0 || r > stale[i - 1]!))
      && [...posts, ...blocks].every((p) => p.length === 16) && total.every((x) => isCount(x) && x < 2 ** 53)
      && [...skipped].every(([f, v]) => (
        Array.isArray(v) && typeof (v[0] ?? (apart?.[0] === f ? '' : null)) === 'string' && typeof v[1] === 'string' && isCount(v[2])))
      && (apart === null || skipped.get(apart[0])?.[0] === null);
    if (!right) return null;
    return { ...m, full_at: stampOf(m.full_at), skipped, cols: { name, file, length, type, types, stale } };
  } catch {
    return null; // not JSON, or no object where one was written
  }
}
