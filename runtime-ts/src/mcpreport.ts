/**
 * An analyst that reads BOTH MCP logs and says only what the pair can support.
 *
 * The Node half of `runtime-py/src/bantamkit/mcpreport.py`. THE CONTRACT IS
 * `docs/mcpreport.md`, not either implementation: the section order, the field names, the
 * ordering rules and the number formats are specified there, and
 * `tools/conformance/suites/mcpreport.mjs` runs both CLIs over one synthetic fixture pair
 * and compares the two reports byte for byte. Change the contract there and in both
 * runtimes, or not at all. This file was written from that page.
 *
 * TWO SOURCES, NEITHER OF WHICH ANSWERS A USEFUL QUESTION ALONE.
 *
 * *Source A, the host's.* `<root>/<cwd-slug>/mcp-logs-bantamkit/<ISO>.jsonl`, where
 * `<root>` is `~/Library/Caches/claude-cli-nodejs` ON macOS and `<cwd-slug>` is the launch
 * cwd with `/` turned into `-`. It carries the tool NAME, the ok/fail BIT, the DURATION,
 * the `sessionId` and the `cwd`, and it is the ONLY place a `sessionId` exists — the server
 * process never sees one, so nothing bantamkit writes can carry it.
 *
 * *Source B, bantamkit's own.* `<store>/events/mcp.jsonl`, contract in `docs/eventlog.md`.
 * It carries the OUTCOME the host flattens into the single word "success" — `saved` against
 * `duplicate` against `refused-budget`, `escalate`, which layer answered — and deliberately
 * no `sessionId`, no pid, no path.
 *
 * THE JOIN IS `(ts, tool)` AND IT IS APPROXIMATE. The host stamps when it DISPATCHED;
 * bantamkit stamps when it DECIDED, and under concurrent in-flight calls the two files can
 * disagree about ORDER, not merely about milliseconds. So a timestamp pair is EVIDENCE,
 * never a key: candidate edges are treated as a bipartite graph and only a component of
 * exactly one event and exactly one call is a pair. Everything else is reported with both
 * of its group sizes, and CONSERVATION is the invariant — every event lands in exactly one
 * of matched / ambiguous / unmatched, and so does every call.
 *
 * THREE HARD RULES, each with the failure it prevents:
 *
 * * **The host's log is READ-ONLY.** Nothing here opens a file for writing, creates a
 *   directory under the root, rotates or prunes. It belongs to another program.
 * * **Only `mcp-logs-bantamkit`.** The slug directories are listed and each is asked for
 *   that directory BY NAME. No `mcp-logs-*` pattern is ever built — `mcp-logs-clickup` and
 *   sixteen other servers sit right beside it.
 * * **No host text is ever re-emitted.** The guard is STRUCTURAL rather than a filter:
 *   `HostRecord` has no field that can hold host text. What survives parsing is a `kind`
 *   token from this module's own vocabulary, a validated tool name, a validated session id
 *   and integers, so there is no code path that could print a host message. Measured: the
 *   host has already persisted `input_value={'schema_path': '/Users/k...
 *   e-loop/checkpoint.json'}` from a pydantic failure — an argument value that leaked
 *   through EXCEPTION TEXT. `error` records are counted and classified, never quoted.
 *
 * NO CLOCK AND NO FLOAT. The report embeds no "now", so the same two files give the same
 * bytes; and `p50` is the LOWER MEDIAN, an element of the input, so no float is ever
 * formatted and the two runtimes cannot round apart at the edges. Both are what make the
 * byte comparison in the conformance suite possible at all.
 */
import { formatTimestamp, resolvePath } from './eventlog.js';
import { callArm, durationText, errorTool, numberText, p50 } from './mcpreportpolicy.js';
import { hostPlatform, loadsOrNull, pairKey, readLogText, sortedBy, timestampMs } from './mcpreportseams.js';
import { nestedDeeperThan, PARSE_JSON_DEPTH } from './jsondepth.js';
import { pyStrip } from './memory/factfile.js';
import { discoverProjectStore } from './memory/layers.js';
import {
  cmpCodepoint,
  pyCwd,
  pyHome,
  pyIsDir,
  pyIsFile,
  pyJoin,
  pyParent,
  pyScandirNames,
  pySuffix,
  sortedPathNames,
} from './memory/pyfs.js';

/**
 * Overrides the platform default for the host-log root. The default is only KNOWN on macOS
 * (see `defaultHostLogRoot`), so this is what makes the analyst usable at all on Linux and
 * Windows — and what lets a test run against a fixture tree.
 */
export const HOST_LOG_ROOT_ENV = 'BANTAMKIT_HOST_LOG_ROOT';

/**
 * The ONLY directory name read under a slug directory. `mcp-logs-clickup` and sixteen
 * others sit beside it; globbing `mcp-logs-*` would read another program's log.
 */
export const HOST_LOG_DIRNAME = 'mcp-logs-bantamkit';

/**
 * How far outside the host's `[dispatch, completion]` interval an event's `ts` may fall and
 * still be a CANDIDATE. Not a tolerance for clock skew — both stamps come from one machine
 * clock — but for the lag between the component deciding and the host stamping the reply it
 * eventually read. Widening it produces MORE ambiguity, not more matches.
 */
export const DEFAULT_WINDOW_MS = 250;

/** Report format version. Bump when a section, a field or an order changes; both runtimes move together. */
export const REPORT_VERSION = 1;

/**
 * Outcomes worth asking "and then what?" about. An `escalate` that ended a session and an
 * `escalate` followed by nine more calls are different facts about the same word.
 */
export const FOLLOW_UP_OUTCOMES: readonly string[] = [
  'escalate',
  'raised',
  'refused-budget',
  'refused-validation',
  // J105, the workflow tools: a refusal (the old names answer it too), a job with an open question
  // for a person, and a `workflow_next` that started nothing.
  'error',
  'stopped',
  'waiting',
];

/**
 * EVERY `$` HERE IS SPELLED `\n?$`, AND THAT IS NOT DECORATION — EXCEPT `TOOL_TOKEN`.
 *
 * Python's `$` matches at the end of the string OR just before a newline that ends it;
 * JavaScript's `$` without the `m` flag matches only at the very end. The reference
 * therefore ACCEPTS `"memory_save\n"` as a tool token and `"...5ms\n"` as a completion,
 * and a port that anchored strictly would classify the same host line differently. `.` is
 * left alone: it excludes `\n` in both languages, which is what keeps a message with an
 * embedded newline out of the capture on both sides.
 *
 * `TOOL_TOKEN` is anchored strictly on purpose (register (nnnn), job67 J67-9): a tool name
 * with a trailing newline is not a tool name, and the status line already dropped it on this
 * side. The reference now spells it `\Z`, so both runtimes refuse `"memory_save\n"` as an
 * event-log `tool` (`tools/conformance/suites/mcpreport.mjs`, the `newline-tool` bed).
 *
 * The three call patterns, the error pattern and the stamp's live in `mcpreportseams.ts` (#316
 * G9, J97-3; the error pattern in `mcpreportpolicy.ts`): ASCII digits and JavaScript's `.` on both runtimes (M1, M3, ruled as Node on
 * 2026-12-10).
 */
const TOOL_TOKEN = /^[a-z0-9_]{1,64}$/;
const SESSION_TOKEN = /^[A-Za-z0-9-]{1,64}\n?$/;
const OUTCOME_TOKEN = /^[a-z-]{1,32}\n?$/;
/** Every code unit printable ASCII (0x20-0x7E), and nothing else: `escapeAscii`'s no-op. */
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * `2026-08-23T17:38:47.243Z` -> integer epoch milliseconds, or `null`.
 *
 * Hand-rolled rather than `Date.parse` for the reason the reference is hand-rolled rather
 * than `datetime.fromisoformat`: each stdlib accepts a DIFFERENT wider set (`+00:00`, no
 * `Z`, six fractional digits, `2026-08-23` alone), and this is a compared field. A parser
 * that accepted more would put records on the timeline the host never put there. One regex
 * that admits exactly the host's spelling is the same function on both sides. It is
 * `timestampMs` of `mcpreportseams.ts` (#316 G9, J97-3): ASCII digits on both runtimes (M1, ruled
 * as Node 2026-12-10), and the reference's integer arithmetic is the one it runs.
 *
 * The arithmetic is done in integers: no `Date` object is constructed on the way IN, so no
 * local time zone can reach the answer. `formatTimestamp` is the event log's, which is
 * `toISOString()` and is UTC by definition — the two are inverses over the range that
 * matters.
 */
export function parseTimestamp(text: string): number | null {
  return timestampMs(text);
}

/** The inverse, reusing the event log's formatter so one spelling exists in the repo. */
export { formatTimestamp };

// --------------------------------------------------------------------------- source A

/**
 * One classified host line. THERE IS NO FIELD HERE THAT CAN HOLD HOST TEXT.
 *
 * `kind` is a token from this module's vocabulary, `tool` passed `[a-z0-9_]{1,64}`,
 * `session` passed `[A-Za-z0-9-]{1,64}`, and the rest are integers. That is the whole leak
 * guard: not a filter applied on the way out, but an absence of anywhere to put it.
 */
export interface HostRecord {
  readonly tsMs: number;
  readonly session: string;
  readonly kind: 'call-start' | 'call-ok' | 'call-fail' | 'error' | 'other';
  readonly tool: string | null;
  readonly durationMs: number | null;
}

function clean(token: unknown, pattern: RegExp): string | null {
  if (typeof token !== 'string') return null;
  return pattern.test(token) ? token : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * One JSONL line -> a `HostRecord`, or `null` for anything unparseable.
 *
 * `null` covers a blank line, a truncated tail (the host is appending while this reads), a
 * record with no usable timestamp, and a record with no `debug` and no `error` string. All
 * of them are counted as `unclassified` by the caller and nothing else.
 */
export function parseHostLine(line: string): HostRecord | null {
  const text = pyStrip(line);
  if (text === '') return null;
  // #316 J103-AY (J103-AR M6): a line nested past `PARSE_JSON_DEPTH` is unparseable here, on both
  // runtimes; before, Node read to its stack (~1,600) and Python to CPython's (~9,990 on 3.12).
  if (nestedDeeperThan(text, PARSE_JSON_DEPTH)) return null;
  const record = loadsOrNull(text);
  if (!isRecord(record)) return null;
  const stamp = record['timestamp'];
  const tsMs = typeof stamp === 'string' ? parseTimestamp(stamp) : null;
  if (tsMs === null) return null;
  const session = clean(record['sessionId'], SESSION_TOKEN) ?? '-';

  const error = record['error'];
  if (typeof error === 'string') {
    return { tsMs, session, kind: 'error', tool: errorTool(error), durationMs: null };
  }

  const message = record['debug'];
  if (typeof message !== 'string') return null;
  const arm = callArm(message);
  if (arm === null) return { tsMs, session, kind: 'other', tool: null, durationMs: null };
  const tool = clean(arm[1], TOOL_TOKEN);
  if (arm[0] === 'call-start') {
    return { tsMs, session, kind: tool ? 'call-start' : 'other', tool, durationMs: null };
  }
  if (tool === null) return { tsMs, session, kind: 'other', tool: null, durationMs: null };
  // `callArm` has already turned the failure arm's SECONDS into milliseconds: that is the
  // host's spelling, not a bug in this parser (`failed after 0s` is what it writes).
  return { tsMs, session, kind: arm[0] === 'call-ok' ? 'call-ok' : 'call-fail', tool, durationMs: arm[2] };
}

/** A dispatch paired with its completion. Either end may be missing; say which. */
export interface HostCall {
  readonly tool: string;
  readonly session: string;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly ok: boolean | null;
  readonly durationMs: number | null;
}

/** The one timestamp the join hangs on when only one end was logged. */
export function anchorMs(call: HostCall): number {
  return call.startMs !== null ? call.startMs : (call.endMs ?? 0);
}

/**
 * `min()` / `max()` over a non-empty list, as a LOOP, and `list.extend` as a loop too.
 *
 * `Math.min(...values)` and `out.push(...lines)` spread a list into CALL ARGUMENTS, and V8
 * caps those at the stack. Measured 2026-10-14 (#130): one session of 130,000 calls — 32 MB
 * of host log, a legal busy day — ended `--mcp-report` with `RangeError: Maximum call stack
 * size exceeded` on this side where the reference answered the same log in 1.4 s. The host
 * log is UNBOUNDED by contract (`docs/mcpreport.md`: the host never rotates it), so nothing
 * derived from it — a session's anchors, a bucket's durations, one line per session — may be
 * spread into a call. `[...items]` in an array literal is iteration, not a call, and stays.
 */
function minOf(values: readonly number[]): number {
  let best = values[0]!;
  for (let i = 1; i < values.length; i += 1) if (values[i]! < best) best = values[i]!;
  return best;
}

function maxOf(values: readonly number[]): number {
  let best = values[0]!;
  for (let i = 1; i < values.length; i += 1) if (values[i]! > best) best = values[i]!;
  return best;
}

function extend(out: string[], lines: readonly string[]): void {
  for (const line of lines) out.push(line);
}

/**
 * The two input paths, spelled in ASCII.
 *
 * `docs/mcpreport.md` promises an ASCII report, and the two paths it echoes are the only
 * bytes in it that come from outside a closed vocabulary. Measured 2026-10-13 (#187): a root
 * named `แคช-😀` reached stdout verbatim. Every UTF-16 code unit outside printable ASCII
 * (0x20–0x7E) becomes `\uXXXX`, lowercase hex — one escape per code unit, so a character
 * outside the BMP is two — and nothing else is touched: a backslash stays a backslash, so a
 * Windows path reads as typed. The reference walks code points and splits astral ones into
 * surrogates by hand; the two spell the same bytes.
 */
export function escapeAscii(text: string): string {
  // A text with nothing to escape is its own spelling, found by one regex test instead of a
  // walk of its code units (J97-P: the walk was most of a small report's `render` in the
  // generated Python). `+ ''` hands back a plain string, as the walk built one.
  if (typeof text === 'string' && PRINTABLE_ASCII.test(text)) return text + '';
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0x20 && unit <= 0x7e) out += text[i];
    else out += `\\u${unit.toString(16).padStart(4, '0')}`;
  }
  return out;
}

export interface PairedCalls {
  readonly calls: HostCall[];
  readonly incomplete: number;
  readonly orphanCompletions: number;
}

/** Dispatches waiting for their completion, in file order, and the next one to hand out. */
interface PendingQueue {
  readonly items: HostRecord[];
  head: number;
}

function recordOrder(record: HostRecord): (number | string)[] {
  return [record.tsMs, record.session, record.kind];
}

function callOrder(call: HostCall): (number | string)[] {
  return [anchorMs(call), call.session, call.tool];
}

/**
 * Dispatches to completions, FIFO within one `(session, tool)`.
 *
 * FIFO and not nearest-time, because within one session and one tool the host's own file
 * order IS the dispatch order — it is one writer appending. Across sessions or across tools
 * no order is assumed, which is why the queue key carries both.
 *
 * Returns the calls plus two honesty counters: dispatches that never completed (the process
 * was killed, or the file was rotated mid-call) and completions with no dispatch in view
 * (the dispatch is in an earlier file that was rotated away).
 */
export function pairCalls(records: readonly HostRecord[]): PairedCalls {
  // A queue is its records and the index of the next one to hand out (`shift` without the
  // copy). The key is `pairKey`'s: one per `(session, tool)`.
  const pending = new Map<unknown, PendingQueue>();
  const calls: HostCall[] = [];
  let orphanCompletions = 0;
  for (const record of sortedBy(records, recordOrder)) {
    // Each field is read once, in the order the checks below first need it (J97-P: a read
    // of a record's field is a call in the generated Python).
    const tool = record.tool;
    if (tool === null) continue;
    const session = record.session;
    const key = pairKey(session, tool);
    const kind = record.kind;
    if (kind === 'call-start') {
      const queue = pending.get(key);
      if (queue === undefined) pending.set(key, { items: [record], head: 0 });
      else queue.items.push(record);
    } else if (kind === 'call-ok' || kind === 'call-fail') {
      const queue = pending.get(key);
      let start: HostRecord | null = null;
      if (queue !== undefined) {
        const head = queue.head;
        const items = queue.items;
        if (head < items.length) {
          start = items[head]!;
          queue.head = head + 1;
        }
      }
      if (start === null) orphanCompletions += 1;
      calls.push({
        tool,
        session,
        startMs: start ? start.tsMs : null,
        endMs: record.tsMs,
        ok: kind === 'call-ok',
        durationMs: record.durationMs,
      });
    }
  }
  let incomplete = 0;
  for (const queue of pending.values()) {
    for (let i = queue.head; i < queue.items.length; i += 1) {
      const start = queue.items[i]!;
      incomplete += 1;
      calls.push({
        tool: start.tool ?? '',
        session: start.session,
        startMs: start.tsMs,
        endMs: null,
        ok: null,
        durationMs: null,
      });
    }
  }
  return {
    calls: sortedBy(calls, callOrder),
    incomplete,
    orphanCompletions,
  };
}

/** What source A yielded, including the reason it yielded nothing. */
export interface HostScan {
  readonly root: string | null;
  readonly missing: null | 'not-found' | 'unknown-platform';
  readonly platform: string;
  readonly dirs: number;
  readonly files: number;
  readonly records: number;
  readonly lifecycle: number;
  readonly unclassified: number;
  readonly errors: number;
  readonly errorsWithTool: number;
  readonly calls: HostCall[];
  readonly incomplete: number;
  readonly orphanCompletions: number;
}

/**
 * `~/Library/Caches/claude-cli-nodejs` — ON macOS, AND NOWHERE ELSE.
 *
 * Where Claude Code writes this on Linux and on Windows has NOT been measured, and a guess
 * dressed as a default would produce an empty report that reads like "nothing happened". So
 * off darwin this returns `null`, the report says which platform it is on and names
 * `BANTAMKIT_HOST_LOG_ROOT`, and source B is reported alone. `CLAUDE.md`'s parity rule is
 * satisfied by the analyst RUNNING on Windows and saying what it cannot see, not by
 * pretending it looked. Lifting the limitation is a MEASUREMENT, not a code change.
 */
export function defaultHostLogRoot(platform: string, home: string): string | null {
  if (platform !== 'darwin') return null;
  return pyJoin(home, 'Library', 'Caches', 'claude-cli-nodejs');
}

/**
 * The override, else the platform's default. `home` is asked for only when the default is: an
 * override is the whole answer, whatever the home directory is.
 */
export function resolveHostLogRoot(
  env: Readonly<Record<string, string | undefined>>,
  platform?: string,
  home?: string,
): string | null {
  const override = pyStrip(env[HOST_LOG_ROOT_ENV] ?? '');
  if (override !== '') return pyJoin(override);
  return defaultHostLogRoot(platform ?? hostPlatform(), home ?? pyHome());
}

/**
 * Every `<root>/*​/mcp-logs-bantamkit/*.jsonl`, sorted, and NOTHING else.
 *
 * The slug directories are listed and each is asked for `mcp-logs-bantamkit` BY NAME. No
 * `mcp-logs-*` pattern is ever built, so a sibling server's directory cannot be reached by
 * this function even by accident — `mcp-logs-clickup` is right there.
 */
export function hostLogFiles(root: string): string[] {
  const found: string[] = [];
  let slugs: string[];
  try {
    slugs = sortedPathNames(pyScandirNames(root));
  } catch {
    return found;
  }
  for (const slug of slugs) {
    const ours = pyJoin(root, slug, HOST_LOG_DIRNAME);
    if (!pyIsDir(ours)) continue;
    try {
      const names = pyScandirNames(ours).filter(
        (name) => pySuffix(name) === '.jsonl' && pyIsFile(pyJoin(ours, name)),
      );
      for (const name of sortedPathNames(names)) found.push(pyJoin(ours, name));
    } catch {
      continue;
    }
  }
  return found;
}

/** A scan that read nothing, and why. */
function emptyScan(
  root: string | null,
  missing: 'not-found' | 'unknown-platform',
  platform: string,
): HostScan {
  return {
    root,
    missing,
    platform,
    dirs: 0,
    files: 0,
    records: 0,
    lifecycle: 0,
    unclassified: 0,
    errors: 0,
    errorsWithTool: 0,
    calls: [],
    incomplete: 0,
    orphanCompletions: 0,
  };
}

/**
 * `platform` is carried into the scan, not read at render time, so an injected platform
 * reaches the "unknown on this platform" line and a test can see it.
 */
export function scanHostLog(root: string | null, platform?: string): HostScan {
  const plat = platform ?? hostPlatform();
  if (root === null) return emptyScan(null, 'unknown-platform', plat);
  if (!pyIsDir(root)) return emptyScan(root, 'not-found', plat);
  const files = hostLogFiles(root);
  const parents = new Set<string>();
  for (const path of files) parents.add(pyParent(path));
  const dirs = parents.size;
  const records: HostRecord[] = [];
  let total = 0;
  let lifecycle = 0;
  let unclassified = 0;
  let errors = 0;
  let errorsWithTool = 0;
  for (const path of files) {
    const text = readLogText(path);
    if (text === null) continue;
    for (const line of text.split('\n')) {
      if (pyStrip(line) === '') continue;
      total += 1;
      const parsed = parseHostLine(line);
      if (parsed === null) {
        unclassified += 1;
        continue;
      }
      if (parsed.kind === 'error') {
        errors += 1;
        if (parsed.tool !== null) errorsWithTool += 1;
        continue;
      }
      if (parsed.kind === 'other') {
        // A connection open, a SIGINT, a capability dump. Counted so the record total adds
        // up, and separated from `unclassified` so a parser that stopped recognising tool
        // calls cannot hide inside "lifecycle noise".
        lifecycle += 1;
        continue;
      }
      records.push(parsed);
    }
  }
  const paired = pairCalls(records);
  return {
    root,
    missing: null,
    platform: plat,
    dirs,
    files: files.length,
    records: total,
    lifecycle,
    unclassified,
    errors,
    errorsWithTool,
    calls: paired.calls,
    incomplete: paired.incomplete,
    orphanCompletions: paired.orphanCompletions,
  };
}

// --------------------------------------------------------------------------- source B

export interface Event {
  readonly tsMs: number;
  readonly tool: string;
  readonly outcome: string;
}

function eventOrder(event: Event): (number | string)[] {
  return [event.tsMs, event.tool, event.outcome];
}

export interface EventScan {
  readonly path: string | null;
  readonly missing: null | 'not-found' | 'off';
  readonly records: number;
  readonly unreadable: number;
  readonly events: Event[];
}

/** One `docs/eventlog.md` record. Wrong shape or wrong `ts` -> `null`. */
export function parseEventLine(line: string): Event | null {
  const text = pyStrip(line);
  if (text === '') return null;
  // Past `PARSE_JSON_DEPTH`, unparseable (#316 J103-AY, `parseHostLine`).
  if (nestedDeeperThan(text, PARSE_JSON_DEPTH)) return null;
  const record = loadsOrNull(text);
  if (!isRecord(record)) return null;
  const tool = clean(record['tool'], TOOL_TOKEN);
  const outcome = record['outcome'];
  const stamp = record['ts'];
  if (tool === null || typeof outcome !== 'string' || typeof stamp !== 'string') return null;
  if (!OUTCOME_TOKEN.test(outcome)) return null;
  const tsMs = parseTimestamp(stamp);
  return tsMs === null ? null : { tsMs, tool, outcome };
}

/**
 * Reads the live file AND the one rotated generation, because the rotation rule keeps
 * `<path>.1` and a report that ignored it would lose the older half of a session.
 */
export function scanEventLog(path: string | null): EventScan {
  if (path === null) return { path: null, missing: 'off', records: 0, unreadable: 0, events: [] };
  const parts = [`${path}.1`, path];
  if (!pyIsFile(parts[0]!) && !pyIsFile(parts[1]!)) {
    return { path, missing: 'not-found', records: 0, unreadable: 0, events: [] };
  }
  const events: Event[] = [];
  let total = 0;
  let unreadable = 0;
  for (const part of parts) {
    const text = readLogText(part);
    if (text === null) continue;
    for (const line of text.split('\n')) {
      if (pyStrip(line) === '') continue;
      total += 1;
      const parsed = parseEventLine(line);
      if (parsed === null) unreadable += 1;
      else events.push(parsed);
    }
  }
  return {
    path,
    missing: null,
    records: total,
    unreadable,
    events: sortedBy(events, eventOrder),
  };
}

// ------------------------------------------------------------------------------ join

/**
 * The whole result of the join, uncertainty first.
 *
 * `matched` holds only MUTUALLY UNIQUE pairs. `ambiguousGroups` holds the size of every
 * component that was not one-to-one, as `[events, calls]`. Nothing is dropped: every event
 * lands in exactly one of matched / ambiguous / unmatched, and so does every call.
 */
export interface Join {
  readonly windowMs: number;
  readonly matched: [Event, HostCall][];
  readonly ambiguousGroups: [number, number][];
  readonly ambiguousEvents: number;
  readonly ambiguousCalls: number;
  readonly unmatchedEvents: Event[];
  readonly unmatchedCalls: HostCall[];
}

function groupOrder(group: [number, number]): (number | string)[] {
  return [group[0], group[1]];
}

/** Below this many `(event, call)` pairs of one tool, `allCandidates` asks every pair. */
const DIRECT_PAIRS = 4096;

/**
 * One tool's candidates by a sweep (`allCandidates`): its calls ordered by `lo` (then index), and
 * `reach[k]` the largest `hi` among the first `k + 1`; a call that contains `ts` sits at or after
 * the first position whose `reach >= ts`, and before the first whose `lo > ts`. The events are
 * visited by `ts` (then index), so both positions only move forward, and every call between them
 * is asked the same `lo <= ts && ts <= hi`.
 */
function sweepTool(
  events: readonly Event[],
  toolEvents: readonly number[],
  toolCalls: readonly number[],
  lows: readonly number[],
  highs: readonly number[],
  edges: number[][],
): void {
  const byLow: [number, number][] = [];
  for (const ci of toolCalls) byLow.push([lows[ci]!, ci]);
  const order: number[] = [];
  for (const pair of sortedBy(byLow, groupOrder)) order.push(pair[1]);
  const lo: number[] = [];
  const hi: number[] = [];
  const reach: number[] = [];
  let most = 0;
  for (let k = 0; k < order.length; k += 1) {
    const ci = order[k]!;
    lo.push(lows[ci]!);
    hi.push(highs[ci]!);
    if (k === 0 || highs[ci]! > most) most = highs[ci]!;
    reach.push(most);
  }
  const byStamp: [number, number][] = [];
  for (const ei of toolEvents) byStamp.push([events[ei]!.tsMs, ei]);
  const count = order.length;
  let first = 0;
  let end = 0;
  for (const visit of sortedBy(byStamp, groupOrder)) {
    const ts = visit[0];
    const ei = visit[1];
    while (first < count && reach[first]! < ts) first += 1;
    while (end < count && lo[end]! <= ts) end += 1;
    const found: number[] = [];
    for (let k = first; k < end; k += 1) {
      if (lo[k]! <= ts && ts <= hi[k]!) found.push(order[k]!);
    }
    if (found.length > 1) found.sort((x, y) => x - y);
    edges[ei] = found;
  }
}

/**
 * Every event's candidate calls, `edges[ei]` ascending (#316 G9, J97-3: the scan over every call
 * for every event was the report's whole cost on a busy day, 25 million visits for 5,000 calls
 * and 5,000 events, in both runtimes).
 *
 * The answer is the one the full scan gave: call `ci` is a candidate of event `ei` when the tools
 * are equal and `lo <= ts && ts <= hi`, with `lo` / `hi` exactly the bounds that scan computed
 * (`minOf(ends) - windowMs`, `maxOf(ends) + windowMs`), now once per call rather than once per
 * pair. What changed is only which pairs are ASKED. A call with no end, or whose `lo > hi`, can
 * contain no event and is never asked, nor is a call of a tool no event names. A tool with at
 * most `DIRECT_PAIRS` pairs left asks them all; a busier one is swept (`sweepTool`). An event
 * whose `ts` is not a number it can be ordered by (`NaN`) is contained by nothing, and is not
 * visited.
 */
function allCandidates(
  events: readonly Event[],
  calls: readonly HostCall[],
  windowMs: number,
): number[][] {
  const edges: number[][] = [];
  const eventsByTool = new Map<string, number[]>();
  for (let ei = 0; ei < events.length; ei += 1) {
    edges.push([]);
    const event = events[ei]!;
    const ts = event.tsMs;
    if (ts !== ts) continue;
    const tool = event.tool;
    const bucket = eventsByTool.get(tool);
    if (bucket === undefined) eventsByTool.set(tool, [ei]);
    else bucket.push(ei);
  }
  const lows: number[] = [];
  const highs: number[] = [];
  const callsByTool = new Map<string, number[]>();
  for (let ci = 0; ci < calls.length; ci += 1) {
    const call = calls[ci]!;
    const start = call.startMs;
    const end = call.endMs;
    let lo = 0;
    let hi = 0;
    let usable = false;
    if (start !== null && end !== null) {
      // `minOf` / `maxOf` of `[startMs, endMs]`: the first, unless the second is beyond it.
      lo = (end < start ? end : start) - windowMs;
      hi = (end > start ? end : start) + windowMs;
      usable = lo <= hi;
    } else if (start !== null) {
      lo = start - windowMs;
      hi = start + windowMs;
      usable = lo <= hi;
    } else if (end !== null) {
      lo = end - windowMs;
      hi = end + windowMs;
      usable = lo <= hi;
    }
    lows.push(lo);
    highs.push(hi);
    const tool = call.tool;
    if (!usable || !eventsByTool.has(tool)) continue;
    const bucket = callsByTool.get(tool);
    if (bucket === undefined) callsByTool.set(tool, [ci]);
    else bucket.push(ci);
  }
  for (const entry of callsByTool.entries()) {
    const toolCalls = entry[1];
    const toolEvents = eventsByTool.get(entry[0])!;
    if (toolCalls.length * toolEvents.length <= DIRECT_PAIRS) {
      // Few enough pairs to ask them all: the calls in index order, so ascending as they come.
      for (const ei of toolEvents) {
        const ts = events[ei]!.tsMs;
        const found: number[] = [];
        for (const ci of toolCalls) {
          if (lows[ci]! <= ts && ts <= highs[ci]!) found.push(ci);
        }
        edges[ei] = found;
      }
    } else {
      sweepTool(events, toolEvents, toolCalls, lows, highs, edges);
    }
  }
  return edges;
}

function matchedOrder(pair: [Event, HostCall]): (number | string)[] {
  return eventOrder(pair[0]);
}

/**
 * Mutual uniqueness or nothing.
 *
 * A greedy nearest-time pass would produce a bigger `matched` number and a report that lies
 * about which session an outcome belongs to. The component rule cannot: an event whose
 * candidate call is also some other event's candidate is not paired with it, and both land
 * in one ambiguous group whose sizes are printed. The traversal is ITERATIVE — a busy day
 * is thousands of calls and a recursive flood fill would blow the stack on the one input
 * that matters.
 */
export function join(
  events: readonly Event[],
  calls: readonly HostCall[],
  windowMs: number,
): Join {
  const matched: [Event, HostCall][] = [];
  const ambiguousGroups: [number, number][] = [];
  const unmatchedEvents: Event[] = [];
  const unmatchedCalls: HostCall[] = [];
  let ambiguousEvents = 0;
  let ambiguousCalls = 0;

  const edges = allCandidates(events, calls, windowMs);
  const callEdges = new Map<number, number[]>();
  for (let ei = 0; ei < edges.length; ei += 1) {
    for (const ci of edges[ei]!) {
      const bucket = callEdges.get(ci);
      if (bucket === undefined) callEdges.set(ci, [ei]);
      else bucket.push(ei);
    }
  }

  const seenEvents = new Set<number>();
  const seenCalls = new Set<number>();
  const groups: [number[], number[]][] = [];
  for (let start = 0; start < events.length; start += 1) {
    if (seenEvents.has(start)) continue;
    const stack: ['e' | 'c', number][] = [['e', start]];
    seenEvents.add(start);
    const groupEvents: number[] = [];
    const groupCalls: number[] = [];
    while (stack.length > 0) {
      const [side, index] = stack.pop()!;
      if (side === 'e') {
        groupEvents.push(index);
        for (const ci of edges[index]!) {
          if (!seenCalls.has(ci)) {
            seenCalls.add(ci);
            stack.push(['c', ci]);
          }
        }
      } else {
        groupCalls.push(index);
        for (const ei of callEdges.get(index) ?? []) {
          if (!seenEvents.has(ei)) {
            seenEvents.add(ei);
            stack.push(['e', ei]);
          }
        }
      }
    }
    // A list of one or none is already in order, and `sort` hands back the list it sorted
    // (J97-P: the comparator's sort is a call per group in the generated Python).
    if (groupEvents.length > 1) groupEvents.sort((a, b) => a - b);
    if (groupCalls.length > 1) groupCalls.sort((a, b) => a - b);
    groups.push([groupEvents, groupCalls]);
  }

  for (const [groupEvents, groupCalls] of groups) {
    if (groupEvents.length === 1 && groupCalls.length === 1) {
      matched.push([events[groupEvents[0]!]!, calls[groupCalls[0]!]!]);
    } else if (groupEvents.length === 1 && groupCalls.length === 0) {
      unmatchedEvents.push(events[groupEvents[0]!]!);
    } else {
      ambiguousGroups.push([groupEvents.length, groupCalls.length]);
      ambiguousEvents += groupEvents.length;
      ambiguousCalls += groupCalls.length;
    }
  }
  for (let ci = 0; ci < calls.length; ci += 1) {
    if (!seenCalls.has(ci)) unmatchedCalls.push(calls[ci]!);
  }
  return {
    windowMs,
    matched: sortedBy(matched, matchedOrder),
    ambiguousGroups: sortedBy(ambiguousGroups, groupOrder),
    ambiguousEvents,
    ambiguousCalls,
    unmatchedEvents,
    unmatchedCalls,
  };
}

// ---------------------------------------------------------------------------- report

/**
 * The LOWER median (`p50`) and the durations line's three numbers (`durationText`) live in
 * `mcpreportpolicy.ts` (#316 G9, J97-3): a duration is whatever integer the host wrote, and above
 * 2^53 both runtimes order and print it exactly (M4, ruled as Python 2026-12-10; Node carries a
 * `BigInt` there).
 */
export { p50 };

function linesOrNone(lines: readonly string[]): readonly string[] {
  return lines.length > 0 ? lines : ['(none)'];
}

/** One `(tool, outcome)`'s durations, in the order its matched pairs were met. */
interface DurationBucket {
  readonly tool: string;
  readonly outcome: string;
  readonly durations: number[];
}

function bucketOrder(bucket: DurationBucket): (number | string)[] {
  return [bucket.tool, bucket.outcome];
}

/** One session's calls, in `host.calls` order, and each one's anchor. */
interface SessionCalls {
  readonly name: string;
  readonly calls: HostCall[];
  readonly anchors: number[];
}

function sessionOrder(session: SessionCalls): (number | string)[] {
  return [minOf(session.anchors), session.name];
}

/** The report, as the bytes `docs/mcpreport.md` specifies. No clock is read here. */
export function render(host: HostScan, events: EventScan, joined: Join): string {
  const out: string[] = [`bantamkit mcp report v${REPORT_VERSION}`, '', '[sources]'];

  if (host.missing === 'unknown-platform') {
    out.push(
      `host-log-root: unknown on this platform (${host.platform}); set ${HOST_LOG_ROOT_ENV}`,
    );
  } else if (host.missing === 'not-found') {
    out.push(`host-log-root: not found at ${escapeAscii(host.root ?? '')}`);
  } else {
    out.push(`host-log-root: ${escapeAscii(host.root ?? '')}`);
  }
  out.push(
    `host-log-dirs: ${host.dirs}`,
    `host-log-files: ${host.files}`,
    `host-records: ${host.records}`,
    `host-records-lifecycle: ${host.lifecycle}`,
    `host-records-unclassified: ${host.unclassified}`,
    `host-error-records: ${host.errors}`,
    `host-calls: ${host.calls.length}`,
    `host-calls-incomplete: ${host.incomplete}`,
    `host-calls-orphan-completion: ${host.orphanCompletions}`,
  );
  if (events.missing === 'off') out.push('event-log: off (BANTAMKIT_EVENT_LOG unset or off)');
  else if (events.missing === 'not-found') {
    out.push(`event-log: not found at ${escapeAscii(events.path ?? '')}`);
  } else out.push(`event-log: ${escapeAscii(events.path ?? '')}`);
  out.push(
    `event-records: ${events.records}`,
    `event-records-unreadable: ${events.unreadable}`,
    '',
    '[join]',
    'method: (ts, tool) interval containment, mutually unique only',
    'APPROXIMATE: the host stamps the dispatch, bantamkit stamps the decision,' +
      ' and under concurrency the two files can disagree about order. (ts, tool)' +
      ' is EVIDENCE, NOT A KEY.',
    `window-ms: ${numberText(joined.windowMs)}`,
    `matched-pairs: ${joined.matched.length}`,
    `ambiguous-groups: ${joined.ambiguousGroups.length}`,
    `ambiguous-events: ${joined.ambiguousEvents}`,
    `ambiguous-calls: ${joined.ambiguousCalls}`,
    `unmatched-events: ${joined.unmatchedEvents.length}`,
    `unmatched-calls: ${joined.unmatchedCalls.length}`,
    `attributed-events: ${joined.matched.length} of ${events.events.length}`,
  );
  const groupLines: string[] = [];
  for (const group of joined.ambiguousGroups) {
    groupLines.push(`ambiguous-group: events=${group[0]} calls=${group[1]}`);
  }
  extend(out, linesOrNone(groupLines));

  // --- durations: the number NEITHER file holds. `ms` is source A, `outcome` is B.
  const buckets = new Map<unknown, DurationBucket>();
  for (const pair of joined.matched) {
    const event = pair[0];
    const call = pair[1];
    if (call.durationMs === null) continue;
    const key = pairKey(event.tool, event.outcome);
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, { tool: event.tool, outcome: event.outcome, durations: [call.durationMs] });
    } else {
      bucket.durations.push(call.durationMs);
    }
  }
  out.push('', '[durations]', 'matched pairs only; ms from the host, outcome from bantamkit');
  const durationLines: string[] = [];
  for (const bucket of sortedBy([...buckets.values()], bucketOrder)) {
    const durations = bucket.durations;
    durationLines.push(`${bucket.tool} ${bucket.outcome} n=${durations.length} ${durationText(durations)}`);
  }
  extend(out, linesOrNone(durationLines));

  // --- sessions: the only place a sessionId exists, plus what B could attach to it.
  const perSession = new Map<string, HostCall[]>();
  for (const call of host.calls) {
    const session = call.session; // read once (J97-P)
    const bucket = perSession.get(session);
    if (bucket === undefined) perSession.set(session, [call]);
    else bucket.push(call);
  }
  const attributed = new Map<string, number>();
  for (const pair of joined.matched) {
    const session = pair[1].session;
    attributed.set(session, (attributed.get(session) ?? 0) + 1);
  }
  const sessions: SessionCalls[] = [];
  for (const entry of perSession.entries()) {
    const anchors: number[] = [];
    for (const call of entry[1]) anchors.push(anchorMs(call));
    sessions.push({ name: entry[0], calls: entry[1], anchors });
  }
  out.push('', '[sessions]');
  const sessionLines: string[] = [];
  for (const session of sortedBy(sessions, sessionOrder)) {
    const calls = session.calls;
    const toolSet = new Set<string>();
    let ok = 0;
    let fail = 0;
    let incomplete = 0;
    for (const call of calls) {
      toolSet.add(call.tool);
      const answered = call.ok; // read once (J97-P)
      if (answered === true) ok += 1;
      else if (answered === false) fail += 1;
      else if (answered === null) incomplete += 1;
    }
    const tools = [...toolSet].sort(cmpCodepoint);
    sessionLines.push(
      `${session.name} calls=${calls.length}` +
        ` ok=${ok}` +
        ` fail=${fail}` +
        ` incomplete=${incomplete}` +
        ` first=${formatTimestamp(minOf(session.anchors))}` +
        ` last=${formatTimestamp(maxOf(session.anchors))}` +
        ` attributed=${attributed.get(session.name) ?? 0}` +
        ` tools=${tools.join(',')}`,
    );
  }
  extend(out, linesOrNone(sessionLines));

  // --- and then what? An `escalate` that ended a session is not an `escalate` that was
  //     retried, and only the pair can tell them apart.
  out.push('', '[after-outcome]', `matched pairs only; ${FOLLOW_UP_OUTCOMES.join(',')}`);
  const follow: string[] = [];
  for (const pair of joined.matched) {
    const event = pair[0];
    const call = pair[1];
    if (!FOLLOW_UP_OUTCOMES.includes(event.outcome)) continue;
    const at = anchorMs(call);
    let later = 0;
    let laterSameTool = 0;
    for (const c of perSession.get(call.session) ?? []) {
      const anchor = anchorMs(c);
      if (anchor > at || (anchor === at && c !== call)) {
        later += 1;
        if (c.tool === event.tool) laterSameTool += 1;
      }
    }
    follow.push(
      `${event.tool} ${event.outcome} at=${formatTimestamp(event.tsMs)}` +
        ` session=${call.session} later-calls=${later}` +
        ` later-same-tool=${laterSameTool}`,
    );
  }
  extend(out, linesOrNone(follow));

  // --- the host's errors, counted and never quoted.
  out.push(
    '',
    '[host-errors]',
    `records=${host.errors} with-tool=${host.errorsWithTool}` +
      ` without-tool=${host.errors - host.errorsWithTool}`,
    'text withheld by design: the host log has been measured to persist argument' +
      ' values inside exception text',
  );

  out.push(
    '',
    '[limits]',
    '- the join is a heuristic; only mutually unique candidates are paired, and' +
      ' everything else is counted above rather than guessed',
    '- durations and sessions are reported for matched pairs only; unmatched and' +
      ' ambiguous events have no session',
    '- the host log is read-only here: nothing under its root is written, created,' +
      ` rotated or pruned, and only ${HOST_LOG_DIRNAME} directories are read`,
    '- the host-log location is measured on macOS only; elsewhere set' +
      ` ${HOST_LOG_ROOT_ENV}`,
    '',
  );
  return out.join('\n');
}

export interface ReportOptions {
  readonly windowMs?: number;
  readonly platform?: string;
  readonly home?: string;
}

export function buildReport(
  env: Readonly<Record<string, string | undefined>>,
  eventLogPath: string | null,
  options: ReportOptions = {},
): string {
  const platform = options.platform ?? hostPlatform();
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const root = resolveHostLogRoot(env, platform, options.home);
  const host = scanHostLog(root, platform);
  const events = scanEventLog(eventLogPath);
  const { events: list } = events;
  return render(host, events, join(list, host.calls, windowMs));
}

/**
 * Where source B would be for THIS invocation, resolved exactly as the server resolves it.
 *
 * ONE VOCABULARY FOR `BANTAMKIT_EVENT_LOG`, NOT TWO: `eventlog.resolvePath` decides
 * off / default / literal, and this only supplies the store root it needs. The root comes
 * from `--store` when given and otherwise from `discoverProjectStore`, which walks up and
 * DESIGNATES without creating anything — so asking for a report never brings a store into
 * existence.
 *
 * A pinned `BANTAMKIT_MEMORY_DIR` that does not exist makes the walk throw. That is a real
 * answer, not a crash to hide: the report then names the path the walk would have
 * designated, and the `not found at` line says the rest.
 *
 * `pyJoin` on the way out because the reference returns a `Path` and prints `str(Path)`,
 * which collapses `//` and `./` in a literal the operator typed. The file identity does not
 * move; the printed line does, and the line is compared byte for byte.
 */
export function resolveEventLogPath(
  env: Readonly<Record<string, string | undefined>>,
  store?: string | null,
  start?: string | null,
): string | null {
  let root: string;
  if (store) {
    root = store;
  } else {
    try {
      root = discoverProjectStore(start);
    } catch {
      root = pyJoin(start ? start : pyCwd(), '.bantamkit', 'memory');
    }
  }
  const path = resolvePath(root, env['BANTAMKIT_EVENT_LOG']);
  return path === null ? null : pyJoin(path);
}
