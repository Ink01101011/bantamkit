/**
 * The one seam of the PDF arm (#316, J105-PT71), not compiled: the file's bytes, the loading of
 * `docpdf.ts` and the PDF reader on first use, and the class of what the reader throws, which each
 * runtime names its own way. The Python half is the adapter row `doc_pdf_read`.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { PdfDocumentRead } from './docpdf.js';
import { asPyOSError } from './memory/pyfs.js';

// `require` of an ES module is Node 20.19 / 22.12; on an older Node it loads here instead (as the
// decoders of `docseams.ts` do).
const load = createRequire(import.meta.url);
let loaded: typeof import('./docpdf.js') | undefined;
if (!(process.features as { require_module?: boolean }).require_module) loaded = await import('./docpdf.js');

/**
 * What `docpdf.ts` answers for the file at `path`. Anything thrown on the way is its refusal: the
 * reader's own words, or the type by CPython's name (a `RangeError` of the port stands where the
 * reference raised `OverflowError` for an infinity and `ValueError` otherwise) and the message.
 */
export function readPdfFile(path: string): PdfDocumentRead {
  const arm = (loaded ??= load('./docpdf.js') as typeof import('./docpdf.js'));
  let raw: Buffer;
  try {
    raw = readFileSync(path);
  } catch (error) {
    const known = asPyOSError(error as NodeJS.ErrnoException, path);
    return arm.pdfBroke('OSError', known.message);
  }
  try {
    return arm.pdfParts(raw);
  } catch (error) {
    const { name, message } = error as Error;
    if (name === 'PdfLexError') return arm.pdfRefused(message);
    if (!(error instanceof RangeError)) return arm.pdfBroke(name, message);
    return arm.pdfBroke(message.includes('infinity') ? 'OverflowError' : 'ValueError', message);
  }
}
