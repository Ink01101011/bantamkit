/**
 * Where a memory store writes when a folder or a file of it is a link, and what a project's own
 * configuration may set (`docs/memory.md`, *Links in a store*). The Python half is
 * `runtime-py/tests/test_memory_links.py`, test for test.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { moveToNew } from '../dist/memory/atomicwrite.js';
import { Memory } from '../dist/memory/component.js';
import { dream } from '../dist/memory/dream.js';
import { grantsCondition } from '../dist/memory/layers.js';
import { MemoryStore, MemoryValidationError } from '../dist/memory/store.js';
import * as sf from '../dist/skillfile.js';
import { LogSegment } from '../dist/storage/logsegment.js';

const bed = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-links-')));
const today = () => '2026-08-21';
const store = (root, budget = 24000) => new MemoryStore(root, { indexBudget: budget, today, create: false });
const link = (target, path) => symlinkSync(target, path, 'junction');
const outOfProject = (e) =>
  e instanceof MemoryValidationError && /^memory store is read only: .* leads out of its project, to .*; if that folder is yours, name it itself with --store or BANTAMKIT_MEMORY_DIR, else replace the link with a folder$/.test(e.message);
const outOfStore = (e) =>
  e instanceof MemoryValidationError && /^memory store is read only: .* leads out of the store, to .*, so nothing was written; replace the link with a (?:folder|file)$/.test(e.message);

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
  assert.equal(s.archived().filter((n) => n === 'one').length, 1);
  s.restore('one');
  assert.match(readFileSync(fact, 'utf8'), /third body/);
  assert.deepEqual(readdirSync(join(root, 'archive')).filter((n) => n.startsWith('one')).sort(), ['one.2.md', 'one.md']);
});

test('a fact that is a link is named and not read', () => {
  const root = seeded(join(bed(), 'm'));
  writeFileSync(join(root, 'note.md'), readFileSync(join(root, 'facts', 'one.md'), 'utf8').replace('one body', 'elsewhere'));
  symlinkSync(join('..', 'note.md'), join(root, 'facts', 'zulu.md'));
  const reply = new Memory(root, { today }).recall('the one fact');
  assert.doesNotMatch(reply, /elsewhere/);
  assert.match(reply, /malformed fact file zulu\.md: it is a link, and a link is not read as a fact/);
  assert.throws(() => store(root).save('project', 'zulu', 'a new zulu', 'b'), /a link is not read as a fact/);
  assert.ok(lstatSync(join(root, 'facts', 'zulu.md')).isSymbolicLink());
});

test('a fact that is a pipe is named and not opened', { skip: process.platform === 'win32' && 'no FIFO' }, () => {
  const root = seeded(join(bed(), 'm'));
  assert.equal(spawnSync('mkfifo', [join(root, 'facts', 'pipe.md')]).status, 0);
  // In a process of its own: a reader that opens the pipe never comes back.
  const script =
    `import { Memory } from ${JSON.stringify(new URL('../dist/memory/component.js', import.meta.url).href)};` +
    'console.log(new Memory(process.argv[1]).recall("the one fact"));';
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, root], { encoding: 'utf8', timeout: 20000 });
  assert.match(r.stdout, /one body/);
  assert.match(r.stdout, /malformed fact file pipe\.md: it is not a regular file/);
});

test('a store outside the project is layered once the user lists it too', () => {
  const root = bed();
  const home = join(root, 'home');
  const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
  mkdirSync(join(root, 'p', 'inside', 'facts'), { recursive: true });
  seeded(join(root, 'other'));
  writeFileSync(join(root, 'p', '.bantamkit', 'config.yaml'), 'extra_stores:\n- ../inside\n- ../../other\n');
  mkdirSync(join(home, '.bantamkit', 'memory'), { recursive: true });
  const labels = () => withHome(home, () => Memory.layered(join(root, 'p'), { today }).layerLabels());
  const condition = () => withHome(home, () => grantsCondition(mem));
  assert.deepEqual(labels(), ['project', 'extra:inside', 'profile']);
  const held = condition();
  assert.equal(held.key, 'memory-grants-held');
  assert.equal(
    held.sentence,
    `this project's memory config lists a store outside the project, not read until you list it under extra_stores in ${join(home, '.bantamkit', 'config.yaml')} too: ${join(root, 'other')}`,
  );
  writeFileSync(join(home, '.bantamkit', 'config.yaml'), `extra_stores:\n- ${join(root, 'other')}\n`);
  assert.deepEqual(labels(), ['project', 'extra:inside', 'extra:other', 'profile']);
  assert.equal(condition(), null);
  // a config of the user's that is refused lists nothing, and the project's own memory goes on
  writeFileSync(join(home, '.bantamkit', 'config.yaml'), 'extra_stores: no list\n');
  assert.deepEqual(labels(), ['project', 'extra:inside', 'profile']);
  assert.match(condition().sentence, /other; now that file is refused: invalid memory config .*: extra_stores must be a list of paths$/);
});

test('the plan of a dream says when the text of the project takes the place of a profile fact', () => {
  const root = bed();
  const home = join(root, 'home');
  const fact = (dir, body) => {
    mkdirSync(join(dir, 'facts'), { recursive: true });
    writeFileSync(join(dir, 'facts', 'style.md'), `---\nname: style\ndescription: how commits are written\ntype: feedback\ncreated: "2026-01-01"\n---\n${body}\n`);
  };
  fact(join(home, '.bantamkit', 'memory'), 'profile text');
  fact(join(root, 'p', '.bantamkit', 'memory'), 'project text');
  const plan = () => withHome(home, () => Memory.layered(join(root, 'p'), { today }).dream(true));
  const line = "- style leaves the profile store, so it answers in no other project; what stays is the project's text with what the profile copy adds.";
  assert.ok(plan().includes(line), plan());
  fact(join(root, 'p', '.bantamkit', 'memory'), 'profile text');
  assert.ok(!plan().includes('leaves the profile store'));
});

const FILES = { 'SKILL.md': Buffer.from('---\nname: a-b\ndescription: d\n---\n\nbody\n') };
const NOW = '2026-10-27T12:00:00.000Z';

for (const host of ['.bantamkit', '.claude']) {
  test(`a skill is not written through a ${host}/skills that leads out of the project`, () => {
    const root = bed();
    const out = join(root, 'out');
    mkdirSync(join(out, 'a-b'), { recursive: true });
    writeFileSync(join(out, 'a-b', 'SKILL.md'), 'theirs');
    mkdirSync(join(root, 'p', host), { recursive: true });
    link(out, join(root, 'p', host, 'skills'));
    const at = (name) => join(root, 'p', host, 'skills', name);
    const refused = (e) => e instanceof sf.SkillFileError && /skills leads out of its project, to .*, so nothing was written; replace the link with a folder$/.test(e.message);
    assert.throws(() => sf.writeDirAtomic(at('new'), FILES), refused);
    assert.throws(() => sf.replaceDirAtomic(at('a-b'), FILES, join(root, 'backups'), NOW), refused);
    assert.throws(() => sf.rewriteDirAtomic(at('a-b'), FILES), refused);
    assert.deepEqual(readdirSync(out), ['a-b']);
    assert.equal(readFileSync(join(out, 'a-b', 'SKILL.md'), 'utf8'), 'theirs');
    // in the home folder the same link is the user's own
    withHome(join(root, 'p'), () => sf.writeDirAtomic(at('new'), FILES));
    assert.deepEqual(readdirSync(out).sort(), ['a-b', 'new']);
  });
}

test('an undo does not go through a skills folder that leads out of the project', () => {
  const root = bed();
  const target = join(root, 'p', '.claude', 'skills', 'a-b');
  sf.writeDirAtomic(target, { 'SKILL.md': Buffer.from('first') });
  sf.replaceDirAtomic(target, FILES, join(root, 'backups'), NOW);
  const out = join(root, 'out');
  mkdirSync(join(out, 'a-b'), { recursive: true });
  writeFileSync(join(out, 'a-b', 'SKILL.md'), 'theirs');
  mkdirSync(join(root, 'q', '.claude'), { recursive: true });
  link(out, join(root, 'q', '.claude', 'skills'));
  assert.throws(() => sf.undo(join(root, 'backups'), 'a-b', join(root, 'q', '.claude', 'skills', 'a-b')), /leads out of its project/);
  assert.equal(readFileSync(join(out, 'a-b', 'SKILL.md'), 'utf8'), 'theirs');
  sf.undo(join(root, 'backups'), 'a-b', target);
  assert.equal(readFileSync(join(target, 'SKILL.md'), 'utf8'), 'first');
});

test('a refusal names a link target of more lines on one line', { skip: process.platform === 'win32' }, () => {
  const root = bed();
  const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
  for (const breaks of ['\n\n', '\r', '\u2028', '\u0085']) {
    const target = join(root, `out${breaks}a second line`);
    mkdirSync(target);
    link(target, join(mem, 'archive'));
    assert.throws(() => store(mem, 60).compact(), (e) => outOfStore(e) && e.message.includes('out a second line'));
    rmSync(join(mem, 'archive'));
    symlinkSync(target, join(mem, 'index.md'));
    assert.throws(() => store(mem, 60).compact(), (e) => outOfStore(e) && e.message.includes('out a second line'));
    rmSync(join(mem, 'index.md'));
  }
});

test('an archived recall answers the last copy of a fact, each time', () => {
  const home = bed();
  withHome(home, () => {
    const mem = seeded(join(home, 'p', '.bantamkit', 'memory'));
    mkdirSync(join(mem, 'archive'));
    for (const [n, file] of [[1, 'one.md'], [2, 'one.2.md'], [3, 'one.3.md']]) {
      writeFileSync(join(mem, 'archive', file), `---\nname: one\ndescription: zebra pattern ${n}\ntype: project\ncreated: "2026-01-01"\n---\ntext ${n}\n`);
      // a later question reads an index that already holds the copies before it
      assert.deepEqual(store(mem).archivedRecall('zebra pattern', 3).map((f) => f.body.trim()), [`text ${n}`]);
    }
    for (let i = 0; i < 8; i += 1) {
      assert.deepEqual(store(mem).archivedRecall('zebra pattern', 3).map((f) => f.body.trim()), ['text 3']);
    }
    rmSync(join(mem, 'facts', 'one.md'));
    store(mem).restore('one');
    assert.deepEqual(store(mem).archivedRecall('zebra pattern', 3).map((f) => f.body.trim()), ['text 2']);
  });
});

test('a log line is not added to a file that has a second name', () => {
  const root = bed();
  const log = join(root, 'log.jsonl');
  const segment = new LogSegment(log);
  assert.equal(segment.append({ n: 1 }, true), true);
  const held = readFileSync(log, 'utf8');
  linkSync(log, join(root, 'other'));
  assert.equal(segment.append({ n: 2 }, true), false);
  assert.equal(readFileSync(join(root, 'other'), 'utf8'), held);
  rmSync(join(root, 'other'));
  assert.equal(segment.append({ n: 3 }, true), true);
});

// ---- index.md, a link or a file with a second name

const POSIX = { skip: process.platform === 'win32' ? 'file links and mode bits are POSIX' : false };

for (const at of [join('p', '.bantamkit', 'memory'), 'named']) {
  for (const there of [true, false]) {
    test(`an index.md that leads out of the store makes it read only (${at}, ${there ? 'a file' : 'nothing'} there)`, POSIX, () => {
      const root = bed();
      const mem = seeded(join(root, at));
      const notes = join(root, 'notes.md');
      if (there) writeFileSync(notes, 'theirs');
      symlinkSync(notes, join(mem, 'index.md'));
      const facts = () => readdirSync(join(mem, 'facts')).map((n) => [n, readFileSync(join(mem, 'facts', n), 'utf8')]);
      const before = facts();
      const s = new MemoryStore(mem, { indexBudget: 60, today });
      const refused = (write) =>
        assert.throws(write, (e) => outOfStore(e) && e.message.includes(`${join(mem, 'index.md')} leads out of the store, to ${notes},`) && e.message.endsWith('replace the link with a file'));
      for (const write of [() => s.compact(), () => s.archive('one'), () => s.save('project', 'one', 'the one fact', 'b')]) refused(write);
      assert.match(new Memory(mem, { today }).recall('the one fact'), /one body/);
      assert.deepEqual(facts(), before);
      assert.deepEqual(readdirSync(mem).sort(), ['facts', 'index.md']);
      mkdirSync(join(mem, 'archive'));
      writeFileSync(join(mem, 'archive', 'old.md'), before[0][1].replace('name: one', 'name: old'));
      refused(() => s.restore('old'));
      assert.deepEqual(facts(), before);
      assert.equal(existsSync(notes) && readFileSync(notes, 'utf8'), there && 'theirs');
    });
  }
}

for (const there of [true, false]) {
  test(`in the home folder an index.md that is a link stays one (${there ? 'a file' : 'nothing'} there)`, POSIX, () => {
    const home = bed();
    withHome(home, () => {
      const mem = seeded(join(home, '.bantamkit', 'memory'));
      const notes = join(home, 'dot', 'notes.md');
      mkdirSync(join(home, 'dot'));
      if (there) {
        writeFileSync(notes, 'old');
        chmodSync(notes, 0o640); // platform-checked: POSIX above skips this test on Windows.
        linkSync(notes, join(home, 'second'));
      }
      symlinkSync('notes.md', join(home, 'dot', 'way')); // a link to a link
      const target = join('..', '..', 'dot', 'way');
      symlinkSync(target, join(mem, 'index.md'));
      const s = store(mem);
      const writes = [() => s.archive('one'), () => s.restore('one'), () => s.save('user', 'four', 'a fourth', 'b'), () => s.compact(0)];
      for (const write of writes) {
        write();
        assert.equal(readlinkSync(join(mem, 'index.md')), target);
        assert.equal(readFileSync(notes, 'utf8'), s.indexText());
      }
      assert.ok(lstatSync(join(home, 'dot', 'way')).isSymbolicLink());
      assert.deepEqual(readdirSync(join(home, 'dot')).sort(), ['notes.md', 'way']);
      if (there) {
        assert.equal(readFileSync(join(home, 'second'), 'utf8'), 'old');
        assert.equal(statSync(notes).mode & 0o777, 0o640);
      }
    });
  });
}

test('an index.md that is a link inside the store stays one', POSIX, () => {
  const mem = seeded(join(bed(), 'p', '.bantamkit', 'memory'));
  writeFileSync(join(mem, 'kept.md'), 'old');
  symlinkSync('kept.md', join(mem, 'index.md'));
  const s = store(mem);
  s.archive('one');
  assert.equal(readlinkSync(join(mem, 'index.md')), 'kept.md');
  assert.equal(readFileSync(join(mem, 'kept.md'), 'utf8'), s.indexText());
});

test('an index.md is a new file with the permissions of the old one, whose second name keeps its bytes', POSIX, () => {
  for (const mode of [0o600, 0o666, 0o444]) {
    const root = bed();
    const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
    const notes = join(root, 'notes.md');
    writeFileSync(notes, 'theirs');
    chmodSync(notes, mode); // platform-checked: POSIX above skips this test on Windows.
    linkSync(notes, join(mem, 'index.md'));
    const s = store(mem);
    s.archive('one');
    assert.equal(readFileSync(notes, 'utf8'), 'theirs');
    assert.equal(readFileSync(join(mem, 'index.md'), 'utf8'), s.indexText());
    assert.equal(statSync(join(mem, 'index.md')).mode & 0o777, mode);
    s.save('project', 'four', 'a fourth', 'b');
    assert.equal(statSync(join(mem, 'index.md')).mode & 0o777, mode);
    assert.deepEqual(readdirSync(mem).sort(), ['archive', 'facts', 'index.md']);
  }
});

test('an index.md that cannot be replaced is named itself, not the temp', POSIX, () => {
  const home = bed();
  withHome(home, () => {
    const mem = seeded(join(home, '.bantamkit', 'memory'));
    const index = join(mem, 'index.md');
    mkdirSync(index);
    assert.throws(() => store(mem).archive('one'), { message: `[Errno 21] Is a directory: '${index}'` });
    rmSync(index, { recursive: true });
    symlinkSync(join(home, 'none', 'notes.md'), index);
    assert.throws(() => store(mem).archive('one'), { name: 'FileNotFoundError', message: `[Errno 2] No such file or directory: '${index}'` });
    assert.deepEqual(readdirSync(join(mem, 'facts')).sort(), ['one.md', 'three.md', 'two.md']);
  });
});

test('a write asks one question about an ordinary index.md', POSIX, () => {
  const home = bed();
  const asked = [];
  const real = { lstatSync: fs.lstatSync, statSync: fs.statSync };
  for (const [name, ask] of Object.entries(real)) {
    fs[name] = (p, ...rest) => {
      if (String(p).endsWith('index.md')) asked.push(name);
      return ask(p, ...rest);
    };
  }
  syncBuiltinESMExports();
  try {
    withHome(home, () => {
      for (const mem of [join(home, 'p', '.bantamkit', 'memory'), join(home, '.bantamkit', 'memory')]) {
        const s = store(seeded(mem));
        const writes = [() => s.save('project', 'four', 'a fourth', 'b'), () => s.archive('one'), () => s.restore('one'), () => s.compact(0)];
        for (const write of writes) {
          asked.length = 0;
          write();
          assert.deepEqual(asked, ['lstatSync'], `${mem} ${write}`);
        }
      }
    });
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
});

// ---- the archive, and a store that takes no writes

test('a compaction leaves a link to nothing under an archived name', POSIX, () => {
  const root = bed();
  const mem = seeded(join(root, 'm'));
  mkdirSync(join(mem, 'archive'));
  symlinkSync(join(root, 'nothing'), join(mem, 'archive', 'one.md'));
  store(mem, 70).compact(0);
  assert.ok(lstatSync(join(mem, 'archive', 'one.md')).isSymbolicLink());
  assert.ok(existsSync(join(mem, 'archive', 'one.2.md')));
  assert.equal(existsSync(join(root, 'nothing')), false);
});

test('a move that fails leaves no empty copy', () => {
  const root = bed();
  assert.throws(() => moveToNew(join(root, 'gone.md'), join(root, 'copy.md')), { name: 'FileNotFoundError' });
  assert.deepEqual(readdirSync(root), []);
});

test('two archived files of one fact name settle on one answer and one segment', () => {
  const mem = seeded(join(bed(), 'm'));
  const s = store(mem);
  s.archive('one');
  writeFileSync(join(mem, 'archive', 'other.md'), `${readFileSync(join(mem, 'archive', 'one.md'), 'utf8')}more\n`);
  const said = new Set([1, 2, 3, 4].map(() => s.archivedRecall('one fact', 1)[0].body));
  assert.equal(said.size, 1);
  assert.equal(s.cold().manifest().segments.length, 1);
});

test('a recall repairs no fact of a store that leads out', () => {
  const root = bed();
  const fact = join(seeded(join(root, 'out')), 'facts', 'one.md');
  const old = readFileSync(fact, 'utf8').replace('created:', 'last_recalled: "2026-02-02"\ncreated:');
  writeFileSync(fact, old);
  mkdirSync(join(root, 'p', '.bantamkit'), { recursive: true });
  link(join(root, 'out'), join(root, 'p', '.bantamkit', 'memory'));
  assert.match(new Memory(join(root, 'p', '.bantamkit', 'memory'), { today }).recall('the one fact'), /one body/);
  assert.equal(readFileSync(fact, 'utf8'), old);
  // the same store by its real folder: the stamp goes
  assert.match(new Memory(join(root, 'out'), { today }).recall('the one fact'), /one body/);
  assert.notEqual(readFileSync(fact, 'utf8'), old);
});

test('opening a store whose archive leads out to nothing makes no folder there', () => {
  const root = bed();
  const mem = seeded(join(root, 'p', '.bantamkit', 'memory'));
  link(join(root, 'out'), join(mem, 'archive'));
  assert.equal(new MemoryStore(mem, { today }).facts().length, 3);
  assert.equal(existsSync(join(root, 'out')), false);
});

test('the report of a compaction is one line per line, whatever the store is called', POSIX, () => {
  const d = bed();
  const mem = seeded(join(d, 'a\nb'));
  const cli = fileURLToPath(new URL('../dist/memory/cli.js', import.meta.url));
  const done = spawnSync(process.execPath, [cli, 'compact', '--store', mem, '--budget', '60'], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
  const lines = done.stdout.trimEnd().split('\n');
  assert.deepEqual(lines.filter((line) => line.startsWith('b')), []);
  assert.ok(lines.at(-1).endsWith(`--store ${d}/a b`));
});
