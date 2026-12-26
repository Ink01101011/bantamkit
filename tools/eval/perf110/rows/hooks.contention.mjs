#!/usr/bin/env node
// Lost records of the read ledger when several PROCESSES write it. Not a row file: run it by itself.
//   node hooks.contention.mjs --case CASE --tree TREE --work DIR [--lang python --python PATH]
//     [--procs 1,8,20] --size 55 --reps 20 --out FILE
// CASE  loop     each process stays alive and sends 20 distinct Reads through the hook's own dispatch
//       process  each process sends 20 distinct Reads, every one a new `--hook` process
//       mixed    ten Reads and ten memory_save results at once, each one `--hook` process
//       timeout  a writer holds the lock past the wait of a second one, then writes (one case, repeated)
// One JSON line per repetition: records sent, records lost, updates that ran without the lock.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { armEnv, quantile } from '../run.mjs';
import { makeBed } from '../profiles.mjs';
import { isSharded, ledgerFiles, openLedger, readEvent, seedLedger, sidOf } from './hooks.mjs';

const SELF = fileURLToPath(import.meta.url);
const PY_WORKER = join(dirname(SELF), 'hooks.contention.py');
const READS = 20;

const offset = (proc, i) => 1_000_000 + proc * 1000 + i;
const keyOf = (bed, proc, i) => `${bed.transcript}|${bed.files[0]}|${offset(proc, i)}|`;
const saveEvent = (bed, i) => ({
  hook_event_name: 'PostToolUse', tool_name: 'mcp__bantamkit__memory_save', session_id: bed.session,
  transcript_path: bed.transcript, cwd: bed.project, tool_input: { name: `n-${i}` }, tool_response: {},
});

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
    let ms = 0;
    m.updateLedger(m.newRun(), sidOf(bed, isSharded(tree), keyOf(bed, 1, 0)), (doc) => {
      const t0 = performance.now();
      const got = spawnSync(job.hook[0], job.hook.slice(1), { input: JSON.stringify(readEvent(bed, bed.files[0], { offset: offset(1, 0) })), encoding: 'utf8', cwd: bed.project });
      ms = performance.now() - t0;
      if (got.status !== 0 || got.stdout !== '') throw new Error(`hook: ${got.status} ${got.stdout} ${got.stderr}`);
      doc.reads[key] = { sig: 'x', at: '2026-11-01T00:00:00.000Z', count: 1, refused: false, transcript: bed.transcript, file: bed.files[0] };
      return true;
    });
    return out({ ms });
  }
  out('ready');
  for await (const _ of createInterface({ input: process.stdin })) break;
  const times = [];
  for (let i = 0; i < READS; i++) {
    const t0 = performance.now();
    m.dispatchHook(m.newRun(), readEvent(bed, bed.files[0], { offset: offset(proc, i) }), () => null);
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

const hookProcess = (hook, input, env, cwd) =>
  new Promise((res, rej) => {
    const t0 = performance.now();
    const child = spawn(hook[0], hook.slice(1), { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.stdout.resume();
    child.on('error', rej);
    child.on('close', (code) => (code === 0 && err === '' ? res(performance.now() - t0) : rej(new Error(`hook exited ${code}: ${err}`))));
    child.stdin.end(JSON.stringify(input));
  });

async function main() {
  const a = {};
  for (let i = 2; i < process.argv.length; i += 2) a[process.argv[i].slice(2)] = process.argv[i + 1];
  if (!a.case || !a.tree || !a.work) return console.log(readFileSync(SELF, 'utf8').split('\n').slice(1, 10).join('\n'));
  const tree = resolve(a.tree);
  const python = a.lang === 'python';
  const sharded = isSharded(tree);
  const work = resolve(a.work);
  mkdirSync(work, { recursive: true });
  const bed = await makeBed(join(work, 'bed'), { profile: 'real', tree, verify: false });
  const env = armEnv(bed.home);
  if (python) Object.assign(env, { PYTHONPATH: join(tree, 'runtime-py/src'), PYTHONPYCACHEPREFIX: join(work, 'pycache') });
  const hook = python ? [a.python, '-m', 'bantamkit.mcpserver', '--hook'] : [process.execPath, join(tree, 'runtime-ts/dist/cli.js'), '--hook'];
  const size = Number(a.size ?? 55);
  const readAll = () => {
    const all = { reads: {}, saved: 0 };
    for (const f of ledgerFiles(bed)) {
      const doc = JSON.parse(readFileSync(f, 'utf8'));
      Object.assign(all.reads, doc.reads);
      all.saved += doc.saved ?? 0;
    }
    return all;
  };
  for (const procs of a.case === 'timeout' || a.case === 'mixed' ? [a.case === 'timeout' ? 2 : 20] : (a.procs ?? '1,8,20').split(',').map(Number)) {
    for (let rep = 0; rep < Number(a.reps ?? 20); rep++) {
      const ledger = seedLedger(bed, size, sharded);
      const before = Object.keys(readAll().reads).length;
      const job = (proc, more = {}) => {
        const j = JSON.stringify({ bed, tree, proc, hook, ...more });
        return python ? [a.python, [PY_WORKER, j]] : [process.execPath, [SELF, '--worker', j]];
      };
      const sent = [];
      let times = [];
      let unlocked = null;
      let savesSent = 0;
      let t0 = performance.now();
      if (a.case === 'loop') {
        const ws = Array.from({ length: procs }, (_, p) => start(...job(p), env, bed.project));
        for (const w of ws) await w.next();
        t0 = performance.now();
        for (const w of ws) w.child.stdin.end('go\n');
        const got = await Promise.all(ws.map((w) => w.next()));
        times = got.flatMap((g) => g.times);
        unlocked = got.reduce((n, g) => n + g.unlocked, 0);
        for (let p = 0; p < procs; p++) for (let i = 0; i < READS; i++) sent.push(keyOf(bed, p, i));
      } else if (a.case === 'process') {
        await Promise.all(Array.from({ length: procs }, async (_, p) => {
          for (let i = 0; i < READS; i++) {
            times.push(await hookProcess(hook, readEvent(bed, bed.files[0], { offset: offset(p, i) }), env, bed.project));
            sent.push(keyOf(bed, p, i));
          }
        }));
      } else if (a.case === 'mixed') {
        savesSent = 10;
        times = await Promise.all(Array.from({ length: 20 }, (_, p) => {
          if (p % 2) return hookProcess(hook, saveEvent(bed, p), env, bed.project);
          sent.push(keyOf(bed, p, 0));
          return hookProcess(hook, readEvent(bed, bed.files[0], { offset: offset(p, 0) }), env, bed.project);
        }));
      } else if (a.case === 'timeout') {
        const w = start(...job(0, { hold: true }), env, bed.project);
        times = [(await w.next()).ms];
        sent.push(keyOf(bed, 0, 0), keyOf(bed, 1, 0));
      } else throw new Error(`unknown case ${a.case}`);
      const wall = performance.now() - t0;
      const all = readAll();
      const lost = sent.filter((k) => !Object.hasOwn(all.reads, k)).length;
      const left = ledgerFiles(bed).filter((f) => existsSync(`${f}.lock`)).length;
      times.sort((x, y) => x - y);
      const line = {
        case: a.case, lang: python ? 'python' : 'node', arm: a.arm ?? (sharded ? 'cand' : 'base'), size, procs, rep, sent: sent.length, lost,
        seededLost: before - (Object.keys(all.reads).length - (sent.length - lost)), unlocked,
        ...(savesSent ? { savesSent, savesLost: savesSent - all.saved } : {}),
        locksLeft: left, wall: +wall.toFixed(1), p50: +quantile(times, 0.5).toFixed(2), p95: +quantile(times, 0.95).toFixed(2),
        max: +times.at(-1).toFixed(1),
      };
      console.log(JSON.stringify(line));
      if (a.out) appendFileSync(a.out, `${JSON.stringify(line)}\n`);
      ledger.restore();
      for (const f of ledgerFiles(bed)) if (sharded) rmSync(f);
    }
  }
  rmSync(work, { recursive: true, force: true });
}

if (process.argv[2] === '--worker') await worker(JSON.parse(process.argv[3]));
else await main();
