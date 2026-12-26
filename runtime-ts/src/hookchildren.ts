/**
 * The policy of the two children a hook starts (#316 PT27): the auto-compact child and the dream
 * preview child. Their arguments, time limits and how a failure is read are here, compiled into the
 * Python. What the platform forces is a `HookPlatform`, handed in by each entry: `NODE_PLATFORM`
 * (`hookio.ts`) and `_PLATFORM` (`bantamkit/hookadapter.py`).
 */
import { pyCut } from './pysem.js';
import type { UpdatePlatform } from './updatesignal.js';

/** One child, finished or not. `status` is `null` when it did not exit. */
export interface ChildRun {
  status: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The spawn error's own text, `''` when the host has none. */
  failure: string;
}

/** What a hook process needs from its own runtime. */
export interface HookPlatform {
  /** The one object (or the plain steering text) on stdout. */
  writeStdout: (text: string) => void;
  /** This process's environment (the store pin, J50-1). */
  setEnv: (name: string, value: string) => void;
  /** The runtime's own memory CLI: program and leading arguments. */
  compactCommand: string[];
  /** The interpreter, its eval flag and the dream preview script; the cwd is appended. */
  dreamCommand: string[];
  runChild: (argv: string[], timeoutMs: number) => ChildRun;
  /** The stale-install line and its probe (`updatesignal.ts`). */
  update: UpdatePlatform;
}

/** What the auto-compact child answered: its exit status and its output. */
export interface CompactChild {
  status: number | null;
  out: string;
}

/** What the dream preview child left: everything `maybeDream` logs. */
export interface DreamChild {
  stdout: string;
  status: number | null;
  signal: string | null;
  timedOut: boolean;
  /** stderr, trimmed and cut at 400, else the spawn error's text. */
  error: string;
}

/** `compact --store <root> --budget <budget> --reserve <reserve>`, bounded at 8 s; `out` is stdout then stderr. */
export function compactChild(platform: HookPlatform, storeRoot: string, budget: number, reserve: number): CompactChild {
  const argv = [...platform.compactCommand, 'compact', '--store', storeRoot, '--budget', String(budget), '--reserve', String(reserve)];
  const r = platform.runChild(argv, 8000);
  return { status: r.status, out: `${r.stdout}${r.stderr}`.trim() };
}

// The host kills the WHOLE hook at 10 s (`timeout: 10` in the registration), so the child's
// bound has to sit under that. A measured consolidation of the 121 facts on this machine
// took 72 ms, so the headroom is two orders of magnitude.
//
// THE ENV OVERRIDE IS A TEST SEAM AND NOTHING ELSE. Without it the timeout is a constant no
// test can reach. With it, `hooks.test.mjs` sets a 1 ms bound and exercises a REAL kill of a
// real child, which is the only way to show that a slow pass degrades to a log line.
function dreamTimeoutMs(): number {
  return boundMs(process.env['BANTAMKIT_DREAM_TIMEOUT_MS'], 8000);
}

/** The longest time a timer of either runtime takes, 24.8 days. */
const LONGEST_MS = 2147483647;

/**
 * A time limit out of the environment, in whole milliseconds: the fraction is cut off, and what is
 * not a number of at least 1 is `fallback`. Node's `spawn` throws on a fraction and on a negative one.
 */
export function boundMs(text: string | undefined, fallback: number): number {
  const ms = Math.floor(Number(text));
  return ms >= 1 ? Math.min(ms, LONGEST_MS) : fallback;
}

/** A DRY RUN of `Memory.layered(cwd).dreamOutcome(true)` in a child (J50-2A), bounded at `dreamTimeoutMs()`. */
export function dreamChild(platform: HookPlatform, cwd: string): DreamChild {
  const r = platform.runChild([...platform.dreamCommand, cwd], dreamTimeoutMs());
  return {
    stdout: r.stdout,
    status: r.status,
    signal: r.signal,
    timedOut: r.timedOut,
    error: pyCut(r.stderr.trim(), 400) || r.failure,
  };
}
