/**
 * The host of the eval command on Node (#316 J105-PT62). This file is NOT compiled: `evalcommand.ts`
 * has the parser and the order of a run, and the Python host is `bantamkit/evalrun.py`'s `main`.
 */
import { closeSync, openSync, writeSync } from 'node:fs';

import { type ModelClient, OpenAICompatible } from './client.js';
import { pyJsonDumps } from './contractseams.js';
import { type EvalHost, type RowsFile, runEvalCommand } from './evalcommand.js';
import { runSuite, type TaskResult } from './evalloop.js';
import { formatReport } from './evalreport.js';
import { asPyOSError, pyMkdirParents } from './memory/pyfs.js';
import { loadProfile } from './profile.js';
import { terminalColumns } from './terminalwidth.js';

function openRows(path: string): RowsFile {
  let fd: number;
  try {
    fd = openSync(path, 'a');
  } catch (error) {
    throw asPyOSError(error, path, undefined, 'crt');
  }
  return {
    addRow: (row) => {
      const line = Buffer.from(`${pyJsonDumps({ ...(row as TaskResult) })}\n`);
      for (let at = 0; at < line.length; ) at += writeSync(fd, line, at);
    },
    closeRows: () => closeSync(fd),
  };
}

/**
 * Run the eval suite as `python -m bantamkit.evalrun` does and answer the exit code. What the suite
 * raises rejects. `given` puts a caller's own part in the place of one of the host's, as `prog` or
 * `makeClient`.
 */
export async function evalMain(argv: readonly string[], given: Partial<EvalHost> = {}): Promise<number> {
  let made: OpenAICompatible | null = null;
  const host: EvalHost = {
    prog: 'evalrun',
    printHelp: (text) => void process.stdout.write(text),
    printUsage: (text) => void process.stderr.write(text),
    columns: terminalColumns,
    makeClient: (baseUrl, model, timeout) => (made = new OpenAICompatible(baseUrl, model, { timeoutMs: timeout * 1000 })),
    openRows,
    makeFolder: pyMkdirParents,
    readProfile: (name) => loadProfile(name),
    runPlannedSuite: (client, plan, rows) =>
      runSuite(client as ModelClient, { ...plan, onResult: rows === null ? null : (row: TaskResult) => rows.addRow(row) }),
    printReport: (results) => void process.stdout.write(`${formatReport(results as TaskResult[])}\n`),
    ...given,
  };
  try {
    return (await runEvalCommand(argv, host)) ?? 0;
  } finally {
    // Its kept connections would hold the process open.
    (made as OpenAICompatible | null)?.close();
  }
}
