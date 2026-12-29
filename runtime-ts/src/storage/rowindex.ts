/**
 * The index of one source as rows: a head (`indexhead.ts`), sixteen postings parts (`rowparts.ts`) and the documents
 * in parts of `BLOCK` rows. A document keeps its row for as long as it is there.
 *
 * A documents part is its print, a line `[mtime_ns, size, ...]` by row, and a line per row: a `DocRow`, or `null` for a
 * free row. A part is read only when its own print is right and is the one the head names; if not, the read throws
 * `DamagedPart`, and `sure` mends the index and reads again.
 *
 * A change is made under the lock of the head, its texts all made before the first is written: the parts, then the head
 * that names them. A writer that dies between leaves parts the old head does not name: who needs one builds whole.
 */
import * as path from 'node:path';

import { pyDecodeUtf8 } from '../memory/pyfs.js';
import { lengthOf, pyRound9 } from '../memory/retrieval.js';
import * as fs from '../osfs.js';
import { cmpCodepoint } from '../pysem.js';
import { readRegular } from '../regularfile.js';
import { BLOCK, headOf, headText, isoAt, type DocRow, type HeadStamps, type IndexHead, type RowCols } from './indexhead.js';
import { SHARDS, dumpIndex, shardOf, type Field, type IndexDoc } from './indexdoc.js';
import { exclusive, removeStaleTemps } from './lock.js';
import { CODE_KEYWORDS, CODE_NAME, DamagedPart, MANY_TERMS, parseRun, printed, runIn, tableOf, termRun, type PartTable } from './rowparts.js';
import { docOfRow, patchedIndex, readAll, rowOfDoc, rowsIn, wholeIndex, type RowSource } from './rowpatch.js';
import { statStamp } from './statstamp.js';
import { replaceFile } from './tempfile.js';

/** An index whose last full refresh is older takes its next one full: an edit in place moves no directory. */
const FULL_REFRESH_EVERY_MS = 600_000;

/** How many runs, and terms without one, are held between two calls. */
const RUNS_HELD = 4096;

/** What a recall reads: columns, runs and rows of one and the same head, whatever the index holds by then. */
export interface IndexView {
  cols: RowCols;
  /** How many documents there are, the one apart too. */
  live: number;
  total: [number, number, number];
  /** The runs of the terms that are there; the document apart is in none. */
  runs: Map<string, number[]>;
  /** The row of a name; a free row has none. */
  rowOf: (name: string) => number | undefined;
}

export class RowIndex {
  /** The path of every file of the index, less `.head`, `.p<n>` or `.d<n>`. */
  readonly stem: string;
  readonly kind: string;
  /** The real path of the source. */
  readonly source: string;
  /** Whole builds and patches so far. */
  builds = 0;
  patches = 0;
  /** What the index is made from; `null` = it is only read. */
  private readonly files: RowSource | null;
  private head: IndexHead | null = null;
  /** The stamp of the file `head` is in, always set with it; `null` = it is in none. */
  private headStat: string | null = null;
  /** part -> its text, whose print is right. Used only while the head names that print. */
  private parts = new Map<string, string>();
  /** Number of a postings part -> its print and its table, where many terms were asked for. */
  private tables = new Map<number, [string, PartTable]>();
  /** term -> [print of its part, its run]. */
  private runs = new Map<string, [string, number[] | null]>();
  /** A names column, name -> row in it, and its free rows. */
  private rowTable: [string[], Map<string, number>, number[]] | null = null;
  /** What the documents were read from, and they. */
  private docTable: [string, Map<string, IndexDoc>] | null = null;

  constructor(stem: string, kind: string, source: string, files: RowSource | null = null) {
    this.stem = stem;
    this.kind = kind;
    this.source = source;
    this.files = files;
  }

  /** Take the head on disk; false = there is none, and none is held. */
  load(): boolean {
    const stat = this.stamp(); // before the read: a head that lands between is read again, not missed
    this.head = headOf(this.onDisk('head'), this.kind, this.source);
    this.headStat = this.head === null ? null : stat;
    return this.head !== null;
  }

  /** Hold the index of `docs`; every text to write as `[file, text]`, `<stem>.` left out, the head last. */
  build(docs: readonly IndexDoc[], stamps: HeadStamps): Array<[string, string]> {
    const [head, texts] = wholeIndex(docs, stamps);
    this.head = head;
    this.headStat = null;
    this.parts = new Map(texts);
    this.builds += 1;
    return [...texts, ['head', headText(head, this.kind, this.source)]];
  }

  /** Where the held head is: in its file, in memory alone, or there is none. */
  where(): 'disk' | 'memory' | 'nowhere' {
    if (this.head === null) return 'nowhere';
    return this.headStat === null ? 'memory' : 'disk';
  }

  // ----------------------------------------------------------------------- refresh

  /**
   * Bring the index up to its source. `fast` looks at the files only when their directory moved. What a term cannot be
   * (`TypeError`) is thrown, the index left as it was: a whole build would meet the same term.
   */
  refresh(mode: 'fast' | 'full' = 'fast'): 'fresh' | 'patched' | 'rebuilt' {
    const h = this.current();
    if (h !== null && mode === 'fast' && !this.due(h) && this.files!.dirMtime() === h.dir_mtime_ns) return 'fresh';
    return this.locked(() => this.update(mode));
  }

  /**
   * What `read` answers, a damaged part mended: by the head on disk when it is another one, else by a whole build. After
   * two turns `null`: there is no index to ask.
   */
  sure<T>(read: () => T): T | null {
    for (let turn = 0; ; turn += 1) {
      const h = this.head;
      try {
        return read();
      } catch (e) {
        if (!(e instanceof DamagedPart) || this.files === null) throw e;
      }
      if (turn === 2) return null;
      // A head in no file could not be written: the one on disk is an old one.
      this.locked(() => (h !== null && (this.headStat === null || this.current() === h) ? this.rebuild() : this.update('fast')));
    }
  }

  private due(h: IndexHead): boolean {
    return h.full_at <= isoAt(Date.now() - FULL_REFRESH_EVERY_MS) || h.full_at > isoAt(Date.now()); // a clock set back
  }

  private locked<T>(body: () => T): T {
    try {
      fs.mkdirSync(path.dirname(this.stem), { recursive: true });
    } catch {
      return body(); // nothing can be written there, and a lock would be waited for in vain
    }
    return exclusive(`${this.stem}.head`, body);
  }

  /** `refresh` under the lock. Another process may have done it while this one waited, so everything is asked again. */
  private update(mode: 'fast' | 'full'): 'fresh' | 'patched' | 'rebuilt' {
    const h = this.current();
    if (h !== null) {
      const dirMtime = this.files!.dirMtime(); // before the listing, as in `readAll`
      const full = mode === 'full' || this.due(h);
      const moved = dirMtime !== h.dir_mtime_ns;
      if (!full && !moved) return 'fresh';
      let got: [IndexHead, Array<[string, string]>] | null = null;
      try {
        got = patchedIndex(h, this.files!, (key, print) => this.part(key, print));
      } catch (e) {
        if (!(e instanceof DamagedPart)) throw e;
      }
      if (got !== null) {
        this.head = { ...got[0], dir_mtime_ns: dirMtime, full_at: full ? isoAt(Date.now()) : h.full_at };
        for (const [key, text] of got[1]) this.parts.set(key, text);
        this.write([...got[1], ['head', headText(this.head, this.kind, this.source)]]);
        if (got[0] === h && !moved) return 'fresh';
        this.patches += 1;
        return 'patched';
      }
    }
    return this.rebuild();
  }

  private rebuild(): 'rebuilt' {
    const [docs, stamps] = readAll(this.files!, isoAt(Date.now()));
    this.write(this.build(docs, stamps));
    return 'rebuilt';
  }

  /** The texts of the held head, itself last. Where they cannot be written the index is held in memory alone. */
  private write(texts: ReadonlyArray<readonly [string, string]>): void {
    this.headStat = null;
    try {
      const own = `${path.basename(this.stem)}.`;
      removeStaleTemps(path.dirname(this.stem), (base) => base.startsWith(own));
      for (const [key, text] of texts) replaceFile(`${this.stem}.${key}`, text);
      this.headStat = this.stamp();
    } catch (e) {
      if (typeof (e as NodeJS.ErrnoException).code !== 'string') throw e;
    }
  }

  private stamp(): string | null {
    try {
      return statStamp(`${this.stem}.head`);
    } catch {
      return null;
    }
  }

  /** The held head when it is the one on disk, else that one. */
  private current(): IndexHead | null {
    if (this.head === null || this.stamp() !== this.headStat) this.load();
    return this.head;
  }

  // ------------------------------------------------------------------------- reads

  /** The columns, and the runs of `terms`, of one head; `null` = there is no index to ask (`sure`). */
  view(terms: readonly string[]): IndexView | null {
    return this.sure(() => this.viewOf(terms));
  }

  private viewOf(terms: readonly string[]): IndexView {
    const h = this.held();
    const names = h.cols.name;
    const [, rows, free] = this.tableOf(names);
    const live = this.docCount();
    const rowOf = (name: string): number | undefined => rows.get(name);
    if (terms.length > 4 * MANY_TERMS) {
      return { cols: h.cols, live, total: h.lens_total, runs: this.manyRuns(terms, h, free), rowOf };
    }
    const runs = new Map<string, number[]>();
    for (const t of terms) {
      const i = shardOf(t);
      const print = h.posts[i]!;
      let got = this.runs.get(t);
      if (got === undefined || got[0] !== print) {
        const run = termRun(this.part(`p${i}`, print), t);
        got = [print, run === null ? null : parseRun(run, names, free)];
        if (this.runs.size >= RUNS_HELD) this.runs = new Map();
        this.runs.set(t, got);
      }
      if (got[1] !== null) runs.set(t, got[1]);
    }
    return { cols: h.cols, live, total: h.lens_total, runs, rowOf };
  }

  /** The runs of many terms: a part that is asked for more than a few gets a table, held for the next call. */
  private manyRuns(terms: readonly string[], h: IndexHead, free: readonly number[]): Map<string, number[]> {
    const asked = Array.from({ length: SHARDS }, (): string[] => []);
    const found = new Map<string, number[]>();
    for (const t of terms) {
      const i = shardOf(t);
      const got = this.runs.get(t);
      if (got === undefined || got[0] !== h.posts[i]) asked[i]!.push(t);
      else if (got[1] !== null) found.set(t, got[1]);
    }
    for (let i = 0; i < SHARDS; i += 1) {
      const mine = asked[i]!;
      if (mine.length === 0) continue;
      const print = h.posts[i]!;
      const text = this.part(`p${i}`, print);
      const held = this.tables.get(i);
      let table = held !== undefined && held[0] === print ? held[1] : null;
      if (table === null && mine.length > MANY_TERMS) {
        table = tableOf(text);
        this.tables.set(i, [print, table]);
      }
      for (const t of mine) {
        const run = table === null ? termRun(text, t) : runIn(table, t);
        if (run === null && table !== null) continue; // as quick to ask again
        const numbers = run === null ? null : parseRun(run, h.cols.name, free);
        if (numbers !== null) found.set(t, numbers);
        if (this.runs.size >= RUNS_HELD) this.runs = new Map();
        this.runs.set(t, [print, numbers]);
      }
    }
    const runs = new Map<string, number[]>();
    for (const t of terms) {
      const run = found.get(t);
      if (run !== undefined) runs.set(t, run);
    }
    return runs;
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
      for (const d of rowsIn(h, i, this.part(`d${i}`, h.blocks[i]!))) if (d !== null) all.push(d);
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
    const names = h.cols.name;
    const free = this.tableOf(names)[2];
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
        const run = parseRun(line.slice(cut + 1), names, free);
        for (let j = 0; j < run.length; j += 3) {
          for (let k = 0; k < run[j + 1]!; k += 1) add(line.slice(0, cut), names[run[j]! + k]!, run[j + 2]!);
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
    return this.tableOf(names)[1];
  }

  private tableOf(names: string[]): [string[], Map<string, number>, number[]] {
    if (this.rowTable !== null && this.rowTable[0] === names) return this.rowTable;
    const rows = new Map<string, number>();
    const free: number[] = [];
    for (let i = 0; i < names.length; i += 1) {
      if (names[i] === '') free.push(i);
      else rows.set(names[i]!, i);
    }
    if (rows.size + free.length !== names.length) throw new DamagedPart('head'); // a name twice
    this.rowTable = [names, rows, free];
    return this.rowTable;
  }

  private rowNamed(name: string): DocRow | null {
    const h = this.held();
    if (name === '') return h.apart;
    const row = this.rowsOf(h.cols.name).get(name);
    if (row === undefined) return null;
    const i = Math.floor(row / BLOCK);
    return rowsIn(h, i, this.part(`d${i}`, h.blocks[i]!))[row % BLOCK]!;
  }
}
