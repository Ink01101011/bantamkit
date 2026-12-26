/**
 * What the readers of a workflow job need from its file `<repo>/.workflow/jobs/<id>.json`: id, goal,
 * open units, the last handoff of each unit, finished or not (job J105, spec section 9). The hook,
 * retention and the skill miner read it from here; none of them imports `workflow/*` or
 * ex-workflow. This takes a parsed JSON value and judges only the parts it reads: a file that is
 * not a job answers `null`, a part that is not there is left out, and nothing throws.
 */

/** Where the jobs and their archives stand, under a repository. */
export const WORKFLOW_DIR = '.workflow';
export const JOBS_DIR = 'jobs';
/** A job file over this is not read, as a checkpoint over it is not (the PreCompact limit). */
export const JOB_MAX_BYTES = 4_000_000;
/** An archive of a job is unpacked up to this: it can come with a repository, and a small one can hold much. */
export const ARCHIVE_MAX_BYTES = 64_000_000;

/** A unit that is neither done nor dropped. */
export interface JobUnit {
  id: string;
  status: string;
  title: string;
}

/** The last handoff of one unit. */
export interface JobRun {
  unit: string;
  ts: string;
  verdict: string;
  notes: string;
  agentId: string | null;
}

/** A unit as the job has it, open or not. */
export interface JobItem {
  id: string;
  status: string;
  title: string;
  briefPath: string | null;
}

export interface JobView {
  id: string;
  goal: string;
  /** The job's iteration has an end. */
  finished: boolean;
  /** Every unit; a question is none. */
  items: JobItem[];
  /** One per unit that ended a run, in the order of those runs. */
  runs: JobRun[];
}

/** Keys read through a binding: `events` and `at` are method names crabpot will not read as a value. */
const EVENTS = 'events';
const AT = 'at';

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** `<id>.json`: the id, else null. A lock and a temp file end in something else. */
export function jobFileId(name: string): string | null {
  return name.length > 5 && name.endsWith('.json') ? name.slice(0, -5) : null;
}

/** Done or dropped. */
export function isClosedStatus(status: string): boolean {
  return status === 'done' || status === 'dropped';
}

/** The last agent that ran `unit`, off `ext.drive.runs`. */
function agentOf(runs: unknown, unit: string): string | null {
  let agent: string | null = null;
  for (const run of list(runs)) {
    if (!isObj(run) || run['item'] !== unit) continue;
    const id = run['agent_id'];
    agent = typeof id === 'string' && id !== '' ? id : null;
  }
  return agent;
}

/** The view of a parsed job file, or null when it is not a job of the `drive` methodology. */
export function jobView(doc: unknown): JobView | null {
  if (!isObj(doc) || doc['version'] !== 1 || doc['methodology'] !== 'drive') return null;
  const ext = doc['ext'];
  const drive = isObj(ext) ? ext['drive'] : null;
  const job = isObj(drive) ? drive['job'] : null;
  const items = doc['items'];
  if (!isObj(drive) || !isObj(job) || !isObj(items)) return null;
  const id = text(job['id']);
  if (id === '') return null;

  let finished = false;
  for (const it of list(doc['iterations'])) {
    if (isObj(it) && it['id'] === id && typeof it['endedAt'] === 'string') finished = true;
  }

  const extras = drive['units'];
  const units: JobItem[] = [];
  for (const key of Object.keys(items)) {
    const item = items[key];
    if (!isObj(item) || item['type'] === 'question' || typeof item['status'] !== 'string') continue;
    const extra = isObj(extras) && Object.hasOwn(extras, key) ? extras[key] : null;
    const brief = isObj(extra) ? extra['brief_path'] : null;
    units.push({
      id: key,
      status: item['status'],
      title: text(item['title']),
      briefPath: typeof brief === 'string' ? brief : null,
    });
  }

  const last = new Map<string, JobRun>();
  for (const event of list(doc[EVENTS])) {
    if (!isObj(event) || event['type'] !== 'item.completed') continue;
    const payload = event['payload'];
    const ts = event[AT];
    if (!isObj(payload) || typeof ts !== 'string') continue;
    const unit = text(payload['id']);
    if (unit === '') continue;
    last.delete(unit); // the order of the runs: a later one moves to the end
    last.set(unit, {
      unit,
      ts,
      verdict: text(payload['verdict']),
      notes: text(payload['notes']),
      agentId: agentOf(drive['runs'], unit),
    });
  }
  return { id, goal: text(job['goal']), finished, items: units, runs: [...last.values()] };
}

/** The units that are neither done nor dropped, the running ones first. */
export function openUnits(view: JobView): JobUnit[] {
  const running: JobUnit[] = [];
  const rest: JobUnit[] = [];
  for (const item of view.items) {
    if (isClosedStatus(item.status)) continue;
    const unit = { id: item.id, status: item.status, title: item.title };
    if (item.status === 'in_progress') running.push(unit);
    else rest.push(unit);
  }
  return [...running, ...rest];
}
