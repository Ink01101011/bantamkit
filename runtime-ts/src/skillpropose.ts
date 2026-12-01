/**
 * #206 Task 11: the `skill_propose` prompt and the skills SessionStart line — the port of
 * `runtime-py/src/bantamkit/skillpropose.py`, which carries the full rationale. Same text, same
 * files, same sentences; `render` is async here because the drafter's chain is.
 *
 * J94-9 (#316 G6): every synchronous name is in `skillproposecore.ts` (compiled by ts2py),
 * re-exported here; this file keeps the awaited half, NOT compiled: `render` and the three
 * approves that await a drafter (`approveProposal`, `approveTune`, `approveSplit`).
 *
 * Loaded by the server, and by the hook only on SessionStart (a dynamic import), so the other
 * hook events never pay for the modules the command needs.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { DRAFTER_HOST, bundle, defaultChain, draft, draftsLog, gate, improve, improveBundle, improveCheck, logLine, type Handoff } from './skilldraft.js';
import { backupDir, backupRoot, parseSkill, SkillFileError, updateState } from './skillfile.js';
import { applyText, csv, draftEntry, draftText, install, liveText, removeDir, tally, undo } from './skillinstall.js';
import { ProposalsError, readProposals, writeProposals } from './skillmine.js';
import { demote, promote } from './skillpromote.js';
import { LogSegment } from './storage/logsegment.js';
import {
  ACTIONS,
  applyFailed,
  approveItem,
  arg,
  COMMAND,
  dropProposal,
  dropTune,
  gateFailed,
  handoffPath,
  handoffText,
  installNow,
  int,
  isDirAt,
  isFileAt,
  isObj,
  num,
  records,
  rejectSplit,
  renderList,
  skills,
  splitHandoffText,
  stateOrNull,
  str,
  strs,
  TUNE_HANDOFF,
  tuneHandoffText,
  tuneKinds,
  tuning,
  undoSplit,
  waiting,
} from './skillproposecore.js';
import type { Rec, Sampler } from './skillproposecore.js';

export * from './skillproposecore.js';

async function approveProposal(
  rec: Rec,
  doc: Rec,
  level: string | null,
  home: string,
  cwd: string | null,
  now: string,
  sampler: Sampler | null,
): Promise<string> {
  const cid = rec['id'] as string;
  if (rec['status'] === 'installed') return `proposal ${cid} is already installed`;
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
  let isFile = false;
  try {
    isFile = fs.statSync(staged).isFile();
  } catch {
    isFile = false;
  }
  if (isFile) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(staged));
    } catch {
      return `${staged} is not UTF-8 text; nothing was installed`;
    }
    const g = gate(text, bundle(rec), home, cwd);
    const outcome = { drafter: DRAFTER_HOST, ok: g.ok, text: g.ok ? text : null, reasons: g.reasons, unreachable: [], handoff: null };
    new LogSegment(draftsLog(home)).append(logLine(outcome, now, cid));
    if (!g.ok) return gateFailed(`The SKILL.md at ${staged}`, g.reasons, `Fix it and run ${COMMAND} approve ${cid} again.`);
    return installNow(rec, doc, text, level, home, cwd, now);
  }
  const out = await draft(rec, defaultChain(sampler, true), home, cwd, now);
  if (out.handoff !== null) return handoffText(rec, out.handoff, home);
  if (!out.ok || out.text === null) {
    return gateFailed(`The draft from ${String(out.drafter)}`, out.reasons, `It was discarded and logged; proposal ${cid} stays as it is.`);
  }
  rec['draft'] = draftEntry(out.drafter, out.text, now);
  writeProposals(home, doc);
  return installNow(rec, doc, out.text, level, home, cwd, now);
}

/** The hand-off name of a tune: never a proposal id (16 hex digits), never a skill name. */

async function approveTune(name: string, entry: Rec, t: Rec, home: string, cwd: string | null, now: string, sampler: Sampler | null): Promise<string> {
  const kinds = tuneKinds(t);
  const live = liveText(entry);
  if (live === null) return `skill ${name} has no SKILL.md at ${entry['path'] === undefined || entry['path'] === null ? 'None' : String(entry['path'])}`;
  const [target, raw] = live;
  let text: string;
  let ids: string[];
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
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
  let isFile = false;
  try {
    isFile = fs.statSync(staged).isFile();
  } catch {
    isFile = false;
  }
  if (isFile) {
    let answer: string;
    try {
      answer = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(staged));
    } catch {
      return `${staged} is not UTF-8 text; nothing was applied`;
    }
    const [got, reasons] = improveCheck(answer, text, b, home, cwd, target);
    const outcome = { drafter: DRAFTER_HOST, ok: got !== null, text: got, reasons, unreachable: [], handoff: null };
    new LogSegment(draftsLog(home)).append(logLine(outcome, now, b.cluster));
    if (got === null) return applyFailed(gateFailed(`The SKILL.md at ${staged}`, reasons, `Fix it and run ${COMMAND} approve ${name} again.`));
    final = got;
  } else {
    const out = await improve(kinds, text, b, counts, defaultChain(sampler, true), home, cwd, now, target);
    if (out.handoff !== null) return tuneHandoffText(name, out.handoff, staged);
    if (!out.ok || out.text === null) {
      return applyFailed(gateFailed(`The draft from ${String(out.drafter)}`, out.reasons, `It was discarded and logged; the tune of ${name} still waits.`));
    }
    final = out.text;
  }
  const [event, reasons] = applyText(name, final, home, cwd, now, b);
  if (event === null) return [`could not apply the tune of ${name}:`, ...reasons.map((r) => `- ${r}`)].join('\n');
  dropTune(home, name);
  fs.rmSync(path.dirname(staged), { recursive: true, force: true });
  if (event.startsWith('improved skill ')) return `${event}, its description tuned (${kinds.join(' and ')})`;
  return `${name} was edited by hand, so its tuned description waits on you as a proposed change: ${COMMAND} list shows it`;
}


async function approveSplit(name: string, p: Rec, home: string, cwd: string | null, now: string, sampler: Sampler | null): Promise<string> {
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
  if (own === null || !isDirAt(own) || into.length !== 2 || doc === null || recs.some((r) => r === undefined)) {
    return `the split of ${name} no longer matches the mined clusters; ${COMMAND} reject ${name} drops it`;
  }
  const texts: Array<string | null> = [];
  const kept: boolean[] = [];
  const todo: Array<[string, Handoff]> = [];
  for (const rec of recs as Rec[]) {
    const cid = rec['id'] as string;
    let text = draftText(rec);
    const staged = handoffPath(home, cid);
    let drafter: string | null = null;
    if (text === null && isFileAt(staged)) {
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(staged));
      } catch {
        return `${staged} is not UTF-8 text; nothing was split`;
      }
      drafter = DRAFTER_HOST;
    }
    let stored = text !== null;
    if (text === null) {
      const out = await draft(rec, defaultChain(sampler, true), home, cwd, now, own);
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
  const level = entry['level'] === 'project' || entry['level'] === 'user' ? entry['level'] : null;
  const done: string[] = [];
  // `install` marks its record `installed` in the in-memory doc; a back-out puts it back,
  // or a later write would persist a cluster as installed that has no skill on disk
  const before = recs.map((rec) => [rec as Rec, Object.hasOwn(rec as Rec, 'status'), (rec as Rec)['status']] as const);
  const backOut = (): void => {
    for (const n of [...done].reverse()) {
      try {
        undo(n, home);
      } catch (e) {
        if (!(e instanceof SkillFileError)) throw e;
      }
    }
    for (const [rec, had, status] of before) {
      if (had) rec['status'] = status;
      else delete rec['status'];
    }
  };
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i] as Rec;
    const text = texts[i] as string;
    const g = gate(text, bundle(rec), home, cwd, own);
    if (!g.ok) {
      backOut();
      if (kept[i]) {
        // kept, it would be refused on every approve; dropped, the next one drafts anew
        delete rec['draft'];
        writeProposals(home, doc);
      }
      return gateFailed(`The SKILL.md for cluster ${rec['id'] as string}`, g.reasons, `Nothing was split; ${name} stays as it is.`);
    }
    try {
      done.push(install(rec, text, level, home, now, false).name);
    } catch (e) {
      if (!(e instanceof SkillFileError)) throw e;
      backOut();
      return `could not split ${name}: ${e.message}`;
    }
  }
  if (isObj(entry['promoted'])) {
    try {
      demote(name, home);
    } catch (e) {
      if (!(e instanceof SkillFileError)) throw e;
      backOut();
      return `could not split ${name}: ${e.message}`;
    }
  }
  backupDir(backupRoot(home), own, now);
  removeDir(own);
  const split = { at: now, into, names: [...done], successes: Object.hasOwn(p, 'successes') ? p['successes'] : null };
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
  writeProposals(home, doc);
  for (const cid of into) fs.rmSync(path.dirname(handoffPath(home, cid)), { recursive: true, force: true });
  return `split skill ${name} into ${done.join(' and ')}.\nundo: ${COMMAND} undo ${name}`;
}

/** A split undone (see `skillpropose.py`'s `_undo_split`). */

export async function render(
  actionIn: unknown,
  targetIn: unknown,
  levelIn: unknown,
  home: string,
  cwd: string | null,
  now: string,
  sampler: Sampler | null = null,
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
      if (action === 'approve') return approveProposal(rec, doc, level, home, cwd, now, sampler);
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
      if (action === 'approve') return approveTune(target, skills(st).get(target)!, t, home, cwd, now, sampler);
      dropTune(home, target);
      return `kept skill ${target} as it is; the tune of its description is dropped`;
    }
    if (action === 'approve') {
      if (item['kind'] === 'split') return approveSplit(target, item, home, cwd, now, sampler);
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

