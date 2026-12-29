/**
 * Path references, renames and the shortest unique suffix (#200, Task 2): the same tests as
 * runtime-py/tests/test_touch_refs.py. `touch-refs` conformance compares the two runtimes.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileSet, URL_RE, extractRefs, factRefs, resolveRef, shortestSuffix } from '../dist/touch/refs.js';
import { buildStrong } from '../dist/touch/graph.js';
import { ambiguous } from '../dist/touch/recallfile.js';
import { cmpCodepoint } from '../dist/pysem.js';
import { findRepo, headPrint, lsFiles, renames } from '../dist/touch/repo.js';

const FILES = ['runtime-ts/src/memory/store.ts', 'runtime-py/src/bantamkit/memory/store.py',
  'a/store.ts', 'b/a/store.ts', 'docs/memory.md', 'Makefile'];

test('extract kinds', () => {
  const t = 'see runtime-ts/src/memory/store.ts:450 and store.py#recall, docs/memory.md:10-20, ' +
    'not https://github.com/x/y/blob/main/docs/memory.md nor 0.37.0 nor e.g. this';
  assert.deepEqual(extractRefs(t), ['runtime-ts/src/memory/store.ts', 'store.py#recall', 'docs/memory.md', 'e.g']);
});

test('extract keeps order and dedupes across fields', () => {
  assert.deepEqual(factRefs('store.ts first', ['docs/memory.md', 'store.ts'], 'body names src/Makefile.'),
    ['store.ts', 'docs/memory.md', 'src/Makefile']);
});

test('a bare name without an extension is not a ref', () => {
  assert.deepEqual(extractRefs('run Makefile then README'), []);
});

test('Thai next to a path does not hide it', () => {
  assert.deepEqual(extractRefs('ในstore.py'), ['store.py']);
});

test('resolve: exact, suffix, ambiguous, missing, absolute', () => {
  const fs_ = new FileSet(FILES);
  assert.deepEqual(resolveRef('docs/memory.md', fs_, {}, '/r'), ['docs/memory.md', null]);
  assert.deepEqual(resolveRef('store.py#recall', fs_, {}, '/r'), ['runtime-py/src/bantamkit/memory/store.py', 'recall']);
  assert.equal(resolveRef('store.ts', fs_, {}, '/r'), null);
  assert.equal(resolveRef('nope/x.py', fs_, {}, '/r'), null);
  assert.deepEqual(resolveRef('/r/docs/memory.md', fs_, {}, '/r'), ['docs/memory.md', null]);
  assert.deepEqual(resolveRef('/elsewhere/bantamkit/docs/memory.md', fs_, {}, '/r'), ['docs/memory.md', null]);
  assert.deepEqual(resolveRef('/elsewhere/b/a/store.ts', fs_, {}, '/r'), ['b/a/store.ts', null]);
});

test('resolve follows renames, and a cycle ends', () => {
  const fs_ = new FileSet(FILES);
  assert.deepEqual(resolveRef('old/memory.md', fs_, { 'old/memory.md': 'docs/memory.md' }, '/r'), ['docs/memory.md', null]);
  assert.equal(resolveRef('x.md', fs_, new Map([['x.md', 'y.md'], ['y.md', 'x.md']]), '/r'), null);
});

test('shortest suffix round-trips', () => {
  const fs_ = new FileSet(FILES);
  assert.equal(shortestSuffix('docs/memory.md', fs_), 'memory.md');
  assert.equal(shortestSuffix('runtime-ts/src/memory/store.ts', fs_), 'memory/store.ts');
  assert.equal(shortestSuffix('a/store.ts', fs_), 'a/store.ts');
  for (const f of FILES) assert.deepEqual(fs_.matches(shortestSuffix(f, fs_)), [f]);
});

function gitRepo() {
  const r = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'touch-refs-'))), 'repo');
  fs.mkdirSync(r);
  const g = (...a) => execFileSync('git', ['-C', r, ...a], { stdio: 'pipe' });
  g('init', '-q');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  g('config', 'commit.gpgsign', 'false');
  return [r, g];
}

test('git mv: the old path still resolves', () => {
  const [r, g] = gitRepo();
  fs.writeFileSync(path.join(r, 'old.py'), 'x\n');
  g('add', '.');
  g('commit', '-qm', 'one');
  g('mv', 'old.py', 'new.py');
  g('commit', '-qm', 'two');
  const repo = findRepo(r);
  assert.deepEqual(resolveRef('old.py', new FileSet(lsFiles(repo)), renames(repo), repo.top), ['new.py', null]);
});

test('a rename chain is followed', () => {
  const [r, g] = gitRepo();
  fs.writeFileSync(path.join(r, 'old.py'), 'x\n');
  g('add', '.');
  g('commit', '-qm', 'one');
  g('mv', 'old.py', 'new.py');
  g('commit', '-qm', 'two');
  fs.mkdirSync(path.join(r, 'src'));
  g('mv', 'new.py', 'src/new.py');
  g('commit', '-qm', 'three');
  const repo = findRepo(r);
  assert.deepEqual([...renames(repo)], [['new.py', 'src/new.py'], ['old.py', 'new.py']]);
  assert.deepEqual(resolveRef('old.py', new FileSet(lsFiles(repo)), renames(repo), repo.top), ['src/new.py', null]);
});

test('head print moves with a commit and the index', () => {
  const [r, g] = gitRepo();
  fs.writeFileSync(path.join(r, 'a.py'), 'x\n');
  g('add', '.');
  g('commit', '-qm', 'one');
  const repo = findRepo(r);
  const first = headPrint(repo);
  assert.equal(first.length, 16);
  assert.equal(headPrint(repo), first);
  fs.writeFileSync(path.join(r, 'b.py'), 'y\n');
  g('add', 'b.py');
  const second = headPrint(repo);
  assert.notEqual(second, first);
  g('commit', '-qm', 'two');
  assert.notEqual(headPrint(repo), second);
});

test('no HEAD yet: renames is null, ls-files is empty', () => {
  const [r] = gitRepo();
  const repo = findRepo(r);
  assert.equal(renames(repo), null);
  assert.deepEqual(lsFiles(repo), []);
});

test('a run with no dot and no slash is no reference, and one beside it is', () => {
  assert.deepEqual(extractRefs('plain words: a-b_c #x ~y'), []);
  assert.deepEqual(extractRefs('x:src/a.ts#top ~src/b.ts (src/c.ts:4), http://h/d.ts src/e.ts'), extractRefs('x:src/a.ts#top\n~src/b.ts\n(src/c.ts:4),\n\nsrc/e.ts'));
  assert.ok(extractRefs('(src/c.ts:4), src/e.ts').includes('src/e.ts'));
});

test('a URL is blanked as URL_RE finds it, whatever stands before and in it', () => {
  // 20,000 texts of the characters a scheme, a path and the end of a URL are made of.
  let seed = 7;
  const below = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 8) % n;
  };
  const PIECES = ['://', '://', ':', '/', '.', '+', '-', '0', '9', 'a', 'z', 'A', 'http', 'x.py', 'a/b.ts', '#', ' ', '\n', ')', '~', '_', 'é', '\u{1f600}'];
  let urls = 0;
  for (let i = 0; i < 20_000; i += 1) {
    const text = Array.from({ length: 1 + below(24) }, () => PIECES[below(PIECES.length)]).join('');
    const blanked = text.replace(URL_RE, (url) => ' '.repeat(url.length));
    if (blanked !== text) urls += 1;
    assert.deepEqual(extractRefs(text), extractRefs(blanked), JSON.stringify(text));
  }
  assert.ok(urls > 4000, `${urls} texts hold a URL`);
});

test('the time to read a text grows with its length, whatever is in it', () => {
  const n = 400_000;
  const start = Date.now();
  for (const run of ['a', 'a.', 'a+', '1a', '1']) extractRefs(`${run.repeat(n / run.length)} ://`);
  assert.equal(extractRefs(`a/b${'.'.repeat(n)}c`).length, 1);
  assert.equal(resolveRef(`a${'/'.repeat(n)}b`, new FileSet(FILES), {}, '/r'), null);
  assert.ok(Date.now() - start < 10_000, `${Date.now() - start} ms`);
});

test('a path is matched as a look at every file finds it', () => {
  const parts = ['a', 'b', 'index.ts', 'x.py', '\u{1f600}', '', '/'];
  let seed = 11;
  const pick = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n);
  const some = (n) => Array.from({ length: 1 + pick(n) }, () => parts[pick(parts.length)]).join('/');
  const kinds = [0, 0, 0];
  for (let i = 0; i < 1500; i += 1) {
    const files = Array.from({ length: pick(14) }, () => some(4));
    const sorted = [...new Set(files)].sort(cmpCodepoint);
    const look = (p) => {
      if (sorted.includes(p)) return [p];
      const inside = sorted.filter((f) => p.endsWith(`/${f}`)).sort((a, b) => b.length - a.length);
      return inside.length > 0 ? inside.slice(0, 1) : sorted.filter((f) => f.endsWith(`/${p}`));
    };
    const shortest = (p) => {
      const names = p.split('/');
      for (let k = 1; k < names.length; k += 1) {
        const s = names.slice(-k).join('/');
        if (look(s).length === 1 && look(s)[0] === p) return s;
      }
      return p;
    };
    const set = new FileSet(files);
    for (const p of [...files, '', '/', ...Array.from({ length: 10 }, () => some(6))]) {
      const found = look(p);
      kinds[Math.min(2, found.length)] += 1;
      assert.deepEqual(set.matches(p), found, JSON.stringify([files, p]));
      assert.equal(shortestSuffix(p, set), shortest(p), JSON.stringify([files, p]));
    }
  }
  assert.ok(Math.min(...kinds) > 200, String(kinds));
});

test('many files of one name cost by their number, not by its square', () => {
  const files = Array.from({ length: 20000 }, (_, i) => `d${i}/m/index.ts`);
  const set = new FileSet(files);
  const start = performance.now();
  assert.match(ambiguous('index.ts', set.matches('index.ts'), set), /matches 20000 tracked files: d0\/m\/index\.ts, d1\/m\/index\.ts, /);
  for (const f of files) assert.equal(resolveRef(`x/${f}`, set, {}, '/r')[0], f);
  const refs = Array.from({ length: 20000 }, (_, i) => `d1/m/index.ts#s${i}`);
  const strong = buildStrong([new Map([['a', [...refs, ...refs]]]), new Map([['a', refs], ['b', ['d1/m/index.ts']]])], set, {}, '/r');
  assert.equal(strong.get('d1/m/index.ts').length, 20001);
  assert.ok(performance.now() - start < 3000);
});
