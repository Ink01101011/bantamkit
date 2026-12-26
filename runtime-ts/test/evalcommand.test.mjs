/** The report and the command line of the eval suite on Node (#316 J105-PT62). */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { Message, Response, Usage } from '../dist/client.js';
import { evalMain } from '../dist/evalcommandseams.js';
import { EvalConfigError } from '../dist/evaltasks.js';
import { formatReport } from '../dist/evalreport.js';

const NEEDED = ['--base-url', 'http://x', '--model', 'm'];
const TASK = `name: one\nfamily: f\nprompt: Say it\nscoring:\n  kind: contains\n  expected: [done]\n`;

/** One command line in a folder of its own: its exit code, its streams and the clients it made. */
async function run(t, argv, given = {}) {
  const folder = fs.mkdtempSync(path.join(tmpdir(), 'evalcommand-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, 'tasks'));
  fs.writeFileSync(path.join(folder, 'tasks', 'one.yaml'), TASK);
  const seen = { folder, out: '', err: '', made: [] };
  const answers = ['done', 'not yet'];
  seen.code = await evalMain(
    argv.map((word) => word.replace('AT', folder)),
    {
      columns: () => 80,
      printHelp: (text) => (seen.out += text),
      printUsage: (text) => (seen.err += text),
      printReport: (rows) => (seen.out += `${formatReport(rows)}\n`),
      makeClient: (...asked) => {
        seen.made.push(asked);
        return {
          chat: async () => new Response(new Message('assistant', answers.shift() ?? 'done'), new Usage(10, 5)),
        };
      },
      ...given,
    },
  );
  return seen;
}

test('a suite writes its rows and its transcripts, and prints its report', async (t) => {
  const argv = [...NEEDED, '--config', 'bare', '--config=lean', '--timeout', '1.5', '--tasks', 'AT/tasks'];
  const seen = await run(t, [...argv, '--json', 'AT/rows.jsonl', '--transcripts', 'AT/deep/tr', '--eval-profile', 'patient']);
  assert.equal(seen.code, 0);
  assert.deepEqual(seen.made, [['http://x', 'm', 1.5]]);
  assert.equal(
    seen.out,
    [
      '| config | score | tokens | score/1k tok |',
      '|---|---|---|---|',
      '| bare | 1/1 | 15 | 66.67 |',
      '| lean | 0/1 | 15 | 0.00 |',
      '',
      'Failure outcomes:',
      '- lean: wrong-answer ×1',
      '',
      'Discriminating tasks: 1/1',
      '| task | bare | lean |',
      '|---|---|---|',
      '| one | 1/1 | 0/1 |',
      '',
    ].join('\n'),
  );
  const rows = fs.readFileSync(path.join(seen.folder, 'rows.jsonl'), 'utf8');
  assert.match(rows, /^\{"task": "one", "config": "bare", "family": "f", "passed": true, "tokens": 15, .*"repeat": 0\}\n\{.*\}\n$/);
  assert.equal(fs.readdirSync(path.join(seen.folder, 'deep', 'tr')).length, 2);
});

test('a usage error ends with 2, the help with 0, and no client is made', async (t) => {
  for (const [argv, said] of [
    [['--model', 'm'], 'the following arguments are required: --base-url'],
    [[...NEEDED, '--repeats', '0'], '--repeats must be >= 1'],
    [[...NEEDED, '--timeout', 'abc'], "argument --timeout: invalid float value: 'abc'"],
    [[...NEEDED, '--config', 'nope'], "argument --config: invalid choice: 'nope' (choose from bare, "],
  ]) {
    const seen = await run(t, argv);
    assert.equal(seen.code, 2);
    assert.ok(seen.err.startsWith('usage: evalrun [-h] --base-url BASE_URL --model MODEL'), seen.err);
    assert.ok(seen.err.includes(`\nevalrun: error: ${said}`), seen.err);
    assert.deepEqual([seen.out, seen.made], ['', []]);
  }
  const help = await run(t, ['--help']);
  assert.deepEqual([help.code, help.err, help.made], [0, '', []]);
  assert.match(help.out, /Run the bantamkit eval suite\./);
});

test('what a file or the suite raises is the caller’s, and the rows file is closed', async (t) => {
  let closed = 0;
  const openRows = () => ({ addRow() {}, closeRows: () => (closed += 1) });
  await assert.rejects(run(t, [...NEEDED, '--tasks', 'AT', '--json', 'AT/r'], { openRows }), EvalConfigError);
  assert.equal(closed, 1);
  await assert.rejects(run(t, [...NEEDED, '--json', 'AT/no/rows.jsonl']), /\[Errno 2\] No such file or directory: /);
});
