/**
 * `workflow_next` (job J105, spec section 2): deletes what ended units left behind, then starts
 * units and gives the brief of each as one text. Also the clean-up that `complete.ts` shares.
 */
import { fail, next, preview, readExt } from 'ex-workflow';
import { driveBrief } from 'ex-workflow/drive';
import type { DriveBrief, DriveFacts, DriveState, DriveWorkflow, ResolvedDriveConfig } from 'ex-workflow/drive';
import { pyName, pyParent } from '../memory/pyfs.js';
import { keepOf, shownOf, type Cleaned, type CleanupJob, type Keep, type PlannedPath } from './cleanup.js';
import { hasEnded, isDone, openEngine, parseState, serialize, stopsOf, toToolWords, type Engine } from './engine.js';
import { keepFound } from './found.js';
import { othersOf, signOn } from './neighbours.js';
import { absoluteOf, lookAhead, openJob, questionsOf, refusalOf, type Measure, type ReadJob } from './plan.js';
import { noteRun, rightsOf } from './rights.js';
import { jobPath, repoOf, withJob } from './store.js';
import type { KeptPath, NextInput, NextOutput, Refusal, RemovedPath, UnitBrief } from './tooltypes.js';

/** `cleanUp` and `sweepTrash` of `cleanup.ts`; the server passes them in, a test its own. */
export interface Cleaner {
  /** Under the job's lock. */
  cleanUp(plan: PlannedPath[], job: CleanupJob): Cleaned;
  /** After the lock is given back. */
  sweepTrash(workspaceRoot: string): boolean;
}

// ---------------------------------------------------------------- shared with complete.ts

export const driveOf = (state: DriveWorkflow): DriveState => readExt<DriveState>(state, 'drive')!;

/** A job read before its lock is taken, for a tool that writes. */
export interface WritableJob extends ReadJob {
  path: string;
}

/** The repository is read from the path, and files are deleted by it: another place is refused. */
export function openToWrite(given: string): WritableJob {
  const path = absoluteOf(given);
  const read = openJob(path);
  const folder = pyParent(path);
  if (pyName(folder) !== 'jobs' || pyName(pyParent(folder)) !== '.workflow')
    fail(
      'invalid-input',
      `${path} does not lie in a .workflow/jobs folder`,
      'give the path of the job file as workflow_draft or workflow_status shows it',
    );
  return { ...read, path };
}

/** What ex-workflow says may be deleted now. A job that ended takes no result of a clean-up. */
export function removalPlan(state: DriveWorkflow, engine: Engine): PlannedPath[] {
  if (driveOf(state).job.workspace_root === undefined || hasEnded(state)) return [];
  return (engine.methodology.report!(state) as { workspace: { remove: PlannedPath[] } }).workspace.remove;
}

/** The branch the units are merged into: `job.branch` of the draft, or the one a Shiftwork checkpoint names. */
function branchOf(state: DriveWorkflow): string | undefined {
  const own = readExt<{ branch?: unknown; migrated?: { repo?: { branch?: unknown } | null } }>(state, 'bantamkit');
  const branch = own?.branch ?? own?.migrated?.repo?.branch;
  return typeof branch === 'string' && branch !== '' ? branch : undefined;
}

export interface CleanedJob {
  /** The state that was given when there is nothing to record. */
  state: DriveWorkflow;
  removed: RemovedPath[];
  kept: KeptPath[];
  /** The trash of the workspace is to be deleted: it is this job's, or a person named what was just put there. */
  sweep: boolean;
}

/**
 * Deletes what may go and records it in the state. Call it under the job's lock. `asked`: the caller
 * wants the clean-up by name, for one unit or for all; what cannot go is then recorded as kept. Its
 * `paths` are those that a person confirmed: they may go without a record on this machine.
 */
export function cleanJob(
  state: DriveWorkflow,
  engine: Engine,
  file: string,
  cleaner: Pick<Cleaner, 'cleanUp'>,
  asked?: { unit?: string; paths?: string[] },
): CleanedJob {
  // also with nothing to delete: a unit may start next, and other jobs must see its paths by then
  const { held, refusal } = rightsOf(state, file, asked?.paths);
  signOn(state, file, hasEnded(state), held);
  const plan = removalPlan(state, engine).filter((p) => asked?.unit === undefined || p.item === asked.unit);
  for (const path of asked?.paths ?? [])
    if (!plan.some((p) => p.path === path))
      fail('invalid-input', `cleanup.paths names ${path}, which no ended unit declares as its own`, 'name a path as kept gives it');
  if (plan.length === 0) return { state, removed: [], kept: [], sweep: held };
  const repo = repoOf(file);
  const { job, units } = driveOf(state);
  const refs: { unit: string; ref: string }[] = [];
  for (const { type, payload } of state.events) {
    if (type !== 'item.completed') continue;
    const { id, produced } = payload as { id: string; produced: { ref: string }[] };
    for (const p of produced) refs.push({ unit: id, ref: p.ref });
  }
  const keep: Keep[] = [...keepOf(units, refs, plan), ...keepFound(state)];
  // the folder the job was opened for, should the file have moved since
  if (job.repo !== undefined) keep.push({ what: "the job's repository", path: job.repo });
  const branch = branchOf(state);
  const cleaned = cleaner.cleanUp(plan, {
    workspaceRoot: job.workspace_root!,
    repo,
    ...(branch === undefined ? {} : { branch }),
    ...(asked === undefined ? {} : { final: true }),
    owner: jobPath(repo, job.id),
    keep,
    refusal,
    others: othersOf(state, repo),
  });
  const after = cleaned.results.length === 0 ? state : engine.run(state, 'cleanup', { results: cleaned.results }).state;
  const shown = shownOf(cleaned);
  return { state: after, ...shown, sweep: held || shown.removed.some((r) => asked?.paths?.includes(r.path) === true) };
}

// ------------------------------------------------------------------------------ the brief

/** `oneLine` of `textutil.ts`, which this call of the compiler cannot import: a test holds the two equal. */
const HIDDEN = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g;
export const nameLine = (name: string): string => name.replace(HIDDEN, ' ');

const bullets = (lines: string[]): string[] => lines.map((l) => `- ${l}`);

function section(title: string, lines: string[]): string[] {
  return lines.length === 0 ? [] : ['', `## ${title}`, ...lines];
}

function madeLines(produced: { kind: string; ref: string }[]): string[] {
  return produced.length === 0 ? [] : [`Produced: ${produced.map((p) => `${p.kind} ${p.ref}`).join(', ')}`];
}

function askedLines(questions: string[]): string[] {
  return questions.length === 0 ? [] : ['Open questions:', ...bullets(questions)];
}

const reportOf = (run: number): string[] => [
  'End with a report to the agent that started you. It records the report; do not call the workflow_* tools yourself. Say:',
  `- run ${run}: give this number back, so that a late report of another run is refused`,
  '- the verdict: done, partial (stopped early), blocked (waits for something outside) or escalate (needs an answer)',
  '- notes: what the next agent must know',
  '- what you produced, each with its kind and ref, such as commit 1a2b3c4',
  '- what the next agent must not do, and new units that are needed',
  '- open questions; with done there may be none, so use escalate for one that needs an answer',
  '- lessons: what to do differently next time; say so when there is none',
  '- what brought nothing: checks, rules or steps that were of no use; say so when there is none',
];
const answerOf = (run: number): string[] => [
  `Answer the question. Your notes are the answer: the unit that asked gets them word for word. Give them to the agent that started you, and say that this was run ${run}; do not call the workflow_* tools yourself.`,
];

/** Everything an agent needs to do the unit, as one text. */
function briefText(brief: DriveBrief, state: DriveWorkflow, repo: string): string {
  const { item, role, upstream, priorHandoffs, relatedBugs, budgetRemaining, parent } = brief;
  const question = item.type === 'question';
  const run = brief.run!;
  const earlier: string[] = [];
  for (const u of upstream)
    earlier.push(`### ${u.item}: ${state.items[u.item]!.title}`, `By: ${nameLine(u.by!)}`, u.notes, ...madeLines(u.produced));
  const own: string[] = [];
  for (const p of priorHandoffs)
    own.push(`### ${p.verdict}, by ${p.role} at ${p.at}`, p.notes, ...madeLines(p.produced), ...askedLines(p.open_questions ?? []));
  const asked =
    parent === undefined
      ? []
      : [
          `Unit ${parent.item} (${state.items[parent.item]!.title}) stopped to ask this.`,
          parent.notes,
          ...madeLines(parent.produced),
          ...askedLines(parent.open_questions),
        ];
  const { tokens, turns, wallclockMs } = budgetRemaining;
  const left = [
    ...(tokens === undefined ? [] : [`${tokens} tokens`]),
    ...(turns === undefined ? [] : [`${turns} runs`]),
    ...(wallclockMs === undefined ? [] : [`${wallclockMs} ms`]),
  ];
  return [
    `# ${question ? 'Question' : 'Unit'} ${item.id}: ${item.title}`,
    `Role: ${role.name}`,
    `Run: ${run}`,
    `Repository: ${repo}`,
    ...(left.length === 0 ? [] : [`Left for the whole job: ${left.join(', ')}`]),
    ...(item.description === undefined ? [] : ['', toToolWords(item.description)]),
    ...section('What holds', bullets(brief.invariants.map(toToolWords))),
    ...section('Do not', bullets(brief.do_not)),
    ...section('Accepted when', bullets(brief.acceptance)),
    ...section('Who asks', asked),
    ...section('From the units before this one', earlier),
    ...section('Earlier runs of this unit', own),
    ...section('Known bugs near it', bullets(relatedBugs.map((b) => `${b.id}: ${b.title}`))),
    ...section('When you finish', question ? answerOf(run) : reportOf(run)),
    '',
  ].join('\n');
}

// -------------------------------------------------------------------------------- the tool

/** The units to start: the named ones, all or none, else the first `max` that are ready. */
function chosen(state: DriveWorkflow, engine: Engine, input: NextInput): string[] {
  const { units, max } = input;
  if (units === undefined) return lookAhead(state, engine).ready.slice(0, max ?? 1);
  const named = [...new Set(units)];
  if (named.length === 0) fail('invalid-input', 'units names no unit', 'name the units to start, or leave units out');
  const seen = preview(state, engine.methodology, { now: engine.now, items: named, max: max ?? named.length });
  if (seen.ready.length === named.length) return seen.ready;
  const reasons = seen.skipped.map((s) => {
    const item = state.items[s.id]!;
    if (s.reason !== 'not-candidate') return `${s.id}: ${toToolWords(s.detail)}`;
    const open = item.blockers.filter((b) => b.clearedAt === undefined).map((b) => b.reason);
    return `${s.id}: it is ${item.status}${open.length === 0 ? '' : ` (${open.join(', ')})`}`;
  });
  return fail(
    'invalid-input',
    `not every named unit can start: ${reasons.join(' | ')}`,
    'nothing was started; name only units that workflow_plan lists as ready, or leave units out',
  );
}

/** One call under the lock: what the file becomes (`null`: it stays as it is) and the answer. */
function step(before: DriveWorkflow, engine: Engine, path: string, input: NextInput, cleaner: Cleaner): { text: string | null; answer: NextOutput; sweep: boolean } {
  const stopped = stopsOf(before).length > 0;
  const done = isDone(before);
  // refused before anything is deleted; the clean-up changes nothing about who may start
  const ready = done || stopped ? [] : chosen(before, engine, input);
  const cleaned = cleanJob(before, engine, path, cleaner);
  let state = cleaned.state;
  const briefs: UnitBrief[] = [];
  if (ready.length > 0) {
    const started = next(state, engine.methodology, { now: engine.now, items: ready });
    if (started.briefs.length > 0) state = started.state;
    noteRun(state, path, started.briefs.map((b) => b.item.id));
    const models = driveOf(state).job.models ?? {};
    for (const b of started.briefs) {
      const role = b.role.id;
      briefs.push({
        unit: b.item.id,
        role,
        models: Object.hasOwn(models, role) ? models[role]! : [],
        text: briefText(driveBrief(state, b), state, repoOf(path)),
      });
    }
  }
  return {
    sweep: cleaned.sweep,
    text: state === before ? null : serialize(state),
    answer: {
      result: done ? 'done' : stopped ? 'stopped' : briefs.length > 0 ? 'started' : 'waiting',
      briefs,
      // as it is after the start, so that a unit is held only by what really runs
      held: done ? [] : lookAhead(state, engine).held,
      questions: questionsOf(state),
      removed: cleaned.removed,
      kept: cleaned.kept,
    },
  };
}

/** `now` is for tests: without it the time is read once the lock is held. */
export function workflowNext(input: NextInput, measure: Measure, cleaner: Cleaner, now?: string): NextOutput | Refusal {
  try {
    const { path, state, job, repo } = openToWrite(input.state);
    const root = job.workspace_root;
    // slow, so before the lock
    const facts: DriveFacts = measure(state.config as ResolvedDriveConfig, {
      now: now ?? new Date().toISOString(),
      starts: true,
      repo,
      ...(root === undefined ? {} : { workspaceRoot: root }),
    }).facts;
    const answers: NextOutput[] = [];
    let sweeps = false;
    withJob(path, (text) => {
      const engine = openEngine({ ...facts, now: now ?? new Date().toISOString() });
      const { text: changed, answer, sweep } = step(parseState(text, path), engine, path, input, cleaner);
      answers.push(answer);
      sweeps = sweep;
      return changed;
    });
    if (root !== undefined && sweeps) cleaner.sweepTrash(root);
    return answers[0]!;
  } catch (error) {
    return refusalOf(error);
  }
}
