/**
 * #206 Task 11: the synchronous half of the `skill_propose` prompt and the skills SessionStart
 * line (#316 G6, J94-9: split out of skillpropose.ts statement for statement, as J94-7 split the
 * drafter). Compiled by ts2py into `bantamkit/_generated/skillproposecore.py`; `skillpropose.ts`
 * re-exports it and keeps the awaited half (`render` and the three approves that await a drafter).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { isOsError } from './oserror.js';
import { cmpCodepoint } from './pysem.js';
import { bundleJson, TUNE_KINDS, type Handoff } from './skilldraftcore.js';
import { backupDir, backupRoot, readState, SkillFileError, updateState, type SkillsState } from './skillfile.js';
import { HOST_CLAUDE_CODE, selectAdapter } from './skillhost.js';
import { install, installRoot, newVersion, removeDir, skillText, undo } from './skillinstallcore.js';
import { PENDING_MAX, ProposalsError, readProposals, writeProposals } from './skillminecore.js';
import { codeOf, demote, linkPath, promote, recordRefusal, type PromoteResult } from './skillpromote.js';
import { auditEnabled } from './storage/retention.js';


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
  'proposes a skill once the same work has succeeded 3 times in shiftwork units or 5 times ' +
  'in sessions.';

/** Keys read through a binding: `with`, `names`, `events` and `at` are method names ts2py will not read as a value. */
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
  ];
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
  const out = [`- ${name}: ${what}`];
  const diff = p['diff'];
  if (str(diff) && diff) out.push('  ```diff', ...diff.split('\n').map((line) => `  ${line}`), '  ```');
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
  return parts.join(', ');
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
  [`${where} did not pass the gate, so nothing was installed:`, ...reasons.map((r) => `- ${r}`), tail].join('\n');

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
    if (!(e instanceof SkillFileError)) throw e;
    return `could not install proposal ${id}: ${e.message}`;
  }
  writeProposals(home, doc);
  fs.rmSync(path.dirname(handoffPath(home, id)), { recursive: true, force: true });
  // Approve is the user's say-so, so it promotes at once, not gated by BANTAMKIT_SKILL_AUTO.
  let p: PromoteResult;
  try {
    p = promote(got.name, home, cwd, now);
  } catch (e) {
    // The install already happened, so a promote that throws (the link's parent cannot be
    // made, the copy fallback fails) is a refusal like any other, not a lost reply (#301).
    if (!isOsError(e) && !(e instanceof SkillFileError)) throw e;
    const code = isOsError(e) ? codeOf(e) : 'EUNKNOWN';
    p = { ok: false, mode: null, reason: `could not link ${linkPath(got.path)}: ${code}` };
  }
  if (!p.ok) recordRefusal(home, got.name, now, p.reason);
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

/** The reference's `_approve_tune`. */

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

/** #247: a split approved (see `skillpropose.py`'s `_approve_split`). */

/** One half of an undone split moved to `removed` (its proposal dropped); hoisted out of
 * `undoSplit`'s loop (a closure ts2py does not define inside a loop). */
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
        backupDir(backupRoot(home), target, now);
        removeDir(target);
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
      backupDir(backupRoot(home), target, now);
      removeDir(target);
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

// ------------------------------------------------------------------------------- render

/** The text of the one user message `prompts/get skill_propose` answers; never throws for input. */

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
  return HEAD + body + TAIL;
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
