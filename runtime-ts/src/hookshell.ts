/**
 * `bantamkit-mcp --hook`'s async shell (#316 G7, J95-7): read stdin whole, decode it once (Q2, D3),
 * import the modules of the two skill lines on SessionStart only (#205, #206 Task 11), then the synchronous
 * dispatch `hookadapter.ts` holds (generated into the Python). The Python twin is the hand-written
 * `run_hook` in `bantamkit/hookadapter.py`. NOT COMPILED: it awaits.
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { dispatchHook, hookInput, newRun } from './hookadapter.js';
import { NODE_PLATFORM } from './hookio.js';
import { GIT_MAX_BUFFER, GIT_TIMEOUT_MS, gitCall, WORK_STATUS, type GitCall } from './touch/repo.js';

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
 * modules of the two skill lines, imported on SessionStart only and where there is a record to read.
 *
 * NOTHING HERE THROWS PAST THE CALLER. `cli.ts` wraps this in the same `catch → log → 0` the
 * standalone script's last line was, because a hook that exits non-zero or writes a stack to
 * stderr is rendered by the host as an error on the user's screen.
 */
export async function runHook(): Promise<void> {
  let auditLine: Line = noLine;
  let status: ReturnType<typeof startGit> | null = null;
  const run = newRun({
    platform: NODE_PLATFORM,
    sessionLine: (home) => auditLine(home),
    startStatus: (repo) => {
      const call = gitCall(repo, WORK_STATUS);
      status = call && startGit(call);
    },
  });
  const raw = await readStdin();
  const input = hookInput(run, raw);
  if (input === null) return;
  let proposeLine: Line = noLine;
  if (input.hook_event_name === 'SessionStart') {
    [auditLine, proposeLine] = await Promise.all([
      lineOf(run.home, LINE_FILES.audit, () => import('./skillreport.js')),
      lineOf(run.home, LINE_FILES.propose, () => import('./skillpropose.js')),
    ]);
  }
  try {
    dispatchHook(run, input, proposeLine);
  } finally {
    run.endTurn?.(status && (await (status as ReturnType<typeof startGit>)()));
  }
}

// What a git that is out of time still gets: until here its output had no reader.
const GIT_READ_MS = 500;

/** `git` of `touch/repo.ts`, started; what is returned waits for its answer, with the same limits. */
export function startGit({ program, argv, cwd, env }: GitCall): () => Promise<string | null> {
  const end = performance.now() + GIT_TIMEOUT_MS;
  let child: ChildProcess | undefined;
  let late = false;
  const answer = new Promise<string | null>((settle) => {
    child = execFile(program, argv, { cwd, env, windowsHide: true, maxBuffer: GIT_MAX_BUFFER, killSignal: 'SIGKILL' }, (e, out) => settle(e || late ? null : out));
    child.stdin?.end();
  }).catch(() => null);
  return () => {
    const timer = setTimeout(() => {
      late = true;
      child?.kill('SIGKILL'); // it holds no lock (`GIT_OPTIONAL_LOCKS`)
      // A program it started may keep the pipes: they are not waited for.
      child?.stdout?.destroy();
      child?.stderr?.destroy();
    }, Math.max(end - performance.now(), GIT_READ_MS));
    return answer.finally(() => clearTimeout(timer));
  };
}

/** One line of the session header for a home, or none. */
type Line = (home: string) => string | null;

const noLine: Line = () => null;

/**
 * The records each line is made of, under `<home>/.bantamkit`: without one of them there is no line, so
 * its module is not loaded. The names are those of `skillreport.ts`, `skillfile.ts` and
 * `skillminecore.ts`, which are not imported here for the same reason (`test/hookload.test.mjs` compares).
 */
export const LINE_FILES = {
  audit: ['skill-audit.json'],
  propose: ['skills-state.json', 'skill-proposals.json'],
} as const;

/** A module's `sessionLine`, or no line when it has no record to read or cannot be loaded. */
async function lineOf(home: string, files: readonly string[], load: () => Promise<{ sessionLine: Line }>): Promise<Line> {
  try {
    if (!files.some((name) => existsSync(join(home, '.bantamkit', name)))) return noLine;
    return (await load()).sessionLine;
  } catch {
    return noLine;
  }
}
