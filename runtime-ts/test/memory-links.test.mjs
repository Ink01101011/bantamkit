/**
 * Where a memory store writes when a folder or a file of it is a link, and what an
 * archived copy is called (`docs/memory.md`, *Links in a store*). The Python half is
 * `runtime-py/tests/test_memory_links.py`, test for test.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Memory } from '../dist/memory/component.js';
import { dream } from '../dist/memory/dream.js';
import { MemoryStore, MemoryValidationError } from '../dist/memory/store.js';

const bed = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-links-')));
const today = () => '2026-08-21';
const store = (root, budget = 24000) => new MemoryStore(root, { indexBudget: budget, today, create: false });
const link = (target, path) => symlinkSync(target, path, 'junction');
const outOfProject = (e) =>
  e instanceof MemoryValidationError && /^memory store is read only: .* leads out of its project, to .*; if that folder is yours, name it itself with --store or BANTAMKIT_MEMORY_DIR, else replace the link with a folder$/.test(e.message);
const outOfStore = (e) =>
  e instanceof MemoryValidationError && /^memory store is read only: .* leads out of the store, to .*, so nothing was written; replace the link with a folder$/.test(e.message);

function withHome(home, fn) {
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    return fn();
  } finally {
    process.env.HOME = saved.HOME;
    if (saved.USERPROFILE === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = saved.USERPROFILE;
  }
}

/** A store of three facts, with no `archive/`, at `root`. */
function seeded(root) {
  mkdirSync(join(root, 'facts'), { recursive: true });
  for (const name of ['one', 'two', 'three']) {
    writeFileSync(join(root, 'facts', `${name}.md`), `---\nname: ${name}\ndescription: the ${name} fact\ntype: project\ncreated: "2026-01-0${name.length}"\n---\n${name} body\n`);
  }
  return root;
}

test('no write of a store goes through an archive that leads out of it', () => {
  const root = bed();
  const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
  const out = join(root, 'out');
  mkdirSync(out);
  writeFileSync(join(out, 'one.md'), 'theirs');
  link(out, join(mem, 'archive'));
  const s = store(mem, 60);
  for (const write of [() => s.compact(), () => s.archive('one'), () => s.restore('one'), () => s.save('project', 'four', 'a fourth', 'b')]) {
    assert.throws(write, outOfStore);
  }
  const old = { ...s.readFact(join(mem, 'facts', 'one.md')), last_recalled: '2026-02-02' };
  assert.equal(s.repair(old, { keywordsCopy: () => null, append: () => assert.fail('nothing was repaired') }, today()), false);
  assert.deepEqual(readdirSync(out), ['one.md']);
  assert.equal(readFileSync(join(out, 'one.md'), 'utf8'), 'theirs');
  assert.deepEqual(readdirSync(join(mem, 'facts')).sort(), ['one.md', 'three.md', 'two.md']);
  assert.equal(existsSync(join(mem, 'index.md')), false);
});

for (const part of ['.bantamkit', 'memory', 'facts']) {
  test(`a project's ${part} that leads out of the project is read and not written`, () => {
    const root = bed();
    const out = join(root, 'out');
    const project = join(root, 'p');
    const mem = join(project, '.bantamkit', 'memory');
    if (part === '.bantamkit') {
      seeded(join(out, 'memory'));
      mkdirSync(project);
      link(out, join(project, '.bantamkit'));
    } else if (part === 'memory') {
      seeded(out);
      mkdirSync(join(project, '.bantamkit'), { recursive: true });
      link(out, mem);
    } else {
      seeded(out);
      mkdirSync(mem, { recursive: true });
      link(join(out, 'facts'), join(mem, 'facts'));
    }
    const s = store(mem);
    assert.match(new Memory(mem, { today }).recall('the one fact'), /one body/);
    assert.throws(() => s.save('project', 'four', 'a fourth', 'b'), part === 'facts' ? outOfStore : outOfProject);
    assert.throws(() => s.compact(), MemoryValidationError);
    assert.deepEqual(readdirSync(join(mem, 'facts')).sort(), ['one.md', 'three.md', 'two.md']);
  });
}

test('no folder is made where a project\'s store leads', () => {
  const root = bed();
  mkdirSync(join(root, 'out'));
  mkdirSync(join(root, 'p', '.bantamkit'), { recursive: true });
  link(join(root, 'out'), join(root, 'p', '.bantamkit', 'memory'));
  const s = new MemoryStore(join(root, 'p', '.bantamkit', 'memory'), { today });
  assert.throws(() => s.save('project', 'four', 'a fourth', 'b'), outOfProject);
  assert.deepEqual(readdirSync(join(root, 'out')), []);
});

test('a link that stays inside the project is written through', () => {
  const root = bed();
  const project = join(root, 'p');
  seeded(join(project, 'notes'));
  mkdirSync(join(project, '.bantamkit'));
  link(join(project, 'notes'), join(project, '.bantamkit', 'memory'));
  store(join(project, '.bantamkit', 'memory')).save('project', 'four', 'a fourth', 'b');
  assert.ok(existsSync(join(project, 'notes', 'facts', 'four.md')));
});

test('an archive that is a link inside the store is written through', () => {
  const root = seeded(join(bed(), 'p', '.bantamkit', 'memory'));
  mkdirSync(join(root, 'kept'));
  link(join(root, 'kept'), join(root, 'archive'));
  store(root).archive('one');
  assert.deepEqual(readdirSync(join(root, 'kept')), ['one.md']);
});

test('a folder beside the project whose name starts the same is outside it', () => {
  const root = bed();
  seeded(join(root, 'p-other'));
  mkdirSync(join(root, 'p', '.bantamkit'), { recursive: true });
  link(join(root, 'p-other'), join(root, 'p', '.bantamkit', 'memory'));
  assert.throws(() => store(join(root, 'p', '.bantamkit', 'memory')).save('project', 'four', 'a fourth', 'b'), outOfProject);
});

test('the links of the home folder and of a store the user names are the user\'s own', () => {
  const root = bed();
  const home = join(root, 'home');
  seeded(join(root, 'dot', 'memory'));
  mkdirSync(join(root, 'dot', 'arch'));
  mkdirSync(join(home, '.bantamkit'), { recursive: true });
  link(join(root, 'dot', 'arch'), join(root, 'dot', 'memory', 'archive'));
  link(join(root, 'dot', 'memory'), join(home, '.bantamkit', 'memory'));
  withHome(home, () => {
    const s = store(join(home, '.bantamkit', 'memory'));
    s.save('user', 'four', 'a fourth', 'b');
    s.archive('one');
  });
  assert.ok(existsSync(join(root, 'dot', 'memory', 'facts', 'four.md')));
  assert.deepEqual(readdirSync(join(root, 'dot', 'arch')), ['one.md']);

  seeded(join(root, 'mine'));
  link(join(root, 'mine'), join(root, 'named'));
  store(join(root, 'named')).archive('one');
  assert.deepEqual(readdirSync(join(root, 'mine', 'archive')), ['one.md']);
});

test('dream writes neither store when one of them leads out', () => {
  const root = bed();
  const profile = seeded(join(root, 'profile'));
  seeded(join(root, 'out'));
  mkdirSync(join(root, 'p', '.bantamkit'), { recursive: true });
  link(join(root, 'out'), join(root, 'p', '.bantamkit', 'memory'));
  assert.throws(() => dream(store(join(root, 'p', '.bantamkit', 'memory')), store(profile), false), outOfProject);
  assert.deepEqual(readdirSync(join(profile, 'facts')).sort(), ['one.md', 'three.md', 'two.md']);
});

test('a second archived copy gets a name of its own, and restore takes the latest', () => {
  const root = seeded(join(bed(), 'm'));
  const s = store(root, 24000);
  const fact = join(root, 'facts', 'one.md');
  const first = readFileSync(fact, 'utf8');
  mkdirSync(join(root, 'archive'));
  writeFileSync(join(root, 'archive', 'one.md'), first);
  writeFileSync(join(root, 'archive', 'one.2.md'), first.replace('one body', 'second body'));
  writeFileSync(fact, first.replace('one body', 'third body'));
  const small = store(root, 70);
  small.compact(0);
  assert.equal(readFileSync(join(root, 'archive', 'one.3.md'), 'utf8'), first.replace('one body', 'third body'));
  assert.equal(readFileSync(join(root, 'archive', 'one.md'), 'utf8'), first);
  assert.deepEqual(s.archived(), [...new Set(readdirSync(join(root, 'archive')).map((n) => n.split('.')[0]))].sort());
  s.restore('one');
  assert.match(readFileSync(fact, 'utf8'), /third body/);
  assert.deepEqual(readdirSync(join(root, 'archive')).filter((n) => n.startsWith('one')).sort(), ['one.2.md', 'one.md']);
});

for (const there of [true, false]) {
  test(`an index that leads out of the store is not written (${there ? 'a file' : 'nothing'} there)`, () => {
    const root = bed();
    const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
    const notes = join(root, 'notes.md');
    if (there) writeFileSync(notes, 'theirs');
    symlinkSync(notes, join(mem, 'index.md'));
    const s = store(mem, 60);
    for (const write of [() => s.compact(), () => s.archive('one')]) {
      assert.throws(write, (e) => e instanceof MemoryValidationError && e.message.endsWith('replace the link with a file'));
    }
    assert.deepEqual(readdirSync(join(mem, 'facts')).sort(), ['one.md', 'three.md', 'two.md']);
    assert.equal(existsSync(notes) && readFileSync(notes, 'utf8'), there && 'theirs');
  });
}

test('a recall repairs no fact of a folder that leads out', () => {
  const root = bed();
  const fact = join(seeded(join(root, 'out')), 'facts', 'one.md');
  const old = readFileSync(fact, 'utf8').replace('created:', 'last_recalled: "2026-02-02"\ncreated:');
  writeFileSync(fact, old);
  mkdirSync(join(root, 'p', '.bantamkit'), { recursive: true });
  link(join(root, 'out'), join(root, 'p', '.bantamkit', 'memory'));
  assert.match(new Memory(join(root, 'p', '.bantamkit', 'memory'), { today }).recall('the one fact'), /one body/);
  assert.equal(readFileSync(fact, 'utf8'), old);
});

test('a store that takes no writes opens and is read', () => {
  const root = bed();
  const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
  symlinkSync(join(root, 'out'), join(mem, 'archive'));
  assert.equal(new MemoryStore(mem, { today }).facts().length, 3);
  assert.equal(existsSync(join(root, 'out')), false);
});

test('a link to nothing under an archived name stays', () => {
  const root = seeded(join(bed(), 'm'));
  mkdirSync(join(root, 'archive'));
  symlinkSync(join(root, 'nothing'), join(root, 'archive', 'one.md'));
  store(root, 70).compact(0);
  assert.ok(lstatSync(join(root, 'archive', 'one.md')).isSymbolicLink());
  assert.ok(existsSync(join(root, 'archive', 'one.2.md')));
  assert.equal(existsSync(join(root, 'nothing')), false);
});

test('a move that fails leaves no empty copy', () => {
  const root = seeded(join(bed(), 'm'));
  mkdirSync(join(root, 'archive'));
  assert.throws(() => store(root).moveToArchive(join(root, 'facts', 'gone.md')));
  assert.deepEqual(readdirSync(join(root, 'archive')), []);
});

for (const part of ['memory', 'archive', 'index.md']) {
  test(`the refusal is one line whatever a link leads to (${part})`, () => {
    const root = bed();
    const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
    if (part === 'memory') {
      renameSync(mem, join(root, 'out\n\u2028b'));
      symlinkSync(join(root, 'out\n\u2028b'), mem);
    } else symlinkSync('../../../out\r\n\u2028b', join(mem, part));
    assert.throws(() => store(mem, 60).compact(), (e) => !/[\r\n\u2028]/.test(e.message) && e.message.includes('out b'));
  });
}

test('the report of a compaction is one line per line', () => {
  const d = bed();
  const root = seeded(join(d, 'a\nb'));
  const cli = fileURLToPath(new URL('../dist/memory/cli.js', import.meta.url));
  const done = spawnSync(process.execPath, [cli, 'compact', '--store', root, '--budget', '60'], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  const lines = done.stdout.trimEnd().split('\n');
  assert.deepEqual(lines.filter((line) => line.startsWith('b')), []);
  assert.ok(lines.at(-1).endsWith(`--store ${d}/a b`));
});

test('an archived recall answers with the copy that restore would bring back', () => {
  const root = seeded(join(bed(), 'm'));
  const fact = join(root, 'facts', 'one.md');
  const text = readFileSync(fact, 'utf8');
  mkdirSync(join(root, 'archive'));
  const s = store(root);
  const recalled = () => s.archivedRecall('one fact', 1).map((f) => f.body.trim());
  for (const body of ['first', 'second', 'third']) {
    writeFileSync(fact, text.replace('one body', body));
    s.moveToArchive(fact);
    assert.deepEqual([recalled(), recalled(), recalled()], [[body], [body], [body]]);
  }
  assert.equal(s.cold().manifest().segments.length, 3);
  s.restore('one');
  rmSync(fact);
  assert.deepEqual([recalled(), recalled(), recalled()], [['second'], ['second'], ['second']]);
});

test('two archived files of one fact name settle', () => {
  const root = seeded(join(bed(), 'm'));
  const s = store(root);
  s.archive('one');
  writeFileSync(join(root, 'archive', 'other.md'), `${readFileSync(join(root, 'archive', 'one.md'), 'utf8')}more\n`);
  const said = new Set([1, 2, 3, 4].map(() => s.archivedRecall('one fact', 1)[0].body));
  assert.equal(said.size, 1);
  assert.equal(s.cold().manifest().segments.length, 1);
});

test('an index is a new file, so another name of the old one keeps its bytes', () => {
  const d = bed();
  const root = seeded(join(d, 'p', '.bantamkit', 'memory'));
  writeFileSync(join(d, 'notes.md'), 'theirs');
  // platform-checked: the new file is held to the mode the platform gave the old one
  chmodSync(join(d, 'notes.md'), 0o600);
  const mode = statSync(join(d, 'notes.md')).mode;
  linkSync(join(d, 'notes.md'), join(root, 'index.md'));
  store(root).archive('one');
  assert.equal(readFileSync(join(d, 'notes.md'), 'utf8'), 'theirs');
  assert.match(readFileSync(join(root, 'index.md'), 'utf8'), /\[\[two\]\]/);
  assert.equal(statSync(join(root, 'index.md')).mode, mode);
  assert.deepEqual(readdirSync(root).sort(), ['archive', 'facts', 'index.md']);
});

test("an index that is a link of the user's own stays one", () => {
  const home = bed();
  withHome(home, () => {
    const root = seeded(join(home, '.bantamkit', 'memory'));
    symlinkSync(join(home, 'notes.md'), join(root, 'index.md'));
    store(root).archive('one');
    assert.ok(lstatSync(join(root, 'index.md')).isSymbolicLink());
    assert.match(readFileSync(join(home, 'notes.md'), 'utf8'), /\[\[two\]\]/);
  });
});
