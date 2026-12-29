/**
 * Files of a store or a project that are not what their name says: a fact under another fact's file
 * name, a file or an archive far too large, a pipe where a side file belongs, a lock nobody gives
 * back. A write never costs a fact, and one such file never costs the others their answer. The Python
 * half is `tests/python/test_store_damaged_files.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';

import { Memory } from '../dist/memory/component.js';
import { dream } from '../dist/memory/dream.js';
import { sidecarPath } from '../dist/memory/queries.js';
import { SkillStore } from '../dist/memory/skills.js';
import { MemoryStore } from '../dist/memory/store.js';
import { UsageLedger } from '../dist/memory/usage.js';
import { LogSegment } from '../dist/storage/logsegment.js';
import * as retention from '../dist/storage/retention.js';

const posix = process.platform !== 'win32';
const text = (name, description = `the ${name} words`) =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: null\nlinks: []\n---\n\nbody of ${name}\n`;

function folder(t) {
  const d = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bk-damaged-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** A store whose `facts/` holds `files`: file name to text. */
function bed(t, files, at = 'store') {
  const root = join(folder(t), at);
  fs.mkdirSync(join(root, 'facts'), { recursive: true });
  for (const [file, body] of Object.entries(files)) fs.writeFileSync(join(root, 'facts', file), body);
  return root;
}
const read = (...path) => fs.readFileSync(join(...path), 'utf8');

test('a save keeps the file of another fact that stands under its name', (t) => {
  const root = bed(t, { 'beta.md': text('alpha'), 'gamma.md': text('gamma', 'zebra crossing') });
  const store = new MemoryStore(root);
  assert.throws(() => store.save('project', 'beta', 'something else entirely', 'new'), (e) => {
    assert.match(e.message, /fact 'alpha' in beta\.md: .*saving 'beta' would overwrite that file, so nothing was saved/);
    return true;
  });
  assert.equal(read(root, 'facts', 'beta.md'), text('alpha'));
  assert.throws(() => store.merge(['alpha', 'gamma'], 'beta', 'project', 'copper kettle', 'b', null, null, true), /would overwrite that file/);
  assert.equal(read(root, 'facts', 'beta.md'), text('alpha'));
});

test('a disk that ignores case: the file that opens is the one that is kept', (t) => {
  const root = bed(t, { 'Beta.md': text('alpha') });
  const store = new MemoryStore(root);
  if (fs.existsSync(join(root, 'facts', 'beta.md'))) {
    assert.throws(() => store.save('project', 'beta', 'something else entirely', 'new'), /would overwrite that file/);
  } else assert.equal(store.save('project', 'beta', 'something else entirely', 'new').status, 'saved');
  assert.equal(read(root, 'facts', 'Beta.md'), text('alpha'));
});

test('an update, a number for a name and a new fact are saved as before', (t) => {
  const root = bed(t, { 'beta.md': text('beta'), '7.md': text('7') });
  const store = new MemoryStore(root);
  for (const name of ['beta', '7', 'gamma']) assert.equal(store.save('project', name, `plan ${name} zebra${name}`, 'new').status, 'saved', name);
  assert.match(read(root, 'facts', 'beta.md'), /new/);
});

test('archive moves the file that holds the fact, whatever its name', (t) => {
  const root = bed(t, { 'renamed.md': text('alpha'), 'beta.md': text('gamma') });
  const store = new MemoryStore(root);
  store.archive('alpha');
  assert.equal(read(root, 'archive', 'alpha.md'), text('alpha'));
  store.archive('gamma');
  assert.equal(read(root, 'archive', 'gamma.md'), text('gamma'));
  fs.writeFileSync(join(root, 'facts', 'broken.md'), 'no fact\n');
  store.archive('broken'); // one that cannot be read goes by its file name
  assert.deepEqual(fs.readdirSync(join(root, 'facts')), []);
  assert.throws(() => store.archive('alpha'), /no fact 'alpha' under/);
});

test('a merge archives renamed files, and writes nothing when one cannot be archived', (t) => {
  const files = { 'one.md': text('one', 'walnut a1 a2'), 'moved.md': text('two', 'walnut b1 b2') };
  const merge = (root) => new MemoryStore(root).merge(['one', 'two'], 'both', 'project', 'copper kettle', 'b', null, null, true);
  const good = bed(t, files);
  assert.equal(merge(good).applied, true);
  assert.deepEqual(fs.readdirSync(join(good, 'archive')).sort(), ['one.md', 'two.md']);
  assert.deepEqual(fs.readdirSync(join(good, 'facts')), ['both.md']);
  const taken = bed(t, files);
  fs.mkdirSync(join(taken, 'archive'));
  fs.writeFileSync(join(taken, 'archive', 'two.md'), 'older');
  assert.throws(() => merge(taken), /fact 'two' is already archived/);
  assert.deepEqual(fs.readdirSync(join(taken, 'facts')).sort(), ['moved.md', 'one.md']);
});

test('a fact file or a skill far too large is not read, and the others are found', (t) => {
  const root = bed(t, { 'good.md': text('good', 'walnut kettle') });
  const big = join(root, 'facts', 'big.md');
  fs.writeFileSync(big, text('big'));
  fs.truncateSync(big, 5_000_000);
  const skipped = [];
  assert.deepEqual(new MemoryStore(root).recall('walnut', 5, false, 0, skipped).map((h) => h.name), ['good']);
  assert.match(skipped[0].reason, /the file has 5000000 bytes, and at most 1048576 characters are read/);
  const skills = join(root, 'skills');
  fs.mkdirSync(join(skills, 'vast'), { recursive: true });
  const vast = join(skills, 'vast', 'SKILL.md');
  fs.writeFileSync(vast, `---\nname: vast\ndescription: d\n---\n${'x'.repeat(5_000_000)}`);
  const left = [];
  assert.deepEqual(new SkillStore([skills]).candidates(left), []);
  assert.match(left[0].reason, /could not be read/);
});

test('a save that could not take the lock says so, any other does not', (t) => {
  const root = bed(t, {});
  const memory = new Memory(root);
  const save = (name, description) => memory.saveOutcome('project', name, description, 'b', [], []).reply;
  assert.equal(save('one', 'walnut kettle'), "saved 'one'");
  const lock = join(root, 'store.lock');
  fs.writeFileSync(lock, '');
  const later = new Date(Date.now() + 60_000); // held, and not stale
  fs.utimesSync(lock, later, later);
  assert.match(save('two', 'copper wire'), /^saved 'two'\n\nThe lock .*store\.lock stayed taken, so this was written without it\./);
  fs.rmSync(lock);
  assert.equal(save('three', 'zebra crossing'), "saved 'three'");
});

test('a new log is its owner\'s alone, and one that is there keeps its mode', { skip: !posix }, (t) => {
  const d = folder(t);
  const mode = (p) => fs.statSync(p).mode & 0o777;
  const log = new LogSegment(join(d, 'new.jsonl'));
  log.append({ ts: 'a' });
  assert.equal(mode(join(d, 'new.jsonl')), 0o600);
  log.rotate(1);
  assert.deepEqual([mode(join(d, 'new.jsonl')), mode(join(d, 'new.jsonl.1.gz'))], [0o600, 0o600]);
  fs.writeFileSync(join(d, 'old.jsonl'), '{"ts":"a"}\n');
  fs.chmodSync(join(d, 'old.jsonl'), 0o644);
  const old = new LogSegment(join(d, 'old.jsonl'));
  old.append({ ts: 'b' });
  old.fold('b', () => [{ ts: 'a' }]);
  assert.equal(mode(join(d, 'old.jsonl')), 0o644);
});

test('a pipe under the name of the saved queries or of a ledger is waited for by nobody', { skip: !posix }, (t) => {
  const root = bed(t, { 'one.md': text('one') });
  const home = folder(t);
  const side = sidecarPath(home, root);
  const ledger = new UsageLedger(home, root).path;
  for (const p of [side, ledger]) fs.mkdirSync(join(p, '..'), { recursive: true });
  for (const p of [side, ledger]) assert.equal(spawnSync('mkfifo', [p]).status, 0);
  const url = (m) => JSON.stringify(new URL(`../dist/memory/${m}.js`, import.meta.url).href);
  const code = `
    const q = await import(${url('queries')}); const r = await import(${url('queryrows')}); const u = await import(${url('usage')});
    q.layerTerms(${JSON.stringify(home)}, ${JSON.stringify(root)}); r.layerQueries(${JSON.stringify(home)}, ${JSON.stringify(root)});
    q.readSidecar(${JSON.stringify(side)}); new u.UsageLedger(${JSON.stringify(home)}, ${JSON.stringify(root)}).append('one', 'save', '2026-01-01T00:00:00Z');
    process.stdout.write('done');`;
  const got = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL' });
  assert.equal(got.stdout, 'done', got.stderr);
});

test('dream reads dates and sizes from the file of the fact', (t) => {
  const project = bed(t, { 'moved.md': text('alpha', 'walnut kettle since yesterday') });
  const profile = bed(t, { 'alpha.md': text('alpha', 'walnut kettle') });
  const plan = dream(new MemoryStore(project), new MemoryStore(profile), false);
  assert.equal(plan.applied, false);
  assert.match(String(plan.refused[0][1]), /was read from .*moved\.md/);
  assert.equal(read(project, 'facts', 'moved.md'), text('alpha', 'walnut kettle since yesterday'));
  assert.equal(read(profile, 'facts', 'alpha.md'), text('alpha', 'walnut kettle'));
});

// ------------------------------------------------------------------------------ archives

const NOW = '2026-10-16T00:00:00.000Z';
function jobs(t) {
  const base = folder(t);
  const saved = process.env.BANTAMKIT_RETENTION;
  delete process.env.BANTAMKIT_RETENTION;
  t.after(() => saved !== undefined && (process.env.BANTAMKIT_RETENTION = saved));
  const [home, root] = [join(base, 'home'), join(base, 'repo')];
  fs.mkdirSync(join(home, '.bantamkit'), { recursive: true });
  fs.mkdirSync(join(root, '.shiftwork', 'archive'), { recursive: true });
  return { home, root, sw: join(root, '.shiftwork') };
}
const pack = (sw, name, body) => fs.writeFileSync(join(sw, 'archive', `${name}.json.gz`), zlib.gzipSync(JSON.stringify({ f: body })));

test('a job too large to bundle stays where it is and is named', (t) => {
  const { home, root, sw } = jobs(t);
  const old = new Date('2026-01-01');
  for (const [job, bytes] of [['big', retention.JOB_FILES_MAX_BYTES], ['small', 10]]) {
    fs.mkdirSync(join(sw, `briefs-${job}`));
    fs.writeFileSync(join(sw, `briefs-${job}`, 'b.md'), '');
    fs.truncateSync(join(sw, `briefs-${job}`, 'b.md'), bytes);
    fs.writeFileSync(join(sw, `checkpoint-${job}.json`), JSON.stringify({ job: { goal: job }, plan: { units: [{ id: 'a', status: 'done' }] } }));
    for (const p of [`briefs-${job}/b.md`, `checkpoint-${job}.json`]) fs.utimesSync(join(sw, p), old, old);
  }
  const report = retention.runRetention(home, [root], NOW);
  assert.deepEqual(report.refused, [{ path: join(sw, 'checkpoint-big.json'), reason: 'too large to archive' }]);
  assert.deepEqual(report.archived, [join(sw, 'archive', 'small.json.gz')]);
  assert.ok(fs.existsSync(join(sw, 'briefs-big', 'b.md')));
});

test('an archive of very many words is found by its first ones and named', (t) => {
  const { home, root, sw } = jobs(t);
  pack(sw, 'many', Array.from({ length: retention.DOC_WORDS_MAX + 10 }, (_, i) => `w${i}`).join(' '));
  pack(sw, 'small', 'needle here');
  const left = [];
  assert.deepEqual(retention.searchJobs(root, 'needle', home, left), [{ job: 'small', file: 'f', line: 1 }]);
  assert.deepEqual(left, ['.shiftwork/archive/many.json.gz']);
  assert.equal(retention.searchJobs(root, 'w5', home).length, 1);
});

test('one call indexes a bounded number of new words, and the next goes on', (t) => {
  const { home, root, sw } = jobs(t);
  for (const n of ['a', 'b', 'c', 'd']) pack(sw, n, `needle ${Array.from({ length: retention.DOC_WORDS_MAX - 1 }, (_, i) => `${n}${i}`).join(' ')}`);
  const search = () => {
    const left = [];
    return [retention.searchJobs(root, 'needle', home, left).map((h) => h.job).sort(), left.includes('.shiftwork/archive/d.json.gz')];
  };
  const first = search();
  assert.deepEqual(first[0], ['a', 'b', 'c']);
  assert.equal(first[1], true);
  assert.deepEqual(search()[0], ['a', 'b', 'c', 'd']);
});

test('ordinary archives are all found by the first call, and nothing is left', (t) => {
  const { home, root, sw } = jobs(t);
  for (let i = 0; i < 60; i += 1) pack(sw, `j${i}`, `needle number${i}\n${'ordinary words of a brief\n'.repeat(200)}`);
  const left = [];
  assert.equal(retention.searchJobs(root, 'needle', home, left).length, 50); // SEARCH_MAX
  assert.deepEqual(left, []);
  assert.equal(retention.searchJobs(root, 'number59', home).length, 1);
});
