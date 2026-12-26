/**
 * `bantamkit-mcp --hook`'s async shell (#316 G7, J95-7): read stdin whole, decode it once (Q2, D3),
 * import the skills line's module on SessionStart only (#206 Task 11), then the synchronous
 * dispatch `hookadapter.ts` holds (generated into the Python). The Python twin is the hand-written
 * `run_hook` in `bantamkit/hookadapter.py`. NOT COMPILED: it awaits.
 */
import { dispatchHook, hookInput, newRun } from './hookadapter.js';
import { NODE_PLATFORM } from './hookio.js';

/**
 * Read the whole of stdin. One JSON object is the entire input contract.
 *
 * COLLECTED WHOLE AND DECODED ONCE (owner ruling 2026-12-04, Q2, D3). Until #316 G7 (J95-7) this
 * was `raw += chunk`, which decoded every pipe chunk (64 KiB on macOS) on its own, so a UTF-8
 * character the pipe cut in two became two or three U+FFFD: a >64 KiB non-ASCII prompt reached
 * the arms altered, and a parse-error record's `bytes`/`sha256` were of the altered text. The
 * reference decodes all the bytes at once; so does this, now.
 */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * `bantamkit-mcp --hook`: ONE JSON object in, AT MOST ONE JSON object out, and the caller
 * exits 0 whatever happens. The async shell over the sync core: stdin, decoded once, and the
 * skills line's module, imported on SessionStart only.
 *
 * NOTHING HERE THROWS PAST THE CALLER. `cli.ts` wraps this in the same `catch → log → 0` the
 * standalone script's last line was, because a hook that exits non-zero or writes a stack to
 * stderr is rendered by the host as an error on the user's screen.
 */
export async function runHook(): Promise<void> {
  const run = newRun({ platform: NODE_PLATFORM });
  const raw = await readStdin();
  const input = hookInput(run, raw);
  if (input === null) return;
  const proposeLine = input.hook_event_name === 'SessionStart' ? await proposeLineFn() : () => null;
  dispatchHook(run, input, proposeLine);
}

/** `skillpropose.sessionLine`, or a silent stand-in when the module cannot be loaded. */
async function proposeLineFn(): Promise<(home: string) => string | null> {
  try {
    return (await import('./skillpropose.js')).sessionLine;
  } catch {
    return () => null;
  }
}

