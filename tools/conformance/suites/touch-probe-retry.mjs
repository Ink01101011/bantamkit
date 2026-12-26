/** #342 / #347 / Q13: a timed-out git probe is kept a minute by both runtimes, then retried. */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const name = 'touch-probe-retry';
export const summary = 'a git probe that timed out is kept a minute (owner ruling Q13), then retried; a spawn error or a signal is never kept (#347)';

/*
 * #342 / #347, and owner ruling 2026-12-04 Q13 policy (a) (landed in J95-4): a probe whose
 * `git --version` runs past `GIT_TIMEOUT_MS` answers false and is kept `GIT_PROBE_TIMEOUT_TTL_S`
 * (60 s), in memory (per PATH spelling) and on disk (`git-probe.json` as `{"key", "timeout":
 * true}`, no `ok`, so a reader from before the ruling ignores it); within that minute no call
 * spawns git again, past it the next call retries and keeps the completed answer for
 * `GIT_PROBE_TTL_S`. The fake git sleeps `GIT_TIMEOUT_MS` plus a margin on its first run only
 * (#347 follow-up 2: derived, not a fixed `sleep 3`). The steps, on each side in one process:
 *   1. `bin`    spawns once, times out: false, the timeout record written;
 *   2. `bin`    the in-memory timeout: false, no spawn;
 *   3. `bin:`   another PATH spelling (no memory entry), the record on disk: false, no spawn;
 *   4. the record aged past the minute (its mtime 65 s back);
 *   5. `bin::`  retries: git exits 0, true, `{"key", "ok": true}` written;
 *   6. `bin:::` the completed answer on disk: true, no spawn.
 * Two spawns in all. A spawn error and a signal are not kept: the pytest
 * `test_git_on_path_retries_incomplete_probes` (no real process) covers those and the timeout.
 */
export async function run(ctx) {
  if (process.platform === 'win32') {
    return { cases: [], notes: ['the sleeping shebang fixture requires POSIX; portable unit tests cover incomplete spawn results'] };
  }
  const touch = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'touch', 'index.js')).href);
  const sleepS = (touch.GIT_TIMEOUT_MS + 1000) / 1000;
  const coldGit = (side) => {
    const bin = join(ctx.scratch, `touch-probe-retry-${side}`);
    mkdirSync(bin);
    const git = join(bin, 'git');
    // Warm platform executable assessment before measuring. `exec sleep` leaves no child
    // behind when the probe kills its timed-out process.
    writeFileSync(git, `#!/bin/sh\n[ "$1" = "--warmup" ] && exit 0\nprintf x >> "$0.calls"\nif [ ! -e "$0.started" ]; then\n  : > "$0.started"\n  exec /bin/sleep ${sleepS}\nfi\nexit 0\n`);
    chmodSync(git, 0o755);
    execFileSync(git, ['--warmup'], { timeout: 30_000 });
    const state = join(bin, 'state');
    return { git, probes: [[bin, state], [bin, state], [`${bin}:`, state], ['age', state, 65], [`${bin}::`, state], [`${bin}:::`, state]] };
  };
  const py = coldGit('py');
  const nd = coldGit('node');
  const ref = join(ctx.repoRoot, 'tools', 'conformance', 'ref', 'touch_ref.py');
  const python = ctx.runPython(ref, { suite: 'touch-bound', probe: py.probes }).probe;
  const node = nd.probes.map(([p, state, age]) => {
    const file = join(state, touch.GIT_PROBE_FILE);
    if (p === 'age') {
      const then = (statSync(file).mtimeMs - age * 1000) / 1000;
      utimesSync(file, then, then);
      return [null, null];
    }
    const ok = touch.gitOnPath(p, '', false, state);
    let text = null;
    try { text = readFileSync(file, 'utf8'); } catch { /* no cache */ }
    return [ok, text];
  });
  // The record's shape, its key masked (a hash of the fake git's path and stat).
  const shape = (text) => (text === null ? null : JSON.stringify({ ...JSON.parse(text), key: JSON.parse(text).key.length === 16 ? '<16 hex>' : JSON.parse(text).key }));
  const observed = (rows, git) => [rows.map(([ok, text]) => [ok, shape(text)]), readFileSync(`${git}.calls`, 'utf8').length];
  const pyObserved = observed(python, py.git);
  const ndObserved = observed(node, nd.git);
  const late = '{"key":"<16 hex>","timeout":true}';
  const ok = '{"key":"<16 hex>","ok":true}';
  const expected = [[[false, late], [false, late], [false, late], [null, null], [true, ok], [true, ok]], 2];
  return {
    cases: [
      { name: 'Python and Node keep a timed-out probe the same way', kind: 'json', expected: pyObserved, actual: ndObserved },
      ...[['Python', pyObserved], ['Node', ndObserved]].map(([side, actual]) => ({
        name: `LITERAL: ${side} keeps the timeout a minute, then retries once and reuses the answer`, kind: 'json', expected, actual,
      })),
    ],
    notes: [`the fake git sleeps ${sleepS} s (GIT_TIMEOUT_MS ${touch.GIT_TIMEOUT_MS} + 1000 ms) on its first run`],
  };
}
