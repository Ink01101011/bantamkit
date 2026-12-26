#!/usr/bin/env node
// Times rows over arms (source trees): one long-lived worker per arm, the arms taking turns in rotated order,
// `base` run twice (the A/A column). One JSON line per row and arm on stdout; the comparison on stderr.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as counters from './counters.mjs';
import { PROFILES, makeBed } from './profiles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HELP = `usage: node run.mjs --work DIR --arm base=TREE [--arm name=TREE ...]
  --rows proof[,topic|file]   rows/<topic>.mjs or a path (default proof)
  --row NAME                  only the rows of this name (comma separated)
  --profile real[,k1,k10]     default real
  --n 40  --warmup 10         samples per arm, untimed calls before them
  --wake 1                    untimed calls at the start of each turn
  --seed 1  --out FILE        FILE is appended to as well as stdout`;

export function options(argv) {
  const o = { rows: 'proof', profile: 'real', n: 40, warmup: 10, wake: 1, seed: 1, arm: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!['work', 'arm', 'rows', 'row', 'profile', 'n', 'warmup', 'wake', 'seed', 'out'].includes(key) || argv[i + 1] === undefined) {
      throw new Error(`bad argument ${argv[i]}\n${HELP}`);
    }
    if (key === 'arm') o.arm.push(argv[i + 1]);
    else o[key] = argv[i + 1];
  }
  for (const k of ['n', 'warmup', 'wake', 'seed']) o[k] = Number(o[k]);
  return o;
}

export function quantile(sorted, q) {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo);
}

const rowFile = (spec) => (/[\\/.]/.test(spec) ? resolve(spec) : join(HERE, 'rows', `${spec}.mjs`));

// ---- worker: one arm, one row, one bed -------------------------------------------------------

async function worker() {
  const job = JSON.parse(process.argv[3]);
  const { tree, bed } = job;
  const load = (rel) => import(pathToFileURL(join(tree, 'runtime-ts/dist', rel)).href);
  let counting = false;
  let childCounts = null;
  /** A whole process of the arm's tree: `args` after `node`, script paths relative to runtime-ts/dist. */
  const spawnProduct = ([script, ...args], { input = '', env = {} } = {}) => {
    const file = join(bed.dir, 'child-counts.json');
    const pre = counting ? ['--import', pathToFileURL(join(HERE, 'counters.mjs')).href] : [];
    const got = spawnSync(process.execPath, [...pre, join(tree, 'runtime-ts/dist', script), ...args], {
      input, cwd: bed.project, encoding: 'utf8', maxBuffer: 1 << 26,
      env: { ...process.env, ...env, ...(counting ? { BENCH_COUNT_FILE: file } : {}) },
    });
    if (got.status !== 0) throw new Error(`${script} exited ${got.status}: ${got.stderr}`);
    if (counting) childCounts = JSON.parse(readFileSync(file, 'utf8'));
    return got.stdout;
  };
  const rows = (await import(pathToFileURL(job.file).href)).default;
  const row = await rows[job.index].setup({ tree, bed, load, spawn: spawnProduct });
  let i = 0;
  // The counted call is always call 0, so the counters do not depend on how many calls came before.
  const once = async (timed) => {
    const k = counting ? 0 : i++;
    await row.before?.(k);
    counters.reset();
    const t0 = process.hrtime.bigint();
    const out = await row.run(k);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const got = counting ? (childCounts ?? counters.snapshot()) : null;
    await row.after?.(k, out);
    return timed ? ms : got;
  };
  const say = (value) => process.stdout.write(`@@${JSON.stringify(value)}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    const [cmd, count] = line.split(' ');
    if (cmd === 'warm') {
      for (let k = 0; k < Number(count); k++) await once(true);
      say(null);
    } else if (cmd === 'time') {
      for (let k = 0; k < Number(count); k++) await once(true);
      say(await once(true));
    } else if (cmd === 'count') {
      counting = true;
      counters.install();
      say(await once(false));
    } else break;
  }
  await row.close?.();
  process.exit(0);
}

// ---- parent ------------------------------------------------------------------------------------

export function startWorker(command, args, env, cwd) {
  const child = spawn(command, args, { env, cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (line.startsWith('@@')) waiting.shift()?.resolve(JSON.parse(line.slice(2)));
  });
  child.on('exit', (code) => {
    for (const w of waiting.splice(0)) w.reject(new Error(`worker exited ${code}`));
  });
  return {
    ask: (line) => new Promise((res, rej) => {
      if (child.exitCode !== null) return rej(new Error(`worker exited ${child.exitCode}`));
      waiting.push({ resolve: res, reject: rej });
      child.stdin.write(`${line}\n`);
    }),
    stop: () => new Promise((res) => {
      if (child.exitCode !== null) return res();
      child.on('exit', res);
      child.stdin.end('quit\n');
    }),
  };
}

export function armEnv(home) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BANTAMKIT_|CLAUDE|BENCH_)/.test(k) && k !== 'NODE_OPTIONS'));
  return { ...env, HOME: home };
}

async function main() {
  if (process.argv.includes('--help') || process.argv.length < 3) return console.log(HELP);
  const o = options(process.argv.slice(2));
  const arms = o.arm.map((a) => [a.slice(0, a.indexOf('=')), resolve(a.slice(a.indexOf('=') + 1))]);
  const base = arms.find(([name]) => name === 'base');
  if (!o.work || !base) throw new Error(`--work and --arm base=TREE are needed\n${HELP}`);
  for (const [name, tree] of arms) {
    if (!name || !existsSync(join(tree, 'runtime-ts/dist'))) throw new Error(`arm ${name}: no built runtime-ts in ${tree}`);
  }
  arms.splice(1, 0, ['base-aa', base[1]]);
  const work = resolve(o.work);
  mkdirSync(work, { recursive: true });
  const only = o.row?.split(',');
  const summary = [];
  for (const profile of o.profile.split(',')) {
    if (!PROFILES[profile]) throw new Error(`unknown profile ${profile}`);
    for (const spec of o.rows.split(',')) {
      const file = rowFile(spec);
      const rows = (await import(pathToFileURL(file).href)).default;
      for (const [index, row] of rows.entries()) {
        if ((only && !only.includes(row.name)) || (row.profiles && !row.profiles.includes(profile))) continue;
        const running = [];
        try {
          for (const [name, tree] of arms) {
            const dir = join(work, `bed-${name}`);
            const bed = await makeBed(dir, { profile, seed: o.seed, tree: base[1], verify: name === 'base' });
            const job = JSON.stringify({ file, index, tree, bed });
            const w = startWorker(process.execPath, [fileURLToPath(import.meta.url), '--worker', job], armEnv(bed.home), bed.project);
            running.push({ name, w, dir, times: [] });
          }
          for (const a of running) await a.w.ask(`warm ${o.warmup}`);
          for (let round = 0; round < o.n; round++) {
            for (let k = 0; k < running.length; k++) {
              const a = running[(round + k) % running.length];
              a.times.push(await a.w.ask(`time ${o.wake}`));
            }
          }
          let baseline;
          for (const a of running) {
            const t = [...a.times].sort((x, y) => x - y);
            const line = {
              row: row.name, issue: row.issue, lang: 'node', profile, arm: a.name, n: t.length,
              p50: +quantile(t, 0.5).toFixed(4), p95: +quantile(t, 0.95).toFixed(4), counters: await a.w.ask('count'),
            };
            baseline ??= line;
            console.log(JSON.stringify(line));
            if (o.out) appendFileSync(o.out, `${JSON.stringify(line)}\n`);
            summary.push([line, baseline]);
          }
        } finally {
          for (const a of running) {
            await a.w.stop();
            rmSync(a.dir, { recursive: true, force: true });
          }
        }
      }
    }
  }
  if (!summary.length) throw new Error('no row ran');
  console.error('row | profile | arm | p50 ms | p95 ms | p50 against base');
  for (const [l, b] of summary) {
    const d = l === b ? '' : `${l.p50 >= b.p50 ? '+' : ''}${(((l.p50 - b.p50) / b.p50) * 100).toFixed(1)}% (${(l.p50 - b.p50).toFixed(3)} ms)${l.arm === 'base-aa' ? ' A/A' : ''}`;
    console.error(`${l.row} | ${l.profile} | ${l.arm} | ${l.p50} | ${l.p95} | ${d}`);
  }
}

if (process.argv[1] && basename(process.argv[1]) === 'run.mjs') {
  await (process.argv[2] === '--worker' ? worker() : main());
}
