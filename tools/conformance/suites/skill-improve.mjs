/**
 * skill-improve — self-improvement, part 1 (#206 Task 10a), Python against Node: versions, the
 * counts, the 5-use judge, automatic rollback and the edited guard.
 *
 * THE PROPERTY: the two runtimes keep, count, judge and roll back a learned skill's versions
 * the same way. `skills-state.json` and the skill directories are shared on disk, so the
 * history files, the restored SKILL.md bytes, every counter and verdict, and every sentence
 * must agree; and the judge is a decision taken on integers at a fixed bar (`JUDGE_USES` = 5),
 * so the two sides must take it at the same use, on the same rates.
 *
 * HOW. One op list (the table is in `ref/skillimprove_ref.py`) runs in order twice: by the
 * reference in its own bed and by `runNode` below against `dist/` in another. Each op that
 * touches a home answers the state and the home's whole tree, the bed masked, so a SKILL.md
 * not restored, a history file not kept, an edited skill changed or a counter off by one all
 * show as a difference.
 *
 * WHAT THE FIXTURES ARE AIMED AT. The use bar one below and at it (4 never judged, 5 judged);
 * a success rate one below the base's (3/5 vs 4/5) and equal to it (4/5, and 8/10 against 4/5:
 * equal after cross-multiplying); a false-fire rate one above (3/5 vs 2/5) and equal; the zero
 * denominators (a base with no injections, a version with none); an edited skill with a worse
 * version (never judged) and a new version of it (refused); a rollback whose directory swap
 * fails (v2 left whole, no verdict); the next number after a rollback (v3, from v1); each count
 * row in, before the window, after `now`, without a session, and counted once only; the
 * gate's own-skill variant; the daily run doing all three steps off the ledgers on disk.
 *
 * THE LITERALS. A rule both runtimes lose together (`JUDGE_USES = 4`, say) leaves every
 * differential green, so the constants, the 4-and-5 verdicts and the rollback's bytes are also
 * pinned per side.
 */
import * as fs from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const name = 'skill-improve';
export const summary = 'self-improvement: versions, the counts, the 5-use judge, rollback and the edited guard';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'skillimprove_ref.py');

const NOW = '2026-10-27T12:00:00.000Z';
const LATER = '2026-10-28T12:00:00.000Z';
const MINER_FILES = ['skill-miner-cache.json', 'skill-proposals.json'];

const draft = (n, step = 'Do it', words = 'Does {n}. Use when {n} is asked.') =>
  `---\nname: ${n}\ndescription: ${words.split('{n}').join(n)}\n---\n\n` +
  `## When to use\n\nWhen asked.\n\n## Steps\n\n1. ${step} [job1/U1].\n\n## Pitfalls\n\nNone.\n\n## Example\n\nx\n`;

const SOURCES = {
  injects: [
    { names: ['sk-c'], session: 'aaaaaaaa-1', ts: '2026-10-27T12:00:01.000Z' },
    { names: ['sk-c', 'other'], session: 'bbbbbbbb-2', ts: '2026-10-27T12:00:02.000Z' },
    { names: ['sk-c'], session: 'cccccccc-3', ts: '2026-10-27T12:00:03.000Z' },
    { names: ['other'], session: 'aaaaaaaa-1', ts: '2026-10-27T12:00:04.000Z' },
    { names: ['sk-c'], session: '', ts: '2026-10-27T12:00:05.000Z' },
    { names: ['sk-c'], session: 'dddddddd-4', ts: '2026-10-26T12:00:00.000Z' },
    { names: ['sk-c'], session: 'eeeeeeee-5', ts: '2026-10-29T12:00:00.000Z' },
    { names: 'sk-c', session: 'ffffffff-6', ts: '2026-10-27T12:00:06.000Z' },
    { names: ['sk-c'], session: 'ffffffff-6', ts: 'yesterday' },
    { names: ['sk-c', 7], session: 'ffffffff-6', ts: '2026-10-27T12:00:07Z' },
  ],
  turns: [
    { id: 'saaaaaaaa#1', ok: true, ts: '2026-10-27T12:00:00.000Z' },
    { id: 'sbbbbbbbb#1', ok: true, ts: '2026-10-27T11:00:00.000Z' },
    { id: 'sbbbbbbbb#2', ok: false, ts: '2026-10-27T12:00:00.000Z' },
    { id: 'sffffffff#2', ok: true, ts: '2026-10-27T12:00:20.000Z' },
    { id: 'sffffffff#1', ok: true, ts: '2026-10-27T12:00:00.000Z' },
    { id: 'not-a-turn', ok: true, ts: '2026-10-27T12:00:00.000Z' },
  ],
  uses: [
    { fact: 'sk-c', session: 'aaaaaaaa-1', ts: '2026-10-27T12:00:10.000Z' },
    { fact: 'sk-c', session: 'bbbbbbbb-2', ts: '2026-10-27T12:00:10.000Z' },
    { fact: 'sk-c', session: 'zzzzzzzz-9', ts: '2026-10-27T12:00:10.000Z' },
    { fact: 'sk-c', session: 'ffffffff-6', ts: '2026-10-27T12:00:15.000Z' },
    { fact: 'other', session: 'cccccccc-3', ts: '2026-10-27T12:00:10.000Z' },
    { fact: 'sk-c', session: 'aaaaaaaa-1', ts: '2026-10-26T00:00:00.000Z' },
    { fact: 'sk-c', session: null, ts: '2026-10-27T12:00:10.000Z' },
    { fact: 'sk-c', session: 'aaaaaaaa-1', ts: '2026-10-27T12:00:10Z', extra: 1 },
  ],
};

const RATES = [
  ['success 3/5 against 4/5 falls: rolled back', { successes: 4, uses: 5 }, { successes: 3, uses: 5 }],
  ['success 4/5 against 4/5 is equal: kept', { successes: 4, uses: 5 }, { successes: 4, uses: 5 }],
  ['success 8/10 against 4/5 is equal on integers: kept', { successes: 4, uses: 5 }, { successes: 8, uses: 10 }],
  ['success 7/9 against 4/5 falls: rolled back', { successes: 4, uses: 5 }, { successes: 7, uses: 9 }],
  ['false fires 3/5 against 2/5 rise: rolled back', { false_fires: 2, injects: 5, uses: 5 }, { false_fires: 3, injects: 5, uses: 5 }],
  ['false fires 2/5 against 2/5 are equal: kept', { false_fires: 2, injects: 5, uses: 5 }, { false_fires: 2, injects: 5, uses: 5 }],
  ['false fires 1/1 against a base with no injections rise: rolled back', { injects: 0, uses: 5 }, { false_fires: 1, injects: 1, uses: 5 }],
  ['no injections against 1/1: a rate of 0, kept', { false_fires: 1, injects: 1, uses: 5 }, { injects: 0, uses: 5 }],
  ['a base with no uses: kept', { uses: 0 }, { successes: 0, uses: 5 }],
];

function opList() {
  const ops = [];
  const label = [];
  const add = (l, op) => {
    label.push(l);
    ops.push(op);
  };
  add('constants', { op: 'constants' });
  add('undo: install', { op: 'install', home: 'undo240', name: 'sk-u', text: draft('sk-u'), now: NOW });
  add('undo: auto v2', { op: 'new_version', home: 'undo240', name: 'sk-u', text: draft('sk-u', 'Better'), now: LATER, kind: 'auto' });
  add('undo: restores version', { op: 'undo', home: 'undo240', name: 'sk-u' });
  // The restored file's bantamkit-version is a number only up to 15 digits, as a version key
  // is: past that Number() and int() part ways, and Node would write 1e20 or null.
  // A file naming no usable version falls back to the `from` of the version it undid.
  const huge = (digits) => digits === 0 ? draft('sk-h') : draft('sk-h').replace('---\n\n', `metadata:\n  bantamkit-version: "${'9'.repeat(digits)}"\n---\n\n`);
  for (const digits of [15, 16, 400, 0]) {
    const hh = `undo-huge-${digits}`;
    add(`${hh}: install`, { op: 'install', home: hh, name: 'sk-h', text: draft('sk-h'), now: NOW });
    add(`${hh}: auto v2`, { op: 'new_version', home: hh, name: 'sk-h', text: draft('sk-h', 'Better'), now: LATER, kind: 'auto' });
    add(`${hh}: the backup's version is ${digits} digits`, { op: 'write', home: hh, rel: '.bantamkit/skill-backups/sk-h/20261028T120000.000Z/SKILL.md', text: huge(digits) });
    add(`${hh}: undo`, { op: 'undo', home: hh, name: 'sk-h' });
  }

  // h1: new versions, the refusals, rollback, the next number
  const h = 'h1';
  add('h1: install sk-a', { op: 'install', home: h, name: 'sk-a', text: draft('sk-a'), now: NOW });
  add('new_version: a bad kind', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a', 'Do it better'), now: NOW, kind: 'manual' });
  add('new_version: not installed', { op: 'new_version', home: h, name: 'nope', text: draft('nope'), now: NOW, kind: 'auto' });
  add('new_version: named another skill', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-b'), now: NOW, kind: 'auto' });
  add('new_version: not a valid skill', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a').replace('## Steps', '## Stops'), now: NOW, kind: 'auto' });
  add('new_version: a bad now', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a'), now: 'today', kind: 'auto' });
  add('new_version: the swap fails, v1 stays', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a', 'Do it better'), now: NOW, kind: 'auto', fail_at: 'rename3' });
  add('new_version: v2, v1 in history', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a', 'Do it better'), now: NOW, kind: 'auto' });
  add('h1: v1 succeeded 4 of 5', { op: 'set_stats', home: h, name: 'sk-a', version: '1', stats: { successes: 4, uses: 5 } });
  add('h1: v2 succeeded 0 of 4', { op: 'set_stats', home: h, name: 'sk-a', version: '2', stats: { successes: 0, uses: 4 } });
  add('judge_step: 4 uses are never judged', { op: 'judge_step', home: h, now: NOW });
  add('h1: v2 reaches 5 uses', { op: 'set_stats', home: h, name: 'sk-a', version: '2', stats: { uses: 5 } });
  add('judge_step: the rollback fails, v2 stays unjudged', { op: 'judge_step', home: h, now: NOW, fail_at: 'rename3' });
  add('judge_step: 5 uses are judged, rolled back to v1', { op: 'judge_step', home: h, now: LATER });
  add('edited: a rolled-back skill is not edited', { op: 'edited', home: h, name: 'sk-a' });
  add('judge_step: judged once', { op: 'judge_step', home: h, now: LATER });
  add('new_version: the next number is v3, from v1', { op: 'new_version', home: h, name: 'sk-a', text: draft('sk-a', 'Do it a third way'), now: LATER, kind: 'approved' });

  // h2: the rates, one home per fixture
  RATES.forEach(([l, one, two], i) => {
    const r = `r${i}`;
    add(`${r}: install`, { op: 'install', home: r, name: 'sk-r', text: draft('sk-r'), now: NOW });
    add(`${r}: v2`, { op: 'new_version', home: r, name: 'sk-r', text: draft('sk-r', 'Do it better'), now: NOW, kind: 'auto' });
    add(`${r}: v1 stats`, { op: 'set_stats', home: r, name: 'sk-r', version: '1', stats: one });
    add(`${r}: v2 stats`, { op: 'set_stats', home: r, name: 'sk-r', version: '2', stats: two });
    add(`judge_step: ${l}`, { op: 'judge_step', home: r, now: NOW });
  });

  // h3: the edited guard
  const e = 'h3';
  add('h3: install sk-e', { op: 'install', home: e, name: 'sk-e', text: draft('sk-e'), now: NOW });
  add('h3: v2', { op: 'new_version', home: e, name: 'sk-e', text: draft('sk-e', 'Do it better'), now: NOW, kind: 'auto' });
  add('h3: v1 4 of 5', { op: 'set_stats', home: e, name: 'sk-e', version: '1', stats: { successes: 4, uses: 5 } });
  add('h3: v2 0 of 9', { op: 'set_stats', home: e, name: 'sk-e', version: '2', stats: { successes: 0, uses: 9 } });
  add('h3: the user edits sk-e', { op: 'append', home: e, rel: '.bantamkit/skills/sk-e/SKILL.md', text: 'my own line\n' });
  add('edited: sk-e is edited', { op: 'edited', home: e, name: 'sk-e' });
  add('judge_step: an edited skill is never judged', { op: 'judge_step', home: e, now: NOW });
  add('new_version: an edited skill is never versioned', { op: 'new_version', home: e, name: 'sk-e', text: draft('sk-e', 'Do it a third way'), now: NOW, kind: 'auto' });

  // h4: the counts
  const c = 'h4';
  add('h4: install sk-c', { op: 'install', home: c, name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('stats_step: each row in, out, or counted once', { op: 'stats_step', home: c, sources: SOURCES, now: LATER });
  add('stats_step: the same rows again add nothing', { op: 'stats_step', home: c, sources: SOURCES, now: LATER });
  add('stats_step: a bad now', { op: 'stats_step', home: c, sources: SOURCES, now: 'today' });
  add('stats_step: sources of the wrong shape', { op: 'stats_step', home: c, sources: { injects: 'x', turns: null, uses: [1, 'a', null] }, now: LATER });
  add('h4: v2 of sk-c', { op: 'new_version', home: c, name: 'sk-c', text: draft('sk-c', 'Do it better'), now: LATER, kind: 'auto' });
  add('stats_step: after the new version, into v2 only', {
    op: 'stats_step',
    home: c,
    sources: { injects: [], turns: [], uses: [{ fact: 'sk-c', session: 's-1', ts: '2026-10-28T12:00:00.000Z' }, { fact: 'sk-c', session: 's-1', ts: '2026-10-28T12:00:00.001Z' }] },
    now: '2026-10-29T00:00:00.000Z',
  });

  // h5: the gate's own-skill variant
  const g = 'h5';
  const words = 'Does {n}. Use when asked to "ship the thing".';
  add('h5: install sk-g', { op: 'install', home: g, name: 'sk-g', text: draft('sk-g', 'Do it', words), now: NOW });
  add('gate: a new version of sk-g without own collides and shares', { op: 'gate', home: g, text: draft('sk-g', 'Do it better', words) });
  add('gate: with own it passes', { op: 'gate', home: g, text: draft('sk-g', 'Do it better', words), own: 'sk-g' });
  add('h5: install sk-h with the same phrase', { op: 'install', home: g, name: 'sk-h', text: draft('sk-h', 'Do it', words), now: NOW });
  add('gate: with own, another skill still shares', { op: 'gate', home: g, text: draft('sk-g', 'Do it better', words), own: 'sk-g' });
  add('gate: with own, renaming onto another skill collides', { op: 'gate', home: g, text: draft('sk-h', 'Do it better'), own: 'sk-g' });

  // h6: the daily run (AMENDED job73 C15: automatic promotion follows BANTAMKIT_SKILL_AUTO, so
  // the daily op carries `env`; h6 opts in, h7 is the same home with the switch off, then on)
  const dailyBed = (d) => {
    add(`${d}: ~/.claude exists`, { op: 'mkdir', home: d, rel: '.claude' });
    add(`${d}: install sk-d`, { op: 'install', home: d, name: 'sk-d', text: draft('sk-d'), now: NOW });
    add(`${d}: v1 4 of 5`, { op: 'set_stats', home: d, name: 'sk-d', version: '1', stats: { successes: 4, uses: 5 } });
    add(`${d}: v2`, { op: 'new_version', home: d, name: 'sk-d', text: draft('sk-d', 'Do it better'), now: NOW, kind: 'auto' });
    add(`${d}: v2 0 of 4`, { op: 'set_stats', home: d, name: 'sk-d', version: '2', stats: { successes: 0, uses: 4 } });
    const usage = Array(3).fill(JSON.stringify({ fact: 'sk-d', kind: 'recall_hit', ts: '2026-10-27T13:00:00Z' })).join('\n') + '\n';
    add(`${d}: three uses in the usage ledger`, { op: 'write', home: d, rel: '.bantamkit/usage/store.jsonl', text: usage });
    const touch = [
      { ts: '2026-10-27T13:00:00Z', session: 's-1', seq: 1, op: 'use', fact: 'sk-d', kind: 'recall_hit' },
      { ts: '2026-10-27T13:00:00Z', session: 's-1', seq: 2, op: 'use', fact: 'sk-d', kind: 'save' },
      { ts: '2026-10-27T11:00:00Z', session: 's-1', seq: 3, op: 'use', fact: 'sk-d', kind: 'recall_hit' },
    ];
    add(`${d}: the touch log`, { op: 'write', home: d, rel: '.bantamkit/touch/repo.jsonl', text: touch.map((r) => `${JSON.stringify(r)}\n`).join('') });
    const hooks = [
      { ts: '2026-10-27T13:00:00.000Z', event: 'UserPromptSubmit', action: 'inject', session: 's-2', injected: [{ name: 'sk-d' }] },
      { ts: '2026-10-27T13:00:00.000Z', event: 'UserPromptSubmit', action: 'skip', session: 's-2', injected: [{ name: 'sk-d' }] },
      { ts: '2026-10-27T13:00:01.000Z', event: 'UserPromptSubmit', action: 'inject', session: 's-1', injected: [{ name: 'sk-d' }, { nam: 'x' }] },
    ];
    add(`${d}: the hook log`, { op: 'write', home: d, rel: '.bantamkit/hooks/hook-log.jsonl', text: hooks.map((r) => `${JSON.stringify(r)}\n`).join('') });
  };
  dailyBed('h6');
  add('daily: counts, promotes, judges', { op: 'daily', home: 'h6', now: LATER, env: 'on' });
  add('daily: the next day adds nothing', { op: 'daily', home: 'h6', now: '2026-10-29T12:00:00.000Z', env: 'on' });
  dailyBed('h7');
  add('daily: BANTAMKIT_SKILL_AUTO=off counts and judges, promotes nothing', { op: 'daily', home: 'h7', now: LATER, env: 'off' });
  add('daily: the next day with the switch on promotes', { op: 'daily', home: 'h7', now: '2026-10-29T12:00:00.000Z', env: 'on' });
  part2(add);
  part3(add);
  return { ops, label };
}

// ------------------------------------------------------------- part 2 (#206 Task 10b)

const AFTER = '2026-10-27T13:00:00.000Z';
const DAY3 = '2026-10-29T12:00:00.000Z';
const NARROW = (n) => `Does ${n} for parsers only. Use when a parser of ${n} is asked.`;
const narrowed = (n) => draft(n).replace(`description: Does ${n}. Use when ${n} is asked.`, `description: ${NARROW(n)}`);
const rec = (n, evidence = null, keywords = null, steps = null) => ({
  evidence: evidence ?? [{ id: 'job1/U1', ok: true, ts: '2026-01-01T00:00:00Z' }],
  id: `c-${n}`,
  keywords: keywords ?? ['k1'],
  level: 'user',
  members: 3,
  source: 'session',
  status: 'pending',
  steps: steps ?? [],
  successes: 3,
  top: null,
});
const missedDoc = (n, k) => ({
  clusters: [
    rec(
      n,
      Array.from({ length: k }, (_, j) => ({ id: `s${j + 1}${j + 1}${j + 1}${j + 1}aaaa#1`, ok: true, prompt: 'fix the lexer tokens', ts: AFTER })),
      ['k1', 'lexer', 'tokens', 'absent'],
    ),
  ],
});
const corrected = (n, text = 'no, use the other parser\nand more') => ({
  turns: [{ failure: `corrected in the next turn: ${text}`, id: 's1111aaaa#1', ok: false, tools: ['Read', 'Edit'], ts: AFTER }],
  uses: [{ fact: n, session: '1111aaaa-x', ts: '2026-10-27T13:00:01.000Z' }],
});
/** #266: `[home, sources, doc]` for the unit-attribution fixtures; the session turn always failed. */
const UNIT_AGENT = 'a9443875b21b8ca8f';
const unitRow = (id, ok, agent = UNIT_AGENT, failure = null) => ({ agent_id: agent, failure, id, ok, ts: AFTER });
const unitUse = (agent = UNIT_AGENT) => ({ fact: 'sk-u', session: '1111aaaa-x', ts: '2026-10-27T13:00:01.000Z', ...(agent === null ? {} : { agent_id: agent }) });
const FAILED_TURN = { failure: null, id: 's1111aaaa#1', ok: false, tools: ['Read'], ts: AFTER };
const UNIT_FIXTURES = [
  ['u-done', { turns: [FAILED_TURN], units: [unitRow('job9/U1', true)], uses: [unitUse()] }, null],
  ['u-blocked', { units: [unitRow('job9/U1', false, UNIT_AGENT, 'blocked on the lexer\nmore')], uses: [unitUse()] }, null],
  ['u-claimed-twice', { turns: [FAILED_TURN], units: [unitRow('job9/U1', true), unitRow('job9/U2', true)], uses: [unitUse()] }, null],
  ['u-no-agent', { turns: [FAILED_TURN], units: [unitRow('job9/U1', true)], uses: [unitUse(null)] }, null],
  [
    'u-missed',
    { units: [unitRow('job9/U1', true, 'a1'), unitRow('job9/U2', true, 'a2')], uses: [unitUse('a1')] },
    { clusters: [rec('sk-u', ['job9/U1', 'job9/U2', 'job9/U3'].map((id) => ({ id, ok: true, prompt: 'fix the lexer', ts: AFTER })))] },
  ],
];
const together = (k, extra = 0) => ({
  injects: [
    ...Array.from({ length: k }, (_, i) => ({ names: ['sk-ma', 'sk-mb'], session: `s-${i}`, ts: AFTER })),
    ...Array.from({ length: extra }, (_, i) => ({ names: ['sk-ma'], session: `x-${i}`, ts: AFTER })),
  ],
});

function part2(add) {
  add('constants2', { op: 'constants2' });
  add('improve_prompt: narrow and widen, the bytes', {
    op: 'improve_prompt',
    kinds: ['narrow', 'widen'],
    text: draft('sk-p'),
    doc: rec('sk-p'),
    ids: ['job1/U1', 's9#1'],
    counts: { false_fires: 3, injects: 5, misses: 2 },
  });
  add('improve_prompt: no record, widen only', { op: 'improve_prompt', kinds: ['widen'], text: draft('sk-p'), doc: null, ids: ['job1/U1'], counts: {} });
  add('diff: a pitfall line', { op: 'diff', old: draft('sk-p'), new: draft('sk-p').replace('None.', '- [x#1] y') });
  add('diff: nothing changed', { op: 'diff', old: draft('sk-p'), new: draft('sk-p') });
  add('pitfall: a correction, its first line', { op: 'pitfall', id: 's1#1', failure: 'corrected in the next turn:  no, the other one \nsecond' });
  add('pitfall: 300 code points cut to 200', { op: 'pitfall', id: 's1#1', failure: `interrupted ${'ก'.repeat(300)}` });
  add('pitfall: a lone surrogate', { op: 'pitfall', id: 's1#1', failure: 'bad \ud800 text' });

  // n: false fires
  const n = 'n1';
  add('n1: install sk-n', { op: 'install', home: n, name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n1: 4 injects, 4 false', { op: 'set_stats', home: n, name: 'sk-n', version: '1', stats: { injects: 4, false_fires: 4 } });
  add('improve_step: 4 injects never tune', { op: 'improve_step', env: 'on', home: n, sources: {}, now: LATER, drafter: { answer: narrowed('sk-n') } });
  add('n1: 5 injects, 3 false', { op: 'set_stats', home: n, name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: 5 injects, 3 false: narrowed as v2', { op: 'improve_step', env: 'on', home: n, sources: {}, now: DAY3, drafter: { answer: narrowed('sk-n') } });
  add('n2: install sk-n', { op: 'install', home: 'n2', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n2: 5 injects, 2 false', { op: 'set_stats', home: 'n2', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 2 } });
  add('improve_step: 5 injects, 2 false never tune', { op: 'improve_step', env: 'on', home: 'n2', sources: {}, now: LATER, drafter: { answer: narrowed('sk-n') } });
  add('n3: install sk-n', { op: 'install', home: 'n3', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n3: 5 injects, 3 false', { op: 'set_stats', home: 'n3', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: a narrow that fails the gate', { op: 'improve_step', env: 'on', home: 'n3', sources: {}, now: LATER, drafter: { answer: draft('sk-n').replace('Does sk-n.', 'x'.repeat(1100)) } });
  add('n4: install sk-n', { op: 'install', home: 'n4', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n4: 5 injects, 3 false', { op: 'set_stats', home: 'n4', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: an unreachable drafter: the tune waits', { op: 'improve_step', env: 'on', home: 'n4', sources: {}, now: LATER, drafter: 'unreachable' });

  // J103-H1 (R1: improveStep generated by async erasure): a drafter that raises an error that is
  // not an OSError waits as an unreachable one does; a chain whose first link raises and whose
  // second answers narrows as v2.
  add('n5: install sk-n', { op: 'install', home: 'n5', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n5: 5 injects, 3 false', { op: 'set_stats', home: 'n5', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: a drafter that raises (not unreachable): the tune waits', { op: 'improve_step', env: 'on', home: 'n5', sources: {}, now: LATER, drafter: 'boom' });
  add('n6: install sk-n', { op: 'install', home: 'n6', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('n6: 5 injects, 3 false', { op: 'set_stats', home: 'n6', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: the first drafter raises, the second narrows as v2', { op: 'improve_step', env: 'on', home: 'n6', sources: {}, now: DAY3, drafters: ['boom', { answer: narrowed('sk-n') }] });
  add('improve_step: auto off, the first drafter unreachable, the second proposes', { op: 'improve_step', env: 'off', home: 'n6', sources: {}, now: DAY3, drafters: ['unreachable', { answer: narrowed('sk-n') }] });

  // t: no drafter, the command drafts
  const t = 't1';
  add('t1: install sk-t', { op: 'install', home: t, name: 'sk-t', text: draft('sk-t'), now: NOW });
  add('t1: 5 injects, 3 false', { op: 'set_stats', home: t, name: 'sk-t', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: no drafter, the narrow waits', { op: 'improve_step', env: 'on', home: t, sources: {}, now: LATER });
  add('render: list shows the waiting tune', { op: 'render', home: t, action: 'list', target: null, now: LATER });
  add('render: approve the tune: the host agent hand-off', { op: 'render', home: t, action: 'approve', target: 'sk-t', now: LATER });
  add('t1: the agent writes the file', { op: 'write', home: t, rel: '.bantamkit/skill-handoff/tune-sk-t/SKILL.md', text: narrowed('sk-t') });
  add('render: approve the tune again: applied', { op: 'render', home: t, action: 'approve', target: 'sk-t', now: LATER });
  add('t2: install sk-t', { op: 'install', home: 't2', name: 'sk-t', text: draft('sk-t'), now: NOW });
  add('t2: 5 injects, 3 false', { op: 'set_stats', home: 't2', name: 'sk-t', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('t2: the narrow waits', { op: 'improve_step', env: 'on', home: 't2', sources: {}, now: LATER });
  add('render: approve the tune through sampling', { op: 'render', home: 't2', action: 'approve', target: 'sk-t', now: LATER, answer: narrowed('sk-t') });
  add('t3: install sk-t', { op: 'install', home: 't3', name: 'sk-t', text: draft('sk-t'), now: NOW });
  add('t3: 5 injects, 3 false', { op: 'set_stats', home: 't3', name: 'sk-t', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('t3: the narrow waits', { op: 'improve_step', env: 'on', home: 't3', sources: {}, now: LATER });
  add('render: reject drops the tune', { op: 'render', home: 't3', action: 'reject', target: 'sk-t', now: LATER });

  // m: misses
  add('m1: install sk-m', { op: 'install', home: 'm1', name: 'sk-m', text: draft('sk-m'), now: NOW });
  add('improve_step: 1 miss never widens', { op: 'improve_step', env: 'on', home: 'm1', sources: {}, doc: missedDoc('sk-m', 1), now: LATER });
  add('improve_step: the same miss is counted once', { op: 'improve_step', env: 'on', home: 'm1', sources: {}, doc: missedDoc('sk-m', 1), now: DAY3 });
  add('m2: install sk-m', { op: 'install', home: 'm2', name: 'sk-m', text: draft('sk-m'), now: NOW });
  add('improve_step: 2 misses widen the keywords', { op: 'improve_step', env: 'on', home: 'm2', sources: {}, doc: missedDoc('sk-m', 2), now: LATER });
  add('m3: install sk-m', { op: 'install', home: 'm3', name: 'sk-m', text: draft('sk-m'), now: NOW });
  add('improve_step: a session that injected or used it is no miss', {
    op: 'improve_step',
    env: 'on',
    home: 'm3',
    sources: { injects: [{ names: ['sk-m'], session: '1111aaaa-x', ts: AFTER }], uses: [{ fact: 'sk-m', session: '2222aaaa-y', ts: AFTER }] },
    doc: missedDoc('sk-m', 2),
    now: LATER,
  });

  // c: a correction after a use
  add('c1: install sk-c', { op: 'install', home: 'c1', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: a correction: a pitfall applied, a steps change proposed', { op: 'improve_step', env: 'on', home: 'c1', sources: corrected('sk-c'), now: LATER });
  add('improve_step: the same correction is never added twice', { op: 'improve_step', env: 'on', home: 'c1', sources: corrected('sk-c'), now: DAY3 });
  add('render: list shows the steps change and its diff', { op: 'render', home: 'c1', action: 'list', target: null, now: DAY3 });
  add('render: approve the steps change', { op: 'render', home: 'c1', action: 'approve', target: 'sk-c', now: DAY3 });
  add('c2: install sk-c', { op: 'install', home: 'c2', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: a 300-code-point correction', { op: 'improve_step', env: 'on', home: 'c2', sources: corrected('sk-c', 'ก'.repeat(300)), now: LATER });
  add('c3: install sk-c', { op: 'install', home: 'c3', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: c3 proposes', { op: 'improve_step', env: 'on', home: 'c3', sources: corrected('sk-c'), now: LATER });
  add('c3: the file changes after the proposal', { op: 'append', home: 'c3', rel: '.bantamkit/skills/sk-c/SKILL.md', text: 'later\n' });
  add('render: approve a proposal whose file changed', { op: 'render', home: 'c3', action: 'approve', target: 'sk-c', now: LATER });

  // u: #266, a use made inside a unit's subagent belongs to the unit when exactly one unit
  // names that agent_id: a done unit is a success whatever the session's turn, a blocked one a
  // Pitfalls line citing `<job>/<unit>`, two units claiming the id keep the session rule, and a
  // unit that named its subagent without using the skill is a miss (one that named none is not).
  for (const [h, sources, doc] of UNIT_FIXTURES) {
    add(`${h}: install sk-u`, { op: 'install', home: h, name: 'sk-u', text: draft('sk-u'), now: NOW });
    add(`stats_step: ${h}`, { op: 'stats_step', home: h, sources, now: LATER });
    add(`improve_step: ${h}`, { op: 'improve_step', env: 'on', home: h, sources, doc, now: LATER });
  }

  // s: different steps
  const steps = { clusters: [rec('sk-s', null, null, ['Read>Edit', 'Edit>Bash'])] };
  const used = (tools) => ({ turns: [{ id: 's1111aaaa#1', ok: true, tools, ts: AFTER }], uses: [{ fact: 'sk-s', session: '1111aaaa-x', ts: AFTER }] });
  add('s1: install sk-s', { op: 'install', home: 's1', name: 'sk-s', text: draft('sk-s'), now: NOW });
  add('improve_step: different steps: a proposal only', { op: 'improve_step', env: 'on', home: 's1', sources: used(['Grep', 'Write', 'Grep']), doc: steps, now: LATER });
  add('s2: install sk-s', { op: 'install', home: 's2', name: 'sk-s', text: draft('sk-s'), now: NOW });
  add('improve_step: shared steps: nothing', { op: 'improve_step', env: 'on', home: 's2', sources: used(['Read', 'Edit', 'Bash']), doc: steps, now: LATER });

  // g: two skills that fire together
  for (const [h, k, extra, l] of [
    ['g1', 5, 0, 'five sessions: a merge proposed'],
    ['g2', 4, 0, 'four sessions: nothing'],
    ['g3', 5, 6, 'under half of one: nothing'],
  ]) {
    add(`${h}: install sk-ma`, { op: 'install', home: h, name: 'sk-ma', text: draft('sk-ma'), now: NOW });
    add(`${h}: install sk-mb`, { op: 'install', home: h, name: 'sk-mb', text: draft('sk-mb'), now: NOW });
    add(`improve_step: ${l}`, { op: 'improve_step', env: 'on', home: h, sources: together(k, extra), now: LATER });
  }
  add('render: approve the merge: never done for you', { op: 'render', home: 'g1', action: 'approve', target: 'sk-ma', now: LATER });
  add('improve_step: a merge is not proposed twice', { op: 'improve_step', env: 'on', home: 'g1', sources: together(5), now: DAY3 });

  // e: the edited guard
  add('e1: install sk-x', { op: 'install', home: 'e1', name: 'sk-x', text: draft('sk-x'), now: NOW });
  add('e1: the user edits sk-x', { op: 'append', home: 'e1', rel: '.bantamkit/skills/sk-x/SKILL.md', text: 'my own line\n' });
  add('e1: 5 injects, 3 false', { op: 'set_stats', home: 'e1', name: 'sk-x', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: on an edited skill everything is a proposal', {
    op: 'improve_step',
    env: 'on',
    home: 'e1',
    sources: corrected('sk-x'),
    now: LATER,
    drafter: { answer: narrowed('sk-x') },
  });
  add('render: approve the change to the edited skill', { op: 'render', home: 'e1', action: 'approve', target: 'sk-x', now: LATER });
  add('edited: still edited after the approval', { op: 'edited', home: 'e1', name: 'sk-x' });
  add('e1: v2 9 injects, 9 false', { op: 'set_stats', home: 'e1', name: 'sk-x', version: '2', stats: { injects: 9, false_fires: 9 } });
  add('improve_step: an approved edited skill still only gets proposals', { op: 'improve_step', env: 'on', home: 'e1', sources: {}, now: DAY3, drafter: { answer: narrowed('sk-x') } });
  add('new_version: an automatic version of the edited skill is refused', { op: 'new_version', home: 'e1', name: 'sk-x', text: draft('sk-x'), now: DAY3, kind: 'auto' });

  // x (job73 C13b): BANTAMKIT_SKILL_AUTO is OFF by default in 0.37.0 and gates the automatic
  // edits too: no version is made, the same signals become the skill's one proposal (a steps
  // line due in the same run rides in it), a tune with no drafter still waits
  add('x1: install sk-c', { op: 'install', home: 'x1', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: auto unset: the correction is proposed, pitfall and step together', { op: 'improve_step', home: 'x1', sources: corrected('sk-c'), now: LATER });
  add('render: auto unset: list shows the one change', { op: 'render', home: 'x1', action: 'list', target: null, now: LATER });
  add('render: auto unset: approve applies it as v2', { op: 'render', home: 'x1', action: 'approve', target: 'sk-c', now: LATER });
  add('x2: install sk-n', { op: 'install', home: 'x2', name: 'sk-n', text: draft('sk-n'), now: NOW });
  add('x2: 5 injects, 3 false', { op: 'set_stats', home: 'x2', name: 'sk-n', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: auto off: a drafted narrow is proposed', { op: 'improve_step', env: 'off', home: 'x2', sources: {}, now: LATER, drafter: { answer: narrowed('sk-n') } });
  add('x3: install sk-m', { op: 'install', home: 'x3', name: 'sk-m', text: draft('sk-m'), now: NOW });
  add('improve_step: auto "banana": the widened keywords are proposed, the tune waits', { op: 'improve_step', env: 'banana', home: 'x3', sources: {}, doc: missedDoc('sk-m', 2), now: LATER });
  add('x4: install sk-t', { op: 'install', home: 'x4', name: 'sk-t', text: draft('sk-t'), now: NOW });
  add('x4: 5 injects, 3 false', { op: 'set_stats', home: 'x4', name: 'sk-t', version: '1', stats: { injects: 5, false_fires: 3 } });
  add('improve_step: auto " OFF ", no drafter: the narrow waits', { op: 'improve_step', env: ' OFF ', home: 'x4', sources: {}, now: LATER });
  add('x5: install sk-s', { op: 'install', home: 'x5', name: 'sk-s', text: draft('sk-s'), now: NOW });
  add('improve_step: auto "": different steps: a steps proposal as before', { op: 'improve_step', env: '', home: 'x5', sources: used(['Grep', 'Write', 'Grep']), doc: steps, now: LATER });
  // #243 (#234 N1): a `## Steps` proposal passes the drafter's gate like every other edit. A
  // correction that names `[notes]` puts a step citing `notes`, which is no evidence id, so the
  // gate refuses it: the step is logged and dropped, the pitfall still goes on alone
  const bracket = 'see [notes] first';
  add('c4: install sk-c', { op: 'install', home: 'c4', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: #243 a step that fails the gate is not proposed', { op: 'improve_step', env: 'on', home: 'c4', sources: corrected('sk-c', bracket), now: LATER });
  add('x9: install sk-c', { op: 'install', home: 'x9', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('improve_step: #243 auto unset: a failing step is not folded, the pitfall is proposed alone', { op: 'improve_step', home: 'x9', sources: corrected('sk-c', bracket), now: LATER });
  // the folded step is gated against the evidence it cites: its own turn, which joins
  // `bantamkit-evidence` (a different-steps turn is in no cluster record)
  const widenSteps = {
    clusters: [
      rec(
        'sk-w',
        [1, 2].map((j) => ({ id: `s${j}${j}${j}${j}aaaa#1`, ok: true, prompt: 'fix the lexer tokens', ts: AFTER })),
        ['k1', 'lexer', 'tokens'],
        ['Read>Edit', 'Edit>Bash'],
      ),
    ],
  };
  const usedW = { turns: [{ id: 's3333aaaa#1', ok: true, tools: ['Grep', 'Write', 'Grep'], ts: AFTER }], uses: [{ fact: 'sk-w', session: '3333aaaa-z', ts: AFTER }] };
  add('x10: install sk-w', { op: 'install', home: 'x10', name: 'sk-w', text: draft('sk-w'), now: NOW });
  add('improve_step: #243 auto unset: a different-steps line folds into the widening', { op: 'improve_step', home: 'x10', sources: usedW, doc: widenSteps, now: LATER });
  for (const [h, env] of [['x6', ' Yes '], ['x7', '1'], ['x8', 'TRUE']]) {
    add(`${h}: install sk-c`, { op: 'install', home: h, name: 'sk-c', text: draft('sk-c'), now: NOW });
    add(`improve_step: auto ${JSON.stringify(env)}: the pitfall applied as v2`, { op: 'improve_step', env, home: h, sources: corrected('sk-c'), now: LATER });
  }
  // J94-OF (owner ruling 2026-12-04, G6 finding 4): the installed skill's record holds an
  // `evidence` that is not a list. Node reads it as no evidence; Python iterated it, so a number
  // or `true` raised TypeError (the run's improve step lost). Both now answer as `[]` does.
  for (const [h, ev] of SCALAR_EVIDENCE) {
    add(`${h}: install sk-c`, { op: 'install', home: h, name: 'sk-c', text: draft('sk-c'), now: NOW });
    add(`improve_step: J94-OF evidence ${JSON.stringify(ev)} is no evidence`, {
      op: 'improve_step',
      env: 'on',
      home: h,
      sources: corrected('sk-c'),
      doc: { clusters: [{ ...rec('sk-c'), evidence: ev }] },
      now: LATER,
    });
  }
  // through `daily`: the miner rebuilds every record from its pieces and drops a previous one
  // whose `evidence` is not a list, so the scalar never reaches the improve step on either side
  add('evd: ~/.claude exists', { op: 'mkdir', home: 'evd', rel: '.claude' });
  add('evd: install sk-c', { op: 'install', home: 'evd', name: 'sk-c', text: draft('sk-c'), now: NOW });
  add('evd: a proposals record whose evidence is 5', {
    op: 'write',
    home: 'evd',
    rel: '.bantamkit/skill-proposals.json',
    text: `${JSON.stringify({ clusters: [{ ...rec('sk-c'), evidence: 5 }], miner: { error: null, ms: 0, pieces: { session: 0, shiftwork: 0 } }, ts: NOW, version: 1 })}\n`,
  });
  add('daily: J94-OF a record with evidence 5 never stops the improve step', { op: 'daily', home: 'evd', now: LATER, env: 'on' });
}

/** J94-OF: `[home, evidence]`; `ev-list` (`[]`) is the control the per-side literal holds the rest to. */
const SCALAR_EVIDENCE = [
  ['ev-list', []],
  ['ev-num', 5],
  ['ev-float', 1.5],
  ['ev-true', true],
  ['ev-false', false],
  ['ev-str', 'job1/U1'],
  ['ev-obj', { id: 's1111aaaa#1', ts: '2026-10-27T13:00:00.000Z' }],
  ['ev-null', null],
];

// ------------------------------------------------- part 3 (#247): one skill covers two clusters

const SP_IDS = ['job7/U1', 'job7/U2', 'job7/U3', 'job7/U4', 'job7/U5', 'job7/U6'];
const spEv = (id, ok = true) => ({ id, ok, prompt: `work ${id}`, ts: '2026-01-01T00:00:00Z' });
const spRec = (id, evidence, extra = {}) => ({
  auto_bar: 6,
  auto_eligible: false,
  bar: 3,
  eligible: true,
  evidence,
  id,
  keywords: ['k1'],
  level: 'user',
  members: evidence.length,
  pitfalls: [],
  repos: [],
  source: 'shiftwork',
  status: 'pending',
  steps: [],
  successes: evidence.filter((e) => e.ok).length,
  top: null,
  ...extra,
});
const SP_ORIG = spRec('c-sp', SP_IDS.map((i) => spEv(i)), { status: 'installed' });
const spDraft = (n, cite, words) =>
  `---\nname: ${n}\ndescription: ${words}\n---\n\n## When to use\n\nWhen asked.\n\n## Steps\n\n1. Do it [${cite}].\n\n## Pitfalls\n\nNone.\n\n## Example\n\nx\n`;
const SP_TEXT = spDraft('sk-sp', 'job7/U1', 'Does sk-sp. Use when sk-sp is asked.');
const SP_LEX = spDraft('sk-lexer', 'job7/U1', 'Reads lexer token tables. Use when lexer tokens are inspected.');
const SP_GRAM = spDraft('sk-grammar', 'job7/U4', 'Writes parser grammar rules. Use when grammar productions change.');
const spDoc = (a, b, ea = {}, eb = {}) => ({
  clusters: [spRec('c-sp', a, { status: 'installed', ...ea }), spRec('c-sq', b, eb)],
  miner: { error: null, ms: 0, pieces: { session: 0, shiftwork: a.length + b.length } },
  ts: NOW,
  version: 1,
});
const SP_SPLIT = spDoc(SP_IDS.slice(0, 3).map((i) => spEv(i)), SP_IDS.slice(3).map((i) => spEv(i)));
const PROPOSALS_REL = '.bantamkit/skill-proposals.json';

function part3(add) {
  const setup = (h, doc = SP_SPLIT) => {
    add(`${h}: install sk-sp from six pieces`, { op: 'install', home: h, name: 'sk-sp', text: SP_TEXT, now: NOW, cluster: SP_ORIG });
    add(`${h}: the miner splits them three and three`, { op: 'write', home: h, rel: PROPOSALS_REL, text: `${JSON.stringify(doc, null, 2)}\n` });
  };
  // sp1: proposed, approved through the host agent's two files, undone, not offered again
  setup('sp1');
  add('split: three and three successes, each at its bar: a split proposed', { op: 'improve_step', env: 'on', home: 'sp1', sources: {}, doc: SP_SPLIT, now: LATER });
  add('split: list shows the split', { op: 'render', home: 'sp1', action: 'list', target: null, now: LATER });
  add('split: approve with no drafter: the two-file hand-off', { op: 'render', home: 'sp1', action: 'approve', target: 'sk-sp', now: LATER });
  add('sp1: the agent writes the lexer half', { op: 'write', home: 'sp1', rel: '.bantamkit/skill-handoff/c-sp/SKILL.md', text: SP_LEX });
  add('sp1: the agent writes the grammar half', { op: 'write', home: 'sp1', rel: '.bantamkit/skill-handoff/c-sq/SKILL.md', text: SP_GRAM });
  add('split: approve again: two skills, sk-sp removed', { op: 'render', home: 'sp1', action: 'approve', target: 'sk-sp', now: LATER });
  add('split: undo puts sk-sp back and removes the two', { op: 'render', home: 'sp1', action: 'undo', target: 'sk-sp', now: DAY3 });
  add('split: undone is not offered again below the doubling', { op: 'improve_step', env: 'on', home: 'sp1', sources: {}, doc: SP_SPLIT, now: DAY3 });
  // sp2 / sp3: below the bar
  const failed = spDoc(SP_IDS.slice(0, 3).map((i) => spEv(i)), [spEv(SP_IDS[3]), spEv(SP_IDS[4]), spEv(SP_IDS[5], false)]);
  setup('sp2', failed);
  add('split: two successes and a failure in the second: nothing', { op: 'improve_step', env: 'on', home: 'sp2', sources: {}, doc: failed, now: LATER });
  const sessionBar = spDoc(SP_IDS.slice(0, 3).map((i) => spEv(i)), SP_IDS.slice(3).map((i) => spEv(i)), {}, { bar: 5, source: 'session' });
  setup('sp3', sessionBar);
  add('split: three successes under a bar of five: nothing', { op: 'improve_step', env: 'on', home: 'sp3', sources: {}, doc: sessionBar, now: LATER });
  // sp4: approved through sampling, both drafts in one call
  setup('sp4');
  add('sp4: proposed', { op: 'improve_step', env: 'on', home: 'sp4', sources: {}, doc: SP_SPLIT, now: LATER });
  add('split: approve through sampling: two skills in one call', { op: 'render', home: 'sp4', action: 'approve', target: 'sk-sp', now: LATER, answers: [SP_LEX, SP_GRAM] });
  // sp5: rejected, then offered again once the two clusters' successes double
  setup('sp5');
  add('sp5: proposed', { op: 'improve_step', env: 'on', home: 'sp5', sources: {}, doc: SP_SPLIT, now: LATER });
  add('split: reject remembers the six', { op: 'render', home: 'sp5', action: 'reject', target: 'sk-sp', now: LATER });
  const grown = (n) => spDoc(SP_IDS.slice(0, 3).map((i) => spEv(i)), SP_IDS.slice(3).map((i) => spEv(i)), { successes: n }, { successes: n });
  add('split: rejected at six, the clusters at ten: nothing', { op: 'improve_step', env: 'on', home: 'sp5', sources: {}, doc: grown(5), now: DAY3 });
  add('split: rejected at six, the clusters at twelve: offered again', { op: 'improve_step', env: 'on', home: 'sp5', sources: {}, doc: grown(6), now: DAY3 });
  // sp6: the second half fails the gate (it takes the first one's name): nothing is split
  setup('sp6');
  add('sp6: proposed', { op: 'improve_step', env: 'on', home: 'sp6', sources: {}, doc: SP_SPLIT, now: LATER });
  add('split: the second draft collides with the first: nothing split', {
    op: 'render',
    home: 'sp6',
    action: 'approve',
    target: 'sk-sp',
    now: LATER,
    answers: [SP_LEX, SP_GRAM.replace('name: sk-grammar', 'name: sk-lexer')],
  });
  // sp7: as sp6, but the OTHER cluster sorts first (c-aa < c-sp), so its half installs, marks
  // its record `installed`, and is backed out: every record must read as it did before
  const first = {
    ...SP_SPLIT,
    clusters: [SP_SPLIT.clusters[0], { ...SP_SPLIT.clusters[1], id: 'c-aa' }],
  };
  setup('sp7', first);
  add('sp7: proposed', { op: 'improve_step', env: 'on', home: 'sp7', sources: {}, doc: first, now: LATER });
  add('split: the other cluster first, its half backed out: every record as it was', {
    op: 'render',
    home: 'sp7',
    action: 'approve',
    target: 'sk-sp',
    now: LATER,
    answers: [SP_GRAM, SP_LEX.replace('name: sk-lexer', 'name: sk-grammar')],
  });
  // sp8 / g4: automatic edits off, a correction stores an `improve` proposal in the same run,
  // so the split (or merge) offered on the run's first snapshot is not stored nor reported
  setup('sp8');
  add('split: auto unset, a correction takes the slot first: no split reported', { op: 'improve_step', home: 'sp8', sources: corrected('sk-sp'), doc: SP_SPLIT, now: LATER });
  add('g4: install sk-ma', { op: 'install', home: 'g4', name: 'sk-ma', text: draft('sk-ma'), now: NOW });
  add('g4: install sk-mb', { op: 'install', home: 'g4', name: 'sk-mb', text: draft('sk-mb'), now: NOW });
  add('merge: auto unset, a correction takes the slot first: no merge reported', {
    op: 'improve_step',
    home: 'g4',
    sources: { ...together(5), ...corrected('sk-ma') },
    now: LATER,
  });
}

// ------------------------------------------------------------------------- Node side

function tree(root, bed, skip = []) {
  const out = {};
  if (!fs.existsSync(root)) return out;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      const r = relative(root, p).split(sep).join('/');
      if (skip.includes(r)) continue;
      if (e.isSymbolicLink()) {
        out[r] = `-> ${fs.readlinkSync(p).split(bed).join('<bed>')}`;
      } else if (e.isDirectory()) {
        out[`${r}/`] = null;
        walk(p);
      } else if (e.isFile()) {
        let text;
        try {
          text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(p));
        } catch {
          text = '<not utf-8>';
        }
        out[r] = text.split(bed).join('<bed>');
      }
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const sub = (v, bed) => {
  if (typeof v === 'string') return v.split('<bed>').join(bed);
  if (Array.isArray(v)) return v.map((x) => sub(x, bed));
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x, bed)]));
  return v;
};
const mask = (v, bed) => {
  if (typeof v === 'string') {
    const escaped = JSON.stringify(bed).slice(1, -1);
    return v.split(escaped).join('<bed>').split(bed).join('<bed>');
  }
  if (Array.isArray(v)) return v.map((x) => mask(x, bed));
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x, bed)]));
  return v;
};

const cluster = (n) => ({
  evidence: [{ id: 'job1/U1', ok: true, ts: '2026-01-01T00:00:00Z' }],
  id: `c-${n}`,
  keywords: ['k1'],
  level: 'user',
  members: 3,
  source: 'shiftwork',
  status: 'pending',
  successes: 3,
  top: null,
});

async function runNode(ctx, bed, ops) {
  const dist = (m) => pathToFileURL(join(ctx.runtimeTs, 'dist', m)).href;
  const si = await import(dist('skillinstall.js'));
  const sf = await import(dist('skillfile.js'));
  const sd = await import(dist('skilldraft.js'));
  const sm = await import(dist('skillmine.js'));
  const results = [];
  for (const raw of ops) {
    const op = sub(raw, bed);
    const home = op.home !== undefined ? join(bed, op.home) : bed;
    if (op.op === 'constants') {
      results.push([si.JUDGE_USES, si.VERDICT_KEPT, si.VERDICT_ROLLED_BACK, si.HISTORY_DIR, [...si.VERSION_KINDS]]);
      continue;
    }
    if (op.op === 'install') {
      si.install(op.cluster ?? cluster(op.name), op.text, null, home, op.now, false);
      results.push({ tree: mask(tree(home, bed), bed) });
      continue;
    }
    if (op.op === 'constants2') {
      results.push([si.TUNE_MIN_INJECTS, [...si.FALSE_FIRE_TUNE], si.MISS_TUNE, si.PITFALL_CHARS, si.TOGETHER_SESSIONS, [...si.TOGETHER_SHARE], [...si.ITEM_KINDS], [...sd.TUNE_KINDS]]);
      continue;
    }
    if (op.op === 'improve_prompt') {
      results.push(sd.improvePrompt(op.kinds, op.text, sd.improveBundle(op.doc, 'c-x', op.ids), op.counts));
      continue;
    }
    if (op.op === 'diff') {
      results.push(si.skillDiff(op.old, op.new));
      continue;
    }
    if (op.op === 'pitfall') {
      results.push(si.pitfallLine(op.id, op.failure));
      continue;
    }
    if (op.op === 'render') {
      const sp = await import(dist('skillpropose.js'));
      const answer = op.answer;
      let sampler = answer !== undefined ? async () => answer : null;
      if (op.answers !== undefined) {
        const queue = [...op.answers];
        sampler = async () => queue.shift();
      }
      const said = await sp.render(op.action, op.target, null, home, null, op.now, sampler);
      results.push(mask({ said, state: sf.readState(home), tree: tree(home, bed) }, bed));
      continue;
    }
    if (op.op === 'mkdir') {
      fs.mkdirSync(join(home, op.rel), { recursive: true });
      results.push({});
      continue;
    }
    if (op.op === 'append') {
      fs.appendFileSync(join(home, op.rel), op.text);
      results.push({});
      continue;
    }
    if (op.op === 'write') {
      fs.mkdirSync(dirname(join(home, op.rel)), { recursive: true });
      fs.writeFileSync(join(home, op.rel), op.text);
      results.push({});
      continue;
    }
    if (op.op === 'set_stats') {
      sf.updateState(home, (state) => {
        const versions = state.skills[op.name].versions;
        versions[op.version] = { ...(versions[op.version] ?? {}), ...op.stats };
      });
      results.push({});
      continue;
    }
    if (op.op === 'edited') {
      results.push(si.editedByHand(sf.readState(home).skills[op.name]));
      continue;
    }
    if (op.op === 'gate') {
      const own = op.own ? join(sf.skillsRoot(home), op.own) : null;
      results.push(mask(sd.gate(op.text, sd.bundle(cluster('x')), home, null, own).reasons, bed));
      continue;
    }
    if (op.op === 'daily') {
      const saved = { BANTAMKIT_SKILL_AUDIT: process.env.BANTAMKIT_SKILL_AUDIT, BANTAMKIT_SKILL_AUTO: process.env.BANTAMKIT_SKILL_AUTO };
      process.env.BANTAMKIT_SKILL_AUDIT = 'on';
      process.env.BANTAMKIT_SKILL_AUTO = op.env ?? 'off';
      try {
        await sm.daily(home, null, op.now);
      } finally {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
      const skip = MINER_FILES.map((n) => `.bantamkit/${n}`);
      results.push(mask({ state: sf.readState(home), tree: tree(home, bed, skip) }, bed));
      continue;
    }
    const savedRename = sf.seams.rename;
    if (op.fail_at === 'rename3') {
      let calls = 0;
      sf.seams.rename = (s, d) => {
        calls += 1;
        if (calls === 3) {
          const e = new Error('injected');
          e.code = 'EIO';
          throw e;
        }
        savedRename(s, d);
      };
    }
    let out = {};
    try {
      if (op.op === 'undo') {
        out.said = si.undo(op.name, home);
      } else if (op.op === 'new_version') {
        out.said = si.newVersion(op.name, op.text, home, op.now, op.kind);
      } else if (op.op === 'stats_step') {
        const state = sf.readState(home);
        si.statsStep(state, op.sources, home, op.now);
        out.returned_state = state;
      } else if (op.op === 'improve_step') {
        const state = sf.readState(home);
        // J103-H1: `drafters` a chain of them; `'boom'` throws a TypeError (Python: RuntimeError).
        const links = op.drafters ?? (op.drafter === undefined ? [] : [op.drafter]);
        const chain = links.map((d) => ({
          label: 'endpoint stub',
          ask: async () => {
            if (d === 'unreachable') throw new Error('unreachable');
            if (d === 'boom') throw new TypeError('boom');
            return d.answer;
          },
        }));
        const savedAuto = process.env[si.AUTO_ENV];
        if (op.env === undefined || op.env === null) delete process.env[si.AUTO_ENV];
        else process.env[si.AUTO_ENV] = op.env;
        try {
          out.events = await si.improveStep(state, op.sources, op.doc ?? null, home, null, op.now, chain);
        } finally {
          if (savedAuto === undefined) delete process.env[si.AUTO_ENV];
          else process.env[si.AUTO_ENV] = savedAuto;
        }
        out.returned_state = state;
      } else if (op.op === 'judge_step') {
        const state = sf.readState(home);
        out.events = si.judgeStep(state, home, op.now);
        out.returned_state = state;
      } else {
        throw new Error(`skill-improve: unknown op ${op.op}`);
      }
    } catch (e) {
      if (e instanceof sf.SkillFileError) out = { error: e.message };
      else if (e instanceof Error && typeof e.code === 'string') out = { error: 'OSError' };
      else if (e instanceof TypeError) out = { error: 'TypeError' }; // J94-OF: a red case, not a crash
      else throw e;
    } finally {
      sf.seams.rename = savedRename;
    }
    out.state = sf.readState(home);
    if (op.op !== 'stats_step') out.tree = tree(home, bed);
    results.push(mask(JSON.parse(JSON.stringify(out)), bed));
  }
  return results;
}

// ---------------------------------------------------------------------------- cases

export async function run(ctx) {
  const cases = [];
  const bed = (side) => mkdtempSync(join(ctx.scratch, `skill-improve-${side}-`));
  const { ops, label } = opList();
  const py = ctx.runPython(REF, { bed: bed('py'), ops }).results;
  const nd = await runNode(ctx, bed('node'), ops);
  ops.forEach((op, i) => {
    cases.push({ name: label[i], kind: 'json', expected: py[i], actual: nd[i] });
  });

  // per-side literals: what a change made to BOTH runtimes alike would move
  const find = (l) => {
    const i = label.indexOf(l);
    if (i < 0) throw new Error(`skill-improve: no op labelled ${l}`);
    return i;
  };
  const iFour = find('judge_step: 4 uses are never judged');
  const iFive = find('judge_step: 5 uses are judged, rolled back to v1');
  const iInstall = find('h1: install sk-a');
  const iV2 = find('new_version: v2, v1 in history');
  const verdicts = RATES.map(([l]) => find(`judge_step: ${l}`));
  const iStats = find('stats_step: each row in, out, or counted once');
  const iEdited = find('judge_step: an edited skill is never judged');
  const iDailyOn = find('daily: counts, promotes, judges');
  const iDailyOff = find('daily: BANTAMKIT_SKILL_AUTO=off counts and judges, promotes nothing');
  const iDailyNext = find('daily: the next day with the switch on promotes');
  for (const [side, got] of [
    ['python', py],
    ['node', nd],
  ]) {
    for (const [digits, want] of [[15, 999999999999999], [16, 1], [400, 1], [0, 1]]) {
      cases.push({
        name: `LITERAL: undo of v2 restoring ${digits === 0 ? 'no' : `a ${digits}-digit`} bantamkit-version is v${want === 1 ? '1, the from it undid' : want} — ${side}`,
        kind: 'json',
        expected: want,
        actual: got[find(`undo-huge-${digits}: undo`)].state?.skills?.['sk-h']?.version,
      });
    }
    cases.push({ name: `LITERAL: undo restores version — ${side}`, kind: 'json', expected: 1, actual: got[find('undo: restores version')].state?.skills?.['sk-u']?.version });
    cases.push({
      name: `LITERAL: constants [uses, kept, rolled back, history, kinds] — ${side}`,
      kind: 'json',
      expected: [5, 'kept', 'rolled back', 'references/history', ['auto', 'approved']],
      actual: got[0],
    });
    cases.push({
      name: `LITERAL: 4 uses are not judged, 5 are — ${side}`,
      kind: 'json',
      expected: [[], false, ['rolled back sk-a to v1'], 'rolled back'],
      actual: [
        got[iFour].events,
        Object.hasOwn(got[iFour].state?.skills?.['sk-a']?.versions?.['2'] ?? {}, 'verdict'),
        got[iFive].events,
        got[iFive].state?.skills?.['sk-a']?.versions?.['2']?.verdict ?? null,
      ],
    });
    const skill = (t) => t?.['.bantamkit/skills/sk-a/SKILL.md'] ?? null;
    cases.push({
      name: `LITERAL: the rollback restores v1's bytes and keeps v2 in history — ${side}`,
      kind: 'json',
      expected: { restored: true, v2kept: true, v1kept: true, version: 1, rolled_back: 2 },
      actual: {
        restored: skill(got[iFive].tree) === skill(got[iInstall].tree),
        v2kept: got[iFive].tree?.['.bantamkit/skills/sk-a/references/history/v2.md'] === skill(got[iV2].tree),
        v1kept: got[iFive].tree?.['.bantamkit/skills/sk-a/references/history/v1.md'] === skill(got[iInstall].tree),
        version: got[iFive].state?.skills?.['sk-a']?.version ?? null,
        rolled_back: got[iFive].state?.skills?.['sk-a']?.rolled_back ?? null,
      },
    });
    cases.push({
      name: `LITERAL: the verdict of each rate fixture — ${side}`,
      kind: 'json',
      expected: ['rolled back', 'kept', 'kept', 'rolled back', 'rolled back', 'kept', 'rolled back', 'kept', 'kept'],
      actual: verdicts.map((i) => got[i].state?.skills?.['sk-r']?.versions?.['2']?.verdict ?? null),
    });
    cases.push({
      name: `LITERAL: the counts of the one stats fixture — ${side}`,
      kind: 'json',
      expected: { false_fires: 1, injects: 4, successes: 3, uses: 5 },
      actual: got[iStats].state?.skills?.['sk-c']?.versions?.['1'] ?? null,
    });
    const promotedOf = (r) => [
      r?.state?.skills?.['sk-d']?.promoted?.mode ?? null,
      Object.hasOwn(r?.state?.skills?.['sk-d'] ?? {}, 'promote_refused'),
      r?.tree?.['.claude/skills/sk-d'] ?? null,
      (r?.state?.events ?? []).map((x) => x.event),
    ];
    cases.push({
      name: `LITERAL: the daily run promotes only with BANTAMKIT_SKILL_AUTO on [on, off, then on] — ${side}`,
      kind: 'json',
      expected: [
        ['symlink', false, `-> ${join('..', '..', '.bantamkit', 'skills', 'sk-d')}`, ['promoted skill sk-d', 'rolled back sk-d to v1']],
        [null, false, null, ['rolled back sk-d to v1']],
        ['symlink', false, `-> ${join('..', '..', '.bantamkit', 'skills', 'sk-d')}`, ['rolled back sk-d to v1', 'promoted skill sk-d']],
      ],
      actual: [iDailyOn, iDailyOff, iDailyNext].map((i) => promotedOf(got[i])),
    });
    // #266: [uses, successes] off stats_step, then misses and the Pitfalls line off improve_step
    const unitView = (h) => {
      const st = got[find(`stats_step: ${h}`)].returned_state?.skills?.['sk-u']?.versions?.['1'] ?? {};
      const im = got[find(`improve_step: ${h}`)];
      const text = im.tree?.['.bantamkit/skills/sk-u/SKILL.md'] ?? '';
      const line = '- [job9/U1] blocked on the lexer';
      const waits = JSON.stringify(im.state?.skills?.['sk-u']?.proposal ?? null).includes(line);
      return [st.uses ?? null, st.successes ?? null, im.state?.skills?.['sk-u']?.versions?.['1']?.misses ?? null, text.includes(line) ? 'applied' : waits ? 'proposed' : null];
    };
    cases.push({
      name: `LITERAL: a unit's agent_id attributes its uses [uses, successes, misses, pitfall] — ${side}`,
      kind: 'json',
      expected: [
        [1, 1, null, null],
        [1, 0, null, 'proposed'], // what a job unit says is never applied without a person
        [1, 0, null, null],
        [1, 0, null, null],
        [1, 1, 1, null],
      ],
      actual: UNIT_FIXTURES.map(([h]) => unitView(h)),
    });
    cases.push({
      name: `LITERAL: an edited skill is never judged — ${side}`,
      kind: 'json',
      expected: [[], false],
      actual: [got[iEdited].events, Object.hasOwn(got[iEdited].state?.skills?.['sk-e']?.versions?.['2'] ?? {}, 'verdict')],
    });
  }
  const i2 = {
    four: find('improve_step: 4 injects never tune'),
    five: find('improve_step: 5 injects, 3 false: narrowed as v2'),
    two: find('improve_step: 5 injects, 2 false never tune'),
    m1: find('improve_step: 1 miss never widens'),
    m2: find('improve_step: 2 misses widen the keywords'),
    corr: find('improve_step: a correction: a pitfall applied, a steps change proposed'),
    diff: find('improve_step: different steps: a proposal only'),
    g1: find('improve_step: five sessions: a merge proposed'),
    g1approve: find('render: approve the merge: never done for you'),
    edited: find('improve_step: on an edited skill everything is a proposal'),
    x1: find('improve_step: auto unset: the correction is proposed, pitfall and step together'),
    x1list: find('render: auto unset: list shows the one change'),
    x1approve: find('render: auto unset: approve applies it as v2'),
    x2: find('improve_step: auto off: a drafted narrow is proposed'),
    x3: find('improve_step: auto "banana": the widened keywords are proposed, the tune waits'),
    x4: find('improve_step: auto " OFF ", no drafter: the narrow waits'),
    x5: find('improve_step: auto "": different steps: a steps proposal as before'),
    c4: find('improve_step: #243 a step that fails the gate is not proposed'),
    x9: find('improve_step: #243 auto unset: a failing step is not folded, the pitfall is proposed alone'),
    x10: find('improve_step: #243 auto unset: a different-steps line folds into the widening'),
    on: ['x6', 'x7', 'x8'].map((h, i) => find(`improve_step: auto ${JSON.stringify([' Yes ', '1', 'TRUE'][i])}: the pitfall applied as v2`)),
  };
  const skillOf = (r, n) => r?.tree?.[`.bantamkit/skills/${n}/SKILL.md`] ?? null;
  for (const [side, got] of [
    ['python', py],
    ['node', nd],
  ]) {
    cases.push({
      name: `LITERAL: part-2 constants — ${side}`,
      kind: 'json',
      expected: [5, [1, 2], 2, 200, 5, [1, 2], ['improve', 'merge', 'remove', 'split', 'steps'], ['narrow', 'widen']],
      actual: got[find('constants2')],
    });
    cases.push({
      name: `LITERAL: 4 injects never tune, 5 with 3 false do, 5 with 2 do not — ${side}`,
      kind: 'json',
      expected: [[], ['improved skill sk-n to v2'], []],
      actual: [got[i2.four].events, got[i2.five].events, got[i2.two].events],
    });
    cases.push({
      name: `LITERAL: J103-H1 a raising drafter waits; a raise then an answer narrows; off: proposed — ${side}`,
      kind: 'json',
      expected: [['waiting on a drafter to tune sk-n'], ['improved skill sk-n to v2'], 2],
      actual: [
        got[find('improve_step: a drafter that raises (not unreachable): the tune waits')].events,
        got[find('improve_step: the first drafter raises, the second narrows as v2')].events,
        got[find('improve_step: the first drafter raises, the second narrows as v2')].state?.skills?.['sk-n']?.version,
      ],
    });
    cases.push({
      name: `LITERAL: 1 miss never widens, 2 do — ${side}`,
      kind: 'json',
      expected: [[], ['improved skill sk-m to v2', 'waiting on a drafter to tune sk-m'], 'k1,lexer,tokens'],
      actual: [got[i2.m1].events, got[i2.m2].events, (skillOf(got[i2.m2], 'sk-m') ?? '').match(/bantamkit-keywords: "([^"]*)"/)?.[1] ?? null],
    });
    const body = skillOf(got[i2.corr], 'sk-c') ?? '';
    cases.push({
      name: `LITERAL: the Pitfalls line lands under ## Pitfalls, ## Steps unchanged, a steps change pending — ${side}`,
      kind: 'json',
      expected: [true, false, 'steps', 'pending'],
      actual: [
        body.includes('## Steps\n\n1. Do it [job1/U1].\n\n## Pitfalls\n\n- [s1111aaaa#1] no, use the other parser\n\n## Example'),
        body.includes('2. Before you finish'),
        got[i2.corr].state?.skills?.['sk-c']?.proposal?.kind ?? null,
        got[i2.corr].state?.skills?.['sk-c']?.proposal?.status ?? null,
      ],
    });
    cases.push({
      name: `LITERAL: different steps change nothing on disk; a merge is a proposal only — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-s'], 1, ['proposed merging sk-ma with sk-mb'], 'merge', true, true],
      actual: [
        got[i2.diff].events,
        got[i2.diff].state?.skills?.['sk-s']?.version ?? null,
        got[i2.g1].events,
        got[i2.g1].state?.skills?.['sk-ma']?.proposal?.kind ?? null,
        skillOf(got[i2.g1approve], 'sk-ma') === skillOf(got[find('g1: install sk-ma')], 'sk-ma'),
        skillOf(got[i2.g1approve], 'sk-mb') !== null,
      ],
    });
    cases.push({
      name: `LITERAL: an edited skill is never changed automatically — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-x'], 1, 'improve', true],
      actual: [
        got[i2.edited].events,
        got[i2.edited].state?.skills?.['sk-x']?.version ?? null,
        got[i2.edited].state?.skills?.['sk-x']?.proposal?.kind ?? null,
        (skillOf(got[i2.edited], 'sk-x') ?? '').endsWith('my own line\n') && !(skillOf(got[i2.edited], 'sk-x') ?? '').includes('s1111aaaa#1'),
      ],
    });
    const x = (i, n) => got[i]?.state?.skills?.[n] ?? {};
    const x1 = x(i2.x1, 'sk-c');
    const unchanged = (i, h, n) => skillOf(got[i], n) === skillOf(got[find(`${h}: install ${n}`)], n);
    // J94-OF: an `evidence` that is not a list answers exactly as `[]` does (events, the file)
    const evOf = (ev) => {
      const r = got[find(`improve_step: J94-OF evidence ${JSON.stringify(ev)} is no evidence`)];
      return [r?.error ?? null, r?.events ?? null, skillOf(r, 'sk-c')];
    };
    const evControl = evOf([]);
    cases.push({
      name: `LITERAL: J94-OF a scalar evidence is no evidence: the [] control applies the pitfall — ${side}`,
      kind: 'json',
      expected: [null, ['improved skill sk-c to v2', 'proposed a change to sk-c'], true],
      actual: [evControl[0], evControl[1], (evControl[2] ?? '').includes('- [s1111aaaa#1] no, use the other parser')],
    });
    for (const [, ev] of SCALAR_EVIDENCE.slice(1)) {
      cases.push({ name: `LITERAL: J94-OF evidence ${JSON.stringify(ev)} answers as [] does — ${side}`, kind: 'json', expected: evControl, actual: evOf(ev) });
    }
    cases.push({
      name: `LITERAL: J94-OF daily with a record whose evidence is 5 still runs the improve step — ${side}`,
      kind: 'json',
      expected: LATER,
      actual: got[find('daily: J94-OF a record with evidence 5 never stops the improve step')].state?.skills?.['sk-c']?.improved_to ?? null,
    });
    cases.push({
      name: `LITERAL: auto unset: no version, ONE improve proposal holding the pitfall AND the step — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-c'], 1, true, 'improve', 'pending', true, true],
      actual: [
        got[i2.x1].events,
        x1.version ?? null,
        unchanged(i2.x1, 'x1', 'sk-c'),
        x1.proposal?.kind ?? null,
        x1.proposal?.status ?? null,
        (x1.proposal?.text ?? '').includes(
          '## Steps\n\n1. Do it [job1/U1].\n2. Before you finish, check for what [s1111aaaa#1] was corrected for: no, use the other parser\n\n## Pitfalls\n\n- [s1111aaaa#1] no, use the other parser\n\n## Example',
        ),
        (got[i2.x1list].said ?? '').includes('+2. Before you finish'),
      ],
    });
    cases.push({
      name: `LITERAL: auto unset: approving the proposal makes v2, approved — ${side}`,
      kind: 'json',
      expected: [2, 'approved', true],
      actual: [
        x(i2.x1approve, 'sk-c').version ?? null,
        x(i2.x1approve, 'sk-c').versions?.['2']?.kind ?? null,
        (skillOf(got[i2.x1approve], 'sk-c') ?? '').includes('- [s1111aaaa#1] no, use the other parser'),
      ],
    });
    cases.push({
      name: `LITERAL: auto off / "banana" / " OFF " / "": proposals and a waiting tune, never a version — ${side}`,
      kind: 'json',
      expected: [
        [['proposed a change to sk-n'], 1, true, 'improve', true],
        [['proposed a change to sk-m', 'waiting on a drafter to tune sk-m'], 1, true, 'improve', true],
        [['waiting on a drafter to tune sk-t'], 1, true, null, ['narrow']],
        [['proposed a change to sk-s'], 1, true, 'steps', true],
      ],
      actual: [
        [i2.x2, 'x2', 'sk-n', (p) => (p?.text ?? '').includes(NARROW('sk-n'))],
        [i2.x3, 'x3', 'sk-m', (p) => (p?.text ?? '').includes('bantamkit-keywords: "k1,lexer,tokens"')],
        [i2.x4, 'x4', 'sk-t', () => x(i2.x4, 'sk-t').tune?.kinds ?? null],
        [i2.x5, 'x5', 'sk-s', (p) => (p?.text ?? '').includes('It also worked as Grep > Write > Grep [s1111aaaa#1].')],
      ].map(([i, h, n, f]) => [got[i].events, x(i, n).version ?? null, unchanged(i, h, n), x(i, n).proposal?.kind ?? null, f(x(i, n).proposal)]),
    });
    const failed = (i) =>
      (got[i]?.tree?.['.bantamkit/skill-drafts.jsonl'] ?? '')
        .split('\n')
        .filter((l) => l)
        .map((l) => JSON.parse(l))
        .map((r) => [r.ok, r.reasons]);
    const refused = [false, ['step 2 cites notes, which is not in the evidence']];
    cases.push({
      name: `LITERAL: #243 a ## Steps proposal the gate refuses is logged, never proposed; the pitfall still applies — ${side}`,
      kind: 'json',
      expected: [['improved skill sk-c to v2'], 2, null, true, false, [refused]],
      actual: [
        got[i2.c4].events,
        x(i2.c4, 'sk-c').version ?? null,
        x(i2.c4, 'sk-c').proposal ?? null,
        (skillOf(got[i2.c4], 'sk-c') ?? '').includes('- [s1111aaaa#1] see [notes] first'),
        (skillOf(got[i2.c4], 'sk-c') ?? '').includes('2. Before you finish'),
        failed(i2.c4),
      ],
    });
    cases.push({
      name: `LITERAL: #243 auto unset: a refused step is not folded; the pitfall is proposed alone — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-c'], 1, 'improve', true, false, [refused]],
      actual: [
        got[i2.x9].events,
        x(i2.x9, 'sk-c').version ?? null,
        x(i2.x9, 'sk-c').proposal?.kind ?? null,
        (x(i2.x9, 'sk-c').proposal?.text ?? '').includes('- [s1111aaaa#1] see [notes] first'),
        (x(i2.x9, 'sk-c').proposal?.text ?? '').includes('2. Before you finish'),
        failed(i2.x9),
      ],
    });
    cases.push({
      name: `LITERAL: #243 auto unset: a folded different-steps line is gated against its own turn — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-w', 'waiting on a drafter to tune sk-w'], 'improve', true, true, []],
      actual: [
        got[i2.x10].events,
        x(i2.x10, 'sk-w').proposal?.kind ?? null,
        (x(i2.x10, 'sk-w').proposal?.text ?? '').includes('bantamkit-keywords: "k1,lexer,tokens"'),
        (x(i2.x10, 'sk-w').proposal?.text ?? '').includes('2. It also worked as Grep > Write > Grep [s3333aaaa#1].'),
        failed(i2.x10),
      ],
    });
    cases.push({
      name: `LITERAL: auto " Yes " / "1" / "TRUE": the pitfall applied as v2, the step proposed — ${side}`,
      kind: 'json',
      expected: [
        [['improved skill sk-c to v2', 'proposed a change to sk-c'], 2, 'steps'],
        [['improved skill sk-c to v2', 'proposed a change to sk-c'], 2, 'steps'],
        [['improved skill sk-c to v2', 'proposed a change to sk-c'], 2, 'steps'],
      ],
      actual: i2.on.map((i) => [got[i].events, x(i, 'sk-c').version ?? null, x(i, 'sk-c').proposal?.kind ?? null]),
    });
  }
  // #247: a proposed split, per side (a rule both runtimes lose together stays green above)
  const sp = {
    install: find('sp1: install sk-sp from six pieces'),
    proposed: find('split: three and three successes, each at its bar: a split proposed'),
    list: find('split: list shows the split'),
    handoff: find('split: approve with no drafter: the two-file hand-off'),
    approved: find('split: approve again: two skills, sk-sp removed'),
    undone: find('split: undo puts sk-sp back and removes the two'),
    again: find('split: undone is not offered again below the doubling'),
    failed: find('split: two successes and a failure in the second: nothing'),
    bar5: find('split: three successes under a bar of five: nothing'),
    sampled: find('split: approve through sampling: two skills in one call'),
    rejected: find('split: reject remembers the six'),
    ten: find('split: rejected at six, the clusters at ten: nothing'),
    twelve: find('split: rejected at six, the clusters at twelve: offered again'),
    collide: find('split: the second draft collides with the first: nothing split'),
    proposed7: find('sp7: proposed'),
    first: find('split: the other cluster first, its half backed out: every record as it was'),
    taken: find('split: auto unset, a correction takes the slot first: no split reported'),
    merged: find('merge: auto unset, a correction takes the slot first: no merge reported'),
  };
  const recs = (r) =>
    JSON.parse(r?.tree?.[PROPOSALS_REL] ?? '{"clusters":[]}').clusters.map((c) => [c.id, c.status, Object.hasOwn(c, 'draft')]);
  const names = (r) => Object.keys(r?.state?.skills ?? {}).sort();
  for (const [side, got] of [
    ['python', py],
    ['node', nd],
  ]) {
    const prop = got[sp.proposed].state?.skills?.['sk-sp']?.proposal ?? {};
    cases.push({
      name: `LITERAL: one skill over two clusters, each at its bar, is a split proposal only — ${side}`,
      kind: 'json',
      expected: [['proposed splitting sk-sp'], 'split', 'pending', ['c-sp', 'c-sq'], 6, 1, true],
      actual: [
        got[sp.proposed].events,
        prop.kind ?? null,
        prop.status ?? null,
        prop.into ?? null,
        prop.successes ?? null,
        got[sp.proposed].state?.skills?.['sk-sp']?.version ?? null,
        skillOf(got[sp.proposed], 'sk-sp') === skillOf(got[sp.install], 'sk-sp'),
      ],
    });
    cases.push({
      name: `LITERAL: below the bar no split is proposed [a failed piece, a bar of five] — ${side}`,
      kind: 'json',
      expected: [[], null, [], null],
      actual: [
        got[sp.failed].events,
        got[sp.failed].state?.skills?.['sk-sp']?.proposal ?? null,
        got[sp.bar5].events,
        got[sp.bar5].state?.skills?.['sk-sp']?.proposal ?? null,
      ],
    });
    cases.push({
      name: `LITERAL: approving a split installs two gated skills and removes the one split — ${side}`,
      kind: 'json',
      expected: [
        true,
        true,
        ['sk-sp'],
        'split skill sk-sp into sk-lexer and sk-grammar.\nundo: /mcp__bantamkit__skill_propose undo sk-sp',
        ['sk-grammar', 'sk-lexer'],
        null,
        ['sk-lexer', 'sk-grammar'],
        ['installed', 'installed'],
        ['sk-grammar', 'sk-lexer'],
      ],
      actual: [
        (got[sp.list].said ?? '').includes('- sk-sp: split it in two, drafted from clusters c-sp and c-sq (6 successes in the two clusters)'),
        (got[sp.handoff].said ?? '').includes('.bantamkit/skill-handoff/c-sq/SKILL.md'),
        names(got[sp.handoff]),
        got[sp.approved].said ?? null,
        names(got[sp.approved]),
        skillOf(got[sp.approved], 'sk-sp'),
        got[sp.approved].state?.removed?.['sk-sp']?.split?.names ?? null,
        JSON.parse(got[sp.approved].tree?.[PROPOSALS_REL] ?? '{"clusters":[]}').clusters.map((r) => r.status),
        names(got[sp.sampled]),
      ],
    });
    cases.push({
      name: `LITERAL: undoing a split restores the skill's bytes, removes the two, and is not re-offered — ${side}`,
      kind: 'json',
      expected: [['sk-sp'], true, 6, ['sk-grammar', 'sk-lexer'], ['installed', 'rejected'], []],
      actual: [
        names(got[sp.undone]),
        skillOf(got[sp.undone], 'sk-sp') === skillOf(got[sp.install], 'sk-sp'),
        got[sp.undone].state?.skills?.['sk-sp']?.split_rejected_at ?? null,
        Object.keys(got[sp.undone].state?.removed ?? {}).sort(),
        JSON.parse(got[sp.undone].tree?.[PROPOSALS_REL] ?? '{"clusters":[]}').clusters.map((r) => r.status),
        got[sp.again].events,
      ],
    });
    cases.push({
      name: `LITERAL: a rejected split comes back only when the clusters double [10, 12]; a failed half splits nothing — ${side}`,
      kind: 'json',
      expected: [6, [], ['proposed splitting sk-sp'], ['sk-sp'], true],
      actual: [
        got[sp.rejected].state?.skills?.['sk-sp']?.split_rejected_at ?? null,
        got[sp.ten].events,
        got[sp.twelve].events,
        names(got[sp.collide]),
        (got[sp.collide].said ?? '').startsWith('The SKILL.md for cluster c-sq did not pass the gate'),
      ],
    });
    cases.push({
      name: `LITERAL: a split backed out after the other cluster's half installed leaves every record as it was — ${side}`,
      kind: 'json',
      expected: [
        ['proposed splitting sk-sp'],
        ['c-aa', 'c-sp'],
        true,
        ['sk-sp'],
        [
          ['c-sp', 'installed', false],
          ['c-aa', 'pending', true],
        ],
        'split',
      ],
      actual: [
        got[sp.proposed7].events,
        got[sp.proposed7].state?.skills?.['sk-sp']?.proposal?.into ?? null,
        (got[sp.first].said ?? '').startsWith('The SKILL.md for cluster c-sp did not pass the gate'),
        names(got[sp.first]),
        recs(got[sp.first]),
        got[sp.first].state?.skills?.['sk-sp']?.proposal?.kind ?? null,
      ],
    });
    cases.push({
      name: `LITERAL: a split or merge whose slot a same-run proposal took is neither stored nor reported — ${side}`,
      kind: 'json',
      expected: [['proposed a change to sk-sp'], 'improve', ['proposed a change to sk-ma'], 'improve', null],
      actual: [
        got[sp.taken].events,
        got[sp.taken].state?.skills?.['sk-sp']?.proposal?.kind ?? null,
        got[sp.merged].events,
        got[sp.merged].state?.skills?.['sk-ma']?.proposal?.kind ?? null,
        got[sp.merged].state?.skills?.['sk-mb']?.proposal?.kind ?? null,
      ],
    });
  }
  // J94-1 (#316 G6 prep): the user paths no case above reaches, and the inputs the runtimes
  // disagreed on, pinned per side; the owner ruled them 2026-11-29 (J94-2, lib/skill_j94.mjs).
  const j94 = await (await import('../lib/skill_j94.mjs')).j94Suite(ctx, 'skill-improve');
  cases.push(...j94.cases);
  return { cases, notes: [j94.note] };
}
