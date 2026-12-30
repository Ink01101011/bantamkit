/**
 * `workflow_complete` (job J105, spec section 2): records how a run ended, adds its follow-ups and
 * lessons in the same write, and then deletes what the unit left behind. When a step of the record
 * refuses, nothing is written.
 */
import { complete, fail } from 'ex-workflow';
import type { Handoff, Violation, WorkItem } from 'ex-workflow';
import type { DriveFacts, DriveWorkflow, NewDriveUnit, ResolvedDriveConfig } from 'ex-workflow/drive';
import { noteOf, openEngine, parseState, serialize, type Engine } from './engine.js';
import { treeFolderOf } from './facts.js';
import { noteFound } from './found.js';
import { cleanJob, driveOf, openToWrite, removalPlan, type Cleaner, type WritableJob } from './next.js';
import { budgetView, lookAhead, refusalOf } from './plan.js';
import { declare, rightsOf } from './rights.js';
import { repoOf, StoreError, withJob } from './store.js';
import {
  accountingOf,
  driveUnit,
  type CompleteInput,
  type CompleteOutput,
  type KeptPath,
  type Refusal,
  type RemovedPath,
  type ToolUnit,
  type ToolUsage,
} from './tooltypes.js';

/** `measure` of `facts.ts`, asked for the tree too. */
export type MeasureTree = (
  config: ResolvedDriveConfig,
  call: { now: string; starts: boolean; repo: string; workspaceRoot?: string; treeFolder?: string },
) => { facts: DriveFacts; missing: string[] };

export interface Completed extends CompleteOutput {
  /** What the caller should know: a time that was not given, an open question nobody will see. */
  notes: string[];
}

/** The unit, when it runs; else the refusal that says what to do. */
function runningUnit(state: DriveWorkflow, id: string): WorkItem {
  const item = Object.hasOwn(state.items, id) ? state.items[id]! : undefined;
  if (item === undefined) {
    const running = Object.values(state.items).filter((i) => i.status === 'in_progress');
    return fail(
      'unknown-item',
      `the job has no unit ${id}`,
      `name a running unit: ${running.map((i) => i.id).join(', ') || '(none runs)'}`,
    );
  }
  if (item.status === 'in_progress') return item;
  return fail(
    'invalid-transition',
    `unit ${id} is not running (${item.status})`,
    item.status === 'done' || item.status === 'dropped'
      ? 'its end is recorded already; correct the figures of a run with workflow_change op=usage, or add a new unit'
      : `start it with workflow_next {"units": [${JSON.stringify(id)}]}`,
  );
}

/** The folder whose tree the checks of the unit are about; nothing when no check is asked for. */
function treeFolder(state: DriveWorkflow, input: CompleteInput, repo: string): string | undefined {
  if (input.verdict !== 'done' && input.verdict !== 'needs-review') return undefined;
  const { units } = driveOf(state);
  const unit = Object.hasOwn(units, input.unit) ? units[input.unit]! : {};
  if (unit.checks === undefined || unit.checks.length === 0) return undefined;
  return treeFolderOf(unit.workspace, repo);
}

/** A refusal over a check ends with a result for the tree of this unit: that call is named. */
function withCheckCall(refusal: Refusal, unit: string): Refusal {
  if (!refusal.reason.includes('violates drive-checks')) return refusal;
  const call = `workflow_change {"op": "check", "args": {"check": <its name>, "passed": <true or false>, "unit": ${JSON.stringify(unit)}}}`;
  return { ...refusal, reason: `${refusal.reason}; the call: ${call}` };
}

/** When the current run of the unit began. */
function startOf(item: WorkItem): string {
  const starts = item.transitions.filter((t) => t.to.status === 'in_progress' && t.from.status !== 'in_progress');
  return starts[starts.length - 1]!.at;
}

interface ReportedRun {
  item: string;
  agent_id: string | null;
  basis: string;
  durationMs?: number | string;
}

/**
 * A duration that was not given is the time since the start, not 0. A cumulative reading is the
 * agent's total, so there the time of its earlier runs is added.
 */
function timed(usage: ToolUsage, state: DriveWorkflow, engine: Engine, item: WorkItem, notes: string[]): ToolUsage {
  if (usage.duration_ms !== undefined) return usage;
  const own = Math.max(0, Date.parse(engine.now) - Date.parse(startOf(item)));
  notes.push(`usage.duration_ms was not given: ${own} ms were recorded, the time from the start of the run to now`);
  let before = 0;
  if (usage.cumulative === true) {
    const { runs } = (engine.methodology.report!(state) as { usage: { runs: ReportedRun[] } }).usage;
    const named = runs.find((r) => r.item === item.id && r.basis === 'running');
    const agent = usage.agent_id ?? named?.agent_id ?? undefined;
    for (const r of runs)
      if (agent !== undefined && r.agent_id === agent && typeof r.durationMs === 'number') before += r.durationMs;
  }
  return { ...usage, duration_ms: before + own };
}

/** A follow-up as a new unit. What a review finds names the units it was found in (ex-workflow 33.8). */
function followUp(unit: ToolUnit, from: string, reviewed: string[]): NewDriveUnit {
  const made = driveUnit(unit);
  const about = reviewed.filter((id) => (unit.depends_on ?? []).includes(id));
  const affects = about.length > 0 ? about : reviewed;
  return {
    ...made,
    item: { ...made.item, parent: from, tags: ['follow-up'], ...(affects.length === 0 ? {} : { affects }) },
  };
}

/** The record of the run: the completion, then the follow-ups and what the unit reports beside its lessons. */
function record(before: DriveWorkflow, engine: Engine, path: string, item: WorkItem, input: CompleteInput, notes: string[]): DriveWorkflow {
  const { handoff } = input;
  const role = item.role!;
  const lessons = handoff.lessons ?? [];
  const given: Handoff = {
    item: item.id,
    role,
    produced: handoff.produced ?? [],
    notes: handoff.notes,
    do_not: handoff.do_not ?? [],
    open_questions: handoff.open_questions ?? [],
    verdict: input.verdict,
    // never filled in here: the number of the run going on would let the late report of an earlier one pass
    ...(input.run === undefined ? {} : { run: input.run }),
    ...(lessons.length === 0 ? {} : { lessons }),
  };
  const usage = timed(input.usage, before, engine, item, notes);
  const run = accountingOf(usage, { unit: item.id, role, startedAt: startOf(item), endedAt: engine.now });
  const warnings: Violation[] = [];
  const completed = complete(before, engine.methodology, given, run, engine.now);
  warnings.push(...completed.warnings);
  let state = completed.state;
  const added = handoff.follow_ups ?? [];
  if (added.length > 0) {
    const { units } = driveOf(before);
    const reviewed = (Object.hasOwn(units, item.id) ? units[item.id]!.reviews : undefined) ?? [];
    const more = engine.run(state, 'add', { units: added.map((u) => followUp(u, item.id, reviewed)) });
    warnings.push(...more.warnings);
    state = noteFound(state, more.state, repoOf(path));
  }
  const { nothing } = handoff;
  if (nothing !== undefined && !(Array.isArray(nothing) && nothing.every((n) => typeof n === 'string' && n.trim() !== '')))
    fail('invalid-input', 'handoff.nothing must be a list of texts', 'name each check, rule or step that was of no use; [] when there was none');
  // the lessons themselves went with the completion; an empty list leaves no trace there
  const none = handoff.lessons !== undefined && lessons.length === 0;
  if (none || nothing !== undefined) {
    const told = engine.run(state, 'feedback', {
      item: item.id,
      ...(none ? { lessons: [] } : {}),
      ...(nothing === undefined ? {} : { brought_nothing: nothing }),
    });
    warnings.push(...told.warnings);
    state = told.state;
  }
  for (const w of warnings) notes.push(noteOf(w));
  const note = added.length === 0 ? '' : declare(before, state, path, { units: [], root: false });
  if (note !== '') notes.push(note);
  return state;
}

/**
 * The clean-up has a write of its own: deleting is done only after the end of the run is on the disk.
 * If it fails, the record stands and the next call deletes.
 */
function cleanAfter(open: WritableJob, facts: DriveFacts, cleaner: Cleaner, now: string | undefined, notes: string[]) {
  const removed: RemovedPath[] = [];
  const kept: KeptPath[] = [];
  const last: DriveWorkflow[] = [];
  let sweep = false;
  try {
    withJob(open.path, (text) => {
      const engine = openEngine({ ...facts, now: now ?? new Date().toISOString() });
      const state = parseState(text, open.path);
      const cleaned = cleanJob(state, engine, open.path, cleaner);
      const changed = cleaned.state === state ? null : serialize(cleaned.state);
      last.push(cleaned.state);
      sweep = cleaned.sweep;
      removed.push(...cleaned.removed);
      kept.push(...cleaned.kept);
      return changed;
    });
  } catch (error) {
    notes.push(`the unit is recorded, its clean-up is not; the next workflow_next does it. Why: ${refusalOf(error).reason}`);
  }
  return { removed, kept, state: last[0], sweep };
}

/** `now` is for tests: without it the time is read once the lock is held. */
export function workflowComplete(input: CompleteInput, measure: MeasureTree, cleaner: Cleaner, now?: string): Completed | Refusal {
  try {
    const open = openToWrite(input.state);
    const { path, repo } = open;
    const root = open.job.workspace_root;
    // before the slow part; asked again under the lock
    runningUnit(open.state, input.unit);
    const folder = treeFolder(open.state, input, repo);
    const { facts, missing } = measure(open.state.config as ResolvedDriveConfig, {
      now: now ?? new Date().toISOString(),
      // `next_ready` says what could start
      starts: true,
      repo,
      ...(root === undefined ? {} : { workspaceRoot: root }),
      ...(folder === undefined ? {} : { treeFolder: folder }),
    });
    const notes: string[] = [];
    const states: DriveWorkflow[] = [];
    const engines: Engine[] = [];
    withJob(path, (text) => {
      const engine = openEngine({ ...facts, now: now ?? new Date().toISOString() });
      const before = parseState(text, path);
      const item = runningUnit(before, input.unit);
      if (treeFolder(before, input, repo) !== folder)
        throw new StoreError(`the checks of ${input.unit} changed while its tree was read; nothing was written; call again`);
      if (folder !== undefined && facts.tree === undefined) {
        const said = missing[missing.length - 1]!;
        throw new StoreError(said.includes('; ') ? said : `${said}; see that it is a git repository with a commit, then call again`);
      }
      const after = record(before, engine, path, item, input, notes);
      states.push(before, after);
      engines.push(engine);
      return serialize(after);
    });
    const before = states[0]!;
    const after = states[1]!;
    const engine = engines[0]!;
    const cleaned =
      removalPlan(after, engine).length === 0
        ? { removed: [], kept: [], state: undefined, sweep: rightsOf(after, path).held }
        : cleanAfter(open, facts, cleaner, now, notes);
    if (root !== undefined && cleaned.sweep) cleaner.sweepTrash(root);
    const last = cleaned.state ?? after;
    const { overEstimate } = (engine.methodology.report!(last) as { usage: { overEstimate: string[] } }).usage;
    return {
      result: 'recorded',
      unit: input.unit,
      status: after.items[input.unit]!.status,
      next_ready: lookAhead(last, engine).ready,
      created: Object.keys(after.items).filter((id) => !Object.hasOwn(before.items, id)),
      lessons: after.lessons.slice(before.lessons.length).map((l) => l.id),
      over_estimate: overEstimate,
      removed: cleaned.removed,
      kept: cleaned.kept,
      budget: budgetView(last, driveOf(last).job),
      notes,
    };
  } catch (error) {
    return withCheckCall(refusalOf(error), input.unit);
  }
}
