/**
 * The eval harness's tasks and their scoring (#316 J105-PT59, `evalrun.py`'s `load_tasks`,
 * `contains_term`, `score_output` and `EvalConfigError`): written once here and compiled to Python
 * by crabpot. A task file is read by the pack's YAML reader (`contractdoc.parseAssetDocument`).
 */
import { assetsRoot } from './assets.js';
import { parseAssetDocument } from './contractdoc.js';
import { PyBuiltinValueError, pyEq, pyGet, pyItem, pyIter, pyStr } from './contractseams.js';
import { BantamError } from './errors.js';
import { pyContainsTerm, pyIsDict, pyJsonEquals, pyTaskFiles, pyToolNames } from './evalseams.js';
import { pyJoin, pyParents, pyReadText, pyRealpath } from './memory/pyfs.js';
import { pyLower, pyRepr } from './pysem.js';

/** A task and a config combine into something the harness cannot score. */
export class EvalConfigError extends BantamError {}

/** Every `*.yaml` task of `tasksDir` (the shipped ones by default), in file-name order. */
export function loadTasks(tasksDir: string | null = null): unknown[] {
  const directory = tasksDir === null ? pyJoin(assetsRoot(), 'evals', 'tasks') : pyJoin(tasksDir);
  const files = pyTaskFiles(directory);
  if (files.length === 0) throw new EvalConfigError(`no task files found in ${directory}`);
  const tasks: unknown[] = [];
  for (const file of files) tasks.push(parseAssetDocument(pyReadText(file)));
  return tasks;
}

// ---- the folders of a run ----

/** The task's name, which is part of the paths a run writes: refused when it leads out of their folder. */
function checkedName(task: unknown): string {
  const name = pyStr(pyItem(task, 'name'));
  const parts = name.split(/[/\\]/);
  if ((parts[0] === '' && parts.length > 1) || /^[A-Za-z]:/.test(name) || parts.includes('..') || name.includes('\0')) {
    throw new EvalConfigError(
      `task name ${pyRepr(name)} leads out of the run's folder: it must be relative, without '..', a drive or a NUL`,
    );
  }
  return name;
}

/** Whether `path`, its links followed, is not inside `folder`. */
export function leadsOut(folder: string, path: string): boolean {
  return !pyParents(pyRealpath(path)).includes(pyRealpath(folder));
}

/** Where a run of `task` under `config` keeps its memory store (`mem`) or its documents (`docs`). */
export function runFolder(workdir: string, task: unknown, config: string, kind: string): string {
  const name = checkedName(task);
  const folder = pyJoin(workdir, `${name}-${config}-${kind}`);
  if (leadsOut(workdir, folder)) {
    throw new EvalConfigError(`task name ${pyRepr(name)} leads out of the run's folder: ${folder} is a link, or is behind one`);
  }
  return folder;
}

/**
 * The names of a suite, asked before its first run. Two that differ in case alone are one folder on a
 * file system that folds case, and the store of one task would answer the other.
 */
export function checkTaskNames(tasks: readonly unknown[]): void {
  const held = new Map<string, string>();
  for (const task of tasks) {
    if (!pyIsDict(task) || pyGet(task, 'name', null) === null) continue;
    const name = checkedName(task);
    const folded = pyLower(name.normalize('NFC'));
    const twin = held.get(folded);
    if (twin !== undefined && twin !== name) {
      throw new EvalConfigError(`task names ${pyRepr(twin)} and ${pyRepr(name)} are one folder where case does not count`);
    }
    held.set(folded, name);
  }
}

// ---- scoring ----

/**
 * Case-insensitive match on word boundaries.
 *
 * A plain substring test scores wrong answers as passes: `100` is inside `1000`, `atlas` is inside
 * `atlassian`. The guards are "no word character either side" rather than `\b`, so terms that start
 * or end with punctuation still anchor the way you would expect. Digit-comma adjacency is also
 * blocked, so `200` does not match inside `1,200`.
 */
export function containsTerm(output: string, term: string): boolean {
  return pyContainsTerm(output, term);
}

/** Whether `output` (and, for `tool_trace`, the tool calls of `messages`) passes the task's scoring. */
export function scoreOutput(task: unknown, output: string, messages: unknown): boolean {
  const kind = pyItem(pyItem(task, 'scoring'), 'kind');
  const expected = pyItem(pyItem(task, 'scoring'), 'expected');
  if (pyEq(kind, 'json_equal')) return pyJsonEquals(output, expected);
  if (pyEq(kind, 'contains')) {
    for (const term of pyIter(expected)) {
      if (!containsTerm(output, pyStr(term))) return false;
    }
    return true;
  }
  if (pyEq(kind, 'tool_trace')) {
    const trace = pyToolNames(messages);
    // An ordered subsequence: each name is looked for after the one before it.
    let at = 0;
    for (const name of pyIter(expected)) {
      while (at < trace.length && !pyEq(trace[at], name)) at += 1;
      if (at === trace.length) return false;
      at += 1;
    }
    return true;
  }
  throw new PyBuiltinValueError(`unknown scoring kind '${pyStr(kind)}'`);
}
