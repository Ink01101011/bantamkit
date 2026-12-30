/**
 * `workflow_status` (job J105, spec sections 2 and 5): a report of one job, or one line for each job
 * of the repository. It writes nothing, takes no lock and deletes nothing; `search` is joined in the
 * server.
 */
import { readExt, WorkflowError } from 'ex-workflow';
import type { DriveWorkflow } from 'ex-workflow/drive';
import { pyCwd, pyLexists } from '../memory/pyfs.js';
import { openEngine, why } from './engine.js';
import { absoluteOf, budgetView, openJob, questionsOf, refusalOf } from './plan.js';
import { rightsOf } from './rights.js';
import { jobPath, listJobs, REPORT_MAX_BYTES, StoreError } from './store.js';
import type { JobLine, Refusal, StatusInput, StatusOutput } from './tooltypes.js';

/** What the host tells of a path that is there: its size. `lookInto` of `host.ts` is one. */
export type SizeOf = (path: string) => { bytes: number } | null;

/** A job that cannot be read stays in the list, with the reason. */
export interface ListedJob extends JobLine {
  reason?: string;
}

interface Report {
  checks: Record<string, unknown> & { unanswered?: string[] };
  usage: { tokens: unknown; unknown: string[]; overEstimate: string[] };
  claims: { slots: unknown };
  workspace: {
    remove: Array<{ item: string; path: string }>;
    kept: Array<{ item: string; path: string; reason?: string }>;
  };
}

/** Units by status; questions are no units. */
function countsOf(state: DriveWorkflow): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of Object.values(state.items))
    if (item.type !== 'question') out[item.status] = (out[item.status] ?? 0) + 1;
  return out;
}

function jobsOf(repo: string): ListedJob[] {
  const here = repo === pyCwd();
  return listJobs(repo).map((id) => {
    const path = jobPath(repo, id);
    const line = { job: id, state: here ? `.workflow/jobs/${id}.json` : path };
    try {
      return { ...line, units: countsOf(openJob(path, REPORT_MAX_BYTES).state) };
    } catch (error) {
      if (!(error instanceof StoreError || error instanceof WorkflowError)) throw error;
      return { ...line, units: {}, reason: error instanceof StoreError ? error.message : why(error) };
    }
  });
}

function oneJob(path: string, sizeOf: SizeOf, now: string): StatusOutput {
  const { state, job } = openJob(path, REPORT_MAX_BYTES);
  const engine = openEngine({ now });
  const report = engine.methodology.report!(state) as unknown as Report;
  const { units } = readExt<{ units: Record<string, { slot?: string; touches?: string[] }> }>(state, 'drive')!;
  const running = Object.values(state.items)
    .filter((i) => i.status === 'in_progress')
    .map((i) => {
      const since = i.transitions.filter((t) => t.to.status === 'in_progress').at(-1)?.at;
      const { slot, touches } = units[i.id] ?? {};
      return {
        unit: i.id,
        role: i.role,
        ...(since === undefined ? {} : { since }),
        ...(slot === undefined ? {} : { slot }),
        ...(touches === undefined ? {} : { touches }),
      };
    });
  // a folder is walked for its size, so not one that only the file names
  const { held } = rightsOf(state, absoluteOf(path));
  const leftovers: NonNullable<StatusOutput['leftovers']> = [];
  for (const { item, path: left } of [...report.workspace.remove, ...report.workspace.kept]) {
    const real = absoluteOf(left);
    if (!pyLexists(real)) continue;
    const size = held ? sizeOf(real) : null;
    leftovers.push({ unit: item, path: left, ...(size === null ? {} : { bytes: size.bytes }) });
  }
  const { unanswered = [], ...checks } = report.checks;
  return {
    result: 'status',
    job: job.id,
    units: countsOf(state),
    running,
    questions: questionsOf(state),
    usage: {
      ...budgetView(state, job),
      tokens: report.usage.tokens,
      unknown_runs: report.usage.unknown,
      over_estimate: report.usage.overEstimate,
      slots: report.claims.slots,
    },
    checks,
    feedback: {
      lessons: state.lessons
        .filter((l) => l.status === 'raised')
        .map(({ id, item, text }) => ({ id, unit: item, text })),
      unanswered,
    },
    leftovers,
  };
}

export function workflowStatus(
  input: StatusInput,
  sizeOf: SizeOf,
  now = new Date().toISOString(),
): StatusOutput | Refusal {
  try {
    if (input.state !== undefined) return oneJob(input.state, sizeOf, now);
    return { result: 'status', jobs: jobsOf(input.repo === undefined ? pyCwd() : absoluteOf(input.repo)) };
  } catch (error) {
    return refusalOf(error);
  }
}
