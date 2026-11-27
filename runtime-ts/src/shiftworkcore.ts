/**
 * The pure half of the shift-work checkpoint operations (#316 G5, J93-3): every judgement
 * `shiftwork.ts` makes over a checkpoint document already read, with no filesystem, no clock and
 * no process. Split out of `shiftwork.ts` statement for statement, so Node's answers do not move;
 * `shiftwork.ts` keeps the I/O half (the read and schema check, the ledger, the lock, the write,
 * the relay probe, `status`, the draft's write) and calls these.
 *
 * GENERATED FOR PYTHON. `tools/ts2py` compiles this module to
 * `runtime-py/src/bantamkit/_generated/shiftworkcore.py`, in the same call as G1-G4, and
 * `runtime-py/src/bantamkit/shiftwork.py` calls it through a tag boundary: the document and the
 * arguments are handed over as the tagged `PyValue` these functions read (`{t, v}`, an int a
 * BigInt, a dict a Map in its order), so `5.0`, an integer past 2^53 and key order survive, and
 * the answers are untagged on the way back.
 *
 * Three seams are passed in rather than read here, so this module stays pure: the accounting
 * line's shape (`accountingRefusal`'s `shape`, read off the tool asset), the checkpoint schema
 * (`draftPlan`'s `schema`) and the job's budget view (`planAnswer`'s `budget`, read off the
 * ledger). Each is a function, called exactly where the reference read it, so an asset or a
 * ledger is still read only on the path that read it before, and anything it throws still
 * escapes from the same place. A follow-up's brief file is tested by the caller between
 * `followUpsDuplicate` and `followUpsGraphRefusal`, which is where `followUpsRefusal` tested it.
 */
import { dumpJson, fromJs, reprValue, toJs, type PyValue } from './pyjson.js';
import { schemaError } from './contract.js';
import { pyTruthy } from './pysem.js';
import { plan, type PlanNode, type PlanResult } from './workplan.js';
import { fullSha, rank, scoreValue } from './experiment.js';

export type PyDict = Extract<PyValue, { t: 'dict' }>;
export type PyList = Extract<PyValue, { t: 'list' }>;

/**
 * J50-9A/9B: the one sentence for a pack that cannot supply the accounting shape. FIXED —
 * no path, no exception text, no unit — read out of `ACCOUNTING_SHAPE_UNREADABLE` in the
 * Python module byte for byte, so a differential case can compare the two; which of the
 * shapes failed is not said, because the property is the same for all of them (see
 * `accountingSchema` in `shiftwork.ts`).
 */
export const ACCOUNTING_SHAPE_UNREADABLE =
  "cannot clock out: the shiftwork_clock_out tool asset cannot be read as the " +
  "accounting line's shape, so it allows no accounting line";
/** The driver's SUCCESS test. */
export const TERMINAL_UNIT_STATUS: ReadonlySet<string> = new Set(['done', 'dropped']);
/** #261: the most agreements a job carries; past it, one must be retired first. */
export const AGREEMENTS_MAX = 20;
/**
 * job65/#117: the keys the runtime writes on every accounting line. A caller line that sets
 * one is refused before anything is written — `record.set` over the base keys used to let
 * `{"unit": "C", "event": "brief"}` turn A's clock-out into a forged brief of C that `briefed`
 * then trusted. `briefed` is NOT here on purpose: F6 ruled a self-reported `briefed` is
 * OVERWRITTEN by the measured value, pinned on both sides. `RESERVED_LEDGER_KEYS` in
 * `shiftwork.py`, same order, because the sentence names them in this order.
 */
export const RESERVED_LEDGER_KEYS: readonly string[] = ['unit', 'role', 'status', 'ts', 'event', 'agent_id'];

// ------------------------------------------------------------------- tagged-value sugar

export const str = (v: string): PyValue => ({ t: 'str', v });
export const int = (v: number): PyValue => ({ t: 'int', v: BigInt(v) });
export const dict = (entries: [string, PyValue][]): PyDict => ({ t: 'dict', v: new Map(entries) });

/** The document is schema-valid before any of these run, so the shapes are guaranteed. */
export const field = (d: PyDict, key: string): PyValue => d.v.get(key)!;
export const subDict = (d: PyDict, key: string): PyDict => field(d, key) as PyDict;
export const subList = (d: PyDict, key: string): PyList => field(d, key) as PyList;
export const text = (v: PyValue): string => (v as { v: string }).v;

/**
 * Whatever the caller handed over, as a `PyValue`.
 *
 * A value that is already tagged passes through EXACTLY — that is the route that keeps
 * `5.0` a float, and the MCP layer should take it wherever it still holds the wire bytes
 * (`pyjson.parseJson` over the raw arguments). A plain JS value goes through `fromJs` and
 * takes its one documented loss: an integral JS number cannot remember that its JSON text
 * said `5.0`, so a `{"tokens": 5.0}` that has already been through an SDK's `JSON.parse`
 * logs as `5` where Python logs `5.0`. Ruled and pinned in
 * `tools/conformance/suites/shiftwork.mjs`; the loss is upstream of this module, not in it.
 */
export function asPyValue(value: unknown): PyValue {
  return isPyValue(value) ? value : fromJs(value);
}

function isPyValue(value: unknown): value is PyValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    't' in value &&
    typeof (value as { t: unknown }).t === 'string' &&
    ['null', 'bool', 'int', 'float', 'str', 'list', 'dict'].includes((value as { t: string }).t)
  );
}

/** `dict(x) if x else {}` — `None` and `{}` are both the empty patch. */
export function asPatch(value: unknown): Map<string, PyValue> {
  if (value === null || value === undefined) return new Map();
  const lifted = asPyValue(value);
  return lifted.t === 'dict' ? lifted.v : new Map();
}

export function errorResult(reason: string): PyValue {
  return dict([
    ['result', str('error')],
    ['reason', str(reason)],
  ]);
}

/**
 * `f"{value}"` — `str()`, which is `repr()` for everything except a string itself.
 *
 * `accounting` carries no schema, so `model` is whatever the orchestrator sent. Python
 * interpolates it with `str()` and prints `5`, `5.0`, `True`, `None`; a Node port that
 * reached for the tagged `.v` would print `5` for both floats and ints and `true` for a
 * bool. `reprValue` already spells all six the way CPython does.
 */
export function pyFormat(value: PyValue): string {
  return value.t === 'str' ? value.v : reprValue(value);
}

/** A list of strings off a PyValue, `[]` for anything else. */
export function strings(value: PyValue | undefined): string[] {
  return value !== undefined && value.t === 'list' ? value.v.filter((v) => v.t === 'str').map(text) : [];
}

/** `str()` of an item field for a sentence, `None` for a missing one, as the reference prints. */
export const shown = (value: PyValue | undefined): string => (value === undefined ? 'None' : value.t === 'str' ? value.v : reprValue(value));

export function findUnit(document: PyDict, unitId: string): PyDict | null {
  for (const unit of subList(subDict(document, 'plan'), 'units').v) {
    if ((unit as PyDict).v.get('id') !== undefined && text((unit as PyDict).v.get('id')!) === unitId) {
      return unit as PyDict;
    }
  }
  return null;
}

/** A unit's `attempts`, oldest first; `[]` when it has none. */
export function attemptsOf(unit: PyDict): PyValue[] {
  const attempts = unit.v.get('attempts');
  return attempts !== undefined && attempts.t === 'list' ? attempts.v : [];
}

/**
 * `time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))` — UTC, SECOND precision.
 *
 * `Date.prototype.toISOString` would write `2025-08-23T06:20:00.000Z`: three digits and a
 * dot that no line Python ever appended to a `.log.jsonl` contains. `gmtime` also FLOORS
 * its float argument rather than rounding it, which is visible for every `.999`.
 *
 * J93-3: each field is read off its own `new Date(ms)` (one Date held in a local before), the
 * form ts2py lowers to `_js_date_utc`; Node's answer is the same Date's field either way.
 */
export function timestamp(now: number): string {
  const ms = Math.floor(now) * 1000;
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
  return (
    `${pad(new Date(ms).getUTCFullYear(), 4)}-${pad(new Date(ms).getUTCMonth() + 1)}-${pad(new Date(ms).getUTCDate())}` +
    `T${pad(new Date(ms).getUTCHours())}:${pad(new Date(ms).getUTCMinutes())}:${pad(new Date(ms).getUTCSeconds())}Z`
  );
}

// -------------------------------------------------------------------------- the graph

/**
 * #263: the sentence for a reviewing unit that is not independent of its work, or null.
 *
 * Each id in a unit's `reviews` must be declared, be in the reviewer's own `depends_on`, and
 * belong to a unit in a different role. Units in `plan.units` order, ids in their own order, the
 * three tests in that order — first fault wins, terminal units included — exactly as
 * `shiftwork.py`'s `_reviews_refusal`.
 */
function reviewsRefusal(units: readonly PyDict[], declaredDeps: ReadonlyMap<PyDict, string[]>): string | null {
  const byId = new Map(units.map((unit) => [text(field(unit, 'id')), unit] as const));
  const listed = (unit: PyDict, key: string): string[] => {
    const value = unit.v.get(key);
    return value !== undefined && value.t === 'list' ? value.v.map(text) : [];
  };
  for (const unit of units) {
    const id = text(field(unit, 'id'));
    const role = text(field(unit, 'role'));
    for (const reviewed of listed(unit, 'reviews')) {
      const target = byId.get(reviewed);
      if (target === undefined) return `unit ${id} reviews ${reviewed}, which no unit declares`;
      if (!(declaredDeps.get(unit) ?? []).includes(reviewed)) return `unit ${id} reviews ${reviewed} but does not depend on it`;
      if (text(field(target, 'role')) === role) {
        return `unit ${id} reviews ${reviewed} in the same role ${role}; a review needs another role`;
      }
    }
  }
  return null;
}

/** #264: the hypothesis ids `job.hypotheses` declares, in order. */
function hypothesisIds(doc: PyDict): string[] {
  const declared = subDict(doc, 'job').v.get('hypotheses');
  if (declared === undefined || declared.t !== 'list') return [];
  return declared.v.map((h) => text(field(h as PyDict, 'id')));
}

/**
 * #264: the sentence for an investigation whose plan cannot be trusted, or null.
 *
 * The hypothesis count (only under `job.kind: investigation`), then per unit in `plan.units`
 * order its `tests`, then its `replay_of` — first fault wins. A replay repeats the run's
 * `procedure` as exact text (user ruling, job76). `_investigation_refusal` in `shiftwork.py`.
 */
function investigationRefusal(doc: PyDict, units: readonly PyDict[]): string | null {
  const job = subDict(doc, 'job');
  const hypotheses = hypothesisIds(doc);
  const kind = job.v.get('kind');
  if (kind !== undefined && kind.t === 'str' && kind.v === 'investigation') {
    const rationale = pyTruthy(job.v.get('single_hypothesis_rationale'));
    if (hypotheses.length < 2 && !(hypotheses.length === 1 && rationale)) {
      return (
        `investigation declares ${hypotheses.length} hypotheses; it needs two, ` +
        'or one with job.single_hypothesis_rationale'
      );
    }
  }
  const byId = new Map(units.map((unit) => [text(field(unit, 'id')), unit] as const));
  for (const unit of units) {
    const id = text(field(unit, 'id'));
    for (const tested of strings(unit.v.get('tests'))) {
      if (!hypotheses.includes(tested)) return `unit ${id} tests ${tested}, which no hypothesis declares`;
    }
    const replayed = unit.v.get('replay_of');
    if (replayed === undefined || replayed.t === 'null') continue;
    const name = pyFormat(replayed);
    const target = replayed.t === 'str' ? byId.get(replayed.v) : undefined;
    if (target === undefined) return `unit ${id} replays ${name}, which no unit declares`;
    const role = text(field(unit, 'role'));
    if (text(field(target, 'role')) === role) {
      return `unit ${id} replays ${name} in the same role ${role}; a replay needs another role`;
    }
    const procedure = target.v.get('procedure');
    if (procedure === undefined || procedure.t === 'null') return `unit ${id} replays ${name}, which names no procedure`;
    const mine = unit.v.get('procedure');
    if (mine === undefined || mine.t !== procedure.t || mine.v !== procedure.v) {
      return `unit ${id} replays ${name} with a different procedure`;
    }
  }
  return null;
}

/** #264/D2: a run (`tests` or `replay_of`) clocked out done must say what it observed. */
export function runOutputRefusal(unit: PyDict, status: string, historyEntry: unknown): string | null {
  if (status !== 'done' || !(pyTruthy(unit.v.get('tests')) || pyTruthy(unit.v.get('replay_of')))) return null;
  const produced = asPatch(historyEntry).get('produced');
  const items = produced !== undefined && produced.t === 'list' ? produced.v : [];
  const observed = items.some((p) => {
    if (p.t !== 'dict') return false;
    const kind = p.v.get('kind');
    return kind !== undefined && kind.t === 'str' && kind.v === 'run-output';
  });
  return observed ? null : `run ${text(field(unit, 'id'))} produced no run-output; record what it observed`;
}

/**
 * #264/D4: who may conclude, and what `resolved` needs — judged on the plan as it will be
 * once this clock-out lands (this unit at `status`). A refuted hypothesis needs no replay
 * (user ruling, job76). `_conclusion_refusal` in `shiftwork.py`, same order, same sentences.
 */
export function conclusionRefusal(doc: PyDict, unit: PyDict, status: string, conclusion: PyValue): string | null {
  if (!pyTruthy(unit.v.get('concludes'))) {
    return `unit ${text(field(unit, 'id'))} does not conclude; job.conclusion is set only by a unit with concludes: true`;
  }
  if (conclusion.t !== 'dict') return null;
  const outcome = conclusion.v.get('outcome');
  if (outcome === undefined || outcome.t !== 'str' || outcome.v !== 'resolved') return null;
  const supported = conclusion.v.get('supported');
  if (supported === undefined || supported.t === 'null') return 'a resolved conclusion names no supported hypothesis';
  const name = pyFormat(supported);
  if (supported.t !== 'str' || !hypothesisIds(doc).includes(supported.v)) {
    return `conclusion supports ${name}, which no hypothesis declares`;
  }
  const done = (other: PyDict): boolean => (other === unit ? status : text(field(other, 'status'))) === 'done';
  const units = subList(subDict(doc, 'plan'), 'units').v.map((u) => u as PyDict);
  const idOf = (u: PyDict): string => text(field(u, 'id'));
  const runs = new Set(units.filter((u) => strings(u.v.get('tests')).includes(supported.v) && done(u)).map((u) => idOf(u)));
  if (runs.size === 0) return `conclusion supports ${name}, but no run testing it is done`;
  const replayOf = (u: PyDict): string | null => {
    const value = u.v.get('replay_of');
    return value !== undefined && value.t === 'str' ? value.v : null;
  };
  const replays = new Set(
    units.filter((u) => {
      const of = replayOf(u);
      return of !== null && runs.has(of) && done(u);
    }).map((u) => idOf(u)),
  );
  if (replays.size === 0) return `conclusion supports ${name}, but no run testing it has a done replay`;
  const reviewed = (u: PyDict): boolean => strings(u.v.get('reviews')).some((r) => runs.has(r) || replays.has(r));
  if (!units.some((u) => done(u) && reviewed(u))) return `conclusion supports ${name}, but no review of its runs is done`;
  return null;
}

export const isExperiment = (doc: PyDict): boolean => {
  const kind = subDict(doc, 'job').v.get('kind');
  return kind !== undefined && kind.t === 'str' && kind.v === 'experimentation';
};

/** #265: an experimentation job must declare its experiment; a candidate runs as its author. */
function experimentationRefusal(doc: PyDict, units: readonly PyDict[]): string | null {
  if (isExperiment(doc) && !subDict(doc, 'job').v.has('experiment')) return 'experimentation declares no job.experiment';
  for (const unit of units) {
    const candidate = unit.v.get('candidate');
    if (candidate === undefined || candidate.t !== 'dict') continue;
    const author = text(field(candidate, 'author_role'));
    const role = text(field(unit, 'role'));
    if (author !== role) return `unit ${text(field(unit, 'id'))} is a candidate authored by ${author} but runs as ${role}`;
  }
  return null;
}

/** #265: the refs of `produced` items of one kind, in order; any other shape has none. */
function producedRefs(produced: PyValue | undefined, kind: string): PyValue[] {
  if (produced === undefined || produced.t !== 'list') return [];
  const refs: PyValue[] = [];
  for (const item of produced.v) {
    if (item.t !== 'dict') continue;
    const k = item.v.get('kind');
    if (k !== undefined && k.t === 'str' && k.v === kind) refs.push(item.v.get('ref') ?? { t: 'null' });
  }
  return refs;
}

/** Python's `==` on two decoded JSON values, close enough for refs: the same canonical text. */
const sameValue = (a: PyValue, b: PyValue): boolean => dumpJson(a, { sortKeys: true }) === dumpJson(b, { sortKeys: true });

/** #265: `[sha, score]` a candidate submitted — its newest done attempt's first commit and score refs. */
function submission(unit: PyDict): [PyValue | null, PyValue | null] {
  const attempts = attemptsOf(unit);
  for (let i = attempts.length - 1; i >= 0; i -= 1) {
    const attempt = attempts[i]!;
    if (attempt.t !== 'dict') continue;
    const status = attempt.v.get('status');
    if (status === undefined || status.t !== 'str' || status.v !== 'done') continue;
    const commits = producedRefs(attempt.v.get('produced'), 'commit');
    const scores = producedRefs(attempt.v.get('produced'), 'score');
    return [commits[0] ?? null, scores[0] ?? null];
  }
  return [null, null];
}

/** #265/D4: a done unit reviewing the candidate reported `validated-sha` equal to `sha`. */
function validated(doc: PyDict, candidateId: string, sha: PyValue): boolean {
  for (const raw of subList(subDict(doc, 'plan'), 'units').v) {
    const unit = raw as PyDict;
    if (text(field(unit, 'status')) !== 'done' || !strings(unit.v.get('reviews')).includes(candidateId)) continue;
    const attempts = attemptsOf(unit);
    for (let i = attempts.length - 1; i >= 0; i -= 1) {
      const attempt = attempts[i]!;
      if (attempt.t !== 'dict') continue;
      const status = attempt.v.get('status');
      if (status === undefined || status.t !== 'str' || status.v !== 'done') continue;
      if (producedRefs(attempt.v.get('produced'), 'validated-sha').some((ref) => sameValue(ref, sha))) return true;
      break;
    }
  }
  return false;
}

/** #265/D5: `ranking` and `winner` for an experimentation job, nothing for any other. */
function rankingEntries(doc: PyDict): [string, PyValue][] {
  const job = subDict(doc, 'job');
  const declared = job.v.get('experiment');
  if (!isExperiment(doc) || declared === undefined) return [];
  const entries: { id: string; score: string; sha: string }[] = [];
  for (const raw of subList(subDict(doc, 'plan'), 'units').v) {
    const unit = raw as PyDict;
    if (!unit.v.has('candidate')) continue;
    const [sha, score] = submission(unit);
    const shaText = sha !== null && sha.t === 'str' ? sha.v : null;
    const scoreText = score !== null && score.t === 'str' ? score.v : null;
    if (fullSha(shaText) && scoreValue(scoreText) !== null && validated(doc, text(field(unit, 'id')), sha!)) {
      entries.push({ id: text(field(unit, 'id')), score: scoreText!, sha: shaText });
    }
  }
  const ranking = rank(entries, text(field(declared as PyDict, 'direction')));
  return [
    ['ranking', fromJs(ranking)],
    ['winner', ranking.length > 0 ? str(ranking[0]!.id) : { t: 'null' }],
  ];
}

/** #265/D3, D4: what a candidate's or a validator's clock-out done must report. `_submit_refusal`. */
export function submitRefusal(doc: PyDict, unit: PyDict, status: string, historyEntry: unknown): string | null {
  if (status !== 'done') return null;
  const produced = asPatch(historyEntry).get('produced');
  const id = text(field(unit, 'id'));
  if (unit.v.has('candidate')) {
    const commits = producedRefs(produced, 'commit');
    if (commits.length === 0) return `candidate ${id} submitted no commit; report {kind: commit, ref: <full sha>}`;
    const commit = commits[0]!;
    if (!fullSha(commit.t === 'str' ? commit.v : null)) return `candidate ${id} commit ${pyFormat(commit)} is not a full sha`;
    const scores = producedRefs(produced, 'score');
    if (scores.length === 0) return `candidate ${id} submitted no score; report {kind: score, ref: <number>}`;
    const score = scores[0]!;
    if (scoreValue(score.t === 'str' ? score.v : null) === null) return `candidate ${id} score ${pyFormat(score)} is not a number`;
  }
  const byId = new Map(subList(subDict(doc, 'plan'), 'units').v.map((u) => [text(field(u as PyDict, 'id')), u as PyDict] as const));
  for (const reviewed of strings(unit.v.get('reviews'))) {
    const target = byId.get(reviewed);
    if (target === undefined || !target.v.has('candidate')) continue;
    const [sha] = submission(target);
    if (sha === null || sha.t === 'null') return `unit ${id} validates ${reviewed}, which has submitted no commit`;
    const refs = producedRefs(produced, 'validated-sha');
    if (refs.length === 0) return `unit ${id} validates ${reviewed} but reports no validated-sha`;
    if (!refs.some((ref) => sameValue(ref, sha))) return `unit ${id} validated ${pyFormat(refs[0]!)}, but ${reviewed} submitted ${pyFormat(sha)}`;
  }
  return null;
}

/** A batch-view refusal; `review` marks #263's, which `clockOut` must refuse by name. */
export type ViewRefusal = { result: 'error'; reason: string; review?: true };

/** A batch the graph permits, plus the one read of `depends_on` it was built from (#259). */
export type View = (PlanResult & { declared?: ReadonlyMap<PyDict, string[]> }) | ViewRefusal;

/**
 * The batch view of an IN-MEMORY document — the module's ONE loop over `depends_on`.
 *
 * J60. Three callers need the same answer and only one of them has a file to read:
 * `planBatches` answers it for a checkpoint on disk, `clockIn` needs it to judge a
 * requested `unitId`, and `clockOut` needs it on the document it has just MUTATED and has
 * not written yet. A second loop for the in-memory callers is exactly how the advisory
 * surface and the dispatch surface came to disagree, which is the defect this job closes,
 * so the loop lives here and the three callers share its answer.
 *
 * The three decisions it holds are the ones `planBatches` documents — a `done` or
 * `dropped` unit is SATISFIED (it leaves the graph and every edge into it is resolved),
 * every unit has priority 0, and the cursor is not consulted at all. Refusals are the
 * core's own: a `PlanResult` that is a `PlanError` carries the duplicate-id, unknown-
 * dependency or cycle sentence, and every caller passes it on verbatim rather than
 * rewording it.
 */
export function batchView(doc: PyDict): View {
  const units = subList(subDict(doc, 'plan'), 'units').v.map((unit) => unit as PyDict);
  const terminal = (unit: PyDict): boolean => TERMINAL_UNIT_STATUS.has(text(unit.v.get('status')!));
  const satisfied = new Set<string>();
  for (const unit of units) {
    if (terminal(unit)) satisfied.add(text(unit.v.get('id')!));
  }
  // `list(unit.get("depends_on") or [])`, read ONCE per unit, terminal units included because
  // the #263 review check reads them too. `depends_on` is REQUIRED by the schema, so
  // `readValid` has already refused a unit without it and this default cannot fire — it is
  // written anyway because the reference writes it, and a default on one side only is how two
  // runtimes come to disagree about real data.
  const declaredDeps = new Map<PyDict, string[]>();
  for (const u of units) {
    const declared = u.v.get('depends_on');
    declaredDeps.set(u, declared !== undefined && declared.t === 'list' ? declared.v.map(text) : []);
  }
  // #263: read where the graph is, before the core; `planBatches` and `clockIn` pass it through.
  const reviews = reviewsRefusal(units, declaredDeps);
  if (reviews !== null) return { result: 'error', reason: reviews, review: true };
  // #264: an investigation's plan is a property of the graph too, refused by name the same way.
  const investigation = investigationRefusal(doc, units);
  if (investigation !== null) return { result: 'error', reason: investigation, review: true };
  const candidates = experimentationRefusal(doc, units); // #265, the same way
  if (candidates !== null) return { result: 'error', reason: candidates, review: true };
  const nodes: PlanNode[] = [];
  for (const u of units) {
    if (terminal(u)) continue;
    const deps = declaredDeps.get(u)!;
    const node: PlanNode = { id: text(u.v.get('id')!), depends_on: deps.filter((dep) => !satisfied.has(dep)), priority: 0 };
    // #257: `touches` passes through only when the unit declares it, so a checkpoint with no
    // `touches` anywhere gets the core's answer with no `held` key — today's, byte for byte.
    // #265: a candidate writes in its own worktree, so its `touches` hold nothing.
    // J93-2F: a clock-out's follow-up reaches here BEFORE the schema, so an item may be any
    // value: each is handed over as plain JSON (`toJs`), so the core's sentence spells `["x"]`,
    // `{"a":1}` and `5` as the reference does, not the tagged form `text` left (nor a `bigint`
    // `JSON.stringify` threw on).
    const touches = u.v.get('touches');
    if (touches !== undefined && touches.t === 'list' && !u.v.has('candidate')) node.touches = touches.v.map((item) => toJs(item)) as string[];
    nodes.push(node);
  }
  const answer = plan(nodes);
  // #259: the one read of `depends_on`, handed back for `clockIn`'s `upstream` order so no
  // second walk is written there. Callers build their own replies, so it never leaks.
  return 'result' in answer ? answer : { ...answer, declared: declaredDeps };
}

/**
 * `batches[0]`, or `[]` — for a plan that is all terminal AND for a graph that refuses.
 *
 * The empty answer is what makes the refusal case fall through to the caller's own
 * fallback instead of acquiring a new way to refuse: `clockOut` RECORDS, and a recording
 * surface does not stop working because the graph it was handed cannot be batched.
 * `clockIn` never reaches this with a refusal — it returns the core's sentence first.
 */
export function readyIds(view: PlanResult): string[] {
  if ('result' in view) return [];
  return view.batches.length > 0 ? view.batches[0]! : [];
}

/**
 * #259: what a dependency produced — `{unit, title, status, last}`, `last` its newest attempt or
 * null, as `shiftwork.py`'s `_upstream`. The graph check already refused an unknown id.
 */
export function upstreamOf(doc: PyDict, dep: string): PyValue {
  const unit = findUnit(doc, dep)!;
  const attempts = attemptsOf(unit);
  return dict([
    ['unit', str(dep)],
    ['title', field(unit, 'title')],
    ['status', field(unit, 'status')],
    ['last', attempts.length > 0 ? attempts[attempts.length - 1]! : { t: 'null' }],
  ]);
}

/**
 * #309: the sentence when a non-terminal reviewer reviews a unit that was `dropped`, or null.
 * The first id in `reviews` order whose unit is dropped is named; a terminal reviewer is never
 * judged — exactly as `shiftwork.py`'s `_dropped_review`.
 */
export function droppedReview(doc: PyDict, unit: PyDict): string | null {
  if (TERMINAL_UNIT_STATUS.has(text(field(unit, 'status')))) return null;
  for (const reviewed of strings(unit.v.get('reviews'))) {
    const target = findUnit(doc, reviewed);
    if (target !== null && text(field(target, 'status')) === 'dropped') {
      return `unit ${text(field(unit, 'id'))} reviews ${reviewed}, which was dropped; remove it from reviews or restore it`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------- the hints

// #324: the fixed prose of the two clock_in hints. Byte-identical in `shiftwork.py` (UPPER_SNAKE).
export const RESUME_CAP = 2;
export const REPAIR_USE_WHEN = 'Every finding against this unit names one file, and that file is in owned.';
export const REPAIR_CALL =
  "One call with no tools. Send the unit's brief, the reviewer's findings verbatim, and the " +
  'full current text of every owned path. It answers ' +
  '{"files": [{"path", "content"}]}.';
export const REPAIR_WRITE =
  'Write only owned paths. A path that is a symlink, or that resolves outside the ' +
  'workspace, makes the answer invalid. Then run fast_check.';
export const REPAIR_FALLBACK =
  'If the answer is invalid or fast_check fails, run exactly one ordinary repair with ' +
  'tools, then clock out with accounting.path = fallback.';
export const REPAIR_SKIP_WHEN =
  'The repair would continue a session that already holds this work in its cache (the ' +
  'parent session authored it). There the fresh patch call cost more uncached input + ' +
  'output in #310.';
export const REPAIR_LOG =
  'Clock out with accounting.path = patch when the patch answer was written and ' +
  'fast_check passed.';
export const REVIEW_TURN =
  "Resume thread with a delta turn only: a new reviewer context id, every member's " +
  'revision, fast check and changed flag, and the full current text of every path of a ' +
  'changed member. changed is a superset: a member flagged changed may be identical, and ' +
  'the host may compare content to send less. Acceptance still binds every member and ' +
  'criterion to the current revision.';
export const REVIEW_FRESH_WHEN =
  'resume_allowed is false, the thread cannot be resumed, or the resumed answer is ' +
  'invalid: run one fresh full review and clock out with accounting.path = fresh.';
export const REVIEW_LOG =
  'Clock out with accounting.path = resume when the resumed answer was used, and pass the ' +
  "thread as clock_out's agent_id argument again.";

/** A clock-out line of the ledger, as `toJs` reads it. */
export type LedgerLine = Record<string, unknown>;

const NULL: PyValue = { t: 'null' };

function repairHint(doc: PyDict, unit: PyDict): PyValue {
  const touches = unit.v.get('touches');
  const owned = touches !== undefined && touches.t === 'list' ? touches.v : [];
  if (text(field(unit, 'role')) !== 'implementer' || owned.length === 0) return NULL;
  const id = text(field(unit, 'id'));
  let rejected = false;
  for (const other of subList(subDict(doc, 'plan'), 'units').v) {
    const reviews = (other as PyDict).v.get('reviews');
    if (reviews === undefined || reviews.t !== 'list' || !reviews.v.some((r) => r.t === 'str' && r.v === id)) continue;
    const attempts = attemptsOf(other as PyDict);
    if (attempts.length > 0) {
      const status = text(field(attempts[attempts.length - 1] as PyDict, 'status'));
      if (status !== 'done' && status !== 'dropped') {
        rejected = true;
        break;
      }
    }
  }
  if (!rejected) return NULL;
  return dict([
    ['lever', str('patch')],
    ['owned', { t: 'list', v: [...owned] }],
    ['fast_check', field(unit, 'verify')],
    ['use_when', str(REPAIR_USE_WHEN)],
    ['call', str(REPAIR_CALL)],
    ['write', str(REPAIR_WRITE)],
    ['fallback', str(REPAIR_FALLBACK)],
    ['skip_when', str(REPAIR_SKIP_WHEN)],
    ['log', str(REPAIR_LOG)],
  ]);
}

/** The newest `commit` ref in a member's last attempt's `produced`, or null. */
function revisionOf(member: PyDict): PyValue {
  const attempts = attemptsOf(member);
  if (attempts.length === 0) return NULL;
  const produced = (attempts[attempts.length - 1] as PyDict).v.get('produced');
  const items = produced !== undefined && produced.t === 'list' ? produced.v : [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.t === 'dict') {
      const kind = item.v.get('kind');
      if (kind !== undefined && kind.t === 'str' && kind.v === 'commit') return field(item, 'ref');
    }
  }
  return NULL;
}

function reviewHint(doc: PyDict, unit: PyDict, lines: LedgerLine[]): PyValue {
  const rv = unit.v.get('reviews');
  const reviews = rv !== undefined && rv.t === 'list' ? rv.v.map(text) : [];
  if (reviews.length === 0) return NULL;
  const at = (id: string): number[] => lines.flatMap((l, i) => ((l.unit ?? null) === id ? [i] : []));
  const mine = at(text(field(unit, 'id')));
  if (mine.length === 0) return NULL;
  const last = mine[mine.length - 1]!;
  const agent = lines[last]!.agent_id;
  const thread: PyValue = agent === undefined || agent === null ? NULL : fromJs(agent);
  let resumes = 0;
  for (let k = mine.length - 1; k >= 0; k--) {
    if (lines[mine[k]!]!.path !== 'resume') break;
    resumes += 1;
  }
  const members: PyValue[] = reviews.map((memberId) => {
    const member = findUnit(doc, memberId)!;
    const idx = at(memberId);
    let changed = !idx.some((i) => i < last) || idx.some((i) => i > last);
    if (!changed) {
      // A writer that is not the member: any clock-out after R's newest line whose unit still
      // exists and touches one of the member's paths (exact path equality).
      const mt = member.v.get('touches');
      const paths = new Set(mt !== undefined && mt.t === 'list' ? mt.v.map(text) : []);
      for (let i = last + 1; i < lines.length && !changed; i++) {
        const w = findUnit(doc, String(lines[i]!.unit ?? ''));
        const wt = w === null ? undefined : w.v.get('touches');
        if (wt !== undefined && wt.t === 'list' && wt.v.some((p) => paths.has(text(p)))) changed = true;
      }
    }
    const touches = member.v.get('touches');
    return dict([
      ['unit', str(memberId)],
      ['changed', { t: 'bool', v: changed }],
      ['revision', revisionOf(member)],
      ['fast_check', field(member, 'verify')],
      ['paths', { t: 'list', v: touches !== undefined && touches.t === 'list' ? [...touches.v] : [] }],
    ]);
  });
  return dict([
    ['lever', str('resume')],
    ['thread', thread],
    ['resumes_so_far', int(resumes)],
    ['resume_allowed', { t: 'bool', v: thread.t !== 'null' && resumes < RESUME_CAP }],
    ['members', { t: 'list', v: members }],
    ['turn', str(REVIEW_TURN)],
    ['fresh_when', str(REVIEW_FRESH_WHEN)],
    ['log', str(REVIEW_LOG)],
  ]);
}

/**
 * #324: advisory levers for a brief, from the graph and the ledger alone. Never throws on a
 * missing ledger or one the OS cannot read; a ledger that is not valid UTF-8 throws, as
 * clock_out already does.
 */
export function hints(doc: PyDict, unit: PyDict, lines: LedgerLine[]): PyValue {
  return dict([
    ['repair', repairHint(doc, unit)],
    ['review', reviewHint(doc, unit, lines)],
  ]);
}

// ---------------------------------------------------------------------------- clock_out

/**
 * AS-2: a role named in `job.roles` may only report a model on its list.
 *
 * Returns the refusal sentence, or `null` when the clock-out may proceed. A role the map
 * does not name — and a checkpoint carrying no map at all — is unconstrained: that is the
 * schema's shape (J46-7) and it is what lets a checkpoint written before this feature clock
 * out unchanged, model and all.
 *
 * A role the map DOES name must say which model it ran: a missing `model` is refused with
 * the same force as a wrong one, because a rule you can escape by omitting a field is
 * enforced only against the honest. `accounting: null`, `{}` and `{"model": null}` are one
 * case in Python (`(accounting or {}).get("model") is None`) and three values here.
 *
 * Models compare exactly — no normalisation, no prefix match, no strip-the-suffix rule. The
 * map's whole value is that it is the literal list of the spellings a session logs, so a
 * spelling this job has never produced is a finding to rule on, not a string to massage.
 *
 * The two sentences are BYTE-IDENTICAL to `runtime-py`'s and are copied, never paraphrased.
 *
 * THE TEST IS KEY PRESENCE, NOT TRUTHINESS, AND THAT IS A RULING (J46-10). Both runtimes
 * spelled this `if not allowed`, which reads `roles: {implementer: []}` as unconstrained and
 * so makes an empty list a silent opt-out of the rule the checkpoint just declared. Today
 * `minItems: 1` refuses such a document during the read and nothing reaches here — but the
 * schema is a SHARED asset, the class job46 has measured three times as invisible to the
 * differential half of the harness, and a check whose safety rests on another layer's
 * keyword fails open the day that keyword moves. The DECLARATION is the key: a role the map
 * names is held to its list, and a list of nothing allows nothing. `names` is then the empty
 * string and the sentence says so. Reachable, and therefore measured: `BANTAMKIT_ASSETS` is
 * honoured by both runtimes, so the tests and the conformance corpus drive this branch
 * through a pack whose schema has lost `minItems`.
 *
 * AND A DECLARATION THIS CODE CANNOT READ IS NOT A LICENCE (J47-4, ported here as J47-5).
 * The same ruling, one step further out: a role the map names is constrained by what it
 * NAMES, and a value that is not a list of model identifiers names nothing, so it allows
 * nothing. This port failed open five ways and mangled the declaration two more. MEASURED
 * end to end under a pack whose `job.roles.additionalProperties` is `true`, with
 * `model: 'haiku'`: a string, a dict, a number, a null and a bool all came back
 * `{"result":"ok"}` with the status set, the cursor advanced and an accounting line
 * written — the clock-out COMPLETED — while `[5]` and `['ok', null]` refused with the
 * unreadable value rendered into the sentence as `5` and `ok, None`. A list holding a
 * non-string is the shape a bare kind test cannot catch, which is why the property is
 * LIST OF STRINGS and not merely list; the reference raised `TypeError: sequence item 0`
 * on exactly that input. Fail CLOSED, through the same structured `_error` return, saying
 * only what is true — the declaration cannot be read, therefore no model is allowed —
 * naming no type (a Python type name would not port: `int` against `number`) and
 * rendering no part of the value. ONE sentence for both accounting shapes: which model
 * was reported cannot matter when the declaration that would judge it is unreadable.
 * `[]` is untouched by this — an empty list IS a list of model identifiers and keeps the
 * sentence J46-10 pinned.
 */
export function modelRefusal(document: PyDict, unitId: string, unit: PyDict, accounting: unknown): string | null {
  const role = text(field(unit, 'role'));
  const roles = subDict(document, 'job').v.get('roles');
  const allowed = roles === undefined || roles.t !== 'dict' ? undefined : roles.v.get(role);
  // `role not in roles`. The `t !== 'list'` arm is a TYPE guard and not a policy: the schema
  // pins the value to an array, so the only way past it is a document no read would accept.
  // AMENDED 2026-09-11 (J47-5): the two lines above stand as written and are now FALSE as a
  // description of this code. A document no read would accept is exactly what a shared asset
  // drifting produces, the arm answered `unconstrained` for every such document and the
  // clock-out completed, and `t === 'list'` was never the property anyway — `['ok', null]`
  // passed the kind test and mangled `None` into the sentence. The arm below is a POLICY.
  if (allowed === undefined) return null;
  if (allowed.t !== 'list' || !allowed.v.every((model) => model.t === 'str')) {
    return `unit ${unitId} in role ${role} cannot clock out: job.roles.${role} is not a list of model identifiers, so it allows no model`;
  }
  const names = allowed.v.map((model) => pyFormat(model)).join(', ');
  const offered = asPatch(accounting).get('model');
  if (offered === undefined || offered.t === 'null') {
    return `unit ${unitId} in role ${role} reported no model, but job.roles.${role} allows only: ${names}`;
  }
  // `offered not in allowed`. The schema pins every entry to a non-empty STRING, so the
  // only equality Python's `in` can find here is string-to-string: a `{"model": 5}` is
  // unequal to every entry and is refused, with `5` in the sentence.
  if (!allowed.v.some((model) => model.t === 'str' && offered.t === 'str' && model.v === offered.v)) {
    return `unit ${unitId} in role ${role} reported model ${pyFormat(offered)}, which job.roles.${role} does not allow: ${names}`;
  }
  return null;
}

/**
 * F5 (job50): an accounting line that does not fit its declared shape is refused.
 *
 * Returns the refusal sentence, or null when the clock-out may proceed. The sentence is
 * a fixed frame around the SAME `schemaError` rendering the checkpoint refusals use
 * (`checkpoint invalid: …`, `refused to write: …`), over the same `{"accounting": …}`
 * wrapper the reference builds, so the differential compares like with like. The frame
 * is J50-8's, read out of `_accounting_refusal` and reproduced to the character:
 * `unit {unit_id} in role {role} reported an accounting line the schema refuses: {problem}`.
 *
 * `shape` is the accounting line's shape (`accountingSchema` in `shiftwork.ts`, read off the
 * tool asset), or null when the pack cannot supply it. It is CALLED here, only for a line that
 * is not null, which is the one place the reference read the asset (J93-3).
 *
 * Checked BEFORE anything is written: no accounting line, no cursor advance, the
 * checkpoint byte-unchanged. Same posture as `modelRefusal`, same place in `clockOut`.
 *
 * THREE RULINGS, decided in Python and binding here:
 *
 *   * ORDER. The roles gate runs first and keeps its sentence; this check runs second. A
 *     non-string `model` under a role `job.roles` names gets the ROLES sentence (`reported
 *     model 5, which job.roles.implementer does not allow…`); the schema's `model: string`
 *     fires only when the roles gate is silent (no map, or a role the map omits).
 *   * NULL STAYS LEGAL. `accounting: null` is not validated — the container is not
 *     required. In Node that is three spellings of nothing: the JS `null`, an omitted
 *     argument (`undefined`), and the tagged `{t: 'null'}` the MCP server hands over.
 *   * ODD KEYS PASS. `additionalProperties: true` — a key the schema does not name is
 *     written verbatim. Only the NAMED keys have a type, and only `tokens` and
 *     `duration_ms` are required.
 *   * NO SHAPE, NO LINE (J50-9A). When the pack cannot supply the shape the line is
 *     refused with `ACCOUNTING_SHAPE_UNREADABLE`, in this same place, writing nothing —
 *     not skipped. Skipping is the fail-open this file has already had once (job47's
 *     `modelRefusal` returning unconstrained on an unreadable declaration). A null line
 *     is still not validated, so a pack with no `tools/` can clock out a unit that
 *     reports no accounting.
 *
 * One measured fact reproduced rather than reasoned about: under 2020-12 semantics a float
 * that is a whole number (`1234.0`) IS an `integer`; `12.5`, `"1234"`, `true` and `-1` are
 * not. `pyjsonschema` already carries that rule (`instance.t === 'float' &&
 * Number.isInteger(instance.v)`), and the float only survives to reach it on the
 * parsed-from-bytes route — a JS-object `1234.0` is `1234` before this code sees it.
 */
export function accountingRefusal(
  unitId: string,
  unit: PyDict,
  accounting: unknown,
  shape: () => Record<string, unknown> | null,
): string | null {
  if (accounting === null || accounting === undefined) return null;
  const line = asPyValue(accounting);
  if (line.t === 'null') return null;
  const schema = shape();
  if (schema === null) return ACCOUNTING_SHAPE_UNREADABLE;
  const problem = schemaError(dumpJson(dict([['accounting', line]])), schema);
  if (problem === null) return null;
  return `unit ${unitId} in role ${text(field(unit, 'role'))} reported an accounting line the schema refuses: ${problem}`;
}

/**
 * `_reserved_refusal` (#117): an accounting line that sets a key the runtime writes is refused,
 * nothing written. `record.set` over the base keys let `{"unit": "C", "event": "brief"}` on A's
 * clock-out write a line `briefed` read as a brief of C, and the next `clockOut("C")` was
 * accepted although C was never briefed, was not the cursor, and had a dependency still `todo`
 * (measured: A=done B=todo C=done). A refusal rather than a merge-under, because a line whose
 * keys are dropped is a line the orchestrator believes it wrote. Runs after the shape check
 * (`additionalProperties: true` lets these keys through it) and before any mutation. The keys
 * are named in `RESERVED_LEDGER_KEYS` order so both runtimes spell one sentence for one line.
 */
export function reservedRefusal(unitId: string, unit: PyDict, accounting: unknown): string | null {
  if (accounting === null || accounting === undefined) return null;
  const line = asPatch(accounting);
  const present = RESERVED_LEDGER_KEYS.filter((key) => line.has(key));
  if (present.length === 0) return null;
  return `unit ${unitId} in role ${text(field(unit, 'role'))} reported an accounting line that sets the runtime's own keys: ${present.join(', ')}`;
}

/**
 * #261/D2: `job.agreements` after a clock-out's `{adopt?, retire?}` — `[listed, adopted, retired]`,
 * `null` when nothing moved, or the refusal sentence — exactly as `_agreements_change`: retire by
 * exact text first, then adopt what is not listed yet, then the cap.
 */
export function agreementsChange(doc: PyDict, change: Map<string, PyValue>): string | [string[], string[], string[]] | null {
  const listed = strings(subDict(doc, 'job').v.get('agreements'));
  const retired: string[] = [];
  const retire = change.get('retire');
  for (const value of retire !== undefined && retire.t === 'list' ? retire.v : []) {
    const at = value.t === 'str' ? listed.indexOf(value.v) : -1;
    if (at === -1) return `no agreement reads ${reprValue(value)}`;
    listed.splice(at, 1);
    retired.push(text(value));
  }
  const adopted: string[] = [];
  for (const value of strings(change.get('adopt'))) {
    if (!listed.includes(value)) {
      listed.push(value);
      adopted.push(value);
    }
  }
  if (listed.length > AGREEMENTS_MAX) {
    return `agreements would number ${listed.length}; retire one first (at most ${AGREEMENTS_MAX})`;
  }
  if (adopted.length === 0 && retired.length === 0) return null;
  return [listed, adopted, retired];
}

// ------------------------------------------------------------------------- follow-ups (#260)

/**
 * #260: a follow-up as a `todo` unit. The ONE place outside `batchView` that names the
 * dependency key: it WRITES it (the parent's id when the item gives none) and never reads the
 * graph. `verify` defaults to the parent's. Same keys, same order as `_follow_up_unit`.
 */
export function followUpUnit(parent: PyDict, item: Map<string, PyValue>): PyValue {
  const none: PyValue = { t: 'null' };
  const entries: [string, PyValue][] = [
    ['id', item.get('id') ?? none],
    ['title', item.get('title') ?? none],
    ['brief_path', item.get('brief_path') ?? none],
    ['status', str('todo')],
    ['role', item.get('role') ?? none],
    ['depends_on', item.get('depends_on') ?? { t: 'list', v: [field(parent, 'id')] }],
    ['verify', item.get('verify') ?? field(parent, 'verify')],
  ];
  const touches = item.get('touches');
  if (touches !== undefined) entries.push(['touches', touches]);
  return dict(entries);
}

/**
 * #260/D2, step 1 of `followUpsRefusal`: an id already a unit, or twice in the list. Only a
 * string id is a unit id here; any other kind goes on to the core, which refuses it by its
 * node index.
 */
export function followUpsDuplicate(doc: PyDict, items: Map<string, PyValue>[]): string | null {
  const units = subList(subDict(doc, 'plan'), 'units').v;
  const known = new Set(units.map((u) => text(field(u as PyDict, 'id'))));
  for (const item of items) {
    const id = item.get('id');
    if (id !== undefined && id.t === 'str' && known.has(id.v)) return `follow-up ${id.v} is already a unit`;
    if (id !== undefined && id.t === 'str') known.add(id.v);
  }
  return null;
}

/**
 * #260/D2, steps 3 to 5 of `followUpsRefusal` (step 2, each brief a file, is the caller's, run
 * between this and `followUpsDuplicate`): the planner's own sentence for an unknown dependency
 * or a cycle (only when the document without the follow-ups batched), then a role `job.roles`
 * does not declare.
 */
export function followUpsGraphRefusal(doc: PyDict, unit: PyDict, items: Map<string, PyValue>[]): string | null {
  const units = subList(subDict(doc, 'plan'), 'units').v;
  const before = batchView(doc);
  const planned = subDict(doc, 'plan');
  const widened = dict([...doc.v.entries()].map(([key, value]) => [
    key,
    key === 'plan'
      ? dict([...planned.v.entries()].map(([k, v]) => [k, k === 'units' ? { t: 'list', v: [...units, ...items.map((item) => followUpUnit(unit, item))] } : v]))
      : value,
  ]) as [string, PyValue][]) as PyDict;
  const after = batchView(widened);
  if (!('result' in before) && 'result' in after) return after.reason;
  const roles = subDict(doc, 'job').v.get('roles');
  if (roles !== undefined && roles.t === 'dict') {
    for (const item of items) {
      const role = item.get('role');
      if (role === undefined || role.t !== 'str' || !roles.v.has(role.v)) {
        return `follow-up ${shown(item.get('id'))} has role ${shown(role)}, which job.roles does not declare`;
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------------- plan_batches

/**
 * `planBatches`'s answer for a document already read and validated: the batch view's refusal
 * verbatim, or `{result: 'plan', batches, ready, sequence, width, cursor}` plus `held` (when some
 * unit declares `touches`), `budget` (when `budget()` answers one: `job.budget` is declared) and
 * `ranking` / `winner` (an experimentation job), in that order. `budget` is called only once the
 * graph has batched, where `planBatches` read the ledger.
 */
export function planAnswer(doc: PyDict, budget: () => PyValue | null): PyValue {
  const answer = batchView(doc);
  if ('result' in answer) return errorResult(answer.reason);
  const batches = answer.batches.map((batch) => ({ t: 'list', v: batch.map(str) }) as PyValue);
  const entries: [string, PyValue][] = [
    ['result', str('plan')],
    ['batches', { t: 'list', v: batches }],
    ['ready', batches.length > 0 ? batches[0]! : { t: 'list', v: [] }],
    ['sequence', { t: 'list', v: answer.sequence.map(str) }],
    ['width', int(answer.width)],
    ['cursor', field(subDict(doc, 'plan'), 'cursor')],
  ];
  // #257/D3: only when some unit declares `touches`, so today's answers keep their bytes.
  if (answer.held !== undefined) entries.push(['held', fromJs(answer.held)]);
  // #262/D4: only when `job.budget` is declared, so today's answers keep their bytes.
  const view = budget();
  if (view !== null) entries.push(['budget', view]);
  // #265/D5: only for an experimentation job.
  for (const entry of rankingEntries(doc)) entries.push(entry);
  return dict(entries);
}

// ------------------------------------------------------------------------------- draft (#226)

/** #226/D2: where a draft lands when the caller names no path. */
export const DRAFT_CHECKPOINT = '.shiftwork/checkpoint.json';
export const DRAFT_BRIEFS_DIR = '.shiftwork/briefs';
/** #226/D3: the ticket fields checked in this order, each a non-empty string. */
const TICKET_FIELDS = ['id', 'title', 'role', 'verify', 'data_shape', 'brief'] as const;
/** #226/D6: ticket fields that shape a unit but are not unit fields themselves. */
const TICKET_ONLY: ReadonlySet<string> = new Set(['data_shape', 'brief', 'priority']);

/** `shiftwork.draft`'s arguments as the MCP layer hands them over; absent and `null` are the default. */
export interface DraftArgs {
  job?: PyValue;
  tickets?: PyValue;
  repo?: PyValue;
  checkpoint?: PyValue;
  briefsDir?: PyValue;
  handoff?: PyValue;
  artifacts?: PyValue;
  write?: PyValue;
}

/** One brief file a draft composes. */
export interface DraftBrief {
  unit: string;
  path: string;
  bytes: string;
}

/**
 * A composed draft: `refusal` set and nothing else, or the document, its briefs and the answer
 * the caller returns as it is (`write` false) or after writing them (`write` true).
 */
export interface DraftPlan {
  refusal: PyValue | null;
  checkpoint: string;
  doc: PyDict | null;
  briefs: DraftBrief[];
  answer: Map<string, PyValue> | null;
  write: boolean;
}

const isNone = (v: PyValue | undefined): boolean => v === undefined || v.t === 'null';
const isFilledStr = (v: PyValue | undefined): boolean => v !== undefined && v.t === 'str' && v.v !== '';

/** #226 refusal step 1: the request's own shape, in argument order. */
function draftRequestRefusal(a: DraftArgs): string | null {
  if (a.job === undefined || a.job.t !== 'dict') return 'job must be an object';
  if (a.tickets === undefined || a.tickets.t !== 'list' || a.tickets.v.length === 0) return 'tickets must be a non-empty list';
  if (a.repo === undefined || a.repo.t !== 'dict') return 'repo must be an object';
  if (!isNone(a.checkpoint) && !isFilledStr(a.checkpoint)) return 'checkpoint must be a non-empty string';
  if (!isNone(a.briefsDir) && !isFilledStr(a.briefsDir)) return 'briefs_dir must be a non-empty string';
  if (!isNone(a.handoff) && a.handoff!.t !== 'dict') return 'handoff must be an object';
  if (!isNone(a.artifacts) && a.artifacts!.t !== 'list') return 'artifacts must be a list';
  // `write` read by destructuring: a property of that name reads as a method elsewhere (J93-3).
  const { write } = a;
  if (!isNone(write) && write!.t !== 'bool') return 'write must be a boolean';
  return null;
}

/** #226 refusal step 2: each ticket's shape, by ticket order — `_ticket_refusal`. */
function ticketRefusal(tickets: readonly PyValue[]): string | null {
  for (const [index, ticket] of tickets.entries()) {
    if (ticket.t !== 'dict') return `tickets[${index}] must be an object`;
    const idValue = ticket.v.get('id');
    if (!isFilledStr(idValue)) return `tickets[${index}].id must be a non-empty string`;
    const id = text(idValue!);
    if (/[/\\:]/.test(id) || id.startsWith('.')) {
      return `ticket ${id} cannot name a brief file; an id holds no /, \\ or : and does not start with .`;
    }
    for (const name of TICKET_FIELDS.slice(1)) {
      if (isFilledStr(ticket.v.get(name))) continue;
      if (name === 'verify') return `ticket ${id} has no verify; done-ness is a command, not a claim`;
      if (name === 'data_shape') return `ticket ${id} has no data_shape; a ticket without one is not ready to execute`;
      return `ticket ${id} has no ${name}`;
    }
  }
  return null;
}

/** #226/D8: a brief file's text — LF only, the brief's trailing newlines folded to one. */
function briefText(ticket: PyDict): string {
  const lf = (key: string): string => text(field(ticket, key)).split('\r\n').join('\n');
  const strip = (value: string): string => value.replace(/\n+$/, '');
  return (
    `# ${text(field(ticket, 'id'))} — ${lf('title')}\n\n${strip(lf('brief'))}\n\n` +
    `## Data shape\n\n${strip(lf('data_shape'))}\n\n` +
    `## Verify\n\n\`${lf('verify')}\`\n`
  );
}

const refused = (refusal: PyValue): DraftPlan => ({ refusal, checkpoint: '', doc: null, briefs: [], answer: null, write: false });

/**
 * #226: compose a schema-valid checkpoint and its brief files from tickets — `shiftwork.draft`
 * up to its write side (`draftWrite` in `shiftwork.ts`).
 *
 * Refusals in the reference's fixed order, first fault wins: the request's shape, each
 * ticket's shape, `workplan.plan`'s four verbatim, a role `job.roles` does not declare, the
 * schema self-check, and the graph checks `planBatches` would refuse the written file with.
 * `schema` is the checkpoint schema (`loadSchema(SCHEMA_NAME)`), called exactly where the
 * reference loaded it. No git, no shell, no read of the working tree (D7).
 */
export function draftPlan(args: DraftArgs, schema: () => unknown): DraftPlan {
  const refusal = draftRequestRefusal(args) ?? ticketRefusal((args.tickets as PyList).v);
  if (refusal !== null) return refused(errorResult(refusal));
  const job = args.job as PyDict;
  const tickets = (args.tickets as PyList).v.map((t) => t as PyDict);

  const nodes = tickets.map((t) => {
    const node: Record<string, unknown> = {
      id: text(field(t, 'id')),
      depends_on: toJs(t.v.get('depends_on') ?? { t: 'null' }),
      priority: toJs(t.v.get('priority') ?? { t: 'null' }),
    };
    if (t.v.has('touches')) node['touches'] = toJs(field(t, 'touches'));
    return node;
  });
  const graph = plan(nodes);
  if ('result' in graph) return refused(errorResult(graph.reason));

  const roles = job.v.get('roles');
  if (roles !== undefined && roles.t === 'dict') {
    for (const t of tickets) {
      const role = text(field(t, 'role'));
      if (!roles.v.has(role)) {
        const declared = [...roles.v.keys()].sort().join(', ');
        return refused(
          errorResult(`ticket ${text(field(t, 'id'))} names role ${role}, which job.roles does not declare; declared is ${declared}`),
        );
      }
    }
  }

  const briefsDir = isNone(args.briefsDir) ? DRAFT_BRIEFS_DIR : text(args.briefsDir!);
  const checkpoint = isNone(args.checkpoint) ? DRAFT_CHECKPOINT : text(args.checkpoint!);
  const prefix = briefsDir.replace(/\/+$/, '');
  const units: PyValue[] = [];
  const briefs: DraftBrief[] = [];
  for (const t of tickets) {
    const id = text(field(t, 'id'));
    const briefPath = `${prefix}/${id}.md`;
    const dependsOn = t.v.get('depends_on');
    const unit = new Map<string, PyValue>([
      ['id', field(t, 'id')],
      ['title', field(t, 'title')],
      ['brief_path', str(briefPath)],
      ['status', str('todo')],
      ['role', field(t, 'role')],
      ['depends_on', dependsOn !== undefined && dependsOn.t === 'list' ? { t: 'list', v: [...dependsOn.v] } : { t: 'list', v: [] }],
      ['verify', field(t, 'verify')],
    ]);
    // D9: every other ticket key is the unit's; the schema below accepts or refuses it.
    for (const [key, value] of t.v) {
      if (!unit.has(key) && !TICKET_ONLY.has(key)) unit.set(key, value);
    }
    units.push({ t: 'dict', v: unit });
    briefs.push({ unit: id, path: briefPath, bytes: briefText(t) });
  }

  const cursor = graph.batches[0]![0]!;
  const cursorBrief = briefs.find((b) => b.unit === cursor)!.path;
  const handoff = new Map<string, PyValue>([
    ['open_questions', { t: 'list', v: [] }],
    ['do_not', { t: 'list', v: [] }],
  ]);
  if (!isNone(args.handoff)) for (const [key, value] of (args.handoff as PyDict).v) handoff.set(key, value);
  handoff.delete('next_action');
  const composedHandoff: PyDict = {
    t: 'dict',
    v: new Map([['next_action', str(`Read ${cursorBrief} and clock in ${cursor}.`)], ...handoff]),
  };
  const artifacts: PyValue[] = briefs.map((b) => dict([['path', str(b.path)], ['role', str('brief')]]));
  if (!isNone(args.artifacts)) artifacts.push(...(args.artifacts as PyList).v);
  const doc = dict([
    ['version', int(1)],
    ['job', job],
    ['plan', dict([['cursor', str(cursor)], ['units', { t: 'list', v: units }]])],
    ['state', dict([['repo', args.repo!], ['artifacts', { t: 'list', v: artifacts }], ['external', { t: 'list', v: [] }]])],
    ['history', { t: 'list', v: [] }],
    ['retro', { t: 'list', v: [] }],
    ['handoff', composedHandoff],
  ]);

  const problem = schemaError(dumpJson(doc), schema());
  if (problem !== null) return refused(errorResult(problem));
  const view = batchView(doc);
  if ('result' in view) return refused(errorResult(view.reason));

  const answer = new Map<string, PyValue>([
    ['result', str('draft')],
    ['checkpoint', doc],
    ['cursor', str(cursor)],
    ['batches', { t: 'list', v: graph.batches.map((batch) => ({ t: 'list', v: batch.map(str) })) }],
    ['width', int(graph.width)],
    ['briefs', { t: 'list', v: briefs.map((b) => dict([['unit', str(b.unit)], ['path', str(b.path)], ['bytes', str(b.bytes)]])) }],
    ['written', { t: 'list', v: [] }],
  ]);
  const { write: asked } = args;
  const write = !isNone(asked) && (asked as { v: boolean }).v;
  return { refusal: null, checkpoint, doc, briefs, answer, write };
}
