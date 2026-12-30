/**
 * Append-only JSONL with fold and gzip rotation (#204, S3/S4).
 *
 * Port of `runtime-py/src/bantamkit/storage/logsegment.py`; read that header for the format
 * (it is the usage ledger's, J68-4) and for why fold keeps newer lines as read.
 * `tools/conformance/suites/storage-log.mjs` compares the two, bytes included. What the port
 * does on purpose:
 *
 * - `JSON.stringify` already escapes a lone surrogate; the reference was taught to match;
 * - a non-finite number is REFUSED (append answers `false`), where `JSON.stringify` would
 *   silently write `null` and the reference's `allow_nan=False` raises;
 * - lines split on `\n` alone; bytes decode with `toString('utf8')`, the reference's
 *   `errors="replace"`;
 * - `zlib.gzipSync` writes mtime 0 like the reference's `gzip.compress(mtime=0)`, but its
 *   XFL/OS header bytes and deflate stream are zlib's own: only the DECOMPRESSED bytes
 *   are compared, and a `ruling:` case pins that the raw bytes differ.
 *
 * `foldLines` is `fold` for a reducer that writes lines as read itself (the usage ledger).
 * The caller's object is serialised as given: a float or an integer-like key is each
 * serialiser's own spelling, a `ruling:` case in `storage-log` (J69-4; see the reference).
 *
 * A log is an enhancement: no `fs` error leaves `append`, `fold` or `rotate`.
 *
 * No line is lost to a rewrite (#208): `fold`, `foldLines`, `rotate` and the touch bound
 * rewrite only while the lock is held; an append whose wait ran out writes under a
 * `<path>.<pid>.<hex>.writing` marker; `rewriteHeld` keeps the old file by a hard link
 * `<path>.<pid>.<hex>.keep`, renames the new body in, waits out the markers present after the
 * rename (a marker older than `staleMs` is removed, the wait capped at half of it) and carries
 * the old file's growth, read to EOF, onto the new one. The reference's header has the
 * argument.
 */
import { randomBytes } from 'node:crypto';
import * as fs from '../osfs.js';
import { openRegular, readRegular } from '../regularfile.js';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import { openInPlace } from './appendseams.js';
import { isGone, modeFor, PRIVATE } from './tempfile.js';
import { LOCK_POLL_MS, LOCK_STALE_MS, exclusive, type ExclusiveOptions } from './lock.js';

export const ROTATE_BYTES = 1_000_000;
/**
 * A segment is unpacked up to this, sixteen times what fills one. A job's archive may hold four times
 * as much, but each line here becomes an object: 64 MB of `{}` are 62 KB on disk and over 2 GB in memory.
 */
export const SEGMENT_MAX_BYTES = 16 * ROTATE_BYTES;

export type Row = Record<string, unknown>;

function refuseNonFinite(_key: string, value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new RangeError(`${value} is not JSON`);
  return value;
}

/** One log line, `\n` included. Throws `RangeError` for a non-finite number. */
export function dumpsLine(obj: Row): Buffer {
  return Buffer.from(`${JSON.stringify(obj, refuseNonFinite)}\n`, 'utf8');
}

function split(data: Buffer): string[] {
  const lines = data.toString('utf8').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function load(line: string): Row | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Row) : null;
}

function isOld(row: Row, olderThan: string): boolean {
  return typeof row.ts === 'string' && row.ts < olderThan;
}

/**
 * Every byte of `data` to `fd`, or a throw: one `writeSync` may write fewer bytes than asked
 * (a full disk does exactly that), so the rest is written by the next call, whose refusal is
 * the error. Python's buffered `write` loops the same way, so the file is never left short
 * while the caller is told it was written (J88-RF F1).
 */
function writeAll(fd: number, data: Buffer): void {
  let done = 0;
  while (done < data.length) {
    const n = fs.writeSync(fd, data.subarray(done));
    // write(2) answers 0 only for an empty buffer; never spin on one that answers 0 anyway
    if (n <= 0) throw Object.assign(new Error('EIO: i/o error, write wrote no bytes'), { code: 'EIO' });
    done += n;
  }
}

/**
 * `data` to `<target>.<pid>.<hex>.tmp`, then renamed over `target`, whose mode it takes; a new file is its
 * owner's alone. A short write renames nothing, nor does a `still` that answers false right before the rename.
 */
export function writeOver(target: string, data: Buffer, still?: () => boolean): boolean {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', modeFor(target));
  try {
    try {
      writeAll(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    if (still === undefined || still()) {
      fs.renameSync(tmp, target);
      return true;
    }
  } catch (e) {
    if (still !== undefined && isGone(tmp)) return false; // dropped by who took the lock over
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  fs.rmSync(tmp, { force: true });
  return false;
}

/** An unlocked appender's marker, created before it opens the log; `null` when refused. */
function mark(p: string): string | null {
  const m = `${p}.${process.pid}.${randomBytes(4).toString('hex')}.writing`;
  try {
    fs.closeSync(fs.openSync(m, 'wx'));
  } catch {
    return null;
  }
  return m;
}

/** Every byte of `p` from `offset` to EOF. */
function readFrom(p: string, offset: number): Buffer {
  const fd = openRegular(p);
  try {
    const parts: Buffer[] = [];
    let pos = offset;
    for (;;) {
      const chunk = Buffer.alloc(65536);
      const n = fs.readSync(fd, chunk, 0, chunk.length, pos);
      if (n === 0) break;
      parts.push(chunk.subarray(0, n));
      pos += n;
    }
    return Buffer.concat(parts);
  } finally {
    fs.closeSync(fd);
  }
}

/** How much a gzip file says it holds, in its last four bytes. */
export function unpackedSize(packed: Uint8Array): number {
  let size = 0;
  for (let i = 1; i <= 4; i += 1) size = size * 256 + packed[packed.length - i]!;
  return size;
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Wait out the markers present now, then carry the old file's growth onto `p`. */
function drain(p: string, keep: string, offset: number, staleMs: number, pollMs: number): void {
  const dir = path.dirname(p);
  const prefix = `${path.basename(p)}.`;
  const now = Date.now();
  let waiting: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(prefix)) continue;
    const full = path.join(dir, name);
    if (name.endsWith('.writing')) waiting.push(full);
    else if (name.endsWith('.keep') && full !== keep) {
      try {
        // a crashed rewriter's link: nothing to carry from it any more
        if (now - fs.statSync(full).mtimeMs > staleMs) fs.rmSync(full, { force: true });
      } catch {
        /* gone already */
      }
    }
  }
  const deadline = Date.now() + staleMs / 2;
  while (waiting.length > 0 && Date.now() < deadline) {
    const left: string[] = [];
    for (const m of waiting) {
      try {
        if (Date.now() - fs.statSync(m).mtimeMs > staleMs) fs.rmSync(m, { force: true }); // its appender died
        else left.push(m);
      } catch {
        /* gone: that appender's line is written */
      }
    }
    waiting = left;
    if (waiting.length > 0) sleepMs(pollMs);
  }
  const extra = readFrom(keep, offset);
  if (extra.length > 0) fs.appendFileSync(p, extra);
}

/**
 * Replace the live file by `build(its bytes)`, losing no unlocked appender's line. The CALLER
 * holds the lock, and `still` tells whether it does; `build` answers `null` for "no rewrite"; `true` when it rewrote. Throws an
 * `fs` error (no link support, no file, a refused rename): nothing is lost then.
 */
export function rewriteHeld(
  p: string,
  build: (data: Buffer) => Buffer | null,
  staleMs: number = LOCK_STALE_MS,
  pollMs: number = LOCK_POLL_MS,
  still?: () => boolean,
): boolean {
  const keep = `${p}.${process.pid}.${randomBytes(4).toString('hex')}.keep`;
  fs.linkSync(p, keep);
  try {
    const data = readRegular(keep);
    const body = build(data);
    if (body === null) return false;
    if (!writeOver(p, body, still)) return false; // paused, and another holder has rewritten it
    drain(p, keep, data.length, staleMs, pollMs);
    return true;
  } finally {
    try {
      fs.rmSync(keep, { force: true });
    } catch {
      /* a link left behind is removed by the next rewrite once stale */
    }
  }
}

/** How often `appendLine` writes again after a rewrite came between. */
const APPEND_TRIES = 20;

/**
 * `line` to the end of `p` without the lock; the size of the file after it. A `rewriteHeld` may put
 * another file at `p` between the open and the write. The name then no longer leads to the file that
 * was written: once the rewriter is done, a line it did not take over is written again. `p` may be a
 * link, as every log in the home may: somebody keeps it on another disk.
 */
export function appendLine(p: string, line: string): number {
  const data = Buffer.from(`${line}\n`, 'utf8');
  for (let left = APPEND_TRIES; ; left -= 1) {
    const fd = fs.openSync(p, 'a+', PRIVATE);
    let at = 0;
    let now: fs.Stats;
    try {
      at = fs.fstatSync(fd).ino;
      writeAll(fd, data);
      now = fs.statSync(p); // while `fd` is open no other file gets this number
    } finally {
      fs.closeSync(fd);
    }
    if (now.ino === at || left === 0) return now.size;
    if (exclusive(p, () => fs.readFileSync(p).includes(data))) return now.size;
  }
}

/** What one `KeptRows` holds at most, in bytes of log text. */
export const KEPT_MAX_BYTES = 4 * ROTATE_BYTES;

interface KeptFile {
  raw: Buffer;
  rows: Row[];
  skipped: number;
  /** Its bytes of log text, unpacked. */
  size: number;
}

/**
 * The rows a process keeps between two reads of the same logs, by file. `LogSegment.read` still
 * reads every file and compares its bytes with the kept ones, so a change by anybody is seen; it
 * parses only what is new. A kept file and the map are replaced whole, never changed: two threads
 * may read at once. A file that would take the text past `maxBytes` (in Python its rows take about
 * seven times that) is not kept, and is parsed at each read from what is kept of it.
 */
export class KeptRows {
  private files = new Map<string, KeptFile>();

  /** `wanted` answers the rows to keep; the others are skipped, as damaged lines are. */
  constructor(
    readonly wanted: (rows: Row[]) => Row[],
    private readonly maxBytes: number = KEPT_MAX_BYTES,
  ) {}

  // Not `get`: a class with a method of a Map's name makes every `Map.get` slower in the generated Python.
  fileOf(file: string): KeptFile | undefined {
    return this.files.get(file);
  }

  keep(file: string, next: KeptFile): void {
    const files = new Map<string, KeptFile>(this.files);
    files.set(file, next);
    let bytes = 0;
    for (const kept of files.values()) bytes += kept.size;
    if (bytes <= this.maxBytes) this.files = files;
  }

  /** Of the files of `log` hold none but `files`: the share of one that no longer reads is free. */
  holdOnly(log: string, files: readonly string[]): void {
    const held = new Map<string, KeptFile>();
    for (const [file, kept] of this.files) if (files.includes(file) || !`${file}.`.startsWith(`${log}.`)) held.set(file, kept);
    this.files = held;
  }
}

export class LogSegment {
  readonly path: string;
  /** Lines (and unreadable segments) skipped by the last `read`. */
  skipped = 0;
  /**
   * The live file's size in bytes right after the last successful `append`, or -1. An
   * appender compares it with its rotate threshold, so deciding costs no second `stat`.
   */
  size = -1;
  private readonly lockOptions: ExclusiveOptions;

  private readonly lock: typeof exclusive;

  /**
   * `lockOptions` left out take `storage/lock`'s defaults; the usage ledger passes its own.
   * `lock` is what holds the file for a write (a test watches it).
   */
  constructor(p: string, lockOptions: ExclusiveOptions = {}, lock: typeof exclusive = exclusive) {
    this.lock = lock;
    this.path = p;
    this.lockOptions = lockOptions;
  }

  /** The rotated segments, `<path>.1.gz` upwards, stopping at the first gap. */
  segments(): string[] {
    const out: string[] = [];
    for (let n = 1; fs.existsSync(`${this.path}.${n}.gz`); n += 1) out.push(`${this.path}.${n}.gz`);
    return out;
  }

  // ------------------------------------------------------------------------- reading

  /**
   * What `file` holds, a gzipped segment when `packed`. The kept rows stand when the kept bytes are
   * all of the file, or, in the live file, its first whole lines.
   */
  private fileRows(file: string, packed: boolean, kept: KeptRows | null): KeptFile {
    const raw = readRegular(file);
    const held = kept === null ? undefined : kept.fileOf(file);
    let rows: Row[] = [];
    let skipped = 0;
    let from = 0;
    if (held !== undefined) {
      const { length } = held.raw;
      const more = raw.length > length && !packed && held.raw[length - 1] === 10;
      if ((more || raw.length === length) && raw.subarray(0, length).equals(held.raw)) {
        if (!more) return held;
        ({ rows, skipped } = held);
        from = length;
      }
    }
    const data = packed ? zlib.gunzipSync(raw, { maxOutputLength: SEGMENT_MAX_BYTES }) : raw.subarray(from);
    const lines = split(data);
    let fresh: Row[] = [];
    for (const line of lines) {
      const row = load(line);
      if (row !== null) fresh.push(row);
    }
    if (kept !== null) fresh = kept.wanted(fresh);
    skipped += lines.length - fresh.length;
    const next = { raw, rows: from === 0 ? fresh : rows.concat(fresh), skipped, size: from + data.length };
    if (kept !== null) kept.keep(file, next);
    return next;
  }

  /** Whether a rotation came between: a segment more than `segments`, or the last of them still in `live`. */
  private moved(segments: number, last: KeptFile | null, live: KeptFile | null): boolean {
    if (fs.existsSync(`${this.path}.${segments + 1}.gz`)) return true;
    if (last === null || live === null || last.size === 0 || live.size < last.size) return false;
    return zlib.gunzipSync(last.raw).equals(live.raw.subarray(0, last.size));
  }

  /**
   * Every segment in order, then the live file. Never throws an `fs` error. A segment that is, or
   * unpacks to, more than `SEGMENT_MAX_BYTES` is one skip, as an unreadable one is. A read that a
   * rotation came between is done again, twice at most. With `kept` the rows and the array are
   * shared with the next read: the caller changes neither.
   */
  read(kept: KeptRows | null = null): Row[] {
    let parts: Row[][] = [];
    for (let left = 2; left >= 0; left -= 1) {
      this.skipped = 0;
      parts = [];
      const good: string[] = [];
      const segments = this.segments();
      let last: KeptFile | null = null;
      for (const seg of segments) {
        last = null;
        try {
          if (fs.statSync(seg).size > SEGMENT_MAX_BYTES) throw new RangeError('the segment is too large');
          last = this.fileRows(seg, true, kept);
          this.skipped += last.skipped;
          parts.push(last.rows);
          good.push(seg);
        } catch {
          this.skipped += 1;
        }
      }
      let live: KeptFile | null = null;
      try {
        live = this.fileRows(this.path, false, kept);
        this.skipped += live.skipped;
        parts.push(live.rows);
        good.push(this.path);
      } catch {
        /* no live file reads as no lines */
      }
      kept?.holdOnly(this.path, good);
      if (left === 0 || !this.moved(segments.length, last, live)) break;
    }
    return parts.length === 1 ? parts[0]! : ([] as Row[]).concat(...parts);
  }

  // ------------------------------------------------------------------------- writing

  /**
   * Write one line under the lock. `false` when it could not be written; with `inPlace` that is also
   * when the file or its folder is a link at the moment of the write.
   */
  append(obj: Row, inPlace: boolean = false): boolean {
    return this.appendAll([obj], inPlace);
  }

  /** `append` for several lines, in one write under one lock: all of them, or `false`. */
  appendAll(rows: readonly Row[], inPlace: boolean = false): boolean {
    let data: Buffer;
    try {
      data = rows.length === 1 ? dumpsLine(rows[0]!) : Buffer.concat(rows.map(dumpsLine));
    } catch {
      return false;
    }
    try {
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      this.lock(
        this.path,
        (held) => {
          const m = held ? null : mark(this.path);
          try {
            const fd = inPlace ? openInPlace(this.path) : fs.openSync(this.path, 'a+', PRIVATE);
            try {
              const size = fs.fstatSync(fd).size;
              if (size > 0) {
                const last = Buffer.alloc(1);
                fs.readSync(fd, last, 0, 1, size - 1);
                if (last[0] !== 10) data = Buffer.concat([Buffer.from('\n'), data]);
              }
              writeAll(fd, data); // a short write is `false`, as a refused one is
              this.size = size + data.length;
            } finally {
              fs.closeSync(fd);
            }
          } finally {
            if (m !== null) {
              try {
                fs.rmSync(m, { force: true });
              } catch {
                /* a marker left behind is removed by the next rewrite once stale */
              }
            }
          }
        },
        this.lockOptions,
      );
      return true;
    } catch {
      return false;
    }
  }

  private replace(target: string, data: Buffer): void {
    const tmp = `${this.path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    const fd = fs.openSync(tmp, 'wx', modeFor(this.path));
    try {
      try {
        writeAll(fd, data);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, target);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }

  /**
   * Replace the live lines with `ts < olderThan` by `reducer(those rows)`: the reducer's rows
   * first, then every other line as read. A line that is not an object is dropped.
   */
  fold(olderThan: string, reducer: (old: Row[]) => Row[]): void {
    this.foldWith(olderThan, (old) => Buffer.concat(reducer(old.map(([row]) => row)).map(dumpsLine)));
  }

  /**
   * `fold` for a reducer that writes LINES: it gets `[row, line as read]` pairs and returns
   * the lines to write first, each without its `\n`, written verbatim. `olderThan === null`
   * folds the WHOLE live file, and rewrites it even when no line is old (the usage ledger).
   */
  foldLines(olderThan: string | null, reducer: (old: Array<[Row, string]>) => string[]): void {
    this.foldWith(olderThan, (old) => Buffer.from(reducer(old).map((l) => `${l}\n`).join(''), 'utf8'));
  }

  /** The live file without what the last segment holds: a rotation that was killed had written it there. */
  private unrotated(data: Buffer): Buffer {
    const last = this.segments().at(-1);
    if (last === undefined) return data;
    try {
      const packed = readRegular(last);
      const size = unpackedSize(packed);
      if (size === 0 || size > data.length || size > SEGMENT_MAX_BYTES) return data;
      return zlib.gunzipSync(packed, { maxOutputLength: size }).equals(data.subarray(0, size)) ? data.subarray(size) : data;
    } catch {
      return data; // it does not read: it proves nothing
    }
  }

  /** `rewriteHeld` under this log's lock; `false`, untouched, when the lock is not held. */
  private rewrite(build: (data: Buffer) => Buffer | null): boolean {
    const once = (data: Buffer): Buffer | null => {
      const live = this.unrotated(data);
      return build(live) ?? (live.length < data.length ? live : null);
    };
    return this.lock(
      this.path,
      (held, still) =>
        held && rewriteHeld(this.path, once, this.lockOptions.staleMs ?? LOCK_STALE_MS, this.lockOptions.pollMs ?? LOCK_POLL_MS, still),
      this.lockOptions,
    );
  }

  private foldWith(olderThan: string | null, build: (old: Array<[Row, string]>) => Buffer): void {
    if (!fs.existsSync(this.path)) return; // nothing to fold, and maybe no directory to lock in
    try {
      this.rewrite((data) => {
        const old: Array<[Row, string]> = [];
        const kept: string[] = [];
        for (const line of split(data)) {
          const row = load(line);
          if (row === null) continue;
          if (olderThan === null || isOld(row, olderThan)) old.push([row, line]);
          else kept.push(line);
        }
        if (old.length === 0 && olderThan !== null) return null;
        return Buffer.concat([build(old), ...kept.map((line) => Buffer.from(`${line}\n`, 'utf8'))]);
      });
    } catch (e) {
      // Only an `fs` error is swallowed (the reference catches `OSError` alone): a reducer that
      // throws, or returns a row that is not JSON, still reaches the caller.
      if (typeof (e as NodeJS.ErrnoException).code !== 'string') throw e;
    }
  }

  /** Gzip the live file to the next `<path>.<n>.gz` once it is MORE than `maxBytes`. */
  rotate(maxBytes: number = ROTATE_BYTES): boolean {
    if (!fs.existsSync(this.path)) return false;
    try {
      return this.rewrite((data) => {
        if (data.length <= maxBytes || data.length === 0) return null;
        const target = `${this.path}.${this.segments().length + 1}.gz`;
        if (fs.existsSync(target)) return null;
        this.replace(target, zlib.gzipSync(data));
        return Buffer.alloc(0);
      });
    } catch {
      return false;
    }
  }
}
