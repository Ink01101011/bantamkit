/**
 * J105-PT12: the two things the compiled daily run (`skillminecore.ts`, `dailyRun`) asks of the
 * host, NOT compiled. On Python each is an adapter row (`tools/crabpot-bantamkit/crabpot.toml`,
 * `error_name` and `elapsed_clock` in `adapters.py`).
 */

/** The word `miner.error` holds: `OSError` for any filesystem error (an errno `code` and a
 * `syscall`), else the class name — the reference's `error_name`. It reads a JS error's `code`
 * and `syscall`; the generated Python's filesystem errors are CPython's `OSError`. */
export function errorName(e: unknown): string {
  if (e instanceof Error) {
    const x = e as NodeJS.ErrnoException;
    if (typeof x.code === 'string' && typeof x.syscall === 'string') return 'OSError';
    return e.name;
  }
  return 'Error';
}

/** A running stopwatch: each call answers the whole milliseconds since this one. `_clock` is
 * read on Python only (the nanosecond clock a test passes to `skillmine._daily`). */
export function elapsedClock(_clock?: unknown): () => number {
  const t0 = process.hrtime.bigint();
  return () => Number((process.hrtime.bigint() - t0) / 1_000_000n);
}
