/**
 * The skill installer (#206 Task 7), the async half (#316 G6, J94-8).
 *
 * Every synchronous name is `skillinstallcore.ts` (compiled to Python by ts2py), re-exported here
 * unchanged; this file keeps `improveStep`, which awaits the tune's drafter (`improve`) and which
 * ts2py does not lower, as `skilldraft.ts` keeps its awaited half.
 */
import { cmpCodepoint } from './pysem.js';
import { SkillFileError, parseSkill, readState, updateState } from './skillfile.js';
import { tokenizeV2 } from './memory/retrieval.js';
import { TUNE_KINDS, TUNE_NARROW, TUNE_WIDEN, improve, improveBundle } from './skilldraft.js';
import type { ChainLink } from './skilldraft.js';
import { STEP_SHARE, ngrams } from './skillminecore.js';
import {
  FALSE_FIRE_TUNE,
  KEYWORDS_MAX,
  MISS_TUNE,
  PITFALLS,
  TOGETHER_SESSIONS,
  TOGETHER_SHARE,
  TUNE_MIN_INJECTS,
  agentOfUse,
  appendToSection,
  applyText,
  autoEnabled,
  csv,
  first8,
  int,
  isObj,
  liveText,
  msOf,
  pitfallLine,
  proposalOf,
  replaceState,
  rows,
  sessionTurns,
  slotFree,
  splitOffers,
  stepsGate,
  strs,
  tally,
  tsOf,
  unitsOf,
  UTF8,
  withMeta,
  withStep,
} from './skillinstallcore.js';
import type { Mark, Rec, STurn } from './skillinstallcore.js';

export * from './skillinstallcore.js';

const TURN_ID = /^s([\s\S]{1,8})#([0-9]{1,15})$/u;


/** The reference's `improve_step`: the X10 signals for every live skill; the events. */
export async function improveStep(
  state: Rec,
  sources: Rec,
  doc: Rec | null,
  home: string,
  cwd: string | null,
  now: string,
  chain: readonly ChainLink[],
): Promise<string[]> {
  const nowMs = msOf(now);
  const auto = autoEnabled();
  const skills = isObj(state['skills']) ? state['skills'] : {};
  const records = new Map<string, Rec>();
  const clusters = isObj(doc) ? doc['clusters'] : undefined;
  for (const r of Array.isArray(clusters) ? clusters : []) {
    if (isObj(r) && typeof r['id'] === 'string' && !records.has(r['id'])) records.set(r['id'], r);
  }
  const uses: Array<[string, string, number, string | null]> = [];
  for (const u of rows(sources, 'uses')) {
    const at = tsOf(u['ts']);
    if (typeof u['fact'] === 'string' && typeof u['session'] === 'string' && u['session'] && at !== null && at <= nowMs) {
      uses.push([u['fact'], u['session'], at, agentOfUse(u)]);
    }
  }
  const units = unitsOf(sources);
  const unitAgents = new Map<string, string>([...units].map(([a, t]) => [t[3], a]));
  const injects: Array<[Set<string>, string, number]> = [];
  for (const i of rows(sources, 'injects')) {
    const at = tsOf(i['ts']);
    if (Array.isArray(i['names']) && typeof i['session'] === 'string' && i['session'] && at !== null && at <= nowMs) {
      injects.push([new Set(i['names'].filter((n): n is string => typeof n === 'string')), i['session'], at]);
    }
  }
  const turns = sessionTurns(sources);
  const events: string[] = [];
  const marks = new Map<string, Mark>();
  for (const name of Object.keys(skills).sort(cmpCodepoint)) {
    const e = skills[name];
    if (!isObj(e)) continue;
    const n = int(e['version']);
    const live = n !== null && n >= 1 ? liveText(e) : null;
    if (live === null || n === null) continue;
    const [target, raw] = live;
    let text: string;
    let sdoc;
    try {
      text = UTF8.decode(raw);
      sdoc = parseSkill(text);
    } catch (err) {
      if (err instanceof TypeError || err instanceof SkillFileError) continue;
      throw err;
    }
    const versions = isObj(e['versions']) ? e['versions'] : {};
    const vv = Object.hasOwn(versions, String(n)) ? versions[String(n)] : undefined;
    const v: Rec = isObj(vv) ? vv : {};
    const mark = tsOf(e['improved_to']);
    const start = typeof v['at'] === 'string' ? tsOf(v['at']) : tsOf(e['at']);
    if (mark === null && start === null) continue;
    const inside = (at: number): boolean => (mark !== null ? at > mark : at >= start!);
    const rec = typeof e['cluster'] === 'string' ? records.get(e['cluster']) ?? null : null;
    const seen = new Set<string>();
    for (const [f, s] of uses) if (f === name) seen.add(first8(s));
    for (const [names, s] of injects) if (names.has(name)) seen.add(first8(s));
    const seenAgents = new Set<string>();
    for (const [f, , , a] of uses) if (f === name && a !== null) seenAgents.add(a);
    const missed: Rec[] = [];
    const evs = rec !== null && Array.isArray(rec['evidence']) ? rec['evidence'] : [];
    for (const ev of evs) {
      if (!isObj(ev) || typeof ev['id'] !== 'string') continue;
      const at = tsOf(ev['ts']);
      if (at === null || at > nowMs || !inside(at)) continue;
      // #266: a unit that named its subagent was missed when no use came from it
      const agent = unitAgents.get(ev['id']);
      if (agent !== undefined) {
        if (!seenAgents.has(agent)) missed.push(ev);
        continue;
      }
      const m = TURN_ID.exec(ev['id']);
      if (m === null || seen.has(m[1]!)) continue;
      missed.push(ev);
    }
    const misses = tally(v, 'misses') + missed.length;
    const tried = new Set(strs(v['tried']));
    const inj = tally(v, 'injects');
    const ff = tally(v, 'false_fires');
    let tunes: string[] = [];
    if (inj >= TUNE_MIN_INJECTS && ff * FALSE_FIRE_TUNE[1] > inj * FALSE_FIRE_TUNE[0]) tunes.push(TUNE_NARROW);
    if (misses >= MISS_TUNE) tunes.push(TUNE_WIDEN);
    tunes = tunes.filter((t) => !tried.has(t));
    const pits: Array<[string, string]> = [];
    let stepsFrom: [number, string, string] | null = null;
    const recurring = new Set(rec !== null ? strs(rec['steps']) : []);
    const done = new Set<string>();
    const mine = uses
      .filter((u) => u[0] === name && inside(u[2]))
      .sort((x, y) => x[2] - y[2] || cmpCodepoint(x[1], y[1]));
    for (const [, s, at, a] of mine) {
      let turn: STurn | null = a !== null ? units.get(a) ?? null : null; // #266: the unit, when it is one
      if (turn === null) for (const t of turns.get(first8(s)) ?? []) if (t[0] <= at) turn = t;
      if (turn === null || done.has(turn[3])) continue;
      done.add(turn[3]);
      const tid = turn[3];
      if (turn[2] === false && typeof turn[4] === 'string' && turn[4]) {
        if (!text.includes(`[${tid}]`)) {
          pits.push([tid, turn[4]]);
          if (stepsFrom === null) {
            const line = pitfallLine(tid, turn[4]);
            const note = line.slice(line.indexOf('] ') + 2);
            stepsFrom = [turn[0], tid, `Before you finish, check for what [${tid}] was corrected for: ${note}`];
          }
        }
      } else if (turn[2] === true && recurring.size > 0) {
        const grams = ngrams(turn[5]);
        const [num, den] = STEP_SHARE;
        let shared = 0;
        for (const g of grams) if (recurring.has(g)) shared += 1;
        if (grams.size > 0 && shared * den < grams.size * num && stepsFrom === null) {
          stepsFrom = [turn[0], tid, `It also worked as ${turn[5].join(' > ')} [${tid}].`];
        }
      }
    }
    const kw = csv(sdoc.metadata['bantamkit-keywords']);
    const newKw = [...kw];
    if (tunes.includes(TUNE_WIDEN) && rec !== null) {
      const words = new Set<string>();
      for (const ev of missed) if (typeof ev['prompt'] === 'string') for (const t of tokenizeV2(ev['prompt'])) words.add(t);
      for (const k of strs(rec['keywords'])) {
        if (newKw.length >= KEYWORDS_MAX) break;
        if (words.has(k) && !newKw.includes(k) && !k.includes(',')) newKw.push(k);
      }
    }
    const ids = csv(sdoc.metadata['bantamkit-evidence']);
    const newIds = [...ids, ...pits.map(([i]) => i).filter((i) => !ids.includes(i))];
    const b = improveBundle(rec, typeof e['cluster'] === 'string' ? e['cluster'] : '', newIds);
    const changed = newKw.length !== kw.length || newKw.some((k, i) => k !== kw[i]) || pits.length > 0;
    let det = text;
    if (changed) {
      const body = pits.length > 0 ? appendToSection(sdoc.body, PITFALLS, pits.map(([i, f]) => pitfallLine(i, f))) : null;
      det = withMeta(text, body, { 'bantamkit-evidence': newIds.join(','), 'bantamkit-keywords': newKw.join(',') });
    }
    let final: string | null = changed ? det : null;
    let wait: string[] = [];
    if (tunes.length > 0) {
      const counts = { false_fires: ff, injects: inj, misses };
      const out = chain.length > 0 ? await improve(tunes, det, b, counts, chain, home, cwd, now, target) : null;
      if (out === null || out.drafter === null) wait = TUNE_KINDS.filter((k) => tunes.includes(k));
      else if (out.ok && out.text !== null) final = out.text;
    }
    if (final !== null) {
      const drafted = final !== det;
      let folded = false;
      let gb = b;
      const unfolded: [string, string] = [final, det];
      if (!auto && stepsFrom !== null) {
        // automatic edits off: this change becomes the skill's ONE proposal, so the steps
        // line rides in it rather than being dropped for want of a free slot
        try {
          const finalS = withStep(final, stepsFrom[1], stepsFrom[2]);
          const detS = drafted ? withStep(det, stepsFrom[1], stepsFrom[2]) : finalS;
          [final, det, folded] = [finalS, detS, true];
          // the step cites its turn, which joins the evidence it is gated against
          gb = improveBundle(rec, b.cluster, [...newIds, stepsFrom[1]]);
        } catch (err) {
          if (!(err instanceof SkillFileError)) throw err;
        }
      }
      let [event] = applyText(name, final, home, cwd, now, gb, auto);
      if (event === null && drafted && changed) [event] = applyText(name, det, home, cwd, now, gb, auto);
      if (event === null && folded) {
        // the step failed the gate with the change: the change goes on alone, the step is
        // gated again as its own proposal below
        folded = false;
        [event] = applyText(name, unfolded[0], home, cwd, now, b, auto);
        if (event === null && drafted && changed) [event] = applyText(name, unfolded[1], home, cwd, now, b, auto);
      }
      if (event !== null) {
        events.push(event);
        if (folded) stepsFrom = null;
      }
    }
    let tune: Rec | null = null;
    if (wait.length > 0) {
      const old: Rec = isObj(e['tune']) ? e['tune'] : {};
      const oldKinds = TUNE_KINDS.filter((k) => strs(old['kinds']).includes(k));
      const kinds = TUNE_KINDS.filter((k) => wait.includes(k) || oldKinds.includes(k));
      if (kinds.length !== oldKinds.length) events.push(`waiting on a drafter to tune ${name}`);
      tune = { at: typeof old['at'] === 'string' ? old['at'] : now, kinds };
    }
    let prop: Rec | null = null;
    if (stepsFrom !== null) {
      const fs2 = readState(home).skills;
      const fresh = Object.hasOwn(fs2, name) ? fs2[name] : undefined;
      const nowLive = isObj(fresh) ? liveText(fresh) : null;
      if (nowLive !== null && isObj(fresh) && slotFree(fresh)) {
        let cur = '';
        let ptext: string | null = null;
        try {
          cur = UTF8.decode(nowLive[1]);
          ptext = withStep(cur, stepsFrom[1], stepsFrom[2]);
        } catch (err) {
          if (!(err instanceof TypeError || err instanceof SkillFileError)) throw err;
        }
        if (ptext !== null && stepsGate(ptext, nowLive[0], rec, b, home, cwd, now)) {
          prop = proposalOf('steps', nowLive[1], cur, ptext, now);
          events.push(`proposed a change to ${name}`);
        }
      }
    }
    marks.set(name, [n, misses, [...new Set([...tried, ...tunes])].sort(cmpCodepoint), tune, prop]);
  }

  // two skills that fire together: a proposed merge, on the first name
  const fired = new Map<string, Set<string>>();
  for (const [names, s] of injects) {
    for (const nm of names) {
      if (!Object.hasOwn(skills, nm)) continue;
      const set = fired.get(nm) ?? new Set<string>();
      set.add(s);
      fired.set(nm, set);
    }
  }
  const merges = new Map<string, string>();
  const [num, den] = TOGETHER_SHARE;
  const names = [...fired.keys()].sort(cmpCodepoint);
  for (const a of names) {
    for (const b2 of names) {
      if (cmpCodepoint(b2, a) <= 0 || merges.has(a)) continue;
      const sa = fired.get(a)!;
      const sb = fired.get(b2)!;
      let co = 0;
      for (const s of sa) if (sb.has(s)) co += 1;
      if (co < TOGETHER_SESSIONS || co * den < sa.size * num || co * den < sb.size * num) continue;
      const ea = skills[a];
      if (!isObj(ea) || !slotFree(ea) || (marks.has(a) && marks.get(a)![4] !== null)) continue;
      const pa = ea['proposal'];
      if (isObj(pa) && pa['kind'] === 'merge' && pa['with'] === b2) continue;
      merges.set(a, b2);
    }
  }
  const splits = splitOffers(skills, doc, marks, merges);
  if (marks.size === 0 && merges.size === 0 && splits.size === 0) return events;
  // a merge or split is reported only once it is stored: the slot may have been taken in
  // this run (an `improve` proposal from `applyText`) after the snapshot it was offered on
  const stored = new Set<string>();
  const written = updateState(home, (fresh) => {
    const live = fresh.skills as Record<string, unknown>;
    for (const [name, [n, misses, tried, tune, prop]] of marks) {
      const e = Object.hasOwn(live, name) ? live[name] : undefined;
      if (!isObj(e)) continue;
      e['improved_to'] = now;
      if (!isObj(e['versions'])) e['versions'] = {};
      const vs = e['versions'] as Rec;
      let v = Object.hasOwn(vs, String(n)) ? vs[String(n)] : undefined;
      if (!isObj(v)) {
        v = {};
        vs[String(n)] = v;
      }
      if (misses) (v as Rec)['misses'] = misses;
      if (tried.length > 0) (v as Rec)['tried'] = tried;
      if (tune !== null) e['tune'] = tune;
      if (prop !== null && slotFree(e)) e['proposal'] = prop;
    }
    for (const [a, b2] of merges) {
      const e = Object.hasOwn(live, a) ? live[a] : undefined;
      if (isObj(e) && slotFree(e)) {
        e['proposal'] = { at: now, kind: 'merge', status: 'pending', with: b2 };
        stored.add(`merge\0${a}`);
      }
    }
    for (const [name, [into, total]] of splits) {
      const e = Object.hasOwn(live, name) ? live[name] : undefined;
      if (isObj(e) && slotFree(e)) {
        e['proposal'] = { at: now, into, kind: 'split', status: 'pending', successes: total };
        stored.add(`split\0${name}`);
      }
    }
  });
  for (const [a, b2] of merges) if (stored.has(`merge\0${a}`)) events.push(`proposed merging ${a} with ${b2}`);
  for (const name of [...splits.keys()].sort(cmpCodepoint)) if (stored.has(`split\0${name}`)) events.push(`proposed splitting ${name}`);
  replaceState(state, written);
  return events;
}
