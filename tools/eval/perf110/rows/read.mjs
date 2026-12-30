// The read side: lookup by exact name and recall of a rare, medium, broad, missing and Thai query, on a new store
// object and on a reused one, with and without the usage stamp; a mixed workload, through the store and through
// `Memory`; recall by file; memory_recall over MCP and the
// prompt hook as whole processes. A new store object still shares the module, so it is not a new process.
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

/** Words of known reach: `topic<i % 100> service<i % 50>` on every description (about 3% of a large store). */
export function tagFacts(bed) {
  bed.names.forEach((name, i) => {
    const file = join(bed.store, 'facts', `${name}.md`);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^(description: .*)$/m, `$1 topic${i % 100} service${i % 50}`));
  });
}

/** A queries sidecar over the first `share` of the facts, six prompts each, as saves with `queries` leave it. */
export function writeQueries(bed, share) {
  const facts = {};
  bed.names.slice(0, Math.round(bed.names.length * share)).forEach((name, i) => {
    const [a, b, c] = name.split('-');
    const queries = [`how ${a} ${b}`, `why ${b} ${c}`, `${a} topic${i % 100}`, `แก้ไข ${a} ยังไง`, `ผลลัพธ์ ${c}`, `ทดสอบ ${b} ${a}`];
    facts[name] = { queries, sha: createHash('sha1').update(readFileSync(join(bed.store, 'facts', `${name}.md`))).digest('hex') };
  });
  const dir = join(bed.home, '.bantamkit', 'queries');
  mkdirSync(dir, { recursive: true });
  const id = createHash('sha256').update(bed.store).digest('hex').slice(0, 16);
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ facts, v: 1 }));
}

const THAI = ['ความจำ index', 'ค้นหา', 'ทดสอบ ความเร็ว', 'ห้าม deploy'];
const BROAD = ['store', 'recall index', 'budget hook ledger', 'session release'];
/** Query `i` of a kind. The last part of a bed's fact name is its number: a word one fact holds. */
export const QUERIES = {
  exact: (bed, i) => bed.names[(i * 227) % bed.names.length],
  exactmiss: (_bed, i) => `no-such-fact-${i}`,
  rare: (bed, i) => `${(i * 227) % bed.names.length}`,
  medium: (_bed, i) => `topic${i % 100} service${i % 50}`,
  broad: (_bed, i) => BROAD[i % BROAD.length],
  miss: (_bed, i) => `zzznothing${i}`,
  thai: (_bed, i) => THAI[i % THAI.length],
};
const isExact = (kind) => kind.startsWith('exact');

const rewind = (file) => {
  const size = existsSync(file) ? statSync(file).size : 0;
  return () => {
    if (existsSync(file)) truncateSync(file, size);
  };
};

async function ready({ bed, load }) {
  tagFacts(bed);
  const { MemoryStore } = await load('memory/store.js');
  const make = () => new MemoryStore(bed.store, { create: false, indexBudget: bed.indexBudget });
  make().index().refresh('full');
  return make;
}

const readRow = (kind, reused, stamped) => ({
  name: `read_${kind}_${reused ? 'reused' : 'new'}${stamped ? '_stamped' : ''}`,
  issue: isExact(kind) ? '394' : '396',
  async setup(ctx) {
    const make = await ready(ctx);
    const reset = rewind(ctx.bed.usageLog);
    const held = make();
    const hits = kind === 'exact' ? 1 : isExact(kind) || kind === 'miss' ? 0 : null;
    return {
      run(i) {
        const store = reused ? held : make();
        const q = QUERIES[kind](ctx.bed, i);
        return isExact(kind) ? store.lookup(q, stamped) : store.recall(q, 3, stamped);
      },
      after(i, got) {
        const n = isExact(kind) ? Number(got !== null) : got.length;
        if (hits === null ? n < 1 : n !== hits) throw new Error(`${kind} call ${i} answered ${n}`);
        if (stamped) reset();
      },
    };
  },
});

// 30% exact (a third of them misses), 30% rare, 20% medium, 10% broad, 10% miss.
const MIX = ['exactmiss', 'exact', 'exact', 'rare', 'rare', 'rare', 'medium', 'medium', 'broad', 'miss'];
const mixedRow = (reused) => ({
  name: `mixed_${reused ? 'reused' : 'new'}`,
  issue: '398',
  async setup(ctx) {
    const make = await ready(ctx);
    const held = make();
    return {
      run(i) {
        const store = reused ? held : make();
        const kind = MIX[i % MIX.length];
        const q = QUERIES[kind](ctx.bed, i);
        return isExact(kind) ? store.lookup(q, false) : store.recall(q, 3, false);
      },
    };
  },
});

/** A profile layer of a few facts beside the bed's project store: what a user's own habits add. */
function writeProfile(bed) {
  const dir = join(bed.home, '.bantamkit', 'memory', 'facts');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 10; i++) {
    writeFileSync(join(dir, `profile-habit-${i}.md`), `---\nname: profile-habit-${i}\ndescription: habit ${i} topic${i} service${i}\n` +
      "type: user\ncreated: '2026-08-01'\nlast_recalled: null\nlinks: []\nkeywords: [habit]\n---\n\nkeep it\n");
  }
}

// The same shares through `Memory`, as memory_recall asks: the layers, the saved queries, the walk by name and the
// count of each layer's facts are all in it.
const memoryRow = (reused) => ({
  name: `mixed_memory_${reused ? 'reused' : 'new'}`,
  issue: '398',
  async setup(ctx) {
    await ready(ctx);
    writeQueries(ctx.bed, 0.27);
    writeProfile(ctx.bed);
    const { Memory } = await ctx.load('memory/component.js');
    const make = () => Memory.layered(ctx.bed.project, { indexBudget: ctx.bed.indexBudget });
    const held = make();
    held.recallOutcome('store', null, 0, false); // the profile layer's index is built before a timed call
    if (held.queriesCoverage()[0] === 0) throw new Error('the saved queries are not those of this store');
    const kind = (i) => MIX[i % MIX.length];
    return {
      run(i) {
        return (reused ? held : make()).recallOutcome(QUERIES[kind(i)](ctx.bed, i), null, 0, false);
      },
      after(i, got) {
        const want = { exact: got.lookup === 'hit', exactmiss: got.lookup === 'miss', miss: got.returned === 0 };
        if (got.layers !== 2 || !(want[kind(i)] ?? got.returned > 0)) throw new Error(`${kind(i)} call ${i}: ${got.status} ${got.lookup}`);
      },
    };
  },
});

const LINKED = 20;
/** `memory_recall` with `file` on a tracked file that some facts name, the graph built before the timed calls. */
const relatedRow = {
  name: 'related',
  issue: '398',
  async setup(ctx) {
    ctx.bed.names.forEach((name, i) => {
      if (i % 4) return;
      const file = join(ctx.bed.store, 'facts', `${name}.md`);
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^(description: .*)$/m, `$1 src/read-${(i / 4) % LINKED}.ts`));
    });
    await ready(ctx);
    const git = (...args) => execFileSync('git', ['-c', 'user.email=b@b', '-c', 'user.name=b', '-c', 'commit.gpgsign=false',
      '-C', ctx.bed.project, ...args], { stdio: 'pipe', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
    git('add', 'src');
    git('commit', '-qm', 'the files of the bench');
    const { Memory } = await ctx.load('memory/component.js');
    const mem = Memory.layered(ctx.bed.project, { indexBudget: ctx.bed.indexBudget });
    mem.recallFile('read-0.ts');
    return {
      run: (i) => mem.recallFile(`read-${i % LINKED}.ts`),
      after(i, got) {
        if (got.status !== 'answered') throw new Error(`related call ${i}: ${got.reply.slice(0, 200)}`);
      },
    };
  },
};

/** A server of the arm's tree in the bed's project, and one JSON-RPC request at a time. */
function serve({ bed, tree }) {
  const env = { ...process.env, BANTAMKIT_UPDATE_CHECK: '0' };
  const child = spawn(process.execPath, [join(tree, 'runtime-ts/dist/cli.js')], { cwd: bed.project, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const got = JSON.parse(line);
    waiting.get(got.id)?.(got);
    waiting.delete(got.id);
  });
  let id = 0;
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const ask = (method, params) => new Promise((res) => {
    id += 1;
    waiting.set(id, res);
    send({ id, method, params });
  });
  return {
    async open() {
      await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '1' } });
      send({ method: 'notifications/initialized' });
    },
    recall: (query) => ask('tools/call', { name: 'memory_recall', arguments: { query } }),
    close: () => new Promise((res) => {
      child.on('exit', res);
      child.stdin.end();
      child.kill();
    }),
  };
}

const answered = (got) => {
  if (!got.result || got.result.isError || !got.result.content[0].text) throw new Error(JSON.stringify(got).slice(0, 300));
};
const TOOL_KINDS = ['exact', 'medium', 'broad', 'thai'];

const mcpRow = (first, queries) => ({
  name: `mcp_recall_${first ? 'first' : 'later'}${queries ? '_queries' : ''}`,
  issue: '398',
  async setup(ctx) {
    await ready(ctx);
    if (queries) writeQueries(ctx.bed, queries);
    const reset = rewind(ctx.bed.usageLog);
    let server = serve(ctx);
    await server.open();
    await server.recall('store');
    const query = (i) => QUERIES[TOOL_KINDS[i % TOOL_KINDS.length]](ctx.bed, i);
    return {
      async before() {
        if (!first) return;
        await server.close();
        server = serve(ctx);
        await server.open();
      },
      run: (i) => server.recall(query(i)),
      after(_i, got) {
        answered(got);
        reset();
      },
      close: () => server.close(),
    };
  },
});

const hookRow = (queries) => ({
  name: `hook_prompt${queries ? '_queries' : ''}`,
  issue: '398',
  async setup(ctx) {
    await ready(ctx);
    if (queries) writeQueries(ctx.bed, queries);
    // A fact shown in a session is not shown again: every call finds the session as the bed left it.
    const ledger = readFileSync(ctx.bed.ledger);
    const prompts = ['why does the recall index go stale after a release', 'แก้ไข deploy ที่ค้าง ยังไง', 'topic7 service7 status'];
    return {
      run: (i) => ctx.spawn(['cli.js', '--hook'], {
        input: JSON.stringify({
          hook_event_name: 'UserPromptSubmit', session_id: ctx.bed.session, transcript_path: ctx.bed.transcript,
          cwd: ctx.bed.project, prompt: prompts[i % prompts.length],
        }),
      }),
      after(_i, out) {
        if (!out.includes('additionalContext')) throw new Error(`hook said ${out.slice(0, 200)}`);
        writeFileSync(ctx.bed.ledger, ledger);
        rmSync(ctx.bed.ledger.replace(/\.json$/, '.turn.json'), { force: true });
      },
    };
  },
});

const rows = [];
for (const stamped of [false, true]) {
  for (const reused of [false, true]) {
    for (const kind of Object.keys(QUERIES)) if (!(stamped && (kind === 'exactmiss' || kind === 'miss'))) rows.push(readRow(kind, reused, stamped));
  }
}
// The share of facts with saved queries: about a quarter in the largest store in daily use.
export default [
  ...rows, mixedRow(false), mixedRow(true), memoryRow(false), memoryRow(true), relatedRow,
  mcpRow(true, 0), mcpRow(false, 0), mcpRow(true, 0.27), mcpRow(false, 0.27), hookRow(0), hookRow(0.27),
];
