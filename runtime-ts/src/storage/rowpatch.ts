/**
 * How documents become the texts of an index of rows: all of them (`wholeIndex`), or only what changed (`patchedIndex`).
 * The files are read through a `RowSource`; no index file is read or written here.
 */
import { lengthOf, stale, tokenizeV2 } from '../memory/retrieval.js';
import { RowTable } from '../octopick.js';
import { cmpCodepoint } from '../pysem.js';
import { BLOCK, areDocRows, type DocRow, type HeadStamps, type IndexHead, type RowCols } from './indexhead.js';
import { DUPLICATE, SHARDS, shardOf, type IndexDoc } from './indexdoc.js';
import {
  CODE_DESCRIPTION, CODE_KEYWORDS, CODE_NAME, DamagedPart, freeRows, patchPart, printed, touchedParts, type RowChange,
} from './rowparts.js';

/** What the source reads off one file: a document without its stat, and whether its name is not text. */
export type ReadDoc = Omit<IndexDoc, 'mtime_ns' | 'size'> & { loose: boolean };

/** Where the documents come from. */
export interface RowSource {
  /** Every file as `[file, mtime_ns, size]`. The first of those with one name holds it. */
  listing(): Array<[string, string, number]>;
  /** The document in `file`, that name in it, or why there is none. */
  parse(file: string): ReadDoc | string;
  /** The stamp of the directory; `null` = there is none. */
  dirMtime(): string | null;
}

/** A document as its row, and term -> code. */
export function rowOfDoc(d: IndexDoc): [DocRow, Map<string, number>] {
  const terms = new Map<string, number>();
  const count = (text: string, code: number): number => {
    const tokens = tokenizeV2(text);
    for (const t of tokens) terms.set(t, (terms.get(t) ?? 0) + code);
    return tokens.length;
  };
  const a = count(d.name, CODE_NAME);
  const b = count(d.description, CODE_DESCRIPTION);
  const c = count(d.keywords.join(' '), CODE_KEYWORDS);
  return [[d.file, d.name, d.description, d.type, d.keywords, d.links, d.tags, d.refs, d.mtime_ns, d.size, a, b, c], terms];
}

export function docOfRow(d: DocRow): IndexDoc {
  return {
    file: d[0], name: d[1], description: d[2], type: d[3], keywords: d[4], links: d[5], tags: d[6], refs: d[7],
    mtime_ns: d[8], size: d[9],
  };
}

/** What a free row holds in the columns and the stats. */
const FREE: DocRow = ['', '', '', '', [], [], [], [], '', 0, 0, 0, 0];

/** The text of a documents part. */
export function blockText(rows: ReadonlyArray<DocRow | null>): string {
  const stats: Array<string | number> = [];
  for (const d of rows) stats.push((d ?? FREE)[8], (d ?? FREE)[9]);
  return printed(`${JSON.stringify(stats)}\n${rows.map((d) => `${JSON.stringify(d)}\n`).join('')}`);
}

/** `json`, of documents part `i` of `h`, as the list it is, `each` values for a row. */
function listIn(h: IndexHead, i: number, json: string, each: number): unknown[] {
  try {
    const out = JSON.parse(json) as unknown;
    if (Array.isArray(out) && out.length === each * Math.min(BLOCK, h.cols.name.length - i * BLOCK)) return out;
  } catch {
    // Not JSON: no list.
  }
  throw new DamagedPart('documents');
}

// The rows of `text`, documents part `i` of `h`; throws `DamagedPart` when they are not what the head says they are.
export function rowsIn(h: IndexHead, i: number, text: string): Array<DocRow | null> {
  const names = h.cols.name.slice(i * BLOCK);
  const files = h.cols.file.slice(i * BLOCK);
  const rows = listIn(h, i, `[${text.slice(0, -1).split('\n').slice(2).join(',')}]`, 1) as Array<DocRow | null>;
  if (!areDocRows(rows.filter((d) => d !== null)) || !rows.every((d, k) => {
    const name = names[k]!;
    return d === null ? name === '' : name !== '' && d[1] === name && d[0] === (files[k] || `${name}.md`);
  })) throw new DamagedPart('documents');
  return rows;
}

function recount(h: IndexHead, was: DocRow, d: DocRow): void {
  const [a, b, c] = h.lens_total;
  h.lens_total = [a + d[10] - was[10], b + d[11] - was[11], c + d[12] - was[12]];
}

/** Put `d` into columns in the making; `row` is not in `stale`. */
function setRow(cols: RowCols, row: number, d: DocRow): void {
  const { name, file, length, type, types, stale: staleRows } = cols;
  if (!types.includes(d[3])) types.push(d[3]);
  if (stale(d[2])) staleRows.push(row);
  name[row] = d[1];
  file[row] = d[0] === `${d[1]}.md` ? '' : d[0];
  length[row] = lengthOf([d[10], d[11], d[12]]);
  type[row] = types.indexOf(d[3]);
}

/**
 * The index of `docs`, rows in their order, made whole: its head, and `[part, text]` for every part. No two documents
 * have one name.
 */
export function wholeIndex(docs: readonly IndexDoc[], stamps: HeadStamps): [IndexHead, Array<[string, string]>] {
  const cols: RowCols = { name: [], file: [], length: [], type: [], types: [], stale: [] };
  const h: IndexHead = {
    ...stamps, skipped: new Map(stamps.skipped), cols, apart: null, lens_total: [0, 0, 0], posts: [], blocks: [],
  };
  const runs = new Map<string, number[]>();
  const rows: DocRow[] = [];
  for (const doc of docs) {
    const [d, terms] = rowOfDoc(doc);
    recount(h, FREE, d);
    if (d[1] === '') {
      h.apart = d;
      h.skipped.set(d[0], [null, d[8], d[9]]);
      continue;
    }
    const row = rows.length;
    rows.push(d);
    setRow(cols, row, d);
    for (const [t, code] of terms) {
      const run = runs.get(t);
      if (run === undefined) runs.set(t, [row, 1, code]);
      else {
        const n = run.length;
        const count = run[n - 2]!;
        if (run[n - 1] === code && run[n - 3]! + count === row) run[n - 2] = count + 1;
        else run.push(row, 1, code);
      }
    }
  }
  const bodies = Array.from({ length: SHARDS }, (): string[] => []);
  for (const [t, run] of runs) bodies[shardOf(t)]!.push(`${t}\t${run.join(',')}\n`);
  const texts = bodies.map((b, i): [string, string] => [`p${i}`, printed(b.join(''))]);
  for (let at = 0; at < rows.length; at += BLOCK) texts.push([`d${at / BLOCK}`, blockText(rows.slice(at, at + BLOCK))]);
  const prints = texts.map((item) => item[1].slice(0, 16));
  h.posts = prints.slice(0, SHARDS);
  h.blocks = prints.slice(SHARDS);
  return [h, texts];
}

/**
 * A patch takes at most one changed file in eight, and eight more: a patch costs by the file, a whole build by the store.
 * One short look at stores of 100, 1,000 and 10,000 files: the two cost the same at about 60, 50 and 17 changed files of a
 * hundred on Node, at 16, 12 and 15 on Python. The eight keep a small store from being built whole for a few saves.
 */
const PATCH_SHARE = 8;

const taken = (name: string, by: string): string => `${DUPLICATE} '${name}': ${by} holds it`;

/** Every document of `files` in listing order, and what the index says beside them: the input of `wholeIndex`. */
export function readAll(files: RowSource, fullAt: string): [IndexDoc[], HeadStamps] {
  const dirMtime = files.dirMtime(); // before the listing: what lands after it moves the directory again
  const docs = new Map<string, IndexDoc>();
  const loose: string[] = [];
  const skipped: HeadStamps['skipped'] = new Map();
  for (const [file, mtimeNs, size] of files.listing()) {
    const d = files.parse(file);
    if (typeof d === 'string') {
      skipped.set(file, [d, mtimeNs, size]);
      continue;
    }
    if (d.loose) loose.push(file);
    const held = docs.get(d.name);
    if (held === undefined) docs.set(d.name, { ...d, mtime_ns: mtimeNs, size });
    else skipped.set(file, [taken(d.name, held.file), mtimeNs, size]);
  }
  return [[...docs.values()], { dir_mtime_ns: dirMtime, full_at: fullAt, loose: loose.sort(cmpCodepoint), skipped }];
}

/**
 * `h` after what changed in `files`, and `[part, text]` of every part that changed; `h` itself when nothing did. `null` =
 * build whole. `part` gives the text of a part `h` names, or throws `DamagedPart`. The stamps are the caller's to set.
 */
export function patchedIndex(
  h: IndexHead, files: RowSource, part: (key: string, print: string) => string,
): [IndexHead, Array<[string, string]>] | null {
  const { name: names, file: fileCol } = h.cols;
  // A number of the right form that is not true: too dear to look for at every recall, and seen here before it is written on.
  let sum = h.apart === null ? 0 : lengthOf(h.apart.slice(10) as number[]);
  for (const n of h.cols.length) sum += n;
  if (sum !== lengthOf(h.lens_total)) throw new DamagedPart('head');
  const fileAt = (row: number): string => fileCol[row] || `${names[row]!}.md`;
  /** file -> its stat when it was read, and its row; -1 = it holds no document of a row. */
  const known = new Map<string, [string, number, number]>();
  for (const [file, [, mtimeNs, size]] of h.skipped) known.set(file, [mtimeNs, size, -1]);
  for (let i = 0; i < h.blocks.length; i += 1) {
    const stats = listIn(h, i, part(`d${i}`, h.blocks[i]!).split('\n')[1]!, 2) as Array<string | number>;
    for (let k = 0; k < stats.length; k += 2) {
      const row = i * BLOCK + k / 2;
      if (names[row] !== '') known.set(fileAt(row), [stats[k] as string, stats[k + 1] as number, row]);
    }
  }

  // What moved. A file refused as a duplicate is read again then: the name may be free now.
  const listing = files.listing();
  const place = new Map<string, number>();
  const redo = new Set<string>();
  for (const [file, mtimeNs, size] of listing) {
    place.set(file, place.size);
    const was = known.get(file);
    if (was === undefined || was[0] !== mtimeNs || was[1] !== size) redo.add(file);
  }
  const gone = [...known.keys()].filter((file) => !place.has(file));
  const moved = redo.size + gone.length;
  if (moved === 0) return [h, []];
  if (h.apart !== null || moved > names.length / PATCH_SHARE + PATCH_SHARE) return null;
  for (const [file, [why]] of h.skipped) if (place.has(file) && why!.startsWith(DUPLICATE)) redo.add(file);

  const skipped = new Map(h.skipped);
  const loose = new Set(h.loose);
  const left = new Set([-1]); // rows whose document goes or is read again; -1 until every name is placed
  for (const file of [...redo, ...gone]) {
    left.add(known.get(file)?.[2] ?? -1);
    skipped.delete(file);
    loose.delete(file);
  }
  const table = RowTable.from(names.map((name) => (name === '' ? null : name)));
  if (table === null) throw new DamagedPart('head');
  const come = new Map<string, [DocRow, Map<string, number>]>();
  for (const [file, mtimeNs, size] of listing) {
    if (!redo.has(file)) continue;
    const d = files.parse(file);
    if (typeof d === 'string') {
      skipped.set(file, [d, mtimeNs, size]);
      continue;
    }
    if (d.name === '') return null;
    if (d.loose) loose.add(file);
    const row = table.row(d.name);
    const holder = come.get(d.name)?.[0][0] ?? (left.has(row) ? null : fileAt(row));
    if (holder !== null) {
      const at = place.get(holder)!;
      if (at < place.get(file)!) {
        skipped.set(file, [taken(d.name, holder), mtimeNs, size]);
        continue;
      }
      skipped.set(holder, [taken(d.name, file), listing[at]![1], listing[at]![2]]);
      left.add(row);
    }
    come.set(d.name, rowOfDoc({ ...d, mtime_ns: mtimeNs, size }));
  }

  left.delete(-1);
  // Rows: a name that stays keeps its own, the rows of those that left are free for the new.
  for (const row of left) if (!come.has(names[row]!)) table.delete(names[row]!);
  const next = new Map<number, [DocRow, Map<string, number>]>();
  for (const [name, d] of come) next.set(table.add(name), d);
  if (table.rowCount > Math.max(2 * BLOCK, 2 * table.size)) return null;

  const now: IndexHead = {
    ...h, skipped, loose: [...loose].sort(cmpCodepoint), posts: h.posts.slice(), blocks: h.blocks.slice(),
    cols: {
      name: names.slice(), file: fileCol.slice(), length: h.cols.length.slice(), type: h.cols.type.slice(),
      types: h.cols.types.slice(),
      stale: h.cols.stale.filter((row) => !left.has(row)),
    },
  };
  const changes: RowChange[] = [];
  const blocks = new Map<number, Array<DocRow | null>>();
  for (const row of [...new Set([...left, ...next.keys()])].sort((a, b) => a - b)) {
    const i = Math.floor(row / BLOCK);
    const rows = blocks.get(i) ?? (i < h.blocks.length ? rowsIn(h, i, part(`d${i}`, h.blocks[i]!)) : []);
    blocks.set(i, rows);
    const was = (left.has(row) ? rows[row % BLOCK] : null) ?? FREE;
    if (left.has(row) && lengthOf(was.slice(10) as number[]) !== h.cols.length[row]) throw new DamagedPart('documents');
    const [d, after] = next.get(row) ?? [FREE, new Map<string, number>()];
    changes.push({ row, before: rowOfDoc(docOfRow(was))[1], after });
    recount(now, was, d);
    setRow(now.cols, row, d);
    rows[row % BLOCK] = d === FREE ? null : d;
  }
  now.cols.stale.sort((a, b) => a - b);

  const texts: Array<[string, string]> = [];
  const free = freeRows(names);
  // Every part asks for the part of every term: each is worked out once, however many there are.
  const homes = new Map<string, number>();
  const home = (t: string): number => {
    const held = homes.get(t);
    if (held !== undefined) return held;
    const i = shardOf(t);
    homes.set(t, i);
    return i;
  };
  for (const i of touchedParts(changes, home)) {
    const text = patchPart(part(`p${i}`, h.posts[i]!), changes, home, i, names, free);
    now.posts[i] = text.slice(0, 16);
    texts.push([`p${i}`, text]);
  }
  for (const [i, rows] of blocks) {
    const text = blockText(rows);
    now.blocks[i] = text.slice(0, 16);
    texts.push([`d${i}`, text]);
  }
  return [now, texts];
}
