/**
 * What a failed or killed write of a skill leaves, for the skill installer, the approves and the
 * promotion (#316 J105-PT88): the error a failed back-out hands on (`skillfile.ts` holds it), the empty
 * backup folder, and the temp folders of a process that died.
 *
 * WHOSE A TEMP FOLDER IS. A write builds `<skill>.tmp-<pid>-<n>` and sets the old skill aside as
 * `<skill>.old-<pid>-<n>` (`skillfile.ts`). The name alone proves nothing: `fix-x.old-2026-12` may be a
 * copy the user made. So each write first leaves a note, `~/.bantamkit/skill-writes/<name>.<pid>`, and
 * removes it at its end. A folder is removed only when a note of a dead process names that skill and
 * that pid; without a note it stays.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { lockHostName, pidAlive } from './lockhost.js';
import { BackOutError, backedOut, backupDir, backupRoot, codeOf, leadsOut, SkillFileError, whyOf } from './skillfile.js';
import { oneLine } from './textutil.js';

export { BackOutError, backedOut, codeOf, whyOf };

function removeTree(p: string): void {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

function removeEmpty(dir: string): void {
  try {
    fs.rmdirSync(dir);
  } catch {
    /* not empty, or gone */
  }
}

function removeFile(p: string): void {
  try {
    fs.unlinkSync(p);
  } catch {
    /* gone */
  }
}

const lexists = (p: string): boolean => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

// ------------------------------------------------------------------------------- the backups

/** The folder of `name`'s backups removed when it holds none. */
export function dropEmptyBackups(home: string, name: string): void {
  removeEmpty(path.join(backupRoot(home), name));
}

/** A backup that backs nothing up any more, and its name's folder when that leaves it empty. */
export function dropBackup(backup: string): void {
  removeTree(backup);
  removeEmpty(path.dirname(backup));
}

/** `backupDir` that leaves no empty folder behind when it fails. */
export function backUp(home: string, target: string, now: string): string {
  try {
    return backupDir(backupRoot(home), target, now);
  } catch (e) {
    dropEmptyBackups(home, path.basename(target));
    throw e;
  }
}

// --------------------------------------------------------------------- the notes and the sweep

const PID = /^[1-9][0-9]{0,9}$/;
/** A note's age before its process counts as dead where nobody can say: a write takes milliseconds. */
const NOTE_LEFT_MS = 3_600_000;

const notesDir = (home: string): string => path.join(home, '.bantamkit', 'skill-writes');

/** `body()`, which writes the directory `target` of skill `name` through temp folders beside it, with a
 * note while it runs. Best effort: with no note, a kill leaves its folders to the user.
 *
 * `target` may come from the state file, and `body` may remove it whole: what is not
 * `<.bantamkit or .claude>/skills/<name>` is refused. */
export function noted<T>(home: string, name: string, target: string, body: () => T): T {
  const skills = path.dirname(target);
  const above = path.basename(path.dirname(skills));
  if (path.basename(target) !== name || path.basename(skills) !== 'skills' || (above !== '.bantamkit' && above !== '.claude')) {
    throw new SkillFileError(oneLine(`${target} is not the folder of the skill ${name}, so it was left as it is`));
  }
  const dir = notesDir(home);
  const note = path.join(dir, `${name}.${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(note, `${lockHostName()}\n${target}`);
  } catch {
    /* the write itself says what is wrong with the disk */
  }
  const end = (): void => {
    removeFile(note);
    removeEmpty(dir);
  };
  let got: T;
  try {
    got = body();
  } catch (e) {
    end();
    throw e;
  }
  end(); // not in a `finally`: Python's KeyboardInterrupt undoes nothing, so its note stays
  return got;
}

/** The directory a dead process was writing; null when it may be alive, "" when the note says nothing. */
function deadTarget(note: string, pid: number): string | null {
  const alive = pidAlive(pid);
  if (alive === true) return null;
  let host: string;
  let target: string;
  let age: number;
  try {
    const text = fs.readFileSync(note, 'utf8');
    const cut = text.indexOf('\n');
    host = text.slice(0, Math.max(cut, 0));
    target = cut < 0 ? '' : text.slice(cut + 1);
    age = Date.now() - fs.statSync(note).mtimeMs;
  } catch {
    return null;
  }
  // a pid is this machine's to judge only for a process of this machine
  if ((alive === null || host !== lockHostName()) && age <= NOTE_LEFT_MS) return null;
  return target;
}

/**
 * The temp folders of `pid` beside `target`, and in its backups, removed; false when one is kept. A set
 * aside skill is kept while the skill is not in its place: it may be the only copy. Nothing is removed
 * from a skills folder that leads out of its project.
 */
function clear(home: string, name: string, target: string, pid: string): boolean {
  let whole = leadsOut(target) === null;
  for (const kind of whole ? ['tmp', 'old'] : []) {
    const head = `${name}.${kind}-${pid}-`;
    for (const entry of names(path.dirname(target))) {
      if (!entry.startsWith(head) || !PID.test(entry.slice(head.length))) continue;
      const left = path.join(path.dirname(target), entry);
      if (kind === 'old' && lexists(path.join(left, name)) && !lexists(target)) whole = false;
      else removeTree(left);
    }
  }
  const backups = path.join(backupRoot(home), name);
  const mark = `.tmp-${pid}-`;
  for (const entry of names(backups)) {
    const at = entry.indexOf(mark);
    if (at > 0 && PID.test(entry.slice(at + mark.length))) removeTree(path.join(backups, entry));
  }
  removeEmpty(backups);
  return whole;
}

function names(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** The temp folders dead processes left of skill `name` removed, best effort; never a live one's. */
export function sweepLeft(home: string, name: string): void {
  const dir = notesDir(home);
  for (const entry of names(dir)) {
    if (!entry.startsWith(`${name}.`)) continue;
    const pid = entry.slice(name.length + 1);
    if (!PID.test(pid)) continue;
    const note = path.join(dir, entry);
    const target = deadTarget(note, Number(pid));
    if (target === null) continue;
    if (path.basename(target) !== name || clear(home, name, target, pid)) removeFile(note);
  }
  removeEmpty(dir);
}
