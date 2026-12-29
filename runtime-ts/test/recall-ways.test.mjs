/**
 * The three ways a `memory_recall` request takes, and how each gets out of trouble: a query that
 * is exactly a fact's name opens that fact and scores nothing; any other query is scored; `file`
 * reads the touch graph and scores nothing. The caller picks the way, nothing guesses it.
 *
 * Mirrored by `tests/python/test_recall_ways.py`.
 *
 * WHICH WAY RAN IS COUNTED AT THE FILE SYSTEM, not on the product's methods: a scoring walk reads
 * the saved-queries file of every layer it scores (the bed gives each layer one, without an entry),
 * the graph way reads the graph file, and a fact is opened by its path.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { Memory } from '../dist/memory/component.js';
import { sidecarPath, writeEntries } from '../dist/memory/queries.js';
import { MemoryValidationError } from '../dist/memory/store.js';
import { FILE_NOT_IN_REPO } from '../dist/touch/recallfile.js';

// ---------------------------------------------------------------------------------- the counter

let opened = null;
for (const name of ['readFileSync', 'openSync']) {
  const real = fs[name];
  fs[name] = function (file, ...rest) {
    if (opened !== null && typeof file !== 'number') opened.push(String(file).split(path.sep).join('/'));
    return real.call(this, file, ...rest);
  };
}
syncBuiltinESMExports();

/** `[answer, {scored, graph, facts}]`: layers scored, whether the graph file was asked for, fact files opened. */
function counted(run) {
  opened = [];
  let answer;
  let seen;
  try {
    answer = run();
  } finally {
    seen = opened;
    opened = null;
  }
  const facts = seen.map((p) => /\/(?:facts|archive|native)\/([^/]+)\.md$/.exec(p)?.[1]).filter(Boolean);
  return [answer, {
    scored: new Set(seen.filter((p) => /\/\.bantamkit\/queries\/[0-9a-f]{16}\.json$/.test(p))).size,
    graph: seen.some((p) => p.includes('/.bantamkit/graph/')),
    facts: [...new Set(facts)].sort(),
  }];
}

// -------------------------------------------------------------------------------------- the bed

const startCwd = process.cwd();
const beds = [];
after(() => {
  process.chdir(startCwd);
  for (const dir of beds) fs.rmSync(dir, { recursive: true, force: true });
});

const factText = (name, description, body) =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-08-01'\n` +
  `last_recalled: null\nlinks: []\nkeywords: [k-${name}]\n---\n\n${body}\n`;

function put(dir, name, description, body) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), factText(name, description, body));
}

/** An outside writer that replaces the file, as an editor does: a new file renamed over the old one. */
function replace(file, text) {
  fs.writeFileSync(`${file}.new`, text);
  fs.renameSync(`${file}.new`, file);
}

const git = (top, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-C', top, ...args], {
    stdio: 'pipe',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
  });

/** A git project with three layers (project, profile, native), one archived fact, and its own HOME and index. */
function bed() {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bk-recall-ways-')));
  beds.push(tmp);
  const home = path.join(tmp, 'home');
  const top = path.join(tmp, 'repo');
  const index = path.join(tmp, 'index');
  const native = path.join(tmp, 'native');
  fs.mkdirSync(path.join(top, 'src', 'app'), { recursive: true });
  fs.writeFileSync(path.join(top, 'src', 'app', 'main.ts'), 'x\n');
  git(top, 'init', '-q');
  git(top, 'add', 'src');
  git(top, 'commit', '-qm', 'the first commit');
  const store = path.join(top, '.bantamkit', 'memory');
  const facts = path.join(store, 'facts');
  const profileFacts = path.join(home, '.bantamkit', 'memory', 'facts');
  put(facts, 'deploy-command', 'how we deploy to prod', 'make ship-prod');
  put(facts, 'release-notes', 'about src/app/main.ts and the release', 'write them first');
  put(facts, 'shared-name', 'the project copy', 'from the project');
  put(path.join(store, 'archive'), 'old-runbook', 'the runbook we retired', 'turn it off');
  put(profileFacts, 'shared-name', 'the profile copy', 'from the profile');
  put(profileFacts, 'editor-habit', 'tabs over spaces', 'always tabs');
  put(native, 'native-hint', 'a hint the host kept', 'from the host');
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.BANTAMKIT_INDEX_DIR = index;
  process.chdir(top);
  const open = () => Memory.layered(top, { native, today: () => '2026-08-23', now: () => '2026-08-23T00:00:00Z' });
  const mem = open();
  const sidecars = mem.layerStores().map(([, layer]) => sidecarPath(home, layer.root));
  fs.mkdirSync(path.dirname(sidecars[0]), { recursive: true });
  for (const file of sidecars) fs.writeFileSync(file, '{}');
  ask(mem, 'warm the indexes');
  return { tmp, home, top, index, native, store, facts, profileFacts, sidecars, open, mem };
}

/** `recallOutcome` as the hook asks it: nothing is stamped, so no call changes a later one. */
const ask = (mem, query, archived = false) => mem.recallOutcome(query, null, 0.0, false, archived);

const DEPLOY = '[project] [deploy-command] (project) how we deploy to prod\nmake ship-prod';
const NOTES = '[project] [release-notes] (project) about src/app/main.ts and the release\nwrite them first';
const SHARED = '[project] [shared-name] (project) the project copy\nfrom the project';
const HABIT = '[profile] [editor-habit] (project) tabs over spaces\nalways tabs';
const HINT = '[native] [native-hint] (project) a hint the host kept\nfrom the host';
const RUNBOOK = '[project] [archived] [old-runbook] (project) the runbook we retired\nturn it off';
const NOTHING = 'no memories matched. Try different words, or proceed without.';
const missed = (name, rest) => `no fact named '${name}' in any layer bound here; matching by words instead:\n\n${rest}`;
/** The history line and the facts under it, without the line's commit hash. */
const fileReply = (reply) => reply.replace(/last commit [0-9a-f]{7}/, 'last commit *');
const LINKED = `[file] main.ts — last touched never; last commit * the first commit\n\n${NOTES}`;
const UNLINKED = '[file] main.ts — last touched never; last commit * the first commit\n\nNo memory is linked to main.ts.';

// ----------------------------------------------------------------------- which way a request takes

test('a name opens its own fact and scores nothing', () => {
  const b = bed();
  const [out, seen] = counted(() => ask(b.mem, 'deploy-command'));
  assert.deepEqual([out.reply, out.lookup, out.reached], [DEPLOY, 'hit', 1]);
  assert.deepEqual(seen, { scored: 0, graph: false, facts: ['deploy-command'] });
});

test('a query is scored in every layer and reads no graph', () => {
  const b = bed();
  const [out, seen] = counted(() => ask(b.mem, 'deploy prod'));
  assert.deepEqual([out.reply, out.lookup, out.reached], [DEPLOY, null, 3]);
  assert.deepEqual(seen, { scored: 3, graph: false, facts: ['deploy-command'] });
});

test('file reads the graph and scores nothing, whatever query comes with it', () => {
  const b = bed();
  for (const query of [null, 'deploy prod', 'deploy-command']) {
    const [out, seen] = counted(() => b.mem.recallFile('app/main.ts', null, query));
    const ignored = query === null ? '' : '\n(query ignored: file was given)';
    assert.equal(fileReply(out.reply), LINKED.replace('commit\n\n', `commit${ignored}\n\n`), String(query));
    assert.deepEqual(seen, { scored: 0, graph: true, facts: ['release-notes'] }, String(query));
  }
});

test('the usage ledger is told a named fact was read, a scored one was hit, and nothing of a file', () => {
  const b = bed();
  const ledger = () => {
    const dir = path.join(b.home, '.bantamkit', 'usage');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
      .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
      .map((line) => JSON.parse(line)).map((e) => [e.fact, e.kind]);
  };
  b.mem.recallFile('app/main.ts');
  assert.deepEqual(ledger(), []);
  b.mem.recall('deploy-command');
  b.mem.recall('deploy prod');
  assert.deepEqual(ledger(), [['deploy-command', 'body_read'], ['deploy-command', 'recall_hit']]);
});

// ----------------------------------------------------------------------------------- the way out

/** Every file under the index directory, overwritten with bytes no layout reads. */
function damage(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    fs.writeFileSync(path.join(entry.parentPath, entry.name), '{"not": an index');
    n += 1;
  }
  assert.ok(n > 0, 'there was no index to damage');
}

for (const [what, spoil] of [
  ['a damaged index', (b) => damage(b.index)],
  ['no index', (b) => fs.rmSync(b.index, { recursive: true })],
]) {
  test(`${what}: a name and a query answer what they answered before`, () => {
    for (const [query, reply] of [['deploy-command', DEPLOY], ['editor-habit', HABIT], ['deploy prod', DEPLOY], ['zzz', NOTHING]]) {
      const b = bed();
      spoil(b);
      assert.equal(ask(b.open(), query).reply, reply, query);
    }
  });
}

test('a damaged index under file: the facts linked are those of the files', () => {
  const b = bed();
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply), LINKED);
  damage(b.index);
  assert.equal(fileReply(b.open().recallFile('main.ts').reply), LINKED);
});

test('no index under file: the facts linked are those of the files', () => {
  const b = bed();
  fs.rmSync(b.index, { recursive: true });
  assert.equal(fileReply(b.open().recallFile('main.ts').reply), LINKED);
});

test('no graph: a damaged one is built again, one that cannot be written links nothing', () => {
  const b = bed();
  const graphs = path.join(b.home, '.bantamkit', 'graph');
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply), LINKED);
  for (const f of fs.readdirSync(graphs)) fs.writeFileSync(path.join(graphs, f), 'not a graph');
  assert.equal(fileReply(b.open().recallFile('main.ts').reply), LINKED);
  fs.rmSync(graphs, { recursive: true });
  fs.writeFileSync(graphs, 'a file where the directory goes');
  assert.equal(fileReply(b.open().recallFile('main.ts').reply), UNLINKED);
});

test('file outside a repository says so and scores nothing', () => {
  const b = bed();
  process.chdir(b.tmp);
  const [out, seen] = counted(() => b.mem.recallFile('main.ts'));
  assert.equal(out.reply, FILE_NOT_IN_REPO);
  assert.deepEqual(seen, { scored: 0, graph: false, facts: [] });
});

// platform-checked: root reads through any mode, and Windows has none.
const sealed = process.platform === 'win32' || process.getuid?.() === 0;

test('a name whose only holder is an unreadable layer is a miss, then words', { skip: sealed }, () => {
  const b = bed();
  fs.chmodSync(b.profileFacts, 0o000);
  try {
    const out = ask(b.open(), 'editor-habit');
    assert.deepEqual([out.lookup, out.unreadable], ['miss', 1]);
    assert.equal(out.reply, missed('editor-habit', ask(b.open(), 'editor habit').reply));
    assert.equal(ask(b.open(), 'deploy-command').reply, DEPLOY, 'a layer above it still answers by name');
  } finally {
    fs.chmodSync(b.profileFacts, 0o700);
  }
});

test('an unreadable project layer fails a name and a query, and links nothing under file', { skip: sealed }, () => {
  const b = bed();
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply), LINKED);
  fs.chmodSync(b.facts, 0o000);
  try {
    assert.throws(() => b.open(), (e) => e instanceof MemoryValidationError, 'a memory is not even bound');
    // one bound before the layer closed
    for (const query of ['deploy-command', 'deploy prod']) {
      assert.throws(() => ask(b.mem, query), (e) => e instanceof MemoryValidationError, query);
    }
    assert.equal(fileReply(b.mem.recallFile('main.ts').reply), UNLINKED);
  } finally {
    fs.chmodSync(b.facts, 0o700);
  }
});

// ------------------------------------------------------------------------------------ near misses

test('only the whole query is exact: anything near a name is scored', () => {
  const b = bed();
  for (const [query, lookup, reply] of [
    ['Deploy-Command', null, DEPLOY],
    ['deploy -command', null, DEPLOY],
    ['deploy command', null, DEPLOY],
    ['deploy-comm', 'miss', missed('deploy-comm', DEPLOY)],
    ['deploy-command release-notes', null, `${DEPLOY}\n\n${NOTES}`],
  ]) {
    const [out, seen] = counted(() => ask(b.mem, query));
    assert.deepEqual([out.reply, out.lookup], [reply, lookup], query);
    assert.equal(seen.scored, 3, query);
  }
  assert.equal(ask(b.mem, ' deploy-command\n').lookup, 'hit', 'blanks around the name are not part of it');
});

// ----------------------------------------------------------------------------------------- layers

test('by name: the first layer that holds it, a native fact too, never an archived one', () => {
  const b = bed();
  const [shared, first] = counted(() => ask(b.mem, 'shared-name'));
  assert.deepEqual([shared.reply, shared.reached, first.scored], [SHARED, 1, 0]);
  const [hint, third] = counted(() => ask(b.mem, 'native-hint'));
  assert.deepEqual([hint.reply, hint.reached, hint.lookup, third.scored], [HINT, 3, 'hit', 0]);
  const [gone, scored] = counted(() => ask(b.mem, 'old-runbook'));
  assert.deepEqual([gone.reply, gone.lookup, scored.scored], [missed('old-runbook', NOTHING), 'miss', 3]);
  assert.equal(ask(b.mem, 'old-runbook', true).reply, missed('old-runbook', RUNBOOK));
});

// ------------------------------------------------------------------- an edit between two requests

for (const [how, write] of [['replaced', replace], ['written in place', (f, t) => fs.writeFileSync(f, t)]]) {
  test(`a fact ${how} between two requests by name is read as it is now`, () => {
    const b = bed();
    const file = path.join(b.facts, 'deploy-command.md');
    assert.equal(ask(b.mem, 'deploy-command').reply, DEPLOY);
    write(file, factText('deploy-command', 'how we deploy to prod', 'make ship-it-now'));
    assert.equal(ask(b.mem, 'deploy-command').reply, DEPLOY.replace('make ship-prod', 'make ship-it-now'));
    write(file, factText('rollout-command', 'how we deploy to prod', 'renamed'));
    assert.equal(ask(b.mem, 'deploy-command').lookup, 'miss');
  });
}

test('saved queries that appear, change and go between two queries count at once', () => {
  const b = bed();
  const [file] = b.sidecars;
  fs.rmSync(file);
  assert.equal(ask(b.mem, 'quokka').reply, NOTHING);
  writeEntries(file, new Map([['deploy-command', [['where is the quokka'], '']]]));
  assert.equal(ask(b.mem, 'quokka').reply, DEPLOY);
  writeEntries(file, new Map([['deploy-command', null], ['release-notes', [['where is the quokka'], '']]]));
  assert.equal(ask(b.mem, 'quokka').reply, NOTES);
  fs.rmSync(file);
  assert.equal(ask(b.mem, 'quokka').reply, NOTHING);
});

test('a fact replaced, then one added, between two queries is scored as it is now', () => {
  const b = bed();
  assert.equal(ask(b.mem, 'quokka').reply, NOTHING);
  replace(path.join(b.facts, 'deploy-command.md'), factText('deploy-command', 'the quokka deploy', 'make ship-prod'));
  const changed = '[project] [deploy-command] (project) the quokka deploy\nmake ship-prod';
  assert.equal(ask(b.mem, 'quokka').reply, changed);
  put(b.facts, 'quokka-care', 'feeding a quokka', 'leaves');
  assert.equal(ask(b.mem, 'quokka').reply, `[project] [quokka-care] (project) feeding a quokka\nleaves\n\n${changed}`);
});

test('a fact replaced between two requests by file is linked as it is now', () => {
  const b = bed();
  const file = path.join(b.facts, 'release-notes.md');
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply), LINKED);
  replace(file, factText('release-notes', 'about the release', 'write them first'));
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply), UNLINKED);
  replace(file, factText('release-notes', 'about src/app/main.ts, again', 'write them last'));
  assert.equal(fileReply(b.mem.recallFile('main.ts').reply),
    LINKED.replace('about src/app/main.ts and the release\nwrite them first', 'about src/app/main.ts, again\nwrite them last'));
});
