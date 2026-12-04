/**
 * The text a hook arm logs for a caught error. Split out of `hookadapter.ts` for #316 G7 (J95-6)
 * with `hooknative.ts`, which logs the export's failure (`nativeError`) through it.
 *
 * NOT COMPILED: the Python half is the adapter row `message` (`tools/ts2py-bantamkit/ts2py.toml`),
 * `str(e) or e.__class__.__name__`, the hand-written hook's `_message`. A caught fs error is
 * CPython's `OSError` there and libuv's `Error` here, so each runtime logs its own standard
 * library's sentence: `[Errno 2] No such file or directory: '<p>'` against `ENOENT: no such file
 * or directory, open '<p>'`, the ruled `nativeError` row of `docs/porting.md` (job62).
 */

/** `String(e.message || e)`, which is what every `catch` in the original wrote by hand. */
export function message(e: unknown): string {
  if (e instanceof Error) return e.message || String(e);
  return String(e);
}
