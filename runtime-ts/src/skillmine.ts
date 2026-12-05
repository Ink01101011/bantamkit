/**
 * The skill miner's once-a-day run (#206), the async half (#316 G6, J94-8).
 *
 * Every synchronous name is `skillminecore.ts` (compiled to Python by ts2py), re-exported here
 * unchanged; this file keeps the walk that awaits a drafter (`draft`) and `improveStep`, which
 * ts2py does not lower, as `skilldraft.ts` keeps its awaited half.
 */
import { defaultChain, draft, endpointConfig } from './skilldraft.js';
import { improveStep } from './skillinstall.js';
import {
  autoEnabled,
  autoStep,
  draftEntry,
  judgeStep,
  probationStep,
  statsStep,
  triggersStep,
} from './skillinstallcore.js';
import { promoteStep } from './skillpromote.js';
import { readState } from './skillfile.js';
import { selectAdapter } from './skillhost.js';
import { auditEnabled, parseNow } from './storage/retention.js';
import { findRepo } from './touch/repo.js';
import {
  MinerCache,
  ProposalsError,
  draftCandidate,
  failedDoc,
  improveSources,
  mine,
  minerPieces,
  promoteUses,
  proposalsBytes,
  readProposals,
  recordEvents,
  skillUses,
  writeProposals,
} from './skillminecore.js';
import type { Piece, ProposalsDoc } from './skillminecore.js';

export * from './skillminecore.js';

/** J94-8: here, not in `skillminecore.ts`, because it reads a JS error's `code` and `syscall`
 * (the generated Python's errors are CPython's; `skillmine.py` keeps the reference's own).
 * The word `miner.error` holds: `OSError` for any filesystem error (an errno `code` and a
 * `syscall`), else the class name — the reference's `error_name`. */
export function errorName(e: unknown): string {
  if (e instanceof Error) {
    const x = e as NodeJS.ErrnoException;
    if (typeof x.code === 'string' && typeof x.syscall === 'string') return 'OSError';
    return e.name;
  }
  return 'Error';
}

type Rec = Record<string, unknown>;


/** The miner's once-a-day run in the Retention child; the reference's `daily` states every rule. */
export async function daily(home: string, cwd: string | null, now: string): Promise<void> {
  if (!auditEnabled()) return;
  try {
    await dailyRun(home, cwd, now);
  } catch {
    /* the next day's run tries again; no hook or tool fails */
  }
}

async function dailyRun(home: string, cwd: string | null, now: string): Promise<void> {
  const t0 = process.hrtime.bigint();
  const elapsed = (): number => Number((process.hrtime.bigint() - t0) / 1_000_000n);
  let previous: ProposalsDoc | null;
  try {
    previous = readProposals(home);
  } catch (e) {
    if (e instanceof ProposalsError) return;
    throw e;
  }
  let doc: ProposalsDoc;
  let nowMs: number;
  let pieces: Piece[];
  try {
    nowMs = parseNow(now);
    const repo = cwd ? findRepo(cwd) : null;
    const root = repo !== null ? repo.top : (cwd ?? '');
    const cache = MinerCache.forHome(home).load();
    pieces = minerPieces(home, root, selectAdapter(home), nowMs, cache);
    doc = mine(pieces, previous, now, 0);
    cache.save();
  } catch (e) {
    writeProposals(home, failedDoc(previous, now, elapsed(), errorName(e)));
    return;
  }
  (doc['miner'] as Rec)['ms'] = elapsed();
  writeProposals(home, doc);
  const written = proposalsBytes(doc);
  if (endpointConfig() !== null && autoEnabled()) {
    const rec = draftCandidate(doc);
    if (rec !== null) {
      const out = await draft(rec, defaultChain(null, false), home, cwd, now);
      if (out.ok) rec['draft'] = draftEntry(out.drafter, out.text, now);
    }
  }
  const state = readState(home) as Rec;
  const events = autoStep(doc, state, home, now);
  if (!proposalsBytes(doc).equals(written)) writeProposals(home, doc);
  // #301: trigger phrases for skills installed before the miner had them. On its own like
  // the steps below; it replaces `state` with the state it wrote, so probation reads the
  // new hash and never takes a backfilled skill for a hand-edited one.
  try {
    events.push(...triggersStep(state, doc, home, now));
  } catch {
    /* the next day's run tries again */
  }
  events.push(...probationStep(state, skillUses(home, state), home, now));
  // Task 10a: count, promote, judge; each on its own (see the reference).
  let sources: Rec = {};
  try {
    sources = improveSources(home, pieces, state);
    statsStep(state, sources, home, now);
  } catch {
    /* the next day's run counts again */
  }
  try {
    events.push(...promoteStep(state, promoteUses(home, state, nowMs), home, cwd, now, null));
  } catch {
    /* the next day's run tries again */
  }
  // Task 10b: the improvement signals, before the judge (see the reference).
  try {
    events.push(...(await improveStep(state, sources, doc, home, cwd, now, defaultChain(null, false))));
  } catch {
    /* the next day's run tries again */
  }
  try {
    events.push(...judgeStep(state, home, now));
  } catch {
    /* the next day's run tries again */
  }
  recordEvents(home, events, now);
}
