// Recall on a store that holds saved queries (`~/.bantamkit/queries`), through `Memory`, as the tool and the hook ask.
// `queries_<share>_<kind>_<new|reused>[_stamped]`: saved queries on <share>% of the facts, and a prompt of known reach.
// `queries_reach<p>_<new|reused>`: a word that <p>% of the facts hold, saved queries on 27%: where few rows stop paying.
// `queries_changed_<kind>`: the saved queries are written again before each call, so nothing held can be used.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { QUERIES, tagFacts, writeQueries } from './read.mjs';

export const REACH = [10, 20, 30, 50, 70, 100];

/** The words `reach<p>` on the first `p` of every hundred facts. */
function tagReach(bed) {
  bed.names.forEach((name, i) => {
    const words = REACH.filter((p) => i % 100 < p).map((p) => `reach${p}`).join(' ');
    const file = join(bed.store, 'facts', `${name}.md`);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^(description: .*)$/m, `$1 ${words}`));
  });
}

const sidecar = (bed) => {
  const id = createHash('sha256').update(bed.store).digest('hex').slice(0, 16);
  return join(bed.home, '.bantamkit', 'queries', `${id}.json`);
};

async function ready({ bed, load }, share, reach) {
  tagFacts(bed);
  if (reach) tagReach(bed);
  writeQueries(bed, share / 100);
  const { Memory } = await load('memory/component.js');
  const make = () => new Memory(bed.store, { indexBudget: bed.indexBudget });
  make().store.index().refresh('full');
  return make;
}

const row = (name, share, kind, { reused = false, stamped = false, reach = 0, changed = false } = {}) => ({
  name,
  issue: '396',
  async setup(ctx) {
    const make = await ready(ctx, share, reach);
    const held = make();
    // Without keywords in the log no hit is repaired: a repair writes a fact, which is not what these rows time.
    const log = readFileSync(ctx.bed.usageLog, 'utf8').replace(/,"keywords":\[[^\]]*\]/g, '');
    writeFileSync(ctx.bed.usageLog, log);
    const file = sidecar(ctx.bed);
    const text = readFileSync(file, 'utf8');
    return {
      before(i) {
        if (!changed) return;
        writeFileSync(file, text.replace('how ', `how${'x'.repeat(i % 7)} `));
      },
      run(i) {
        const memory = reused ? held : make();
        return memory.recallOutcome(reach ? `reach${reach}` : QUERIES[kind](ctx.bed, i), null, undefined, stamped);
      },
      after(i, got) {
        if (kind === 'miss' ? got.returned !== 0 : got.returned < 1) throw new Error(`${name} call ${i} answered ${got.returned}`);
        if (stamped) writeFileSync(ctx.bed.usageLog, log);
      },
    };
  },
});

const KINDS = ['rare', 'medium', 'broad', 'miss'];
const rows = [];
for (const share of [27, 100]) {
  for (const reused of [false, true]) {
    for (const stamped of [false, true]) {
      for (const kind of KINDS) {
        const name = `queries_${share}_${kind}_${reused ? 'reused' : 'new'}${stamped ? '_stamped' : ''}`;
        rows.push(row(name, share, kind, { reused, stamped }));
      }
    }
  }
}
for (const reused of [false, true]) {
  for (const reach of REACH) rows.push(row(`queries_reach${reach}_${reused ? 'reused' : 'new'}`, 27, 'reach', { reused, reach }));
}
for (const share of [27, 100]) rows.push(row(`queries_${share}_changed_rare`, share, 'rare', { reused: true, changed: true }));
export default rows;
