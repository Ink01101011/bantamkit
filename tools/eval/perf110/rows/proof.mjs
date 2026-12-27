// The two proof rows: memory_recall on a reused Memory, and MemoryStore.save of a new fact.
import { readFileSync, rmSync, truncateSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rewind = (file) => {
  const size = existsSync(file) ? statSync(file).size : 0;
  return () => {
    if (existsSync(file)) truncateSync(file, size);
  };
};

export default [
  {
    name: 'memory_recall',
    issue: 'proof',
    async setup({ bed, load }) {
      const { Memory } = await load('memory/component.js');
      const memory = Memory.layered(bed.project, { indexBudget: bed.indexBudget });
      const reset = rewind(bed.usageLog);
      return {
        run: (i) => memory.recall(bed.queries[i % bed.queries.length]),
        after(i, reply) {
          if (!reply) throw new Error('empty reply');
          reset();
        },
      };
    },
  },
  {
    name: 'memory_save',
    issue: 'proof',
    async setup({ bed, load }) {
      const { MemoryStore } = await load('memory/store.js');
      const store = new MemoryStore(bed.store, { indexBudget: bed.indexBudget });
      const index = join(bed.store, 'index.md');
      const before = readFileSync(index);
      const reset = rewind(bed.usageLog);
      const name = (i) => `bench-new-fact-${i}`;
      return {
        run: (i) => store.save('project', name(i), `qx${i}a qx${i}b qx${i}c new fact`, 'one short body line', [bed.names[0]], ['bench']),
        after(i, result) {
          if (result.status !== 'saved') throw new Error(`save answered ${result.status}`);
          rmSync(join(bed.store, 'facts', `${name(i)}.md`));
          writeFileSync(index, before);
          reset();
        },
      };
    },
  },
];
