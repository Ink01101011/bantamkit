/**
 * A rename over a file that another process has open. Windows refuses it (`EPERM`, `EACCES` or
 * `EBUSY`) for as long as the file is open, which is a moment when that process only reads it or
 * replaces it too. There the rename is tried again for about a second in all; the last refusal is the
 * answer. Everywhere else it is the one call, nothing before it and nothing after.
 */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Milliseconds before each further try. */
export const RENAME_WAITS: readonly number[] = [5, 10, 20, 40, 75, 125, 200, 250, 275];

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function renameRetried(
  rename: () => void,
  platform: string = process.platform,
  wait: (ms: number) => void = sleep,
): void {
  if (platform !== 'win32') return rename();
  for (const ms of RENAME_WAITS) {
    try {
      return rename();
    } catch (e) {
      if (!BUSY.has((e as NodeJS.ErrnoException)?.code ?? '')) throw e;
    }
    wait(ms);
  }
  return rename();
}
