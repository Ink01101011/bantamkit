#!/usr/bin/env node
// Lost records of the read ledger when several PROCESSES write it. Not a row file: run it by itself.
//   node hooks.contention.mjs --case CASE --tree TREE --work DIR [--lang node|python|mixed --python PATH]
//     [--py-tree TREE] [--procs 1,8,20] [--writer NAME,..] [--size 1,55] [--reps 20] [--arm NAME] [--out FILE]
// CASE  loop     each process stays alive and sends 20 distinct Reads through the hook's own dispatch
//       process  each process sends 20 distinct Reads, every one a new `--hook` process
//       mixed    ten Reads and ten memory_save results at once, each one `--hook` process
//       writers  one writer (mirror, recall, stop, clear, compact, postcompact) beside ten Reads; after a
//                reset (compact, postcompact) ten more Reads, and nothing from before it may be left
//       kill     ten Reads and five saves at once, each ended by SIGKILL at a random moment one time in two
//       timeout  a writer holds the lock past the wait of a second one, then writes (one case, repeated)
// `--lang mixed` sends every other hook (or runs every other process) with Python.
// One JSON line per repetition (records sent, records lost, ...), then one `summary` line per cell.
// What is on disk is read after one more Read, which is what a later hook of the session sees.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { armEnv, quantile } from '../run.mjs';
import { makeBed, rng } from '../profiles.mjs';
import { addRecord, isSharded, openLedger, readEvent, seedLedger, sidOf, takesChanges } from './hooks.mjs';

const SELF = fileURLToPath(import.meta.url);
const PY_WORKER = join(dirname(SELF), 'hooks.contention.py');
const READS = 20;
const AT = '2026-11-01T00:00:00.000Z';
const WRITERS = ['mirror', 'recall', 'stop', 'clear', 'compact', 'postcompact'];
const RESETS = ['compact', 'postcompact'];

const offset = (proc, i) => 1_000_000 + proc * 1000 + i;
const keyOf = (bed, proc, i) => `${bed.transcript}|${bed.files[0]}|${offset(proc, i)}|`;
const readAt = (bed, proc, i) => readEvent(bed, bed.files[0], { offset: offset(proc, i) });
const eventOf = (bed, name, more = {}) => ({
  hook_event_name: name, session_id: bed.session, transcript_path: bed.transcript, cwd: bed.project, ...more,
});
const saveEvent = (bed, i) => eventOf(bed, 'PostToolUse', { tool_name: 'mcp__bantamkit__memory_save', tool_input: { name: `n-${i}` }, tool_response: {} });
const nativeFact = (bed) => join(bed.home, 'memory', 'lesson.md');
const writerEvent = (bed, writer) => ({
  mirror: () => eventOf(bed, 'PostToolUse', { tool_name: 'Write', tool_input: { file_path: nativeFact(bed), content: 'x' } }),
  recall: () => eventOf(bed, 'UserPromptSubmit', { prompt: 'store recall index budget hook ledger session' }),
  stop: () => eventOf(bed, 'Stop'),
  clear: () => eventOf(bed, 'SessionStart', { source: 'clear' }),
  compact: () => eventOf(bed, 'SessionStart', { source: 'compact' }),
  postcompact: () => eventOf(bed, 'PostCompact'),
})[writer]();

// ---- one long-lived process of the `loop` case, or the holder of the `timeout` case ---------------

async function worker(job) {
  const { bed, tree, proc } = job;
  openLedger();
  const m = await import(pathToFileURL(join(tree, 'runtime-ts/dist/hookadapter.js')).href);
  let unlocked = 0;
  globalThis.benchLock = (lock, held) => {
    if (!held && lock.includes('ledger-')) unlocked++;
  };
  const out = (v) => process.stdout.write(`@@${JSON.stringify(v)}\n`);
  if (job.hold) {
    const key = keyOf(bed, 0, 0);
    const record = { sig: 'x', at: AT, count: 1, refused: false, transcript: bed.transcript, file: bed.files[0] };
    let ms = 0;
    const meanwhile = () => {
      const t0 = performance.now();
      const got = spawnSync(job.hook[0], job.hook.slice(1), { input: JSON.stringify(readAt(bed, 1, 0)), encoding: 'utf8', cwd: bed.project });
      ms = performance.now() - t0;
      if (got.status !== 0 || got.stdout !== '') throw new Error(`hook: ${got.status} ${got.stdout} ${got.stderr}`);
    };
    // The second writer runs while this one decides, that is, while it holds the lock.
    const update = (run, sid, decide) => m.updateLedger(run, sid, (doc) => {
      meanwhile();
      return decide(doc);
    });
    addRecord(update, takesChanges(tree), m.newRun(), sidOf(bed, isSharded(tree), keyOf(bed, 1, 0)), key, record);
    return out({ ms });
  }
  out('ready');
  for await (const _ of createInterface({ input: process.stdin })) break;
  const times = [];
  for (let i = 0; i < READS; i++) {
    const t0 = performance.now();
    m.dispatchHook(m.newRun(), readAt(bed, proc, i), () => null);
    times.push(performance.now() - t0);
  }
  out({ times, unlocked });
  process.exit(0);
}

// ---- parent ---------------------------------------------------------------------------------------

function start(command, args, env, cwd) {
  const child = spawn(command, args, { env, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (l) => {
    if (!l.startsWith('@@')) return;
    const v = JSON.parse(l.slice(2));
    if (waiting.length) waiting.shift().res(v);
    else lines.push(v);
  });
  child.on('exit', (code) => waiting.splice(0).forEach((w) => w.rej(new Error(`worker exited ${code}`))));
  return { child, next: () => (lines.length ? Promise.resolve(lines.shift()) : new Promise((res, rej) => waiting.push({ res, rej }))) };
}

/** One `--hook` process: whether it ended by itself, what it said, how long it took. `kill` ends it after that many ms. */
const hookRun = (hook, input, env, cwd, kill) =>
  new Promise((res, rej) => {
    const t0 = performance.now();
    const child = spawn(hook[0], hook.slice(1), { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = kill === undefined ? null : setTimeout(() => child.kill('SIGKILL'), kill);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => {}); // killed before it read its input
    child.on('error', rej);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (signal === 'SIGKILL' && kill !== undefined) return res({ ok: false, out, ms: performance.now() - t0 });
      if (code === 0 && err === '') return res({ ok: true, out, ms: performance.now() - t0 });
      return rej(new Error(`hook exited ${code} ${signal}: ${err}`));
    });
    child.stdin.end(JSON.stringify(input));
  });

function age(p) {
  const old = Date.now() / 1000 - 60;
  utimesSync(p, old, old);
}

async function main() {
  const a = {};
  for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].slice(2)] = process.argv[i + 1];
  if (!a.case || !a.tree || !a.work) return console.log(readFileSync(SELF, 'utf8').split('\n').slice(1, 15).join('\n'));
  const tree = resolve(a.tree);
  const pyTree = resolve(a['py-tree'] ?? a.tree);
  const lang = a.lang ?? 'node';
  const sharded = isSharded(tree);
  const work = resolve(a.work);
  mkdirSync(work, { recursive: true });
  const bed = await makeBed(join(work, 'bed'), { profile: 'real', tree, verify: false });
  const hooks = dirname(bed.ledger);
  const log = join(hooks, 'hook-log.jsonl');
  mkdirSync(join(bed.home, 'memory'), { recursive: true });
  writeFileSync(join(bed.home, 'memory', 'MEMORY.md'), '# Memory index\n');
  writeFileSync(nativeFact(bed), '---\nname: lesson\ndescription: a lesson of its own\nmetadata:\n  type: feedback\n---\n\nThe lesson.\n');
  writeFileSync(bed.transcript, '{"type":"tool_use"}\n'.repeat(25));
  const env = armEnv(bed.home);
  if (lang !== 'node') Object.assign(env, { PYTHONPATH: join(pyTree, 'runtime-py/src'), PYTHONPYCACHEPREFIX: join(work, 'pycache') });
  const commands = {
    node: [process.execPath, join(tree, 'runtime-ts/dist/cli.js'), '--hook'],
    python: [a.python, '-m', 'bantamkit.mcpserver', '--hook'],
  };
  const langOf = (i) => (lang === 'mixed' ? ['node', 'python'][i % 2] : lang);
  const send = (event, i = 0, kill) => hookRun(commands[langOf(i)], event, env, bed.project, kill);
  const files = () => readdirSync(hooks).filter((f) => f.startsWith('ledger-'));
  const clean = () => files().forEach((f) => rmSync(join(hooks, f), { force: true }));
  const main_ = new RegExp(`^ledger-${bed.session}(-[0-9a-f])?\\.json$`);
  const readAll = () => {
    const all = { reads: {}, saved: 0, injected: {}, stopNudged: false };
    for (const f of files().filter((x) => main_.test(x))) {
      const doc = JSON.parse(readFileSync(join(hooks, f), 'utf8'));
      Object.assign(all.reads, doc.reads);
      Object.assign(all.injected, doc.injected);
      all.saved += doc.saved ?? 0;
      all.stopNudged ||= !!doc.stopNudged;
    }
    return all;
  };
  const random = rng(Number(a.seed ?? 1));
  const reps = Number(a.reps ?? 20);
  const single = { mixed: [20], writers: [10], kill: [15], timeout: [2] }[a.case];
  const procList = single ?? (a.procs ?? '1,8,20').split(',').map(Number);
  const cells = [];
  for (const size of (a.size ?? '55').split(',').map(Number)) {
    for (const procs of procList) {
      for (const writer of a.case === 'writers' ? (a.writer?.split(',') ?? WRITERS) : [null]) cells.push({ size, procs, writer });
    }
  }
  const emit = (line) => {
    console.log(JSON.stringify(line));
    if (a.out) appendFileSync(a.out, `${JSON.stringify(line)}\n`);
  };

  for (const { size, procs, writer } of cells) {
    const head = { case: a.case, ...(writer ? { writer } : {}), lang, arm: a.arm ?? (takesChanges(tree) ? 'cand' : 'base'), size, procs };
    const total = {};
    const walls = [];
    let repsWithLoss = 0;
    for (let rep = 0; rep < reps; rep++) {
      seedLedger(bed, size, sharded);
      const seeded = Object.keys(readAll().reads);
      if (writer === 'clear' || RESETS.includes(writer)) {
        const doc = JSON.parse(readFileSync(bed.ledger, 'utf8'));
        writeFileSync(bed.ledger, JSON.stringify({ ...doc, injected: { [bed.transcript]: { sentinel: AT } } }));
      }
      const sent = [];
      let gone = []; // records made before a reset: none may be left
      let times = [];
      let unlocked = null;
      let savesSent = 0;
      let answeredDeny = 0;
      const extra = {};
      const tally = (runs) => {
        for (const r of runs) {
          times.push(r.ms);
          if (r.out.includes('"deny"')) answeredDeny++;
        }
      };
      const reads = (proc, n) => Array.from({ length: n }, (_, i) => send(readAt(bed, proc, i), i));
      const keys = (proc, n) => Array.from({ length: n }, (_, i) => keyOf(bed, proc, i));
      const job = (proc, more = {}) => {
        const which = langOf(proc);
        const j = JSON.stringify({ bed, tree: which === 'python' ? pyTree : tree, proc, hook: commands[which], ...more });
        return which === 'python' ? [a.python, [PY_WORKER, j]] : [process.execPath, [SELF, '--worker', j]];
      };
      let t0 = performance.now();
      if (a.case === 'loop') {
        const ws = Array.from({ length: procs }, (_, p) => start(...job(p), env, bed.project));
        for (const w of ws) await w.next();
        t0 = performance.now();
        for (const w of ws) w.child.stdin.end('go\n');
        const got = await Promise.all(ws.map((w) => w.next()));
        times = got.flatMap((g) => g.times);
        unlocked = got.reduce((n, g) => n + g.unlocked, 0);
        for (let p = 0; p < procs; p++) sent.push(...keys(p, READS));
      } else if (a.case === 'process') {
        await Promise.all(Array.from({ length: procs }, async (_, p) => {
          for (let i = 0; i < READS; i++) {
            tally([await send(readAt(bed, p, i), p)]);
            sent.push(keyOf(bed, p, i));
          }
        }));
      } else if (a.case === 'mixed') {
        savesSent = 10;
        const runs = await Promise.all(Array.from({ length: 20 }, (_, p) => send(p % 2 ? saveEvent(bed, p) : readAt(bed, p, 0), p >> 1)));
        tally(runs.filter((_, p) => p % 2 === 0));
        for (let p = 0; p < 20; p += 2) sent.push(keyOf(bed, p, 0));
      } else if (a.case === 'writers') {
        const reset = RESETS.includes(writer);
        if (reset) {
          tally([await send(readAt(bed, 7, 0))]);
          gone = [...seeded, keyOf(bed, 7, 0)];
        }
        const writing = send(writerEvent(bed, writer), rep);
        const beside = reads(0, 10);
        await writing;
        if (reset) {
          tally(await Promise.all(reads(1, 10)));
          sent.push(...keys(1, 10));
        } else sent.push(...seeded, ...keys(0, 10));
        tally(await Promise.all(beside));
      } else if (a.case === 'kill') {
        // The moment is drawn over the life of a hook of that language in a burst.
        const after = (i) => {
          const [low, high] = langOf(i) === 'node' ? [20, 150] : [60, 500];
          return random() < 0.5 ? low + random() * (high - low) : undefined;
        };
        const reading = Array.from({ length: 10 }, (_, i) => send(readAt(bed, 0, i), i, after(i)));
        const saving = Array.from({ length: 5 }, (_, i) => send(saveEvent(bed, i), i, after(i)));
        const read = await Promise.all(reading);
        const saved = await Promise.all(saving);
        sent.push(...seeded, ...keys(0, 10).filter((_, i) => read[i].ok));
        savesSent = saved.filter((r) => r.ok).length; // those that answered; a killed one may count too
        times = [...read, ...saved].map((r) => r.ms);
        const left = (end) => files().filter((f) => f.endsWith(end));
        extra.killed = [...read, ...saved].filter((r) => !r.ok).length;
        extra.lockByKill = left('.lock').length;
        extra.tmpByKill = left('.tmp').length;
        // What time would do: the dead holder's lock turns stale, and a later session start takes the temps.
        for (const f of [...left('.lock'), ...left('.tmp')]) age(join(hooks, f));
        await send(eventOf(bed, 'SessionStart', { source: 'startup' }));
      } else if (a.case === 'timeout') {
        const w = start(...job(0, { hold: true }), env, bed.project);
        times = [(await w.next()).ms];
        sent.push(keyOf(bed, 0, 0), keyOf(bed, 1, 0));
      } else throw new Error(`unknown case ${a.case}`);
      walls.push(performance.now() - t0);

      // A file that left the window must not be refused: asked before anything else writes the ledger.
      const first = `${bed.transcript}|${bed.files[0]}||`;
      const deniedOld = RESETS.includes(writer) ? Number((await send(readEvent(bed, bed.files[0]))).out.includes('"deny"')) : 0;
      const late = files().filter((f) => /\.\d+\.[0-9a-f]{8}\.late\.json$/.test(f)).length;
      await send(readAt(bed, 999, rep));
      const all = readAll();
      const has = (k) => Object.hasOwn(all.reads, k);
      const lost = sent.filter((k) => !has(k)).length;
      // The allowed Read just above records `first` anew: that one is not a record left over.
      const stale = gone.filter((k) => has(k) && (k !== first || deniedOld)).length;
      const shownBefore = !!all.injected[bed.transcript]?.sentinel;
      const effectLost = writer === null ? 0 : Number(!{
        mirror: () => all.saved === 1,
        recall: () => Object.keys(all.injected[bed.transcript] ?? {}).length > 0,
        stop: () => all.stopNudged,
        clear: () => !shownBefore,
        compact: () => !shownBefore,
        postcompact: () => !shownBefore,
      }[writer]());
      const errors = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /"event": ?"error"/.test(l)).length : 0;
      const savesLost = savesSent ? Math.max(0, savesSent - all.saved) : 0;
      const counts = {
        sent: sent.length, lost, savesSent, savesLost, stale, deniedOld, effectLost, answeredDeny, errors, lateBeforeNext: late,
        tmpLeft: files().filter((f) => f.endsWith('.tmp')).length,
        locksLeft: files().filter((f) => f.endsWith('.lock')).length,
        ...extra,
      };
      for (const [k, v] of Object.entries(counts)) total[k] = (total[k] ?? 0) + v;
      if (lost || savesLost || stale || deniedOld || effectLost) repsWithLoss++;
      times.sort((x, y) => x - y);
      emit({
        ...head, rep, ...counts, unlocked, wall: +walls.at(-1).toFixed(1), p50: +quantile(times, 0.5).toFixed(2),
        p95: +quantile(times, 0.95).toFixed(2), max: +times.at(-1).toFixed(1),
      });
      clean();
      if (existsSync(log)) truncateSync(log, 0);
    }
    walls.sort((x, y) => x - y);
    emit({ summary: true, ...head, reps, ...total, repsWithLoss, wallP50: +quantile(walls, 0.5).toFixed(1) });
  }
  rmSync(work, { recursive: true, force: true });
}

if (process.argv[2] === '--worker') await worker(JSON.parse(process.argv[3]));
else await main();
