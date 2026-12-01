/**
 * Whether a thrown value is an OS error: an `Error` carrying a string `code` (an fs failure's
 * errno name, or a Node argument error's `ERR_*`). J94-8 (#316 G6): skillpromote's test, in a
 * module of its own so the compiled skill modules reach it through an adapter row: in the
 * generated Python an fs failure is CPython's `OSError`, which no compiled `Error` class is.
 */
export function isOsError(e: unknown): boolean {
  return e instanceof Error && typeof (e as { code?: unknown }).code === 'string';
}
