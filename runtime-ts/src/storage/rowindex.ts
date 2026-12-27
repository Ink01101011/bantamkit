/**
 * The index of one source as rows: a head (`indexhead.ts`), sixteen postings parts (`rowparts.ts`) and the documents
 * in parts of `BLOCK` rows. A document keeps its row for as long as it is there.
 *
 * A documents part is its print, a line `[mtime_ns, size, ...]` by row, and a line per row: a `DocRow`, or `null` for a
 * free row. A part is read only when its own print is right and is the one the head names; if not, the read throws
 * `DamagedPart`.
 */
import { pyDecodeUtf8 } from '../memory/pyfs.js';
import { lengthOf, pyRound9, stale, tokenizeV2 } from '../memory/retrieval.js';
import { cmpCodepoint } from '../pysem.js';
import { readRegular } from '../regularfile.js';
import { BLOCK, headOf, headText, type DocRow, type HeadStamps, type IndexHead, type RowCols } from './indexhead.js';
import { SHARDS, dumpIndex, shardOf, type Field, type IndexDoc } from './indexdoc.js';
import { CODE_DESCRIPTION, CODE_KEYWORDS, CODE_NAME, DamagedPart, parseRun, printed, termRun } from './rowparts.js';

/** What a recall reads: columns, runs and rows of one and the same head, whatever the index holds by then. */
export interface IndexView {
  cols: RowCols;
  /** How many documents there are, the one apart too. */
  live: number;
  total: [number, number, number];
  /** The runs of the terms that are there; the document apart is in none. */
  runs: Map<string, number[]>;
  /** The row of a name; -1 = none. */
  rowOf: (name: string) => number;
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

/** The text of a documents part. */
export function blockText(rows: ReadonlyArray<DocRow | null>): string {
  const stats: Array<string | number> = [];
  for (const d of rows) stats.push(d === null ? '' : d[8], d === null ? 0 : d[9]);
  return printed(`${JSON.stringify(stats)}\n${rows.map((d) => `${JSON.stringify(d)}\n`).join('')}`);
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
  const types = new Map<string, number>();
  const runs = new Map<string, number[]>();
  const rows: DocRow[] = [];
  for (const doc of docs) {
    const [d, terms] = rowOfDoc(doc);
    const total = h.lens_total;
    h.lens_total = [total[0] + d[10], total[1] + d[11], total[2] + d[12]];
    if (d[1] === '') {
      h.apart = d;
      h.skipped.set(d[0], [null, d[8], d[9]]);
      continue;
    }
    const row = rows.length;
    rows.push(d);
    if (!types.has(d[3])) types.set(d[3], types.size);
    cols.name.push(d[1]);
    cols.file.push(d[0] === `${d[1]}.md` ? '' : d[0]);
    cols.length.push(lengthOf([d[10], d[11], d[12]]));
    cols.type.push(types.get(d[3])!);
    if (stale(d[2])) cols.stale.push(row);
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
  cols.types.push(...types.keys());
  const bodies: string[][] = [];
  for (let i = 0; i < SHARDS; i += 1) bodies.push([]);
  for (const [t, run] of runs) bodies[shardOf(t)]!.push(`${t}\t${run.join(',')}\n`);
  const texts = bodies.map((b, i): [string, string] => [`p${i}`, printed(b.join(''))]);
  for (let at = 0; at < rows.length; at += BLOCK) texts.push([`d${at / BLOCK}`, blockText(rows.slice(at, at + BLOCK))]);
  for (const [key, text] of texts) (key.startsWith('p') ? h.posts : h.blocks).push(text.slice(0, 16));
  return [h, texts];
}

export class RowIndex {
  /** The path of every file of the index, less `.head`, `.p<n>` or `.d<n>`. */
  readonly stem: string;
  readonly kind: string;
  /** The real path of the source. */
  readonly source: string;
  private head: IndexHead | null = null;
  /** part -> its text, whose print is right. Used only while the head names that print. */
  private parts = new Map<string, string>();
  /** term -> [print of its part, its run]. */
  private runs = new Map<string, [string, number[] | null]>();
  /** A names column, and name -> row in it. */
  private rowTable: [string[], Map<string, number>] | null = null;
  /** What the documents were read from, and they. */
  private docTable: [string, Map<string, IndexDoc>] | null = null;

  constructor(stem: string, kind: string, source: string) {
    this.stem = stem;
    this.kind = kind;
    this.source = source;
  }

  /** Take the head on disk; false = there is none, and none is held. */
  load(): boolean {
    this.head = headOf(this.onDisk('head'), this.kind, this.source);
    return this.head !== null;
  }

  /** Hold the index of `docs`; every text to write as `[file, text]`, `<stem>.` left out, the head last. */
  build(docs: readonly IndexDoc[], stamps: HeadStamps): Array<[string, string]> {
    const [head, texts] = wholeIndex(docs, stamps);
    this.head = head;
    this.parts = new Map(texts);
    return [...texts, ['head', headText(head, this.kind, this.source)]];
  }

  // ------------------------------------------------------------------------- reads

  /** The columns, and the runs of `terms`, of one head. */
  view(terms: Iterable<string>): IndexView {
    const h = this.held();
    const runs = new Map<string, number[]>();
    for (const t of terms) {
      const i = shardOf(t);
      const print = h.posts[i]!;
      let got = this.runs.get(t);
      if (got === undefined || got[0] !== print) {
        const run = termRun(this.part(`p${i}`, print), t);
        got = [print, run === null ? null : parseRun(run)];
        if (this.runs.size >= 4096) this.runs = new Map();
        this.runs.set(t, got);
      }
      if (got[1] !== null) runs.set(t, got[1]);
    }
    const rows = this.rowsOf(h.cols.name);
    return { cols: h.cols, live: this.docCount(), total: h.lens_total, runs, rowOf: (name) => rows.get(name) ?? -1 };
  }

  /** How many documents there are. */
  docCount(): number {
    return this.names().size;
  }

  /** The names with their rows; -1 for the document apart. */
  names(): Map<string, number> {
    const h = this.held();
    const rows = this.rowsOf(h.cols.name);
    return h.apart === null ? rows : new Map([...rows, ['', -1]]);
  }

  fileOf(name: string): string | null {
    const h = this.held();
    if (name === '') return h.apart?.[0] ?? null;
    const row = this.rowsOf(h.cols.name).get(name);
    return row === undefined ? null : h.cols.file[row] || `${name}.md`;
  }

  /** Every document, by name in code-point order. */
  docs(): Map<string, IndexDoc> {
    const h = this.held();
    const key = dumpIndex([h.blocks, h.apart]);
    if (this.docTable !== null && this.docTable[0] === key) return this.docTable[1];
    const all: DocRow[] = h.apart === null ? [] : [h.apart];
    for (let i = 0; i < h.blocks.length; i += 1) {
      for (const line of this.part(`d${i}`, h.blocks[i]!).split('\n').slice(2, -1)) {
        const d = JSON.parse(line) as DocRow | null;
        if (d !== null) all.push(d);
      }
    }
    all.sort((a, b) => cmpCodepoint(a[1], b[1]));
    const out = new Map<string, IndexDoc>();
    for (const d of all) out.set(d[1], docOfRow(d));
    this.docTable = [key, out];
    return out;
  }

  doc(name: string): IndexDoc | null {
    const d = this.rowNamed(name);
    return d === null ? null : docOfRow(d);
  }

  /** `name`'s token counts: name, description, keywords. */
  lens(name: string): [number, number, number] | null {
    const d = this.rowNamed(name);
    return d === null ? null : [d[10], d[11], d[12]];
  }

  lensTotal(): [number, number, number] {
    return this.held().lens_total;
  }

  avgdl(): number {
    const n = this.docCount();
    return n === 0 ? 0 : pyRound9(lengthOf(this.held().lens_total) / n);
  }

  /** term -> how many documents hold it. */
  df(): Map<string, number> {
    return new Map([...this.postings()].map(([t, rows]) => [t, new Set(rows.map((row) => row[0])).size]));
  }

  /** term -> `[name, field, count]`, by name in code-point order, then by field; read from the postings parts. */
  postings(): Map<string, Array<[string, Field, number]>> {
    const h = this.held();
    const out = new Map<string, Array<[string, Field, number]>>();
    const add = (t: string, name: string, code: number): void => {
      if (!out.has(t)) out.set(t, []);
      const low = code % CODE_KEYWORDS;
      const counts: Array<[string, Field, number]> = [
        [name, 'name', Math.floor(low / CODE_NAME)], [name, 'description', low % CODE_NAME],
        [name, 'keywords', Math.floor(code / CODE_KEYWORDS)],
      ];
      out.get(t)!.push(...counts.filter((c) => c[2] > 0));
    };
    if (h.apart !== null) for (const [t, code] of rowOfDoc(docOfRow(h.apart))[1]) add(t, '', code);
    for (let i = 0; i < SHARDS; i += 1) {
      for (const line of this.part(`p${i}`, h.posts[i]!).split('\n').slice(1, -1)) {
        const cut = line.indexOf('\t');
        const run = parseRun(line.slice(cut + 1));
        for (let j = 0; j < run.length; j += 3) {
          for (let k = 0; k < run[j + 1]!; k += 1) add(line.slice(0, cut), h.cols.name[run[j]! + k]!, run[j + 2]!);
        }
      }
    }
    for (const rows of out.values()) rows.sort((a, b) => cmpCodepoint(a[0], b[0]));
    return out;
  }

  /** word -> the names of the documents whose name or description has it, as `tokens` cuts them. */
  queryWords(words: Iterable<string>, tokens: (text: string) => Set<string>): Map<string, string[]> {
    const want = new Set(words);
    const out = new Map<string, string[]>();
    for (const [name, d] of this.docs()) {
      for (const w of tokens(`${name} ${d.description}`)) {
        if (!want.has(w)) continue;
        if (!out.has(w)) out.set(w, []);
        out.get(w)!.push(name);
      }
    }
    return out;
  }

  /** file -> why it is no document. */
  get skipped(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [file, v] of this.held().skipped) if (v[0] !== null) out.set(file, v[0]);
    return out;
  }

  get loose(): string[] {
    return this.held().loose;
  }

  /** What moves whenever the documents may have. */
  headPrint(): string {
    const h = this.held();
    return dumpIndex({ blocks: h.blocks, dir_mtime_ns: h.dir_mtime_ns, full_at: h.full_at });
  }

  // ------------------------------------------------------------------------- parts

  private held(): IndexHead {
    if (this.head === null) throw new DamagedPart('head');
    return this.head;
  }

  /** The text of a file of the index; empty when there is none or it is not UTF-8. */
  private onDisk(key: string): string {
    try {
      return pyDecodeUtf8(readRegular(`${this.stem}.${key}`));
    } catch {
      return '';
    }
  }

  /** The text of a part of the head, which names it by `print`. */
  private part(key: string, print: string): string {
    const held = this.parts.get(key);
    if (held !== undefined && held.startsWith(print)) return held;
    const text = this.onDisk(key);
    if (!text.startsWith(print) || text !== printed(text.slice(17))) throw new DamagedPart(key);
    this.parts.set(key, text);
    return text;
  }

  private rowsOf(names: string[]): Map<string, number> {
    if (this.rowTable !== null && this.rowTable[0] === names) return this.rowTable[1];
    const rows = new Map<string, number>();
    for (let i = 0; i < names.length; i += 1) if (names[i] !== '') rows.set(names[i]!, i);
    this.rowTable = [names, rows];
    return rows;
  }

  private rowNamed(name: string): DocRow | null {
    const h = this.held();
    if (name === '') return h.apart;
    const row = this.rowsOf(h.cols.name).get(name);
    if (row === undefined) return null;
    const i = Math.floor(row / BLOCK);
    return JSON.parse(this.part(`d${i}`, h.blocks[i]!).split('\n')[2 + (row % BLOCK)]!) as DocRow;
  }
}
