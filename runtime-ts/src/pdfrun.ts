/**
 * The run of the content streams of a PDF (#316, J105-PT70): what the operators show, where on the
 * page, and the counts of what they show without a meaning. `pdfread.ts` makes rows of it.
 */
import type { PdfDocument } from './pdfdoc.js';
import { PdfImageData } from './pdffilters.js';
import { type PdfFont, type PdfGlyph, integerOf, nameOr } from './pdffonts.js';
import { utf16Text } from './pdffontseams.js';
import {
  PDF_LIMITS,
  PageTokens,
  type PdfBudget,
  type PdfDict,
  PdfKeyword,
  PdfLexError,
  PdfLimitError,
  PdfRef,
  PdfStream,
  type PdfValue,
} from './pdflex.js';
import { pyStrip } from './pysem.js';

/** A form inside more forms than this is not run. */
export const DEEPEST_FORM = 8;
/** Operands past `MOST` are cut to the last `KEPT`: a stream without operators does not pile up. */
const MOST = 64;
const KEPT = 32;
/** The font sizes whose widths a font keeps. */
const MOST_SIZES = 256;

/** The six numbers `a b c d e f`. */
type Matrix = readonly number[];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** First `m`, then `n`. */
function multiply(m: Matrix, n: Matrix): Matrix {
  const [a, b, c, d] = [n[0]!, n[1]!, n[2]!, n[3]!];
  return [
    m[0]! * a + m[1]! * c,
    m[0]! * b + m[1]! * d,
    m[2]! * a + m[3]! * c,
    m[2]! * b + m[3]! * d,
    m[4]! * a + m[5]! * c + n[4]!,
    m[4]! * b + m[5]! * d + n[5]!,
  ];
}

/**
 * A run is what one operator showed. A piece is runs that follow each other on one baseline in one
 * height, left to right and close together: a line of a page is mostly one or two of them. `x` is
 * where its first run starts, `lastX` where its last one does.
 */
export interface Piece {
  y: number;
  x: number;
  lastX: number;
  endX: number;
  height: number;
  parts: string[];
}

/** What the content streams of one page left. */
export class PageState {
  readonly pieces: Piece[] = [];
  showOps = 0;
  vouched = 0;
  unmapped = 0;
  readonly unmappedFonts = new Set<string>();
  images = 0;
  imageBytes = 0;
  readonly imageKinds = new Set<string>();
  /** The images whose kinds are known: a page may draw one many times. */
  readonly drawn = new Set<string>();
  /** How many streams gave nothing, by the reader's own words for why. */
  readonly unread = new Map<string, number>();
  /** The forms that are nested too deep. */
  readonly deepForms = new Set<string>();
  /** How often a form was not run because it is open, or was one that cannot be had. */
  passedOver = 0;

  constructor(
    /** The page is turned by 90 or 270 degrees, and its rows go up. */
    readonly sideways: boolean,
    /** Every run is a piece of its own. */
    readonly apart: boolean,
  ) {}

  /** A stream whose data could not be had. */
  lose(why: string): void {
    this.unread.set(why, (this.unread.get(why) ?? 0) + 1);
  }

  /** All that running a form can leave here, as one number that only grows. */
  marks(): number {
    return this.pieces.length + this.showOps + this.images + this.unread.size + this.deepForms.size + this.passedOver;
  }
}

function lastName(operands: PdfValue[]): string | null {
  let name: string | null = null;
  for (const operand of operands) if (typeof operand === 'string') name = operand;
  return name;
}

/** The last `count` operands, when all of them are numbers. */
function numbers(operands: PdfValue[], count: number): number[] | null {
  const last = operands.length > count ? operands.slice(-count) : operands;
  if (last.length < count) return null;
  const out: number[] = [];
  for (const operand of last) {
    if (typeof operand === 'number') out.push(operand);
    else if (typeof operand === 'boolean') out.push(operand ? 1 : 0);
    else return null;
  }
  return out;
}

function number(operands: PdfValue[], fallback: number): number {
  const last = numbers(operands, 1);
  return last === null ? fallback : last[0]!;
}

/**
 * A font as a page shows it: what is asked for every character is in maps by the character whose
 * number is the code. A code the maps do not hold yet, or never, makes a width NaN.
 */
export class Face {
  readonly texts = new Map<string, string>();
  /** The characters without a text. */
  readonly gaps = new Set<string>();
  /** Every text so far is its code's own character: a string is its own text. */
  same = true;
  /** The longest text so far. */
  longest = 1;
  private readonly sizes = new Map<number, Map<string, number>>();

  constructor(
    readonly font: PdfFont,
    /** The audit path: a code without a meaning is rendered as the character of its number. */
    private readonly permissive: boolean,
  ) {}

  /** The widths at a font size, as far as they were asked for. */
  widths(size: number): Map<string, number> {
    const known = this.sizes.get(size);
    if (known !== undefined) return known;
    const made = new Map<string, number>();
    if (this.sizes.size >= MOST_SIZES) this.sizes.clear();
    this.sizes.set(size, made);
    return made;
  }

  /** Puts the codes of a string into the maps. */
  learn(codes: number[], size: number, budget: PdfBudget): void {
    const widths = this.widths(size);
    const before = widths.size;
    for (const code of codes) {
      // Where two codes are one character of the string, or a code is no character (UTF-16).
      if (code >= 0xd800 && (code <= 0xdfff || code === 0xfffd)) continue;
      const char = String.fromCharCode(code);
      if (widths.has(char)) continue;
      const glyph = this.font.glyph(code);
      widths.set(char, (glyph.width / 1000) * size);
      const text = this.textOf(glyph);
      if (text === null) this.gaps.add(char);
      this.texts.set(char, text ?? '');
      if (text !== null && text.length > this.longest) this.longest = text.length;
      if (text !== char) this.same = false;
    }
    budget.describe(2 * (widths.size - before));
  }

  textOf(glyph: PdfGlyph): string | null {
    return this.permissive ? glyph.unvouched : glyph.text;
  }
}

/**
 * The way back over `text`: minus the sum of its widths, NaN when one is not known. All that moves the
 * text position is kept as such a way back, and subtracted: compiled, `-` of an integer and a real is
 * several times faster than `+`, which may be one of texts.
 */
function wayBack(text: string, widths: Map<string, number>): number {
  let back = 0;
  for (const char of text) back -= widths.get(char)!;
  return back;
}

/** `wayBack` where each character is `tight` narrower, a space `wordTight` more, and `Tz` scales. */
function spacedWayBack(
  text: string,
  widths: Map<string, number>,
  tight: number,
  wordTight: number,
  scale: number,
): number {
  let back = 0;
  for (const char of text) {
    let step = widths.get(char)! - tight;
    if (char === ' ') step -= wordTight;
    back -= step * scale;
  }
  return back;
}

function textOf(text: string, texts: Map<string, string>): string {
  const out: string[] = [];
  for (const char of text) out.push(texts.get(char)!);
  return out.join('');
}

/** How long `textOf` would be. */
function lengthOf(text: string, texts: Map<string, string>): number {
  let length = 0;
  for (const char of text) length += texts.get(char)!.length;
  return length;
}

function countGaps(text: string, gaps: Set<string>): number {
  let count = 0;
  for (const char of text) if (gaps.has(char)) count += 1;
  return count;
}

/** What a content stream asks its document for. */
export interface Source {
  readonly doc: PdfDocument;
  /** The forms that show nothing, wherever they are drawn: they run once. */
  readonly silent: Set<string>;
  /** The font a `/Font` dictionary calls `name`. */
  face(dict: PdfDict | null, name: string): Face;
  /** The bytes of a stream; an image, or why they cannot be had. */
  data(node: PdfValue): Uint8Array | PdfImageData | PdfLexError;
}

/** Where a content stream runs: what a page and the forms on it have in common, and what not. */
interface Place {
  readonly reader: Source;
  readonly resources: PdfDict | null;
  readonly state: PageState;
  readonly depth: number;
  /** The forms this stream is inside of. */
  readonly open: Set<string>;
}

/** What a string shows, read one code at a time. */
interface Shown {
  text: string;
  codes: number;
  gaps: number;
  back: number;
}

/** For the strings whose codes are no characters, or that have a width that is NaN. */
function showCodes(
  face: Face,
  raw: Uint8Array,
  size: number,
  tight: number,
  wordTight: number,
  scale: number,
  budget: PdfBudget,
): Shown {
  const parts: string[] = [];
  let back = 0;
  let gaps = 0;
  const codes = face.font.codes(raw);
  for (const code of codes) {
    const glyph = face.font.glyph(code);
    const text = face.textOf(glyph);
    if (text === null) gaps += 1;
    else {
      budget.show(text.length);
      parts.push(text);
    }
    let step = (glyph.width / 1000) * size - tight;
    if (code === 32) step -= wordTight;
    back -= step * scale;
  }
  return { text: parts.join(''), codes: codes.length, gaps, back };
}

function addUnmapped(state: PageState, face: Face, count: number): void {
  if (count === 0) return;
  state.vouched -= count;
  state.unmapped += count;
  state.unmappedFonts.add(face.font.basefont);
}

/**
 * Runs the content streams of a page, which are one, or the one of a form. The text state is in local variables and a product
 * with a zero of a matrix is left out: a page shows thousands of strings, and compiled code pays for
 * every step. `q` and `Q` leave the text state alone, as the reference does.
 */
function runContent(at: Place, streams: Uint8Array[], outer: Matrix): void {
  const { reader, resources, state } = at;
  const { pieces, sideways, apart } = state;
  const budget = reader.doc.budget;
  const fontDict = reader.doc.asDict(resources?.get('Font') ?? null);
  const faces = new Map<string, Face>();
  const saved: Matrix[] = [];
  let ctm = outer;
  let showOps = 0;
  let vouched = 0;

  let face: Face | null = null;
  // Of `face`, at `size`; `texts` and `gaps` are null as long as nobody has to look into them.
  let twoByte = false;
  let widths = new Map<string, number>();
  let texts: Map<string, string> | null = null;
  let gaps: Set<string> | null = null;
  let size = 0;
  // `Tc` and `Tw`, negative; `Tz` as a factor; whether none of the three changes a width.
  let tight = 0;
  let wordTight = 0;
  let scale = 1;
  let plain = true;
  let leading = 0;
  let rise = 0;

  // The text matrix; the matrix of the line differs from it in the last two only.
  let a = 1;
  let b = 0;
  let c = 0;
  let d = 1;
  let x = 0;
  let y = 0;
  let lineX = 0;
  let lineY = 0;
  // `b` is 0; the CTM is the identity.
  let level = true;
  let flat = ctm === IDENTITY;
  // Of the text matrix and the CTM together: whether they are known, whether they neither turn nor
  // lift, the height of the text and the length of one unit.
  let placed = false;
  let upright = true;
  let height = 1;
  let stretch = 1;

  // The piece the last run is in. It is told its `lastX` and `endX` when it is closed.
  let piece: Piece | null = null;
  let parts: string[] = [];
  let pieceY = 0;
  let pieceHeight = 0;
  let lastX = 0;
  let endX = 0;

  const setPlain = (): void => {
    plain = scale === 1 && tight === 0 && (wordTight === 0 || twoByte);
  };

  const use = (next: Face): void => {
    face = next;
    twoByte = next.font.twoByte;
    widths = next.widths(size);
    texts = next.same ? null : next.texts;
    gaps = next.gaps.size === 0 ? null : next.gaps;
    setPlain();
  };

  const faceFor = (name: string): Face => {
    const known = faces.get(name);
    if (known !== undefined) return known;
    const made = reader.face(fontDict, name);
    faces.set(name, made);
    return made;
  };

  const setMatrix = (m: Matrix): void => {
    a = m[0]!;
    b = m[1]!;
    c = m[2]!;
    d = m[3]!;
    x = m[4]!;
    y = m[5]!;
    lineX = x;
    lineY = y;
    level = b === 0;
    placed = false;
  };

  /** Starts a line `right` and `up` from the start of the one before. */
  const startLine = (right: number, up: number): void => {
    if (level && c === 0) {
      lineX += right * a;
      lineY += up * d;
    } else {
      lineX += right * a + up * c;
      lineY += right * b + up * d;
    }
    x = lineX;
    y = lineY;
  };

  /** Moves the text position by minus `back`, in text space. */
  const advance = (back: number): void => {
    x -= back * a;
    if (!level) y -= back * b;
  };

  const measureUnit = (): void => {
    flat = ctm === IDENTITY;
    upright = rise === 0 && level && c === 0 && ctm[1] === 0 && ctm[2] === 0;
    let across = a;
    let up = d;
    if (!upright) {
      across = a * ctm[0]! + b * ctm[2]!;
      up = c * ctm[1]! + d * ctm[3]!;
    } else if (!flat) {
      across = a * ctm[0]!;
      up = d * ctm[3]!;
    }
    height = Math.abs(size * up);
    if (height === 0) height = size === 0 ? 1 : Math.abs(size);
    // Through both matrices: the CTM alone measures short every run that a `Tm` scales, which shows
    // as spaces inside words.
    stretch = across === 0 ? 1 : Math.abs(across);
    placed = true;
  };

  const closePiece = (): void => {
    if (piece === null) return;
    piece.lastX = lastX;
    piece.endX = endX;
    piece = null;
  };

  const addRun = (runY: number, runX: number, runEnd: number, text: string): void => {
    const distance = runX - endX;
    if (piece !== null && runY === pieceY && runX >= lastX && height === pieceHeight && distance <= height) {
      if (isGap(distance, height)) parts.push(' ');
      parts.push(text);
    } else {
      closePiece();
      parts = [text];
      piece = { y: runY, x: runX, lastX: runX, endX: runEnd, height, parts };
      if (pieces.length >= PDF_LIMITS.places) {
        piece = null;
        throw new PdfLimitError(`a page shows text in more than ${PDF_LIMITS.places} places`);
      }
      pieces.push(piece);
      pieceY = runY;
      pieceHeight = height;
    }
    lastX = runX;
    endX = runEnd < runX ? runX : runEnd;
    if (apart) closePiece();
  };

  /** Puts a text on the page, unless it is white space, and moves past it. */
  const place = (text: string, back: number): void => {
    if (pyStrip(text) !== '') {
      if (!placed) measureUnit();
      let runX = x;
      let runY = y;
      if (!upright) {
        const m = multiply([a, b, c, d, x, y], ctm);
        runX = rise * m[2]! + m[4]!;
        runY = rise * m[3]! + m[5]!;
      } else if (!flat) {
        runX = x * ctm[0]! + ctm[4]!;
        runY = y * ctm[3]! + ctm[5]!;
      }
      const runEnd = runX - back * stretch;
      if (sideways) addRun(runX, -runY, -runY + (runEnd - runX), text);
      else addRun(runY, runX, runEnd, text);
    }
    advance(back);
  };

  const wayBackOf = (text: string): number =>
    plain ? wayBack(text, widths) : spacedWayBack(text, widths, tight, twoByte ? 0 : wordTight, scale);

  const show = (raw: Buffer): void => {
    if (face === null) return;
    showOps += 1;
    const text = twoByte ? utf16Text(raw.toString('hex')) : raw.toString('latin1');
    let back = wayBackOf(text);
    if (Number.isNaN(back)) {
      face.learn(face.font.codes(raw), size, reader.doc.budget);
      use(face);
      back = wayBackOf(text);
      if (Number.isNaN(back)) {
        const shown = showCodes(face, raw, size, tight, twoByte ? 0 : wordTight, scale, budget);
        vouched += shown.codes;
        addUnmapped(state, face, shown.gaps);
        place(shown.text, shown.back);
        return;
      }
    }
    // Counted before it is made: a string of many codes may stand for far more than there is room for.
    budget.show(texts === null || face.longest === 1 ? text.length : lengthOf(text, texts));
    vouched += text.length;
    if (gaps !== null) addUnmapped(state, face, countGaps(text, gaps));
    place(texts === null ? text : textOf(text, texts), back);
  };

  const showLast = (operands: PdfValue[]): void => {
    const last = operands.length === 0 ? null : operands[operands.length - 1]!;
    if (Buffer.isBuffer(last)) show(last);
  };

  const showArray = (operands: PdfValue[]): void => {
    const last = operands.length === 0 ? null : operands[operands.length - 1]!;
    if (!Array.isArray(last)) return;
    for (const item of last) {
      if (typeof item === 'number') advance((item / 1000) * size * scale);
      else if (Buffer.isBuffer(item)) show(item);
      else if (item === true) advance((1 / 1000) * size * scale);
    }
  };

  const run = (name: string, operands: PdfValue[]): void => {
    switch (name) {
      case 'Tj':
        showLast(operands);
        break;
      case 'TJ':
        showArray(operands);
        break;
      case 'Td':
      case 'TD': {
        const by = numbers(operands, 2);
        if (by === null) break;
        if (name === 'TD') leading = -by[1]!;
        startLine(by[0]!, by[1]!);
        break;
      }
      case 'Tm': {
        const m = numbers(operands, 6);
        if (m !== null) setMatrix(m);
        break;
      }
      case 'Tf': {
        const font = lastName(operands);
        size = number(operands, size);
        const next = font === null ? face : faceFor(font);
        if (next !== null) use(next);
        placed = false;
        break;
      }
      case 'BT':
      case 'ET':
        setMatrix(IDENTITY);
        break;
      case 'q':
        saved.push(ctm);
        break;
      case 'Q':
        ctm = saved.pop() ?? ctm;
        placed = false;
        break;
      case 'cm': {
        const m = numbers(operands, 6);
        if (m !== null) ctm = multiply(m, ctm);
        placed = false;
        break;
      }
      case 'T*':
        startLine(0, -leading);
        break;
      case 'TL':
        leading = number(operands, leading);
        break;
      case 'Tc':
        tight = -number(operands, -tight);
        setPlain();
        break;
      case 'Tw':
        wordTight = -number(operands, -wordTight);
        setPlain();
        break;
      case 'Tz':
        if (numbers(operands, 1) !== null) scale = number(operands, 100) / 100;
        setPlain();
        break;
      case 'Ts':
        rise = number(operands, rise);
        placed = false;
        break;
      case '"': {
        // The two before the string, which itself need not be one.
        const both = numbers(operands.slice(-3, -1), 2);
        if (both !== null) {
          wordTight = -both[0]!;
          tight = -both[1]!;
          setPlain();
        }
        startLine(0, -leading);
        showLast(operands);
        break;
      }
      case "'":
        startLine(0, -leading);
        showLast(operands);
        break;
      case 'INLINE_IMAGE':
        state.images += 1;
        state.imageKinds.add('inline');
        break;
      case 'Do': {
        const object = lastName(operands);
        closePiece();
        if (object !== null) draw(at, object, ctm);
        // The form may have taught the font codes that `texts` and `gaps` do not know of.
        if (face !== null) use(face);
        break;
      }
      default:
        break;
    }
  };

  let operands: PdfValue[] = [];
  let stopped: PdfLimitError | null = null;
  const reading = new PageTokens(streams, reader.doc.budget);
  try {
    for (let tokens = reading.nextTokens(); tokens !== null; tokens = reading.nextTokens()) {
      for (const token of tokens) {
        if (typeof token !== 'number' && token instanceof PdfKeyword) {
          run(token.name, operands);
          operands = [];
        } else {
          operands.push(token);
          if (operands.length > MOST) operands = operands.slice(-KEPT);
        }
      }
      if (reading.limit !== '') throw new PdfLimitError(reading.limit);
    }
  } catch (error) {
    if (!(error instanceof PdfLimitError)) throw error;
    stopped = error;
  }
  closePiece();
  state.showOps += showOps;
  state.vouched += vouched;
  // What was shown so far stays; the page and all streams around this one end here.
  if (stopped !== null) throw stopped;
}

/** Runs the content streams of a page itself. */
export function runPage(reader: Source, resources: PdfDict | null, state: PageState, streams: Uint8Array[]): void {
  try {
    runContent({ reader, resources, state, depth: 0, open: new Set() }, streams, IDENTITY);
  } catch (error) {
    if (!(error instanceof PdfLimitError)) throw error;
    state.lose(error.message);
  }
}

/** `Do`: counts an image, runs a form. */
function draw(at: Place, name: string, ctm: Matrix): void {
  const { reader, state, open } = at;
  const doc = reader.doc;
  if (!state.apart) doc.budget.start();
  const node = doc.asDict(at.resources?.get('XObject') ?? null)?.get(name) ?? null;
  const object = doc.resolve(node);
  if (!(node instanceof PdfRef) || !(object instanceof PdfStream)) return;
  const mark = `${node.num} ${node.gen}`;
  if (reader.silent.has(mark)) return;
  const subtype = nameOr(doc.budget, doc.resolve(object.dict.get('Subtype') ?? null), '');
  if (subtype === 'Image') {
    state.images += 1;
    state.imageBytes += integerOf(doc.resolve(object.dict.get('Length') ?? null)) ?? object.raw.length;
    if (state.drawn.has(mark)) return;
    state.drawn.add(mark);
    const filters = doc.resolve(object.dict.get('Filter') ?? null);
    for (const filter of Array.isArray(filters) ? filters.slice(0, PDF_LIMITS.filters) : [filters]) {
      state.imageKinds.add(nameOr(doc.budget, doc.resolve(filter), 'raw'));
    }
    return;
  }
  if (subtype !== 'Form') return;
  if (open.has(mark)) {
    state.passedOver += 1;
    return;
  }
  if (at.depth >= DEEPEST_FORM) {
    state.deepForms.add(mark);
    return;
  }
  open.add(mark);
  const before = state.marks();
  const data = reader.data(node);
  if (data instanceof PdfLexError) {
    // The mark stays here too: a second `Do` of it is the same stream.
    state.lose(data.message);
    return;
  }
  if (data instanceof PdfImageData) {
    // The mark stays, as in the reference: a second `Do` of it counts nothing.
    state.images += 1;
    state.imageKinds.add(data.filterName);
    return;
  }
  const resources = doc.asDict(object.dict.get('Resources') ?? null);
  const matrix = formMatrix(doc, object.dict.get('Matrix') ?? null);
  runContent(
    { reader, resources, state, depth: at.depth + 1, open },
    [data],
    matrix === null ? ctm : multiply(matrix, ctm),
  );
  open.delete(mark);
  if (state.marks() === before) reader.silent.add(mark);
}

function formMatrix(doc: PdfDocument, node: PdfValue): Matrix | null {
  const value = doc.resolve(node);
  if (!Array.isArray(value) || value.length !== 6) return null;
  return numbers(value.map((item) => doc.resolve(item)), 6);
}

/** Whether a distance between two runs is wider than a letter's: then a space goes there. */
export function isGap(distance: number, height: number): boolean {
  return distance > 0.22 * (height < 1 ? 1 : height);
}
