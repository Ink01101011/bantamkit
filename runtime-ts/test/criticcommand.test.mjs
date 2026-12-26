/**
 * The command of the perturbation bar on Node (#316 J105-PT66). Its bytes are compared with Python's in
 * `runtime-py/tests/test_critictable_port.py`; here is a run through the files and what only Node does.
 */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { Message, Response, Usage } from '../dist/client.js';
import { criticMain } from '../dist/criticcommandseams.js';

const RUBRIC = fileURLToPath(new URL('../../assets/rubrics/task-completion.yaml', import.meta.url));

/** A folder with one transcript, and one command line run over it with a scripted critic. */
async function run(t, argv, given = {}) {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'criticcommand-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, 't'));
  const transcript = { task: 'nav-prod-port', repeat: 0, seed: 7, output: 'the prod port is 8443' };
  fs.writeFileSync(path.join(folder, 't', 'one.json'), JSON.stringify(transcript));
  fs.writeFileSync(path.join(folder, 'afile'), 'x');
  const seen = { folder, out: '', err: '', made: [] };
  seen.status = await criticMain(
    ['--rubric', `a=${RUBRIC}`, '--transcripts', path.join(folder, 't'), '--base-url', 'http://x', '--model', 'm',
      ...argv.map((word) => word.replace('AT', folder))],
    {
      columns: () => 80,
      printError: (line) => (seen.err += `${line}\n`),
      printTable: async (table) => ((seen.out += table), null),
      makeClient: (...asked) => {
        seen.made.push(asked);
        return {
          model: 'm',
          seed: null,
          _response_format_unsupported: false,
          chat: async () => new Response(new Message('assistant', '{"score": 9, "feedback": "ok"}'), new Usage(10, 5)),
        };
      },
      ...given,
    },
  );
  return seen;
}

test('a measured run writes its rows, its summary and its table', async (t) => {
  const seen = await run(t, ['--identity-only', '--json', 'AT/out/rows.jsonl', '--summary', 'AT/out/summary.json']);
  assert.equal(seen.status, 0, seen.err);
  assert.deepEqual(seen.made, [['http://x', 'm', 60]]);
  const rows = fs.readFileSync(path.join(seen.folder, 'out', 'rows.jsonl'), 'utf8').trimEnd().split('\n');
  assert.equal(rows.length, 5);
  assert.equal(JSON.parse(rows[0]).point, 'identity');
  const summary = JSON.parse(fs.readFileSync(path.join(seen.folder, 'out', 'summary.json'), 'utf8'));
  assert.equal(summary.requests, 5);
  assert.match(seen.out, /\| a \| nav-prod-port \| 0 \| 7 \| 1\/1 \|/);
});

test('a summary that cannot be written is status 4 and the table is still printed', async (t) => {
  const seen = await run(t, ['--identity-only', '--summary', 'AT/afile/summary.json']);
  assert.equal(seen.status, 4);
  assert.match(seen.err, /^error: measured, but the summary could not be written to .*File exists/);
  assert.match(seen.out, /requests: 5/);
});

test('a table that was not delivered is status 5, which outranks 4', async (t) => {
  const seen = await run(t, ['--identity-only', '--summary', 'AT/afile/summary.json'], {
    printTable: async () => 'no room',
  });
  assert.equal(seen.status, 5);
  assert.match(seen.err, /could not be rendered on stdout: no room\. /);
});

test('the help of a reader that has gone is no error', { skip: process.platform === 'win32' }, () => {
  const module = new URL('../dist/criticcommandseams.js', import.meta.url).href;
  const script = `const { criticMain } = await import(${JSON.stringify(module)});
process.exitCode = await criticMain(['-h']);`;
  const shell = 'exec "$0" --input-type=module -e "$1" 1<"$2"';
  const done = spawnSync('/bin/sh', ['-c', shell, process.execPath, script, '/dev/null'], { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stderr);
});
