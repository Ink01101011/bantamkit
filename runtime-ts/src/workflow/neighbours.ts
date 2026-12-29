/**
 * The other jobs of a workspace. ex-workflow sees one job, so it cannot say that a path which may go
 * is used by another one: a job of the same repository, or of any other with the same
 * `workspace_root`.
 *
 * Each job signs on in `<workspace_root>/.workflow-jobs/`: one small file, named by a hash of the
 * path of its state file, with that path and the job's evidence. It is written before the first unit
 * starts, and goes when the job has ended and no evidence of it is left. The evidence stands there
 * too because a finished job's file is archived after some days, and its evidence stays. A state
 * file that is gone is no job any more. The jobs of the own repository are read from their folder as
 * well: they count before they start.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readExt } from 'ex-workflow';
import type { DriveState, DriveWorkflow } from 'ex-workflow/drive';
import {
  pyLexists,
  PyOSError,
  pyParent,
  pyReplace,
  pyScandirNames,
  PyUnicodeDecodeError,
  pyUnlink,
  pyWriteExclusiveSynced,
} from '../memory/pyfs.js';
import { chainOf, SIGNED, type Keep, type Others } from './cleanup.js';
import { fileId, fileSize, makeFolder, pathKind, realPath, removeEmpty } from './host.js';
import { readRegularText } from '../regularfile.js';
import { JOB_READ_MAX_BYTES, jobPath, listJobs, repoOf, StoreError } from './store.js';

/** What a job file says about paths. */
interface Wants {
  ended: boolean;
  keep: Keep[];
}

/** One file of `.workflow-jobs`. */
interface Entry {
  state: string;
  evidence: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The text of a file, `null` when it cannot be read. The path may be the text of another file: a device or a pipe is not opened. */
function textOf(path: string): string | null {
  const size = fileSize(path);
  if (size === null || size < 0 || size > JOB_READ_MAX_BYTES) return null;
  try {
    return readRegularText(path);
  } catch (e) {
    if (e instanceof PyOSError || e instanceof PyUnicodeDecodeError) return null;
    throw e;
  }
}

/** The names in a folder, `null` when it cannot be read. */
function namesOf(folder: string): string[] | null {
  try {
    return pyScandirNames(folder);
  } catch (e) {
    if (e instanceof PyOSError) return null;
    throw e;
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function remove(path: string): void {
  try {
    pyUnlink(path);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}

// ------------------------------------------------------------------------- signing on and off

const driveOf = (state: DriveWorkflow): DriveState => readExt<DriveState>(state, 'drive')!;

/** The job's own file by its real name, so that each job has one entry. */
function ownFile(file: string, id: string): string {
  const path = jobPath(repoOf(file), id);
  const real = realPath(path);
  if (real === null) {
    throw new StoreError(
      `the file of job ${id} is not at ${path}, where other jobs look for it; nothing was changed; give it that name, then call again`,
    );
  }
  if (real !== realPath(file)) {
    throw new StoreError(`${file} says that it is job ${id}, whose file is ${path}; nothing was changed; go on with that one`);
  }
  return real;
}

const entryName = (state: string): string =>
  `${createHash('sha256').update(state, 'utf8').digest('hex').slice(0, 32)}.json`;

/** Deletes an entry, and the folder with the last one. */
function signOff(folder: string, name: string): void {
  remove(`${folder}/${name}`);
  const names = namesOf(folder);
  if (names === null || names.some((n) => n !== '.gitignore')) return;
  remove(`${folder}/.gitignore`);
  removeEmpty(folder);
}

/**
 * Tells the other jobs of the workspace about this one; call it under the job's lock, before a unit
 * starts. A job that has `ended` signs off, unless there is evidence of it. `held` (`rights.ts`): without
 * it the workspace is only what the file says, and nothing is written there.
 */
export function signOn(state: DriveWorkflow, file: string, ended: boolean, held: boolean): void {
  const { job, units } = driveOf(state);
  const root = job.workspace_root;
  if (root === undefined) return;
  const evidence: string[] = [];
  let declared = 0;
  for (const unit of Object.values(units)) {
    for (const e of unit.workspace ?? []) {
      declared += 1;
      if (e.kind === 'evidence') evidence.push(e.path);
    }
  }
  if (declared === 0) return;
  const own = ownFile(file, job.id);
  const folder = `${root}/${SIGNED}`;
  const name = entryName(own);
  const entry = `${folder}/${name}`;
  if (ended && evidence.every((p) => pathKind(p) === 'missing')) {
    if (pyLexists(entry)) signOff(folder, name);
    return;
  }
  if (!held) return;
  const text = `${JSON.stringify({ state: own, evidence })}\n`;
  if (textOf(entry) === text) return;
  // more than once: another job that signs off may remove the folder in between
  for (let i = 0; i < 3; i++) {
    if (makeFolder(folder) && pathKind(folder) === 'folder' && writeEntry(folder, name, text)) return;
  }
  throw new StoreError(
    `${folder} cannot be written to, so other jobs would not see what this one uses; nothing was changed; make it a folder that can be written to, then call again`,
  );
}

function writeEntry(folder: string, name: string, text: string): boolean {
  const temp = `${folder}/${name}.${randomBytes(4).toString('hex')}.tmp`;
  // the workspace may lie in a repository, whose status must stay clean
  const ignore = `${folder}/.gitignore`;
  try {
    if (!pyLexists(ignore)) {
      pyWriteExclusiveSynced(temp, '*\n', false);
      pyReplace(temp, ignore);
    }
    pyWriteExclusiveSynced(temp, text, false);
    pyReplace(temp, `${folder}/${name}`);
    return true;
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    remove(temp);
    return false;
  }
}

// --------------------------------------------------------------------------- the other jobs

function entryOf(text: string): Entry | null {
  const value = parsed(text);
  if (!isObject(value)) return null;
  const state = value['state'];
  const listed = value['evidence'];
  if (typeof state !== 'string' || !Array.isArray(listed)) return null;
  const evidence: string[] = [];
  for (const p of listed) {
    if (typeof p !== 'string') return null;
    evidence.push(p);
  }
  return { state, evidence };
}

/** A job that signed on in a workspace, and every path that it names. */
export interface Signed {
  state: string;
  paths: string[];
}

/** The jobs that signed on in the folder `place`; `null` when that cannot be read. */
export function signedOn(place: string): Signed[] | null {
  const folder = `${place}/${SIGNED}`;
  const kind = pathKind(folder);
  if (kind === 'missing') return [];
  const names = kind === 'folder' ? namesOf(folder) : null;
  if (names === null) return null;
  const out: Signed[] = [];
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    const text = textOf(`${folder}/${name}`);
    const entry = text === null ? null : entryOf(text);
    if (entry === null) return null;
    out.push({ state: entry.state, paths: [...entry.evidence, ...namedIn(textOf(entry.state) ?? '')] });
  }
  return out;
}

/** The briefs and the paths of the units in the text of a job file. */
function namedIn(text: string): string[] {
  const value = parsed(text);
  const ext = isObject(value) ? value['ext'] : undefined;
  const drive = isObject(ext) ? ext['drive'] : undefined;
  const units = isObject(drive) ? drive['units'] : undefined;
  const out: string[] = [];
  for (const unit of isObject(units) ? Object.values(units) : []) {
    if (!isObject(unit)) continue;
    const workspace = unit['workspace'];
    const places = Array.isArray(workspace) ? workspace.map((e: unknown) => (isObject(e) ? e['path'] : undefined)) : [];
    for (const p of [unit['brief_path'], ...places]) if (typeof p === 'string') out.push(p);
  }
  return out;
}

const absolute = (path: string, base: string): string => (/^(\/|[A-Za-z]:[\\/])/.test(path) ? path : `${base}/${path}`);

/**
 * What stays because of the job in `text`, at `path`; `null` when it is no job this version can
 * read. Every declared path of a unit that is not over, and always the evidence; as long as the job
 * is open also the briefs, the handed-off files, and a worktree that a review will read.
 */
function wantsOf(text: string, path: string): Wants | null {
  const value = parsed(text);
  if (!isObject(value)) return null;
  const ext = value['ext'];
  const items = value['items'];
  const iterations = value['iterations'];
  const drive = isObject(ext) ? ext['drive'] : undefined;
  if (!isObject(drive) || !isObject(items) || !Array.isArray(iterations)) return null;
  const job = drive['job'];
  const units = drive['units'];
  if (!isObject(job) || !isObject(units)) return null;
  const ended = iterations.some((it) => isObject(it) && it['id'] === job['id'] && it['endedAt'] !== undefined);
  const repo = pyParent(pyParent(pyParent(path)));
  const of = `of job "${String(job['id'])}" (${path})`;
  const open = new Set<string>();
  const reviewed = new Set<string>();
  for (const [id, unit] of Object.entries(units)) {
    const item = items[id];
    if (!isObject(unit) || !isObject(item) || typeof item['status'] !== 'string') return null;
    if (item['status'] === 'done' || item['status'] === 'dropped') continue;
    open.add(id);
    const reviews = unit['reviews'];
    for (const r of Array.isArray(reviews) ? reviews : []) if (typeof r === 'string') reviewed.add(r);
  }
  const keep: Keep[] = [];
  const worktrees = new Map<string, string[]>();
  for (const [id, unit] of Object.entries(units)) {
    if (!isObject(unit)) return null;
    const workspace = unit['workspace'] ?? [];
    if (!Array.isArray(workspace)) return null;
    const own: string[] = [];
    for (const e of workspace) {
      if (!isObject(e)) return null;
      const place = e['path'];
      const kind = e['kind'];
      if (typeof place !== 'string' || typeof kind !== 'string') return null;
      if (kind === 'worktree') own.push(place);
      const what = `the ${kind} path of "${id}" ${of}`;
      if (kind === 'evidence') keep.push({ what, path: place, declared: !ended, around: true });
      else if (!ended && (open.has(id) || (kind === 'worktree' && reviewed.has(id))))
        keep.push({ what, path: place, declared: true, around: true, waits: true });
    }
    worktrees.set(id, own);
    const brief = unit['brief_path'];
    if (!ended && open.has(id) && typeof brief === 'string')
      keep.push({ what: `the brief of "${id}" ${of}`, path: absolute(brief, repo), waits: true });
  }
  if (!ended) keep.push(...handedOff(value['events'], repo, worktrees, of));
  return { ended, keep };
}

function handedOff(events: unknown, repo: string, worktrees: Map<string, string[]>, of: string): Keep[] {
  const keep: Keep[] = [];
  for (const e of Array.isArray(events) ? events : []) {
    if (!isObject(e) || e['type'] !== 'item.completed') continue;
    const payload = e['payload'];
    if (!isObject(payload)) continue;
    const id = payload['id'];
    const produced = payload['produced'];
    if (typeof id !== 'string' || !Array.isArray(produced)) continue;
    for (const p of produced) {
      const ref = isObject(p) ? p['ref'] : undefined;
      // most refs are commits
      if (typeof ref !== 'string' || ref === '' || /^[0-9a-f]{7,64}$/.test(ref)) continue;
      const places = new Set<string>();
      for (const base of [repo, ...(worktrees.get(id) ?? [])]) places.add(absolute(ref, base));
      const what = `"${ref}", which "${id}" ${of} handed off`;
      for (const path of places) keep.push({ what, path, committed: true, waits: true });
    }
  }
  return keep;
}

const blind = (file: string): Others => ({
  problem: `cannot tell what other jobs use: ${file} cannot be read`,
  keep: [],
  texts: [],
});

/** One look at the files of the other jobs. */
interface Look {
  keep: Keep[];
  texts: string[];
  /** The ids of the files that were read. */
  seen: Set<string>;
}

/**
 * Asks what the other jobs use, each time anew: their files are read again, and understood again only
 * when their text is another one.
 */
export function othersOf(state: DriveWorkflow, repo: string): () => Others {
  const { job } = driveOf(state);
  const known = new Map<string, { text: string; wants: Wants | null }>();

  /** `false`: the file cannot be read. `ended`: nothing of the job is left. */
  const readOne = (look: Look, path: string, evidence: string[]): boolean | 'ended' => {
    const kind = pathKind(path);
    if (kind === 'missing') {
      const what = `the evidence of the job that was at ${path}`;
      for (const p of evidence) look.keep.push({ what, path: p, around: true });
      return true;
    }
    const id = kind === null ? null : fileId(path);
    if (id === null) return false;
    if (look.seen.has(id)) return true;
    look.seen.add(id);
    const text = textOf(path);
    if (text === null) return false;
    const before = known.get(path);
    const wants = before !== undefined && before.text === text ? before.wants : wantsOf(text, path);
    known.set(path, { text, wants });
    if (wants === null) return false;
    look.texts.push(path, text);
    look.keep.push(...wants.keep);
    return wants.ended && wants.keep.every((k) => pathKind(k.path) === 'missing') ? 'ended' : true;
  };

  return () => {
    const root = realPath(job.workspace_root!);
    if (root === null) return blind(job.workspace_root!);
    const own = fileId(jobPath(repo, job.id));
    if (own === null) return blind(jobPath(repo, job.id));
    const look: Look = { keep: [], texts: [], seen: new Set([own]) };
    // a workspace may lie in the workspace of another job
    for (const dir of chainOf(root)) {
      const folder = `${dir === '/' ? '' : dir}/${SIGNED}`;
      const kind = pathKind(folder);
      if (kind === 'missing') continue;
      const names = kind === 'folder' ? namesOf(folder) : null;
      if (names === null) return blind(folder);
      for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
        const file = `${folder}/${name}`;
        const text = textOf(file);
        // signed off since the folder was read
        if (text === null && pathKind(file) === 'missing') continue;
        const entry = text === null ? null : entryOf(text);
        if (text === null || entry === null) return blind(file);
        const answer = readOne(look, entry.state, entry.evidence);
        if (answer === false) return blind(entry.state);
        // while its file is there no other job can take its name, so nobody signs on here meanwhile
        if (answer === 'ended') signOff(folder, name);
        else look.texts.push(file, text);
      }
    }
    let ids: string[];
    try {
      ids = listJobs(repo);
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      return blind(`${repo}/.workflow/jobs`);
    }
    for (const id of ids) {
      if (readOne(look, jobPath(repo, id), []) === false) return blind(jobPath(repo, id));
    }
    return { problem: '', keep: look.keep, texts: look.texts };
  };
}
