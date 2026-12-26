/**
 * #206 Task 11: the `skill_propose` prompt and the skills SessionStart line. Compiled by crabpot
 * into `bantamkit/_generated/skillproposecore.py` (#316 G6): the list, `render`, the three
 * approves that draft (J105-PT14) and the line. `render` and the approves are async because the
 * drafter's chain is; in Python they are plain functions. `skillpropose.ts` re-exports it.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { isOsError } from './oserror.js';
import { cmpCodepoint } from './pysem.js';
import { pyDecodeUtf8 } from './memory/pyfs.js';
import { readRegular } from './regularfile.js';
import {
  bundle,
  bundleJson,
  defaultChain,
  draft,
  DRAFTER_HOST,
  draftsLog,
  gate,
  improve,
  improveBundle,
  improveCheck,
  logLine,
  TUNE_KINDS,
  type Handoff,
  type Stopped,
} from './skilldraftcore.js';
import { backupRoot, parseSkill, readState, SKILL_FILE, SkillFileError, statePath, undoDir, updateState, type SkillsState } from './skillfile.js';
import { HOST_CLAUDE_CODE, selectAdapter } from './skillhost.js';
import { applyText, csv, draftEntry, draftText, install, installRoot, liveText, newVersion, removeDir, skillText, takeAway, tally, undo, type Installed } from './skillinstallcore.js';
import { BackOutError, backUp, dropBackup, dropEmptyBackups, noted, sweepLeft, whyOf } from './skillleft.js';
import { PENDING_MAX, ProposalsError, readProposals, writeProposals } from './skillminecore.js';
import { codeOf, demote, linkPath, promote, recordRefusal, type PromoteResult } from './skillpromote.js';
import { LogSegment } from './storage/logsegment.js';
import { auditEnabled } from './storage/retention.js';
import { oneLine } from './textutil.js';


export type Rec = Record<string, unknown>;

export const SKILL_PROPOSE_NAME = 'skill_propose';
export const SKILL_PROPOSE_PROMPT_TITLE = 'bantamkit skill proposals';
export const SKILL_PROPOSE_PROMPT_DESCRIPTION =
  'List the skills bantamkit proposes from your repeated, successful work and the ones it ' +
  'installed, or approve, reject, undo, promote or demote one by its id or name.';
/** `[name, description]` of the prompt's arguments, all optional, in Claude Code's fill order. */
export const ARGUMENTS: readonly (readonly [string, string])[] = [
  ['action', 'list (the default), approve, reject, undo, promote or demote'],
  ['target', 'a proposal id, or the name of an installed skill'],
  ['level', 'project or user: where an approved skill is installed'],
];
export const ACTIONS: readonly string[] = ['list', 'approve', 'reject', 'undo', 'promote', 'demote'];
export const COMMAND = '/mcp__bantamkit__skill_propose';
/** The `maxTokens` of the one `sampling/createMessage` request a draft sends. */
export const SAMPLING_MAX_TOKENS = 4096;
/** Where the host agent writes its draft: `~/.bantamkit/skill-handoff/<proposal id>/SKILL.md`. */
export const HANDOFF_DIR = 'skill-handoff';
export const LINE_MAX_BYTES = 200;

export const EMPTY =
  'bantamkit skill proposals: nothing is pending and no skill is installed. The daily run ' +
  'proposes a skill once the same work has succeeded 3 times in shiftwork or workflow units or 5 times ' +
  'in sessions.';

/** Keys read through a binding: `with`, `names`, `events` and `at` are method names crabpot will not read as a value. */
const WITH = 'with';
const NAMES = 'names';
const EVENTS = 'events';
const AT = 'at';

export type Sampler = (system: string, user: string) => Promise<unknown>;

export const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
export const str = (v: unknown): v is string => typeof v === 'string';

export function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER ? v : null;
}

export const num = (v: unknown): string => {
  const n = int(v);
  return n === null ? '?' : String(n);
};

export const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter(str) : []);

/** An argument as typed: absent or "" is null; `name=value` is read as `value`. */
export function arg(value: unknown, name: string): string | null {
  if (!str(value) || value === '') return null;
  const prefix = `${name}=`;
  const v = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return v || null;
}

export function handoffPath(home: string, cid: string): string {
  return path.join(home, '.bantamkit', HANDOFF_DIR, cid, 'SKILL.md');
}

export function records(doc: Rec | null): Rec[] {
  if (doc === null) return [];
  return (doc['clusters'] as unknown[]).filter((r): r is Rec => isObj(r) && str(r['id']));
}

function pending(doc: Rec | null): Rec[] {
  return records(doc)
    .filter((r) => r['status'] === 'pending')
    .slice(0, PENDING_MAX);
}

export function skills(state: SkillsState | null): Map<string, Rec> {
  const out = new Map<string, Rec>();
  if (state === null) return out;
  for (const [n, e] of Object.entries(state.skills)) if (isObj(e)) out.set(n, e);
  return out;
}

export function waiting(state: SkillsState | null): [string, Rec][] {
  const all = skills(state);
  const out: [string, Rec][] = [];
  for (const name of [...all.keys()].sort(cmpCodepoint)) {
    const p = all.get(name)!['proposal'];
    if (isObj(p) && p['status'] === 'pending' && str(p['kind'])) out.push([name, p]);
  }
  return out;
}

/** Description tunes waiting on a drafter (Task 10b's `entry.tune`), by name. */
export function tuning(state: SkillsState | null): Map<string, Rec> {
  const all = skills(state);
  const out = new Map<string, Rec>();
  for (const name of [...all.keys()].sort(cmpCodepoint)) {
    const t = all.get(name)!['tune'];
    if (isObj(t) && strs(t['kinds']).length > 0) out.set(name, t);
  }
  return out;
}

export const tuneKinds = (t: Rec): string[] => TUNE_KINDS.filter((k) => strs(t['kinds']).includes(k));

export function stateOrNull(home: string): SkillsState | null {
  try {
    return readState(home);
  } catch (e) {
    if (e instanceof SkillFileError) return null;
    throw e;
  }
}

// --------------------------------------------------------------------------------- list

function proposalLines(r: Rec): string[] {
  const pitfalls: string[] = [];
  for (const p of Array.isArray(r['pitfalls']) ? r['pitfalls'] : []) {
    if (isObj(p) && str(p['id'])) {
      const f = p['failure'];
      pitfalls.push(str(f) && f ? `${p['id']} (${f})` : p['id']);
    }
  }
  const ids = (Array.isArray(r['evidence']) ? r['evidence'] : [])
    .filter((e): e is Rec => isObj(e) && str(e['id']))
    .map((e) => e['id'] as string);
  const source = str(r['source']) ? r['source'] : '?';
  const level = str(r['level']) ? r['level'] : '?';
  const id = r['id'] as string;
  return [
    `- ${id}: ${source}, ${num(r['successes'])} of ${num(r['bar'])} successes, ${level} level`,
    `  keywords: ${strs(r['keywords']).join(', ') || '-'}`,
    `  steps: ${strs(r['steps']).join('; ') || '-'}`,
    `  pitfalls: ${pitfalls.join('; ') || '-'}`,
    `  evidence: ${ids.join(', ') || '-'}`,
    `  approve: ${COMMAND} approve ${id}   reject: ${COMMAND} reject ${id}`,
  ].map((line) => oneLine(line));
}

function waitingLines(name: string, p: Rec): string[] {
  const other = str(p[WITH]) ? p[WITH] : '?';
  const what =
    p['kind'] === 'remove'
      ? 'remove it (unused through probation, but edited by hand, so never removed for you)'
      : p['kind'] === 'merge'
        ? `merge it with ${other} (the two are put in front of the same sessions)`
        : p['kind'] === 'split'
          ? `split it in two, drafted from clusters ${strs(p['into']).join(' and ') || '?'} ` +
            `(${num(p['successes'])} successes in the two clusters)`
          : `a proposed ${p['kind'] as string} change`;
  const out = [oneLine(`- ${name}: ${what}`)];
  const diff = p['diff'];
  if (str(diff) && diff) out.push('  ```diff', ...diff.split('\n').map((line) => `  ${oneLine(line)}`), '  ```');
  out.push(`  approve: ${COMMAND} approve ${name}   reject: ${COMMAND} reject ${name}`);
  return out;
}

function skillLine(name: string, e: Rec): string {
  const parts = [`- ${name} v${num(e['version'])}`, e['auto'] === true ? 'auto' : 'approved', `${str(e['level']) ? e['level'] : '?'} level`];
  const until = e['probation_until'];
  if (str(until)) parts.push(`on probation until ${until.slice(0, 10)}`);
  const promoted = e['promoted'];
  if (isObj(promoted)) parts.push(`promoted (${str(promoted['mode']) ? promoted['mode'] : '?'})`);
  const refused = e['promote_refused'];
  if (isObj(refused) && str(refused['reason'])) parts.push(`promotion refused: ${refused['reason']}`);
  return oneLine(parts.join(', '));
}

export function renderList(home: string): string {
  const out: string[] = [];
  let doc: Rec | null = null;
  try {
    doc = readProposals(home);
  } catch (e) {
    if (!(e instanceof ProposalsError)) throw e;
    out.push(`The proposals could not be read: ${e.message}.`);
  }
  let state: SkillsState | null = null;
  try {
    state = readState(home);
  } catch (e) {
    if (!(e instanceof SkillFileError)) throw e;
    out.push(`The installed skills could not be read: ${e.message}.`);
  }
  const open = pending(doc);
  const items = waiting(state);
  const tunes = tuning(state);
  const live = skills(state);
  if (!out.length && !open.length && !items.length && !live.size) return EMPTY;
  const lines = ['bantamkit skill proposals', '', ...out, ...(out.length ? [''] : [])];
  if (open.length) {
    lines.push(`Pending (${open.length} of at most ${PENDING_MAX}):`);
    for (const r of open) lines.push(...proposalLines(r));
  } else {
    lines.push('No proposal is pending.');
  }
  if (items.length) {
    lines.push('', 'Waiting on you:');
    for (const [name, p] of items) lines.push(...waitingLines(name, p));
  }
  if (tunes.size) {
    lines.push('', 'Waiting on a drafter (applied without asking once drafted):');
    for (const [name, t] of tunes) {
      lines.push(
        `- ${name}: ${tuneKinds(t).join(' and ')} its description`,
        `  draft it: ${COMMAND} approve ${name}   drop it: ${COMMAND} reject ${name}`,
      );
    }
  }
  lines.push('');
  if (live.size) {
    lines.push('Installed:');
    for (const n of [...live.keys()].sort(cmpCodepoint)) lines.push(skillLine(n, live.get(n)!));
    lines.push(`  undo: ${COMMAND} undo <name>   promote: ${COMMAND} promote <name>   demote: ${COMMAND} demote <name>`);
  } else {
    lines.push('No skill is installed.');
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------ approve

export function handoffText(rec: Rec, handoff: Handoff, home: string): string {
  const id = rec['id'] as string;
  return (
    `No sampling client or endpoint drafted proposal ${id}, so you draft it.\n\n` +
    `1. Write ONE file, ${handoffPath(home, id)}, with your own file tools, following these instructions:\n\n` +
    `${handoff.instructions}\n\n` +
    `The evidence bundle:\n\n\`\`\`json\n${bundleJson(handoff.bundle)}\n\`\`\`\n\n` +
    `2. Then run ${COMMAND} approve ${id} again. bantamkit gates the file, adds its metadata and installs it under ` +
    `${handoff.target}, with references/evidence.md written from the evidence. Write nothing else.`
  );
}

export const gateFailed = (where: string, reasons: readonly string[], tail: string): string =>
  [`${where} did not pass the gate, so nothing was installed:`, ...reasons.map((r) => `- ${oneLine(r)}`), tail].join('\n');

export function installNow(
  rec: Rec,
  doc: Rec,
  text: string,
  level: string | null,
  home: string,
  cwd: string | null,
  now: string,
): string {
  const id = rec['id'] as string;
  if (selectAdapter(home).host !== HOST_CLAUDE_CODE) {
    let root: string;
    let stamped: string;
    try {
      [, root] = installRoot(rec, level, home);
      stamped = skillText(rec, text);
    } catch (e) {
      if (!(e instanceof SkillFileError)) throw e;
      return `could not prepare proposal ${id}: ${e.message}`;
    }
    return (
      'No Claude Code skill directory was found on this host, so nothing was written. ' +
      `Place this file yourself, as ${root}/<name>/SKILL.md where <name> is its name:\n\n` +
      `\`\`\`markdown\n${stamped}\`\`\``
    );
  }
  let got;
  try {
    got = install(rec, text, level, home, now, false);
  } catch (e) {
    const stray = strayOf(rec, level, null, home);
    if (stray !== null) return `could not install proposal ${id}: ${whyOf(e)}\n- ${stray}`;
    if (!(e instanceof SkillFileError)) throw e;
    return `could not install proposal ${id}: ${e.message}`;
  }
  try {
    writeProposals(home, doc);
  } catch (e) {
    const left = takeOut(got, home);
    if (left === null) throw e;
    return `could not install proposal ${id}: ${whyOf(e)}\n- ${left}`;
  }
  dropHandoff(handoffPath(home, id));
  // Approve is the user's say-so, so it promotes at once, not gated by BANTAMKIT_SKILL_AUTO.
  let p: PromoteResult;
  try {
    p = promote(got.name, home, cwd, now);
  } catch (e) {
    // The install already happened, so a promote that throws (the link's parent cannot be
    // made, the copy fallback fails) is a refusal like any other, not a lost reply (#301).
    if (!isOsError(e) && !(e instanceof SkillFileError)) throw e;
    const code = e instanceof BackOutError ? e.message : isOsError(e) ? codeOf(e) : 'EUNKNOWN';
    p = { ok: false, mode: null, reason: `could not link ${linkPath(got.path)}: ${code}` };
  }
  if (!p.ok) {
    try {
      recordRefusal(home, got.name, now, p.reason);
    } catch (e) {
      // the skill is in place: only the note that keeps the daily run from trying again today is lost
      if (!isOsError(e) && !(e instanceof SkillFileError)) throw e;
    }
  }
  const said = p.ok ? p.reason : `not promoted: ${p.reason}`;
  return `installed skill ${got.name} at ${got.path} (${got.level} level).\n${said}\nundo: ${COMMAND} undo ${got.name}`;
}


export const TUNE_HANDOFF = 'tune-';

export function tuneHandoffText(name: string, handoff: Handoff, p: string): string {
  return (
    `No sampling client or endpoint drafted the tune of ${name}, so you draft it.\n\n` +
    `1. Write ONE file, ${p}, with your own file tools, following these instructions:\n\n` +
    `${handoff.instructions}\n` +
    `2. Then run ${COMMAND} approve ${name} again. bantamkit takes only the description from ` +
    `the file, gates the skill with it and applies it as ${name}'s next version. Write ` +
    'nothing else.'
  );
}

export const applyFailed = (s: string): string => s.replace('nothing was installed', 'nothing was applied');

export function dropTune(home: string, name: string): void {
  updateState(home, (fresh) => {
    const e = fresh.skills[name];
    if (isObj(e)) delete e['tune'];
  });
}

export function dropProposal(home: string, name: string, status: string | null = null): void {
  updateState(home, (fresh) => {
    const entry = fresh.skills[name];
    if (isObj(entry) && isObj(entry['proposal'])) {
      if (status === null) delete entry['proposal'];
      else entry['proposal']['status'] = status;
    }
  });
}

export function splitHandoffText(name: string, todo: Array<[string, Handoff]>, home: string): string {
  const out = [
    `No sampling client or endpoint drafted the split of ${name}, so you draft it: one ` +
      'skill per cluster, each with its own name and its own trigger phrases.',
    '',
  ];
  for (let i = 0; i < todo.length; i += 1) {
    const cid = todo[i]![0];
    const handoff = todo[i]![1];
    out.push(
      `${i + 1}. Write ONE file, ${handoffPath(home, cid)}, with your own file tools, following ` + 'these instructions:',
      '',
      handoff.instructions,
      '',
      `The evidence bundle of cluster ${cid}:`,
      '',
      `\`\`\`json\n${bundleJson(handoff.bundle)}\n\`\`\``,
      '',
    );
  }
  out.push(
    `${todo.length + 1}. Then run ${COMMAND} approve ${name} again. bantamkit gates each file, ` +
      `installs both skills and removes ${name} (undo: ${COMMAND} undo ${name}). Write nothing ` +
      'else.',
  );
  return out.join('\n');
}

export const isFileAt = (p: string): boolean => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

export const isDirAt = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** One half of an undone split moved to `removed` (its proposal dropped); hoisted out of
 * `undoSplit`'s loop (a closure crabpot does not define inside a loop). */
function retireHalf(home: string, half: string): void {
  updateState(home, (fresh) => {
    const got = fresh.skills[half];
    delete fresh.skills[half];
    if (isObj(got)) {
      delete got['proposal'];
      if (!isObj(fresh['removed'])) fresh['removed'] = {};
      (fresh['removed'] as Rec)[half] = got;
    }
  });
}

export function undoSplit(name: string, split: Rec, home: string, now: string): string {
  const names = strs(split[NAMES]);
  const into = strs(split['into']);
  const n = int(split['successes']) ?? 0;
  let said: string;
  try {
    for (const half of names) {
      const e = skills(stateOrNull(home)).get(half);
      if (e === undefined || !str(e['path'])) continue;
      if (isObj(e['promoted'])) demote(half, home);
      const target = e['path'];
      if (isDirAt(target)) {
        takeAway(home, half, target, now);
      }
      retireHalf(home, half);
    }
    said = undo(name, home);
  } catch (err) {
    if (!(err instanceof SkillFileError)) throw err;
    return err.message;
  }
  let cluster: unknown = null;
  updateState(home, (fresh) => {
    const e = fresh.skills[name];
    if (isObj(e)) {
      delete e['split'];
      e['split_rejected_at'] = n;
      cluster = e['cluster'];
    }
  });
  let doc: Rec | null;
  try {
    doc = readProposals(home);
  } catch (err) {
    if (!(err instanceof ProposalsError)) throw err;
    doc = null;
  }
  if (doc !== null) {
    for (const rec of records(doc)) {
      if (!into.includes(rec['id'] as string)) continue;
      if (rec['id'] === cluster) {
        rec['status'] = 'installed';
      } else {
        rec['status'] = 'rejected';
        rec['rejected_at'] = int(rec['successes']) ?? 0;
      }
    }
    writeProposals(home, doc);
  }
  const removed = names.length > 0 ? `; ${names.join(' and ')} removed` : '';
  return `${said}${removed}; the split is marked rejected`;
}

/** A split rejected (or undone) is remembered by its summed count, so the daily run offers it
 * again only once that count has doubled (`skillinstall.splitOffers`). */
export function rejectSplit(home: string, name: string, p: Rec): void {
  const n = int(p['successes']) ?? 0;
  updateState(home, (fresh) => {
    const entry = fresh.skills[name];
    if (isObj(entry)) entry['split_rejected_at'] = n;
  });
}

export function approveItem(name: string, p: Rec, home: string, now: string): string {
  if (p['kind'] === 'remove') {
    const entry = skills(stateOrNull(home)).get(name) ?? {};
    if (isObj(entry['promoted'])) {
      try {
        demote(name, home);
      } catch (e) {
        if (!(e instanceof SkillFileError)) throw e;
        return `could not remove skill ${name}: ${e.message}`;
      }
    }
    const target = str(entry['path']) ? entry['path'] : null;
    let isDir = false;
    try {
      isDir = target !== null && fs.statSync(target).isDirectory();
    } catch {
      isDir = false;
    }
    if (target !== null && isDir) {
      takeAway(home, name, target, now);
    }
    updateState(home, (fresh) => {
      const gone = fresh.skills[name];
      delete fresh.skills[name];
      if (isObj(gone)) {
        delete gone['proposal'];
        if (!isObj(fresh['removed'])) fresh['removed'] = {};
        (fresh['removed'] as Rec)[name] = gone;
      }
    });
    return `removed skill ${name}.\nundo: ${COMMAND} undo ${name}`;
  }
  if (p['kind'] === 'merge') {
    const other = str(p[WITH]) ? p[WITH] : '?';
    return `merging ${name} with ${other} is not done for you: merge them by hand, then ${COMMAND} reject ${name}`;
  }
  const text = p['text'];
  if (!str(text)) return `the proposed ${p['kind'] as string} change to ${name} carries no text to apply`;
  const base = str(p['base']) ? p['base'] : null;
  let said: string;
  try {
    said = newVersion(name, text, home, now, 'approved', base);
  } catch (e) {
    if (!(e instanceof SkillFileError)) throw e;
    return `could not apply the proposed change to ${name}: ${e.message}`;
  }
  dropProposal(home, name);
  return said;
}

// ------------------------------------------------------------------------- the three approves
//
// Each backs out on any error, then hands that error on; what a back-out could not undo is said in
// the reply, with the first error (#316 J105-PT87). A killed approve backs nothing out: the next one
// finds what it left (`leftOf`) and says what to remove.

/** A skill this approve installed taken out again; what is left of it and where, null when nothing. */
function takeOut(got: Installed, home: string): string | null {
  try {
    undo(got.name, home);
    return null;
  } catch (e) {
    const where = isDirAt(got.path) ? `installed at ${got.path}` : `listed in ${statePath(home)}`;
    return `${got.name} is still ${where}: ${whyOf(e)}`;
  }
}

/**
 * What stands in the way of a skill for cluster `rec`, and how it is removed; null when nothing does:
 * a skill of that cluster other than `except`, or one the state does not know (a kill between the two
 * writes of an install). An entry whose directory is gone is no skill: it goes to `removed`.
 */
function leftOf(rec: Rec, level: string | null, except: string | null, home: string): string | null {
  const cid = rec['id'] as string;
  const live = skills(stateOrNull(home));
  for (const [name, entry] of live) {
    if (name === except || entry['cluster'] !== cid || !str(entry['path'])) continue;
    if (isDirAt(entry['path'])) {
      return `cluster ${cid} already has the skill ${name} at ${entry['path']} (${COMMAND} undo ${name} removes it)`;
    }
    retireHalf(home, name);
  }
  return strayOf(rec, level, except, home);
}

/** A skill directory of cluster `rec` that the state does not know, as `leftOf` says it. */
function strayOf(rec: Rec, level: string | null, except: string | null, home: string): string | null {
  const cid = rec['id'] as string;
  let live: Map<string, Rec>;
  let root: string;
  let names: string[];
  try {
    live = skills(stateOrNull(home));
    [, root] = installRoot(rec, level, home);
    names = fs.readdirSync(root).sort(cmpCodepoint);
  } catch (e) {
    if (!isOsError(e) && !(e instanceof SkillFileError)) throw e;
    return null;
  }
  for (const name of names) {
    // a name with a dot is a temp or a set-aside directory, never a skill's
    if (name === except || live.has(name) || name.includes('.')) continue;
    const at = path.join(root, name);
    if (clusterOf(path.join(at, SKILL_FILE)) === cid) {
      return `${at} holds a skill of cluster ${cid} that is not installed (delete that directory)`;
    }
  }
  return null;
}

/** The cluster the SKILL.md at `p` was made from; null when it names none or cannot be read. */
function clusterOf(p: string): unknown {
  const text = stagedText(p);
  if (text === null) return null;
  try {
    return parseSkill(text).metadata['bantamkit-cluster'] ?? null;
  } catch (e) {
    if (!(e instanceof SkillFileError)) throw e;
    return null;
  }
}

const removeFirst = (parts: readonly string[], target: string): string =>
  `${parts.join(' and ')}; remove that, then run ${COMMAND} approve ${target} again`;

/** The text of the SKILL.md the host agent staged at `p`; null when it cannot be read as UTF-8. */
function stagedText(p: string): string | null {
  try {
    return pyDecodeUtf8(readRegular(p));
  } catch {
    return null;
  }
}

/** The directory of a used hand-off file removed: the skill is already in place. */
const dropHandoff = (p: string): void => removeTree(path.dirname(p));

/** A directory nothing needs any more removed, best effort. */
function removeTree(p: string): void {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    /* left behind, it does no harm */
  }
}

/** Whether anything is at `p`, a dangling link included. */
function isThere(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** What puts a skill whose files are gone back (a kill while they were replaced): `undo`, when its
 * newest backup holds them; "" when none does. */
function comesBack(name: string, entry: Rec, home: string): string {
  const dir = path.join(backupRoot(home), name);
  let names: string[];
  try {
    names = fs.readdirSync(dir).sort(cmpCodepoint);
  } catch {
    return '';
  }
  if (names.length === 0 || !isFileAt(path.join(dir, names[names.length - 1]!, SKILL_FILE))) return '';
  const twice = isObj(entry['promoted']) ? ' twice (the first only demotes it)' : '';
  return `; run ${COMMAND} undo ${name}${twice} to put it back from its backup, then approve ${name} again`;
}

/** A proposal approved: its stored draft, else the host agent's staged file, else the chain. */
async function approveProposal(
  rec: Rec,
  doc: Rec,
  level: string | null,
  home: string,
  cwd: string | null,
  now: string,
  sampler: Sampler | null,
  stopped: Stopped | undefined,
): Promise<string> {
  const cid = rec['id'] as string;
  if (rec['status'] === 'installed') return `proposal ${cid} is already installed`;
  const inTheWay = leftOf(rec, level, null, home);
  if (inTheWay !== null) return `could not install proposal ${cid}: ${removeFirst([inTheWay], cid)}`;
  if (rec['eligible'] !== true) {
    return `proposal ${cid} has not cleared its bar: ${num(rec['successes'])} of ${num(rec['bar'])} successes`;
  }
  const stored = draftText(rec);
  if (stored !== null) {
    const g = gate(stored, bundle(rec), home, cwd);
    if (!g.ok) {
      // A draft that passed when mined can fail now (a skill took its name since). Kept, it
      // would be refused on every approve; discarded, the next approve drafts anew.
      const was = rec['draft'] as Rec;
      delete rec['draft'];
      const drafter = typeof was['drafter'] === 'string' ? was['drafter'] : null;
      const outcome = { drafter, ok: false, text: null, reasons: g.reasons, unreachable: [], handoff: null };
      new LogSegment(draftsLog(home)).append(logLine(outcome, now, cid));
      writeProposals(home, doc);
      return gateFailed(
        'The stored draft',
        g.reasons,
        `It was discarded and logged; run ${COMMAND} approve ${cid} again to draft anew.`,
      );
    }
    return installNow(rec, doc, stored, level, home, cwd, now);
  }
  const staged = handoffPath(home, cid);
  if (isFileAt(staged)) {
    const text = stagedText(staged);
    if (text === null) return `${staged} is not UTF-8 text; nothing was installed`;
    const g = gate(text, bundle(rec), home, cwd);
    const outcome = { drafter: DRAFTER_HOST, ok: g.ok, text: g.ok ? text : null, reasons: g.reasons, unreachable: [], handoff: null };
    new LogSegment(draftsLog(home)).append(logLine(outcome, now, cid));
    if (!g.ok) return gateFailed(`The SKILL.md at ${staged}`, g.reasons, `Fix it and run ${COMMAND} approve ${cid} again.`);
    return installNow(rec, doc, text, level, home, cwd, now);
  }
  const out = await draft(rec, defaultChain(sampler, true), home, cwd, now, null, stopped);
  if (out.handoff !== null) return handoffText(rec, out.handoff, home);
  if (!out.ok || out.text === null) {
    return gateFailed(`The draft from ${String(out.drafter)}`, out.reasons, `It was discarded and logged; proposal ${cid} stays as it is.`);
  }
  rec['draft'] = draftEntry(out.drafter, out.text, now);
  writeProposals(home, doc);
  return installNow(rec, doc, out.text, level, home, cwd, now);
}

/** A tune that failed on the way undone: the proposed change dropped, or the SKILL.md at `target` back at
 * `raw`. What is left and where, null when nothing. */
function putBack(name: string, target: string, raw: Uint8Array, event: string | null, home: string): string | null {
  let left = `the proposed change to ${name} is still in ${statePath(home)}`;
  try {
    if (event !== null && !event.startsWith('improved skill ')) {
      dropProposal(home, name);
      return null;
    }
    if (!isFileAt(path.join(target, SKILL_FILE))) return `${name} is no longer at ${target}; its files are beside it, in ${name}.old-<number>-<number>`;
    left = `${name} keeps its tuned description at ${target}`;
    if (!fs.readFileSync(path.join(target, SKILL_FILE)).equals(raw)) undo(name, home);
    return null;
  } catch (e) {
    return `${left}: ${whyOf(e)}`;
  }
}

/** A description tune the daily run could not draft: drafted here, gated, and applied without asking (it
 * is low risk); on a skill edited by hand it becomes a proposed change instead. */
async function approveTune(name: string, entry: Rec, t: Rec, home: string, cwd: string | null, now: string, sampler: Sampler | null, stopped: Stopped | undefined): Promise<string> {
  const kinds = tuneKinds(t);
  const live = liveText(entry);
  if (live === null) {
    return `skill ${name} has no SKILL.md at ${entry['path'] === undefined || entry['path'] === null ? 'None' : String(entry['path'])}${comesBack(name, entry, home)}`;
  }
  const [target, raw] = live;
  let text: string;
  let ids: string[];
  try {
    text = pyDecodeUtf8(raw);
  } catch {
    return `skill ${name} is not UTF-8 text`;
  }
  try {
    ids = csv(parseSkill(text).metadata['bantamkit-evidence']);
  } catch (e) {
    if (e instanceof SkillFileError) return `could not read skill ${name}: ${e.message}`;
    throw e;
  }
  const cid = str(entry['cluster']) ? entry['cluster'] : '';
  let doc: Rec | null = null;
  try {
    doc = readProposals(home);
  } catch (e) {
    if (!(e instanceof ProposalsError)) throw e;
  }
  const rec = records(doc).find((r) => r['id'] === cid) ?? null;
  const b = improveBundle(rec, cid, ids);
  const versions = isObj(entry['versions']) ? entry['versions'] : {};
  const vk = String(int(entry['version']));
  const v: Rec = Object.hasOwn(versions, vk) && isObj(versions[vk]) ? (versions[vk] as Rec) : {};
  const counts = { false_fires: tally(v, 'false_fires'), injects: tally(v, 'injects'), misses: tally(v, 'misses') };
  const staged = handoffPath(home, TUNE_HANDOFF + name);
  let final: string;
  if (isFileAt(staged)) {
    const answer = stagedText(staged);
    if (answer === null) return `${staged} is not UTF-8 text; nothing was applied`;
    const [got, reasons] = improveCheck(answer, text, b, home, cwd, target);
    const outcome = { drafter: DRAFTER_HOST, ok: got !== null, text: got, reasons, unreachable: [], handoff: null };
    new LogSegment(draftsLog(home)).append(logLine(outcome, now, b.cluster));
    if (got === null) return applyFailed(gateFailed(`The SKILL.md at ${staged}`, reasons, `Fix it and run ${COMMAND} approve ${name} again.`));
    final = got;
  } else {
    const out = await improve(kinds, text, b, counts, defaultChain(sampler, true), home, cwd, now, target, stopped);
    if (out.handoff !== null) return tuneHandoffText(name, out.handoff, staged);
    if (!out.ok || out.text === null) {
      return applyFailed(gateFailed(`The draft from ${String(out.drafter)}`, out.reasons, `It was discarded and logged; the tune of ${name} still waits.`));
    }
    final = out.text;
  }
  let event: string | null = null;
  let reasons: string[] = [];
  try {
    [event, reasons] = applyText(name, final, home, cwd, now, b);
    if (event !== null) dropTune(home, name);
  } catch (e) {
    const left = putBack(name, target, raw, event, home);
    // put back here after all: what `newVersion` could not do is done
    if (left === null) throw e instanceof BackOutError ? e.first : e;
    return `could not apply the tune of ${name}: ${whyOf(e)}\n- ${left}`;
  }
  if (event === null) return [`could not apply the tune of ${name}:`, ...reasons.map((r) => `- ${oneLine(r)}`)].join('\n');
  dropHandoff(staged);
  if (event.startsWith('improved skill ')) return `${event}, its description tuned (${kinds.join(' and ')})`;
  return `${name} was edited by hand, so its tuned description waits on you as a proposed change: ${COMMAND} list shows it`;
}

/** #247: a split approved. Each of the two clusters is drafted like a proposal, gated with the skill being
 * split as `own` (it is going away), the first installed before the second is gated (so the two cannot share
 * a name or a trigger), then the skill is removed with a backup. Anything that fails leaves the skill as it
 * was and nothing of the split installed; the state is written last, so what fails after it cannot. */
async function approveSplit(name: string, p: Rec, home: string, cwd: string | null, now: string, sampler: Sampler | null, stopped: Stopped | undefined): Promise<string> {
  const entry = skills(stateOrNull(home)).get(name) ?? {};
  const own = str(entry['path']) ? entry['path'] : null;
  const into = strs(p['into']);
  let doc: Rec | null;
  try {
    doc = readProposals(home);
  } catch (e) {
    if (!(e instanceof ProposalsError)) throw e;
    return `could not split ${name}: ${e.message}`;
  }
  const recs = into.map((cid) => records(doc).find((r) => r['id'] === cid));
  const back = own !== null && !isDirAt(own) ? comesBack(name, entry, home) : '';
  if (back !== '') return `could not split ${name}: ${String(own)} is gone${back}`;
  if (own === null || !isDirAt(own) || into.length !== 2 || doc === null || recs.some((r) => r === undefined)) {
    return `the split of ${name} no longer matches the mined clusters; ${COMMAND} reject ${name} drops it`;
  }
  const level = entry['level'] === 'project' || entry['level'] === 'user' ? entry['level'] : null;
  const inTheWay = (recs as Rec[]).map((rec) => leftOf(rec, level, name, home)).filter((x): x is string => x !== null);
  if (inTheWay.length > 0) return `could not split ${name}: ${removeFirst(inTheWay, name)}`;
  const texts: Array<string | null> = [];
  const kept: boolean[] = [];
  let at = -1; // the half whose stored draft the gate refused
  const todo: Array<[string, Handoff]> = [];
  for (const rec of recs as Rec[]) {
    const cid = rec['id'] as string;
    let text = draftText(rec);
    const staged = handoffPath(home, cid);
    let drafter: string | null = null;
    if (text === null && isFileAt(staged)) {
      text = stagedText(staged);
      if (text === null) return `${staged} is not UTF-8 text; nothing was split`;
      drafter = DRAFTER_HOST;
    }
    let stored = text !== null;
    if (text === null) {
      const out = await draft(rec, defaultChain(sampler, true), home, cwd, now, own, stopped);
      if (out.handoff !== null) {
        todo.push([cid, out.handoff]);
        texts.push(null);
        kept.push(false);
        continue;
      }
      if (!out.ok || out.text === null) {
        return gateFailed(`The draft of cluster ${cid} from ${String(out.drafter)}`, out.reasons, `It was discarded and logged; ${name} stays as it is.`);
      }
      rec['draft'] = draftEntry(out.drafter, out.text, now);
      text = out.text;
      stored = true;
    } else if (drafter !== null) {
      const g = gate(text, bundle(rec), home, cwd, own);
      const outcome = { drafter, ok: g.ok, text: g.ok ? text : null, reasons: g.reasons, unreachable: [], handoff: null };
      new LogSegment(draftsLog(home)).append(logLine(outcome, now, cid));
    }
    texts.push(text);
    kept.push(stored);
  }
  if (todo.length > 0) {
    writeProposals(home, doc);
    return splitHandoffText(name, todo, home);
  }
  const done: Installed[] = [];
  // `install` marks its record `installed` in the in-memory doc; a back-out puts it back,
  // or a later write would persist a cluster as installed that has no skill on disk
  const before = recs.map((rec) => [rec as Rec, Object.hasOwn(rec as Rec, 'status'), (rec as Rec)['status']] as const);
  const promoted = isObj(entry['promoted']);
  let written = false;
  let backup: string | null = null;
  let demoting = false;
  let removed = false;
  /** Everything undone, last step first; a line for each thing that could not be. */
  const backOut = (): string[] => {
    const left: string[] = [];
    if (removed) {
      try {
        noted(home, name, own, () => undoDir(backupRoot(home), name, own));
        dropEmptyBackups(home, name);
      } catch (e) {
        left.push(`${name} is no longer at ${own}, its files are in ${String(backup)}: ${whyOf(e)}`);
      }
    } else if (backup !== null) dropBackup(backup);
    for (const got of [...done].reverse()) {
      const still = takeOut(got, home);
      if (still !== null) left.push(still);
    }
    // the half whose own install failed and could not take its directory back
    for (const rec of recs as Rec[]) {
      const stray = strayOf(rec, level, name, home);
      if (stray !== null) left.push(stray);
    }
    for (const [rec, had, status] of before) {
      if (had) rec['status'] = status;
      else delete rec['status'];
    }
    if (written) {
      try {
        writeProposals(home, doc);
      } catch (e) {
        left.push(`the clusters ${into.join(' and ')} are still marked installed: ${whyOf(e)}`);
      }
    }
    // a demote that was refused left the link in place; one that removed it is made good
    if (demoting && !isThere(linkPath(own))) {
      const why = promoteAgain(name, home, cwd, now);
      if (why !== null) left.push(`${name} is no longer promoted: ${why}`);
    }
    return left;
  };
  let refused: string | null = null;
  try {
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i] as Rec;
      const text = texts[i] as string;
      const g = gate(text, bundle(rec), home, cwd, own);
      if (!g.ok) {
        if (kept[i]) at = i;
        refused = gateFailed(`The SKILL.md for cluster ${rec['id'] as string}`, g.reasons, `Nothing was split; ${name} stays as it is.`);
        break;
      }
      done.push(install(rec, text, level, home, now, false));
    }
    if (refused === null) {
      writeProposals(home, doc);
      written = true;
      backup = noted(home, name, own, () => backUp(home, own, now));
      if (promoted) {
        demoting = true;
        demote(name, home);
      }
      noted(home, name, own, () => removeDir(own));
      removed = true;
      // the last step: once the state holds the split, it is done
      const split = { at: now, into, names: done.map((got) => got.name), successes: Object.hasOwn(p, 'successes') ? p['successes'] : null };
      retireSplit(home, name, split);
    }
  } catch (e) {
    const left = backOut();
    if (left.length === 0 && !(e instanceof SkillFileError)) throw e;
    return [`could not split ${name}: ${whyOf(e)}`, ...left.map((l) => `- ${l}`)].join('\n');
  }
  if (refused !== null) {
    const left = backOut();
    if (at >= 0) {
      // kept, it would be refused on every approve; dropped, the next one drafts anew
      delete (recs[at] as Rec)['draft'];
      writeProposals(home, doc);
    }
    return [refused, ...left.map((l) => `- ${l}`)].join('\n');
  }
  for (const cid of into) dropHandoff(handoffPath(home, cid));
  return `split skill ${name} into ${done.map((got) => got.name).join(' and ')}.\nundo: ${COMMAND} undo ${name}`;
}

/** The split skill's entry moved to `removed`, with what it became. */
function retireSplit(home: string, name: string, split: Rec): void {
  updateState(home, (fresh) => {
    const gone = fresh.skills[name];
    delete fresh.skills[name];
    if (isObj(gone)) {
      delete gone['proposal'];
      gone['split'] = split;
      if (!isObj(fresh['removed'])) fresh['removed'] = {};
      (fresh['removed'] as Rec)[name] = gone;
    }
  });
}

/** A backed-out split's skill promoted as it was; why not, or null when it is. */
function promoteAgain(name: string, home: string, cwd: string | null, now: string): string | null {
  try {
    const p = promote(name, home, cwd, now);
    return p.ok ? null : p.reason;
  } catch (e) {
    return whyOf(e);
  }
}

// ------------------------------------------------------------------------------- render

/** The text of the one user message `prompts/get skill_propose` answers; never throws for input. Once
 * `stopped`, a drafter that was asked ends it with `Cancelled`, and nothing more is written. */
export async function render(
  actionIn: unknown,
  targetIn: unknown,
  levelIn: unknown,
  home: string,
  cwd: string | null,
  now: string,
  sampler: Sampler | null = null,
  stopped?: Stopped,
): Promise<string> {
  const action = arg(actionIn, 'action') ?? 'list';
  const target = arg(targetIn, 'target');
  const level = arg(levelIn, 'level');
  if (!ACTIONS.includes(action)) return `unknown action '${action}'; one of ${ACTIONS.join(', ')}`;
  if (action === 'list') return renderList(home);
  if (target === null) return `action ${action} needs a target: ${COMMAND} ${action} <id or name>`;
  if (level !== null && level !== 'project' && level !== 'user') return 'level must be project or user';
  if (action === 'approve' || action === 'reject') {
    let doc: Rec | null;
    try {
      doc = readProposals(home);
    } catch (e) {
      if (!(e instanceof ProposalsError)) throw e;
      return `could not ${action} ${target}: ${e.message}`;
    }
    const rec = records(doc).find((r) => r['id'] === target);
    if (rec !== undefined && doc !== null) {
      if (action === 'approve') return await approveProposal(rec, doc, level, home, cwd, now, sampler, stopped);
      if (rec['status'] === 'installed') return `proposal ${target} is installed; ${COMMAND} undo <name> removes its skill`;
      const successes = int(rec['successes']) ?? 0;
      rec['status'] = 'rejected';
      rec['rejected_at'] = successes;
      writeProposals(home, doc);
      return `rejected proposal ${target}; it is offered again once it has ${2 * successes} successes`;
    }
    const st = stateOrNull(home);
    const item = new Map(waiting(st)).get(target);
    if (item === undefined) {
      const t = tuning(st).get(target);
      if (t === undefined) return `no pending proposal or change is named '${target}'`;
      if (action === 'approve') {
        sweepLeft(home, target);
        return await approveTune(target, skills(st).get(target)!, t, home, cwd, now, sampler, stopped);
      }
      dropTune(home, target);
      return `kept skill ${target} as it is; the tune of its description is dropped`;
    }
    if (action === 'approve') {
      sweepLeft(home, target);
      if (item['kind'] === 'split') return await approveSplit(target, item, home, cwd, now, sampler, stopped);
      return approveItem(target, item, home, now);
    }
    dropProposal(home, target, 'rejected');
    if (item['kind'] === 'split') {
      rejectSplit(home, target, item);
      return (
        `kept skill ${target}; the proposed split is dropped and offered again once ` +
        `${2 * (int(item['successes']) ?? 0)} successes are in the two clusters`
      );
    }
    return `kept skill ${target}; the proposed ${item['kind'] as string} change is dropped`;
  }
  if (action === 'promote') {
    try {
      return promote(target, home, cwd, now).reason;
    } catch (e) {
      if (!(e instanceof SkillFileError)) throw e;
      return e.message;
    }
  }
  if (action === 'demote') {
    try {
      return demote(target, home);
    } catch (e) {
      if (!(e instanceof SkillFileError)) throw e;
      return e.message;
    }
  }
  // undo: a promoted skill is demoted first; else the newest backup is put back. An install
  // undone marks its proposal rejected, so the daily run does not install it again.
  const entry = skills(stateOrNull(home)).get(target);
  const st = stateOrNull(home);
  const goneMap = st !== null && isObj(st['removed']) ? (st['removed'] as Rec) : {};
  const gone = Object.hasOwn(goneMap, target) ? goneMap[target] : undefined;
  if (entry === undefined && isObj(gone) && isObj(gone['split'])) return undoSplit(target, gone['split'], home, now);
  let said: string;
  try {
    if (entry !== undefined && isObj(entry['promoted'])) return demote(target, home);
    said = undo(target, home);
  } catch (e) {
    if (!(e instanceof SkillFileError)) throw e;
    return e.message;
  }
  if (entry !== undefined && !skills(stateOrNull(home)).has(target)) {
    const cid = entry['cluster'];
    let doc: Rec | null;
    try {
      doc = readProposals(home);
    } catch (e) {
      if (!(e instanceof ProposalsError)) throw e;
      doc = null;
    }
    const rec = records(doc).find((r) => r['id'] === cid);
    if (rec !== undefined && doc !== null && rec['status'] === 'installed') {
      rec['status'] = 'rejected';
      rec['rejected_at'] = int(rec['successes']) ?? 0;
      writeProposals(home, doc);
      said += `; proposal ${cid as string} is marked rejected`;
    }
  }
  return said;
}

// --------------------------------------------------------------------- the SessionStart line

const ELLIPSIS = '…';
const HEAD = '[bantamkit] skills: ';
const TAIL = ` — ${COMMAND} lists them.`;
const b = (text: string): number => Buffer.byteLength(text, 'utf8');

function clip(text: string, room: number): string {
  let out = '';
  for (const ch of text) {
    if (b(out + ch) + b(ELLIPSIS) > room) break;
    out += ch;
  }
  return out + ELLIPSIS;
}

/** The line's words for one daily event (the strings `skillinstall`/`skillpromote` make). */
export function eventItem(event: string): string {
  const forms: [string, (n: string) => string][] = [
    ['installed skill ', (n) => `installed ${n} on probation (undo: ${COMMAND} undo ${n})`],
    ['removed unused skill ', (n) => `removed unused ${n} (undo: ${COMMAND} undo ${n})`],
    ['proposed removing edited skill ', (n) => `${n} unused but edited: removal waits on you`],
    ['promoted skill ', (n) => `promoted ${n} (undo: ${COMMAND} demote ${n})`],
    ['improved skill ', (n) => `improved ${n}`],
    ['proposed a change to ', (n) => `a change to ${n} waits on you`],
    ['proposed merging ', (n) => `merging ${n} waits on you`],
    ['proposed splitting ', (n) => `splitting ${n} waits on you`],
    ['waiting on a drafter to tune ', (n) => `${n} waits on a drafter (${COMMAND} approve ${n})`],
  ];
  for (const [prefix, fmt] of forms) if (event.startsWith(prefix)) return fmt(event.slice(prefix.length));
  return event;
}

/** `[bantamkit] skills: a; b; +k more — <command> lists them.`, at most `LINE_MAX_BYTES` bytes. */
export function renderLine(items: readonly string[]): string {
  const room = LINE_MAX_BYTES - b(HEAD) - b(TAIL);
  let body = '';
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const left = items.length - i - 1;
    const more = left ? `; +${left} more` : '';
    const cand = body ? `${body}; ${item}` : item;
    if (b(cand + more) <= room) {
      body = cand;
      continue;
    }
    body = body ? `${body}; +${items.length - i} more` : clip(item, room - b(more)) + more;
    break;
  }
  return oneLine(HEAD + body + TAIL);
}

function lineItems(home: string, state: SkillsState): [string, string][] {
  const out: [string, string][] = [];
  const events = Array.isArray(state[EVENTS]) ? state[EVENTS] : [];
  for (const e of events) {
    if (isObj(e) && str(e[AT]) && str(e['event'])) out.push([`event\t${e[AT]}\t${e['event']}`, eventItem(e['event'])]);
  }
  let doc: Rec | null;
  try {
    doc = readProposals(home);
  } catch (err) {
    if (!(err instanceof ProposalsError)) throw err;
    doc = null;
  }
  for (const r of pending(doc)) out.push([`pending\t${r['id'] as string}`, `new proposal ${r['id'] as string}`]);
  return out;
}

/** One SessionStart line for what `surfaced` has not seen; null, with no write, when nothing is new. Never throws. */
export function sessionLine(home: string): string | null {
  try {
    if (!auditEnabled()) return null;
    const state = readState(home);
    const shown = new Set(strs(state['surfaced']));
    const items = lineItems(home, state);
    const fresh = items.filter(([k]) => !shown.has(k));
    if (!fresh.length) return null;
    const line = renderLine(fresh.map(([, w]) => w));
    const current = new Set(items.map(([k]) => k));
    updateState(home, (s) => {
      const kept = strs(s['surfaced']).filter((k) => current.has(k));
      s['surfaced'] = [...new Set([...kept, ...fresh.map(([k]) => k)])].sort(cmpCodepoint);
    });
    return line;
  } catch {
    return null;
  }
}
