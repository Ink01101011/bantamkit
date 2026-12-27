// The write side: one save (new, update, with queries), 10 and 50 saves in a row and an upper bound for a batch of
// them, the operations that write several facts (merge, archive), and stamped recall with read-repair.
// The hot index is built in every setup, as a store that has answered a recall has one.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ALL = ['real', 'full', 'k1', 'k10'];
const MANY = ['real', 'full', 'k1'];

const factPath = (bed, name) => join(bed.store, 'facts', `${name}.md`);

/** A Memory on the bed with its hot index built, and `reset()` that puts every file this module writes back. */
async function open(bed, load, budget = bed.indexBudget) {
  const { Memory } = await load('memory/component.js');
  const memory = Memory.layered(bed.project, { indexBudget: budget });
  const store = memory.store;
  store.index().refresh('fast');
  const indexMd = join(bed.store, 'index.md');
  const index = readFileSync(indexMd);
  const usage = readFileSync(bed.usageLog);
  const reset = () => {
    writeFileSync(indexMd, index);
    writeFileSync(bed.usageLog, usage);
    rmSync(join(bed.home, '.bantamkit', 'queries'), { recursive: true, force: true });
    store.index().refresh('fast');
  };
  return { memory, store, reset };
}

const newName = (j) => `bench-new-fact-${j}`;
const newArgs = (bed, tag, j) => ['project', newName(j), `qx${tag}x${j}a qx${tag}x${j}b qx${tag}x${j}c qx${tag}x${j}d`,
  'one short body line', [bed.names[0]], ['bench']];
const saved = (reply) => {
  if (!reply.startsWith("saved '")) throw new Error(`save answered ${reply.slice(0, 200)}`);
};

const single = (name, make) => ({
  name,
  issue: '390',
  profiles: ALL,
  async setup({ bed, load }) {
    const { memory, reset } = await open(bed, load);
    const { args, undo } = make(bed);
    return {
      run: (i) => memory.save(...args(i)),
      after(i, reply) {
        saved(reply);
        undo();
        reset();
      },
    };
  },
});

const fresh = (queries) => (bed) => ({
  args: (i) => {
    const [type, name, description, body, links, keywords] = newArgs(bed, i, 0);
    return [type, name, description, body, links, keywords, queries];
  },
  undo: () => rmSync(factPath(bed, newName(0))),
});

const update = (bed) => {
  const name = bed.names[Math.floor(bed.names.length / 2)];
  const original = readFileSync(factPath(bed, name));
  return {
    args: (i) => ['project', name, `updated${i} qy${i}a qy${i}b qy${i}c`, 'the new body line', [], ['bench']],
    undo: () => writeFileSync(factPath(bed, name), original),
  };
};

/**
 * Upper bound for a batch: the facts are read once, each save checks and renders against that list, and the hot
 * index is refreshed once at the end. It assumes one writer and no outside edit; it is not a design.
 */
function batched(store, work) {
  const { facts, writeFact, afterWrite } = store;
  let held = null;
  store.facts = function (findings, skipped) {
    held ??= facts.call(this, findings, skipped);
    return held;
  };
  store.writeFact = function (fact) {
    writeFact.call(this, fact);
    const source = join(this.root, 'facts', `${fact.name}.md`);
    held = [...held.filter((f) => f.source !== source), { ...fact, source }].sort((a, b) => (a.source < b.source ? -1 : 1));
  };
  store.afterWrite = () => {};
  try {
    work();
  } finally {
    delete store.facts;
    delete store.writeFact;
    delete store.afterWrite;
  }
  store.afterWrite();
}

const inARow = (count, batch) => ({
  name: `save${count}${batch ? '_batch' : ''}`,
  issue: '395',
  profiles: MANY,
  async setup({ bed, load }) {
    const { memory, store, reset } = await open(bed, load, bed.indexBudget * 2);
    const all = (i) => {
      const replies = [];
      for (let j = 0; j < count; j++) replies.push(memory.save(...newArgs(bed, i, j)));
      return replies;
    };
    return {
      run(i) {
        if (!batch) return all(i);
        let replies;
        batched(store, () => {
          replies = all(i);
        });
        return replies;
      },
      after(i, replies) {
        replies.forEach(saved);
        for (let j = 0; j < count; j++) rmSync(factPath(bed, newName(j)));
        reset();
      },
    };
  },
});

/** Put the named facts back from where an archive or a merge moved them. */
const unarchive = (bed, names) => {
  for (const name of names) renameSync(join(bed.store, 'archive', `${name}.md`), factPath(bed, name));
};

const merge3 = {
  name: 'merge3',
  issue: '395',
  profiles: MANY,
  async setup({ bed, load }) {
    const { store, reset } = await open(bed, load, bed.indexBudget * 2);
    const names = bed.names.slice(3, 6);
    return {
      run: (i) => store.merge(names, newName(0), 'project', `qm${i}a qm${i}b qm${i}c qm${i}d`, 'merged body', null, null, true),
      after() {
        rmSync(factPath(bed, newName(0)));
        unarchive(bed, names);
        reset();
      },
    };
  },
};

const archive10 = {
  name: 'archive10',
  issue: '395',
  profiles: MANY,
  async setup({ bed, load }) {
    const { store, reset } = await open(bed, load);
    const names = bed.names.slice(10, 20);
    return {
      run: () => names.forEach((name) => store.archive(name)),
      after() {
        unarchive(bed, names);
        reset();
      },
    };
  },
};

/** Stamped recall over a usage log of `rows` lines, with every fact holding keywords or none holding any. */
const repair = (rows, keywords, k) => ({
  name: `recall_${keywords ? 'kw' : 'nokw'}_u${rows}_k${k}`,
  issue: '391',
  profiles: ['real', 'k1'],
  async setup({ bed, load }) {
    const { formatFact } = await load('memory/factfile.js');
    const { MemoryStore } = await load('memory/store.js');
    const reader = new MemoryStore(bed.store, { indexBudget: bed.indexBudget });
    const { facts } = reader.readableFacts();
    for (const fact of facts) {
      writeFileSync(fact.source, formatFact({ ...fact, keywords: keywords ? ['store', 'recall'] : [] }));
    }
    // A fifth of the rows are saves with no keywords, so nothing is restored and no fact file is written.
    const log = Array.from({ length: rows }, (_, i) => JSON.stringify({
      ts: '2026-10-25T12:00:00Z', fact: bed.names[i % bed.names.length], kind: i % 5 === 0 ? 'save' : 'recall_hit',
      ...(i % 5 === 0 ? { keywords: [] } : {}),
    })).join('\n') + '\n';
    mkdirSync(dirname(bed.usageLog), { recursive: true });
    writeFileSync(bed.usageLog, log);
    const { memory } = await open(bed, load);
    const queries = [bed.queries[0], bed.queries[1], bed.queries[4]];
    const before = readdirSync(join(bed.store, 'facts')).map((f) => readFileSync(join(bed.store, 'facts', f), 'utf8')).join('');
    let calls = 0;
    return {
      run: (i) => memory.recallOutcome(queries[i % queries.length], k, 0, true),
      after(i, outcome) {
        if (outcome.returned !== k) throw new Error(`recall returned ${outcome.returned}, not ${k}`);
        writeFileSync(bed.usageLog, log);
        calls++;
      },
      close() {
        const now = readdirSync(join(bed.store, 'facts')).map((f) => readFileSync(join(bed.store, 'facts', f), 'utf8')).join('');
        if (now !== before) throw new Error(`a fact file changed during ${calls} recalls`);
      },
    };
  },
});

export default [
  single('save_new', fresh(null)),
  single('save_update', update),
  single('save_new_queries', fresh(['how is the bench fact saved', 'bench fact question'])),
  inARow(10, false),
  inARow(10, true),
  inARow(50, false),
  inARow(50, true),
  merge3,
  archive10,
  ...[525, 1000, 4000].flatMap((rows) => [repair(rows, false, 3), repair(rows, false, 10), repair(rows, true, 3)]),
];
