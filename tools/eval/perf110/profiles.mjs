// Beds for the speed harness: HOME, project, store, touch log, usage log and hook ledger, from a profile and a seed.
// Facts are written with the given tree's own serializer (formatFact) and index.md with its indexText(), not through
// save(), which would take minutes at 10,000 facts; the bed is then linted by the same tree.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PROFILES = {
  // real: the largest store in daily use that was measured. full: short lines, 180 of them near the 24,000 byte budget.
  real: { live: 97, archived: 80, ledger: 55, touch: 4300, usage: 525, indexBudget: 24_000, desc: 145 },
  full: { live: 180, archived: 12, ledger: 55, touch: 4300, usage: 525, indexBudget: 24_000, desc: 68 },
  k1: { live: 1000, archived: 50, ledger: 55, touch: 4300, usage: 525, indexBudget: 1_000_000, desc: 150 },
  k10: { live: 10000, archived: 200, ledger: 55, touch: 4300, usage: 525, indexBudget: 10_000_000, desc: 150 },
};

// Fact file sizes in bytes at quantiles 0, .25, .5, .75, .95, 1, as measured on a store in daily use.
const SIZES = [[0, 750], [0.25, 1080], [0.5, 1275], [0.75, 1630], [0.95, 2300], [1, 3370]];
const EN = ('store recall index budget hook ledger session release branch merge review gate worktree runtime parser ' +
  'cache lock atomic rename timeout retry schema token usage commit deploy server client proxy queue worker ' +
  'config profile layer digest stale fresh error success latency memory graph touch bench arm compile').split(' ');
const TH = ['ความจำ', 'ค้นหา', 'บันทึก', 'ทดสอบ', 'ความเร็ว', 'ผลลัพธ์', 'ไฟล์', 'ระบบ', 'แก้ไข', 'ตรวจสอบ',
  'เจ้าของ', 'งาน', 'รอบ', 'ก่อน', 'หลัง', 'ต้อง', 'ห้าม', 'ใช้', 'ปล่อย', 'สาขา'];
const TYPES = ['feedback', 'project', 'project', 'reference', 'user'];
const BASE_TIME = Date.UTC(2026, 10, 1);

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bytes = (s) => Buffer.byteLength(s, 'utf8');
const stamp = (ms) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export async function makeBed(dir, { profile = 'real', seed = 1, tree, verify = true } = {}) {
  const spec = PROFILES[profile];
  if (!spec) throw new Error(`unknown profile ${profile}; have ${Object.keys(PROFILES).join(', ')}`);
  if (!tree) throw new Error('makeBed needs the tree whose serializer writes the facts');
  const load = (rel) => import(pathToFileURL(join(resolve(tree), 'runtime-ts/dist', rel)).href);
  const { formatFact } = await load('memory/factfile.js');
  const { MemoryStore } = await load('memory/store.js');

  const r = rng(seed * 7919 + spec.live);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const words = (limit) => {
    let out = pick(EN);
    for (;;) {
      const next = `${out} ${r() < 0.3 ? pick(TH) : pick(EN)}`;
      if (bytes(next) > limit) return out;
      out = next;
    }
  };
  const sizeAt = (q) => {
    const i = SIZES.findIndex(([p]) => p >= q);
    if (i <= 0) return SIZES[0][1];
    const [p0, v0] = SIZES[i - 1];
    const [p1, v1] = SIZES[i];
    return Math.round(v0 + ((q - p0) / (p1 - p0)) * (v1 - v0));
  };

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const root = realpathSync(dir);
  const home = join(root, 'home');
  const project = join(root, 'project');
  const store = join(project, '.bantamkit', 'memory');
  const bk = join(home, '.bantamkit');
  for (const d of [join(store, 'facts'), join(store, 'archive'), join(project, 'src'), join(bk, 'touch'), join(bk, 'usage'), join(bk, 'hooks')]) {
    mkdirSync(d, { recursive: true });
  }
  execFileSync('git', ['init', '-q', project], { env: { ...process.env, HOME: home } });

  const names = [];
  const archivedNames = [];
  const total = spec.live + spec.archived;
  for (let i = 0; i < total; i++) {
    const archived = i >= spec.live;
    const name = `${pick(EN)}-${pick(EN)}-${pick(EN)}-${i}`;
    const fact = {
      name,
      description: words(spec.desc),
      type: pick(TYPES),
      created: stamp(BASE_TIME - Math.floor(r() * 200) * 86_400_000).slice(0, 10),
      last_recalled: null,
      links: names.length && r() < 0.4 ? [pick(names)] : [],
      keywords: r() < 0.7 ? [pick(EN), pick(TH), pick(EN)] : [],
      body: '',
    };
    if (r() < 0.2) fact.extra = [['aliases', [`${pick(EN)} ${pick(EN)}`, pick(TH)]]];
    const want = sizeAt(r());
    const head = bytes(formatFact(fact));
    const lines = [];
    let have = head;
    while (have < want - 20) {
      const line = words(Math.min(90, want - have));
      lines.push(line);
      have += bytes(line) + 1;
    }
    fact.body = lines.join('\n') || words(40);
    writeFileSync(join(store, archived ? 'archive' : 'facts', `${name}.md`), formatFact(fact));
    (archived ? archivedNames : names).push(name);
  }
  const s = new MemoryStore(store, { indexBudget: spec.indexBudget });
  const index = s.indexText();
  writeFileSync(join(store, 'index.md'), index);
  if (bytes(index) > spec.indexBudget) throw new Error(`index ${bytes(index)} bytes is over the budget ${spec.indexBudget}`);

  const sha16 = (p) => createHash('sha256').update(p, 'utf8').digest('hex').slice(0, 16);
  const usageLog = join(bk, 'usage', `${sha16(realpathSync(store))}.jsonl`);
  const usage = [];
  for (let i = 0; i < spec.usage; i++) {
    const ts = stamp(BASE_TIME - (spec.usage - i) * 3_600_000);
    const fact = pick(names);
    const q = r();
    if (q < 0.47) usage.push({ ts, fact, kind: 'save', keywords: [pick(EN), pick(TH)] });
    else if (q < 0.75) usage.push({ ts, fact, kind: 'recall_hit' });
    else if (q < 0.88) usage.push({ ts, fact, kind: 'body_read' });
    else usage.push({ ts, fact, kind: 'folded', weight: Math.round(r() * 300) / 100, last: ts });
  }
  const jsonl = (rows) => rows.map((x) => JSON.stringify(x) + '\n').join('');
  writeFileSync(usageLog, jsonl(usage));

  const paths = Array.from({ length: Math.round(spec.touch * 0.6) }, (_, i) => `src/${pick(EN)}/${pick(EN)}-${i}.ts`);
  const repoId = sha16(project);
  const touchLog = join(bk, 'touch', `${repoId}.jsonl`);
  const touch = [];
  for (let i = 0; i < spec.touch; i++) {
    const head = { ts: stamp(BASE_TIME - (spec.touch - i) * 60_000), session: `session-${Math.floor((i * 10) / spec.touch)}`, seq: i % 400 };
    if (r() < 0.1) touch.push({ ...head, op: 'use', fact: pick(names), kind: 'recall_hit' });
    else touch.push({ ...head, op: pick(['read', 'read', 'read', 'edit', 'write']), path: pick(paths) });
  }
  writeFileSync(touchLog, jsonl(touch));

  // One session's read ledger over files that exist, so a repeated read of one of them matches its record.
  const session = 'bench-session';
  const transcript = join(home, 'transcript.jsonl');
  writeFileSync(transcript, '');
  const reads = {};
  const files = [];
  for (let i = 0; i < spec.ledger; i++) {
    const file = join(project, 'src', `read-${i}.ts`);
    writeFileSync(file, `export const v${i} = '${words(600)}';\n`);
    const st = statSync(file);
    reads[`${transcript}|${file}||`] = { sig: `${st.mtimeMs}|${st.size}`, at: stamp(BASE_TIME), count: 1, refused: false, transcript, file };
    files.push(file);
  }
  const ledger = join(bk, 'hooks', `ledger-${session}.json`);
  writeFileSync(ledger, JSON.stringify({ reads }));

  if (verify) {
    const { facts, skipped } = s.readableFacts();
    if (skipped.length || facts.length !== spec.live) throw new Error(`bed not read back: ${facts.length} facts, skipped ${JSON.stringify(skipped.slice(0, 3))}`);
    const archived = s.archived();
    if (archived.length !== spec.archived) throw new Error(`bed archive not read back: ${archived.length}`);
    s.lint(); // throws on any finding
  }

  // Queries: words that match, one exact name, one miss, one Thai.
  const queries = [`${EN[0]} ${EN[1]}`, `${EN[8]} ${EN[9]} ${EN[10]}`, names[Math.floor(names.length / 2)], 'zzz-no-such-thing', `${TH[0]} ${EN[2]}`];
  const bed = {
    dir: root, home, project, store, profile, seed, indexBudget: spec.indexBudget, session, transcript, repoId,
    touchLog, usageLog, ledger, names, archivedNames, files, queries,
    counts: { live: spec.live, archived: spec.archived, ledger: spec.ledger, touch: spec.touch, usage: spec.usage, indexBytes: bytes(index) },
  };
  writeFileSync(join(root, 'bed.json'), JSON.stringify(bed));
  return bed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const a = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((x) => x.trim().split(' ')));
  if (!a.dir || !a.tree) {
    console.log('usage: node profiles.mjs --dir DIR --tree TREE [--profile real|k1|k10] [--seed 1]');
    process.exit(a.dir || a.tree ? 2 : 0);
  }
  const bed = await makeBed(a.dir, { profile: a.profile ?? 'real', seed: Number(a.seed ?? 1), tree: a.tree });
  console.log(JSON.stringify(bed.counts));
}
