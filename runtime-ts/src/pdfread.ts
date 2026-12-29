/**
 * The pages of a PDF as rows of text (#316, J105-PT70): the placing of what the content streams show
 * into rows, and the counts of what no row carries. The reference is the reader `pdfread.py` was;
 * `pdfrun.ts`, `pdflex.ts`, `pdfdoc.ts` and `pdffonts.ts` are the parts below.
 *
 * A character whose font does not say what it is is counted and never rendered. A row is a slice
 * unit for `docread.page()`, not layout: two columns interleave, and a table is no table.
 */
import { PdfDocument, pdfVersion } from './pdfdoc.js';
import { PdfImageData } from './pdffilters.js';
import { buildFont, integerOf, undeclaredFont } from './pdffonts.js';
import { type PdfDict, PdfLexError, PdfLimitError, PdfRef, type PdfValue } from './pdflex.js';
import { Face, PageState, type Piece, type Source, isGap, runPage } from './pdfrun.js';
import { cmpCodepoint, pyStrip } from './pysem.js';

/** One page: its rows, and the counts behind everything the rows do not carry. */
export interface PdfPage {
  number: number;
  rows: string[];
  showOps: number;
  vouched: number;
  unmapped: number;
  unmappedFonts: string[];
  images: number;
  imageBytes: number;
  imageKinds: string[];
  /** How many content streams gave nothing, by the reader's words for why. */
  unread: [string, number][];
  /** How many forms are nested too deep to be run. */
  deepForms: number;
}

export interface PdfText {
  version: string;
  pages: PdfPage[];
  /** Pages past the last one that is read; `uncounted` when there may be more. */
  past: number;
  uncounted: boolean;
  /** Parts of the page tree too deep to be read. */
  deep: number;
  /** False when the document has no page tree to read, and its pages are in the order of their numbers. */
  inTree: boolean;
}

/** The reader of one document: what its pages share. */
class PageReader implements Source {
  /** Fonts by the object number their page names them with: most pages have the same ones. */
  private readonly faces = new Map<number, Face>();
  readonly silent = new Set<string>();
  /** The streams that ran, by object number. */
  private readonly ran = new Set<number>();
  /** The page is read again, every run by itself: that is this reader's doing, not the file's. */
  private free = false;

  constructor(
    readonly doc: PdfDocument,
    private readonly permissive: boolean,
  ) {}

  /** The font a `/Font` dictionary calls `name`. */
  face(dict: PdfDict | null, name: string): Face {
    const node = dict?.get(name);
    if (node === undefined) return new Face(undeclaredFont(name), this.permissive);
    if (!(node instanceof PdfRef)) return new Face(buildFont(this.doc, name, node), this.permissive);
    const known = this.faces.get(node.num);
    if (known !== undefined) return known;
    const made = new Face(buildFont(this.doc, name, node), this.permissive);
    this.faces.set(node.num, made);
    return made;
  }

  /** What the content streams of `page` leave. They are one stream, in this order. */
  private contents(page: PdfDict, resources: PdfDict | null, rotate: number, apart: boolean): PageState {
    const turned = ((rotate % 360) + 360) % 360;
    const state = new PageState(turned === 90 || turned === 270, apart);
    const contents = page.get('Contents') ?? null;
    const list = this.doc.resolve(contents);
    const streams: Uint8Array[] = [];
    for (const target of Array.isArray(list) ? list : [contents]) {
      if (target === null) continue;
      try {
        if (!this.free) this.doc.budget.start();
      } catch (error) {
        if (!(error instanceof PdfLimitError)) throw error;
        state.lose(error.message);
        break;
      }
      const data = this.data(target);
      if (data instanceof PdfLexError) state.lose(data.message);
      else if (data instanceof PdfImageData) state.lose(`stream filter /${data.filterName} makes an image, not page content`);
      else streams.push(data);
    }
    runPage(this, resources, state, streams);
    return state;
  }

  /** What `page` leaves, and its rows. */
  page(page: PdfDict, resources: PdfDict | null, rotate: number): [PageState, string[]] {
    const budget = this.doc.budget;
    const before = budget.text;
    const state = this.contents(page, resources, rotate, false);
    const rows = rowsOf(state.pieces);
    if (rows !== null) return [state, rows];
    // Something starts inside a piece, which is rare: read again, every run by itself.
    this.free = true;
    budget.text = before;
    const apart = this.contents(page, resources, rotate, true);
    this.free = false;
    return [state, rowsOf(apart.pieces)!];
  }

  /** The bytes of a stream; an image, or why they cannot be had. */
  data(node: PdfValue): Uint8Array | PdfImageData | PdfLexError {
    try {
      const data = this.doc.dataOf(node);
      if (!this.free) {
        const num = node instanceof PdfRef ? node.num : -1;
        this.doc.budget.spendContent(data.length, this.ran.has(num));
        this.ran.add(num);
      }
      return data;
    } catch (error) {
      if (error instanceof PdfImageData || error instanceof PdfLexError) return error;
      throw error;
    }
  }
}

/** Top to bottom, then left to right. */
function byPlace(a: Piece, b: Piece): number {
  if (a.y !== b.y) return a.y > b.y ? -1 : 1;
  return a.x < b.x ? -1 : a.x > b.x ? 1 : 0;
}

/** Whether `piece` starts at or before the last run of `before`, which starts at or before it. */
function startsInside(piece: Piece, before: Piece): boolean {
  return before.parts.length > 1 && piece.x <= before.lastX;
}

/** The text of the pieces of a row; `null` when one starts inside another. */
function rowText(row: Piece[]): string | null {
  const [first] = row;
  let line = first!.parts.join('');
  if (row.length > 1) {
    row.sort((a, b) => (a.x < b.x ? -1 : a.x > b.x ? 1 : 0));
    const said: string[] = [];
    let before: Piece | null = null;
    for (const piece of row) {
      if (before !== null) {
        if (startsInside(piece, before)) return null;
        if (isGap(piece.x - before.endX, piece.height)) said.push(' ');
      }
      for (const part of piece.parts) said.push(part);
      before = piece;
    }
    line = said.join('');
  }
  return pyStrip(line.replace(/[\t\r\n]/g, ' '));
}

/**
 * Pieces grouped into rows by baseline, top to bottom, and ordered by x; no row is only white space.
 * `null` when a piece has to be taken apart.
 */
function rowsOf(pieces: Piece[]): string[] | null {
  const lines: Piece[][] = [];
  let row: Piece[] = [];
  let baseline = 0;
  let before: Piece | null = null;
  for (const piece of [...pieces].sort(byPlace)) {
    // Of two heights, so of two tolerances: run by run they may fall into other rows.
    if (before !== null && startsInside(piece, before) && piece.y === before.y) return null;
    before = piece;
    const tolerance = 0.35 * piece.height;
    if (row.length > 0 && Math.abs(piece.y - baseline) <= (tolerance > 1.5 ? tolerance : 1.5)) {
      row.push(piece);
      continue;
    }
    row = [piece];
    lines.push(row);
    baseline = piece.y;
  }
  const rows: string[] = [];
  for (const line of lines) {
    const text = rowText(line);
    if (text === null) return null;
    if (text !== '') rows.push(text);
  }
  return rows;
}

function sorted(names: Set<string>): string[] {
  return [...names].sort(cmpCodepoint);
}

/**
 * Every page of a PDF, as rows this reader can vouch for. Throws `PdfLexError` for a file it cannot
 * read, which names what was seen.
 *
 * `vouch: false` is for the audit only: the rows then have every code the fonts give no meaning,
 * which is noise by construction; the counts stay those of the vouched reading.
 */
export function readPdf(raw: Uint8Array, vouch = true): PdfText {
  const version = pdfVersion(raw);
  const doc = new PdfDocument(raw);
  doc.refuseEncrypted();
  const nodes = doc.pages();
  if (nodes.length === 0) {
    throw new PdfLexError(
      `its structure yielded no page at all: ${doc.objects.size} objects were parsed and none of them is ` +
        'a page tree or a /Type/Page',
    );
  }
  const reader = new PageReader(doc, false);
  const audit = vouch ? null : new PageReader(doc, true);
  const pages: PdfPage[] = [];
  for (const [node, inherited] of nodes) {
    const resources = doc.asDict(inherited.get('Resources') ?? null);
    // The audit of the reference takes the page's own `/Rotate` only.
    const rotate = integerOf(doc.resolve((audit === null ? inherited : node).get('Rotate') ?? null)) ?? 0;
    const [state, rows] = reader.page(node, resources, rotate);
    pages.push({
      number: pages.length + 1,
      rows: audit === null ? rows : audit.page(node, resources, rotate)[1],
      showOps: state.showOps,
      vouched: state.vouched,
      unmapped: state.unmapped,
      unmappedFonts: sorted(state.unmappedFonts),
      images: state.images,
      imageBytes: state.imageBytes,
      imageKinds: sorted(state.imageKinds),
      unread: [...state.unread],
      deepForms: state.deepForms.size,
    });
  }
  return { version, pages, past: doc.pagesPast, uncounted: doc.pagesUncounted, deep: doc.pagesDeep, inTree: doc.pagesInTree };
}
