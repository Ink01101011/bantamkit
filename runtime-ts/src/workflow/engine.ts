/**
 * The way into ex-workflow (job J105, spec sections 1, 3, 6 and 8): the `drive` methodology for one
 * call, a job file read and written, the limits of a new job, and the text of a refusal. It opens no
 * file and measures nothing: the store hands over text, the host the facts.
 */
import { WorkflowError, fail, init, readExt } from 'ex-workflow';
import type { ApplyResult, Methodology } from 'ex-workflow';
import { drive } from 'ex-workflow/drive';
import type {
  DriveConfig,
  DriveFacts,
  DriveWorkflow,
  ResolvedDriveConfig,
} from 'ex-workflow/drive';
import { validate, workflowStateSchema } from 'ex-workflow/schema';
import type { JsonSchemaDocument } from 'ex-workflow/schema';
import type { ToolConfig } from './tooltypes.js';

/** The role that acts for the caller of the tools: it holds every right the ceremonies ask for. */
const CALLER = 'planner';

/** The ceremonies of a job that is open. */
export type JobCeremony =
  | 'add'
  | 'update'
  | 'agree'
  | 'release'
  | 'drop'
  | 'close'
  | 'assign'
  | 'usage'
  | 'cleanup'
  | 'check'
  | 'measure'
  | 'feedback'
  | 'answer'
  | 'review';

export interface Engine {
  /** For `next`, `preview`, `complete` and the other functions of ex-workflow. */
  methodology: Methodology<ResolvedDriveConfig, 'drive'>;
  /** The one time of this call; pass it to those functions too. */
  now: string;
  /** A new state with the job opened: `{ job, budget?, agreements?, units? }`. */
  open(input: Record<string, unknown>): ApplyResult<'drive'>;
  /** One ceremony on a state whose job is open. */
  run(state: DriveWorkflow, ceremony: JobCeremony, input: Record<string, unknown>): ApplyResult<'drive'>;
}

/**
 * The engine of ONE call: `drive` keeps the facts it was made with, so an engine that outlived its
 * call would decide on old ones. `config` is only for `open`; an open job has its own.
 */
export function openEngine(facts: DriveFacts, config: DriveConfig = {}): Engine {
  const now = facts.now ?? new Date().toISOString();
  const methodology = drive({ ...facts, now });
  const ceremony = (
    state: DriveWorkflow,
    name: string,
    input: Record<string, unknown>,
  ): ApplyResult<'drive'> => methodology.ceremonies[name]!(state, { ...input, by: CALLER, now });
  return {
    methodology,
    now,
    open: (input) => ceremony(init({ methodology, config, now }).state, 'open', input),
    run: ceremony,
  };
}

// ------------------------------------------------------------------- where a job stands

/** Has the job been closed? ex-workflow takes no ceremony then, and its core functions do not ask. */
export function hasEnded(state: DriveWorkflow): boolean {
  const { id } = readExt<{ job: { id: string } }>(state, 'drive')!.job;
  return state.iterations.some((it) => it.id === id && it.endedAt !== undefined);
}

/** Closed, or every unit of it is done or dropped. */
export function isDone(state: DriveWorkflow): boolean {
  const items = Object.values(state.items);
  return hasEnded(state) || (items.length > 0 && items.every((i) => i.status === 'done' || i.status === 'dropped'));
}

/** What stops the whole job: the decisions that belong to no unit. The op `resume` answers them. */
export function stopsOf(state: DriveWorkflow): DriveWorkflow['pending'] {
  return state.pending.filter((p) => p.item === undefined);
}

// ------------------------------------------------------------------------------ the file

/** ex-workflow's schema for a state whose methodology is `drive`. It names the built-in ones only;
 * when it exports `driveStateSchema`, that replaces the body. */
function stateSchema(): JsonSchemaDocument {
  const { definitions } = workflowStateSchema;
  return {
    ...workflowStateSchema,
    definitions: { ...definitions, MethodologyName: { type: 'string', enum: ['drive'] } },
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The three parts that a Shiftwork checkpoint has and a state of ex-workflow never has together. */
const isCheckpoint = (value: Record<string, unknown>): boolean =>
  value['methodology'] === undefined &&
  isObject(value['job']) &&
  isObject(value['plan']) &&
  isObject(value['handoff']);

function damaged(path: string, problem: string): never {
  return fail(
    'invalid-input',
    `${path} is not a valid job: ${problem}`,
    'nothing was changed; restore the file from a copy',
  );
}

const HALF = /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/;
const PAIR = /\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}/g;

/** Does the JSON name half a surrogate pair? No answer could carry it, after the change was written. */
export const halfPair = (text: string): boolean => HALF.test(text) && HALF.test(text.replace(/\\\\/g, '--').replace(PAIR, '-'));

/** The last text that passed every check: a call reads the job once before the lock and once under it. */
const PASSED = { text: '' };

/** The text of a job file as a checked state; `null` stands for a file that is not there. */
export function parseState(text: string | null, path: string): DriveWorkflow {
  if (text === null)
    return fail(
      'invalid-input',
      `no job at ${path}`,
      'open one with workflow_draft, or see the jobs with workflow_status {}',
    );
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // the two runtimes word their JSON errors differently, so neither is quoted
    return damaged(path, 'it is not JSON');
  }
  if (!isObject(value)) return damaged(path, 'it is not a JSON object');
  if (halfPair(text)) return damaged(path, 'it holds a lone surrogate, which is not text');
  if (text === PASSED.text) return value as unknown as DriveWorkflow;
  if (isCheckpoint(value))
    return fail(
      'invalid-input',
      `${path} is a Shiftwork checkpoint`,
      `convert it with workflow_draft {"from": ${JSON.stringify(path)}, "write": true}`,
    );
  if (value['version'] !== 1) return damaged(path, '/version expected 1');
  const name = value['methodology'];
  if (typeof name === 'string' && name !== 'drive')
    return fail(
      'invalid-input',
      `${path} is a ${name} state of ex-workflow, not a bantamkit job`,
      'use the exwf command for it',
    );
  const problem = validate(stateSchema(), value)[0];
  if (problem) return damaged(path, `${problem.path} ${problem.message}`);
  const state = value as unknown as DriveWorkflow;
  if (readExt(state, 'drive') === undefined) return damaged(path, 'ext.drive is missing');
  try {
    // the schema leaves `ext` and `config` open; asking for the candidates makes `drive` check both
    drive().candidates(state);
  } catch (error) {
    if (error instanceof WorkflowError) return damaged(path, error.message);
    throw error;
  }
  PASSED.text = text;
  return state;
}

/** The bytes of a job file: compact JSON and one newline. */
export function serialize(state: DriveWorkflow): string {
  return `${JSON.stringify(state)}\n`;
}

// ---------------------------------------------------------------------------- the limits

/** What the defaults depend on; the host reads it. */
export interface Machine {
  totalMemoryBytes: number;
  /** As `process.platform` names it. */
  platform: string;
}

const HEAVY_SLOTS = 2;
const LIGHT_SLOTS = 8;
const FREE_MEMORY_SHARE = 0.2;
const IDLE_CPU_PERCENT = 40;
const FREE_DISK_BYTES = 30_000_000_000;
const OVER_ESTIMATE = 2;

/** The config of a new job: what the caller gave, else bantamkit's defaults (spec section 6). */
export function configOf(
  given: ToolConfig,
  machine: Machine,
  workspaceRoot?: string,
): DriveConfig {
  const heavySlots = given.heavy_slots ?? HEAVY_SLOTS;
  const lightSlots = given.light_slots ?? LIGHT_SLOTS;
  // Windows has no load average: a limit on it would hold every heavy unit for ever
  const idle =
    given.min_idle_cpu_percent ?? (machine.platform === 'win32' ? undefined : IDLE_CPU_PERCENT);
  const disk =
    given.min_free_disk_bytes ?? (workspaceRoot === undefined ? undefined : FREE_DISK_BYTES);
  const merges = given.review_every_merges;
  const everyMs = given.review_every_ms;
  return {
    concurrency: given.concurrency ?? heavySlots + lightSlots,
    claims: {
      heavySlots,
      lightSlots,
      minFreeMemoryBytes:
        given.min_free_memory_bytes ?? Math.floor(machine.totalMemoryBytes * FREE_MEMORY_SHARE),
      ...(idle === undefined ? {} : { minIdleCpuPercent: idle }),
      ...(given.max_wait_ms === undefined ? {} : { maxWaitMs: given.max_wait_ms }),
    },
    usage: { overEstimate: given.over_estimate ?? OVER_ESTIMATE },
    ...(disk === undefined ? {} : { workspace: { minFreeDiskBytes: disk } }),
    checks: { feedback: given.feedback ?? true },
    ...(merges === undefined && everyMs === undefined
      ? {}
      : {
          review: {
            ...(merges === undefined ? {} : { everyMerges: merges }),
            ...(everyMs === undefined ? {} : { everyMs }),
          },
        }),
  };
}

// ----------------------------------------------------------------------------- the words

/** The ceremonies whose input ex-workflow checks, with the name the tools give each one. */
const CEREMONY_OPS: [string, string][] = [
  ['add', 'add'],
  ['update', 'update'],
  ['agree', 'agree'],
  ['release', 'release'],
  ['drop', 'drop'],
  ['close', 'close'],
  ['assign', 'assign'],
  ['usage', 'usage'],
  ['cleanup', 'cleanup'],
  ['check', 'check'],
  ['measure', 'measure'],
  ['feedback', 'feedback'],
  ['answer', 'lessons'],
  ['review', 'review'],
];

/** What ex-workflow calls a field, and what the tools call it. */
const FIELDS: [string, string][] = [
  ['item', 'unit'],
  ['brought_nothing', 'nothing'],
  ['tokensIn', 'tokens_in'],
  ['tokensOut', 'tokens_out'],
  ['durationMs', 'duration_ms'],
  ['waitedMs', 'waited_ms'],
  ['toolUses', 'tool_uses'],
];

/** ex-workflow's words for the input of one ceremony, in the order they are replaced. */
function inputWords(): [string, string][] {
  const out: [string, string][] = [];
  for (const [ceremony, op] of CEREMONY_OPS) {
    out.push([`correct the input of the ceremony "${ceremony}"`, `correct args of workflow_change op ${op}`]);
    out.push([`${ceremony} input`, `${op} args`]);
  }
  for (const [theirs, ours] of FIELDS) {
    out.push([`args.${theirs}`, `args.${ours}`]);
    out.push([`accounting.${theirs}`, `usage.${ours}`]);
    out.push([`measure ${theirs} from`, `measure ${ours} from`]);
  }
  return out;
}

/**
 * Every sentence of ex-workflow that can reach a caller of these tools and names a function or a
 * field that the tools call differently. Each entry is a long enough piece that the text of a unit
 * or a lesson quoted beside it stays as it is.
 */
export const TOOL_WORDS: [string, string][] = [
  // ceremonies
  ['(ceremony release)', '(workflow_change op release)'],
  ['with the ceremony "feedback"', 'with workflow_change op feedback'],
  ['adopt or dismiss it with the ceremony "answer"', 'adopt or dismiss it with workflow_change op lessons'],
  [
    'answer done, unit or no, and why, with the ceremony "answer"',
    'answer done, unit or no, and why, in args.nothing of workflow_change op lessons',
  ],
  ['record it with the ceremony "check"', 'record it with workflow_change op check'],
  ['add it to job.checks with the ceremony open or update', 'add it to job.checks with workflow_draft or workflow_change op update'],
  ['with the ceremony update', 'with workflow_change op update'],
  ['add units with the ceremony add', 'add units with workflow_change op add'],
  [
    'name it with the ceremony assign or give the run of its brief in handoff.run',
    'name it with workflow_change op assign, or give run, the number in its brief',
  ],
  ['run the ceremony "open" first', 'open a job with workflow_draft first'],
  ['run the ceremony "review" to open their review', 'open their review with workflow_change op review'],
  ['name an item that closes it', 'name the unit that closes it in args.closes of workflow_change op measure'],
  [
    'or keep it with a reason, and report it with the ceremony cleanup',
    'or leave it, and run workflow_change op cleanup, which records a path that cannot go as kept',
  ],
  ['answer answers nothing', 'lessons answers nothing'],
  ['answer.adopt must be', 'lessons.adopt must be'],
  // functions
  ['call next() first', 'start it with workflow_next first'],
  ['start it with next() first', 'start it with workflow_next first'],
  ['dispatch it with next() or set item.role', 'start it with workflow_next'],
  ['other work is finished with complete()', 'other work is finished with workflow_complete'],
  ['release it with releaseItem', 'release it with workflow_change op release'],
  ['add it with addItem first', 'add it with workflow_change op add first'],
  ['name an item with addItem first', 'name a unit that the job has'],
  ['use editItem to change it', 'change it with workflow_change op update'],
  ['editItem with an existing role id', 'give the unit a role that the job has'],
  ['editItem("', 'the change of "'],
  ['") changes nothing', '" changes nothing'],
  ['complete or release its item first', 'record it with workflow_complete, or give it up with workflow_change op release'],
  ['that report() lists', 'that the job has'],
  ['delete what report().workspace.remove lists', 'run workflow_change op cleanup'],
  [
    'pass the host\'s usage figures, or set estimate: true (CLI --estimate) to record a placeholder and correct it later with correctAccounting / exwf account',
    'give usage.tokens, or basis "unknown" when the host shows no number',
  ],
  ['pass the hash of the tree: drive({ tree })', 'see that the folder is a git repository with a commit'],
  ['measure it and pass drive({ freeMemoryBytes })', 'call again when the server can measure the free memory'],
  ['measure it and pass drive({ idleCpuPercent })', 'call again when the server can measure the idle CPU'],
  ['measure it and pass it as freeDiskBytes', 'call again when the server can measure the free disk'],
  ['importDrive input', 'the converted checkpoint'],
  ['decide them first', 'end the stop with workflow_change op resume first'],
  // fields and roles
  [
    'say in dependents what happens to them, for all or per item id:',
    'say what happens to them in args.waiting:',
  ],
  ['retire or replace one, or raise maxAgreements before the job is opened', 'retire or replace one with workflow_change op agree'],
  ['needs the fact freeMemoryBytes', 'needs the free memory'],
  ['needs the fact idleCpuPercent', 'needs the idle CPU'],
  ['needs freeMemoryBytes of at least', 'needs min_free_memory_bytes of at least'],
  ['needs idleCpuPercent of at least', 'needs min_idle_cpu_percent of at least'],
  ['follow-up whose affects names the unit it was found in', 'follow-up whose depends_on names the unit it was found in'],
  ['set its affects to one or more of:', 'name in its depends_on one or more of:'],
  [
    'give the review a role with the capability review that worked on none of its units; register one if there is none',
    'give the review a role that worked on none of its units',
  ],
  ['take the dropped item out of dependsOn', 'take the dropped unit out of depends_on'],
  ['dependsOn refers to unknown item(s)', 'depends_on names unknown unit(s)'],
  ['leave depends_on out', 'leave its dependencies as they are'],
  ['give this run\'s own figures with scope segment', 'give this run\'s own figures and leave usage.cumulative out'],
  ['give tokensIn and tokensOut too', 'give usage.tokens_in and usage.tokens_out too'],
  ['put the whole total in tokensIn', 'give the whole total in usage.tokens'],
  ['or give job.repo as an absolute path', 'or give repo as an absolute path'],
  ['"tree": "<hash>", ', ''],
  ['"item": "A", "lessons": [], "brought_nothing"', '"unit": "A", "lessons": [], "nothing"'],
  ['"adopt": ["L1"], "brought_nothing"', '"adopt": ["L1"], "nothing"'],
  ['has not answered brought_nothing', 'has not answered nothing'],
  ['lessons and brought_nothing', 'lessons and nothing'],
  ['lessons, brought_nothing', 'lessons, nothing'],
  ['brought_nothing entry', 'nothing entry'],
  ['brought_nothing N', 'nothing entry N'],
  // the config and the units of a draft
  ['drive config.claims.heavySlots', 'config.heavy_slots'],
  ['drive config.claims.lightSlots', 'config.light_slots'],
  ['drive config.claims.minFreeMemoryBytes', 'config.min_free_memory_bytes'],
  ['drive config.claims.minIdleCpuPercent', 'config.min_idle_cpu_percent'],
  ['drive config.claims.maxWaitMs', 'config.max_wait_ms'],
  ['drive config.usage.overEstimate', 'config.over_estimate'],
  ['drive config.workspace.minFreeDiskBytes', 'config.min_free_disk_bytes'],
  ['drive config.review.everyMerges', 'config.review_every_merges'],
  ['drive config.review.everyMs', 'config.review_every_ms'],
  ['drive config.concurrency', 'config.concurrency'],
  ['{ "concurrency": 4, "maxAgreements": 20 }', '{ "concurrency": 4, "heavy_slots": 2 }'],
  ['correct the input of the ceremony "open"', 'correct job or units of workflow_draft'],
  ['open input.', 'draft '],
  ['].item.', '].'],
  ['].unit.', '].'],
  ['].dependsOn', '].depends_on'],
  ['budget.wallclockMs', 'budget.duration_ms'],
  ['estimate.durationMs', 'estimate.duration_ms'],
  ...inputWords(),
];

/** The fixes of `close` come one for each open entry; each of these is said once. */
const ONCE = [
  'pass the list with workflow_change op feedback; [] when there is nothing',
  'adopt or dismiss it with workflow_change op lessons',
  'answer done, unit or no, and why, in args.nothing of workflow_change op lessons',
];

/** A sentence of ex-workflow under the names of the tools. */
export function toToolWords(sentence: string): string {
  // a damaged job file is named by the fields that stand in it
  if (sentence.includes(' is not a valid job: ')) return sentence;
  let out = sentence;
  for (const [theirs, ours] of TOOL_WORDS) out = out.split(theirs).join(ours);
  for (const fix of ONCE) {
    const parts = out.split(`; ${fix}`);
    if (parts.length > 2) out = `${parts[0]!}; ${fix}${parts.slice(1).join('')}`;
  }
  return out;
}

/** A warning of ex-workflow as one line of `notes`. */
export const noteOf = (w: { message: string; fix: string }): string => toToolWords(`${w.message}; ${w.fix}`);

// --------------------------------------------------------------------------- the refusal

/** The `reason` of a refusal: what is wrong; what to do. */
export function why(error: unknown): string {
  if (error instanceof WorkflowError) return toToolWords(`${error.message}; ${error.fix}`);
  return error instanceof Error ? error.message : String(error);
}
