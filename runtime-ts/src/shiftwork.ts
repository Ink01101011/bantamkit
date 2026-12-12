/**
 * Shift-work checkpoint operations — a port of `runtime-py/src/bantamkit/shiftwork.py`,
 * statement for statement.
 *
 * The control flow is 78 executable statements and none of it is hard. The risk is
 * entirely in how the two runtimes SERIALIZE, and the checkpoint bantamkit's own jobs are
 * run from is one of the files at stake. Three artefacts leave this module and only one of
 * them is ever read back:
 *
 *   * the rewritten checkpoint — `json.dumps(document, indent=2) + "\n"`, `.tmp` then
 *     `replace()`;
 *   * the `.log.jsonl` line — `json.dumps(record, sort_keys=True) + "\n"`, append mode,
 *     read back by exactly ONE thing since job50/F6 — `briefed()`, which looks at the `unit`
 *     and `event` keys and nothing else — so a wrong line is still never noticed by the
 *     code that wrote it;
 *   * the returned dict, which the MCP surface hands straight to the model.
 *
 * THE ensure_ascii RULING. `json.dumps` defaults to `ensure_ascii=True` and
 * `JSON.stringify` has no such mode. Node must reproduce Python's escaping, not the other
 * way round: the reference implementation is the one that has already written every
 * checkpoint on disk (measured — `.shiftwork/job38-npx-public-install/checkpoint.json`
 * carries 1 `เ` run and 16 `—`, and not one raw non-ASCII byte), and a Node
 * clock_out that emitted raw UTF-8 would rewrite all 29 KB of it on its first successful
 * call. Nothing would error: the file still parses to the same strings. It would just stop
 * being diffable against the Python server's output, silently, from then on. So the escape
 * is the contract, and `pyjson.dumpJson` is where it lives — with the other three rules
 * (separators, codepoint `sort_keys`, `5.0` stays a float) that a `JSON.stringify` would
 * also have got wrong.
 *
 * WHY THE DOCUMENT IS A `PyValue` AND NOT A PLAIN OBJECT. `1` and `1.0` are one type in JS.
 * A checkpoint or an accounting record that came off the wire holding `5.0` has to leave
 * holding `5.0`, and an integer past 2^53 has to survive; both need the tagged model
 * `pyjson.ts` already carries. The three entry points therefore return `PyValue`, and the
 * MCP layer converts with `pyjson.toJs` at the last moment.
 *
 * THE AS-2 REFUSAL IS A SENTENCE, AND THE SENTENCE IS THE PORT. `clockOut` refuses an
 * accounting entry naming a model the unit's role is not allowed (`job.roles`, J46-7). The
 * rule is four lines of comparison and none of the risk is in them: it is in the two
 * refusal strings, which exist once per runtime and are copied, so the differential half of
 * the harness compares Node to Python and cannot see a change made to both. They are
 * therefore pinned as per-side literals in each runtime's own tests. The check runs at
 * validation time — after the cursor check, before the first mutation, and so before the
 * log-then-commit pair below — because a refusal taken after the append would leave an
 * orphan accounting line claiming a model that was rejected. J47-5: a role the map DOES
 * name whose value is not a list of model identifiers is refused there too — an unreadable
 * declaration allows no model, and the refusal is the same structured one, taken in the
 * same place. That makes three refusal strings, not two, and the third is likewise a
 * per-side literal.
 *
 * WHAT IS NOT PORTED, DELIBERATELY. Log-then-commit ordering is preserved exactly: the
 * accounting line is appended BEFORE the atomic rename, so a partial failure can lose the
 * commit but never the accounting — and since job65 (#162) the orphan line is followed by an
 * `{"event": "uncommitted"}` marker so `briefed` hands the brief back and the retry lands;
 * since job65 (#117) a caller line that sets one of `RESERVED_LEDGER_KEYS` is refused before
 * anything is written; and since job65 (#164) `clockIn()` with no `unitId` applies the same
 * readiness test as `clockIn(unitId)`. "There is no lock" used to open this paragraph, with the
 * reason that the MCP topology has one orchestrator by construction; job60's waves made that
 * false and job65 (#116) measured it — two clock-outs of DIFFERENT units at one instant lost
 * 10 of 20 `ok` answers in 10 trials, on each runtime and across them. Both runtimes now take
 * `<checkpoint>.lock` around the whole read-modify-write (see `acquireLock`), the same
 * O_EXCL protocol on both sides because the two share one checkpoint on disk.
 *
 * `depends_on` USED TO BE LISTED ABOVE, AND NO LONGER BELONGS THERE. `planBatches` below
 * READS `depends_on` and answers the batch view, so the module no longer ignores the field;
 * what still ignores it is CURSOR ADVANCE, which stays v1-linear (the Python module's own
 * ruling) — it moves to the first non-terminal unit in `plan.units` order, and a non-linear
 * plan still needs a planner unit to reorder `plan.units` first. The batch view is read-only
 * and moves nothing.
 *
 * AMENDED 2026-09-20 (job60). The paragraph above stands as the history and is now FALSE as a
 * description of this code: cursor advance no longer ignores `depends_on`. A read-only surface
 * answering from the graph beside a dispatch surface answering from a single pointer is two
 * answers to one question, and they were MEASURED disagreeing two ways — a two-wide `ready`
 * the driver gives no way to spend, and a cursor landing on a unit whose `depends_on` has not
 * run. `docs/superpowers/specs/2026-09-20-clock-in-unit-id-design.md` is the other half of the
 * 2026-09-18 design, not a repair of it. Three changes, all below: `clockIn` takes an optional
 * `unitId` and briefs it IF the graph says it is ready; `clockOut` accepts the cursor unit OR
 * one it briefed, keeping its existing refusal sentence; and cursor advance is `ready[0]`,
 * falling back to `plan.units` order only for a graph that cannot batch at all. There is ONE
 * loop over `depends_on` in this module (`batchView`) and three callers, because a second one
 * is precisely how the two surfaces came to disagree.
 */
import { AssetNotFound, loadSchema, loadToolAsset } from './assets.js';
import { schemaError } from './contract.js';
import { PyBuiltinValueError } from './contractseams.js';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import {
  pyAppendText,
  pyExists,
  pyJoin,
  PyOSError,
  pyOSErrorAt,
  pyOSErrorText,
  pyReadBytesEqual,
  pyReplace,
  pyResolveTarget,
  pyStatIsFile,
  pyUnlink,
  pyReadText,
  PyUnicodeDecodeError,
  pyLexists,
  pyMkdirParents,
  pyParent,
  pyFsyncDir,
  pyIsDir,
  pyWriteExclusiveSynced,
} from './memory/pyfs.js';
import { nestedDeeperThan, nestedTooDeeply, PARSE_JSON_DEPTH } from './jsondepth.js';
import { dumpJson, fromJs, parseJsonHostDepth, PyJSONDecodeError, toJs, type PyValue } from './pyjson.js';
import { budget, refusal, type BudgetView, type Dimension } from './jobbudget.js';
import { checkSchema, PyJsonSchemaUnsupported } from './pyjsonschema.js';
import { pyTruthy } from './pysem.js';
import { CANDIDATE_DIMENSIONS, spent } from './experiment.js';
import { searchArchived } from './storage/retention.js';
import { statStamp } from './storage/statstamp.js';
// #351 (J101-1): what the lock asks of the host, an adapter module (not compiled).
import { beatStart, beatStop, lockHostName, pidAlive } from './lockhost.js';
// J93-3 (#316 G5): the pure half, generated for Python; this module is the I/O half around it.
import {
  accountingRefusal,
  agreementsChange,
  asPatch,
  asPyValue,
  attemptsOf,
  batchView,
  conclusionRefusal,
  dict,
  draftPlan,
  droppedReview,
  errorResult,
  field,
  findUnit,
  followUpsDuplicate,
  followUpsGraphRefusal,
  followUpUnit,
  hints,
  int,
  isExperiment,
  modelRefusal,
  planAnswer,
  pyFormat,
  readyIds,
  reservedRefusal,
  runOutputRefusal,
  shown,
  str,
  strings,
  subDict,
  subList,
  submitRefusal,
  TERMINAL_UNIT_STATUS,
  text,
  timestamp,
  upstreamOf,
  type DraftArgs,
  type DraftBrief,
  type LedgerLine,
  type PyDict,
  type PyList,
} from './shiftworkcore.js';

export {
  ACCOUNTING_SHAPE_UNREADABLE,
  AGREEMENTS_MAX,
  hints,
  RESERVED_LEDGER_KEYS,
  RESUME_CAP,
  TERMINAL_UNIT_STATUS,
  timestamp,
} from './shiftworkcore.js';

export const SCHEMA_NAME = 'shiftwork-checkpoint';

/**
 * The refusal for a checkpoint nested deeper than `PARSE_JSON_DEPTH` (512) levels, the top-level
 * object counted (#316 J103-A3): 512 is below every CPython's own JSON budget on every path
 * (3.11's is about 978 on the MCP path), so the answer is one on every version, both builds and
 * both runtimes. The sentence is `nestedTooDeeply`'s, the family every depth refusal uses (J103-AY).
 */
export const CHECKPOINT_TOO_DEEP = nestedTooDeeply('checkpoint');

/** The accounting line's shape lives on the TOOL asset, not in a second copy here (F5). */
const TOOL_ASSET = 'shiftwork_clock_out';
/** The schema's `maxItems` — older entries fall off the ring. */
export const HISTORY_RING_SIZE = 5;
/**
 * #225: the `event` value of the ledger line clock_in appends when a relay question's probe
 * answered it, so the escalation it replaced is counted instead of answered in chat.
 */
export const RESOLVED_EVENT = 'resolved';
/** #225: how long one relay probe may run, in seconds, before it counts as unanswered. */
export const PROBE_TIMEOUT_S = 30;
/** #259: the attempts a unit keeps, newest last; the oldest is dropped past this. */
export const ATTEMPTS_KEPT = 3;
/** #259: an attempt's `notes`, in code points, so both runtimes count non-ASCII text alike. */
export const ATTEMPT_NOTES_MAX = 2000;
/**
 * F6: the `event` value of the ledger line `clockIn` appends when it issues a brief. The word
 * is the register's own — `clock_in` answers `result: "brief"` — so the ledger names the
 * thing it recorded with the same word the wire used. `BRIEF_EVENT` in `shiftwork.py`.
 */
export const BRIEF_EVENT = 'brief';
/**
 * job65/#162: the `event` value of the line `clockOut` appends right after an accounting line
 * whose COMMIT failed. Log-then-commit keeps the accounting; this marker says the line above
 * it did not count, so `briefed` hands the brief back and the documented retry is accepted.
 * `UNCOMMITTED_EVENT` in `shiftwork.py`.
 */
export const UNCOMMITTED_EVENT = 'uncommitted';
/**
 * #266: the host's subagent id (`agentId` on the Agent tool's result, `agent_id` on a hook
 * payload fired inside the subagent); what clockOut records and the touch log stamps.
 */
export const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const AGENT_ID_REFUSAL = 'agent_id must be 1 to 64 characters, each a letter, a digit, - or _';


/**
 * J93-2 (#316 G5): the half of a sentence for a path no OS call can take as given. A NUL ends a
 * C string, and a lone surrogate has no UTF-8 spelling: Python refuses to encode it, and Node
 * would substitute U+FFFD and open, write or run a DIFFERENT name. Both runtimes refuse such a
 * text by name before any file or shell sees it (owner ruling 2026-11-24).
 */
export const NO_FILE_NAME = 'holds a NUL or a lone surrogate, which no file name can hold';
/** A lone surrogate: a high one not followed by a low one, or a low one not preceded by a high one. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** `_unnameable` in `shiftwork.py`: a NUL, or a code point UTF-8 cannot encode. */
const unnameable = (value: string): boolean => value.includes('\0') || LONE_SURROGATE.test(value);

/**
 * #260: where a follow-up's `brief_path` is resolved and a relay probe runs: the nearest ancestor
 * of the checkpoint's directory (itself included) holding a `.git` entry, else that directory. No
 * `git` is run. J93-4R (owner ruling D2, 2026-11-28: resolve paths the way the OS does, Python as
 * Node): the checkpoint path is resolved FIRST (`path.resolve`, so `<dir>/sub/../checkpoint.json`
 * starts at `<dir>`) and only then walked up; `<dir>/sub` is not an ancestor and is never tried.
 */
function repoRoot(path: string): string {
  const start = dirname(resolve(path));
  for (let candidate = start; ; candidate = dirname(candidate)) {
    if (pyExists(join(candidate, '.git'))) return candidate;
    if (dirname(candidate) === candidate) return start;
  }
}

/**
 * #260/D2: is a follow-up's `brief`, under `root`, a file? `root / brief` as `pathlib` joins it
 * (`pyJoin`: an absolute `brief` replaces `root`, `..` is KEPT) and the OS asked. J93-4R (owner
 * ruling D1, 2026-11-28: resolve paths the way the OS does, Node as Python): `..` is never folded
 * as text, so `briefs/nosuch/../F1.md` is not a file when `briefs/nosuch` does not exist. J93-2:
 * a path holding a NUL or a lone surrogate names no file and is never handed to the OS. J93-4S
 * (owner ruling 2026-11-28, the same principle): `pyJoin` drops a trailing separator, so one is
 * put back and the OS is asked about the path as given (`pyStatIsFile`, no `Path` parsing):
 * `briefs/F1.md/` and `briefs/F1.md//` are not a file (ENOTDIR) on either side.
 */
function followUpBriefIsFile(root: string, brief: string): boolean {
  const trailing = brief.endsWith('/') || brief.endsWith(sep) ? sep : '';
  const target = pyJoin(root, brief) + trailing;
  return !unnameable(target) && pyStatIsFile(target);
}

/** J93-2: the refusal for a checkpoint path no file can be named by, before any file call. */
function pathRefusal(path: string): PyValue | null {
  return unnameable(path) ? errorResult(`checkpoint unreadable: its path ${NO_FILE_NAME}`) : null;
}

interface ReadResult {
  document: PyDict | null;
  refusal: PyValue | null;
}

/**
 * Read and full-schema-validate. Returns `{document}` or `{refusal}`.
 *
 * Three refusals in Python's order, and the exceptions that are NOT caught matter as much
 * as the ones that are: `read_text` raises `UnicodeDecodeError` on invalid UTF-8 and that
 * is a `ValueError`, not an `OSError`, so it escapes to the caller in both runtimes.
 *
 * `schema_error` is handed the raw TEXT rather than the parsed document, exactly as Python
 * does, so the checkpoint goes through `extract_json` + the decoder a second time and any
 * disagreement between the two parses would show up here rather than at write time.
 */
function readValid(path: string): ReadResult {
  const unnamed = pathRefusal(path);
  if (unnamed !== null) return { document: null, refusal: unnamed };
  let raw: string;
  try {
    raw = pyReadText(path);
  } catch (e) {
    // #163: `UnicodeDecodeError` is a ValueError, not an OSError, and it escaped every tool as
    // a raised error while a missing file answered `result: error`. Same sentence head as the
    // missing file: the bytes could not be read. The paragraph above that says it escapes in
    // both runtimes is the history; it no longer does in either.
    if (e instanceof PyOSError) return { document: null, refusal: errorResult(`checkpoint unreadable: ${pyOSErrorText(e)}`) };
    if (e instanceof PyUnicodeDecodeError) {
      return { document: null, refusal: errorResult(`checkpoint unreadable: ${e.message}`) };
    }
    throw e;
  }
  // #316 J103-A3 (F11, P6): a checkpoint nested past `PARSE_JSON_DEPTH` is refused here, before
  // either parser recurses, in one sentence on both runtimes (hostinstall's D12 prescan and its
  // wording). Before, past both parsers' limits Python raised `RecursionError` (3.11-3.13; on
  // 3.14 it read the file and the schema refused it) and Node `RangeError` (J93-2 group 10).
  if (nestedDeeperThan(raw, PARSE_JSON_DEPTH)) {
    return { document: null, refusal: errorResult(CHECKPOINT_TOO_DEEP) };
  }
  let document: PyValue;
  try {
    document = parseJsonHostDepth(raw);
  } catch (e) {
    if (e instanceof PyJSONDecodeError) {
      return { document: null, refusal: errorResult(`checkpoint is not parseable as JSON: ${e.message}`) };
    }
    throw e;
  }
  const problem = schemaError(raw, loadSchema(SCHEMA_NAME));
  if (problem !== null) return { document: null, refusal: errorResult(`checkpoint invalid: ${problem}`) };
  // #165: the schema cannot say that unit ids are unique, so this is the only check, and it
  // sits on the read every tool starts with: status, clock_in and clock_out now answer what
  // `shiftwork_plan` already answered through the core. Before it, `findUnit` took the first
  // match and a clock-out of the first `A` of two left a document no job could finish. The
  // sentence is `workplan`'s, verbatim, so the plan view's answer does not move.
  const seen = new Set<string>();
  for (const unit of subList(subDict(document as PyDict, 'plan'), 'units').v) {
    const id = text(field(unit as PyDict, 'id'));
    if (seen.has(id)) return { document: null, refusal: errorResult(`duplicate node id ${id}`) };
    seen.add(id);
  }
  return { document: document as PyDict, refusal: null };
}

/** `clockOut`'s keyword arguments, as Python's `clock_out` takes them. */
export interface ClockOptions {
  /** #260: the units this one discovered, as `shiftwork_clock_out`'s `follow_ups` hands them. */
  followUps?: unknown;
  /** #261: `{adopt?, retire?}`, as `shiftwork_clock_out`'s `agreements` hands it. */
  agreements?: unknown;
  /** #264: `{outcome, supported?, evidence}`, as `shiftwork_clock_out`'s `conclusion` hands it. */
  conclusion?: unknown;
  /** #266: the unit's subagent, as `shiftwork_clock_out`'s `agent_id` hands it. */
  agentId?: unknown;
}

/**
 * The test seams `clockIn` / `clockOut` read beside their options (#316 J103-A3, J102-C row 7):
 * NOT part of the public `ClockOptions` and not exported from `index.ts`, since Python's
 * `clock_in` / `clock_out` have neither (its shim passes `time.time()` and its `LOCK_WAIT_MS`,
 * which its tests monkeypatch). A test passes them in the same options object it always did, so
 * no caller's answer moves; only the declared public surface lost them.
 */
export interface ClockSeams extends ClockOptions {
  /** The injectable clock: seconds since the epoch, as `time.time()` returns them. */
  now?: number;
  /**
   * How long `clockOut` waits for `<checkpoint>.lock` before it refuses. The product value is
   * `LOCK_WAIT_MS`. Nothing on the wire reads it.
   */
  lockWaitMs?: number;
  /**
   * #351 (J101-1): the stale window, `LOCK_STALE_MS` in the product. A waiter judges another
   * holder's lock by it, and this holder's heartbeat refreshes its own lock every third of it.
   * Python's `bantamkit.shiftwork.LOCK_STALE_MS` is handed in as it.
   */
  lockStaleMs?: number;
}

/** The seams of `options` (`ClockSeams`). */
function seamsOf(options: ClockOptions): ClockSeams {
  return options as ClockSeams;
}

/**
 * job65/#116: the checkpoint's read-modify-write runs under `<checkpoint>.lock`, taken with
 * O_EXCL — the one primitive both platforms and both runtimes share without a dependency,
 * and the shape `driver.lock` and the hook ledger's lock (J65-4, #167) already use, so a
 * Python writer and a Node writer serialise against each other on the one file they share.
 * One policy differs from the ledger's: a writer that cannot take the lock within
 * `LOCK_WAIT_MS` is REFUSED, nothing written — never let through unlocked, because through
 * is exactly the race #116 measured. A lock older than `LOCK_STALE_MS` is a dead holder's.
 * The three numbers are `shiftwork.py`'s, verbatim.
 */
export const LOCK_WAIT_MS = 5000;
export const LOCK_STALE_MS = 30_000;
export const LOCK_POLL_MS = 5;
/**
 * #351 item 2: a 0.40.x lock (`<pid>\n`, no host) whose pid is alive here is given this many
 * stale windows: a 0.40.x holder never refreshes its lock, so the stale window alone would rob a
 * live one that runs past it, and its rename would then overwrite the robber's write. Past ten
 * windows (5 minutes) it is taken as hung, or as a pid reused by another process.
 */
export const LOCK_LEGACY_LIVE_WINDOWS = 10;
/**
 * #351 (J101-X, BLOCKER 1 of J101-R): a 1.0 lock naming THIS host and a pid that is alive is never
 * taken by its age alone, because a holder frozen (SIGSTOP, a debugger, a paused VM) after its
 * fence and before its rename would otherwise overwrite the update of the waiter that took it.
 * Its age counts only past this many stale windows (5 minutes), the cap for a pid that died and
 * was reused by another process before any waiter asked. Why ten: a holder taken past the cap
 * stopped touching its lock at least `10 - 1/3` windows ago, so the temp it wrote before it
 * stopped is older than one window when the taker sweeps (`sweepLeftovers`), and is removed
 * before the taker reads the checkpoint: the frozen holder's rename then fails and it answers
 * the lock-lost sentence instead of overwriting. Any cap above 4/3 of a window gives that; ten
 * is the window 0.40.x's live holders already get, so one number governs every live holder here.
 */
export const LOCK_LIVE_CAP_WINDOWS = 10;

// ------------------------------------------------------------------------ F6: the ledger

/**
 * `Path(str(path) + ".log.jsonl")` — string concatenation on the NORMALIZED path, not
 * `with_suffix`, so `cp.json` gets `cp.json.log.jsonl` and not `cp.log.jsonl`.
 */
function logPath(path: string): string {
  return `${path}.log.jsonl`;
}

/**
 * `_record_brief`: append the brief line — best effort, NEVER throws for a store that
 * refuses writes, never changes the brief.
 *
 * One line per call. A unit clocked in twice before it clocks out (a relaunch after a
 * crashed subagent) leaves two brief lines, and a reader should conclude exactly that. The
 * ledger records events, not state.
 *
 * THE NARROWNESS IS THE PORT OF `except OSError`. `pyAppendText` converts every filesystem
 * failure into a `PyOSError` — a read-only directory, a directory where the file belongs, a
 * full disk — and that is the ONLY class swallowed here. Anything else out of this block (a
 * `TypeError` from a record that could not be dumped, a bug in this function) is not an
 * OSError in Python and is rethrown here, because hiding it would leave every unit
 * `briefed: false` forever with no red anywhere. The same `instanceof PyOSError` test the
 * two write legs of `clockOut` already use, for the same reason.
 */
function recordBrief(log: string, unitId: string, role: PyValue, now: number): void {
  recordEvent(log, BRIEF_EVENT, unitId, role, now);
}

/**
 * `_record_event`: one `{event, ts, unit, role}` line, best effort — the brief line (F6) and,
 * since job65/#162, the `uncommitted` marker share this shape, so a reader tells every event
 * line from an accounting line by the one key, `event`, never by `status`.
 */
function recordEvent(log: string, event: string, unitId: string, role: PyValue, now: number): void {
  const record = new Map<string, PyValue>([
    ['event', str(event)],
    ['ts', str(timestamp(now))],
    ['unit', str(unitId)],
    ['role', role],
  ]);
  try {
    pyAppendText(log, `${dumpJson({ t: 'dict', v: record }, { sortKeys: true })}\n`);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}

/**
 * `str.splitlines()` — the boundaries CPython splits on, which are more than `\n`. The
 * CRLF and bare CR forms are already folded by `pyReadText` (universal newlines, as
 * `Path.read_text` folds them), so they do not need to be here, but nothing is lost by it.
 */
const SPLITLINES = /\r\n|[\n\r\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/;

/**
 * `_briefed`: was a brief issued for `unitId` since its last clock-out? Read off the ledger.
 *
 * Walk the ledger in order, tracking only lines that name this unit: a brief line sets the
 * flag, an accounting line (any line that is not a brief event) clears it, and — since
 * job65/#162 — an `uncommitted` line restores whatever the flag was before the accounting
 * line it follows, because that line's commit failed and it did not count. The answer is the
 * flag at the end — so a clock-out CONSUMES the brief: brief, blocked, re-run without a
 * clock_in reads `false`; brief, blocked, clock_in, done reads `true`; brief, uncommitted
 * clock-out, retry reads `true`. Until job65 the retry read `false` by choice ("detectable
 * false negatives beat undetectable false positives"); #162 measured that the orphan line also
 * SPENT the brief, so a briefed non-cursor unit's retry was refused and the documented
 * recovery did not exist. The inline re-run is still `false`: the marker is what now tells the
 * two apart.
 *
 * Reads the ledger the way a reader must: a missing or unreadable log is `false`, a line
 * that is not JSON or not an object is skipped, never fatal. `record.get("unit") != unit_id`
 * is a Python `!=`, so a `unit` that is not a string never equals the id; and the read is
 * `except OSError` — a ledger that does not DECODE as UTF-8 raises out of Python's
 * `clock_out` (`UnicodeDecodeError` is a `ValueError`), so `PyUnicodeDecodeError` is
 * rethrown here for the same reason `recordBrief` rethrows: the port does not swallow what
 * the reference does not.
 */
function briefed(log: string, unitId: string): boolean {
  let content: string;
  try {
    content = pyReadText(log);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return false;
  }
  let flag = false;
  let beforeLastAccounting = false;
  for (const line of content.split(SPLITLINES)) {
    // A line nested past `PARSE_JSON_DEPTH` is skipped as a line that is not JSON is (#316
    // J103-AY, J103-AR M6): before, Node threw past its stack (~1,600) and Python past CPython's.
    if (nestedDeeperThan(line, PARSE_JSON_DEPTH)) continue;
    let record: PyValue;
    try {
      record = parseJsonHostDepth(line);
    } catch (e) {
      if (!(e instanceof PyJSONDecodeError)) throw e;
      continue;
    }
    if (record.t !== 'dict') continue;
    const unit = record.v.get('unit');
    if (unit === undefined || unit.t !== 'str' || unit.v !== unitId) continue;
    const event = record.v.get('event');
    const name = event !== undefined && event.t === 'str' ? event.v : null;
    if (name === BRIEF_EVENT) flag = true;
    else if (name === UNCOMMITTED_EVENT) flag = beforeLastAccounting;
    else {
      beforeLastAccounting = flag;
      flag = false;
    }
  }
  return flag;
}

// -------------------------------------------------------------------------- the graph

/** #265: the `event` value of the ledger line that records an experiment's frozen keys. */
export const FROZEN_EVENT = 'frozen';
/** #265: the experiment keys a checkpoint may not change once a brief or clock-out read them. */
export const FROZEN_KEYS = ['base_sha', 'harness'] as const;

/** `f"{value}"` of a value read back off the ledger, `None` for a missing key. */
const ledgerText = (value: PyValue | undefined): string => (value === undefined ? 'None' : pyFormat(value));

/**
 * #265/D1: `[line, refusal]` — the first `frozen` ledger line, and the sentence when the
 * checkpoint no longer says what it froze. `_frozen` in `shiftwork.py`. J93-2: the line is read
 * as `json.loads` left it, so `1.0`, `[1, 2.0]` and an integer past 2**53 are spelled as Python
 * spells them.
 */
function frozen(log: string, doc: PyDict): [PyDict | null, string | null] {
  const declared = subDict(doc, 'job').v.get('experiment');
  if (!isExperiment(doc) || declared === undefined) return [null, null];
  for (const line of ledger(log)) {
    if (line.t !== 'dict') continue;
    const event = line.v.get('event');
    if (event === undefined || event.t !== 'str' || event.v !== FROZEN_EVENT) continue;
    for (const key of FROZEN_KEYS) {
      const now = text(field(declared as PyDict, key));
      const was = line.v.get(key);
      if (was === undefined || was.t !== 'str' || was.v !== now) {
        return [line, `job.experiment.${key} is frozen at ${ledgerText(was)}; the checkpoint says ${now}`];
      }
    }
    return [line, null];
  }
  return [null, null];
}

/** #265/D1: append the `frozen` line the first time an experiment is read, best effort. */
function freeze(log: string, doc: PyDict, now: number): void {
  const declared = subDict(doc, 'job').v.get('experiment');
  if (!isExperiment(doc) || declared === undefined) return;
  if (frozen(log, doc)[0] !== null) return;
  const record = new Map<string, PyValue>([
    ['event', str(FROZEN_EVENT)],
    ['ts', str(timestamp(now))],
    ...FROZEN_KEYS.map((key): [string, PyValue] => [key, field(declared as PyDict, key)]),
  ]);
  try {
    pyAppendText(log, `${dumpJson({ t: 'dict', v: record }, { sortKeys: true })}\n`);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}

/**
 * #265/D2, D6: a candidate brief past `concurrency_cap`, or past its own budget, or (J93-2F) under
 * a cap whose spend a non-finite ledger figure leaves unknown. `_candidate_gate`.
 */
function candidateGate(log: string, doc: PyDict, unit: PyDict): string | null {
  const declared = subDict(doc, 'job').v.get('experiment');
  if (!unit.v.has('candidate') || declared === undefined || declared.t !== 'dict') return null;
  const id = text(field(unit, 'id'));
  const holders = subList(subDict(doc, 'plan'), 'units')
    .v.map((u) => u as PyDict)
    .filter((u) => text(field(u, 'id')) !== id && u.v.has('candidate') && briefed(log, text(field(u, 'id'))))
    .map((u) => text(field(u, 'id')));
  const cap = field(declared, 'concurrency_cap');
  if (holders.length >= Number((cap as { v: bigint | number }).v)) {
    return `experiment allows ${pyFormat(cap)} candidates in flight; ${holders.join(', ')} hold them`;
  }
  const limit = declared.v.get('candidate_budget');
  const used = spent(ledger(log).map((line) => exactLine(line)), id);
  for (const dim of CANDIDATE_DIMENSIONS) {
    const cap_ = limit !== undefined && limit.t === 'dict' ? limit.v.get(dim) : undefined;
    if (cap_ === undefined) continue;
    // J93-2F: a non-finite figure on the ledger leaves the spend unknown, and an unknown spend
    // under a cap is refused: it must neither read as 0 nor be printed as a number.
    const used_ = used[dim];
    if (used_ === null) {
      return `candidate ${id} budget ${dim} spent is not a finite number on the ledger; correct the ledger line or drop the candidate`;
    }
    // J93-2: `used >= limit` as Python compares an int with an int or a float, by value; a
    // `bigint` against a `bigint` or a `number` compares by value in JavaScript too.
    if (used_ >= (cap_ as { v: bigint | number }).v) {
      return `candidate ${id} budget ${dim} spent: ${used[dim]} of ${pyFormat(cap_)}; drop it or raise job.experiment.candidate_budget`;
    }
  }
  return null;
}

// ----------------------------------------------------------------------------- clock_in

/** The unit's `touches` as plain strings, `[]` when it declares none. */
function touchesOf(unit: PyDict): string[] {
  const touches = unit.v.get('touches');
  return touches !== undefined && touches.t === 'list' ? touches.v.map((t) => text(t)) : [];
}

/**
 * #257/D4: the sentence when `unit` writes a file a unit still in flight writes, or null.
 *
 * The batch view sees the checkpoint, not the briefs, so a unit briefed and not yet clocked out
 * claims its files in batch 0 only if it sorts first, which order cannot promise. In flight is the
 * set job60 measures — briefed since its own last clock-out — read by `briefed`, called and never
 * reimplemented. The first path in `unit`'s own `touches` order wins, then the first holder in
 * `plan.units` order, exactly as `shiftwork.py`'s `_contention`.
 */
/**
 * The ledger's lines, parsed, in order; a missing file is `[]` and a bad line is skipped.
 *
 * J93-2 (#316 G5): the lines stay `PyValue`s, as `json.loads` leaves them. Read through `toJs`
 * they lost what `_ledger` keeps: a float `1.0` came back `1`, `[1, 2.0]` came back `[1, 2]` and
 * an integer past 2**53 came back rounded, so the frozen-experiment sentence and a candidate's
 * spent tokens were spelled differently on Node. Each reader converts at its own edge: the
 * frozen check reads the values as they are, a candidate's spend reads integers exactly
 * (`exactLine`), and the job budget, whose arithmetic is the generated `jobbudget` on both
 * sides (J87-1F/J87-1G), keeps reading JavaScript numbers (`budgetView`).
 */
function ledger(log: string): PyValue[] {
  let content: string;
  try {
    content = pyReadText(log);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return [];
  }
  const lines: PyValue[] = [];
  for (const line of content.split(SPLITLINES)) {
    // Past `PARSE_JSON_DEPTH`, skipped as a line that is not JSON is (#316 J103-AY, `briefed`).
    if (nestedDeeperThan(line, PARSE_JSON_DEPTH)) continue;
    try {
      lines.push(parseJsonHostDepth(line));
    } catch (e) {
      if (!(e instanceof PyJSONDecodeError)) throw e;
    }
  }
  return lines;
}

/**
 * J93-2: a ledger line as the plain object `experiment.spent` reads, its integers kept EXACT as
 * `bigint` (an `int` is unbounded in `json.loads`), its other values as `toJs` gives them. Only
 * the top level is read there, so only the top level is converted; a line that is not an object
 * stays what `toJs` makes it, which `spent` skips.
 */
function exactLine(line: PyValue): unknown {
  if (line.t !== 'dict') return toJs(line);
  // Own data properties in the line's order, `__proto__` included, as `toJs` builds them.
  const entries: [string, unknown][] = [];
  for (const [k, v] of line.v) entries.push([k, v.t === 'int' ? v.v : toJs(v)]);
  return Object.fromEntries(entries);
}

/**
 * #324: every clock-out line in file order (a line with no `event` key), minus any line an
 * `uncommitted` event cancels — `briefed`'s rule for every unit at once. An `uncommitted` line
 * cancels the newest surviving clock-out line of its own unit. A missing ledger is `[]`, and a
 * line that is not an object is skipped. As `_clock_out_lines` in `shiftwork.py`.
 */
export function clockOutLines(log: string): LedgerLine[] {
  const lines: LedgerLine[] = [];
  // J93-2: the hints read unit ids, thread ids and `path` words off these lines, never a number,
  // so they keep the JavaScript values they always read.
  for (const record of ledger(log).map((line) => toJs(line))) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) continue;
    const rec = record as LedgerLine;
    const event = rec.event;
    if (event === undefined || event === null) {
      // Python `record.get("event")` is None for a missing key AND for an explicit null.
      lines.push(rec);
    } else if (event === UNCOMMITTED_EVENT) {
      for (let i = lines.length - 1; i >= 0; i--) {
        if ((lines[i]!.unit ?? null) === (rec.unit ?? null)) {
          lines.splice(i, 1);
          break;
        }
      }
    }
  }
  return lines;
}

/**
 * #262: Layer 1's budget view of this checkpoint, or null when `job.budget` is absent. In flight
 * is the set `briefed` measures, each reserving one unit and one per-unit token estimate;
 * `exclude` leaves out the unit being briefed now, so a relaunch does not reserve against itself.
 */
function budgetView(log: string, doc: PyDict, exclude: string | null = null): BudgetView | null {
  const declared = subDict(doc, 'job').v.get('budget');
  if (declared === undefined) return null;
  const limit = toJs(declared) as Partial<Record<Dimension, number>>;
  const inFlight = subList(subDict(doc, 'plan'), 'units')
    .v.map((u) => text(field(u as PyDict, 'id')))
    .filter((id) => id !== exclude && briefed(log, id)).length;
  return budget(ledger(log).map((line) => toJs(line)), limit, inFlight);
}

function contention(log: string, doc: PyDict, unit: PyDict): string | null {
  const mine = touchesOf(unit);
  if (mine.length === 0 || unit.v.has('candidate')) return null; // #265: its worktree is its own
  const id = text(field(unit, 'id'));
  const holders = subList(subDict(doc, 'plan'), 'units')
    .v.map((other) => other as PyDict)
    .filter((other) => text(field(other, 'id')) !== id && touchesOf(other).length > 0 && !other.v.has('candidate'))
    .filter((other) => briefed(log, text(field(other, 'id'))));
  for (const file of mine) {
    for (const other of holders) {
      if (touchesOf(other).includes(file)) {
        return `unit ${id} touches ${file}, which ${text(field(other, 'id'))} holds until its clock-out`;
      }
    }
  }
  return null;
}

/**
 * Validate the checkpoint and return a unit's brief, or a refusal.
 *
 * `unitId` OMITTED SELECTS THE CURSOR UNIT (J60/D1), given, that unit — and EITHER WAY the
 * selected unit is briefed only IF the batch view says it is ready (job65/#164). The readiness
 * judgement is taken LAST, after the three above it, so no existing refusal moves. Until job65
 * the default path skipped it — "byte for byte what it was" — and #164 measured what that
 * exemption cost: a cursor left on a `done` unit by a hand edit, or on a unit whose
 * dependency had not run by a re-plan, was briefed with no refusal and no warning, the exact
 * hazard job60 closed for the named path. A unit that is not ready, including an id naming no
 * unit at all and a terminal cursor unit (the batch view drops done/dropped units), is ONE
 * refusal carrying the list the caller's next move is to pick from; a batch view that refuses
 * (cycle, unknown dependency) passes through verbatim on both paths, exactly as `planBatches`
 * already passes `readValid`'s.
 *
 * `ready` cannot be empty here: the all-terminal test above has already answered `success`
 * for a plan with no non-terminal unit, and a non-terminal unit that cannot batch is a
 * refusal rather than an empty list. No sentence is written for a case that cannot be
 * reached.
 *
 * STILL NEVER WRITES `plan.cursor`. A wave of N briefs leaves the pointer where it was; it
 * is `clockOut` that moves it. What each brief DOES write is its own ledger line, naming the
 * unit actually briefed, so `clockOut`'s `briefed` flag keeps working per unit with no
 * change to how it is computed — which is what makes D2 possible.
 *
 * `invariants` IS SYNTHESIZED HERE. It is not a key of the checkpoint — it is
 * `document["job"]["constraints"]` under a different name — which is precisely why a brief
 * has to be handed to a subagent verbatim and not as a path: the file at that path does not
 * contain the array. Same for `do_not`, which is `handoff.do_not`, and `files`, which is
 * `state.artifacts`.
 *
 * Order is load-bearing: open questions are checked BEFORE the all-terminal test, and the
 * all-terminal test before the cursor lookup — so an empty plan reports success rather than
 * escalating on its dangling cursor, because `all([])` is true.
 */
export function clockIn(checkpoint: string, unitId: string | null = null, options: ClockOptions = {}): PyValue {
  const now = seamsOf(options).now;
  // Not destructured: `refusal` is the job budget's, called below.
  const read = readValid(pyJoin(checkpoint));
  if (read.refusal !== null) return read.refusal;
  const doc = read.document!;
  const handoff = subDict(doc, 'handoff');
  const openQuestions = subList(handoff, 'open_questions');
  if (openQuestions.v.length > 0) {
    const unrunnable = probeRefusal(openQuestions.v);
    if (unrunnable !== null) return errorResult(unrunnable);
    // #225: only a decision, or a relay its probe did not answer, is the user's.
    const pending = pendingQuestions(pyJoin(checkpoint), openQuestions.v, now);
    if (pending.length > 0) {
      return dict([
        ['result', str('escalate')],
        ['reason', str(`open question: ${questionText(pending[0]!)}`)],
        ['open_questions', openQuestions],
      ]);
    }
  }
  const units = subList(subDict(doc, 'plan'), 'units');
  if (units.v.every((u) => TERMINAL_UNIT_STATUS.has(text((u as PyDict).v.get('status')!)))) {
    return dict([
      ['result', str('success')],
      ['reason', str('all units done or dropped')],
    ]);
  }
  const cursor = text(field(subDict(doc, 'plan'), 'cursor'));
  // D1: selection, then ONE readiness test for both paths (#164). The dangling-cursor
  // escalation stays above the graph and keeps its sentence; on the named path a `unitId`
  // naming no unit falls through to the not-ready sentence, as before.
  const named = unitId !== null && unitId !== undefined;
  const selected = named ? unitId : cursor;
  const unit = findUnit(doc, selected);
  if (!named && unit === null) {
    return dict([
      ['result', str('escalate')],
      ['reason', str(`cursor ${cursor} names no unit`)],
    ]);
  }
  const view = batchView(doc);
  if ('result' in view) return errorResult(view.reason);
  const ready = readyIds(view);
  // `", "` in BATCH order, not sorted: the order the caller would dispatch them in. A
  // terminal cursor unit is not in `ready`, so it meets this same sentence.
  if (unit === null || !ready.includes(selected)) {
    return errorResult(`unit ${selected} is not ready; ready is ${ready.join(', ')}`);
  }
  // #309: after readiness, so a reviewer that is not ready keeps the readiness sentence.
  const dropped = droppedReview(doc, unit);
  if (dropped !== null) return errorResult(dropped);
  const gate = irreversibleGate(doc, unit);
  if (gate !== null) return gate;
  const [, drifted] = frozen(logPath(pyJoin(checkpoint)), doc);
  if (drifted !== null) return errorResult(drifted);
  const crowded = candidateGate(logPath(pyJoin(checkpoint)), doc, unit);
  if (crowded !== null) return errorResult(crowded);
  const contended = contention(logPath(pyJoin(checkpoint)), doc, unit);
  if (contended !== null) return errorResult(contended);
  // #262/D5: last, so every refusal above keeps its sentence; nothing is written on it.
  const spend = budgetView(logPath(pyJoin(checkpoint)), doc, selected);
  const over = spend !== null ? refusal(spend) : null;
  if (over !== null) return errorResult(over);
  // F6: the brief is issued, so say so in the ledger — best effort, and only on this branch:
  // a refusal above issued nothing and therefore records nothing. `pyJoin` is the same
  // normalisation `clockOut` applies before it builds ITS log path, so the two land in one file.
  // The line names the unit ACTUALLY briefed, which is what D2 reads back.
  // #265: before the brief line, so it is read first.
  // #324: computed before the brief's own line is written, as Python does.
  const briefHints = hints(doc, unit, clockOutLines(logPath(pyJoin(checkpoint))));
  freeze(logPath(pyJoin(checkpoint)), doc, now ?? Date.now() / 1000);
  recordBrief(logPath(pyJoin(checkpoint)), selected, field(unit, 'role'), now ?? Date.now() / 1000);
  return dict([
    ['result', str('brief')],
    ['unit', unit],
    ['role', field(unit, 'role')],
    ['invariants', field(subDict(doc, 'job'), 'constraints')],
    ['handoff', handoff],
    ['do_not', field(handoff, 'do_not')],
    ['files', field(subDict(doc, 'state'), 'artifacts')],
    // #259: always present, so a brief's shape does not depend on the plan.
    ['upstream', { t: 'list', v: ('declared' in view ? view.declared!.get(unit) ?? [] : []).map((dep) => upstreamOf(doc, dep)) }],
    ['prior_attempts', { t: 'list', v: [...attemptsOf(unit)] }],
    // #261: always present, `[]` when the job has adopted none.
    ['agreements', { t: 'list', v: [...strings(subDict(doc, 'job').v.get('agreements'))].map((a) => str(a)) }],
    // #324: advisory hints, computed before the brief's own line is written.
    ['hints', briefHints],
  ]);
}

/** #225: a bare string is its own text; the object form carries it in `q`. */
function questionText(question: PyValue): string {
  return question.t === 'dict' ? text(question.v.get('q')!) : text(question);
}

/** #225: is this open question the object form with `kind: relay`? */
function isRelay(question: PyValue): question is PyDict {
  if (question.t !== 'dict') return false;
  const kind = question.v.get('kind');
  return kind !== undefined && kind.t === 'str' && kind.v === 'relay';
}

/**
 * #225: the open questions still the user's, in list order; each answered relay logged.
 *
 * A bare string is a decision, as it always was, so a list of strings is pending whole
 * and clockIn answers exactly what it answered before. A relay is answered when its
 * probe exits 0 within PROBE_TIMEOUT_S, run by the shell from the repo root; a relay
 * with no probe, a probe that fails, times out or cannot start stays pending. Each
 * answered relay appends one `{event: resolved, ts, q, probe}` line, best effort, so the
 * escalation it replaced is counted. `_pending_questions` in `shiftwork.py`.
 */
function pendingQuestions(path: string, questions: PyValue[], now: number | undefined): PyValue[] {
  const pending: PyValue[] = [];
  const root = repoRoot(path);
  for (const question of questions) {
    if (!isRelay(question)) {
      pending.push(question);
      continue;
    }
    const probe = question.v.get('probe');
    if (!pyTruthy(probe) || !probePasses(text(probe!), root)) {
      pending.push(question);
      continue;
    }
    const record = new Map<string, PyValue>([
      ['event', str(RESOLVED_EVENT)],
      ['ts', str(timestamp(now ?? Date.now() / 1000))],
      ['q', question.v.get('q')!],
      ['probe', probe!],
    ]);
    try {
      pyAppendText(logPath(path), `${dumpJson({ t: 'dict', v: record }, { sortKeys: true })}\n`);
    } catch (e) {
      if (!(e instanceof PyOSError)) throw e;
    }
  }
  return pending;
}

/**
 * J93-2 (#316 G5): the sentence for a relay probe no shell can be started with, checked over
 * every question before any probe runs. A NUL made `spawnSync` throw and `subprocess.run` raise;
 * a lone surrogate made Python raise and Node run a command with U+FFFD in it.
 */
function probeRefusal(questions: readonly PyValue[]): string | null {
  for (const question of questions) {
    if (!isRelay(question)) continue;
    const probe = question.v.get('probe');
    if (probe !== undefined && probe.t === 'str' && unnameable(probe.v)) {
      return `relay probe of open question ${questionText(question)} holds a NUL or a lone surrogate, which no shell command can hold`;
    }
  }
  return null;
}

/**
 * #225: run one relay probe; true only on exit 0 within the timeout.
 *
 * J93-2 (#316 G5): past the timeout the shell is KILLED, as `subprocess.run` kills it
 * (`Popen.kill`, SIGKILL on POSIX). With spawnSync's default SIGTERM a probe that traps or
 * ignores TERM ran on to its own end, so its runtime, not `PROBE_TIMEOUT_S`, bounded clock_in.
 */
function probePasses(probe: string, root: string): boolean {
  const done = spawnSync(probe, { shell: true, cwd: root, stdio: 'ignore', timeout: PROBE_TIMEOUT_S * 1000, killSignal: 'SIGKILL' });
  return done.error === undefined && done.status === 0;
}

/**
 * #225: an irreversible unit needs a `prove` and, under job.authorized, a granted verb.
 *
 * `irreversible` names the verb (merge, tag, publish, ...). A unit naming one without a
 * `prove` command is refused; with `job.authorized` declared — the key, not its
 * truthiness, as job.roles rules — a verb off the list escalates instead of briefing.
 * Declaring neither keeps today's clock-in. `_irreversible_gate` in `shiftwork.py`.
 */
function irreversibleGate(doc: PyDict, unit: PyDict): PyValue | null {
  const verb = unit.v.get('irreversible');
  if (verb === undefined || verb.t === 'null') return null;
  const id = text(field(unit, 'id'));
  const shownVerb = pyFormat(verb);
  if (!pyTruthy(unit.v.get('prove'))) {
    return errorResult(`unit ${id} is irreversible (${shownVerb}) and names no prove command`);
  }
  const authorized = subDict(doc, 'job').v.get('authorized');
  if (authorized !== undefined && !(authorized as PyList).v.some((v) => v.t === verb.t && v.v === verb.v)) {
    return dict([
      ['result', str('escalate')],
      ['reason', str(`unit ${id} is irreversible (${shownVerb}); job.authorized does not grant ${shownVerb}`)],
    ]);
  }
  return null;
}

/** #225: a relay question a clock-out adds must carry the probe that answers it. */
function relayRefusal(handoffPatch: Map<string, PyValue>): string | null {
  const questions = handoffPatch.get('open_questions');
  if (questions === undefined || questions.t !== 'list') return null;
  for (const question of questions.v) {
    if (isRelay(question) && !pyTruthy(question.v.get('probe'))) {
      return `relay question has no probe: ${shown(question.v.get('q'))}`;
    }
    // J93-2F: and a probe a shell can be started with, refused here with clock_in's sentence
    // rather than written for every later clock_in to refuse. `_relay_refusal`.
    const unrunnable = probeRefusal([question]);
    if (unrunnable !== null) return unrunnable;
  }
  return null;
}

// ---------------------------------------------------------------------------- clock_out

/**
 * The accounting line's shape, read off the clock_out TOOL asset — never a second copy.
 *
 * J50-7 put the definition on `parameters.properties.accounting` of the tool manifest,
 * which is what the wire advertises; but the MCP call path enforces only the argument
 * kind (`dict`), so a host is held to what it was promised only if this function reads
 * the same file. The declared value is `anyOf: [object, null]`. The null arm is the
 * caller's (a null line is legal and is not an audit record), so only the object arm is
 * validated here, wrapped under the key `accounting` so the pointed error names
 * `accounting` / `accounting/<key>` exactly the way `checkpoint invalid:` names a path —
 * one renderer for every schema refusal this module makes, not a second one.
 *
 * Returns null when the pack CANNOT SUPPLY the shape (J50-9A, ported J50-9B). Reading the
 * asset gave this module a dependency the roles gate never had, and a `BANTAMKIT_ASSETS`
 * pack trimmed to `schemas/` — the very pack both runtimes' roles tests build — made
 * `clockOut` die on `AssetNotFound` where the module promises a structured refusal. The
 * caller turns null into `ACCOUNTING_SHAPE_UNREADABLE`, fail CLOSED, per J47-4: a
 * declaration this code cannot read is not a licence. MISSING AND MALFORMED ARE ONE CASE,
 * not two, because the property is one — the line cannot be checked, so it is not allowed —
 * and a second sentence would either render an exception message the two runtimes spell
 * differently, or split one property into per-shape cases that can each be missed. The
 * shapes folded in, each MEASURED to throw out of `clockOut` before this existed: no
 * `tools/` dir or no file (`AssetNotFound`); bytes that are not UTF-8
 * (`PyUnicodeDecodeError`) or not JSON (`SyntaxError`); a manifest without
 * `parameters.properties.accounting.anyOf` at each step of that path (`TypeError`, five
 * ways); an `anyOf` with no object arm (a hand-thrown `Error`); and an object arm the
 * validator refuses as a schema (`PyJsonSchemaUnsupported`, checked here so
 * `accountingRefusal` only ever validates a schema).
 */
function accountingSchema(): Record<string, unknown> | null {
  let manifest: unknown;
  try {
    manifest = loadToolAsset(TOOL_ASSET);
  } catch (e) {
    // `except (AssetNotFound, OSError, ValueError)`: no `tools/` dir or no file; a file the
    // OS will not hand over; bytes that are not UTF-8 (`UnicodeDecodeError`, a `ValueError`
    // there and `PyUnicodeDecodeError` here); text that is not JSON (`JSONDecodeError` there,
    // `SyntaxError` out of `JSON.parse` here). Anything else is a defect and still escapes.
    // `SyntaxError` by its name: the class is a built-in the generated module reads off the error.
    // A manifest nested past `PARSE_JSON_DEPTH` is the reference's builtin `ValueError`
    // (`PyBuiltinValueError`, #316 J103-AY / J103-DM), and so is an int token past 4,300 digits.
    if (
      e instanceof AssetNotFound ||
      e instanceof PyOSError ||
      e instanceof PyUnicodeDecodeError ||
      e instanceof PyBuiltinValueError ||
      (e instanceof Error && e.name === 'SyntaxError')
    ) {
      return null;
    }
    throw e;
  }
  // `isinstance(declared, dict) and key in declared`, at each step of the path. A JSON
  // array is not a dict, and neither is `null` — `typeof null === 'object'` is not a policy.
  let declared: unknown = manifest;
  for (const key of ['parameters', 'properties', 'accounting', 'anyOf']) {
    if (!isDict(declared) || !(key in declared)) return null;
    declared = declared[key];
  }
  if (!Array.isArray(declared)) return null;
  // `next((a for a in declared if isinstance(a, dict) and a.get("type") == "object"), None)`
  const arm = declared.find((a) => isDict(a) && a.type === 'object');
  if (arm === undefined) return null;
  const schema = { type: 'object', properties: { accounting: arm } };
  // `check_schema`, taken HERE so `accountingRefusal` only ever validates a schema. The
  // port's `validate` runs the same check first and would throw the same class out of
  // `schemaError`; catching it there would make one property two sites.
  try {
    checkSchema(fromJs(schema));
  } catch (e) {
    if (e instanceof PyJsonSchemaUnsupported) return null;
    throw e;
  }
  return schema;
}

/** `isinstance(x, dict)` for a value that came out of `JSON.parse`. */
function isDict(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * #262/D6: with `job.budget` declared, an accounting line reporting 0 tokens is refused unless it
 * carries `estimate: true` — `shiftwork.py`'s `_zero_tokens_refusal`. `0.0` is zero there too
 * (`0.0 == 0`), a boolean is not a number, and only a literal `true` marks the guess.
 */
function zeroTokensRefusal(doc: PyDict, unitId: string, accounting: unknown): string | null {
  if (subDict(doc, 'job').v.get('budget') === undefined) return null;
  if (accounting === null || accounting === undefined) return null;
  const line = asPatch(accounting);
  const tokens = line.get('tokens');
  const zero =
    tokens !== undefined &&
    ((tokens.t === 'int' && tokens.v === 0n) || (tokens.t === 'float' && tokens.v === 0));
  const estimate = line.get('estimate');
  const marked = estimate !== undefined && estimate.t === 'bool' && estimate.v === true;
  if (zero && !marked) return `accounting for ${unitId} reports 0 tokens; record the host's figure, or mark it estimate`;
  return null;
}

/**
 * J93-2 (#316 G5): the sentence for a clock-out argument of the wrong kind, or null. Owner ruling
 * 2026-11-24: Python raised out of `handoff.update`, `for item in follow_ups` or `change.get`, and
 * Node read the value as nothing and wrote; now both refuse, write nothing, and say which. Absent
 * and null are always the empty value. `_arguments_refusal` in `shiftwork.py`, same order.
 */
function argumentsRefusal(handoffPatch: unknown, followUps: unknown, agreements: unknown): string | null {
  const given = (value: unknown): PyValue | null => {
    if (value === null || value === undefined) return null;
    const lifted = asPyValue(value);
    return lifted.t === 'null' ? null : lifted;
  };
  const patch = given(handoffPatch);
  if (patch !== null && patch.t !== 'dict') return 'handoff_patch must be an object';
  const items = given(followUps);
  if (items !== null) {
    if (items.t !== 'list') return 'follow_ups must be a list';
    for (const [index, item] of items.v.entries()) {
      if (item.t !== 'dict') return `follow_ups[${index}] must be an object`;
    }
  }
  const change = given(agreements);
  if (change !== null) {
    if (change.t !== 'dict') return 'agreements must be an object';
    // A string is never read as its characters, nor an object as its keys. A retire item that
    // is not a string keeps the sentence both sides always gave it (`no agreement reads 5`); an
    // adopt item that is not one was written by this side and dropped by the other.
    for (const key of ['adopt', 'retire']) {
      const value = change.v.get(key);
      if (value === undefined || value.t === 'null') continue;
      if (value.t !== 'list' || (key === 'adopt' && value.v.some((v) => v.t !== 'str'))) return `agreements.${key} must be a list of strings`;
    }
  }
  return null;
}

/** #260: `follow_ups` as a list of dicts; anything else (absent, null) is no follow-ups. */
function followUpItems(value: unknown): Map<string, PyValue>[] {
  if (value === null || value === undefined) return [];
  const lifted = asPyValue(value);
  if (lifted.t !== 'list') return [];
  return lifted.v.map((item) => (item.t === 'dict' ? item.v : new Map<string, PyValue>()));
}

/**
 * #260/D2: the first fault in a clock-out's follow-ups, checked whole before any write, in
 * `_follow_ups_refusal`'s order: duplicate id, brief not a file, the planner's own sentence for
 * an unknown dependency or a cycle (only when the document without them batched), and a role
 * `job.roles` does not declare.
 */
function followUpsRefusal(path: string, doc: PyDict, unit: PyDict, items: Map<string, PyValue>[]): string | null {
  const duplicate = followUpsDuplicate(doc, items);
  if (duplicate !== null) return duplicate;
  const root = repoRoot(path);
  for (const item of items) {
    const brief = item.get('brief_path');
    if (brief === undefined || brief.t !== 'str' || !followUpBriefIsFile(root, brief.v)) {
      return `follow-up ${shown(item.get('id'))} names brief ${shown(brief)}, which is not a file`;
    }
  }
  return followUpsGraphRefusal(doc, unit, items);
}

/**
 * Apply the cursor unit's result, validate the WHOLE mutated document, write atomically.
 *
 * `unitId` must name the cursor unit OR a unit briefed since its own last clock-out
 * (J60/D2) — the `briefed` value this module already computes off `<checkpoint>.log.jsonl`
 * for the accounting line and already refuses to take from the caller, so a wave of briefs
 * can be clocked out in the order the agents actually return. A unit that was never
 * dispatched still cannot be clocked out, and it is refused with the sentence it has always
 * had, unchanged in both runtimes, so every ruled case pinning it stays green;
 * `docs/shiftwork.md` carries the fuller meaning. The gate still runs BEFORE the AS-2
 * role/model check and before the first mutation. When `job.roles` names the unit's role, `accounting.model` must be one
 * of that role's models, spelled exactly; a wrong or missing model is refused here, before
 * any mutation and before the accounting line. Extended 2026-09-11 (job47): so is a
 * `job.roles` value for that role that is not a list of model identifiers — an unreadable
 * declaration allows no model, and it is refused in the same place, by the same structured
 * return, writing nothing. Extended 2026-09-13 (job50/F5): and so is an accounting line
 * that does not fit the shape the `shiftwork_clock_out` asset declares — checked after the
 * roles gate, before any mutation, same structured return, nothing written; a null
 * accounting is not validated and stays legal. Mutations: set the unit's status, advance
 * `plan.cursor` to the first unit the GRAPH says is ready (J60/D3 — `ready[0]` of the
 * mutated document, falling back to the first non-terminal unit in `plan.units` order only
 * when the graph cannot batch at all, and to `unitId` when nothing is left),
 * shallow-merge `handoffPatch` into `handoff`, push `historyEntry` onto the 5-entry ring.
 *
 * VALIDATE BEFORE WRITING, AND WRITE NOTHING ON REFUSAL. The mutated document goes through
 * the full schema before the first byte leaves; a failure returns `refused to write: …` and
 * has touched neither the checkpoint nor the log — not even in the case where the log
 * append would have succeeded, which is the one a reader assumes is safe because the log is
 * append-only.
 *
 * Key ORDER survives the mutation because a `Map.set` on an existing key keeps its slot,
 * exactly as CPython's dict does, and `json.dumps` here runs with `sort_keys=False`. A port
 * that rebuilt the document from an object literal would reorder `handoff` on every merge.
 */
export function clockOut(
  checkpoint: string,
  unitId: string,
  status: string,
  handoffPatch: unknown,
  historyEntry: unknown,
  accounting: unknown = null,
  options: ClockOptions = {},
): PyValue {
  const path = pyJoin(checkpoint);
  // J93-2 (#316 G5): a path no file can be named by, and an argument of the wrong kind, are
  // refused before the lock: nothing is read, created or written.
  const unnamed = pathRefusal(path);
  if (unnamed !== null) return unnamed;
  const wrongKind = argumentsRefusal(handoffPatch, options.followUps, options.agreements);
  if (wrongKind !== null) return errorResult(wrongKind);
  const here = workingDirectoryRefusal(path);
  if (here !== null) return here;
  const real = realTarget(path);
  const lock = `${real}.lock`;
  const seams = seamsOf(options);
  const { held, refusal: locked } = acquireLock(lock, seams.lockWaitMs ?? LOCK_WAIT_MS, seams.lockStaleMs ?? LOCK_STALE_MS);
  if (locked !== null) return locked;
  try {
    if (held !== null) sweepLeftovers(real, lock, seams.lockStaleMs ?? LOCK_STALE_MS);
    return clockOutLocked(path, real, unitId, status, handoffPatch, historyEntry, accounting, seams, held);
  } finally {
    releaseLock(held);
  }
}

/**
 * #351 item 7: a checkpoint path of `''` or `.` (anything `pyJoin` folds to `.`) names the working
 * directory, and `realTarget` resolves it to the directory itself, so the lock beside it was
 * `<cwd>.lock`, taken in the PARENT of the working directory before the read refused the path.
 * It is refused here, before any lock, with the sentence the read has always answered for it
 * (`checkpoint unreadable: [Errno 21] Is a directory: '.'` on POSIX): no answer moves, only the
 * lock in the parent is gone. `..` and `a/..` are not this case and keep their answers.
 */
function workingDirectoryRefusal(path: string): PyValue | null {
  // A directory never reads, so the refusal is always there; were it not, nothing changes.
  return path === '.' || targetIsDirectory(path) ? readValid(path).refusal : null;
}

/**
 * J101-X (item 6 of J101-R): any checkpoint path whose target is a directory (`..`, `a/..`, an
 * existing directory, a link to one) is refused before the lock as `.` is: `..` took
 * `<grandparent>/<parent>.lock` and swept the grandparent for temps before the read refused it.
 * A path the OS will not stat is not a directory here (the read answers for it, as before).
 */
function targetIsDirectory(path: string): boolean {
  try {
    return pyIsDir(realTarget(path));
  } catch {
    return false;
  }
}

/**
 * #137: the file the rename lands on — a symlinked checkpoint's TARGET, so the link stays a
 * link and every other path to the same file sees the clock-out. Only the write side
 * resolves: the read, the ledger and every sentence use the path as given.
 */
function realTarget(path: string): string {
  // A symlink loop, or a path the OS will not resolve, is the path as given (`pyResolveTarget`).
  return pyResolveTarget(path);
}

/**
 * `_acquire_lock`: take `<checkpoint>.lock` with O_EXCL. Answers `{held, refusal}`.
 *
 * `held` is false without a refusal in exactly one case: the directory will not hold a lock
 * file for a reason other than one existing (read-only, gone). The clock-out then goes on
 * UNLOCKED, because the temp file that follows cannot be created there either and ITS
 * refusal is the one that names the cause — the `readonly-directory-*` arms keep their
 * sentences. A lock that exists is waited on; one older than `LOCK_STALE_MS` is a dead
 * holder's and is removed; past the wait the clock-out is refused with nothing written, so
 * the caller can retry — never let through, which is the race.
 */
function acquireLock(lock: string, waitMs: number, staleMs: number): { held: HeldLock | null; refusal: PyValue | null } {
  // J93-4: the wait on a monotonic clock, as the reference's `time.monotonic()` (`storage/lock.ts`'s
  // J90-1F reason); staleness stays on the wall clock, compared with a file's mtime.
  const deadline = performance.now() + waitMs;
  for (;;) {
    let fd: number;
    try {
      fd = openSync(lock, 'wx', 0o644);
    } catch (e) {
      if ((e as { code?: string })?.code !== 'EEXIST') return { held: null, refusal: null };
      // J101-X (item 3 of J101-R): a file that is not a lock (`yarn.lock` beside a checkpoint
      // named `yarn`) is never taken over or removed: it is the user's, and no holder will free it.
      const there = lockSeen(lock);
      if (there !== null && lockForeign(there.body)) {
        return { held: null, refusal: errorResult(`checkpoint lock is a file no clock-out wrote, nothing written: ${lock}`) };
      }
      if (stealIfStale(lock, staleMs)) continue;
      if (performance.now() >= deadline) {
        return { held: null, refusal: errorResult(`checkpoint locked by another clock-out, nothing written: ${lock}`) };
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_POLL_MS);
      continue;
    }
    // #351 item 5: a lock whose holder line could not be written (ENOSPC, EIO) was left behind
    // and blocked every writer for the stale window. It is removed. J101-X (item 5 of J101-R):
    // and the call is refused, nothing written, instead of going on unlocked, where a writer that
    // does hold the lock would be unprotected. A full disk refuses the lock's create itself
    // (measured on a full HFS+ volume), which still goes on to the write's own ENOSPC sentence.
    const content = lockContent();
    if (!writeLockFile(fd, content)) {
      try {
        unlinkSync(lock);
      } catch {
        /* gone already: nothing to remove */
      }
      return { held: null, refusal: errorResult(`checkpoint lock unwritable, nothing written: ${lock}`) };
    }
    // #351 item 4: the heartbeat. A clock-out longer than the stale window lost its lock to the
    // first waiter that judged it by its mtime; the holder now sets that mtime to now every third
    // of the window, from a thread of its own, until it releases the lock.
    return { held: { path: lock, content, beat: beatStart(lock, Math.floor(staleMs / 3)) }, refusal: null };
  }
}

/**
 * #351 item 3: a lock this process holds — its path and the exact bytes it wrote, which no other
 * lock shares (the nonce): the token `stillHeld` compares before the commit and the release.
 */
interface HeldLock {
  path: string;
  content: string;
  /** #351 item 4: the heartbeat's handle (`beatStart`), stopped by `releaseLock`. */
  beat: number;
}

/** Does `held`'s file still hold the bytes this process wrote? */
function stillHeld(held: HeldLock): boolean {
  try {
    return readFileSync(held.path, 'utf8') === held.content;
  } catch {
    return false;
  }
}

/** Remove the lock, and only if it is still this process's: a lock it lost is the winner's. */
function releaseLock(held: HeldLock | null): void {
  if (held === null) return;
  beatStop(held.beat);
  if (!stillHeld(held)) return;
  try {
    unlinkSync(held.path);
  } catch {
    /* `contextlib.suppress(OSError)`: the release's own failure is not the story */
  }
}

/**
 * #351 item 3: remove `lock` if it is stale, so that no two waiters can both take it over.
 *
 * Before, each waiter that judged the lock stale unlinked it: two waiters judged the same dead
 * lock, the first unlinked it and took a fresh one, and the second, acting on its old judgment,
 * unlinked the FRESH lock, so both held it. Now a waiter that judges the lock stale must first
 * create `<lock>.steal` with O_EXCL, which one waiter at a time can hold, and under it reads the
 * lock again: only if its stamp (mtime, size, inode) and its bytes are still the ones it judged
 * does it unlink it. The argument, on POSIX and on Windows alike (O_EXCL create and the unlink are
 * the two primitives both give atomically): between that re-read and the unlink, the lock can be
 * removed only by a waiter holding the marker, which is this one, or by its own holder; a new lock
 * cannot be created while it exists. So the unlink removes exactly the lock judged stale, and a
 * waiter acting on an old judgment finds a stamp or bytes that differ and leaves the lock. The
 * marker is removed when the steal is done; one left by a stealer that died is itself judged as a
 * lock is (`lockIsStale`) and removed. Two residues, each needing a holder that is not dead: a
 * holder judged stale by age (frozen past the window) that wakes and releases between the re-read
 * and the unlink, and two waiters clearing one dead stealer's marker at the same instant. Either
 * can let two writers hold the lock; the fence before the commit (`stillHeld`) refuses the one
 * whose bytes are no longer in the lock when it checks. The fence is a check, then a rename, not
 * one atomic step: J101-R lost 7 of 8 updates with a holder frozen between the two. J101-X closes
 * that on one host (`LOCK_LIVE_CAP_WINDOWS`: a live holder here is not taken below ten windows, and
 * past them its temp is swept before the taker reads); a holder on another host frozen between
 * its fence and its rename past one window can still overwrite (`docs/shiftwork.md`, known limits).
 */
function stealIfStale(lock: string, staleMs: number): boolean {
  const seen = lockSeen(lock);
  if (seen === null || !lockIsStale(seen, staleMs)) return false;
  const marker = `${lock}.steal`;
  let fd: number;
  try {
    fd = openSync(marker, 'wx', 0o644);
  } catch (e) {
    if ((e as { code?: string })?.code === 'EEXIST') {
      const other = lockSeen(marker);
      if (other !== null && lockIsStale(other, staleMs)) {
        try {
          unlinkSync(marker);
        } catch {
          /* another waiter cleared it first */
        }
      }
    }
    return false;
  }
  let stolen = false;
  try {
    if (writeLockFile(fd, lockContent())) {
      const now = lockSeen(lock);
      if (now !== null && now.stamp === seen.stamp && now.body === seen.body) {
        unlinkSync(lock);
        stolen = true;
      }
    }
  } catch {
    stolen = false;
  } finally {
    try {
      unlinkSync(marker);
    } catch {
      /* best effort: a marker left behind is judged stale */
    }
  }
  return stolen;
}

const LOCK_PID = /^[1-9][0-9]{0,9}$/;
const LOCK_HOST = /^[!-~]+$/;
const LOCK_NONCE = /^[0-9a-f]{16}$/;

/**
 * #351 item 2: what a lock holds, `<pid>\n<host>\n<nonce>\n` — the holder's pid, the host it runs
 * on (`?` when the host has no printable ASCII name), and 16 random hex digits that make each
 * lock's bytes its own. The first line is still the pid alone, as 0.40.x wrote it.
 */
function lockContent(): string {
  const host = lockHostName();
  return `${process.pid}\n${LOCK_HOST.test(host) ? host : '?'}\n${randomBytes(8).toString('hex')}\n`;
}

/** The holder a lock's text names: its pid and host, `legacy` for 0.40.x's `<pid>\n`. */
interface LockHolder {
  pid: number | null;
  host: string | null;
  legacy: boolean;
}

function lockHolder(text: string): LockHolder {
  const lines = text.split('\n');
  const first = lines[0]!;
  const pid = LOCK_PID.test(first) && Number(first) <= 2147483647 ? Number(first) : null;
  if (pid !== null && lines.length === 2 && lines[1] === '') return { pid, host: null, legacy: true };
  if (pid !== null && lines.length === 4 && lines[3] === '' && lines[1] !== '?' && LOCK_HOST.test(lines[1]!) && LOCK_NONCE.test(lines[2]!)) {
    return { pid, host: lines[1]!, legacy: false };
  }
  return { pid: null, host: null, legacy: false };
}

const LOCK_NONCE_PART = /^[0-9a-f]{0,16}$/;

/**
 * J101-X (item 3 of J101-R): is `body` something no clock-out writes? A lock is empty for the instant
 * between its O_EXCL create and its one write, and that write can be seen half done, so the empty
 * text and every prefix of `<pid>\n<host>\n<nonce>\n` (0.40.x's `<pid>\n` among them, and a `?`
 * host) are a lock's; anything else (a `yarn.lock`, `Cargo.lock`) is foreign.
 */
function lockForeign(body: string): boolean {
  if (body === '') return false;
  const lines = body.split('\n');
  const pid = lines[0]!;
  if (lines.length === 1) return !LOCK_PID.test(pid);
  if (!LOCK_PID.test(pid)) return true;
  if (lines.length === 2) return lines[1] !== '' && !LOCK_HOST.test(lines[1]!);
  if (!LOCK_HOST.test(lines[1]!)) return true;
  if (lines.length === 3) return !LOCK_NONCE_PART.test(lines[2]!);
  return !(lines.length === 4 && lines[3] === '' && LOCK_NONCE.test(lines[2]!));
}

/** A lock as a waiter saw it: `stamp` (mtime, size, inode), its `body` (text), its age. */
interface LockSeen {
  stamp: string;
  body: string;
  ageMs: number;
}

/** `lock` as it is now, or null when it is gone or cannot be read. The stamp is read FIRST. */
function lockSeen(lock: string): LockSeen | null {
  try {
    const stamp = statStamp(lock);
    const body = readFileSync(lock, 'utf8');
    return { stamp, body, ageMs: Date.now() - statSync(lock).mtimeMs };
  } catch {
    return null;
  }
}

/**
 * #351 item 2: is the lock seen a dead holder's? Its holder is PROVABLY dead when the lock names
 * this host and the OS answers that no process has its pid (`pidAlive` false: kill(pid, 0) is
 * ESRCH): stale at once. One that names this host and a pid that IS alive is stale only past
 * `LOCK_LIVE_CAP_WINDOWS` windows (J101-X): frozen or hung, it is waited on (each waiter answers
 * the locked sentence after `LOCK_WAIT_MS`); past the cap it is taken as a reused pid. Otherwise
 * only its age can tell, and a live holder keeps it young (its heartbeat, item 4), so a lock older
 * than `staleMs` is one whose holder stopped refreshing it: on another host (where nothing
 * guards a holder frozen past the window: `docs/shiftwork.md`, known limits). A 0.40.x lock names no host
 * and is never refreshed: its pid alive here gives it `LOCK_LEGACY_LIVE_WINDOWS` windows, else
 * one, as 0.40.x itself judges. Windows never answers a pid (`pidAlive` null): age alone.
 */
function lockIsStale(seen: LockSeen, staleMs: number): boolean {
  const holder = lockHolder(seen.body);
  if (holder.pid !== null && holder.host !== null && holder.host === lockHostName()) {
    const alive = pidAlive(holder.pid);
    if (alive === false) return true;
    // J101-X: alive here is never stale by age alone below the cap (`LOCK_LIVE_CAP_WINDOWS`).
    if (alive === true) return seen.ageMs > staleMs * LOCK_LIVE_CAP_WINDOWS;
  }
  if (holder.legacy && pidAlive(holder.pid!) === true) return seen.ageMs > staleMs * LOCK_LEGACY_LIVE_WINDOWS;
  return seen.ageMs > staleMs;
}

const TEMP_HEX = /^[0-9a-f]{8}$/;

/**
 * #351 item 6: under the lock, remove what a killed writer of THIS checkpoint left: each
 * `<checkpoint>.<pid>.<8 hex>.tmp` beside it (the exact name clock_out and draft give a temp, so
 * no other file, and no other checkpoint's temp, matches) whose writer is provably dead
 * (`pidAlive` false) or older than the stale window, and a `<lock>.steal` judged stale as a lock
 * is. Why that is safe: every writer of this checkpoint, 1.0 or 0.40.x, creates its temp only
 * while holding this lock, and this process holds it, so no temp here belongs to a writer that
 * may still rename it; the one exception is a writer that LOST the lock while frozen, whose temp
 * is younger than the window unless it was frozen past it, and whose rename, if its temp is gone,
 * fails and answers the lock-lost sentence rather than overwrite the checkpoint (J101-X). On one
 * host a live holder is taken only past `LOCK_LIVE_CAP_WINDOWS` windows, so its temp is always
 * older than one window here and is removed. This process's own
 * temps are never touched, nor anything that is not a regular file.
 */
function sweepLeftovers(real: string, lock: string, staleMs: number): void {
  const dir = dirname(real);
  const prefix = `${basename(real)}.`;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.tmp')) continue;
    const middle = name.slice(prefix.length, name.length - 4);
    const dot = middle.indexOf('.');
    if (dot < 0) continue;
    const pidText = middle.slice(0, dot);
    if (!LOCK_PID.test(pidText) || !TEMP_HEX.test(middle.slice(dot + 1))) continue;
    const pid = Number(pidText);
    if (pid === process.pid) continue;
    const file = join(dir, name);
    try {
      const st = lstatSync(file);
      if (st.isFile() && (pidAlive(pid) === false || Date.now() - st.mtimeMs > staleMs)) unlinkSync(file);
    } catch {
      /* gone already, or the directory refuses: left as it is */
    }
  }
  const marker = `${lock}.steal`;
  const seen = lockSeen(marker);
  if (seen !== null && lockIsStale(seen, staleMs)) {
    try {
      unlinkSync(marker);
    } catch {
      /* cleared by another */
    }
  }
}

/** Write `content` (ASCII) into the new lock `fd` and close it: whether all of it was written. */
function writeLockFile(fd: number, content: string): boolean {
  let written = false;
  try {
    written = writeSync(fd, content) === content.length;
  } catch {
    written = false;
  }
  try {
    closeSync(fd);
  } catch {
    written = false;
  }
  return written;
}

/**
 * `str(OSError(e.errno, e.strerror, str(path)))`: the sentence with the checkpoint in the filename
 * slot. J93-4R (owner ruling D3, 2026-11-28, Python as Node): `path` is the caller's spelling, so a
 * draft's write-side refusal names `file//job.json` or `file/./b/a.md` as given, never folded.
 */
function atCheckpoint(e: PyOSError, path: string): string {
  return pyOSErrorAt(e, path);
}

/** `clock_out`'s body, run under the lock its caller holds: mutate, validate, write. */
function clockOutLocked(
  path: string,
  real: string,
  unitId: string,
  status: string,
  handoffPatch: unknown,
  historyEntry: unknown,
  accounting: unknown,
  options: ClockSeams,
  held: HeldLock | null,
): PyValue {
  const { document, refusal: unread } = readValid(path);
  if (unread !== null) return unread;
  const doc = document!;
  const unit = findUnit(doc, unitId);
  if (unit === null) return errorResult(`unit ${unitId} is not in the plan`);
  const plan = subDict(doc, 'plan');
  const cursor = text(field(plan, 'cursor'));
  const log = logPath(path);
  // D2: the cursor unit, or one this checkpoint's ledger says was briefed and not yet
  // clocked out. `briefed` is the SAME helper the accounting line's own field is measured
  // with, called here rather than reimplemented — two readers of one ledger is the shape
  // this job exists to remove. The sentence is unchanged, deliberately: it is pinned by
  // ruled conformance cases, and widening the wording would move every one of them.
  if (unitId !== cursor && !briefed(log, unitId)) {
    return errorResult(`unit ${unitId} is not the cursor unit ${cursor}`);
  }
  const wrongModel = modelRefusal(doc, unitId, unit, accounting);
  if (wrongModel !== null) return errorResult(wrongModel);
  const badLine = accountingRefusal(unitId, unit, accounting, accountingSchema);
  if (badLine !== null) return errorResult(badLine);
  const forged = reservedRefusal(unitId, unit, accounting);
  if (forged !== null) return errorResult(forged);
  // #266: the subagent the unit ran in, as the host named it; checked before any mutation.
  const agent = options.agentId === null || options.agentId === undefined ? null : asPyValue(options.agentId);
  if (agent !== null && agent.t !== 'null' && (agent.t !== 'str' || !AGENT_ID.test(agent.v))) {
    return errorResult(AGENT_ID_REFUSAL);
  }
  const zero = zeroTokensRefusal(doc, unitId, accounting);
  if (zero !== null) return errorResult(zero);
  const followUps = followUpItems(options.followUps);
  const entry = asPatch(historyEntry);
  const notes = entry.get('notes');
  if (notes !== undefined && notes.t === 'str') {
    const points = [...notes.v].length;
    if (points > ATTEMPT_NOTES_MAX) {
      return errorResult(`history_entry notes are ${points} code points; an attempt keeps at most ${ATTEMPT_NOTES_MAX}`);
    }
  }

  const relay = relayRefusal(asPatch(handoffPatch));
  if (relay !== null) return errorResult(relay);
  const unobserved = runOutputRefusal(unit, status, historyEntry);
  if (unobserved !== null) return errorResult(unobserved);
  // `conclusion is not None`: the MCP layer hands an absent argument over as a tagged None.
  const conclusion = options.conclusion === null || options.conclusion === undefined ? null : asPyValue(options.conclusion);
  if (conclusion !== null && conclusion.t !== 'null') {
    const refused = conclusionRefusal(doc, unit, status, conclusion);
    if (refused !== null) return errorResult(refused);
    subDict(doc, 'job').v.set('conclusion', conclusion);
  }
  const [, drifted] = frozen(log, doc);
  if (drifted !== null) return errorResult(drifted);
  const unsubmitted = submitRefusal(doc, unit, status, historyEntry);
  if (unsubmitted !== null) return errorResult(unsubmitted);
  // #309: only `done` is an approval; dropping or blocking the reviewer is not refused.
  if (status === 'done') {
    const dropped = droppedReview(doc, unit);
    if (dropped !== null) return errorResult(dropped);
  }

  if (followUps.length > 0) {
    const refused = followUpsRefusal(path, doc, unit, followUps);
    if (refused !== null) return errorResult(refused);
    subList(plan, 'units').v.push(...followUps.map((item) => followUpUnit(unit, item)));
  }
  const change = asPatch(options.agreements);
  if (change.size > 0) {
    const changed = agreementsChange(doc, change);
    if (typeof changed === 'string') return errorResult(changed);
    if (changed !== null) {
      const [listed, adopted, retired] = changed;
      subDict(doc, 'job').v.set('agreements', { t: 'list', v: listed.map((a) => str(a)) });
      subList(doc, 'retro').v.push(
        dict([
          ['trigger', str(unitId)],
          ['patch_applied_to', str('job.agreements')],
          ['adopted', { t: 'list', v: adopted.map((a) => str(a)) }],
          ['retired', { t: 'list', v: retired.map((a) => str(a)) }],
        ]),
      );
    }
  }
  unit.v.set('status', str(status));
  // #259: the durable per-unit record the 5-entry ring cannot be, built only from what clockOut
  // already receives; a malformed `produced` meets the schema check below.
  const attempt: [string, PyValue][] = [
    ['status', str(status)],
    ['outcome', entry.get('outcome') ?? { t: 'null' }],
  ];
  for (const key of ['notes', 'produced']) {
    const value = entry.get(key);
    if (value !== undefined) attempt.push([key, value]);
  }
  // A `historyEntry` that is not an object is the schema's to refuse below, with the sentence it
  // has always had, so #259 records an attempt only when it is one.
  if (asPyValue(historyEntry).t === 'dict') {
    unit.v.set('attempts', { t: 'list', v: [...attemptsOf(unit), dict(attempt)].slice(-ATTEMPTS_KEPT) });
  }
  // D3: the cursor follows the GRAPH, on the MUTATED document — the unit just finished is
  // already out of it. Three steps, and the middle one is only reachable for a graph that
  // cannot batch at all (a cycle, an unknown dependency), because `ready` is computed over
  // exactly the units `remaining` holds: a recording surface does not acquire a new way to
  // refuse, so such a checkpoint can still be driven to its end in plan order. For a linear
  // chain `ready[0] === remaining[0]`, which is why every case written before this holds its
  // value.
  const remaining = subList(plan, 'units').v.filter(
    (u) => !TERMINAL_UNIT_STATUS.has(text((u as PyDict).v.get('status')!)),
  );
  // The review fault (#263) does not depend on anything mutated above, so the view is read
  // once here and its review refusal answered after the schema check, as the reference orders it.
  const view = batchView(doc);
  const ready = readyIds(view);
  if (ready.length > 0) plan.v.set('cursor', str(ready[0]!));
  else plan.v.set('cursor', remaining.length > 0 ? field(remaining[0] as PyDict, 'id') : str(unitId));
  const handoff = subDict(doc, 'handoff');
  for (const [key, value] of asPatch(handoffPatch)) handoff.v.set(key, value);
  const history = subList(doc, 'history');
  doc.v.set('history', {
    t: 'list',
    v: [...history.v, asPyValue(historyEntry)].slice(-HISTORY_RING_SIZE),
  });

  const problem = schemaError(dumpJson(doc), loadSchema(SCHEMA_NAME));
  if (problem !== null) return errorResult(`refused to write: ${problem}`);
  // #263: asked by name on the mutated document, because `readyIds` swallows a batch-view
  // refusal into the plan-order fallback. Before anything is written.
  if ('review' in view) return errorResult(view.reason);

  // `record.update(accounting or {})`: since #117 none of the four base keys (nor `event`, nor
  // since #266 `agent_id`) can be in the accounting — `reservedRefusal` above — and `sort_keys=True` means the
  // merge order never reaches the file anyway.
  const record = new Map<string, PyValue>([
    ['ts', str(timestamp(options.now ?? Date.now() / 1000))],
    ['unit', str(unitId)],
    ['role', field(unit, 'role')],
    ['status', str(status)],
  ]);
  for (const [key, value] of asPatch(accounting)) record.set(key, value);

  // F6: `briefed` is MEASURED off the ledger, AFTER the orchestrator's keys are merged, so the
  // runtime's answer wins over a self-reported one — the order is load-bearing. It is written
  // on every line, `accounting: null` included: the base shape (ts/unit/role/status) is the
  // runtime's, and so is this field. Never a refusal.
  record.set('briefed', { t: 'bool', v: briefed(log, unitId) });
  if (agent !== null && agent.t === 'str') record.set('agent_id', agent); // #266: the miner joins use rows on it
  freeze(log, doc, options.now ?? Date.now() / 1000); // #265: the first read of an experiment
  try {
    pyAppendText(log, `${dumpJson({ t: 'dict', v: record }, { sortKeys: true })}\n`);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return errorResult(`accounting log unwritable, checkpoint untouched: ${pyOSErrorText(e)}`);
  }

  // #116: a PER-WRITER temp name, created exclusively — never `with_suffix(".tmp")`, which
  // gave every writer of one checkpoint the same temp file (two renames of one file, so one
  // `ok` answer with nothing of it on disk) and gave a suffix-less `checkpoint` the name of
  // an unrelated sibling, `checkpoint.tmp`, which it overwrote and renamed away. #137: the
  // rename lands on `real`, the link's target. The refusal names the checkpoint AS GIVEN and
  // not the temp name: a random name in a sentence is not reproducible, and the file the
  // caller could not write is, to the caller, the checkpoint.
  const tmp = `${real}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    // #351 item 1: the temp is fsynced before the rename and the directory after it, so a power
    // cut never leaves the name pointing at blocks that were not written (an empty checkpoint).
    pyWriteExclusiveSynced(tmp, `${dumpJson(doc, { indent: 2 })}\n`, true);
    // #351 item 3: the fence, the last thing before the rename. A writer that lost its lock
    // (judged stale while it was frozen past the window, or taken by a 0.40.x waiter's unguarded
    // steal) must not rename over the winner's write: its temp is removed, its accounting line
    // is marked uncommitted, as a failed write's is, and the retry the sentence invites lands
    // under a lock of its own.
    if (held !== null && !stillHeld(held)) {
      try {
        pyUnlink(tmp);
      } catch (cleanup) {
        if (!(cleanup instanceof PyOSError)) throw cleanup;
      }
      recordEvent(log, UNCOMMITTED_EVENT, unitId, field(unit, 'role'), options.now ?? Date.now() / 1000);
      return errorResult(`checkpoint lock lost to another clock-out, last log line uncommitted: ${held.path}`);
    }
    pyReplace(tmp, real);
    pyFsyncDir(pyParent(real));
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    // `contextlib.suppress(OSError)` — the cleanup's own failure is not the story.
    try {
      pyUnlink(tmp);
    } catch (cleanup) {
      if (!(cleanup instanceof PyOSError)) throw cleanup;
    }
    // #162: the accounting line above is kept (log-then-commit: never lose the accounting)
    // and MARKED: this line says it did not count, so `briefed` hands the brief back and the
    // retry the sentence invites is accepted. Best effort, like the brief line.
    recordEvent(log, UNCOMMITTED_EVENT, unitId, field(unit, 'role'), options.now ?? Date.now() / 1000);
    // J101-X: a writer frozen past the cap after its fence finds its temp swept by the writer that
    // took the lock (`LOCK_LIVE_CAP_WINDOWS`), so its rename fails: that is the lock lost, not a
    // file the caller named that is missing.
    if (held !== null && !stillHeld(held)) {
      return errorResult(`checkpoint lock lost to another clock-out, last log line uncommitted: ${held.path}`);
    }
    return errorResult(`checkpoint unwritable, last log line uncommitted: ${atCheckpoint(e, path)}`);
  }

  return dict([
    ['result', str('ok')],
    ['unit', str(unitId)],
    ['status', str(status)],
    ['cursor', field(plan, 'cursor')],
    ['log', str(log)],
  ]);
}

// ------------------------------------------------------------------------------- status

/**
 * Read-only progress summary. Never mutates.
 *
 * `units` is a count per status in FIRST-SEEN order — a plain `dict` built by iteration, so
 * its key order is the order the statuses appear in the plan and not an alphabetical one.
 * The result is dumped without `sort_keys` on the wire, so that order is observable.
 */
/**
 * Read-only progress summary. Never mutates the checkpoint. `search` (#204, J69-6) adds a
 * `search` key: `{job, file, line}` for each line of a job Retention archived under this
 * checkpoint's `.shiftwork/archive/` that holds every term of the query. Without it the
 * answer is unchanged.
 */
export function status(checkpoint: string, search: string | null = null): PyValue {
  const { document, refusal: unread } = readValid(pyJoin(checkpoint));
  if (unread !== null) return unread;
  const doc = document!;
  const counts = new Map<string, PyValue>();
  for (const unit of subList(subDict(doc, 'plan'), 'units').v) {
    const key = text((unit as PyDict).v.get('status')!);
    const seen = counts.get(key);
    counts.set(key, int(seen === undefined ? 1 : Number((seen as { v: bigint }).v) + 1));
  }
  const history = subList(doc, 'history');
  const out = dict([
    ['result', str('status')],
    ['cursor', field(subDict(doc, 'plan'), 'cursor')],
    ['units', { t: 'dict', v: counts }],
    ['open_questions', int(subList(subDict(doc, 'handoff'), 'open_questions').v.length)],
    ['last_history', history.v.length > 0 ? history.v[history.v.length - 1]! : { t: 'null' }],
  ]);
  if (search !== null) {
    out.v.set('search', fromJs(searchArchived(checkpoint, search, homedir())));
  }
  return out;
}

// ------------------------------------------------------------------------- plan_batches

/**
 * Read-only batch view of a checkpoint. Never mutates.
 *
 * The adapter over `workplan.plan`, and it holds no graph logic of its own: a loop over
 * `depends_on` here would be Layer 1's work done in Layer 5. Its whole content is the three
 * decisions below plus the shape it answers in — and since J60 even the loop that applies
 * them is `batchView`'s, because `clockIn` and `clockOut` judge by the same three and a
 * second copy is how they would drift apart again.
 *
 * **A `done` or `dropped` unit is SATISFIED**, which is two things and not one: it leaves
 * the graph, AND every edge pointing at it is treated as already resolved. Only the first
 * would be a defect rather than a simplification — `workplan.plan` refuses an edge into an
 * id no node declares, so dropping the unit while keeping the edge would make every
 * checkpoint with one finished unit unplannable, which is every checkpoint after its first
 * clock-out. `todo`, `in_progress` and `blocked` are all still work and all stay in. The
 * terminal pair is `TERMINAL_UNIT_STATUS`, the same constant the driver's success test
 * uses, so "finished" means one thing in this module.
 *
 * **Every unit gets priority 0.** The checkpoint schema has no priority field and this
 * design does not add one, so the tie-break inside a batch falls through to the core's
 * insertion order — `plan.units` order, which is the order a reader of the checkpoint
 * already sees.
 *
 * **The cursor is ECHOED, never written.** `clockOut` remains the only thing that moves it;
 * this tool reports what the graph PERMITS beside the single pointer that says what the
 * driver will actually do next, so an orchestrator can read the two side by side and
 * decide. Advisory, in one direction only. Since J60 the pointer is moved BY this same view
 * (`ready[0]`), so the two fields can no longer contradict each other on a plannable graph
 * — which was the whole defect — but the echo stays an echo.
 *
 * Returns `{result: 'plan', batches, ready, sequence, width, cursor}` — `ready` is
 * `batches[0]`, or `[]` when the plan is all terminal, which is an ANSWER and not a
 * refusal. Refusals pass through verbatim in both directions: `readValid`'s for a
 * checkpoint that cannot be read or does not validate, and the core's own duplicate-id /
 * unknown-dependency / cycle sentences for a graph that cannot batch.
 */
export function planBatches(checkpoint: string): PyValue {
  const { document, refusal: unread } = readValid(pyJoin(checkpoint));
  if (unread !== null) return unread;
  const doc = document!;
  // J93-3: the answer is assembled by the pure half; the budget view reads the ledger here.
  return planAnswer(doc, () => {
    const view = budgetView(logPath(pyJoin(checkpoint)), doc);
    return view === null ? null : fromJs(view);
  });
}


// ------------------------------------------------------------------------------- draft (#226)

export { DRAFT_BRIEFS_DIR, DRAFT_CHECKPOINT, type DraftArgs } from './shiftworkcore.js';

const draftError = (reason: string, written: readonly string[]): PyValue =>
  dict([
    ['result', str('error')],
    ['reason', str(reason)],
    ['written', { t: 'list', v: written.map((w) => str(w)) }],
  ]);

/**
 * #226: compose a schema-valid checkpoint and its brief files from tickets — `shiftwork.draft`.
 *
 * Refusals in the reference's fixed order, first fault wins: the request's shape, each
 * ticket's shape, `workplan.plan`'s four verbatim, a role `job.roles` does not declare, the
 * schema self-check, the graph checks `planBatches` would refuse the written file with (all of
 * them `draftPlan`'s, the pure half since J93-3), and — only with `write` — the write side. No
 * git, no shell, no read of the working tree (D7).
 */
export function draft(args: DraftArgs): PyValue {
  const composed = draftPlan(args, () => loadSchema(SCHEMA_NAME));
  if (composed.refusal !== null) return composed.refusal;
  // Destructured: `write` and `doc` are also member names a class declares.
  const { write, doc } = composed;
  if (!write) return { t: 'dict', v: composed.answer! };
  return draftWrite(composed.checkpoint, doc!, composed.briefs, composed.answer!);
}

/**
 * `tmp.open("xb").write(data); tmp.replace(dest)` with the parent made first — `landed`. J101-X
 * (item 7 of J101-R): with `held`, the fence clock_out has: when the lock is no longer this
 * process's bytes just before the rename, the temp is removed and nothing lands (`false`).
 */
function landed(dest: string, data: string, held: HeldLock | null = null): boolean {
  pyMkdirParents(pyParent(dest));
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    pyWriteExclusiveSynced(tmp, data, false); // #351 item 1, as clock_out's temp
    if (held !== null && !stillHeld(held)) {
      try {
        pyUnlink(tmp);
      } catch {
        /* `contextlib.suppress(OSError)` */
      }
      return false;
    }
    pyReplace(tmp, dest);
    pyFsyncDir(pyParent(dest));
    return true;
  } catch (e) {
    try {
      pyUnlink(tmp);
    } catch {
      /* `contextlib.suppress(OSError)` */
    }
    throw e;
  }
}

/** #226/D10: refuse an existing job, then write briefs and checkpoint, each by rename. */
function draftWrite(
  checkpoint: string,
  doc: PyDict,
  briefs: readonly DraftBrief[],
  answer: Map<string, PyValue>,
): PyValue {
  // J93-2 (#316 G5): every name and every text is checked before the first file call, so a
  // refusal writes nothing. A NUL or a lone surrogate in a path made Python raise and Node
  // answer after a brief was already written (or write a U+FFFD name); a lone surrogate in a
  // brief's text made Python raise and Node write U+FFFD in its place.
  if (unnameable(checkpoint)) return draftError(`checkpoint ${checkpoint} unwritable: its path ${NO_FILE_NAME}`, []);
  for (const brief of briefs) {
    if (unnameable(brief.path)) return draftError(`brief ${brief.path} unwritable: its path ${NO_FILE_NAME}`, []);
    if (LONE_SURROGATE.test(brief.bytes)) {
      return draftError(`brief ${brief.path} unwritable: its text holds a lone surrogate, which UTF-8 cannot encode`, []);
    }
  }
  // #351 item 7: `.` (or `./`) is the working directory, which exists: the answer below the lock,
  // given before it, so no `<cwd>.lock` is taken in the parent (`workingDirectoryRefusal`).
  if (pyJoin(checkpoint) === '.' || targetIsDirectory(checkpoint)) {
    return draftError(`checkpoint ${checkpoint} already exists; shiftwork_draft never overwrites a job`, []);
  }
  const real = realTarget(checkpoint);
  try {
    pyMkdirParents(pyParent(real));
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return draftError(`checkpoint ${checkpoint} unwritable: ${atCheckpoint(e, checkpoint)}`, []);
  }
  const lock = `${real}.lock`;
  const { held, refusal: locked } = acquireLock(lock, LOCK_WAIT_MS, LOCK_STALE_MS);
  if (locked !== null) return draftError(text((locked as PyDict).v.get('reason')!), []);
  try {
    if (held !== null) sweepLeftovers(real, lock, LOCK_STALE_MS);
    return draftWriteLocked(checkpoint, real, doc, briefs, answer, held);
  } finally {
    releaseLock(held);
  }
}

/** J101-X: the draft's answer when its lock was taken before the checkpoint's rename. */
function draftLockLost(held: HeldLock, written: readonly string[]): PyValue {
  return draftError(`checkpoint lock lost to another clock-out, checkpoint not written: ${held.path}`, written);
}

function draftWriteLocked(
  checkpoint: string,
  real: string,
  doc: PyDict,
  briefs: readonly DraftBrief[],
  answer: Map<string, PyValue>,
  held: HeldLock | null,
): PyValue {
  // J101-X (item 4 of J101-R): `cp.json/` does not exist to `lexists` (ENOTDIR) but resolves to
  // `cp.json`, the file the rename lands on: the job there is refused, as by its own name.
  if (pyLexists(checkpoint) || pyLexists(real)) {
    return draftError(`checkpoint ${checkpoint} already exists; shiftwork_draft never overwrites a job`, []);
  }
  const pending: { path: string; bytes: string }[] = [];
  for (const brief of briefs) {
    if (pyLexists(brief.path)) {
      let same = false;
      try {
        same = pyReadBytesEqual(brief.path, brief.bytes);
      } catch {
        same = false;
      }
      if (!same) return draftError(`brief ${brief.path} already exists with different content`, []);
      continue;
    }
    pending.push(brief);
  }
  const written: string[] = [];
  for (const brief of pending) {
    try {
      landed(brief.path, brief.bytes);
    } catch (e) {
      if (!(e instanceof PyOSError)) throw e;
      return draftError(`brief ${brief.path} unwritable: ${atCheckpoint(e, brief.path)}`, written);
    }
    written.push(brief.path);
  }
  // J101-X (item 7 of J101-R): the checkpoint lands under the fence (`landed`'s `held`): a draft
  // that lost its lock while frozen must not rename over the job a later writer made.
  try {
    // The checkpoint's bytes are clock_out's dump, written LF on every platform.
    if (!landed(real, `${dumpJson(doc, { indent: 2 })}\n`, held)) return draftLockLost(held!, written);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    if (held !== null && !stillHeld(held)) return draftLockLost(held, written);
    return draftError(`checkpoint ${checkpoint} unwritable: ${atCheckpoint(e, checkpoint)}`, written);
  }
  written.push(checkpoint);
  answer.set('written', { t: 'list', v: written.map((w) => str(w)) });
  return { t: 'dict', v: answer };
}
