/**
 * The sentences of ex-workflow that name one of its functions or fields reach the caller under the
 * names of the tools (`TOOL_WORDS` in `engine.ts`). The samples are ex-workflow's own sentences.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { workflowChange } from '../dist/workflow/change.js';
import { workflowComplete } from '../dist/workflow/complete.js';
import { workflowDraft } from '../dist/workflow/draft.js';
import { TOOL_WORDS, toToolWords } from '../dist/workflow/engine.js';
import { workflowNext } from '../dist/workflow/next.js';

const SAMPLES = [
  'agent "x" was released from "A"; drop its late handoff; if it was started again, name it with the ceremony assign or give the run of its brief in handoff.run',
  '"A" has not answered brought_nothing; pass the list with the ceremony "feedback"; [] when there is nothing',
  'lesson L1 of "A" (x) is not answered; adopt or dismiss it with the ceremony "answer"',
  'brought_nothing N1 of "A" (x) is not answered; answer done, unit or no, and why, with the ceremony "answer"',
  'check "t" has not run on tree x; run "npm t" and record it with the ceremony "check"',
  'no check "t"; the job has: (none); add it to job.checks with the ceremony open or update',
  'row "R1" is at 1 of 2; the text and the total change with the ceremony update',
  'this workflow already has a job; use one state per job; add units with the ceremony add',
  'no job is open; run the ceremony "open" first',
  'not reviewed: "A"; run the ceremony "review" to open their review',
  'the temp path "/w/a" of "A" is neither removed nor kept; delete "/w/a" or keep it with a reason, and report it with the ceremony cleanup',
  'answer answers nothing; name a lesson or a brought_nothing entry',
  'answer.adopt must be [{ id, suggestedChange? }] and dismiss a string[]',
  'item "A" is todo, not in_progress; only dispatched items can be completed; call next() first',
  'item "A" is todo, not in_progress; start it with next() first',
  'item "A" has no role assigned; dispatch it with next() or set item.role',
  'item "A" is a task, not a question; name an open question; other work is finished with complete()',
  'item "A" is in progress and cannot be dropped; complete it, or release it with releaseItem, so that its run is recorded; then drop it',
  'item "Z" does not exist; add it with addItem first; known items: A',
  'lesson item must be an item id; name an item with addItem first',
  'item "A" already exists; use editItem to change it, or pick a new id',
  'item "A" is assigned to unknown role "x"; editItem with an existing role id',
  'editItem("A") changes nothing; pass at least one field with a different value',
  'run "A#1" has not ended; complete or release its item first',
  'there is no run "A#9"; name one of the runs that report() lists, such as A#1',
  'free disk is 1 bytes; at least 2 are needed; delete what report().workspace.remove lists, or free space another way',
  'accounting for "A" records 0 tokens; pass the host\'s usage figures, or set estimate: true (CLI --estimate) to record a placeholder and correct it later with correctAccounting / exwf account',
  'A must pass t, and the call does not say on which tree; pass the hash of the tree: drive({ tree })',
  'a heavy unit needs the fact freeMemoryBytes, which was not measured; measure it and pass drive({ freeMemoryBytes })',
  'a heavy unit needs the fact idleCpuPercent, which was not measured; measure it and pass drive({ idleCpuPercent })',
  'a heavy unit needs freeMemoryBytes of at least 2, measured 1',
  'a heavy unit needs idleCpuPercent of at least 2, measured 1',
  'free disk is not known; at least 2 bytes are needed; measure it and pass it as freeDiskBytes',
  'importDrive input.runs[0].at must be an ISO 8601 date',
  'job "j" cannot close: undecided: p1; decide them first',
  'item "A" cannot be dropped: open item(s) B depend on it; say in dependents what happens to them, for all or per item id: "release"',
  'row "R1" is at 1 of 2 and no item closes it; name an item that closes it, or measure again',
  'item "G".dependsOn refers to unknown item(s) Z; add those items first or remove the reference',
  '"A" is done, so its dependencies cannot change; leave depends_on out, or add the work as a new unit',
  'job "j" cannot be cancelled while units run: A, B; stop their workers and release them (ceremony release), then cancel',
  'the job would hold 21 working agreements; the limit is 20; retire or replace one, or raise maxAgreements before the job is opened',
  'Hand off each finding as a follow-up whose affects names the unit it was found in',
  'finding "F" names no unit of "R"; set its affects to one or more of: A',
  'the approval is refused: x; give the review a role with the capability review that worked on none of its units; register one if there is none',
  'unit "B" could never start: it depends on A, which was dropped; take the dropped item out of dependsOn, or add its work again as a new unit',
  'a cumulative reading needs an agent_id; name the agent, or give this run\'s own figures with scope segment',
  'a duration without tokens; give tokensIn and tokensOut too',
  'an unknown split with output tokens; put the whole total in tokensIn',
  'the job\'s repository "/r"; declare a folder of its own, or give job.repo as an absolute path',
  'check input does not say; pass e.g. { "check": "lint", "tree": "<hash>", "passed": true }',
  'feedback input.item must be a text; correct the input of the ceremony "feedback"',
  'pass e.g. { "item": "A", "lessons": [], "brought_nothing": ["x"] }',
  'pass e.g. { "adopt": ["L1"], "brought_nothing": [] }',
  'Report lessons and brought_nothing (checks, rules or steps that were of no use)',
  'feedback answers nothing; pass lessons, brought_nothing or both',
  'no brought_nothing entry "N9"',
  'accounting.tokensIn must be a non-negative number; measure tokensIn from the host\'s usage report',
  'drive config.claims.heavySlots must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.claims.lightSlots must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.claims.minFreeMemoryBytes must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.claims.minIdleCpuPercent must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.claims.maxWaitMs must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.usage.overEstimate must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.workspace.minFreeDiskBytes must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.review.everyMerges must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.review.everyMs must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'drive config.concurrency must be a number above 0; pass e.g. { "concurrency": 4, "maxAgreements": 20 }; every key may be left out',
  'open input.units[0].item.title must be a text that is not empty; correct the input of the ceremony "open"',
  'open input.units[0].unit.estimate.durationMs must be a number above 0; open input.units[0].item.dependsOn must be a list',
  'open input.budget.wallclockMs must be a number above 0',
  ...['add', 'update', 'agree', 'release', 'drop', 'close', 'assign', 'usage', 'cleanup', 'check', 'measure', 'feedback', 'answer', 'review'].map(
    (c) =>
      `${c} input has the unknown key "x"; known keys: item; correct the input of the ceremony "${c}"; ` +
      ['item', 'brought_nothing', 'tokensIn', 'tokensOut', 'durationMs', 'waitedMs', 'toolUses']
        .map((f) => `${c} input.${f} must be a text; accounting.${f}; measure ${f} from the host`)
        .join('; '),
  ),
];

/** Names that only ex-workflow has. */
const THEIRS =
  /ceremony|drive\(\{|exwf|brought_nothing|tokens(In|Out)\b|durationMs|releaseItem|addItem|editItem|complete\(\)|next\(\)|report\(\)|dependsOn|\baffects\b|maxAgreements|in dependents|freeMemoryBytes|idleCpuPercent|freeDiskBytes|importDrive|job\.repo|item\.role|claims\.|wallclockMs|open input|\]\.(item|unit)\.|"tree"|args\.item\b|(add|update|usage|feedback|answer|check) input/;

test('every entry of the list is used by a sentence of ex-workflow', () => {
  const unused = TOOL_WORDS.filter(([theirs], at) =>
    SAMPLES.every((s) => TOOL_WORDS.slice(0, at).reduce((out, [a, b]) => out.split(a).join(b), s).includes(theirs) === false),
  ).map(([theirs]) => theirs);
  assert.deepEqual(unused, []);
});

test('no name of ex-workflow is left in any of them', () => {
  for (const sample of SAMPLES) assert.doesNotMatch(toToolWords(sample), THEIRS, sample);
});

test('the text of a unit beside them stays', () => {
  const quoted = 'lesson L1 of "A" (use durationMs for the item input) is not answered';
  assert.equal(toToolWords(quoted), quoted);
});

const free = { freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 };
const measure = (_config, { now }) => ({ facts: { now, ...free }, missing: [] });
const cleaner = { cleanUp: () => ({ results: [], removed: [], kept: [], waiting: [] }), sweepTrash: () => true };

function open(t, units) {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-workflow-words-')));
  const before = process.cwd();
  process.chdir(repo);
  t.after(() => {
    process.chdir(before);
    rmSync(repo, { recursive: true, force: true });
  });
  const out = workflowDraft(
    { job: { id: 'words', goal: 'g' }, units, write: true },
    { totalMemoryBytes: 16e9, platform: 'linux' },
    measure,
  );
  assert.equal(out.result, 'written', JSON.stringify(out));
  return '.workflow/jobs/words.json';
}
const change = (state, op, args) => workflowChange({ state, op, args }, measure);
const start = (state, ...units) => {
  const out = workflowNext({ state, units }, measure, cleaner);
  assert.equal(out.result, 'started', JSON.stringify(out));
  return out;
};
const finish = (state, unit, lessons) =>
  workflowComplete(
    {
      state,
      unit,
      verdict: 'done',
      handoff: { notes: 'n', ...(lessons === undefined ? {} : { lessons }) },
      usage: { model: 'm', basis: 'actual', tokens: 1 },
    },
    measure,
    cleaner,
  );

test('close over an open lesson names the op lessons, and says each fix once', (t) => {
  const state = open(t, [{ id: 'A', title: 'a' }, { id: 'B', title: 'b' }]);
  start(state, 'A', 'B');
  assert.equal(finish(state, 'A', [{ text: 'smaller units', scope: 'skill' }]).result, 'recorded');
  assert.equal(finish(state, 'B').result, 'recorded');
  const { reason } = change(state, 'close');
  assert.match(reason, /adopt or dismiss it with workflow_change op lessons/);
  assert.match(reason, /"B" has not answered lessons/);
  assert.equal(reason.split('pass the list with workflow_change op feedback').length, 2, reason);
  assert.doesNotMatch(reason, THEIRS);
});

test('refusals of the live tools carry the names of the tools', (t) => {
  const state = open(t, [
    { id: 'A', title: 'a' },
    { id: 'R', title: 'review', depends_on: ['A'], reviews: ['A'] },
  ]);
  start(state, 'A');
  const said = (out) => {
    assert.equal(out.result, 'error', JSON.stringify(out));
    assert.doesNotMatch(out.reason, THEIRS);
    return out.reason;
  };
  assert.match(said(change(state, 'drop', { unit: 'A', reason: 'x', waiting: 'drop' })), /workflow_change op release/);
  assert.match(said(change(state, 'answer', { question: 'A', text: 'x', by: 'Sam' })), /workflow_complete/);
  assert.match(said(change(state, 'release', { unit: 'Z', reason: 'x' })), /workflow_change op add/);
  assert.match(said(change(state, 'add', { units: [{ id: 'A', title: 'again' }] })), /workflow_change op update/);
  finish(state, 'A', []);
  const brief = start(state, 'R').briefs[0].text;
  assert.match(brief, /whose depends_on names the unit/);
  assert.doesNotMatch(brief, /brought_nothing|\baffects\b/);
});

test('a refused draft names the fields of the tools', () => {
  const refused = (job, units, config) =>
    workflowDraft(
      { job: { id: 'words', goal: 'g', ...job }, units, config },
      { totalMemoryBytes: 16e9, platform: 'linux' },
      measure,
    ).refused.join(' ');
  const unit = [{ id: 'A', title: 'a' }];
  assert.match(refused({}, unit, { min_idle_cpu_percent: 0 }), /config\.min_idle_cpu_percent must be/);
  assert.match(refused({}, [{ id: 'A', title: '' }]), /draft units\[0\]\.title must be/);
  for (const text of [
    refused({}, unit, { heavy_slots: 0 }),
    refused({ budget: { duration_ms: -1 } }, unit),
    refused({}, [{ id: 'A', title: 'a', estimate: { duration_ms: -1 } }]),
  ])
    assert.doesNotMatch(text, THEIRS);
});
