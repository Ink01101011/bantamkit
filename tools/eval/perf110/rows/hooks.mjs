// The hook side: the session's read ledger (in process, and a whole `--hook` process) and the touch graph.
// An arm with shards (`hookledger.ts`) is given a long ledger already split, as its first Read would leave it.
// `updateLedger` and `readLedger` are not exported by the product: a loader hook adds the export in memory.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';

export const SIZES = [1, 55, 1000, 10000];
const AT = '2026-11-01T00:00:00.000Z';

/** Exports the module-private ledger functions, and reports each lock wait to `globalThis.benchLock`. */
export function openLedger() {
  registerHooks({
    load(url, context, next) {
      const got = next(url, context);
      if (/\/dist\/hookadapter\.js$/.test(url)) return { ...got, source: `${got.source}\nexport { updateLedger, readLedger };\n` };
      if (/\/dist\/storage\/lock\.js$/.test(url)) {
        const text = String(got.source);
        const head = 'export function acquireLock(';
        if (text.split(head).length !== 2) throw new Error('acquireLock not found once');
        return { ...got, source: `${text.replace(head, 'function takeLock(')}
export function acquireLock(...a) { const held = takeLock(...a); globalThis.benchLock?.(a[0], held); return held; }\n` };
      }
      return got;
    },
  });
}

/** Whether the arm's `updateLedger` is given a change to make (`hookledger.ts`), not a ledger it rewrites itself. */
export const takesChanges = (tree) => existsSync(join(tree, 'runtime-ts/src/hookledger.ts'));

/** One new record through the arm's `updateLedger`. */
export function addRecord(update, changes, run, sid, key, record) {
  if (changes) {
    run.ledgerWaitMs = undefined; // the wait is per hook process, and this run object is used again
    update(run, sid, () => ({ op: 'read', key, ...record }), key);
  } else {
    update(run, sid, (doc) => {
      doc.reads[key] = { ...record, count: (doc.reads[key]?.count ?? 0) + 1 };
      return true;
    });
  }
}

/** Whether the arm moves the reads of a long session into 16 files beside the ledger, and above how many. */
const SPLIT_ABOVE = 128;
export const isSharded = (tree) => takesChanges(tree) && readFileSync(join(tree, 'runtime-ts/src/hookledger.ts'), 'utf8').includes(`SPLIT_ABOVE = ${SPLIT_ABOVE};`);
const HEX = [...'0123456789abcdef'];
const shardFile = (bed, h) => bed.ledger.replace(/json$/, `r${h}.json`);
const hexOf = (key) => createHash('sha256').update(key).digest('hex')[0];

/** Every record on disk: those of the ledger, and of the shards of its split. */
export function recordsOf(bed) {
  const main = JSON.parse(readFileSync(bed.ledger, 'utf8'));
  const reads = { ...main.reads };
  for (const h of main.gen ? HEX : []) {
    if (!existsSync(shardFile(bed, h))) continue;
    const shard = JSON.parse(readFileSync(shardFile(bed, h), 'utf8'));
    if (shard.gen === main.gen) Object.assign(reads, shard.reads);
  }
  return reads;
}

/** The ledger each bed was made with: a repeated seeding starts from it, not from what the last one left. */
const bedLedgers = new Map();

/** Writes a ledger of `n` entries for the bed's session; `restore()` puts the written bytes back. */
export function seedLedger(bed, n, sharded) {
  const split = sharded && n > SPLIT_ABOVE;
  const gen = '0123456789abcdef';
  const fileOf = (key) => (split ? shardFile(bed, hexOf(key)) : bed.ledger);
  const groups = new Map([[bed.ledger, split ? { reads: {}, gen } : { reads: {} }]]);
  if (split) for (const h of HEX) groups.set(shardFile(bed, h), { gen, reads: {} });
  let place = 0;
  const put = (key, rec) => {
    groups.get(fileOf(key)).reads[key] = split ? { ...rec, n: place++ } : rec;
  };
  if (!bedLedgers.has(bed.ledger)) bedLedgers.set(bed.ledger, readFileSync(bed.ledger, 'utf8'));
  const sigs = Object.entries(JSON.parse(bedLedgers.get(bed.ledger)).reads);
  for (let i = 0; i < n; i++) {
    if (i < sigs.length) put(...sigs[i]);
    else {
      const file = join(bed.project, 'src', `module-${i % 700}`, `read-${i}.ts`);
      put(`${bed.transcript}|${file}||`, { sig: `1790000000000.${i % 1000}|${1000 + i}`, at: AT, count: 1, refused: false, transcript: bed.transcript, file });
    }
  }
  const saved = new Map([...groups].map(([file, doc]) => [file, JSON.stringify(doc)]));
  const restore = () => {
    for (const [file, text] of saved) writeFileSync(file, text);
  };
  restore();
  return {
    restore,
    has: (key) => Object.hasOwn(JSON.parse(readFileSync(fileOf(key), 'utf8')).reads, key),
    putBack: (key) => writeFileSync(fileOf(key), saved.get(fileOf(key))),
  };
}

export const readEvent = (bed, file, extra = {}) => ({
  hook_event_name: 'PreToolUse', tool_name: 'Read', session_id: bed.session, transcript_path: bed.transcript,
  cwd: bed.project, tool_input: { file_path: file, ...extra },
});

const updateRow = (n) => ({
  name: `ledger-update-${n}`,
  issue: '#389',
  async setup({ bed, tree }) {
    openLedger();
    const { updateLedger, newRun } = await import(join(tree, 'runtime-ts/dist/hookadapter.js'));
    const changes = takesChanges(tree);
    const ledger = seedLedger(bed, n, isSharded(tree));
    const run = newRun();
    const file = bed.files[0];
    const key = (i) => `${bed.transcript}|${file}|${1_000_000 + i}|`;
    return {
      run(i) {
        const k = key(i);
        addRecord(updateLedger, changes, run, bed.session, k, {
          sig: '1790000000000.5|600', at: new Date().toISOString(), count: 1, refused: false, transcript: bed.transcript, file,
        });
      },
      after(i) {
        if (!ledger.has(key(i))) throw new Error('the record is not in the ledger');
        ledger.putBack(key(i));
      },
    };
  },
});

/** A whole `--hook` process; `n` null: a Read of a file that does not exist, which ends before the ledger. */
const hookReadRow = (n) => ({
  name: n === null ? 'hook-read-no-ledger' : `hook-read-${n}`,
  issue: '#389',
  async setup({ bed, tree, spawn }) {
    const ledger = seedLedger(bed, n ?? 55, isSharded(tree));
    const send = (event) => spawn(['cli.js', '--hook'], { input: JSON.stringify(event) });
    // The bed's records are the product's own: an unchanged file in the ledger is refused once.
    if (!send(readEvent(bed, bed.files[0])).includes('"permissionDecision":"deny"')) throw new Error('the hook did not match the seeded record');
    ledger.restore();
    const log = join(dirname(bed.ledger), 'hook-log.jsonl');
    const size = statSync(log).size;
    const file = n === null ? join(bed.project, 'src', 'missing.ts') : bed.files[0];
    return {
      run: (i) => send(readEvent(bed, file, { offset: 1_000_000 + i })),
      after(i, out) {
        if (out !== '') throw new Error(`the hook answered ${out}`);
        const key = `${bed.transcript}|${file}|${1_000_000 + i}|`;
        if (n !== null) {
          if (!ledger.has(key)) throw new Error('the record is not in the ledger');
          ledger.putBack(key);
        }
        truncateSync(log, size);
      },
    };
  },
});

const hookPostRow = (n) => ({
  name: `hook-post-${n}`,
  issue: '#389',
  async setup({ bed, tree, spawn }) {
    seedLedger(bed, n, isSharded(tree));
    const size = statSync(bed.touchLog).size;
    const event = { ...readEvent(bed, bed.files[0]), hook_event_name: 'PostToolUse', tool_response: {} };
    return {
      run: () => spawn(['cli.js', '--hook'], { input: JSON.stringify(event) }),
      after() {
        if (statSync(bed.touchLog).size <= size) throw new Error('no touch row was written');
        truncateSync(bed.touchLog, size);
      },
    };
  },
});

// ---- the touch graph -----------------------------------------------------------------------------

// Per session of the largest touch log in daily use: [touches, uses, bash-turn touches, highest seq].
const REAL_SESSIONS = [[16, 1, 523, 35], [7, 0, 4, 24], [16, 2, 815, 42], [3, 1, 9, 25], [0, 0, 909, 8], [0, 0, 12, 9], [0, 1, 1596, 36], [0, 1, 338, 28], [0, 0, 6, 10], [1, 1, 36, 42]];
const stampOf = (i) => new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString().replace('.000Z', 'Z');

export function touchRows(shape) {
  if (shape !== 'real') {
    // One session, one use in three rows, a bash turn over 100 calls now and then.
    return Array.from({ length: Number(shape) }, (_, i) => ({
      ts: stampOf(i), session: 's0', seq: i,
      ...(i % 3 === 0 ? { op: 'use', fact: `fact-${i % 200}`, kind: 'recall_hit' } : { op: 'read', path: `src/f${i % 150}.ts`, ...(i % 101 === 0 ? { via: 'bash-turn', from: i - 100 } : {}) }),
    }));
  }
  const rows = [];
  let p = 0;
  REAL_SESSIONS.forEach(([touches, uses, turns, top], s) => {
    const head = (seq) => ({ ts: stampOf(rows.length), session: `session-${s}-aaaa-bbbb-cccc-ddddeeeeffff`, seq });
    const path = () => `packages/module-${p % 60}/src/component/file-${p++ % 2649}.ts`;
    for (let i = 0; i < touches; i++) rows.push({ ...head(1 + (i * top) / touches | 0), op: 'read', path: path() });
    for (let i = 0; i < uses; i++) rows.push({ ...head(1 + ((i + 1) * top) / (uses + 1) | 0), op: 'use', fact: `fact-${(s + i) % 5}`, kind: 'recall_hit' });
    for (let i = 0; i < turns; i++) rows.push({ ...head(top), op: 'write', path: path(), via: 'bash-turn', from: Math.max(0, top - [1, 4, 4, 30][i % 4]) });
  });
  return rows;
}
const SHAPES = ['real', '1000', '10000'];
const pairs = (weak) => {
  let n = 0;
  for (const facts of weak instanceof Map ? weak.values() : Object.values(weak)) n += facts instanceof Map ? facts.size : Object.keys(facts).length;
  return n;
};

const weakRow = (shape) => ({
  name: `weak-${shape}`,
  issue: '#393',
  async setup({ load }) {
    const { buildWeak } = await load('touch/graph.js');
    const rows = touchRows(shape);
    return {
      run: () => buildWeak(rows),
      after(i, out) {
        if (pairs(out) === 0) throw new Error('no weak edge');
      },
    };
  },
});

/** `TouchGraph.load`: `cached` true when nothing changed, else after one more row in the touch log. */
const loadRow = (shape, cached) => ({
  name: `graph-load-${shape}${cached ? '-cached' : ''}`,
  issue: '#393',
  async setup({ bed, load }) {
    const { TouchGraph } = await load('touch/graph.js');
    const { findRepo } = await load('touch/repo.js');
    const { Memory } = await load('memory/component.js');
    commitProject(bed);
    writeFileSync(bed.touchLog, touchRows(shape).map((r) => `${JSON.stringify(r)}\n`).join(''));
    const layers = Memory.layered(bed.project, { indexBudget: bed.indexBudget }).layerStores();
    const graph = new TouchGraph(bed.home, findRepo(bed.project));
    if (realpathSync(graph.log.path) !== realpathSync(bed.touchLog)) throw new Error('the graph reads another log');
    if (graph.load(layers) === null) throw new Error('no graph');
    const fresh = readFileSync(graph.path, 'utf8');
    const stale = fresh.replace(/"weak_print":"[^"]*"/, '"weak_print":"0:0"');
    if (stale === fresh) throw new Error('weak_print not found');
    return {
      before() {
        writeFileSync(graph.path, cached ? fresh : stale);
      },
      run: () => graph.load(layers),
      after(i, out) {
        if (out === null || pairs(out.weak) === 0) throw new Error('no graph');
        if (readFileSync(graph.path, 'utf8') !== fresh) throw new Error('the graph file is another one');
      },
    };
  },
});

export function commitProject(bed) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: bed.project, stdio: 'ignore' });
  git('add', 'src');
  git('commit', '-q', '-m', 'bench');
}

export const ledgerFiles = (bed) => readdirSync(dirname(bed.ledger)).filter((f) => /^ledger-.*\.json$/.test(f)).map((f) => join(dirname(bed.ledger), f));

export default [
  ...SIZES.map(updateRow),
  hookReadRow(null),
  ...SIZES.map(hookReadRow),
  ...[1, 55, 1000, 10000].map(hookPostRow),
  ...SHAPES.map(weakRow),
  ...SHAPES.map((s) => loadRow(s, false)),
  loadRow('real', true),
];
