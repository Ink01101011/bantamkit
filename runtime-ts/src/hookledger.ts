/**
 * The session ledger of the hook adapter: one JSON file per session, its shape, its path, the locked
 * read-modify-write that changes it, and its reset.
 *
 * NO RECORD IS LOST TO A LOCK THAT CANNOT BE HAD. A process without `<ledger>.lock` never writes the
 * ledger: a rewrite from its own copy would drop what the holder adds. It writes its one change to a
 * file of its own (a LATE FILE), and the next holder folds that in. All names start with `ledger-<session>`
 * and end in `.json`, so Retention's 7-day rule covers them:
 *
 *   ledger-S.json                       the ledger
 *   ledger-S.epoch.json                 a random text, new at every reset; absent before the first one
 *   ledger-S.<pid>.<8 hex>.late.json    a late file
 *   ledger-S.late.json                  the flag: this session has had a late file, so list the folder
 *   ledger-S.r0.json .. ledger-S.rf.json   the reads of a long session (SHARDS), each with its own
 *                                       lock, late files and flag (`ledger-S.r3.late.json` ...)
 *
 * THE EPOCH IS WHAT RESETS. The ledger and a late file name the epoch they were written in, and count
 * only while it is the current one, so a copy that a slow writer renames back after a reset is dead.
 *
 * SHARDS. An update that leaves more than `SPLIT_ABOVE` reads moves them into 16 files by the hash of
 * their key, so a Read then rewrites one sixteenth. The ledger keeps the other fields and names the
 * split (`gen`); a shard or its late file counts only with that `gen`. The ledger's rename is what
 * switches: before it the ledger is whole and the new shards belong to nothing. A bantamkit 1.0.0 hook
 * does not know the shards and still writes into the ledger's own `reads`, so a Read looks there too.
 * Locks are taken in one order, the ledger's before a shard's.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { HookRun } from './hookadapter.js';
import { renameSync } from './osfs.js';
import { assignOwn } from './pyjson.js';
import { cmpCodepoint } from './pysem.js';
import { acquireLock, releaseLock } from './storage/lock.js';
import { statStamp } from './storage/statstamp.js';

export interface ReadRecord {
  sig: string;
  at: string;
  count: number;
  refused: boolean;
  transcript?: string;
  file?: string;
  /** In a shard only: its place among the reads of all shards, kept when the signature changes. */
  n?: number;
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
  /** The epoch it was written in; absent while the session has none. */
  epoch?: string;
  /** The late files it already holds: one whose delete did not happen is not applied twice. */
  folded?: string[];
  /** The split its reads were moved out by; in a shard, the split it belongs to. */
  gen?: string;
}

/**
 * The two seen-sets, each `context -> name -> ISO stamp`. A context is a transcript, as in `reads`: a
 * subagent shares the session and so this file, and its window never held what the parent was shown.
 */
export type SeenField = 'injected' | 'replyNative';

/**
 * One change to the ledger, as data, so that a late file can carry it:
 * `read` one Read of `key`; `saved` one more save; `seen` `names` shown in `transcript` (`fresh`: that
 * context starts over); `nudged` the Stop nudge was given; `grants` `notice` was shown; `clear` both
 * seen-sets are forgotten; `renew` nothing, the ledger is only written again.
 */
export interface Change {
  op: string;
  key?: string;
  sig?: string;
  at?: string;
  transcript?: string;
  file?: string;
  refused?: boolean;
  field?: SeenField;
  names?: string[];
  fresh?: boolean;
  notice?: string;
}

/** A late file: the change, the epoch it belongs to, and the time that orders it among the others. */
interface LateChange extends Change {
  epoch: string;
  n: number;
  gen?: string;
}

/** Read through a binding: the Python compiler takes `x.count` and `x.at` for methods of those names. */
const COUNT = 'count';
const AT = 'at';

/** The epoch of a file that is there and cannot be read, or is empty. */
const NO_EPOCH_READ = '?';
/** How often a look at the files is taken again when they moved meanwhile. */
const LOOKS = 3;
/** A ledger keeps up to this many reads itself. */
const SPLIT_ABOVE = 128;
const HEX = '0123456789abcdef';
/** Reads of a split session leave the ledger alone; it is rewritten at this age, long before Retention's 7 days. */
const RENEW_MS = 86_400_000;
/** The order number this process gave last: two changes in one millisecond keep their order. */
const last = { n: 0 };

export function ledgerPath(run: HookRun, sessionId: string | undefined): string {
  return path.join(run.state, `ledger-${String(sessionId || 'nosession').replace(/[^\w-]/g, '_')}.json`);
}

/** `ledger-S.<part>.json` for the ledger `ledger-S.json`. */
function beside(file: string, part: string): string {
  return `${file.slice(0, -'.json'.length)}.${part}.json`;
}

/** The shard that holds `key`. */
function shardOf(file: string, key: string): string {
  return beside(file, `r${createHash('sha256').update(Buffer.from(key, 'utf8')).digest('hex').slice(0, 1)}`);
}

function isObject(v: unknown): boolean {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function discard(p: string): void {
  try {
    fs.unlinkSync(p);
  } catch {
    /* gone already, or the folder refuses */
  }
}

/** The ledger in `file`; one that is absent, damaged or no object holds nothing. */
function parseLedger(file: string): Ledger {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Ledger;
    if (!isObject(parsed)) return { reads: {} };
    if (!isObject(parsed.reads)) parsed.reads = {};
    return parsed;
  } catch {
    return { reads: {} };
  }
}

/** The session's epoch: the text of its file, `''` when there is none. */
function epochOf(file: string): string {
  const p = beside(file, 'epoch');
  if (!fs.existsSync(p)) return ''; // asked first: an error object costs more than the question
  try {
    return fs.readFileSync(p, 'utf8') || NO_EPOCH_READ;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : NO_EPOCH_READ;
  }
}

/** The paths of the session's late files. Without the flag there are none, and the folder is not listed. */
function lateFiles(file: string): string[] {
  if (!fs.existsSync(beside(file, 'late'))) return [];
  const dir = path.dirname(file);
  const head = path.basename(file).slice(0, -'json'.length);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => n.startsWith(head) && /^[0-9]+\.[0-9a-f]{8}\.late\.json$/.test(n.slice(head.length)))
    .map((n) => path.join(dir, n));
}

const allText = (values: unknown[]): boolean => values.every((v) => typeof v === 'string');

/** The change in a late file; `null` for one that is gone or damaged. */
function parseLate(p: string): LateChange | null {
  try {
    const c = JSON.parse(fs.readFileSync(p, 'utf8')) as LateChange;
    if (!isObject(c) || typeof c.epoch !== 'string' || typeof c.n !== 'number') return null;
    // The key of a Read holds a `|`, and no fact is named `__proto__`: neither may reach an inherited member.
    if (c.op === 'read') return allText([c.key, c.sig, c[AT], c.transcript, c.file]) && c.key!.includes('|') ? c : null;
    if (c.op === 'seen') {
      const known = c.field === 'injected' || c.field === 'replyNative';
      return known && allText([c.transcript, c[AT]]) && Array.isArray(c.names) && allText(c.names) && !c.names.includes('__proto__') ? c : null;
    }
    if (c.op === 'grants') return typeof c.notice === 'string' ? c : null;
    return c.op === 'saved' || c.op === 'nudged' || c.op === 'clear' ? c : null;
  } catch {
    return null;
  }
}

/**
 * What `transcript` has been shown, `name -> ISO stamp`. OWN keys only: the objects are plain, read
 * back from JSON and keyed by user data, so a bare `[key]` would hand back `Object.prototype`'s
 * members for a key that is one of its names. An odd entry is "nothing seen".
 */
export function seenIn(ledger: Ledger, field: SeenField, transcript: string): Record<string, string> {
  const everyone = ledger[field];
  if (!everyone || !isObject(everyone) || !Object.hasOwn(everyone, transcript)) return {};
  const mine = everyone[transcript];
  return mine && isObject(mine) ? mine : {};
}

function applyRead(ledger: Ledger, c: Change, late: boolean): void {
  const key = c.key!;
  const prev = ledger.reads[key];
  // A late file may be older than the record it meets: a newer signature stays.
  if (prev && (prev.sig === c.sig || (late && typeof prev[AT] === 'string' && prev[AT] > c[AT]!))) {
    prev[COUNT] = prev[COUNT] + 1;
    if (prev.sig === c.sig && c.refused && !prev.refused) prev.refused = true;
    return;
  }
  const next: ReadRecord = {
    sig: c.sig!,
    at: c[AT]!,
    count: (prev ? prev[COUNT] : 0) + 1,
    refused: c.refused === true,
    transcript: c.transcript!,
    file: c.file!,
  };
  if (prev && typeof prev.n === 'number') next.n = prev.n;
  ledger.reads[key] = next;
}

/** Give the record of `key` its place `n` in a shard, unless it has one. */
function place(ledger: Ledger, key: string, n: number): void {
  const rec = ledger.reads[key];
  if (rec && typeof rec.n !== 'number') rec.n = n;
}

function applySeen(ledger: Ledger, c: Change): void {
  const field = c.field!;
  const transcript = c.transcript!;
  const seen = c.fresh ? {} : seenIn(ledger, field, transcript);
  for (const name of c.names!) seen[name] = c[AT]!;
  const held = ledger[field];
  const everyone = held && isObject(held) ? held : {};
  // An own-property write: `__proto__` is a key like any other. `injected` has never taken it as a new one.
  if (field === 'replyNative' || transcript !== '__proto__' || Object.hasOwn(everyone, transcript)) {
    assignOwn(everyone, Object.fromEntries([[transcript, seen]]));
  }
  ledger[field] = everyone;
}

function applyChange(ledger: Ledger, c: Change, late: boolean): void {
  if (c.op === 'read') applyRead(ledger, c, late);
  else if (c.op === 'seen') applySeen(ledger, c);
  else if (c.op === 'saved') ledger.saved = (ledger.saved || 0) + 1;
  else if (c.op === 'nudged') ledger.stopNudged = true;
  else if (c.op === 'grants') ledger.grantsNotice = c.notice!;
  else if (c.op === 'clear') {
    delete ledger.injected;
    delete ledger.replyNative;
  }
}

/** What an update rewrites: the session's ledger (`gen` empty), or the shard that holds `key`. */
interface Target {
  main: string;
  file: string;
  gen: string;
  key?: string;
  /** The record of `key` in the ledger's own `reads`, where a 1.0.0 hook or a late file put it. */
  mains?: ReadRecord;
}

/** One look at the session's files: the living ledger (or shard) with every living late file applied. */
interface Look {
  epoch: string;
  late: string[];
  ledger: Ledger;
  /** A late file the ledger does not hold went away meanwhile: a holder folded it after this read. */
  moved: boolean;
  /** Something of another split stands there, or no shard at all. */
  foreign: boolean;
}

/**
 * THE LATE FILES ARE READ BEFORE THE LEDGER. The other way round, a change folded in between is in
 * neither: not yet in the ledger that was read, no longer in a file.
 */
function look(to: Target): Look {
  const { main, file, gen } = to;
  const epoch = epochOf(main);
  const late = lateFiles(file);
  const changes = late.map((p) => parseLate(p));
  let ledger = parseLedger(file);
  const alive = (x: { epoch?: string; gen?: string }): boolean =>
    gen === '' ? epoch === '' || x.epoch === epoch : x.gen === gen;
  let foreign = false;
  if (!alive(ledger)) {
    ledger = { reads: {} };
    foreign = true;
  }
  if (late.length === 0) return { epoch, late, ledger, moved: false, foreign };
  const held = Array.isArray(ledger.folded) ? ledger.folded : [];
  const living: [string, LateChange][] = [];
  let moved = false;
  late.forEach((p, i) => {
    const name = path.basename(p);
    if (held.includes(name)) return;
    if (!fs.existsSync(p)) moved = true;
    const c = changes[i];
    if (!c) return;
    if (alive(c)) living.push([name, c]);
    else foreign = true;
  });
  living.sort((a, b) => a[1].n - b[1].n || cmpCodepoint(a[0], b[0]));
  for (const [, c] of living) {
    applyChange(ledger, c, true);
    if (gen !== '' && c.op === 'read') place(ledger, c.key!, c.n);
  }
  return { epoch, late, ledger, moved, foreign };
}

/** `look` without the lock. */
function lookUnlocked(to: Target): Look {
  let seen = look(to);
  for (let i = 1; seen.moved && i < LOOKS; i++) seen = look(to);
  return seen;
}

const whole = (main: string): Target => ({ main, file: main, gen: '' });

/** The split a ledger's reads were moved out by, `''` for none. */
const genOf = (ledger: Ledger): string => (typeof ledger.gen === 'string' ? ledger.gen : '');

/** Whether the session is still in `epoch` and its reads in the shards of `gen`. */
const isCurrent = (main: string, epoch: string, gen: string): boolean =>
  genOf(parseLedger(main)) === gen && epochOf(main) === epoch;

/** The session's ledger as it is now, for a reader that changes nothing. */
export function readLedger(run: HookRun, sessionId: string | undefined): Ledger {
  return lookUnlocked(whole(ledgerPath(run, sessionId))).ledger;
}

/** The session's ledger with its reads in the order they were first made, shards or not. */
export function readWholeLedger(run: HookRun, sessionId: string | undefined): Ledger {
  const main = ledgerPath(run, sessionId);
  let ledger: Ledger = { reads: {} };
  for (let i = 0; i < LOOKS; i++) {
    const seen = lookUnlocked(whole(main));
    ledger = seen.ledger;
    const gen = genOf(ledger);
    if (gen === '') return ledger;
    const rows: [number, string, ReadRecord][] = [];
    for (const h of HEX) {
      const shard = lookUnlocked({ main, file: beside(main, `r${h}`), gen }).ledger;
      for (const [key, rec] of Object.entries(shard.reads)) rows.push([typeof rec?.n === 'number' ? rec.n : 0, key, rec]);
    }
    rows.sort((a, b) => a[0] - b[0] || cmpCodepoint(a[1], b[1]));
    const reads = rows.map(([, key, rec]): [string, ReadRecord] => [key, rec]);
    ledger.reads = Object.fromEntries([...reads, ...Object.entries(ledger.reads)]);
    if (isCurrent(main, seen.epoch, gen)) break;
  }
  return ledger;
}

/**
 * Temp-and-rename, never a bare `writeFileSync` (#167): a reader that lands between a whole-file
 * truncate and its write sees an empty file. The rename is atomic on both platforms; the name
 * carries the pid and a random part, and the temp is created EXCLUSIVELY (#250 class, #297): a
 * planted file or symlink at that name is refused, never followed or truncated. `still` is asked
 * once the temp is written, right before the rename: `false` drops the temp and leaves `file`.
 */
function put(run: HookRun, file: string, text: string, still: () => boolean): void {
  const tmp = `${file}.${process.pid}.${run.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx'); // throws before anything of ours exists at `tmp`
  try {
    try {
      fs.writeFileSync(fd, text); // loops to the end; a bare writeSync may stop short
    } finally {
      fs.closeSync(fd);
    }
    if (still()) renameSync(tmp, file);
    else discard(tmp);
  } catch (err) {
    discard(tmp); // ours: created above
    throw err;
  }
}

const always = (): boolean => true;

export function writeLedger(run: HookRun, sessionId: string | undefined, ledger: Ledger): void {
  fs.mkdirSync(run.state, { recursive: true });
  put(run, ledgerPath(run, sessionId), JSON.stringify(ledger), always);
}

/** How long one hook process waits for the ledger lock, all its updates together. */
const LEDGER_LOCK_WAIT_MS = 2000;
/** A lock file older than this was left by a hook process that died holding it. */
const LEDGER_LOCK_STALE_MS = 10_000;
/** The poll between two attempts at the lock. */
const LEDGER_LOCK_POLL_MS = 5;

/** The stamp of the lock file, `''` when it is gone: it tells our lock from another process's. */
function lockStamp(lock: string): string {
  try {
    return statStamp(lock);
  } catch {
    return '';
  }
}

/** Take the ledger lock within what is left of this hook's wait (one try at least): its stamp, `''` without it. */
function takeLock(run: HookRun, lock: string): string {
  const left = run.ledgerWaitMs ?? LEDGER_LOCK_WAIT_MS;
  const start = performance.now();
  const held = acquireLock(lock, Math.max(left, LEDGER_LOCK_POLL_MS), LEDGER_LOCK_STALE_MS, LEDGER_LOCK_POLL_MS);
  run.ledgerWaitMs = left - (performance.now() - start);
  return held ? lockStamp(lock) : '';
}

/**
 * What one try came to: written (or nothing to write), the epoch moved, the lock was taken away (or never
 * had), or the reads are not where this try looked for them.
 */
type Outcome = 'done' | 'reset' | 'lost' | 'elsewhere';

/** Let go of the lock, unless it is another process's by now. */
function release(lock: string, stamp: string): void {
  releaseLock(lock, lockStamp(lock) === stamp);
}

/** The decision on `seen`, and the change to write: none when a reset came after `epoch` was read. */
function decided(seen: Look, epoch: string, decide: (ledger: Ledger) => Change | null): Change | null {
  if (seen.epoch === '' || seen.epoch === epoch) return decide(seen.ledger);
  decide({ reads: {} });
  return null;
}

/** Whether the reads turned out to be in the shards, or in those of another split than `to` names. */
function isElsewhere(to: Target, seen: Look): boolean {
  if (to.key === undefined) return false;
  return to.gen === '' ? genOf(seen.ledger) !== '' : seen.foreign && !isCurrent(to.main, seen.epoch, to.gen);
}

/** Put the ledger's own record of the key into the shard's: the later one counts, a refusal of either does. */
function joinMains(to: Target, ledger: Ledger): void {
  const { key, mains } = to;
  if (key === undefined || !mains || !isObject(mains)) return;
  const mine = ledger.reads[key];
  const refused = !!mine && mine.sig === mains.sig && (mine.refused || mains.refused);
  if (!mine || String(mains[AT]) > String(mine[AT])) {
    const next: ReadRecord = { ...mains };
    if (mine && typeof mine.n === 'number') next.n = mine.n;
    ledger.reads[key] = next;
  }
  if (refused) ledger.reads[key]!.refused = true;
}

/**
 * Write `reads` as the 16 shards of `gen`, each under its own lock; whether all were written. The caller
 * holds the ledger's lock, and it is looked at before each rename: two splitters would mix their shards.
 */
function writeShards(run: HookRun, main: string, stamp: string, gen: string, reads: [string, ReadRecord][]): boolean {
  const parts = new Map<string, [string, ReadRecord][]>();
  for (const h of HEX) parts.set(beside(main, `r${h}`), []);
  reads.forEach(([key, rec], n) => parts.get(shardOf(main, key))!.push([key, { ...rec, n }]));
  for (const [file, rows] of parts) {
    const lock = `${file}.lock`;
    const own = takeLock(run, lock);
    if (own === '') return false;
    let both = false;
    try {
      put(run, file, JSON.stringify({ gen, reads: Object.fromEntries(rows) }), () => {
        both = lockStamp(lock) === own && lockStamp(`${main}.lock`) === stamp;
        return both;
      });
    } catch {
      return false; // the ledger stays whole, as it would without shards
    } finally {
      release(lock, own);
    }
    if (!both) return false;
  }
  return true;
}

function updateHeld(
  run: HookRun,
  to: Target,
  stamp: string,
  epoch: string,
  n: number,
  decide: (ledger: Ledger) => Change | null,
): Outcome {
  const { file, gen } = to;
  const seen = look(to);
  if (isElsewhere(to, seen)) return 'elsewhere';
  const ledger = seen.ledger;
  joinMains(to, ledger);
  const own = decided(seen, epoch, decide);
  if (own === null && (gen !== '' || seen.late.length === 0)) return 'done';
  if (own !== null) applyChange(ledger, own, false);
  if (gen !== '') {
    ledger.gen = gen;
    place(ledger, to.key!, n);
  }
  if (seen.late.length > 0) ledger.folded = seen.late.map((p) => path.basename(p));
  else delete ledger.folded;
  if (gen === '' && seen.epoch !== '') ledger.epoch = seen.epoch;
  else delete ledger.epoch;
  if (gen === '' && genOf(ledger) === '') {
    const all = Object.entries(ledger.reads);
    // An entry that is no record has nowhere to carry its place: it stays.
    const reads = all.length > SPLIT_ABOVE ? all.filter(([, rec]) => isObject(rec)) : [];
    if (reads.length > SPLIT_ABOVE) {
      const next = run.randomBytes(8).toString('hex');
      if (writeShards(run, file, stamp, next, reads)) {
        ledger.reads = Object.fromEntries(all.filter(([, rec]) => !isObject(rec)));
        ledger.gen = next;
      }
    }
  }
  const result: { is: Outcome } = { is: 'done' };
  put(run, file, JSON.stringify(ledger), () => {
    // The epoch: a late file of a newer one was taken for a dead one, and would be deleted below.
    // The lock: this process stood still for so long that the lock was judged a dead holder's.
    if (epochOf(to.main) !== seen.epoch) result.is = 'reset';
    else if (lockStamp(`${file}.lock`) !== stamp) result.is = 'lost';
    return result.is === 'done';
  });
  if (result.is === 'done') seen.late.forEach((p) => discard(p));
  return result.is;
}

/** One update of the file `to` names: under its lock, else as a late file. */
function updateFile(
  run: HookRun,
  to: Target,
  epoch: string,
  n: number,
  decide: (ledger: Ledger) => Change | null,
): Outcome {
  const { file, gen } = to;
  const lock = `${file}.lock`;
  const stamp = takeLock(run, lock);
  if (stamp !== '') {
    let outcome: Outcome = 'reset';
    try {
      for (let i = 0; outcome === 'reset' && i < LOOKS; i++) outcome = updateHeld(run, to, stamp, epoch, n, decide);
    } finally {
      release(lock, stamp);
    }
    if (outcome === 'done' || outcome === 'elsewhere') return outcome;
  }
  const seen = lookUnlocked(to);
  if (isElsewhere(to, seen)) return 'elsewhere';
  joinMains(to, seen.ledger);
  const own = decided(seen, epoch, decide);
  if (own === null || own.op === 'renew') return 'done';
  // The flag first: a late file nobody looks for would outlive a reset that saw no sign of it.
  // An old one is written again, or Retention takes it by its age while a late file still waits.
  const flag = beside(file, 'late');
  if (!fs.existsSync(flag) || (isOld(flag) && fs.statSync(flag).isFile())) put(run, flag, '{}', always);
  const name = `${process.pid}.${run.randomBytes(4).toString('hex')}.late`;
  const late: LateChange = { epoch, n, ...own };
  if (gen !== '') late.gen = gen;
  put(run, beside(file, name), JSON.stringify(late), always);
  return 'done';
}

/** Whether a file was last written so long ago that it has to be written again, or Retention may take it. */
function isOld(file: string): boolean {
  try {
    return Date.now() - fs.statSync(file).mtimeMs > RENEW_MS;
  } catch {
    return false; // forgotten meanwhile
  }
}

/**
 * One change to the session ledger. `decide` is given the ledger as it is and answers the change, or
 * `null` for none; it may be asked again when the files moved, and must not write to what it is given.
 * A Read names its `key`: that record is then the only one `decide` can count on, and it is looked for
 * in the shards of a session that has them.
 *
 * The host fires one hook PROCESS per tool call and a parallel tool block fires them at once, so the
 * whole read-modify-write runs under `<ledger>.lock` (#167). A lock older than `LEDGER_LOCK_STALE_MS`
 * is a dead holder's and is removed. A process that cannot take the lock in time, or finds it taken
 * away before its rename, decides on what it can read and leaves its change in a late file, written
 * before it answers; so a refusal is always on record before it is given.
 */
export function updateLedger(
  run: HookRun,
  sessionId: string | undefined,
  decide: (ledger: Ledger) => Change | null,
  key?: string,
): void {
  fs.mkdirSync(run.state, { recursive: true });
  const main = ledgerPath(run, sessionId);
  const n = Math.max(Date.now(), last.n + 1);
  last.n = n;
  const epoch = epochOf(main); // before the wait: a reset during it makes this change one of the past
  if (key !== undefined) {
    for (let i = 0; i < LOOKS; i++) {
      // The first shard tells a split session at the price of one question; after a miss the ledger does.
      const seen = i > 0 || fs.existsSync(beside(main, 'r0')) ? lookUnlocked(whole(main)) : null;
      const gen = seen ? genOf(seen.ledger) : '';
      const to: Target = { main, file: gen === '' ? main : shardOf(main, key), gen, key };
      if (gen !== '') to.mains = seen!.ledger.reads[key];
      if (updateFile(run, to, epoch, n, decide) === 'elsewhere') continue;
      if (gen !== '' && isOld(main)) updateFile(run, whole(main), epoch, n, () => ({ op: 'renew' }));
      return;
    }
  }
  updateFile(run, whole(main), epoch, n, decide);
}

/** Whether the session has anything a reset or `/clear` could forget. */
export function hasLedger(run: HookRun, sessionId: string | undefined): boolean {
  const file = ledgerPath(run, sessionId);
  return fs.existsSync(file) || fs.existsSync(beside(file, 'late'));
}

/**
 * Delete what is dead of one shard, whose lock is held as `own`. False when the ledger's lock is not `stamp`
 * any more: another split may have begun, so nothing more may be deleted.
 */
function tidyShard(file: string, own: string, gen: string, main: string, stamp: string): boolean {
  const dead = lateFiles(file).filter((p) => parseLate(p)?.gen !== gen);
  const isDead = gen === '' || genOf(parseLedger(file)) !== gen;
  if (lockStamp(`${file}.lock`) !== own) return true;
  if (lockStamp(`${main}.lock`) !== stamp) return false;
  dead.forEach((p) => discard(p));
  if (isDead) discard(file);
  return true;
}

/** Delete the shards of any split but the ledger's own. The caller holds the ledger's lock, so no other split begins. */
function tidyShards(run: HookRun, main: string, stamp: string): void {
  const gen = genOf(parseLedger(main));
  // The first shard is the sign that there are any: it goes last.
  for (const h of [...HEX].reverse()) {
    const file = beside(main, `r${h}`);
    const lock = `${file}.lock`;
    const own = takeLock(run, lock);
    if (own === '') continue;
    let goOn = false;
    try {
      goOn = tidyShard(file, own, gen, main, stamp);
    } finally {
      release(lock, own);
    }
    if (!goOn) return;
  }
}

/**
 * Forget the session's ledger: the context was rebuilt. The rename of a new epoch IS the reset; what
 * is dead then is deleted under the lock only, because without it the file deleted may be a new one.
 * Without the lock the dead files stay until the next writer. Never throws.
 */
export function resetLedger(run: HookRun, sessionId: string | undefined): void {
  const file = ledgerPath(run, sessionId);
  const lock = `${file}.lock`;
  // A lock is a hook that may be about to write the first record; an epoch, a session that may have one under way.
  if (!hasLedger(run, sessionId) && !fs.existsSync(lock) && !fs.existsSync(beside(file, 'epoch'))) return;
  try {
    put(run, beside(file, 'epoch'), JSON.stringify(run.randomBytes(8).toString('hex')), always);
  } catch {
    for (const p of [file, ...lateFiles(file)]) discard(p);
    for (const h of HEX) discard(beside(file, `r${h}`));
    return;
  }
  const stamp = takeLock(run, lock);
  if (stamp === '') return;
  try {
    const late = lateFiles(file);
    const changes = late.map((p) => parseLate(p));
    const ledger = parseLedger(file);
    const epoch = epochOf(file); // after the files: what does not carry it now never will
    if (lockStamp(lock) !== stamp) return;
    if (ledger.epoch !== epoch) discard(file);
    late.forEach((p, i) => {
      if (changes[i]?.epoch !== epoch) discard(p);
    });
    if (fs.existsSync(beside(file, 'r0'))) tidyShards(run, file, stamp);
  } finally {
    release(lock, stamp);
  }
}
