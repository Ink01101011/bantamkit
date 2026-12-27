// A save and the recall after it, as an index update that touches only what changed would move them: by the process that
// saved, by one that holds no index, and by one that holds an older one. With DELTA_OUT=FILE every timed save appends
// one line with its own time and the part of it spent in the refresh of the hot index;
//   node rows/delta.mjs --share FILE [warmup]     medians of those lines
// A tree is an arm of run.mjs: 1.0.0, or any later or patched one.
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PROFILES = ['real', 'k1', 'k10'];
const NAME = 'merge-bench-new-fact'; // sorts near the middle of the generated names

/**
 * save: 'new' | 'update' | null; recall: 'same' (the saving object) | 'cold' (a new one) | 'other' (one that held the
 * index from before the save) | null; coldSave: the save too comes from a new object.
 */
const row = (name, { save = null, recall = null, coldSave = false }) => ({
  name,
  issue: '400',
  profiles: PROFILES,
  async setup({ tree, bed, load }) {
    const { Memory } = await load('memory/component.js');
    const open = () => Memory.layered(bed.project, { indexBudget: bed.indexBudget });
    const memory = open();
    const other = open();
    const index = memory.store.index();
    index.refresh('fast');
    const file = (n) => join(bed.store, 'facts', `${n}.md`);
    const target = [...bed.names].sort()[Math.floor(bed.names.length / 2)];
    const original = readFileSync(file(target));
    const indexMd = join(bed.store, 'index.md');
    const kept = [indexMd, bed.usageLog].map((f) => [f, readFileSync(f)]);
    const queries = [bed.queries[0], bed.queries[1], bed.queries[4]];
    let saver = memory;
    let reader = memory;
    let inRefresh = 0;
    let calls = 0;
    const timed = (store) => {
      const idx = store.index();
      if (idx.timedRefresh) return;
      idx.timedRefresh = true;
      const real = idx.refresh.bind(idx);
      idx.refresh = (mode) => {
        const t0 = process.hrtime.bigint();
        const got = real(mode);
        inRefresh += Number(process.hrtime.bigint() - t0) / 1e6;
        return got;
      };
    };
    return {
      before() {
        saver = coldSave ? open() : memory;
        if (process.env.DELTA_OUT) timed(saver.store);
        reader = recall === 'cold' ? open() : recall === 'other' ? other : saver;
        inRefresh = 0;
      },
      run(i) {
        const t0 = process.hrtime.bigint();
        let reply = '';
        if (save === 'new') {
          reply = saver.save('project', NAME, `qx${i}a qx${i}b qx${i}c qx${i}d`, 'one short body line', [bed.names[0]], ['bench']);
        } else if (save === 'update') {
          reply = saver.save('project', target, `updated${i} qy${i}a qy${i}b qy${i}c`, 'the new body line', [], ['bench']);
        }
        const saved = Number(process.hrtime.bigint() - t0) / 1e6;
        const refreshed = inRefresh;
        const hits = recall === null ? null : reader.recallOutcome(queries[i % queries.length], 3, 0, true).returned;
        return { reply, saved, refreshed, hits };
      },
      after(i, { reply, saved, refreshed, hits }) {
        if (save !== null && !reply.startsWith("saved '")) throw new Error(`save answered ${reply.slice(0, 200)}`);
        if (recall !== null && hits !== 3) throw new Error(`recall returned ${hits}, not 3`);
        if (process.env.DELTA_OUT && save !== null) {
          appendFileSync(process.env.DELTA_OUT, `${JSON.stringify({ arm: basename(tree), profile: bed.profile, row: name, call: calls, saved, refreshed })}\n`);
        }
        calls++;
        if (save === 'new') rmSync(file(NAME));
        else if (save === 'update') writeFileSync(file(target), original);
        for (const [f, data] of kept) writeFileSync(f, data);
        index.refresh('fast');
        if (recall === 'other') other.store.index().refresh('fast');
      },
    };
  },
});

export default [
  row('save_new', { save: 'new' }),
  row('save_update', { save: 'update' }),
  row('save_new_cold', { save: 'new', coldSave: true }),
  row('save_recall', { save: 'new', recall: 'same' }),
  row('save_recall_cold', { save: 'new', recall: 'cold' }),
  row('save_recall_other', { save: 'new', recall: 'other' }),
  row('recall_held', { recall: 'same' }),
  row('recall_cold', { recall: 'cold' }),
];

const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Per arm, profile and row: the save, the refresh in it, and the median share. The counted last call is left out. */
function share(path, warmup) {
  const groups = new Map();
  for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
    const x = JSON.parse(line);
    const key = [x.arm, x.profile, x.row].join(' ');
    (groups.get(key) ?? groups.set(key, []).get(key)).push(x);
  }
  for (const [key, all] of groups) {
    const t = all.filter((x) => x.call >= warmup);
    console.log(JSON.stringify({
      key, n: t.length, save: +median(t.map((x) => x.saved)).toFixed(3), refresh: +median(t.map((x) => x.refreshed)).toFixed(3),
      share: +median(t.map((x) => x.refreshed / x.saved)).toFixed(3),
    }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--share') share(process.argv[3], Number(process.argv[4] ?? 10));
  else console.log('usage: node rows/delta.mjs --share FILE [warmup]');
}
