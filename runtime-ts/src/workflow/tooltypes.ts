/**
 * What the six workflow tools take and answer (job J105, spec section 2), and the conversions
 * between the names of the tools (`depends_on`, `duration_ms`) and those of ex-workflow. Only what
 * more than one tool needs stands here.
 */
import { fail, type Accounting, type Budget, type Verdict } from 'ex-workflow';
import type { DriveJob, DriveUnit, NewDriveUnit } from 'ex-workflow/drive';

// ------------------------------------------------------------------------------- input

export interface ToolWorkspacePath {
  path: string;
  kind: 'temp' | 'build' | 'worktree' | 'evidence';
}

/** The fields of a unit that may change later (`workflow_change` op update). */
export interface ToolUnitFields {
  brief_path?: string;
  verify?: string;
  touches?: string[];
  reviews?: string[];
  checks?: string[];
  slot?: 'heavy' | 'light' | 'alone';
  estimate?: { tokens?: number; duration_ms?: number };
  workspace?: ToolWorkspacePath[];
  irreversible?: boolean;
  prove?: string;
}

/** A unit as `workflow_draft`, `workflow_change` op add and `handoff.follow_ups` take it. */
export interface ToolUnit extends ToolUnitFields {
  id: string;
  title: string;
  role?: string;
  depends_on?: string[];
}

export interface ToolBudget {
  tokens?: number;
  duration_ms?: number;
  turns?: number;
}

export interface ToolJob {
  id: string;
  goal: string;
  done?: string;
  constraints?: string[];
  notes?: string;
  do_not?: string[];
  models?: Record<string, string[]>;
  budget?: ToolBudget;
  agreements?: string[];
  checks?: DriveJob['checks'];
  close_checks?: string[];
  done_rows?: Array<{ text: string; n: number; of: number; value?: string; closes?: string }>;
  workspace_root?: string;
  /** The branch the units are merged into; without it only HEAD of the repository counts. */
  branch?: string;
}

export interface ToolConfig {
  heavy_slots?: number;
  light_slots?: number;
  concurrency?: number;
  min_free_memory_bytes?: number;
  min_idle_cpu_percent?: number;
  min_free_disk_bytes?: number;
  max_wait_ms?: number;
  over_estimate?: number;
  review_every_merges?: number;
  review_every_ms?: number;
  feedback?: boolean;
}

export interface ToolLesson {
  text: string;
  scope: 'policy' | 'skill' | 'memory' | 'spec' | 'review';
}

export interface ToolHandoff {
  notes: string;
  produced?: Array<{ kind: string; ref: string }>;
  do_not?: string[];
  open_questions?: string[];
  follow_ups?: ToolUnit[];
  lessons?: ToolLesson[];
  /** Checks, rules or steps that were of no use, as `workflow_change` op feedback takes them; `[]`: none. */
  nothing?: string[];
}

export interface ToolUsage {
  model: string;
  basis: 'actual' | 'estimated' | 'unknown';
  /** One total, when input and output are not known apart. */
  tokens?: number;
  tokens_in?: number;
  tokens_out?: number;
  duration_ms?: number;
  waited_ms?: number;
  tool_uses?: number;
  agent_id?: string;
  /** The figures are the agent's total so far. */
  cumulative?: boolean;
  note?: string;
}

export interface DraftInput {
  repo?: string;
  job?: ToolJob;
  units?: ToolUnit[];
  config?: ToolConfig;
  from?: string;
  write?: boolean;
}
export interface PlanInput {
  state: string;
}
export interface NextInput {
  state: string;
  units?: string[];
  max?: number;
}
export interface CompleteInput {
  state: string;
  unit: string;
  /** The number in the brief that the agent worked from. */
  run?: number;
  verdict: Verdict;
  handoff: ToolHandoff;
  usage: ToolUsage;
}
export interface StatusInput {
  state?: string;
  repo?: string;
  search?: string;
}
export type ChangeOp =
  | 'add'
  | 'update'
  | 'agree'
  | 'drop'
  | 'release'
  | 'assign'
  | 'usage'
  | 'check'
  | 'measure'
  | 'answer'
  | 'feedback'
  | 'lessons'
  | 'review'
  | 'block'
  | 'unblock'
  | 'depends'
  | 'cleanup'
  | 'stop'
  | 'resume'
  | 'close';
export interface ChangeInput {
  state: string;
  op: ChangeOp;
  args?: Record<string, unknown>;
}

// ------------------------------------------------------------------------------ output

/** Every refusal of every tool: nothing was written. */
export interface Refusal {
  result: 'error';
  reason: string;
}
export interface HeldUnit {
  unit: string;
  reason: string;
  why: string;
}
/** An open question; `id` is what `workflow_change` op answer takes as `question`. */
export interface OpenQuestion {
  id: string;
  text: string;
}
export interface RemovedPath {
  unit: string;
  path: string;
  bytes: number;
}
export interface KeptPath {
  unit: string;
  path: string;
  reason: string;
  bytes?: number;
}
export interface BudgetView {
  limit: ToolBudget;
  spent: ToolBudget;
  remaining: ToolBudget;
}
export interface UnitBrief {
  unit: string;
  role: string;
  models: string[];
  /** Given to the agent word for word. */
  text: string;
}

export interface DraftOutput {
  result: 'draft' | 'written';
  state: string;
  units: number;
  ready: string[];
  refused: string[];
  notes: string[];
  /** The limits the job gets, defaults filled in. */
  config?: ToolConfig;
}
export interface PlanOutput {
  result: 'plan' | 'stopped' | 'done';
  ready: string[];
  held: HeldUnit[];
  running: string[];
  questions: OpenQuestion[];
  budget: BudgetView;
  checks: Record<string, unknown>;
  over_estimate: string[];
}
export interface NextOutput {
  result: 'started' | 'waiting' | 'stopped' | 'done';
  briefs: UnitBrief[];
  held: HeldUnit[];
  questions: OpenQuestion[];
  removed: RemovedPath[];
  kept: KeptPath[];
}
export interface CompleteOutput {
  result: 'recorded';
  unit: string;
  status: string;
  next_ready: string[];
  created: string[];
  lessons: string[];
  over_estimate: string[];
  removed: RemovedPath[];
  kept: KeptPath[];
  budget: BudgetView;
}
export interface JobLine {
  job: string;
  state: string;
  units: Record<string, number>;
}
export interface StatusOutput {
  result: 'status';
  jobs?: JobLine[];
  job?: string;
  units?: Record<string, number>;
  running?: Array<Record<string, unknown>>;
  questions?: OpenQuestion[];
  usage?: Record<string, unknown>;
  checks?: Record<string, unknown>;
  feedback?: Record<string, unknown>;
  leftovers?: Array<{ unit: string; path: string; bytes?: number }>;
  matches?: Array<Record<string, unknown>>;
}
export interface ChangeOutput {
  result: 'changed';
  op: ChangeOp;
  changed: string[];
  ready: string[];
  removed: RemovedPath[];
  kept: KeptPath[];
  /** The warnings of the ceremony; left out when there is none. */
  notes?: string[];
}

// ------------------------------------------------------------------- tool to ex-workflow

/** The fields of a unit under ex-workflow's names; only those that were given. */
export function unitFields(fields: ToolUnitFields): DriveUnit {
  const out: DriveUnit = {};
  if (fields.brief_path !== undefined) out.brief_path = fields.brief_path;
  if (fields.verify !== undefined) out.verify = fields.verify;
  if (fields.touches !== undefined) out.touches = fields.touches;
  if (fields.reviews !== undefined) out.reviews = fields.reviews;
  if (fields.checks !== undefined) out.checks = fields.checks;
  if (fields.slot !== undefined) out.slot = fields.slot;
  if (fields.estimate !== undefined) {
    const { tokens, duration_ms: durationMs } = fields.estimate;
    out.estimate = {
      ...(tokens === undefined ? {} : { tokens }),
      ...(durationMs === undefined ? {} : { durationMs }),
    };
  }
  if (fields.workspace !== undefined) out.workspace = fields.workspace;
  if (fields.irreversible !== undefined) out.irreversible = fields.irreversible;
  if (fields.prove !== undefined) out.prove = fields.prove;
  return out;
}

/**
 * A new unit for the ceremonies `open` and `add`. A unit without a slot counts for no limit in
 * ex-workflow, so the tool's default `light` is written out. A missing role is left out: ex-workflow
 * then picks the reviewer for a unit that reviews and the implementer for the others.
 */
export function driveUnit(unit: ToolUnit): NewDriveUnit {
  return {
    item: {
      id: unit.id,
      title: unit.title,
      ...(unit.role === undefined ? {} : { role: unit.role }),
      ...(unit.depends_on === undefined ? {} : { dependsOn: unit.depends_on }),
    },
    unit: { slot: 'light', ...unitFields(unit) },
  };
}

export function budgetOf(budget: ToolBudget): Budget {
  const { tokens, turns, duration_ms: wallclockMs } = budget;
  return {
    ...(tokens === undefined ? {} : { tokens }),
    ...(turns === undefined ? {} : { turns }),
    ...(wallclockMs === undefined ? {} : { wallclockMs }),
  };
}

/** `run` of the accounting that `complete()` takes for a drive unit. ex-workflow does not export
 * the types yet; when it does, `RunFacts` and `DriveAccounting` replace these two. */
export interface RunFacts {
  basis: ToolUsage['basis'];
  scope?: 'cumulative';
  split?: 'unknown';
  agent_id?: string;
  toolUses?: number;
  waitedMs?: number;
  note?: string;
}
export interface DriveAccounting extends Accounting {
  run: RunFacts;
}

/** The run that ended: `startedAt` from the state, `endedAt` from the clock. */
export interface EndedRun {
  unit: string;
  role: string;
  startedAt: string;
  endedAt: string;
}

function tokensOf(usage: ToolUsage): { tokensIn: number; tokensOut: number; split: boolean } {
  const { basis, tokens, tokens_in: given, tokens_out: made } = usage;
  const refuse = (what: string, fix: string): never => fail('accounting-invalid', what, fix);
  if (basis === 'unknown') {
    if (tokens !== undefined || given !== undefined || made !== undefined)
      refuse(
        'usage has tokens and basis "unknown"',
        'use basis "actual" or "estimated", or leave the tokens out',
      );
    // 0 tokens with `estimate`: ex-workflow charges what the unit was expected to use
    return { tokensIn: 0, tokensOut: 0, split: true };
  }
  const total = given !== undefined && made !== undefined ? given + made : tokens;
  if ((given === undefined) !== (made === undefined))
    refuse(
      'usage has only one of tokens_in and tokens_out',
      'give both, or one total in usage.tokens',
    );
  if (tokens !== undefined && tokens !== total)
    refuse(
      `usage.tokens is ${tokens}, but tokens_in and tokens_out make ${total}`,
      'give the total or the two parts',
    );
  if (total === undefined || total === 0)
    return refuse(
      `usage has basis "${basis}" and no tokens`,
      'give usage.tokens, or basis "unknown" when the host shows no number',
    );
  return given !== undefined && made !== undefined
    ? { tokensIn: given, tokensOut: made, split: true }
    : { tokensIn: total, tokensOut: 0, split: false };
}

/** The accounting of a run for `complete()`. A duration that was not given is 0: nothing measured it. */
export function accountingOf(usage: ToolUsage, ended: EndedRun): DriveAccounting {
  const { tokensIn, tokensOut, split } = tokensOf(usage);
  const run: RunFacts = { basis: usage.basis };
  if (usage.cumulative === true) run.scope = 'cumulative';
  if (!split) run.split = 'unknown';
  if (usage.agent_id !== undefined) run.agent_id = usage.agent_id;
  if (usage.tool_uses !== undefined) run.toolUses = usage.tool_uses;
  if (usage.waited_ms !== undefined) run.waitedMs = usage.waited_ms;
  if (usage.note !== undefined) run.note = usage.note;
  return {
    item: ended.unit,
    role: ended.role,
    model: usage.model,
    tokensIn,
    tokensOut,
    durationMs: usage.duration_ms ?? 0,
    startedAt: ended.startedAt,
    endedAt: ended.endedAt,
    ...(usage.basis === 'actual' ? {} : { estimate: true }),
    run,
  };
}
