/**
 * A Shiftwork checkpoint and its log as the state of a workflow job (job J105, spec section 7). Pure:
 * it reads no file and no clock, changes nothing it is given, and the same input gives the same bytes.
 *
 * It translates the old words into what `importDrive` of ex-workflow takes. The records of the state
 * (runs, accounting, what was spent, events) are ex-workflow's to write; none is written here.
 */
import { fail, raisePending, writeExt } from 'ex-workflow';
import type { Verdict } from 'ex-workflow';
import { importDrive } from 'ex-workflow/drive-import';
import type { DriveConfig, DriveJob, DriveWorkflow } from 'ex-workflow/drive';
import type {
  DriveImport,
  ImportedHandoff,
  ImportedLesson,
  ImportedQuestion,
  ImportedRun,
  ImportedUnit,
} from 'ex-workflow/drive-import';
import { budgetOf, driveUnit } from './tooltypes.js';

export interface Migrated {
  state: DriveWorkflow;
  /** What a reader of the new job should know: what was left out, moved or could not be known. */
  notes: string[];
}

type Json = Record<string, unknown>;
type UnitStatus = ImportedUnit['status'];

const ROLES: readonly string[] = ['planner', 'implementer', 'reviewer'];
/** Working agreements a job of ex-workflow may hold when its config does not say. */
const MAX_AGREEMENTS = 20;
const NAMED_IN_A_NOTE = 10;
/** The longest note of ex-workflow that is passed on whole: it names every run, and a job has hundreds. */
const LONGEST_NOTE = 300;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Collects notes: every id that one sentence is about stands behind it. */
class Notes {
  private readonly found = new Map<string, string[]>();

  add(what: string, about: string): void {
    const list = this.found.get(what);
    if (list === undefined) this.found.set(what, [about]);
    else if (!list.includes(about)) list.push(about);
  }

  list(): string[] {
    const out: string[] = [];
    for (const [what, about] of this.found) {
      const more = about.length - NAMED_IN_A_NOTE;
      const names = about.slice(0, NAMED_IN_A_NOTE).join(', ');
      out.push(`${what}: ${names}${more > 0 ? ` and ${more} more` : ''}`);
    }
    return out;
  }
}

// -------------------------------------------------------------------- reading the old file

function refuse(what: string): never {
  return fail(
    'invalid-input',
    `not a Shiftwork checkpoint that can be converted: ${what}`,
    'nothing was written; give the path of a checkpoint that shiftwork_status accepts',
  );
}

function part(from: Json, key: string, where: string): Json {
  const value = from[key];
  return isObject(value) ? value : refuse(`${where} must be an object`);
}

/** The objects of a list; a list that may be left out is empty then. */
function records(from: Json, key: string, where: string): Json[] {
  const value = from[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) return refuse(`${where} must be a list`);
  return value.map((entry: unknown) => (isObject(entry) ? entry : refuse(`${where} must hold objects`)));
}

/** A text that says something: the old schema allows some to be empty, ex-workflow does not. */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function textsOf(value: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(value))
    for (const entry of value) {
      const text = textOf(entry);
      if (text !== undefined) out.push(text);
    }
  return out;
}

/** A figure as the old budget counted it: a finite number of at least 0, cut to a whole one, else 0. */
function figure(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.trunc(value) : 0;
}

/** A time with its zone; without one the answer would depend on the machine. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
function timeOf(value: unknown, now: string): string | undefined {
  if (typeof value !== 'string' || !TIME.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isNaN(at) || at > Date.parse(now) ? undefined : value;
}

/** Any value as one line of text. */
function shown(value: unknown): string {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? value.map((v: unknown) => shown(v)).join(' | ') : JSON.stringify(value);
}

// -------------------------------------------------------------------------------- the log

interface Log {
  runs: ImportedRun[];
  /** Units with a brief that no clock-out answered. */
  briefed: Set<string>;
}

/**
 * The clock-outs as runs, with the start from the brief before them. As in Shiftwork, `uncommitted`
 * takes back the unit's last clock-out and puts its brief back.
 */
function readLog(lines: readonly string[], roles: Map<string, string>, now: string, notes: Notes): Log {
  const briefs = new Map<string, string | undefined>();
  const ends: Array<{ run: ImportedRun; briefed: boolean }> = [];
  let broken = 0;
  let strays = 0;
  let strayTokens = 0;
  for (const text of lines) {
    if (text.trim() === '') continue;
    let line: unknown;
    try {
      line = JSON.parse(text);
    } catch {
      line = undefined;
    }
    if (!isObject(line)) {
      broken += 1;
      continue;
    }
    const event = line['event'] ?? null;
    if (event !== null && event !== 'brief' && event !== 'uncommitted') continue;
    const item = line['unit'];
    const planned = typeof item === 'string' ? roles.get(item) : undefined;
    if (typeof item !== 'string' || planned === undefined) {
      strays += 1;
      if (event === null) strayTokens += figure(line['tokens']);
      continue;
    }
    const at = timeOf(line['ts'], now);
    if (event === 'brief') {
      briefs.set(item, at);
      continue;
    }
    if (event === 'uncommitted') {
      let last = ends.length - 1;
      while (last >= 0 && ends[last]!.run.item !== item) last -= 1;
      if (last < 0) continue;
      const taken = ends[last]!;
      ends.splice(last, 1);
      if (taken.briefed) briefs.set(item, taken.run.startedAt);
      continue;
    }
    const role = line['role'];
    const run: ImportedRun = {
      item,
      role: typeof role === 'string' && ROLES.includes(role) ? role : planned,
      durationMs: figure(line['duration_ms']),
      endedAt: at ?? now,
    };
    const tokens = figure(line['tokens']);
    if (tokens > 0) {
      run.tokensIn = tokens;
      run.split = 'unknown';
      if (line['estimate'] === true) run.basis = 'estimated';
    }
    if (at === undefined) notes.add('no usable time in the log, so the time of the conversion stands there', item);
    const model = textOf(line['model']);
    if (model !== undefined) run.model = model;
    const agent = textOf(line['agent_id']);
    if (agent !== undefined) run.agent_id = agent;
    const uses = line['tool_uses'];
    if (typeof uses === 'number' && Number.isSafeInteger(uses) && uses >= 0) run.toolUses = uses;
    const note = textOf(line['note']) ?? textOf(line['notes']);
    if (note !== undefined) run.note = note;
    const start = briefs.get(item);
    if (start !== undefined) run.startedAt = start;
    ends.push({ run, briefed: briefs.has(item) });
    briefs.delete(item);
  }
  if (broken > 0) notes.add('log lines that are not JSON objects, left out', String(broken));
  if (strays > 0)
    notes.add('log lines of units that are not in the plan, left out', `${strays} (${strayTokens} tokens)`);
  const runs = ends.map((end) => end.run);
  runs.sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
  return { runs, briefed: new Set(briefs.keys()) };
}

// ------------------------------------------------------------------------------ the units

/** Where a unit stands now. Only what can be started again is open. */
function statusOf(unit: Json, id: string, briefed: Set<string>, notes: Notes): UnitStatus {
  const status = unit['status'];
  if (status === 'done' || status === 'dropped' || status === 'blocked') return status;
  if (status !== 'todo' && status !== 'in_progress') return refuse(`unit "${id}" has the status ${shown(status ?? null)}`);
  if (status === 'in_progress' || briefed.has(id))
    notes.add('was running and is todo now; start it again with workflow_next', id);
  return 'todo';
}

/** What a unit says that a drive unit has no field for. */
const KEPT_OF_A_UNIT = ['candidate', 'tests', 'procedure', 'replay_of', 'concludes', 'commits', 'irreversible'];
const KEPT_OF_THE_JOB = [
  'kind',
  'experiment',
  'question',
  'hypotheses',
  'single_hypothesis_rationale',
  'conclusion',
];

function keep(from: Json, keys: readonly string[]): Json {
  const out: Json = {};
  for (const key of keys) if (from[key] !== undefined) out[key] = copy(from[key]);
  return out;
}

const VERDICTS: Record<string, Verdict> = { done: 'done', blocked: 'blocked' };

/** The words an attempt or a history entry ended with. */
function wordsOf(entry: Json): string {
  return [textOf(entry['outcome']), textOf(entry['notes'])].filter((t) => t !== undefined).join('\n');
}

function unitOf(
  unit: Json,
  id: string,
  status: UnitStatus,
  statuses: Map<string, UnitStatus>,
  notes: Notes,
): ImportedUnit {
  const open = status === 'todo' || status === 'blocked';
  // Shiftwork takes a dropped unit for finished work; in ex-workflow one that waits for it never starts
  const waits = (other: string): boolean => !open || statuses.get(other) !== 'dropped';
  const dependsOn = textsOf(unit['depends_on']);
  const reviews = status === 'dropped' ? [] : textsOf(unit['reviews']);
  const freed = [...dependsOn, ...reviews].filter((other) => !waits(other));
  if (freed.length > 0) notes.add('does not wait for or review a dropped unit any more', id);
  const kept = reviews.filter(waits);
  let role = textOf(unit['role']);
  if (open && kept.length > 0 && role !== 'reviewer') {
    notes.add('reviews other units, so its role is reviewer now', id);
    role = 'reviewer';
  }
  const brief = textOf(unit['brief_path']);
  const verify = textOf(unit['verify']);
  const prove = textOf(unit['prove']);
  const touches = textsOf(unit['touches']);
  return {
    ...driveUnit({
      id,
      title: String(unit['title']),
      depends_on: dependsOn.filter(waits),
      ...(role === undefined ? {} : { role }),
      ...(brief === undefined ? {} : { brief_path: brief }),
      ...(verify === undefined ? {} : { verify }),
      ...(touches.length === 0 ? {} : { touches }),
      ...(kept.length === 0 ? {} : { reviews: kept }),
      ...(textOf(unit['irreversible']) === undefined ? {} : { irreversible: true }),
      ...(prove === undefined ? {} : { prove }),
    }),
    status,
  };
}

// --------------------------------------------------------------------------- the migration

/**
 * The job that a checkpoint describes. `logLines` are the lines of `<checkpoint>.log.jsonl`, none when
 * there is no log. `config` is the config of the new job (`configOf`): a checkpoint has none. What
 * cannot be converted is refused with a `WorkflowError`.
 */
export function migrate(
  checkpoint: unknown,
  logLines: readonly string[],
  now: string,
  config: DriveConfig = {},
): Migrated {
  if (!isObject(checkpoint)) return refuse('it is not a JSON object');
  if (checkpoint['version'] !== 1) return refuse(`version ${shown(checkpoint['version'] ?? null)} is not 1`);
  const old = part(checkpoint, 'job', 'job');
  const handoff = part(checkpoint, 'handoff', 'handoff');
  const world = part(checkpoint, 'state', 'state');
  const planned = records(part(checkpoint, 'plan', 'plan'), 'units', 'plan.units');
  const jobId = textOf(old['id']) ?? refuse('job.id is missing');
  const goal = textOf(old['goal']) ?? refuse('job.goal is missing');
  const notes = new Notes();
  const kept: Json = { at: now, ...keep(old, KEPT_OF_THE_JOB) };

  const roles = new Map<string, string>();
  for (const unit of planned) {
    const id = unit['id'];
    if (typeof id !== 'string' || typeof unit['title'] !== 'string') return refuse('a unit has no id or no title');
    if (roles.has(id)) return refuse(`two units have the id "${id}"`);
    const role = unit['role'];
    roles.set(id, typeof role === 'string' && ROLES.includes(role) ? role : 'implementer');
  }
  const log = readLog(logLines, roles, now, notes);
  const statuses = new Map<string, UnitStatus>();
  for (const unit of planned) {
    const id = String(unit['id']);
    statuses.set(id, statusOf(unit, id, log.briefed, notes));
  }

  const history = new Map<string, Json[]>();
  for (const entry of records(checkpoint, 'history', 'history')) {
    const id = shown(entry['unit'] ?? null);
    history.set(id, [...(history.get(id) ?? []), entry]);
  }
  const units: ImportedUnit[] = [];
  const handoffs: ImportedHandoff[] = [];
  const lost: ImportedRun[] = [];
  const keptUnits: Json = {};
  for (const unit of planned) {
    const id = String(unit['id']);
    const status = statuses.get(id)!;
    const next = unitOf(unit, id, status, statuses, notes);
    const attempts = records(unit, 'attempts', `attempts of "${id}"`);
    const last = attempts.at(-1) ?? history.get(id)?.at(-1);
    if (status === 'blocked')
      next.reason = (last && (textOf(last['notes']) ?? textOf(last['outcome']))) ?? 'blocked in the old checkpoint';
    units.push(next);
    for (const attempt of attempts)
      handoffs.push({
        item: id,
        verdict: VERDICTS[String(attempt['status'])] ?? 'partial',
        notes: wordsOf(attempt),
        produced: records(attempt, 'produced', `produced of "${id}"`).map((p) => ({
          kind: String(p['kind']),
          ref: String(p['ref']),
        })),
      });
    if (attempts.length > 0) history.delete(id);
    const own = log.runs.filter((run) => run.item === id);
    if (own.length > attempts.length && attempts.length > 0)
      notes.add('has more clock-outs than handoffs: Shiftwork kept at most 3 of them', id);
    // a handoff without a clock-out in the log still was a run; the lost ones are the older ones
    const first = own[0];
    for (let n = own.length; n < attempts.length; n++) {
      lost.push({
        item: id,
        role: roles.get(id)!,
        endedAt: first === undefined ? now : (first.startedAt ?? first.endedAt),
      });
      notes.add('a clock-out is not in the log, so its usage is not known', id);
    }
    const extras = keep(unit, KEPT_OF_A_UNIT);
    if (Object.keys(extras).length > 0) {
      keptUnits[id] = extras;
      notes.add('has fields a job has no place for, kept in ext.bantamkit.migrated', id);
    }
  }
  // the lost ones first: at the same time the order of the list counts
  const runs = [...lost, ...log.runs];
  if (Object.keys(keptUnits).length > 0) kept['units'] = keptUnits;
  // the entries of a file from before `attempts`, or of a unit that has gone: nothing else has them
  const only = [...history.values()].flatMap((entries) => entries);
  if (only.length > 0) {
    kept['history'] = copy(only);
    notes.add('history without an attempt of the unit, kept in ext.bantamkit.migrated', [...history.keys()].join(', '));
  }

  const kind = textOf(old['kind']);
  if (kind !== undefined) notes.add('goes on as an ordinary job; its data is in ext.bantamkit.migrated', kind);
  const authorized = textsOf(old['authorized']);
  if (authorized.length > 0) notes.add('job.authorized is not an approval here; ask again before each', authorized.join(', '));

  const agreements = [...new Set(textsOf(old['agreements']))];
  let limits = config;
  if (agreements.length > (config.maxAgreements ?? MAX_AGREEMENTS)) {
    limits = { ...config, maxAgreements: agreements.length };
    notes.add('the limit of working agreements was raised to their number', String(agreements.length));
  }

  // ex-workflow's `job.repo` is a folder that no cleanup may delete. The checkpoint names no folder
  kept['repo'] = copy(world['repo'] ?? null);
  const artifacts = records(world, 'artifacts', 'state.artifacts');
  if (artifacts.length > 0) kept['artifacts'] = copy(artifacts);
  const files = textsOf(artifacts.map((a) => a['path']));
  const done = textOf(old['done_definition']);
  const next = textOf(handoff['next_action']);
  const prose = textOf(handoff['notes']);
  const job: DriveJob = {
    id: jobId,
    goal,
    ...(done === undefined ? {} : { done }),
    constraints: textsOf(old['constraints']),
    ...(isObject(old['roles']) ? { models: copy(old['roles']) as Record<string, string[]> } : {}),
    ...(files.length === 0 ? {} : { files }),
    ...(next === undefined ? {} : { next }),
    ...(prose === undefined ? {} : { notes: prose }),
    do_not: textsOf(handoff['do_not']),
  };

  const lessons = records(checkpoint, 'retro', 'retro').map((entry): ImportedLesson => {
    const trigger = shown(entry['trigger'] ?? '');
    const rest = Object.keys(entry).filter((key) => key !== 'trigger' && shown(entry[key]) !== '');
    const text = [trigger, ...rest.map((key) => `${key}: ${shown(entry[key])}`)].join('; ');
    return { text, scope: 'policy', ...(statuses.has(trigger) ? { item: trigger } : {}) };
  });
  if (lessons.length > 0) notes.add('lessons that wait for an answer (workflow_change op lessons)', String(lessons.length));

  const asked = handoff['open_questions'];
  const questions = (Array.isArray(asked) ? asked : []).map((entry: unknown): ImportedQuestion => {
    if (!isObject(entry)) return { text: shown(entry) };
    const probe = textOf(entry['probe']);
    return { text: `${shown(entry['q'])}${probe === undefined ? '' : ` (answered when this exits 0: ${probe})`}` };
  });

  const input: DriveImport = { job, units, config: limits, agreements, runs, handoffs, lessons, questions, now };
  const budget = old['budget'];
  if (isObject(budget)) {
    const [tokens, turns, wallclock] = [figure(budget['tokens']), figure(budget['units']), figure(budget['wallclock_ms'])];
    input.budget = budgetOf({
      ...(tokens === 0 ? {} : { tokens }),
      ...(turns === 0 ? {} : { turns }),
      ...(wallclock === 0 ? {} : { duration_ms: wallclock }),
    });
  }
  const imported = importDrive(input);
  let state = imported.state;

  // Shiftwork waited for what is `running` and for nothing else
  const rest: Json[] = [];
  for (const entry of records(world, 'external', 'state.external')) {
    if (entry['status'] !== 'running') {
      rest.push(entry);
      continue;
    }
    const name = `${shown(entry['kind'])} ${shown(entry['ref'])}`;
    const until = textOf(entry['until_cmd']);
    const how = until === undefined ? '' : ` It was over when this command exits 0: ${until}`;
    state = raisePending(state, { kind: 'decision', question: `Is ${name} over? The job waits for it.${how}` }, now);
    notes.add('the job is stopped until this is over (workflow_change op resume)', name);
  }
  if (rest.length > 0) {
    kept['external'] = copy(rest);
    notes.add('external entries nobody waited for, kept in ext.bantamkit.migrated', String(rest.length));
  }
  const theirs = imported.notes.map((text) =>
    text.length <= LONGEST_NOTE ? text : `${text.slice(0, LONGEST_NOTE)}... (whole in the event of the import)`,
  );
  return { state: writeExt(state, 'bantamkit', { migrated: kept }), notes: [...notes.list(), ...theirs] };
}
