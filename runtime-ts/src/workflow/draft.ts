/**
 * `workflow_draft` (job J105, spec sections 2, 6 and 7): a new job from the units a planner wrote.
 * Every problem of the draft comes in one answer; it is a dry run unless `write` is true, and a job
 * file is never overwritten. With `from` the job comes from a Shiftwork checkpoint instead
 * (`migrate.ts`); the checkpoint and its log are only read.
 */
import { assertId, readExt, WorkflowError, writeExt } from 'ex-workflow';
import type { DriveConfig, DriveJob, DriveWorkflow } from 'ex-workflow/drive';
import {
  pyCwd,
  pyIsAbsolute,
  pyIsFile,
  pyJoin,
  pyLexists,
  PyOSError,
  PyUnicodeDecodeError,
} from '../memory/pyfs.js';
import { readRegularText } from '../regularfile.js';
import { configOf, halfPair, openEngine, serialize, why, type Machine } from './engine.js';
import { noteFound } from './found.js';
import { fileSize } from './host.js';
import { migrate } from './migrate.js';
import { absoluteOf, lookAhead, refusalOf, type Measure } from './plan.js';
import { declare, rootProblem } from './rights.js';
import { createJob, JOB_READ_MAX_BYTES, jobPath, outsideProblem, pyOSErrorAt } from './store.js';
import {
  budgetOf,
  driveUnit,
  type DraftInput,
  type DraftOutput,
  type Refusal,
  type ToolConfig,
  type ToolJob,
  type ToolUnit,
} from './tooltypes.js';

/** A draft with problems: `refused` names all of them, and nothing was written. */
export interface RefusedDraft extends Refusal {
  state: string;
  units: number;
  ready: string[];
  refused: string[];
  notes: string[];
}

/**
 * The old schema's answer on the text of a checkpoint: what is wrong, or null. The server passes it in
 * (`schemaError` with `shiftwork-checkpoint`): that check is a flat module's, which `workflow/` never imports.
 */
export type CheckpointProblem = (text: string) => string | null;

export function workflowDraft(
  input: DraftInput,
  machine: Machine,
  measure: Measure,
  now = new Date().toISOString(),
  problemOf?: CheckpointProblem,
): DraftOutput | RefusedDraft | Refusal {
  try {
    if (input.from !== undefined) {
      if (input.job !== undefined || input.units !== undefined)
        return refuse('from converts a checkpoint and takes no job or units; leave them out');
      return fromCheckpoint(input, input.from, machine, measure, now, problemOf);
    }
    const { job, units } = input;
    if (job === undefined || units === undefined)
      return refuse('workflow_draft needs job and units, or from; give one of the two');
    return fromUnits(input, job, units, machine, measure, now);
  } catch (error) {
    return refusalOf(error);
  }
}

const refuse = (reason: string): Refusal => ({ result: 'error', reason });

/** Where the job goes, and how the answer names it: relative when it lies in the working directory. */
function placeOf(repo: string, id: string): { path: string; shown: string } {
  const path = jobPath(repo, id);
  return { path, shown: path === jobPath(pyCwd(), id) ? `.workflow/jobs/${id}.json` : path };
}

function fromUnits(
  input: DraftInput,
  job: ToolJob,
  units: ToolUnit[],
  machine: Machine,
  measure: Measure,
  now: string,
): DraftOutput | RefusedDraft {
  const repo = input.repo === undefined ? pyCwd() : absoluteOf(input.repo);
  const refused: string[] = [];
  const notes: string[] = [];
  const rejected = (state: string): RefusedDraft => ({
    result: 'error',
    reason: `the draft has ${refused.length} problem(s); correct all that refused lists, then call again`,
    state,
    units: units.length,
    ready: [],
    refused,
    notes,
  });
  let place = { path: '', shown: '' };
  try {
    place = placeOf(repo, job.id);
    if (pyLexists(place.path))
      refused.push(`${place.path} exists; a job is never overwritten: use another job.id`);
    const outside = outsideProblem(place.path);
    if (outside !== '') refused.push(outside);
  } catch (error) {
    if (!(error instanceof WorkflowError)) throw error;
    refused.push(why(error));
  }
  refused.push(...problemsOf(units, job, repo));
  const root = job.workspace_root;
  // what is no absolute path ex-workflow refuses
  if (root !== undefined && pyIsAbsolute(root)) {
    const problem = rootProblem(root, repo, job.id, units);
    if (problem !== '') refused.push(`job.${problem}`);
  }
  if (refused.length > 0) return rejected(place.shown);

  const config = configOf(input.config ?? {}, machine, job.workspace_root);
  const { facts, missing } = measure(config as Parameters<Measure>[0], {
    now,
    starts: true,
    repo,
    ...(job.workspace_root === undefined ? {} : { workspaceRoot: job.workspace_root }),
  });
  notes.push(...missing);
  const engine = openEngine(facts, config);
  let state: DriveWorkflow;
  let ready: string[];
  try {
    state = engine.open(openInput(job, units, repo)).state;
    // ex-workflow has no place for it; the clean-up asks whether a worktree is merged there
    if (job.branch !== undefined) state = writeExt(state, 'bantamkit', { branch: job.branch });
    state = noteFound(null, state, repo);
    ready = lookAhead(state, engine).ready;
  } catch (error) {
    if (!(error instanceof WorkflowError)) throw error;
    refused.push(why(error));
    return rejected(place.shown);
  }
  const write = input.write === true;
  if (write) {
    createJob(place.path, serialize(state));
    const note = declare(null, state, place.path, { units: [], root: true });
    if (note !== '') notes.push(note);
  }
  return {
    result: write ? 'written' : 'draft',
    state: place.shown,
    units: units.length,
    ready,
    refused: [],
    notes,
    ...(write ? {} : { config: shownConfig(config) }),
  };
}

function fromCheckpoint(
  input: DraftInput,
  from: string,
  machine: Machine,
  measure: Measure,
  now: string,
  problemOf: CheckpointProblem | undefined,
): DraftOutput | Refusal {
  // without the check a damaged file could be converted, so there is no way around it
  if (problemOf === undefined)
    return refuse('this server cannot check a Shiftwork checkpoint; update bantamkit, then call again');
  const repo = input.repo === undefined ? pyCwd() : absoluteOf(input.repo);
  const path = pyIsAbsolute(from) ? from : pyJoin(repo, from);
  const text = oldText(path);
  if (typeof text !== 'string') return text;
  const problem = problemOf(text);
  if (problem !== null) return notCheckpoint(path, problem);
  let checkpoint: unknown;
  try {
    checkpoint = JSON.parse(text);
  } catch {
    // the schema check also finds an object inside other text
    return notCheckpoint(path, 'it is not JSON');
  }

  const log = `${pyJoin(path)}.log.jsonl`;
  const logText = pyLexists(log) ? oldText(log) : '';
  if (typeof logText !== 'string') return logText;
  const config = configOf(input.config ?? {}, machine);
  const { state, notes } = migrate(checkpoint, logText.split('\n'), now, config);
  const converted = serialize(state);
  if (halfPair(converted)) return refuse(`${path} or its log holds a lone surrogate, which is not text; nothing was written; correct it, or give another file`);
  const { job } = readExt<{ job: DriveJob }>(state, 'drive')!;
  const place = placeOf(repo, job.id);
  if (pyLexists(place.path))
    return refuse(`${place.path} exists; a job is never overwritten: go on with that job, or move it away first`);
  const outside = outsideProblem(place.path);
  if (outside !== '') return refuse(outside);

  const { facts, missing } = measure(state.config as Parameters<Measure>[0], { now, starts: true, repo });
  const ready = lookAhead(state, openEngine(facts)).ready;
  const write = input.write === true;
  if (write) createJob(place.path, converted);
  return {
    result: write ? 'written' : 'draft',
    state: place.shown,
    units: (checkpoint as { plan: { units: unknown[] } }).plan.units.length,
    ready,
    refused: [],
    notes: [...notes, ...missing],
    ...(write ? {} : { config: shownConfig(config) }),
  };
}

const notCheckpoint = (path: string, problem: string): Refusal =>
  refuse(`${path} is not a Shiftwork checkpoint: ${problem}; nothing was written; correct it, or give another file`);

/** The text of the old checkpoint or of its log; both are only read. */
function oldText(path: string): string | Refusal {
  if ((fileSize(path) ?? 0) > JOB_READ_MAX_BYTES) return refuse(`${path} is over ${JOB_READ_MAX_BYTES / 1_000_000} MB, so it is not read; nothing was written`);
  try {
    return readRegularText(path);
  } catch (e) {
    if (e instanceof PyUnicodeDecodeError)
      return refuse(`${path} is not UTF-8 text; nothing was written; restore the file from a copy`);
    if (!(e instanceof PyOSError)) throw e;
    return refuse(`${path} could not be read: ${pyOSErrorAt(e, path)}; nothing was written; correct that, then call again`);
  }
}

/** The input of the ceremony `open`. */
function openInput(job: ToolJob, units: ToolUnit[], repo: string): Record<string, unknown> {
  const { id, goal, done, constraints, notes, do_not, models, checks, close_checks, done_rows } = job;
  const root = job.workspace_root;
  const fields: Record<string, unknown> = { id, goal, done, constraints, notes, do_not, models, checks, close_checks };
  if (done_rows !== undefined)
    fields['done_rows'] = Object.fromEntries(done_rows.map((row, at) => [`R${at + 1}`, row]));
  // ex-workflow keeps a deletable path away from the repository and the briefs only when it knows it
  if (root !== undefined) Object.assign(fields, { workspace_root: root, repo });
  return {
    job: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)),
    ...(job.budget === undefined ? {} : { budget: budgetOf(job.budget) }),
    ...(job.agreements === undefined ? {} : { agreements: job.agreements }),
    units: units.map(driveUnit),
  };
}

function shownConfig(config: DriveConfig): ToolConfig {
  const shown: Record<string, unknown> = {
    heavy_slots: config.claims?.heavySlots,
    light_slots: config.claims?.lightSlots,
    concurrency: config.concurrency,
    min_free_memory_bytes: config.claims?.minFreeMemoryBytes,
    min_idle_cpu_percent: config.claims?.minIdleCpuPercent,
    min_free_disk_bytes: config.workspace?.minFreeDiskBytes,
    max_wait_ms: config.claims?.maxWaitMs,
    over_estimate: config.usage?.overEstimate,
    review_every_merges: config.review?.everyMerges,
    review_every_ms: config.review?.everyMs,
    feedback: config.checks?.feedback,
  };
  return Object.fromEntries(Object.entries(shown).filter(([, v]) => v !== undefined));
}

/** Every problem of the units that can be seen without ex-workflow, which stops at its first. */
function problemsOf(units: ToolUnit[], job: ToolJob, repo: string): string[] {
  const out: string[] = [];
  const count = new Map<string, number>();
  for (const u of units) count.set(u.id, (count.get(u.id) ?? 0) + 1);
  for (const [id, n] of count) {
    if (n > 1) out.push(`unit "${id}" is given ${n} times; give each unit its own id`);
    try {
      assertId(id, 'unit id');
    } catch (error) {
      if (!(error instanceof WorkflowError)) throw error;
      out.push(why(error));
    }
  }
  for (const u of units) {
    for (const [field, names] of [['depends on', u.depends_on], ['reviews', u.reviews]] as const)
      for (const name of names ?? [])
        if (!count.has(name)) out.push(`unit "${u.id}" ${field} the unknown unit "${name}"; add that unit or take it out`);
    for (const name of u.checks ?? [])
      if (job.checks === undefined || !Object.hasOwn(job.checks, name))
        out.push(`unit "${u.id}" names the unknown check "${name}"; add it to job.checks or take it out`);
    const brief = u.brief_path;
    if (brief !== undefined && !pyIsFile(pyIsAbsolute(brief) ? brief : pyJoin(repo, brief)))
      out.push(`unit "${u.id}" has no brief file at ${brief}; write it first, or take brief_path out`);
  }
  const waiting = cycleOf(units);
  if (waiting.length > 0)
    out.push(`units ${waiting.join(', ')} wait for each other; remove one of the dependencies`);
  return out;
}

/** The units on a dependency cycle (or between two), in the order given; no recursion. */
function cycleOf(units: ToolUnit[]): string[] {
  const waits = new Map<string, Set<string>>();
  for (const u of units) waits.set(u.id, new Set([...(waits.get(u.id) ?? []), ...(u.depends_on ?? [])]));
  const needed = new Map<string, Set<string>>();
  for (const id of waits.keys()) needed.set(id, new Set());
  for (const [id, deps] of waits) {
    for (const d of deps) {
      if (waits.has(d)) needed.get(d)!.add(id);
      else deps.delete(d);
    }
  }
  // take away what waits for nothing, then what nothing waits for: the rest goes round
  for (const [edges, back] of [[waits, needed], [needed, waits]] as const) {
    const free = [...edges.keys()].filter((id) => edges.get(id)!.size === 0);
    for (let id = free.pop(); id !== undefined; id = free.pop()) {
      edges.delete(id);
      for (const other of back.get(id) ?? []) {
        const left = edges.get(other);
        if (left !== undefined && left.delete(id) && left.size === 0) free.push(other);
      }
    }
  }
  return [...waits.keys()].filter((id) => needed.has(id));
}
