/**
 * `workflow_plan` (job J105, spec section 2): what could start now and why the rest waits, without
 * a lock and without a write. Also what `draft.ts` and `status.ts` share with it.
 */
import { preview, readExt, remaining, WorkflowError } from 'ex-workflow';
import type { Spent } from 'ex-workflow';
import type { DriveFacts, DriveJob, DriveWorkflow, ResolvedDriveConfig } from 'ex-workflow/drive';
import { pyCwd, pyIsAbsolute, pyJoin, pyParent } from '../memory/pyfs.js';
import { isDone, openEngine, parseState, stopsOf, toToolWords, why, type Engine } from './engine.js';
import { readJob, StoreError } from './store.js';
import type { BudgetView, HeldUnit, OpenQuestion, PlanInput, PlanOutput, Refusal, ToolBudget } from './tooltypes.js';

/** `measure` of `facts.ts`; the server passes it in, a test its own. */
export type Measure = (
  config: ResolvedDriveConfig,
  call: { now: string; starts: boolean; repo: string; workspaceRoot?: string },
) => { facts: DriveFacts; missing: string[] };

/** A path of a call, from the working directory when it is relative. */
export function absoluteOf(path: string): string {
  return pyIsAbsolute(path) ? path : pyJoin(pyCwd(), path);
}

/** The answer for a refusal of the store or of ex-workflow; any other error goes on. */
export function refusalOf(error: unknown): Refusal {
  if (error instanceof StoreError) return { result: 'error', reason: error.message };
  if (error instanceof WorkflowError) return { result: 'error', reason: why(error) };
  throw error;
}

/** A job read for a tool that writes nothing: no lock is taken. */
export interface ReadJob {
  state: DriveWorkflow;
  job: DriveJob;
  /** `<repo>/.workflow/jobs/<id>.json` without its last three parts. */
  repo: string;
}

export function openJob(path: string, most?: number): ReadJob {
  const real = absoluteOf(path);
  const state = parseState(readJob(real, most), real);
  const { job } = readExt<{ job: DriveJob }>(state, 'drive')!;
  return { state, job, repo: pyParent(pyParent(pyParent(real))) };
}

/** The open questions: question items, and the decisions that wait for a person. */
export function questionsOf(state: DriveWorkflow): OpenQuestion[] {
  const out: OpenQuestion[] = [];
  for (const item of Object.values(state.items))
    if (item.type === 'question' && item.status !== 'done' && item.status !== 'dropped')
      out.push({ id: item.id, text: item.title });
  for (const p of state.pending) out.push({ id: p.id, text: p.question });
  return out;
}

const toolBudget = ({ tokens, turns, wallclockMs }: Partial<Spent>): ToolBudget => ({
  ...(tokens === undefined ? {} : { tokens }),
  ...(turns === undefined ? {} : { turns }),
  ...(wallclockMs === undefined ? {} : { duration_ms: wallclockMs }),
});

export function budgetView(state: DriveWorkflow, job: DriveJob): BudgetView {
  const { budget, spent } = state.iterations.find((it) => it.id === job.id)!;
  return { limit: toolBudget(budget), spent: toolBudget(spent), remaining: toolBudget(remaining(budget, spent)) };
}

/**
 * What would start now (`ready`) and why each other open unit does not (`held`). Questions are
 * left out of both and take no place: `next` never starts one unless it is named.
 */
export function lookAhead(state: DriveWorkflow, engine: Engine): { ready: string[]; held: HeldUnit[] } {
  const items = engine.methodology
    .candidates(state)
    .filter((i) => i.type !== 'question')
    .map((i) => i.id);
  const seen = preview(state, engine.methodology, { now: engine.now, items });
  const held: HeldUnit[] = [];
  const told = new Set<string>();
  const hold = (unit: string, reason: string, sentence: string) => {
    if (told.has(unit) || state.items[unit]!.type === 'question') return;
    told.add(unit);
    held.push({ unit, reason, why: toToolWords(sentence) });
  };
  for (const h of seen.held) hold(h.id, h.reason, `waits for ${h.by.join(', ')}`);
  for (const s of seen.skipped) hold(s.id, s.reason, s.detail);
  // a blocked unit is no candidate, so `preview` says nothing about it
  for (const item of Object.values(state.items))
    if (item.status === 'blocked')
      hold(item.id, 'blocked', `blocked: ${item.blockers.filter((b) => !b.clearedAt).map((b) => b.reason).join('; ')}`);
  return { ready: seen.ready, held };
}

export function workflowPlan(input: PlanInput, measure: Measure, now = new Date().toISOString()): PlanOutput | Refusal {
  try {
    const { state, job, repo } = openJob(input.state);
    const { facts } = measure(state.config as ResolvedDriveConfig, {
      now,
      starts: true,
      repo,
      ...(job.workspace_root === undefined ? {} : { workspaceRoot: job.workspace_root }),
    });
    const engine = openEngine(facts);
    const { ready, held } = lookAhead(state, engine);
    const report = engine.methodology.report!(state) as {
      checks: Record<string, unknown>;
      usage: { overEstimate: string[] };
    };
    const items = Object.values(state.items);
    return {
      result: isDone(state) ? 'done' : stopsOf(state).length > 0 ? 'stopped' : 'plan',
      ready,
      held,
      running: items.filter((i) => i.status === 'in_progress').map((i) => i.id),
      questions: questionsOf(state),
      budget: budgetView(state, job),
      checks: report.checks,
      over_estimate: report.usage.overEstimate,
    };
  } catch (error) {
    return refusalOf(error);
  }
}
