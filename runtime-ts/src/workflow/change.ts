/**
 * `workflow_change` (job J105, spec section 2): every other change to a job, one `op` per call. Each
 * op checks the fields of `args`, makes one call into ex-workflow and gives the new state. All of it
 * happens under the job's lock; a refusal writes nothing. Only the op `cleanup` deletes.
 */
import {
  clearBlocker,
  decide,
  fail,
  getItem,
  raiseBlocker,
  raisePending,
  readExt,
  writeExt,
} from 'ex-workflow';
import { pyLexists } from '../memory/pyfs.js';
import type { DriveJob, DriveUnit, DriveWorkflow, ResolvedDriveConfig } from 'ex-workflow/drive';

import { cleanUp, sweepTrash } from './cleanup.js';
import { hasEnded, noteOf, openEngine, parseState, serialize, stopsOf, type Engine, type JobCeremony } from './engine.js';
import { treeFolderOf } from './facts.js';
import { firstStart, noteFound } from './found.js';
import { signOn } from './neighbours.js';
import { cleanJob, openToWrite } from './next.js';
import { absoluteOf, lookAhead, refusalOf, type Measure } from './plan.js';
import { declare, forget, rightsOf, rootProblem, type Said } from './rights.js';
import { withJob } from './store.js';
import {
  budgetOf,
  driveUnit,
  unitFields,
  type ChangeInput,
  type ChangeOp,
  type ChangeOutput,
  type KeptPath,
  type Refusal,
  type RemovedPath,
  type ToolBudget,
  type ToolUnit,
} from './tooltypes.js';

/** The role that blocks, unblocks and edits for the caller; `engine.ts` acts as it too. */
const CALLER = 'planner';

type Fields = Record<string, unknown>;

/** `ext.drive` of a job, as far as this tool reads it. */
interface Drive {
  job: DriveJob;
  units: Record<string, DriveUnit>;
}
const driveOf = (state: DriveWorkflow): Drive => readExt<Drive>(state, 'drive')!;

interface Call {
  state: DriveWorkflow;
  args: Fields;
  engine: Engine;
  /** The job file, and the folder of its repository. */
  path: string;
  repo: string;
  removed: RemovedPath[];
  kept: KeptPath[];
  notes: string[];
  /** Set by an op that cleans up: the trash is to be deleted. */
  sweep?: boolean;
}

function assertOpen(state: DriveWorkflow): void {
  if (hasEnded(state))
    refuse(`job "${driveOf(state).job.id}" is closed`, 'nothing was changed; open a new job with workflow_draft for more work');
}

/** `text`: a string with something in it. `data`: ex-workflow checks it. */
type FieldType = 'text' | 'flag' | 'data';

interface Op {
  fields: Record<string, FieldType>;
  required?: string[];
  /** The new state, or `null` when there is nothing to write. */
  run(call: Call): DriveWorkflow | null;
}

function refuse(what: string, fix: string): never {
  return fail('invalid-input', what, fix);
}

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` as an object that holds only the known fields: an unknown one would be lost silently. */
function known(value: unknown, what: string, names: readonly string[]): Fields {
  if (!isObject(value)) return refuse(`${what} must be an object`, `pass an object with ${names.join(', ')}`);
  for (const key of Object.keys(value))
    if (!names.includes(key))
      refuse(`${what} does not take "${key}"`, names.length === 0 ? 'it takes no fields' : `it takes ${names.join(', ')}`);
  return value;
}

// ------------------------------------------------------------------- units, job and budget

const UNIT_FIELDS = [
  'brief_path',
  'verify',
  'touches',
  'reviews',
  'checks',
  'slot',
  'estimate',
  'workspace',
  'irreversible',
  'prove',
];
const NEW_UNIT_FIELDS = ['id', 'title', 'role', 'depends_on', ...UNIT_FIELDS];
const JOB_FIELDS = [
  'id',
  'goal',
  'done',
  'constraints',
  'notes',
  'do_not',
  'models',
  'checks',
  'close_checks',
  'done_rows',
  'workspace_root',
  'branch',
];
const BUDGET_FIELDS = ['tokens', 'duration_ms', 'turns'];

function unitChecked(value: unknown, what: string, names: readonly string[]): Fields {
  const unit = known(value, what, names);
  if (unit['estimate'] !== undefined) known(unit['estimate'], `${what}.estimate`, ['tokens', 'duration_ms']);
  return unit;
}

/** What the call declares gets its record on this machine; `after` again. */
function declared({ state, path, notes }: Call, after: DriveWorkflow, said: Said): DriveWorkflow {
  const note = declare(state, after, path, said);
  if (note !== '') notes.push(note);
  return after;
}

function add(call: Call): DriveWorkflow {
  const { state, args, engine } = call;
  const units = args['units'];
  if (!Array.isArray(units) || units.length === 0) refuse('add needs a list of units', 'pass args.units');
  const fields = (units as unknown[]).map((u) =>
    driveUnit(unitChecked(u, 'a unit of add', NEW_UNIT_FIELDS) as unknown as ToolUnit),
  );
  return declared(call, noteFound(state, engine.run(state, 'add', { units: fields }).state, call.repo), { units: [], root: false });
}

/** Evidence of a unit that ran stays declared: under another name the clean-up would take it for the unit's own waste. */
function assertEvidence(id: string, before: DriveWorkflow, after: DriveWorkflow): void {
  if (firstStart(before, id) === '') return;
  const now = driveOf(after).units[id]!.workspace ?? [];
  for (const { path, kind } of driveOf(before).units[id]!.workspace ?? [])
    if (kind === 'evidence' && !now.some((e) => e.kind === kind && e.path === path))
      refuse(`unit ${id} has run, and ${path} is its evidence`, 'nothing was changed; name it as evidence again, beside the other paths');
}

function update(call: Call): DriveWorkflow {
  const { state, args, engine, path, repo } = call;
  const input: Fields = {};
  const said: Said = { units: [], root: false };
  // ex-workflow has no place for the branch: it stands in bantamkit's part of the job, as after a draft
  let branch: string | undefined;
  if (args['job'] !== undefined) {
    const { branch: given, ...job }: Fields = known(args['job'], 'update.job', JOB_FIELDS);
    if (given !== undefined) {
      if (typeof given !== 'string' || given.trim() === '')
        refuse('update.job.branch must be a text', 'name the branch the units are merged into');
      branch = given as string;
    }
    const rows = job['done_rows'];
    if (rows !== undefined) {
      if (!Array.isArray(rows)) refuse('update.job.done_rows must be a list', 'pass all rows of the definition of done');
      job['done_rows'] = Object.fromEntries((rows as unknown[]).map((row, at) => [`R${at + 1}`, row]));
    }
    // ex-workflow keeps a deletable path away from the repository only when it knows it
    if (job['workspace_root'] !== undefined && driveOf(state).job.repo === undefined) job['repo'] = repo;
    if (Object.keys(job).length > 0 || branch === undefined) input['job'] = job;
  }
  said.root = isObject(input['job']) && input['job']['workspace_root'] !== undefined;
  if (args['budget'] !== undefined)
    input['budget'] = budgetOf(known(args['budget'], 'update.budget', BUDGET_FIELDS) as ToolBudget);
  if (args['units'] !== undefined) {
    const units = args['units'];
    if (!isObject(units)) refuse('update.units must be an object', 'pass {"<unit id>": {<fields>}}');
    for (const [id, fields] of Object.entries(units as Fields)) if (isObject(fields) && fields['workspace'] !== undefined) said.units.push(id);
    input['units'] = Object.fromEntries(
      Object.entries(units as Fields).map(([id, fields]) => [
        id,
        unitFields(unitChecked(fields, `update.units.${id}`, UNIT_FIELDS)),
      ]),
    );
  }
  const after =
    branch !== undefined && Object.keys(input).length === 0
      ? state
      : noteFound(state, engine.run(state, 'update', input).state, repo);
  const { job } = driveOf(after);
  if (said.root && job.workspace_root !== undefined && !(job.workspace_root === driveOf(state).job.workspace_root && rightsOf(state, path).held)) {
    const problem = rootProblem(job.workspace_root, repo, job.id, Object.values(driveOf(after).units));
    if (problem !== '') refuse(`update.job.${problem}`, 'nothing was changed');
  }
  for (const id of said.units) assertEvidence(id, state, after);
  declared(call, after, said);
  return branch === undefined ? after : writeExt(after, 'bantamkit', { ...readExt<Fields>(after, 'bantamkit'), branch });
}

// ------------------------------------------------------------------------------- the runs

const USAGE_FIELDS: Record<string, FieldType> = {
  run: 'text',
  model: 'data',
  basis: 'data',
  tokens: 'data',
  tokens_in: 'data',
  tokens_out: 'data',
  duration_ms: 'data',
  waited_ms: 'data',
  tool_uses: 'data',
  agent_id: 'data',
  cumulative: 'flag',
  note: 'data',
};

/** The names of the tool, as ex-workflow calls the figures of a correction. */
function usage({ state, args, engine }: Call): DriveWorkflow {
  const { tokens, tokens_in, tokens_out, duration_ms, waited_ms, tool_uses, cumulative, ...same } = args;
  if (tokens !== undefined && (tokens_in !== undefined || tokens_out !== undefined))
    refuse('usage has tokens and tokens_in or tokens_out', 'give the total or the two parts');
  const patch: Fields = { ...same };
  if (tokens !== undefined) Object.assign(patch, { tokensIn: tokens, split: 'unknown' });
  if (tokens_in !== undefined) patch['tokensIn'] = tokens_in;
  if (tokens_out !== undefined) patch['tokensOut'] = tokens_out;
  if (duration_ms !== undefined) patch['durationMs'] = duration_ms;
  if (waited_ms !== undefined) patch['waitedMs'] = waited_ms;
  if (tool_uses !== undefined) patch['toolUses'] = tool_uses;
  if (cumulative === true) patch['scope'] = 'cumulative';
  return engine.run(state, 'usage', patch).state;
}

// ------------------------------------------------------------------------- the other ops

/** A ceremony that takes the fields of `args` as they are, `unit` under the name `item`. */
function pass(name: JobCeremony): Op['run'] {
  return ({ state, args, engine }) => {
    const { unit, ...rest } = args;
    return engine.run(state, name, unit === undefined ? rest : { item: unit, ...rest }).state;
  };
}

function drop({ state, args, engine }: Call): DriveWorkflow {
  const { unit, reason, waiting } = args;
  if (waiting !== undefined && waiting !== 'release' && waiting !== 'drop' && waiting !== 'keep')
    refuse('drop.waiting is not a choice', 'pass "release", "drop" or "keep"');
  return engine.run(state, 'drop', {
    item: unit,
    reason,
    ...(waiting === undefined ? {} : { dependents: waiting }),
  }).state;
}

function feedback({ state, args, engine }: Call): DriveWorkflow {
  const { unit, lessons, nothing } = args;
  return engine.run(state, 'feedback', {
    item: unit,
    ...(lessons === undefined ? {} : { lessons }),
    ...(nothing === undefined ? {} : { brought_nothing: nothing }),
  }).state;
}

/** The answers to what units reported: the ceremony that ex-workflow calls `answer`. */
function lessons({ state, args, engine }: Call): DriveWorkflow {
  const { nothing, ...rest } = args;
  return engine.run(state, 'answer', nothing === undefined ? rest : { ...rest, brought_nothing: nothing }).state;
}

/** A person's answer to a question unit: ex-workflow's `resolve`, which takes any name in `by`. */
function answer({ state, args, engine, notes }: Call): DriveWorkflow {
  const { question, text, by } = args as Record<string, string>;
  if (stopsOf(state).some((p) => p.id === question))
    refuse(`"${question}" stops the whole job and is no question unit`, 'answer it with the op resume');
  const resolved = engine.methodology.ceremonies['resolve']!(state, { item: question, text, by: by!, now: engine.now });
  notes.push(...resolved.warnings.map(noteOf));
  return resolved.state;
}

function block({ state, args, engine }: Call): DriveWorkflow {
  const { unit, reason } = args as Record<string, string>;
  const { status } = getItem(state, unit!);
  if (status === 'done' || status === 'dropped')
    refuse(`unit ${unit} is ${status} and cannot be blocked`, 'block an open unit');
  return raiseBlocker(state, unit!, reason!, CALLER, CALLER, engine.now);
}

function unblock({ state, args, engine }: Call): DriveWorkflow {
  const { unit } = args as Record<string, string>;
  const open = getItem(state, unit!).blockers.filter((b) => !b.clearedAt);
  if (open.length === 0) refuse(`unit ${unit} has no open blocker`, 'nothing to unblock');
  // with the methodology, so that it keeps its own books when a run that the blocker stopped ends
  return open.reduce(
    (s, b) => clearBlocker(s, unit!, b.id, CALLER, engine.now, undefined, engine.methodology),
    state,
  );
}

/** `update` of the unit's list: ex-workflow refuses a cycle, a dropped unit and a unit that runs or ended. */
function depends({ state, args, engine }: Call): DriveWorkflow {
  const { unit, on } = args;
  if (!Array.isArray(on) || !on.every((d) => typeof d === 'string'))
    refuse('depends.on must be a list of unit ids', 'pass all units it waits for; [] for none');
  return engine.run(state, 'update', { units: { [unit as string]: { depends_on: on } } }).state;
}

function stop({ state, args, engine }: Call): DriveWorkflow {
  return raisePending(state, { kind: 'decision', question: args['question'] as string }, engine.now);
}

function resume({ state, args, engine }: Call): DriveWorkflow {
  const { text, by } = args as Record<string, string>;
  const stops = stopsOf(state);
  if (stops.length === 0) refuse('the job is not stopped', 'there is nothing to resume');
  return stops.reduce(
    (s, p) => decide(s, p.id, 'approve', by!, text!, engine.now, engine.methodology),
    state,
  );
}

function cleanup(call: Call): DriveWorkflow | null {
  const { state, args, engine, path, removed, kept } = call;
  const paths = args['paths'];
  if (paths !== undefined && !(Array.isArray(paths) && paths.every((p) => typeof p === 'string')))
    refuse('cleanup.paths must be a list of paths', 'name the paths that a person said may go');
  const unit = args['unit'] as string | undefined;
  if (unit !== undefined) getItem(state, unit);
  const cleaned = cleanJob(state, engine, path, { cleanUp }, {
    ...(unit === undefined ? {} : { unit }),
    ...(paths === undefined ? {} : { paths: paths as string[] }),
  });
  call.sweep = cleaned.sweep;
  removed.push(...cleaned.removed);
  kept.push(...cleaned.kept);
  return cleaned.state === state ? null : cleaned.state;
}

/** The declared paths that are still there and in neither list: nobody judges them after a cancel. */
function leftBehind(state: DriveWorkflow, listed: { path: string }[]): KeptPath[] {
  const seen = new Set(listed.map((l) => l.path));
  const out: KeptPath[] = [];
  for (const [id, unit] of Object.entries(driveOf(state).units))
    for (const { path, kind } of unit.workspace ?? []) {
      if (seen.has(path) || !pyLexists(absoluteOf(path))) continue;
      seen.add(path);
      const reason =
        kind === 'evidence' ? 'evidence always stays' : `unit ${id} is ${state.items[id]!.status}; the cancel leaves it as it is`;
      out.push({ unit: id, path, reason });
    }
  return out;
}

/**
 * A cancel cleans up first, in the same write: no call can do it for a closed job. What stays is
 * named and does not hold the cancel back.
 */
function close(call: Call): DriveWorkflow | null {
  const { state, args, engine, path, removed, kept, notes } = call;
  const run = pass('close');
  if (args['cancel'] !== true) return run(call);
  // ex-workflow refuses a cancel (a unit runs, no reason) before anything is deleted
  const before = notes.length;
  run(call);
  notes.length = before;
  const cleaned = cleanJob(state, engine, path, { cleanUp }, {});
  call.sweep = cleaned.sweep;
  removed.push(...cleaned.removed);
  kept.push(...cleaned.kept);
  kept.push(...leftBehind(cleaned.state, [...removed, ...kept]));
  return run({ ...call, state: cleaned.state });
}

/** The ops that end or hold one unit, with a reason. */
const UNIT_REASON: Pick<Op, 'fields' | 'required'> = {
  fields: { unit: 'text', reason: 'text' },
  required: ['unit', 'reason'],
};

const OPS: Record<ChangeOp, Op> = {
  add: { fields: { units: 'data' }, required: ['units'], run: add },
  update: { fields: { job: 'data', budget: 'data', units: 'data' }, run: update },
  agree: { fields: { text: 'text', replaces: 'text', retire: 'text' }, run: pass('agree') },
  drop: { ...UNIT_REASON, fields: { ...UNIT_REASON.fields, waiting: 'text' }, run: drop },
  release: { ...UNIT_REASON, run: pass('release') },
  assign: {
    fields: { unit: 'text', agent_id: 'text', model: 'text', note: 'text' },
    required: ['unit'],
    run: pass('assign'),
  },
  usage: { fields: USAGE_FIELDS, required: ['run'], run: usage },
  check: {
    fields: { check: 'text', passed: 'flag', mutants: 'data', unit: 'text' },
    required: ['check'],
    // `unit` only says whose tree was checked; the ceremony does not take it
    run: (call) => {
      const { unit: _unit, ...args } = call.args;
      return pass('check')({ ...call, args });
    },
  },
  measure: {
    fields: { row: 'text', n: 'data', value: 'text', closes: 'text' },
    required: ['row', 'n'],
    run: pass('measure'),
  },
  answer: { fields: { question: 'text', text: 'text', by: 'text' }, required: ['question', 'text', 'by'], run: answer },
  feedback: { fields: { unit: 'text', lessons: 'data', nothing: 'data' }, required: ['unit'], run: feedback },
  lessons: { fields: { adopt: 'data', dismiss: 'data', nothing: 'data' }, run: lessons },
  review: { fields: {}, run: pass('review') },
  block: { ...UNIT_REASON, run: block },
  unblock: { fields: { unit: 'text' }, required: ['unit'], run: unblock },
  depends: { fields: { unit: 'text', on: 'data' }, required: ['unit', 'on'], run: depends },
  cleanup: { fields: { unit: 'text', paths: 'data' }, run: cleanup },
  stop: { fields: { question: 'text' }, required: ['question'], run: stop },
  resume: { fields: { text: 'text', by: 'text' }, required: ['text', 'by'], run: resume },
  close: { fields: { cancel: 'flag', reason: 'text' }, run: close },
};

function checkArgs(name: string, op: Op, given: unknown): Fields {
  const args = known(given ?? {}, name, Object.keys(op.fields));
  for (const field of op.required ?? [])
    if (args[field] === undefined) refuse(`${name} needs "${field}"`, `pass args.${field}`);
  for (const [field, type] of Object.entries(op.fields)) {
    const value = args[field];
    if (value === undefined) continue;
    if (type === 'text' && (typeof value !== 'string' || value.trim() === ''))
      refuse(`${name}.${field} must be a text`, `pass args.${field} with something in it`);
    if (type === 'flag' && typeof value !== 'boolean')
      refuse(`${name}.${field} must be true or false`, `pass args.${field} as true or false`);
  }
  return args;
}

/** The units that are new, or whose item or fields differ. */
function changedUnits(before: DriveWorkflow, after: DriveWorkflow): string[] {
  const old = driveOf(before).units;
  const now = driveOf(after).units;
  return Object.keys(after.items).filter(
    (id) =>
      JSON.stringify(before.items[id]) !== JSON.stringify(after.items[id]) ||
      JSON.stringify(old[id]) !== JSON.stringify(now[id]),
  );
}

/**
 * Refused: a check of the repository's tree that no unit would take, so that the caller is not sent
 * from here to `complete` and back. A close check is about that tree.
 */
function assertUnitNamed(check: string, state: DriveWorkflow, repo: string): void {
  const { job, units } = driveOf(state);
  if ((job.close_checks ?? []).includes(check)) return;
  const users = Object.keys(units).filter((id) => {
    const { status } = state.items[id]!;
    return status !== 'done' && status !== 'dropped' && (units[id]!.checks ?? []).includes(check);
  });
  if (users.length === 0 || users.some((id) => treeFolderOf(units[id]!.workspace, repo) === repo)) return;
  refuse(
    `check "${check}" without args.unit is about the tree of ${repo}, and each open unit that needs it works in a worktree of its own`,
    `call again with args.unit, one of: ${users.map((id) => JSON.stringify(id)).join(', ')}`,
  );
}

/** The folder whose tree the call is about, for the ops that judge one. */
function treeAsked(name: string, args: Fields, state: DriveWorkflow, repo: string): string | undefined {
  if (name === 'check') {
    const unit = args['unit'] as string | undefined;
    if (unit === undefined) {
      assertUnitNamed(args['check'] as string, state, repo);
      return repo;
    }
    getItem(state, unit);
    return treeFolderOf(driveOf(state).units[unit]?.workspace, repo);
  }
  const closes = driveOf(state).job.close_checks ?? [];
  return name === 'close' && args['cancel'] !== true && closes.length > 0 ? repo : undefined;
}

/** The other jobs of the workspace see a closed job no more, but for its evidence. The close stands without it. */
function signOff(path: string, notes: string[]): void {
  try {
    withJob(path, (text) => {
      const state = parseState(text, path);
      signOn(state, path, true, rightsOf(state, path).held);
      forget(state, path);
      return null;
    });
  } catch (error) {
    notes.push(`the job is closed; other jobs still see it in the workspace. Why: ${refusalOf(error).reason}`);
  }
}

export function workflowChange(
  input: ChangeInput,
  measure: Measure,
  now = new Date().toISOString(),
): ChangeOutput | Refusal {
  try {
    const name = input.op;
    if (!Object.hasOwn(OPS, name)) refuse(`op "${name}" is unknown`, `ops: ${Object.keys(OPS).join(', ')}`);
    const op = OPS[name];
    const args = checkArgs(name, op, input.args);
    // read once without the lock: the facts are slow to measure, and are measured before it
    const read = openToWrite(input.state);
    const { path } = read;
    assertOpen(read.state);
    // where the file lies, never what it says: git runs there
    const { repo } = read;
    const treeFolder = treeAsked(name, args, read.state, repo);
    const root = read.job.workspace_root;
    const { facts, missing } = measure(read.state.config as ResolvedDriveConfig, {
      now,
      starts: true,
      repo,
      ...(root === undefined ? {} : { workspaceRoot: root }),
      ...(treeFolder === undefined ? {} : { treeFolder }),
    } as Parameters<Measure>[1]);
    if (treeFolder !== undefined && facts.tree === undefined)
      return {
        result: 'error',
        reason: missing.find((m) => m.includes(treeFolder)) ?? `git cannot tell the tree of ${treeFolder}; correct that, then call again`,
      };
    const notes: string[] = [];
    // a clean-up by name, and the one of a cancel, judge again what was recorded as kept
    const cleans = name === 'cleanup' || (name === 'close' && args['cancel'] === true);
    const opened = openEngine(cleans ? { ...facts, listKept: true } : facts);
    const engine: Engine = {
      ...opened,
      run: (state, ceremony, fields) => {
        const ran = opened.run(state, ceremony, fields);
        notes.push(...ran.warnings.map(noteOf));
        return ran;
      },
    };
    const removed: RemovedPath[] = [];
    const kept: KeptPath[] = [];
    let changed: string[] = [];
    let ready: string[] = [];
    let sweep = false;
    withJob(path, (text) => {
      const state = parseState(text, path);
      // again under the lock: the job may have been closed since the first read
      assertOpen(state);
      // the tree is the host's fact, never a field the caller gives
      const call: Call = {
        state,
        args: name === 'check' ? { ...args, tree: facts.tree } : args,
        engine,
        path,
        repo,
        removed,
        kept,
        notes,
      };
      const after = op.run(call);
      sweep = call.sweep === true;
      changed = after === null ? [] : changedUnits(state, after);
      ready = lookAhead(after ?? state, engine).ready;
      return after === null ? null : serialize(after);
    });
    if (root !== undefined && sweep) sweepTrash(root);
    if (name === 'close') signOff(path, notes);
    return { result: 'changed', op: name, changed, ready, removed, kept, ...(notes.length === 0 ? {} : { notes }) };
  } catch (error) {
    return refusalOf(error);
  }
}
