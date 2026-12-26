/**
 * The PDF arm of `docread` (#316, J105-PT71): one part a page, what each page does not carry as
 * counts, and the sentence for a file that gave no text. Both runtimes run it.
 *
 * It is loaded only when a PDF is read (`docpdfseams.ts`), so it imports the PDF reader and never
 * `docread.ts`: what it answers is plain records, and `extractPdf` there makes the `Document`.
 * The subjects are `docread`'s `OMIT_*`, which the Node test holds equal; `unread-stream` is of PDF only.
 */
import { DEEPEST_PAGE, MOST_PAGES } from './pdfdoc.js';
import { type PdfPage, type PdfText, readPdf } from './pdfread.js';
import { DEEPEST_FORM } from './pdfrun.js';
import { cmpCodepoint, pyStrip } from './pysem.js';

export interface PdfOmission {
  subject: string;
  count: number;
  size: number;
  what: string;
  facts: [string, number][];
}

export interface PdfPart {
  name: string;
  index: number;
  rows: string[];
  omissions: PdfOmission[];
}

/** The parts of a document with text; else no part, and `refusal` says why. */
export interface PdfDocumentRead {
  parts: PdfPart[];
  omissions: PdfOmission[];
  refusal: string;
}

/** What of the document was not read, for `noText`; empty when all of it was. */
function notRead(text: PdfText): string {
  const reasons = new Map<string, number>();
  let deep = 0;
  for (const page of text.pages) {
    for (const [why, count] of page.unread) reasons.set(why, (reasons.get(why) ?? 0) + count);
    deep += page.deepForms;
  }
  const said: string[] = [];
  for (const [why, count] of reasons) said.push(`${count} content stream(s) (${why})`);
  if (deep !== 0) said.push(`${deep} form(s) nested deeper than ${DEEPEST_FORM}`);
  if (text.past !== 0) said.push(`${text.past}${text.uncounted ? ' or more' : ''} page(s) past the first ${MOST_PAGES}`);
  if (text.deep !== 0) said.push(`${text.deep} part(s) of its page tree deeper than ${DEEPEST_PAGE} levels`);
  return said.join(', ');
}

/** The one sentence for a PDF that yielded no text, and it says WHICH of the reasons. */
function noText(text: PdfText): string {
  const lost = notRead(text);
  if (lost === '') return noTextRead(text);
  if (text.pages.every((page) => page.showOps === 0)) {
    // No scan: nobody knows what the rest shows.
    return (
      `its ${text.pages.length} page(s) carry no text-showing operator in what this reader could read, ` +
      `and it could not read ${lost}, which may hold text`
    );
  }
  return `${noTextRead(text)}; and this reader could not read ${lost}, which may hold text`;
}

/** The reason in what was read. */
function noTextRead(text: PdfText): string {
  const pages = text.pages.length;
  let showOps = 0;
  let vouched = 0;
  let unmapped = 0;
  let images = 0;
  const fonts = new Set<string>();
  for (const page of text.pages) {
    showOps += page.showOps;
    vouched += page.vouched;
    unmapped += page.unmapped;
    images += page.images;
    for (const name of page.unmappedFonts) fonts.add(name);
  }
  if (showOps === 0) {
    return (
      `its ${pages} page(s) carry no text-showing operator at all and draw ` +
      `${images} image(s): it is a scan. This reader extracts text and does no OCR, ` +
      'so there is nothing here it can read — the pages are pictures'
    );
  }
  if (vouched === 0 && unmapped !== 0) {
    return (
      `its ${pages} page(s) show ${unmapped} character code(s) through font(s) with ` +
      `no /ToUnicode map (${[...fonts].sort(cmpCodepoint).join(', ')}) — the codes are indices into ` +
      "a subset font's glyphs, not characters, and nothing in the file says which " +
      'character each glyph draws. Decoding them anyway would return text that is ' +
      'indistinguishable from content and is not content'
    );
  }
  if (vouched !== 0) {
    // Pages that run text-showing operators whose every character is a space: the characters
    // were recovered and they carry nothing, so the count is given and named for what it is.
    return (
      `its ${pages} page(s) ran ${showOps} text-showing operator(s) and produced ` +
      `${vouched} character(s), every one of them whitespace — the file draws ` +
      `${images} image(s) and no text`
    );
  }
  return (
    `its ${pages} page(s) ran ${showOps} text-showing operator(s) and produced no ` +
    'character at all'
  );
}

/** What the rows of `page` do not carry. */
function omissionsOf(page: PdfPage): PdfOmission[] {
  const omissions: PdfOmission[] = [];
  const lost = page.unread.length > 0 || page.deepForms !== 0;
  // Without a row the images are in the facts of `unread-page`, when that is said.
  const unreadPage = page.rows.length === 0 && !(lost && page.showOps === 0);
  if (page.images !== 0 && !unreadPage) {
    const what = page.imageKinds.join(', ') || '?';
    omissions.push({ subject: 'media', count: page.images, size: page.imageBytes, what, facts: [] });
  }
  if (page.unmapped !== 0) {
    const what = page.unmappedFonts.join(', ');
    omissions.push({ subject: 'unmapped-text', count: page.unmapped, size: 0, what, facts: [] });
  }
  for (const [why, count] of page.unread) {
    omissions.push({ subject: 'unread-stream', count, size: 0, what: why, facts: [] });
  }
  if (page.deepForms !== 0) {
    const what = `form(s) nested deeper than ${DEEPEST_FORM}; this reader opens ${DEEPEST_FORM} levels`;
    omissions.push({ subject: 'size-cap', count: page.deepForms, size: 0, what, facts: [] });
  }
  // A page that lost a stream and ran no text operator is not one that "was never text".
  if (unreadPage) {
    // Counts only, and all of what tells the four reasons of `noText` apart: the sentence that
    // turns them into a reason stays in `contract`. It is one page, so `count` is 1. On a page
    // with no row every vouched character was in a run that stripped to nothing, so
    // `vouched > 0` is "the text was recovered and it is white space".
    const facts: [string, number][] = [
      ['show_ops', page.showOps],
      ['vouched', page.vouched],
      ['unmapped', page.unmapped],
      ['images', page.images],
      ['image_bytes', page.imageBytes],
    ];
    const what = facts.map(([name, value]) => `${name}=${value}`).join(' ');
    omissions.push({ subject: 'unread-page', count: 1, size: 0, what, facts });
  }
  return omissions;
}

/** The pages of the document that are no part. */
function pagesPast(text: PdfText): PdfOmission[] {
  const omissions: PdfOmission[] = [];
  if (text.past !== 0) {
    const pages = `${text.uncounted ? 'more than ' : ''}${MOST_PAGES + text.past} pages`;
    const where = text.inTree ? 'in the page tree of this document' : 'in this document, which has no page tree';
    const what = `${pages} ${where}; this reader reads ${MOST_PAGES}`;
    omissions.push({ subject: 'size-cap', count: text.past, size: 0, what, facts: [] });
  }
  if (text.deep !== 0) {
    const what = `part(s) of the page tree deeper than ${DEEPEST_PAGE} levels; this reader reads ${DEEPEST_PAGE} levels`;
    omissions.push({ subject: 'size-cap', count: text.deep, size: 0, what, facts: [] });
  }
  return omissions;
}

/**
 * The pages of `raw` as parts. A page with no row says why instead of rendering empty, so a report
 * with two scanned pages is readable; a document whose every page is like that is not read at all.
 * Throws as `readPdf` does.
 */
export function pdfParts(raw: Uint8Array): PdfDocumentRead {
  const text = readPdf(raw);
  const parts: PdfPart[] = text.pages.map((page) => ({
    name: `page ${page.number}`,
    index: page.number - 1,
    rows: page.rows,
    omissions: omissionsOf(page),
  }));
  // CHARACTERS, not bytes: the bytes of empty rows are the newlines between them.
  if (parts.some((part) => part.rows.some((row) => pyStrip(row) !== ''))) {
    return { parts, omissions: pagesPast(text), refusal: '' };
  }
  return { parts: [], omissions: [], refusal: noText(text) };
}

/** A file the reader refused (`PdfLexError`): its own words are the reason. */
export function pdfRefused(message: string): PdfDocumentRead {
  return { parts: [], omissions: [], refusal: message };
}

/**
 * The reader failed in a way it does not name. A PDF is arbitrary bytes read by hand, and every
 * way out of `extract` is rows or a refusal with a reason: the type and message stay visible.
 */
export function pdfBroke(type: string, message: string): PdfDocumentRead {
  return {
    parts: [],
    omissions: [],
    refusal:
      `its PDF structure broke this reader — ${type}: ${message}. That is a ` +
      'defect in the reader, not a property of the file, and the type above is what to ' +
      'report',
  };
}
