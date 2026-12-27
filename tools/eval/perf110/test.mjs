#!/usr/bin/env node
// Shows the harness can fail: an arm made 5 ms slower on purpose must be reported slower, the A/A column must not.
//   node test.mjs --work DIR --base TREE [--python PATH]     (TREE from base.mjs)
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (!value('--work') || !value('--base')) {
  console.log('usage: node test.mjs --work DIR --base TREE [--python PATH]');
  process.exit(args.includes('--help') ? 0 : 2);
}
const work = resolve(value('--work'));
const base = resolve(value('--base'));
const slow = join(work, 'slow-tree');
const run = (cmd, argv) => execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26 });

function patch(file, after, until, added) {
  const text = readFileSync(file, 'utf8');
  const from = text.indexOf(after);
  const at = from < 0 ? -1 : text.indexOf(until, from);
  if (at < 0) throw new Error(`no place to patch in ${file}`);
  writeFileSync(file, text.slice(0, at + until.length) + added + text.slice(at + until.length));
}

rmSync(slow, { recursive: true, force: true });
run(process.execPath, [join(HERE, 'base.mjs'), '--out', slow, '--no-build']);
patch(join(slow, 'runtime-ts/src/memory/component.ts'), '\n  recallOutcome(', '): RecallOutcome {\n',
  '    for (const end = performance.now() + 5; performance.now() < end; );\n');
patch(join(slow, 'runtime-py/src/bantamkit/memory/component.py'), '\n    def recall(\n', ') -> str:\n',
  '        import time\n\n        end = time.perf_counter() + 0.005\n        while time.perf_counter() < end:\n            pass\n');
run(process.execPath, [join(HERE, 'base.mjs'), '--build', slow]);

let failed = 0;
for (const [cmd, script] of [[process.execPath, 'run.mjs'], [value('--python') ?? 'python3', 'run.py']]) {
  const lines = run(cmd, [join(HERE, script), '--work', join(work, 'beds'), '--arm', `base=${base}`, '--arm', `slow=${slow}`,
    '--row', 'memory_recall', '--n', '30']).split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  const p50 = Object.fromEntries(lines.map((l) => [l.arm, l.p50]));
  const added = p50.slow - p50.base;
  const aa = p50['base-aa'] - p50.base;
  const ok = added > 4 && added < 8 && Math.abs(aa) < 1;
  failed += ok ? 0 : 1;
  console.log(`${ok ? 'ok' : 'FAIL'} ${script}: the slowed arm reads ${added.toFixed(2)} ms over base (5 ms added), A/A ${aa.toFixed(2)} ms`);
}
rmSync(slow, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
