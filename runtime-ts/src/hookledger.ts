/**
 * The session ledger of the hook adapter: one JSON file per session, its shape, its path, and the
 * locked read-modify-write that changes it.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { HookRun } from './hookadapter.js';
import { renameSync } from './osfs.js';
import { exclusive } from './storage/lock.js';

export interface ReadRecord {
  sig: string;
  at: string;
  count: number;
  refused: boolean;
  transcript?: string;
  file?: string;
}

export interface Ledger {
  reads: Record<string, ReadRecord>;
  /** Per context (`transcript_path`, else `session_id`): fact name -> ISO stamp it was injected at. */
  injected?: Record<string, Record<string, string>>;
  saved?: number;
  stopNudged?: boolean;
  /** #292: per context, reply-native part -> ISO stamp it was injected at. */
  replyNative?: Record<string, Record<string, string>>;
  /** J103-B7: the grants-refusal notice this session was last shown, so a prompt repeats none. */
  grantsNotice?: string;
}

export function ledgerPath(run: HookRun, sessionId: string | undefined): string {
  return path.join(run.state, `ledger-${String(sessionId || 'nosession').replace(/[^\w-]/g, '_')}.json`);
}

export function readLedger(run: HookRun, sessionId: string | undefined): Ledger {
  try {
    const parsed = JSON.parse(fs.readFileSync(ledgerPath(run, sessionId), 'utf8')) as Ledger;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { reads: {} };
    if (!parsed.reads || typeof parsed.reads !== 'object' || Array.isArray(parsed.reads)) parsed.reads = {};
    return parsed;
  } catch {
    return { reads: {} };
  }
}

/**
 * Temp-and-rename, never a bare `writeFileSync` (job65, J65-4, #167): a reader that lands
 * between a whole-file truncate and its write sees an empty ledger, which `readLedger` reads
 * as "nothing seen". The rename is atomic on both platforms; the name carries the pid and a
 * random part, and the temp is created EXCLUSIVELY (#250 class, #297): a planted file or symlink
 * at that name is refused, never followed or truncated.
 */
export function writeLedger(run: HookRun, sessionId: string | undefined, ledger: Ledger): void {
  fs.mkdirSync(run.state, { recursive: true });
  const file = ledgerPath(run, sessionId);
  const tmp = `${file}.${process.pid}.${run.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx'); // throws before anything of ours exists at `tmp`
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(ledger)); // loops to the end; a bare writeSync may stop short
    } finally {
      fs.closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp); // ours: created above
    } catch {
      /* already gone */
    }
    throw err;
  }
}

/** How long a writer waits for the ledger lock before going ahead without it. */
const LEDGER_LOCK_WAIT_MS = 2000;
/** A lock file older than this was left by a hook process that died holding it. */
const LEDGER_LOCK_STALE_MS = 10_000;
/** The poll between two attempts at the lock. */
const LEDGER_LOCK_POLL_MS = 5;

/**
 * One read-modify-write of the session ledger, under a lock (job65, J65-4, #167).
 *
 * THE RACE THIS CLOSES IS MEASURED, not supposed: the host fires one hook PROCESS per tool
 * call and a parallel tool block fires them at once, so twenty Reads in one block are twenty
 * processes each doing read → add one entry → write the whole file, and the last writer wins.
 * Measured at 64ae11d over 20 distinct files: 6 of 20 entries survived on this side, 16 of 20
 * on the reference (`.shiftwork/notes-job65/J65-4.md`). An atomic write alone cannot close it
 * — the lost entries are lost between the read and the write, not inside the write — so the
 * whole read-modify-write runs under `<ledger>.lock`, taken with `O_EXCL` (the one primitive
 * both platforms and both runtimes share without a dependency). A lock older than
 * `LEDGER_LOCK_STALE_MS` is a dead holder's and is removed; a writer that cannot take the
 * lock within `LEDGER_LOCK_WAIT_MS` goes ahead unlocked, because a hook that fails the tool
 * call over its own cache is worse than a lost entry. `update` returns whether the ledger
 * changed; nothing is written when it did not.
 */
export function updateLedger(run: HookRun, sessionId: string | undefined, update: (ledger: Ledger) => boolean): void {
  fs.mkdirSync(run.state, { recursive: true });
  // `storage/lock`'s `exclusive` since #204 (J69-4): the same loop, lifted, with these values.
  exclusive(
    ledgerPath(run, sessionId),
    () => {
      const ledger = readLedger(run, sessionId);
      if (update(ledger)) writeLedger(run, sessionId, ledger);
    },
    { waitMs: LEDGER_LOCK_WAIT_MS, staleMs: LEDGER_LOCK_STALE_MS, pollMs: LEDGER_LOCK_POLL_MS },
  );
}
