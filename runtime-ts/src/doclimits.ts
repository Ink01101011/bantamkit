/**
 * What one document may cost the readers of `docread.ts`. A small file can name a lot of work: a
 * member that unpacks a thousandfold, a sheet named by eighty sheets, a message nested two thousand
 * deep. Each limit here is far past what a real document holds and is one number for the whole
 * document, so that parts and layers share it. Past a limit a reader gives what it read so far with
 * one sentence, or one refusal; never a library's own error.
 */

import { type MimeLimits, countBytes } from './docseams.js';

/** The unpacked XML one OOXML package may bring, all parts together. */
export const XML_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** What all members read of one package may unpack to, also those that are then past another limit; a packed byte counts for three. */
export const ZIP_MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
/** The XML elements of one part, and of all parts together. */
export const XML_MAX_ELEMENTS = 1_600_000;
export const XML_MAX_TOTAL_ELEMENTS = 6_000_000;
/** The longest part with a document type of its own: OOXML has none, and one can declare entities. */
export const XML_MAX_DOCTYPE_BYTES = 16_384;
/** The longest namespace name: every element of the namespace carries it. */
export const XML_MAX_NAMESPACE = 1024;
/** The sheets of one workbook. */
export const XLSX_MAX_SHEETS = 10_000;
/** The elements walked for sheet rows that hold more than cells, such as rows. */
export const XLSX_MAX_NESTED_WALK = 1_000_000;
/** Relations followed from a part to another part's relations. */
export const MAX_RELATION_STEPS = 2_000_000;

/**
 * One MIME message: its parts, how deep they nest, the lines tried against the boundaries around
 * them (lines times depth), and the headers that say what a part is: one, all different ones
 * together, the `;` and `"` of those, and the comments of one.
 */
export const MIME_LIMITS: MimeLimits = {
  parts: 10_000,
  depth: 100,
  lines: 32_000_000,
  header: 16_384,
  headers: 1_048_576,
  marks: 60_000,
  comments: 100,
};

const NAMESPACE = /xmlns([^"'<>]*)("[^"<]{0,1025}|'[^'<]{0,1025})?/y;

/** The elements of a part, by its start tags. */
const countElements = (data: Buffer): number => countBytes(data, '<') - countBytes(data, '</');

/** What one OOXML package has used so far. */
export class XmlBudget {
  bytes: number = 0;
  elements: number = 0;
  steps: number = 0;
  /** Parts whose elements are not in `elements` yet: together with those, too few bytes to hold too many. */
  private uncounted: Buffer[] = [];

  /** `''`, and the part is counted; else what about it is past a limit. */
  refuses(data: Buffer): string {
    const total = this.bytes + data.length;
    // An element has a `<` of its own, so a part of so few bytes, after parts of so few, is within both limits.
    if (data.length <= XML_MAX_ELEMENTS && total <= XML_MAX_TOTAL_ELEMENTS) {
      this.uncounted.push(data);
      this.bytes = total;
      return namesTooMuch(data);
    }
    for (const part of this.uncounted) this.elements += countElements(part);
    this.uncounted = [];
    const elements = countElements(data);
    if (elements > XML_MAX_ELEMENTS) {
      return `holds ${elements} elements, past the ${XML_MAX_ELEMENTS} this reader parses in one part`;
    }
    if (total > XML_MAX_TOTAL_BYTES || this.elements + elements > XML_MAX_TOTAL_ELEMENTS) {
      return `brings the XML of this file past the ${XML_MAX_TOTAL_BYTES} bytes and ${XML_MAX_TOTAL_ELEMENTS} elements this reader parses`;
    }
    this.bytes = total;
    this.elements += elements;
    return namesTooMuch(data);
  }
}

/** Declarations that make a few bytes of XML stand for many. A NUL is half of a UTF-16 character. */
function namesTooMuch(data: Buffer): string {
  let text = data.toString('latin1');
  if (text.includes('\0')) text = text.replaceAll('\0', '');
  if (data.length > XML_MAX_DOCTYPE_BYTES && text.includes('<!DOCTYPE')) {
    return `declares a document type, and this reader parses such a part up to ${XML_MAX_DOCTYPE_BYTES} bytes`;
  }
  for (let at = text.indexOf('xmlns'); at >= 0; at = text.indexOf('xmlns', NAMESPACE.lastIndex)) {
    NAMESPACE.lastIndex = at;
    const found = NAMESPACE.exec(text) as RegExpExecArray;
    if ((found[1] as string).length > XML_MAX_NAMESPACE || (found[2] ?? '').length > XML_MAX_NAMESPACE) {
      return `declares a namespace name of more than ${XML_MAX_NAMESPACE} characters`;
    }
  }
  return '';
}
