/**
 * `docread`'s refusal class, in a module of its own (#316 G8, J96-4) so that `docread.ts` and
 * `docseams.ts` both import it without importing each other: an ES module cycle evaluates one
 * side first, and a class extending a binding the other side has not evaluated yet is a
 * `ReferenceError`. `docread.ts` re-exports it, so every importer keeps its name.
 */

import { BantamError } from './errors.js';

/** Extraction failed. The message names what was seen, never just the format's own error. */
export class DocumentReadError extends BantamError {}
