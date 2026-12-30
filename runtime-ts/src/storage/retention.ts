/**
 * Retention: the daily, detached, verify-before-delete job (#204, S4; job69 J69-6).
 *
 * Port of `runtime-py/src/bantamkit/storage/retention.py`, which carries the whole contract in
 * its docstring; `tools/conformance/suites/storage-retention.mjs` runs one trap fixture through
 * both and compares the trees and the reports. In short, `runRetention(home, roots, now)`:
 *
 * 1. deletes `home/.bantamkit/hooks/ledger-*.json` older than 7 days (by mtime);
 * 2. folds log lines older than 30 days: the hook log into one `Folded` row per day, every
 *    usage ledger through J68-4's reducer at the cutoff, every touch log (#200) into one
 *    `folded` row per path;
 * 3. gzips a log idle for 30 days into its next segment;
 * 4. archives each `.shiftwork` job whose units are all done or dropped and whose newest file
 *    is more than 7 days old into `.shiftwork/archive/<job>.json.gz`, re-reads and hashes the
 *    archive, re-reads every original, and only then deletes them; any failure deletes nothing
 *    and is `refused`; an open job is never touched. A workflow job, `.workflow/jobs/<id>.json`, is
 *    finished when its iteration has an end; the same steps put it into
 *    `.workflow/archive/<id>.json.gz` (one file; its briefs stay where the job's author put them);
 * 5. indexes the archived jobs of both kinds into `ColdIndex("shiftwork-<repo_id>")` and compacts
 *    every cold index, dropping names whose file is gone.
 *
 * Facts are never archived by age. The event log is not folded (see the reference).
 * `maybeSpawn` starts `retention-child.js <cwd> <home>` detached (`retentionspawn.ts`), at most
 * once per 24 h;
 * `BANTAMKIT_RETENTION=off` makes the sweep a no-op. The same child also runs the daily skill
 * audit (#205), which has its own switch, `BANTAMKIT_SKILL_AUDIT=off` (Amendment A3), so the
 * child is spawned unless BOTH are off.
 */
import { createHash } from 'node:crypto';
import * as fs from '../osfs.js';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import { pyReadText } from '../memory/pyfs.js';
import { tokenizeV2 } from '../memory/retrieval.js';
import { reduceUsage, storeId } from '../memory/usage.js';
import { cmpCodepoint } from '../pysem.js';
import { readRegular } from '../regularfile.js';
import { ColdIndex, ColdIndexError } from './coldindex.js';
import { INDEX_DIR_ENV, daysFromCivil, dumpIndex, type IndexDoc } from './hotindex.js';
import { exclusive, removeStaleTemps } from './lock.js';
import { LogSegment, type Row, unpackedSize } from './logsegment.js';
import { retentionFs } from './retentionfs.js';
import { spawnRetentionChild } from './retentionspawn.js';
import { lstatStamp } from './statstamp.js';
import { replaceFile } from './tempfile.js';
import { touchReducer } from '../touch/log.js';
import { ARCHIVE_MAX_BYTES, JOB_MAX_BYTES, JOBS_DIR, jobFileId, jobView, WORKFLOW_DIR } from '../workflowread.js';

export const RETENTION_ENV = 'BANTAMKIT_RETENTION';
/** #205 Amendment A3: the daily skill audit's own switch; the child wakes when either is on. */
export const SKILL_AUDIT_ENV = 'BANTAMKIT_SKILL_AUDIT';
export const TTL_S = 86_400;
export const LEDGER_DAYS = 7;
export const LOG_DAYS = 30;
export const JOB_DAYS = 7;
export const STATE_NAME = 'retention.json';
export const SEARCH_MAX = 50;
/** The files of one job are bundled in memory: together at most this many bytes. */
export const JOB_FILES_MAX_BYTES = 16_000_000;
/** One archive is indexed by at most this many different words. */
export const DOC_WORDS_MAX = 200_000;
/** One call indexes archives until it has unpacked `SYNC_BYTES` or met `SYNC_WORDS` different words. */
const SYNC_BYTES = ARCHIVE_MAX_BYTES;
const SYNC_WORDS = 2 * DOC_WORDS_MAX;
/** An archive that gives no job costs `SYNC_BYTES` by its packed size, up to this. */
const FAILED_BYTES = 4_000_000;
/** The type of the doc that stands for such an archive, so that it is not tried again until it changes. */
const UNREADABLE = 'unreadable';
const NO_HELP = 'calling again does not help';
const PIECE = 1_000_000;

const OFF = new Set(['off', '0', 'false', 'no']);
const NOW = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{3}))?Z$/;
const CLOSED = new Set(['done', 'dropped']);
const DAY_NS = 86_400n * 1_000_000_000n;
/** What a workflow job's name starts with in the cold index: its id may be a checkpoint's job too. */
const WORKFLOW_KEY = 'workflow:';

// The three name patterns, spelled with `startsWith` / `endsWith` (#316 G4, J90-3: `[\s\S]`,
// any code unit, is outside crabpot's regex subset). Each answers exactly what the regex did:
// `/^ledger-[\s\S]*\.json$/`, `/^checkpoint(?:-([\s\S]+))?\.json$/` (the job, its group 1,
// or `checkpoint`) and `/^\.shiftwork\/checkpoint(?:-[\s\S]+)?\.json$/`.
const isLedger = (name: string): boolean => name.length >= 12 && name.startsWith('ledger-') && name.endsWith('.json');

function checkpointJob(name: string): string | null {
  if (name === 'checkpoint.json') return 'checkpoint';
  if (name.length >= 17 && name.startsWith('checkpoint-') && name.endsWith('.json')) return name.slice(11, -5);
  return null;
}

const isTopCheckpoint = (r: string): boolean =>
  r === '.shiftwork/checkpoint.json' || (r.length >= 28 && r.startsWith('.shiftwork/checkpoint-') && r.endsWith('.json'));

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface Refusal {
  path: string;
  reason: string;
}
export interface RetentionReport {
  archived: string[];
  compacted: string[];
  deleted: string[];
  folded: string[];
  refused: Refusal[];
  rotated: string[];
}

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** False when `BANTAMKIT_RETENTION` is `off` (or `0`, `false`, `no`), any case. */
export function enabled(): boolean {
  return !OFF.has((process.env[RETENTION_ENV] ?? '').trim().toLowerCase());
}

/** False when `BANTAMKIT_SKILL_AUDIT` is `off` (or `0`, `false`, `no`), any case (#205 A3). */
export function auditEnabled(): boolean {
  return !OFF.has((process.env[SKILL_AUDIT_ENV] ?? '').trim().toLowerCase());
}

/** Milliseconds since the epoch for `YYYY-MM-DDTHH:MM:SS[.mmm]Z`; throws otherwise. */
export function parseNow(now: unknown): number {
  const m = typeof now === 'string' ? NOW.exec(now) : null;
  if (m === null) throw new Error(`not a retention timestamp: ${JSON.stringify(now)}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const s = Number(m[6]);
  // Each field in range, a day that its month has, and a year from 1: spelled as arithmetic
  // (#316 G4, J90-3), which `crabpot` lowers. The old `setUTCFullYear` / `setUTCHours` and
  // `getUTC*` round trip answered exactly this, every value of every field (see porting.md).
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = mo === 2 && leap ? 29 : mo >= 1 && mo <= 12 ? DAYS_IN_MONTH[mo - 1]! : 0;
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > days || h > 23 || mi > 59 || s > 59) {
    throw new Error(`not a retention timestamp: ${JSON.stringify(now)}`);
  }
  const t = daysFromCivil(y, mo, d) * 86_400_000 + h * 3_600_000 + mi * 60_000 + s * 1000;
  return t + Number(m[7] ?? '0');
}

const isoMs = (ms: number): string => new Date(ms).toISOString();
const isoS = (ms: number): string => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** The wall clock as `toISOString()` writes it. */
export function nowStamp(): string {
  return new Date().toISOString();
}

function coldBase(home: string): string {
  const override = process.env[INDEX_DIR_ENV];
  return override ? path.join(override, 'cold') : path.join(home, '.bantamkit', 'cold');
}

function emptyReport(): RetentionReport {
  return { archived: [], compacted: [], deleted: [], folded: [], refused: [], rotated: [] };
}

function regular(p: string): fs.BigIntStats | null {
  try {
    const st = fs.lstatSync(p, { bigint: true });
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

function listdir(d: string): string[] {
  try {
    return fs.readdirSync(d).sort(cmpCodepoint);
  } catch {
    return [];
  }
}

function bytesOf(p: string): Buffer | null {
  try {
    return readRegular(p);
  } catch {
    return null;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Strict UTF-8 (a BOM is not stripped), then `JSON.parse`: the reference's `_load_json`. */
function loadJson(data: Uint8Array): unknown {
  return JSON.parse(STRICT.decode(data));
}

// ------------------------------------------------------------------------------ ledgers

function pruneLedgers(home: string, nowNs: bigint, report: RetentionReport): void {
  const hooks = path.join(home, '.bantamkit', 'hooks');
  const cutoff = nowNs - BigInt(LEDGER_DAYS) * DAY_NS;
  for (const name of listdir(hooks)) {
    if (!isLedger(name)) continue;
    const p = path.join(hooks, name);
    const st = regular(p);
    if (st === null || st.mtimeNs >= cutoff) continue;
    try {
      fs.unlinkSync(p);
      report.deleted.push(p);
    } catch {
      report.refused.push({ path: p, reason: 'delete failed' });
    }
  }
}

// --------------------------------------------------------------------------------- logs

/** One `Folded` row per day counting `event` (or `event/tool`); earlier fold rows merge. */
export function hookLogReducer(rows: Row[]): Row[] {
  const days = new Map<string, Map<string, number>>();
  const bump = (c: Map<string, number>, k: string, n: number): void => {
    c.set(k, (c.get(k) ?? 0) + n);
  };
  for (const row of rows) {
    const ts = row['ts'];
    const day = typeof ts === 'string' ? [...ts].slice(0, 10).join('') : '?';
    let c = days.get(day);
    if (c === undefined) {
      c = new Map();
      days.set(day, c);
    }
    const counts = row['counts'];
    if (row['event'] === 'Folded' && isObj(counts)) {
      for (const [k, v] of Object.entries(counts)) if (Number.isInteger(v)) bump(c, k, v as number);
      continue;
    }
    const event = row['event'];
    let key = typeof event === 'string' ? event : '?';
    const tool = row['tool'];
    if (typeof tool === 'string') key = `${key}/${tool}`;
    bump(c, key, 1);
  }
  return [...days.keys()].sort(cmpCodepoint).map((day) => {
    const c = days.get(day)!;
    const counts: Record<string, number> = {};
    for (const k of [...c.keys()].sort(cmpCodepoint)) counts[k] = c.get(k)!;
    return { ts: `${day}T00:00:00.000Z`, event: 'Folded', counts };
  });
}

/** Does the live usage ledger hold a line older than `cutoff` that is not a `save`? */
function oldUse(p: string, cutoff: string): boolean {
  const data = bytesOf(p);
  if (data === null) return false;
  for (const line of data.toString('utf8').split('\n')) {
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(row)) continue;
    const ts = row['ts'];
    if (typeof ts === 'string' && ts < cutoff && row['kind'] !== 'save') return true;
  }
  return false;
}

/**
 * Does the live touch log hold a line older than `cutoff` that is not a `folded` row? A folded
 * row keeps its path's last `ts`, so it is old forever; folding only when a live line is old
 * makes a second pass a no-op and lets an idle log reach its rotate (#200).
 */
function oldTouch(p: string, cutoff: string): boolean {
  const data = bytesOf(p);
  if (data === null) return false;
  for (const line of data.toString('utf8').split('\n')) {
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(row)) continue;
    const ts = row['ts'];
    if (typeof ts === 'string' && ts < cutoff && row['op'] !== 'folded') return true;
  }
  return false;
}

/** A usage ledger folded through J68-4's reducer at the cutoff (outside the loop, J90-3). */
function foldUsage(seg: LogSegment, cutoff: string): void {
  seg.foldLines(cutoff, (pairs) => reduceUsage(pairs, cutoff));
}

function foldLogs(home: string, nowMs: number, report: RetentionReport): void {
  const base = path.join(home, '.bantamkit');
  const cutoffMs = nowMs - LOG_DAYS * 86_400_000;
  const idleNs = BigInt(cutoffMs) * 1_000_000n;
  // Each log with how it folds: `hook`, `usage`, `touch`, or `none` (#316 G4, J90-3: a word, not
  // a callback made in the loop, so crabpot compiles it; each word runs the call its callback ran).
  const logs: Array<[string, string]> = [];
  const hookCutoff = isoMs(cutoffMs);
  logs.push([path.join(base, 'hooks', 'hook-log.jsonl'), 'hook']);
  const usageCutoff = isoS(cutoffMs);
  for (const name of listdir(path.join(base, 'usage'))) {
    const p = path.join(base, 'usage', name);
    if (name.endsWith('.jsonl') && oldUse(p, usageCutoff)) logs.push([p, 'usage']);
  }
  // #200: every touch log, folded at the usage cutoff into one row per path when a live line
  // is old, and rotated once idle.
  for (const name of listdir(path.join(base, 'touch'))) {
    if (!name.endsWith('.jsonl')) continue;
    const p = path.join(base, 'touch', name);
    logs.push([p, oldTouch(p, usageCutoff) ? 'touch' : 'none']);
  }
  for (const [p, how] of logs) {
    const st = regular(p);
    if (st === null) continue;
    const idle = st.mtimeNs < idleNs;
    const seg = new LogSegment(p);
    const before = bytesOf(p);
    if (how === 'hook') seg.fold(hookCutoff, hookLogReducer);
    else if (how === 'usage') foldUsage(seg, usageCutoff);
    else if (how === 'touch') seg.fold(usageCutoff, touchReducer);
    const after = bytesOf(p);
    if (!(before === null ? after === null : after !== null && before.equals(after))) report.folded.push(p);
    if (idle && seg.rotate(0)) report.rotated.push(p);
  }
}

// --------------------------------------------------------------------------------- jobs

function closed(data: unknown): boolean {
  const plan = isObj(data) ? data['plan'] : null;
  const units = isObj(plan) ? plan['units'] : null;
  if (!Array.isArray(units) || units.length === 0) return false;
  return units.every((u) => isObj(u) && typeof u['status'] === 'string' && CLOSED.has(u['status']));
}

/**
 * Every regular file under `d`, sorted; a symlink is neither followed nor listed. That holds for
 * `d` itself (J69-8): a `briefs-<job>` / `notes-<job>` that links elsewhere is not walked, so
 * archiving never deletes a file outside `.shiftwork/` through it.
 */
function walk(d: string): string[] {
  try {
    if (!fs.lstatSync(d).isDirectory()) return [];
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of listdir(d)) {
    const p = path.join(d, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) for (const f of walk(p)) out.push(f);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

function jobFiles(sw: string, name: string, job: string): string[] {
  const files = [path.join(sw, name)];
  const log = path.join(sw, `${name}.log.jsonl`);
  if (regular(log) !== null) files.push(log);
  if (job === 'checkpoint') return files;
  return [...files, ...walk(path.join(sw, `briefs-${job}`)), ...walk(path.join(sw, `notes-${job}`))];
}

const rel = (root: string, p: string): string => path.relative(root, p).split(path.sep).join('/');

export function bundleBytes(bundle: Map<string, unknown>): Buffer {
  return Buffer.from(dumpIndex(bundle), 'utf8');
}

function entry(data: Buffer): unknown {
  try {
    return STRICT.decode(data);
  } catch {
    return { base64: data.toString('base64') };
  }
}

/**
 * What the archive holds, `null` when it cannot be read or holds more than `most` bytes. Its last four
 * bytes say how much that is: more is not unpacked to find out, nor is more than it says.
 */
function gunzip(p: string, most: number = ARCHIVE_MAX_BYTES): Buffer | null {
  try {
    if (fs.statSync(p).size > 2 * Math.max(most, ARCHIVE_MAX_BYTES)) return null;
    const data = readRegular(p);
    if (data.length < 18) return null; // no gzip file is shorter
    const size = unpackedSize(data);
    if (size > most) return null;
    return zlib.gunzipSync(data, { maxOutputLength: Math.max(size, 1) });
  } catch {
    return null;
  }
}

// `retentionFs` (the archive's one write, fsynced; a test's seam) lives in `retentionfs.ts`.

const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

function removeEmptyDirs(d: string): void {
  for (const name of listdir(d)) {
    const p = path.join(d, name);
    try {
      if (fs.lstatSync(p).isDirectory()) removeEmptyDirs(p);
    } catch {
      /* gone */
    }
  }
  try {
    fs.rmdirSync(d);
  } catch {
    /* not empty, or gone */
  }
}

/**
 * The words of `text` into `words`, until those are `most`; a piece at a time, cut at a space: the words
 * of a whole archive in one list take over a gigabyte.
 */
function addWords(text: string, words: Set<string>, most: number): void {
  let at = 0;
  while (at < text.length && words.size < most) {
    let end = at + PIECE;
    if (end < text.length) {
      const space = text.slice(end, end + PIECE).indexOf(' ');
      end += space < 0 ? PIECE : space;
    }
    for (const t of tokenizeV2(text.slice(at, end))) if (words.size < most) words.add(t);
    at = end;
  }
}

/** The cold-index doc of one archived job: the tokens of every text file, as keywords (`DOC_WORDS_MAX`). */
export function jobDoc(job: string, relArchive: string, data: Uint8Array, bundle: Map<string, unknown>): IndexDoc {
  const terms = new Set<string>();
  let goal = '';
  const keys = [...bundle.keys()].sort(cmpCodepoint);
  for (const r of keys) {
    for (const t of tokenizeV2(r)) terms.add(t);
    const value = bundle.get(r);
    if (typeof value === 'string') addWords(value, terms, DOC_WORDS_MAX);
  }
  for (const r of keys) {
    const value = bundle.get(r);
    const workflow = r.startsWith(`${WORKFLOW_DIR}/${JOBS_DIR}/`);
    if (typeof value !== 'string' || !(workflow || isTopCheckpoint(r))) continue;
    let doc: unknown;
    try {
      doc = loadJson(Buffer.from(value, 'utf8'));
    } catch {
      continue;
    }
    if (workflow) {
      const view = jobView(doc);
      if (view !== null) goal = view.goal;
      continue;
    }
    const jobObj = isObj(doc) ? doc['job'] : null;
    if (isObj(jobObj) && typeof jobObj['goal'] === 'string') goal = jobObj['goal'];
  }
  return {
    file: relArchive,
    name: job,
    description: goal,
    type: job.startsWith(WORKFLOW_KEY) ? 'workflow' : 'shiftwork',
    keywords: [...terms].sort(cmpCodepoint),
    links: [],
    tags: [],
    refs: [],
    mtime_ns: '0',
    size: data.length,
  };
}

const TOO_LARGE = 'too large to archive';

/** Whether jobs may go into `dir`: a link is not the project's own folder, and is refused. */
function ownArchive(dir: string, report: RetentionReport): boolean {
  try {
    if (!fs.lstatSync(dir).isSymbolicLink()) return true;
  } catch {
    return true; // the first archive makes it
  }
  report.refused.push({ path: dir, reason: 'archive is a link' });
  return false;
}

/** How many jobs went into the archive. */
function archiveJobs(root: string, nowNs: bigint, report: RetentionReport): number {
  const sw = path.join(root, '.shiftwork');
  let added = 0;
  try {
    if (!fs.lstatSync(sw).isDirectory()) return added;
  } catch {
    return added;
  }
  // An archive's temp a killed run left (`<job>.json.gz.<pid>.<hex>.tmp`), once stale (#316 G4, J90-3F).
  const archDir = path.join(sw, 'archive');
  if (!ownArchive(archDir, report)) return added;
  for (const n of removeStaleTemps(archDir, (b) => b.endsWith('.json.gz'))) report.deleted.push(path.join(archDir, n));
  const cutoff = nowNs - BigInt(JOB_DAYS) * DAY_NS;
  for (const name of listdir(sw)) {
    const job = checkpointJob(name);
    if (job === null) continue;
    const own = regular(path.join(sw, name));
    if (own === null) continue;
    if (own.size > BigInt(JOB_FILES_MAX_BYTES)) {
      report.refused.push({ path: path.join(sw, name), reason: TOO_LARGE });
      continue;
    }
    let data: unknown;
    try {
      data = loadJson(fs.readFileSync(path.join(sw, name)));
    } catch {
      continue; // unreadable: never touched
    }
    if (!closed(data)) continue; // an open job is never archived, at any age
    const files = jobFiles(sw, name, job);
    const stats = files.map(regular);
    if (stats.some((s) => s === null)) continue;
    const newest = stats.reduce((mx, s) => (s!.mtimeNs > mx ? s!.mtimeNs : mx), -1n);
    if (newest >= cutoff) continue;
    if (stats.reduce((sum, s) => sum + s!.size, 0n) > BigInt(JOB_FILES_MAX_BYTES)) {
      report.refused.push({ path: path.join(sw, name), reason: TOO_LARGE });
      continue;
    }
    const archive = path.join(sw, 'archive', `${job}.json.gz`);
    const dirs = job === 'checkpoint' ? [] : [path.join(sw, `briefs-${job}`), path.join(sw, `notes-${job}`)];
    const got = archiveFiles(root, path.join(sw, name), files, archive, dirs, report);
    if (got === null) continue;
    added += 1;
    if (got) report.archived.push(archive);
  }
  return added;
}

/** Is the job in these bytes over: every unit closed, or the workflow job's iteration ended? */
function finished(data: Uint8Array, workflow: boolean): boolean {
  const doc = loadJson(data);
  if (!workflow) return closed(doc);
  const view = jobView(doc);
  return view !== null && view.finished;
}

/** Does the archive's text `data` hold each entry of `bundle` as it is? */
function holdsAll(data: Buffer, bundle: Map<string, unknown>): boolean {
  let kept: unknown;
  try {
    kept = loadJson(data);
  } catch {
    return false;
  }
  if (!isObj(kept)) return false;
  const same = new Map<string, unknown>();
  for (const r of bundle.keys()) if (Object.hasOwn(kept, r)) same.set(r, kept[r]);
  return bundleBytes(same).equals(bundleBytes(bundle));
}

/**
 * Bundle `files` into `archive`, verify it, then delete them and the empty folders of `dirs`. `main` is
 * the job's own file among them, and goes last: a later run finds the rest of the job by it, and an
 * archive that holds all that is left is this job's. `dirs` is null for a workflow job. False when an original could not be deleted, null when nothing was: the reason is in the report.
 */
function archiveFiles(
  root: string,
  main: string,
  files: string[],
  archive: string,
  dirs: string[] | null,
  report: RetentionReport,
): boolean | null {
  const raw = new Map<string, Buffer>();
  try {
    for (const p of files) raw.set(rel(root, p), fs.readFileSync(p));
  } catch {
    report.refused.push({ path: main, reason: 'unreadable' });
    return null;
  }
  const bundle = new Map<string, unknown>([...raw].map(([r, b]) => [r, entry(b)]));
  const dataOut = bundleBytes(bundle);
  if (dataOut.length > ARCHIVE_MAX_BYTES) {
    report.refused.push({ path: main, reason: TOO_LARGE }); // no search would unpack it
    return null;
  }
  let exists = false;
  try {
    fs.lstatSync(archive);
    exists = true;
  } catch {
    exists = false;
  }
  let wrote: boolean;
  let whole = dataOut;
  if (exists) {
    const back = gunzip(archive);
    if (back === null || !(back.equals(dataOut) || holdsAll(back, bundle))) {
      report.refused.push({ path: archive, reason: 'archive exists and differs' });
      return null;
    }
    whole = back;
    wrote = false;
  } else {
    try {
      retentionFs.writeArchive(archive, dataOut);
    } catch {
      report.refused.push({ path: main, reason: 'archive write failed' });
      return null;
    }
    wrote = true;
  }
  // VERIFY, THEN DELETE: the archive read back and hashed, every original read back.
  const back = gunzip(archive, whole.length);
  if (back === null || sha(back) !== sha(whole)) {
    report.refused.push({ path: archive, reason: 'archive did not verify' });
    return null;
  }
  let changed = false;
  for (const p of files) {
    const now = bytesOf(p);
    if (now === null || sha(now) !== sha(raw.get(rel(root, p))!)) {
      changed = true;
      break;
    }
  }
  if (changed || !finished(raw.get(rel(root, main))!, dirs === null)) {
    if (wrote) fs.rmSync(archive, { force: true });
    report.refused.push({ path: main, reason: 'changed since bundled' });
    return null;
  }
  let deleted = true;
  const remove = (p: string): void => {
    try {
      fs.unlinkSync(p);
    } catch {
      deleted = false;
      report.refused.push({ path: p, reason: 'delete failed' });
    }
  };
  for (const p of files) if (p !== main) remove(p);
  for (const d of dirs ?? []) if (plainDir(d)) removeEmptyDirs(d);
  if (deleted) remove(main);
  return deleted;
}

/** A directory that is one, not a link to one. */
function plainDir(d: string): boolean {
  try {
    return fs.lstatSync(d).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The finished workflow jobs older than `JOB_DAYS`, into `.workflow/archive/`. A job that is open,
 * damaged, or over `JOB_MAX_BYTES` stays where it is.
 */
function archiveWorkflowJobs(root: string, nowNs: bigint, report: RetentionReport): number {
  const wf = path.join(root, WORKFLOW_DIR);
  const jobs = path.join(wf, JOBS_DIR);
  let added = 0;
  if (!plainDir(wf) || !plainDir(jobs)) return added;
  const archDir = path.join(wf, 'archive');
  if (!ownArchive(archDir, report)) return added;
  for (const n of removeStaleTemps(archDir, (b) => b.endsWith('.json.gz'))) report.deleted.push(path.join(archDir, n));
  const cutoff = nowNs - BigInt(JOB_DAYS) * DAY_NS;
  for (const name of listdir(jobs)) {
    const id = jobFileId(name);
    if (id === null) continue;
    const file = path.join(jobs, name);
    const st = regular(file);
    if (st === null || st.size > BigInt(JOB_MAX_BYTES) || st.mtimeNs >= cutoff) continue;
    try {
      if (!finished(fs.readFileSync(file), true)) continue;
    } catch {
      continue; // unreadable: never touched
    }
    const archive = path.join(archDir, `${id}.json.gz`);
    const got = archiveFiles(root, file, [file], archive, null, report);
    if (got === null) continue;
    if (got) report.archived.push(archive);
    added += 1;
  }
  return added;
}

export function shiftworkCold(home: string, root: string): ColdIndex {
  return new ColdIndex(`shiftwork-${storeId(root)}`, home, coldBase(home));
}

/** What one call has indexed so far, and the archives it leaves to the next. */
interface Sync {
  bytes: number;
  words: Set<string>;
  left: string[];
}

const stampOf = (p: string): string => lstatStamp(p) ?? '';

const damaged = (file: string): string => `${file} (damaged, or over ${ARCHIVE_MAX_BYTES} bytes; ${NO_HELP})`;

function unreadableDoc(job: string, file: string, stamp: string): IndexDoc {
  return { file, name: job, description: '', type: UNREADABLE, keywords: [], links: [], tags: [], refs: [], mtime_ns: stamp, size: 0 };
}

/** The object in the archive `p`, with its size; `null` when there is none to read. */
function unpacked(p: string): [Buffer, Record<string, unknown>] | null {
  const data = gunzip(p);
  if (data === null) return null;
  try {
    const bundle: unknown = loadJson(data);
    return isObj(bundle) ? [data, bundle] : null;
  } catch {
    return null;
  }
}

/** The archives of `dir` that the index does not hold yet, under `prefix` + the file's job name. */
function unindexed(root: string, dir: string, prefix: string, held: Map<string, IndexDoc>, adds: Map<string, IndexDoc>, sync: Sync): void {
  const arch = path.join(root, dir, 'archive');
  for (const name of listdir(arch)) {
    const st = name.endsWith('.json.gz') ? regular(path.join(arch, name)) : null;
    if (st === null) continue;
    const r = rel(root, path.join(arch, name));
    // Before the read: an archive that is written whole while it is read has another stamp at the next call.
    const stamp = stampOf(path.join(arch, name));
    const known = held.get(r);
    if (known !== undefined && (known.type !== UNREADABLE || known.mtime_ns === stamp)) continue;
    if (sync.bytes >= SYNC_BYTES || sync.words.size >= SYNC_WORDS) {
      sync.left.push(r);
      continue;
    }
    const job = `${prefix}${name.slice(0, -'.json.gz'.length)}`;
    const got = unpacked(path.join(arch, name));
    if (got === null) {
      sync.bytes += Math.min(64 * Number(st.size), FAILED_BYTES);
      adds.set(job, unreadableDoc(job, r, stamp));
      continue;
    }
    sync.bytes += got[0].length;
    const doc = jobDoc(job, r, got[0], new Map(Object.entries(got[1])));
    for (const t of doc.keywords) sync.words.add(t);
    adds.set(job, doc);
  }
}

/**
 * The root's job cold index, with the archives of both kinds not yet in it added, as many as one call
 * takes. `left` gets the archives that are not in it whole: first those the next call takes.
 */
export function syncJobs(home: string, root: string, left: string[] = []): ColdIndex {
  const cold = shiftworkCold(home, root);
  let docs: Map<string, IndexDoc>;
  try {
    docs = cold.docs();
  } catch (e) {
    if (!(e instanceof ColdIndexError)) throw e;
    cold.reset();
    docs = new Map();
  }
  const held = new Map<string, IndexDoc>();
  for (const d of docs.values()) held.set(d.file, d);
  const sync: Sync = { bytes: 0, words: new Set<string>(), left: [] };
  const adds = new Map<string, IndexDoc>();
  unindexed(root, '.shiftwork', '', held, adds, sync);
  unindexed(root, WORKFLOW_DIR, WORKFLOW_KEY, held, adds, sync);
  if (adds.size > 0) cold.addDocs(adds);
  for (const r of sync.left) left.push(r);
  for (const [job, d] of adds) docs.set(job, d);
  for (const d of docs.values()) {
    if (d.type === UNREADABLE) {
      if (isFile(path.join(root, d.file))) left.push(damaged(d.file));
    } else if (d.keywords.length >= DOC_WORDS_MAX) left.push(`${d.file} (only ${DOC_WORDS_MAX} different words; ${NO_HELP})`);
  }
  return cold;
}

// --------------------------------------------------------------------------------- cold

const isFile = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Each cold index's `keep`: a job archive is kept while `<root>/<file>` is a file, an archived fact
 * while `<store>/archive/<file>` is. Held as the directory (and `archive`, for a fact) the doc's
 * `file` is joined to, not a callback made in the loop (#316 G4, J90-3); `keepUnder` makes the
 * callback each held entry stood for, joining the same parts.
 */
function keepUnder(dir: string, sub: string | null): (d: IndexDoc) => boolean {
  if (sub === null) return (d) => isFile(path.join(dir, d.file));
  return (d) => isFile(path.join(dir, sub, d.file));
}

function compactCold(home: string, roots: string[], report: RetentionReport): void {
  const keeps = new Map<string, [string, string | null]>();
  for (const root of roots) keeps.set(`shiftwork-${storeId(root)}`, [root, null]);
  const stores = [path.join(home, '.bantamkit', 'memory'), ...roots.map((r) => path.join(r, '.bantamkit', 'memory'))];
  for (const store of stores) {
    if (isDir(store)) keeps.set(`facts-archive-${storeId(store)}`, [store, 'archive']);
  }
  const base = coldBase(home);
  for (const name of listdir(base)) {
    if (!isFile(path.join(base, name, 'manifest.json'))) continue;
    const cold = new ColdIndex(name, home, base);
    const held = keeps.get(name);
    try {
      if (cold.compact(held === undefined ? null : keepUnder(held[0], held[1])) !== null) report.compacted.push(name);
    } catch (e) {
      if (e instanceof ColdIndexError) cold.reset(); // derived: the next search re-adds its sources
    }
  }
}

// ---------------------------------------------------------------------------------- run

/** One retention pass over `home` and the `.shiftwork/` and `.workflow/` of each root, at `now`. */
export function runRetention(home: string, roots: string[], now: string): RetentionReport {
  const report = emptyReport();
  if (!enabled()) return report;
  const nowMs = parseNow(now);
  const nowNs = BigInt(nowMs) * 1_000_000n;
  // `retention.json`'s temp a killed child left, once stale (#316 G4, J90-3F).
  const stateDir = path.dirname(statePath(home));
  for (const n of removeStaleTemps(stateDir, (b) => b === STATE_NAME)) report.deleted.push(path.join(stateDir, n));
  pruneLedgers(home, nowNs, report);
  foldLogs(home, nowMs, report);
  const rootPaths = roots.map((r) => path.join(r));
  for (const root of rootPaths) {
    const added = archiveJobs(root, nowNs, report);
    const jobs = archiveWorkflowJobs(root, nowNs, report);
    if (added + jobs > 0) {
      try {
        syncJobs(home, root);
      } catch {
        /* derived: the next search syncs it */
      }
    }
  }
  compactCold(home, rootPaths, report);
  return report;
}

// ------------------------------------------------------------------------------ trigger

export function statePath(home: string): string {
  return path.join(home, '.bantamkit', STATE_NAME);
}

/** True unless `retention.json` holds a `ran_at` within the last 24 h (and not ahead). */
export function due(home: string, now: string): boolean {
  let age: number;
  try {
    // Strict UTF-8, as the reference's `read_text`: a state file that is not UTF-8 is unreadable
    // and the run is due, not read lossily and called fresh (J90-1F #15).
    const data = JSON.parse(pyReadText(statePath(home))) as unknown;
    if (!isObj(data) || !('ran_at' in data)) return true;
    age = parseNow(now) - parseNow(data['ran_at']);
  } catch {
    return true;
  }
  return !(age >= 0 && age < TTL_S * 1000);
}

function hooked(home: string, now: string): boolean {
  let mtimeMs: number;
  try {
    mtimeMs = Number(fs.statSync(path.join(home, '.bantamkit', 'hooks', 'hook-log.jsonl'), { bigint: true }).mtimeNs / 1_000_000n);
  } catch {
    return false;
  }
  const age = parseNow(now) - mtimeMs;
  return age >= 0 && age < TTL_S * 1000;
}

/**
 * Start the detached child when due; the word says why it did or did not: `off` (the sweep
 * and the skill audit both opted out), `nohome`,
 * `hooked` (the server, when a hook ran within the TTL), `fresh`, `spawned`, `failed`.
 * `detached` + `stdio: 'ignore'` + `.unref()`, the update probe's pattern. Never throws.
 */
export function maybeSpawn(home: string, cwd: string, options: { server?: boolean } = {}): string {
  try {
    if (!enabled() && !auditEnabled()) return 'off';
    if (!isDir(path.join(home, '.bantamkit'))) return 'nohome';
    const now = nowStamp();
    if (options.server === true && hooked(home, now)) return 'hooked';
    if (!due(home, now)) return 'fresh';
    // THE HOME GOES ON THE COMMAND LINE: the child acts on the home this judged the TTL on.
    if (!spawnRetentionChild(cwd, home)) return 'failed';
    return 'spawned';
  } catch {
    return 'failed';
  }
}

function writeState(home: string, obj: unknown): void {
  replaceFile(statePath(home), `${dumpIndex(obj)}\n`);
}

/**
 * The sweep half of the detached child, `<cwd> <home>`: claim the day under the lock, run, record.
 * Silent. The stamp when the daily skill audit is to run after it (the audit switch is on and the
 * day was claimed), else `null`: `childDay` runs the audit and the miner then.
 *
 * #205 Amendment A3: the child wakes when the sweep OR the skill audit is on and claims the day
 * either way. The sweep runs only when `BANTAMKIT_RETENTION` is not off; with it off this deletes,
 * moves or rewrites NOTHING but `retention.json`'s claim.
 */
export function childSweep(argv: readonly string[], now: string | null = null): string | null {
  const sweep = enabled();
  const audit = auditEnabled();
  if (!(sweep || audit) || argv.length < 2) return null;
  const home = argv[1]!;
  if (!isDir(path.join(home, '.bantamkit'))) return null;
  const stamp = now ?? nowStamp();
  try {
    const claimed = exclusive(statePath(home), (held) => {
      if (!held || !due(home, stamp)) return false;
      writeState(home, { ran_at: stamp });
      return true;
    });
    if (!claimed) return null;
    if (sweep) {
      try {
        const report = runRetention(home, argv.slice(0, 1), stamp);
        writeState(home, { ran_at: stamp, report });
      } catch (e) {
        writeState(home, { ran_at: stamp, error: e instanceof Error ? e.constructor.name : 'Error' });
      }
    }
  } catch {
    return null; // silent: retried at the next day's TTL
  }
  return audit ? stamp : null;
}

/** One of the two runs after the sweep: the day's skill audit, or the experience miner. */
export type DayRun = (home: string, cwd: string, now: string) => unknown;

/**
 * The detached child, `<cwd> <home>`: the sweep, then, where the day was claimed for it, the audit and the miner
 * under the same stamp. The two are handed in: each runtime loads the miner only when its turn comes. Silent;
 * always 0. An audit that throws skips the miner: both run again at the next day's TTL.
 */
export async function childDay(argv: readonly string[], now: string | null, audit: DayRun, mine: DayRun): Promise<number> {
  const stamp = childSweep(argv, now);
  if (stamp === null) return 0;
  try {
    audit(argv[1]!, argv[0]!, stamp);
    await mine(argv[1]!, argv[0]!, stamp);
  } catch {
    /* silent */
  }
  return 0;
}

// ------------------------------------------------------------------------------- search

export interface SearchHit {
  job: string;
  file: string;
  line: number;
}

/** The repository of a job's file: a checkpoint in `.shiftwork/`, or a job in `.workflow/jobs/`. */
function rootOf(file: string): string {
  const folder = path.dirname(file);
  const above = path.dirname(folder);
  if (path.basename(folder) === JOBS_DIR && path.basename(above) === WORKFLOW_DIR) return path.dirname(above);
  return above;
}

/** `searchJobs` for the repository of `checkpoint`, which may be a workflow job's file too. */
export function searchArchived(checkpoint: string, search: string, home: string, left: string[] = []): SearchHit[] {
  return searchJobs(rootOf(checkpoint), search, home, left);
}

/**
 * `{job, file, line}` for every line of an archived job of `root`, of either kind, that holds every query
 * term. `left` gets the archives that were not searched whole.
 */
export function searchJobs(root: string, search: string, home: string, left: string[] = []): SearchHit[] {
  const terms = tokenizeV2(search);
  if (terms.length === 0) return [];
  const want = new Set(terms);
  let cold: ColdIndex;
  let rows: Array<[string, string, number]>;
  try {
    try {
      cold = syncJobs(home, root, left);
      rows = cold.query(terms);
    } catch (e) {
      if (!(e instanceof ColdIndexError)) throw e;
      shiftworkCold(home, root).reset();
      left.splice(0);
      cold = syncJobs(home, root, left);
      rows = cold.query(terms);
    }
  } catch (e) {
    if (typeof (e as NodeJS.ErrnoException).code === 'string') return [];
    throw e;
  }
  const hits: SearchHit[] = [];
  for (const [job] of rows) {
    const doc = cold.doc(job);
    if (doc === null) continue;
    const got = unpacked(path.join(root, doc.file));
    if (got === null) {
      if (isFile(path.join(root, doc.file))) left.push(damaged(doc.file)); // indexed when it was whole
      continue;
    }
    const bundle = got[1];
    for (const r of Object.keys(bundle).sort(cmpCodepoint)) {
      const value = bundle[r];
      if (typeof value !== 'string') continue;
      const lines = value.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        const toks = new Set<string>(line.length > PIECE ? [] : tokenizeV2(line));
        if (line.length > PIECE) addWords(line, toks, Infinity);
        if ([...want].every((t) => toks.has(t))) {
          const id = job.startsWith(WORKFLOW_KEY) ? job.slice(WORKFLOW_KEY.length) : job;
          hits.push({ job: id, file: r, line: i + 1 });
          if (hits.length >= SEARCH_MAX) return hits;
        }
      }
    }
  }
  return hits;
}
