/**
 * The hot index: what a recall reads of one source, derived from its files (#204, S1/S3). `rowindex.ts` holds it, as a
 * head and parts under `~/.bantamkit/index/` or `INDEX_DIR_ENV`; here is what a source is: which files it lists, and how
 * one is read as a document. `runtime-py`'s `storage/hotindex.py` is the generated twin, byte for byte on every file, so
 * either runtime reads what the other wrote.
 *
 * - `"facts"`: `<store>/facts/*.md`, listed and parsed by `MemoryStore`'s own `factPaths` and `readFact`, so the index
 *   holds exactly what recall reads.
 * - `"native"`: Claude Code's auto-memory dir, `<dir>/*.md` except `MEMORY.md`, read with a port of the reference's
 *   `divergence.parse_fact`. READ-ONLY: nothing is written there.
 *
 * Version 6: `<sha16>.v6.*`, only what changed is written. The files of an older version (`<sha16>.json`,
 * `<sha16>.postings-NN.json`, `<sha16>.words-NN.json`) are not read, changed or removed: a 1.0.0 on the same home works on.
 */
import * as fs from '../osfs.js';
import * as path from 'node:path';

import { BantamError } from '../errors.js';
import { parseFrontmatter, pyStrip, splitFactText } from '../memory/factfile.js';
import { PyOSError, pyJoin, pyOSErrorText } from '../memory/pyfs.js';
import { MemoryStore, pyText, tokens } from '../memory/store.js';
import { cmpCodepoint } from '../pysem.js';
import { readRegularText } from '../regularfile.js';
import { extractRefs, factRefs } from '../touch/refs.js';
import { BLOCK, ROW_VERSION, type RowCols } from './indexhead.js';
import { SHARDS, sha16, type Field, type IndexDoc } from './indexdoc.js';
import { parseNative } from './nativefact.js';
import { nodeRealpath } from './realpath.js';
import { RowIndex, type IndexView } from './rowindex.js';
import { readAll, type ReadDoc, type RowSource } from './rowpatch.js';
import { statFile, statMtimeNs } from './statstamp.js';

export { DUPLICATE, SHARDS, dumpIndex, sha16, shardOf, type Field, type IndexDoc } from './indexdoc.js';

/** 6 (#400): rows that keep their number, in parts. */
export const INDEX_VERSION = ROW_VERSION;
export const FULL_REFRESH_EVERY_S = 600;
export const FAMILIES = ['postings'] as const;
/**
 * Where `MemoryStore.index()` keeps hot indexes instead of `~/.bantamkit/index/`, when set and
 * non-empty. Honoured by both runtimes; the test runners and the conformance harness set it, so a
 * run never writes the operator's home.
 */
export const INDEX_DIR_ENV = 'BANTAMKIT_INDEX_DIR';

export type IndexKind = 'facts' | 'native';
export type RefreshMode = 'fast' | 'full';
export type RefreshResult = 'fresh' | 'rebuilt' | 'patched';
export type Posting = [name: string, field: Field, tf: number];
export type Family = (typeof FAMILIES)[number];

// The whole `[[x]]`; `wikiLinks` takes the two brackets off each side. (Was `/\[\[(…)\]\]/gu`
// with `matchAll`: no match can be empty or hold a bracket or a newline, so each match and its
// group are the same text without `u`, and `match` with `g` lists exactly the matches.)
const WIKI = /\[\[[^[\]\n]+\]\]/g;
// `^…` under `m`, spelled without the flag: a start of input or any of JS's four line terminators
// before it (#316 G4, J90-2; the same `test` answer on every string).
const TAGS_LINE = /(?:^|[\n\r\u2028\u2029])tags:/;
// Claude Code nests `links` under `metadata:`, so the native read looks at indented keys too.
const NATIVE_EXTRA_LINE = /(?:^|[\n\r\u2028\u2029])[ \t]*(?:tags|links):/;

/** Days from 1970-01-01 to `y-m-d` in the proleptic Gregorian calendar (`y` at least 1). */
export function daysFromCivil(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * ((m + 9) % 12) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

function wikiLinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.match(WIKI) ?? []) {
    const s = pyStrip(m.slice(2, -2));
    if (s) out.push(s);
  }
  return out;
}

const dedupe = (items: string[]): string[] => [...new Set(items)];

/** `tags`: kept only when it is a list of strings. */
function strList(value: unknown): string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...(value as string[])] : [];
}

/** A store fact file's frontmatter, split as the store splits it (`splitFactText`, J103-B6). */
function frontOf(text: string): string {
  const parts = splitFactText(text);
  return parts.length === 3 ? parts[1]! : '';
}

/** The frontmatter as a mapping, read only when it holds a key `pattern` names. */
function secondary(p: string, pattern: RegExp): Record<string, unknown> {
  try {
    const front = frontOf(readRegularText(p));
    if (!pattern.test(front)) return {};
    return parseFrontmatter(front) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The files of one source. */
class SourceFiles implements RowSource {
  readonly source: string;
  readonly dir: string;
  private readonly native: boolean;
  private reader: MemoryStore | null = null;

  constructor(source: string, dir: string, native: boolean) {
    this.source = source;
    this.dir = dir;
    this.native = native;
  }

  private store(): MemoryStore {
    // The store's own reader, `create: false`: an index never makes a store exist.
    if (this.reader === null) this.reader = new MemoryStore(this.source, { create: false });
    return this.reader;
  }

  dirMtime(): string | null {
    try {
      return statMtimeNs(this.dir);
    } catch {
      return null;
    }
  }

  /** The files, in the order the source's own reader lists them: code points of the file name. */
  listing(): Array<[string, string, number]> {
    const out: Array<[string, string, number]> = [];
    for (const f of this.native ? this.mdNames() : this.store().factPaths()) {
      const p = this.native ? pyJoin(this.dir, f) : f;
      let st: [string, number, boolean];
      try {
        st = statFile(p);
      } catch {
        continue; // gone between the listing and the stat: it is not there
      }
      if (!this.native || st[2]) out.push([path.basename(p), st[0], st[1]]);
    }
    return out;
  }

  /** A native directory's `*.md` names but `MEMORY.md`, files or not. */
  private mdNames(): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    return names.filter((n) => n.endsWith('.md') && n !== 'MEMORY.md').sort(cmpCodepoint);
  }

  /** One file as a document without its stat, or the sentence it was skipped with. */
  parse(file: string): ReadDoc | string {
    return this.read(pyJoin(this.dir, file));
  }

  read(p: string): ReadDoc | string {
    const file = path.basename(p);
    if (!this.native) {
      let fact;
      try {
        fact = this.store().readFact(p);
      } catch (e) {
        if (e instanceof PyOSError) return pyOSErrorText(e);
        if (e instanceof BantamError) return e.message;
        throw e;
      }
      const extra = secondary(p, TAGS_LINE);
      return {
        file,
        name: pyText(fact.name),
        description: pyText(fact.description),
        type: pyText(fact.type),
        keywords: [...(fact.keywords ?? [])],
        links: dedupe([...fact.links.map((x) => pyText(x)), ...wikiLinks(fact.body)]),
        tags: strList(extra['tags']),
        refs: factRefs(pyText(fact.description), [...(fact.keywords ?? [])].map((x) => pyText(x)), pyText(fact.body)),
        loose: typeof fact.name !== 'string',
      };
    }
    let stored;
    try {
      stored = parseNative(p);
    } catch (e) {
      if (e instanceof BantamError) return e.message;
      throw e;
    }
    // `stored.front` is the frontmatter `parseNative` read, `frontOf` of the same text (#316 G4,
    // J90-PF: the file was read a second time for it).
    const extra = NATIVE_EXTRA_LINE.test(stored.front) ? stored.meta : {};
    const md = extra['metadata'];
    const nested = md !== null && typeof md === 'object' && !Array.isArray(md) ? (md as Record<string, unknown>) : {};
    // A top-level key wins, as a top-level `type` does in `parse_fact`.
    const fl = 'links' in extra ? extra['links'] : nested['links'];
    const frontLinks = Array.isArray(fl) ? fl.map((x) => pyText(x)) : [];
    const tags = 'tags' in extra ? extra['tags'] : nested['tags'];
    return {
      file,
      name: stored.name,
      description: stored.description,
      type: stored.type,
      keywords: [],
      links: dedupe([...frontLinks, ...wikiLinks(stored.body)]),
      tags: strList(tags),
      refs: extractRefs(`${stored.description}\n${stored.body}`),
      loose: false,
    };
  }
}

// How the rows of a names column stand in name order, the free ones left out.
export interface NameOrder {
  // `[row, rows, new row]` of rows that stand together in both orders, by new row.
  readonly parts: ReadonlyArray<readonly [number, number, number]>;
  // The columns in this order, once a pool was asked for them (`store.inNameOrder`).
  kept: object | null;
}

// What a pool says of a head beside its columns, as a whole build would: the order of the rows, `null` when they stand
// in name order with none free, and the types that some row holds, by name.
export interface Shape {
  readonly order: NameOrder | null;
  readonly type: readonly number[];
  readonly types: readonly string[];
}

// The order of `names` by code point; `rowOf` gives the row of each that is not free.
export function nameOrderOf(names: readonly string[], rowOf: (name: string) => number | undefined): NameOrder {
  const sorted = [...names].sort(cmpCodepoint);
  const parts: Array<[number, number, number]> = [];
  let free = 0;
  while (sorted[free] === '') free += 1;
  const m = sorted.length;
  let from = free;
  let next = -1;
  for (let i = free; i < m; i += 1) {
    const name = sorted[i]!;
    if (name !== names[next]) {
      if (i > from) parts.push([next - i + from, i - from, from - free]);
      from = i;
      next = rowOf(name)!;
    }
    next += 1;
  }
  if (from < m) parts.push([next - m + from, m - from, from - free]);
  return { parts, kept: null };
}

export class HotIndex {
  readonly source: string;
  readonly kind: IndexKind;
  readonly home: string;
  readonly real: string;
  /** The head; its parts stand beside it (`paths`). */
  readonly path: string;
  readonly dir: string;
  private readonly files: SourceFiles;
  private rows: RowIndex;
  /** A names column, and its `shape`. */
  private held: [string[] | null, Shape] = [null, { order: null, type: [], types: [] }];

  constructor(source: string, kind: IndexKind, home: string, indexDir: string | null = null) {
    if (kind !== 'facts' && kind !== 'native') throw new Error(`unknown index kind: ${String(kind)}`);
    this.source = pyJoin(source);
    this.kind = kind;
    this.home = home;
    this.real = nodeRealpath(this.source);
    this.path = path.join(indexDir ?? path.join(home, '.bantamkit', 'index'), `${sha16(this.source)}.v6.head`);
    this.dir = kind === 'facts' ? pyJoin(this.source, 'facts') : this.source;
    this.files = new SourceFiles(this.source, this.dir, kind === 'native');
    this.rows = this.unread();
  }

  private unread(): RowIndex {
    return new RowIndex(this.path.slice(0, -5), this.kind, this.real, this.files);
  }

  refresh(mode: RefreshMode = 'fast'): RefreshResult {
    if (mode !== 'fast' && mode !== 'full') throw new Error(`unknown refresh mode: ${String(mode)}`);
    return this.rows.refresh(mode);
  }

  /** What `read` answers from an index that is whole; one that is held in memory alone when the files on disk never are. */
  private whole<T>(read: () => T): T {
    const got = this.rows.sure((): [T] => [read()]);
    if (got !== null) return got[0];
    this.hold();
    return read();
  }

  /** Hold what the files say now, written nowhere. */
  private hold(): void {
    const [docs, stamps] = readAll(this.files, '');
    this.rows.build(docs, stamps);
  }

  private anyView(terms: readonly string[]): IndexView {
    const got = this.rows.view(terms);
    if (got !== null) return got;
    this.hold();
    return this.rows.view(terms)!;
  }

  // ------------------------------------------------------------------------- reads

  /** The columns, and the runs of `terms`, of one head; `null` when the files must answer. */
  view(terms: readonly string[]): IndexView | null {
    const got = this.rows.view(terms);
    // A document named '' is in no row. The head asked here is the one `view` read.
    return got === null || this.rows.fileOf('') !== null ? null : got;
  }

  // `cols` and `rowOf` are those of a `view`. Made once for a head: a recall with many ties compares no names.
  shape(cols: RowCols, rowOf: (name: string) => number | undefined): Shape {
    const { name, type, types } = cols;
    if (this.held[0] !== name) {
      const got = nameOrderOf(name, rowOf);
      const order = (got.parts[0]?.[1] ?? 0) === name.length ? null : got;
      const used = new Set(order === null ? type : order.parts.flatMap(([from, rows]) => type.slice(from, from + rows)));
      const kinds = [...used].map((c) => types[c]!).sort(cmpCodepoint);
      const code = types.map((t) => Math.max(kinds.indexOf(t), 0)); // a free row's is read by nobody
      const same = kinds.length === types.length && code.every((c, i) => c === i);
      this.held = [name, { order, type: same ? type : type.map((c) => code[c]!), types: same ? types : kinds }];
    }
    return this.held[1];
  }

  /** Every document, by name in code-point order. */
  docs(): Map<string, IndexDoc> {
    return this.whole(() => this.rows.docs());
  }

  /** `docs`: a part is checked by its print whenever it is read. */
  docsUnchecked(): Map<string, IndexDoc> {
    return this.docs();
  }

  /** The names with their rows. */
  names(): Map<string, number> {
    return this.whole(() => this.rows.names());
  }

  doc(name: string): IndexDoc | null {
    return this.whole(() => this.rows.doc(name));
  }

  /** The columns by row; a row named `''` is free. */
  cols(): RowCols {
    return this.anyView([]).cols;
  }

  /** The file the index holds `name` in; `null` when absent. */
  fileOf(name: string): string | null {
    return this.whole(() => this.rows.fileOf(name));
  }

  /** term -> `[name, field, count]`, by name in code-point order, then by field. */
  postings(): Map<string, Posting[]> {
    return this.whole(() => this.rows.postings());
  }

  /** `postings` of those of `terms` that are there. */
  query(terms: Iterable<string>): Map<string, Posting[]> {
    const all = this.postings();
    return new Map([...new Set(terms)].filter((t) => all.has(t)).map((t) => [t, all.get(t)!]));
  }

  /** term -> `[row, count, code, ...]`, rows ascending. */
  segments(terms: Iterable<string>): Map<string, number[]> {
    return this.anyView([...terms]).runs;
  }

  /** `{word: [name, ...]}` over the v1 recall tokens. */
  queryWords(words: Iterable<string>): Map<string, string[]> {
    const want = [...words];
    return this.whole(() => this.rows.queryWords(want, tokens));
  }

  df(): Map<string, number> {
    return this.whole(() => this.rows.df());
  }

  avgdl(): number {
    return this.whole(() => this.rows.avgdl());
  }

  /** How many docs the index holds (the Python shim's `size()`; a method of that name is refused here, #316 G4). */
  docCount(): number {
    return this.whole(() => this.rows.docCount());
  }

  /** `name`'s token counts per FIELD_BOOST field; `null` when absent. */
  lens(name: string): [number, number, number] | null {
    return this.whole(() => this.rows.lens(name));
  }

  /** The sum of every doc's `lens`, field by field. */
  lensTotal(): [number, number, number] {
    return this.whole(() => this.rows.lensTotal());
  }

  get skipped(): Map<string, string> {
    return this.whole(() => this.rows.skipped);
  }

  /** Files whose fact `name` is not a string (`name: 7`): the index keys them by `pyText`. */
  get loose(): string[] {
    return this.whole(() => this.rows.loose);
  }

  /** What moves whenever the docs may have (#200, the touch graph's strong print). */
  headPrint(): string {
    return this.whole(() => this.rows.headPrint());
  }

  // -------------------------------------------------------------------------- disk

  /** False when the index could not be written: it is held in memory alone. */
  get persisted(): boolean {
    return this.rows.where() !== 'memory';
  }

  /** An index is held, or a head is on disk. */
  exists(): boolean {
    if (this.rows.where() !== 'nowhere') return true;
    try {
      fs.lstatSync(this.path);
      return true;
    } catch {
      return false;
    }
  }

  /** Forget what is held in memory; the next read starts from the disk. */
  invalidate(): void {
    this.rows = this.unread();
  }

  shardPath(family: Family, i: number): string {
    if (family !== 'postings') throw new Error(`no such family: ${String(family)}`);
    return `${this.rows.stem}.p${i}`;
  }

  /** Every file of the index: the head, and the parts it names. */
  paths(): string[] {
    const out = [this.path];
    for (let i = 0; i < SHARDS; i += 1) out.push(this.shardPath('postings', i));
    const rows = this.cols().name.length;
    for (let i = 0; i * BLOCK < rows; i += 1) out.push(`${this.rows.stem}.d${i}`);
    return out;
  }

  /**
   * Any one file read as this source reads its own, as a doc stamped `(mtimeNs, size)`, or the
   * sentence it was refused with. The cold index keeps `archive/` facts in this shape. A file
   * whose `name` is not a string is refused here, where the hot index lists it as `loose`.
   */
  parseFile(p: string, mtimeNs: string, size: number): IndexDoc | string {
    const got = this.files.read(p);
    if (typeof got === 'string') return got;
    if (got.loose) return 'name is not a string';
    const { file, name, description, type, keywords, links, tags, refs } = got;
    return { file, name, description, type, keywords, links, tags, refs, mtime_ns: mtimeNs, size };
  }
}
