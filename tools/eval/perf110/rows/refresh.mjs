// Where the time of one `refresh('fast')` of the hot index goes: one new fact, one changed description, one changed
// body, on an index held by the process (a long-lived server after its own write) and on one not held (`_cold`).
//
// The rows run over any arm. Two patched trees, made from an arm that is built, give more:
//   node rows/refresh.mjs --patch split TREE     timers inside storage/hotindex.ts (then: node base.mjs --build TREE)
//   node rows/refresh.mjs --patch nowords TREE   an index whose `words` shards stay empty (then build)
// The Python half needs no patched source: it reads the same marker file and wraps at run time.
// With SPLIT_OUT=FILE every call appends one line (total, parts, and for the first calls the index files written);
//   node rows/refresh.mjs --summary FILE         medians of those lines
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WARMUP_SEEN = 3; // calls whose index files are compared; later calls are left alone so they are not disturbed

const marker = (tree, kind) => existsSync(join(tree, `.perf110-${kind}`));

const snapshot = (dir) => new Map(readdirSync(dir).filter((f) => f.endsWith('.json'))
  .map((f) => [f, { ino: statSync(join(dir, f)).ino, text: readFileSync(join(dir, f), 'utf8') }]));

const family = (f) => (f.includes('.postings-') ? 'postings' : f.includes('.words-') ? 'words' : 'head');

/** Files and bytes of the index before against after: written (new inode), changed, and terms that differ. */
function written(before, after) {
  const out = {};
  for (const [f, now] of after) {
    const g = (out[family(f)] ??= { files: 0, bytes: 0, written: 0, writtenBytes: 0, changed: 0, terms: 0, termsChanged: 0 });
    const was = before.get(f);
    g.files++;
    g.bytes += Buffer.byteLength(now.text);
    if (was && was.ino === now.ino && was.text === now.text) continue;
    g.written++;
    g.writtenBytes += Buffer.byteLength(now.text);
    if (was?.text !== now.text) g.changed++;
    if (family(f) !== 'head') {
      const a = was ? JSON.parse(was.text).terms : {};
      const b = JSON.parse(now.text).terms;
      for (const t of new Set([...Object.keys(a), ...Object.keys(b)])) {
        g.terms++;
        if (JSON.stringify(a[t]) !== JSON.stringify(b[t])) g.termsChanged++;
      }
    }
  }
  return out;
}

const atomic = (file, text) => {
  writeFileSync(`${file}.bench-tmp`, text);
  renameSync(`${file}.bench-tmp`, file);
};

const NEW_NAME = 'merge-bench-new-fact'; // sorts near the middle of the generated names

const row = (kind, cold) => ({
  name: `refresh_${kind}${cold ? '_cold' : ''}`,
  issue: '400',
  profiles: ['real', 'k1', 'k10'],
  async setup({ tree, bed, load }) {
    const { MemoryStore } = await load('memory/store.js');
    const { unlinkSync } = await import('node:fs');
    const index = new MemoryStore(bed.store, { indexBudget: bed.indexBudget }).index();
    index.refresh('fast');
    const indexDir = join(bed.home, '.bantamkit', 'index');
    const names = [...bed.names].sort();
    const target = names[Math.floor(names.length / 2)];
    const factFile = (n) => join(bed.store, 'facts', `${n}.md`);
    const original = readFileSync(factFile(target), 'utf8');
    const description = (i) => {
      const other = readFileSync(factFile(names[(i * 7 + 1) % names.length]), 'utf8');
      return `${/^description: (.*)$/m.exec(other)[1]} qz${i}`;
    };
    let snap = null;
    let parts = null;
    let total = 0;
    let calls = 0;
    return {
      before(i) {
        if (kind === 'new') {
          atomic(factFile(NEW_NAME), original.replace(/^name: .*$/m, `name: ${NEW_NAME}`).replace(/^description: .*$/m, `description: ${description(i)}`));
        } else if (kind === 'desc') {
          atomic(factFile(target), original.replace(/^description: .*$/m, `description: ${description(i)}`));
        } else {
          atomic(factFile(target), `${original.replace(/\n*$/, '')}\nappended body line ${i}\n`);
        }
        if (cold) index.invalidate();
        snap = calls < WARMUP_SEEN ? snapshot(indexDir) : null;
      },
      run() {
        const split = globalThis.__split;
        split?.start();
        const t0 = process.hrtime.bigint();
        const got = index.refresh('fast');
        total = Number(process.hrtime.bigint() - t0) / 1e6;
        parts = split?.stop() ?? null;
        return got;
      },
      after(i, got) {
        if (got !== 'patched') throw new Error(`refresh answered ${got}`);
        if (index.skipped.size) throw new Error(`skipped ${JSON.stringify([...index.skipped])}`);
        const files = snap ? written(snap, snapshot(indexDir)) : undefined;
        if (process.env.SPLIT_OUT) {
          appendFileSync(process.env.SPLIT_OUT, `${JSON.stringify({ tree: basename(tree), lang: 'node', profile: bed.profile, row: `refresh_${kind}${cold ? '_cold' : ''}`, call: calls, total, parts, files })}\n`);
        }
        calls++;
        if (kind === 'new') unlinkSync(factFile(NEW_NAME));
        else atomic(factFile(target), original);
        index.refresh('fast');
      },
    };
  },
});

export default [row('new', false), row('desc', false), row('body', false), row('new', true)];

// ---- patched trees ---------------------------------------------------------------------------

const TIMER = `
// perf110: exclusive time per part, only between start() and stop().
const __split: any = ((globalThis as any).__split = {
  on: false, t: {} as Record<string, number>, stack: [] as string[], mark: 0n,
  lap() { const now = process.hrtime.bigint(); const top = this.stack[this.stack.length - 1]; if (top) this.t[top] = (this.t[top] ?? 0) + Number(now - this.mark) / 1e6; this.mark = now; },
  start() { this.on = true; this.t = {}; this.stack = []; },
  stop() { this.on = false; return this.t; },
});
function __w(part: string, f: any): any {
  return function (this: any, ...args: any[]) {
    if (!__split.on) return f.apply(this, args);
    __split.lap(); __split.stack.push(part);
    try { return f.apply(this, args); } finally { __split.lap(); __split.stack.pop(); }
  };
}
`;
const METHODS = {
  statHead: 'stat_head', dirMtime: 'stat_dir', load: 'load_head', shard: 'load_shard', check: 'check_docs', listing: 'listing',
  statListing: 'stats', patch: 'patch_other', parse: 'parse', derive: 'derive_other', write: 'write_other',
};
const LOCALS = { completeTail: 'load_tail', derivedKey: 'derived_key', columns: 'columns', encodeSegments: 'encode', printOf: 'hashes', dumpIndex: 'text' };
const IMPORTS = { replaceFile: 'write_files', tokenizeV2: 'tokenise', tokens: 'tokenise' };

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`patch: ${JSON.stringify(String(from))} is not in the source exactly once`);
  return text.replace(from, () => to);
}

function patch(kind, tree) {
  const file = join(tree, 'runtime-ts/src/storage/hotindex.ts');
  let src = readFileSync(file, 'utf8');
  if (kind === 'nowords') {
    src = replaceOnce(src, 'for (const w of tokens(`${d.name} ${d.description}`)) {', 'for (const w of [] as string[]) {');
  } else if (kind === 'split') {
    for (const name of Object.keys(IMPORTS)) {
      src = src.replace(new RegExp(`^(import \\{[^}]*?)\\b${name}\\b([^}]*\\} from )`, 'm'), `$1${name} as __${name}$2`);
    }
    src += TIMER;
    for (const [name, part] of Object.entries(IMPORTS)) src += `function ${name}(...args: any[]): any { return __w('${part}', __${name}).apply(null, args); }\n`;
    for (const [name, part] of Object.entries(LOCALS)) src += `// @ts-ignore\n${name} = __w('${part}', ${name});\n`;
    for (const [name, part] of Object.entries(METHODS)) src += `(HotIndex.prototype as any).${name} = __w('${part}', (HotIndex.prototype as any).${name});\n`;
  } else throw new Error(`unknown patch ${kind}`);
  writeFileSync(file, src);
  writeFileSync(join(tree, `.perf110-${kind}`), '');
}

// ---- summary ---------------------------------------------------------------------------------

const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Medians per (tree, lang, profile, row). The first `skip` calls (warm-up) and the counted call (the last line, made
 * with the file system wrapped) are left out of the times. */
function summary(file, skip) {
  const groups = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const x = JSON.parse(line);
    const key = [x.tree, x.lang, x.profile, x.row].join(' ');
    (groups.get(key) ?? groups.set(key, []).get(key)).push(x);
  }
  for (const [key, all] of groups) {
    const timed = all.slice(skip, -1);
    const parts = {};
    for (const x of timed) for (const k of Object.keys(x.parts ?? {})) parts[k] = 0;
    for (const k of Object.keys(parts)) parts[k] = +median(timed.map((x) => x.parts[k] ?? 0)).toFixed(3);
    if (Object.keys(parts).length) parts.rest = +median(timed.map((x) => x.total - Object.values(x.parts).reduce((a, b) => a + b, 0))).toFixed(3);
    console.log(JSON.stringify({ key, n: timed.length, total: +median(timed.map((x) => x.total)).toFixed(3), parts, files: all.find((x) => x.files)?.files }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === '--patch' && a && b) patch(a, b);
  else if (cmd === '--summary' && a) summary(a, Number(b ?? 10));
  else console.log('usage: node rows/refresh.mjs --patch split|nowords TREE | --summary FILE [skip]');
}
