/**
 * The text a hook arm logs for a caught error. Split out of `hookadapter.ts` for #316 G7 (J95-6)
 * with `hooknative.ts`, which logs the export's failure (`nativeError`) through it.
 *
 * NOT COMPILED: the Python half is the adapter row `message` (`tools/crabpot-bantamkit/crabpot.toml`),
 * `str(e) or e.__class__.__name__`, the hand-written hook's `_message`. A caught fs error is
 * CPython's `OSError` there and libuv's `Error` here; since J103-A2 this restates the libuv one as
 * CPython's `str(OSError)` (`pyOSErrorMessage`, through `asPyOSError`), so both runtimes log
 * `[Errno 2] No such file or directory: '<p>'` (the `nativeError` row of `docs/porting.md`, job62,
 * ruled different until then: Node logged `ENOENT: no such file or directory, open '<p>'`).
 */
import { pyOSErrorMessage } from './memory/pyfs.js';

/** `str(e) or e.__class__.__name__`: an fs error as CPython's `OSError`, else `String(e.message || e)`. */
export function message(e: unknown): string {
  if (e instanceof Error) return pyOSErrorMessage(e) || String(e);
  return String(e);
}
