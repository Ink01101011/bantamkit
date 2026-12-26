/**
 * The host of the perturbation bar's command on Node (#316 J105-PT66). This file is NOT compiled:
 * `criticcommand.ts` has the parser and the order of a run, and the Python command module has the
 * Python host.
 */
import { closeSync, openSync, writeFileSync, writeSync } from 'node:fs';

import { OpenAICompatible, type ModelClient } from './client.js';
import { pyJsonDumps, pyStr } from './contractseams.js';
import { type CriticHost, type CriticRows, runCriticCommand } from './criticcommand.js';
import { loadManifest } from './criticpoints.js';
import { run } from './criticrun.js';
import { type ReplayRow, summarize } from './criticstats.js';
import { exitStatus, formatTable } from './critictable.js';
import { parseRubricArg } from './criticvariants.js';
import { loadCases } from './criticverdict.js';
import { asPyOSError, pyMkdirParents, pyOSErrorMessage, pyParent } from './memory/pyfs.js';
import { dumpJsValue } from './pyjson.js';
import { terminalColumns } from './terminalwidth.js';

function writeAll(fd: number, text: string): void {
  const data = Buffer.from(text);
  for (let at = 0; at < data.length; ) at += writeSync(fd, data, at);
}

function openRows(path: string): CriticRows {
  pyMkdirParents(pyParent(path));
  const fd = named(path, () => openSync(path, 'a'));
  return {
    addRow: (row: ReplayRow) => writeAll(fd, `${pyJsonDumps(row.row())}\n`),
    closeRows: () => closeSync(fd),
  };
}

/** Runs `call`; an error of the file system becomes CPython's `OSError`, naming `path`. */
function named<T>(path: string, call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw error instanceof Error && 'errno' in error ? asPyOSError(error, path) : error;
  }
}

function writeSummary(path: string, summary: unknown): string | null {
  const folder = pyParent(path);
  try {
    named(folder, () => pyMkdirParents(folder));
    const text = `${dumpJsValue(summary, { indent: 2 })}\n`;
    const fd = named(path, () => openSync(path, 'w'));
    try {
      named(path, () => writeFileSync(fd, text));
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof Error && 'errno' in error) return error.message;
    throw error;
  }
  return null;
}

/**
 * Write the table and wait for it to leave. A reader that has gone (`EPIPE`) was owed nothing; any
 * other failure of the stream is a report that could not be rendered.
 */
function printTable(table: string): Promise<string | null> {
  return new Promise((resolve) => {
    const failed = (error: NodeJS.ErrnoException): void => {
      resolve(error.code === 'EPIPE' ? null : pyOSErrorMessage(error));
    };
    // The stream also emits `error`, which without a listener ends the process.
    process.stdout.once('error', failed);
    process.stdout.write(`${table}\n`, (error) => {
      if (error) failed(error);
      else {
        process.stdout.off('error', failed);
        resolve(null);
      }
    });
  });
}

/** As argparse writes its help: a stream that is gone is no error. */
function printHelp(text: string): void {
  process.stdout.once('error', () => {});
  process.stdout.write(text);
}

/**
 * Run the perturbation bar as the Python command does and answer the exit status. What is not a
 * `BantamError` rejects. `given` puts a caller's own part in the place of one of the host's, as
 * `prog` or `makeClient`.
 */
export async function criticMain(argv: readonly string[], given: Partial<CriticHost> = {}): Promise<number> {
  let made: OpenAICompatible | null = null;
  const host: CriticHost = {
    prog: 'criticreplay',
    printHelp,
    printUsage: (text) => void process.stderr.write(text),
    printError: (line) => void process.stderr.write(`${line}\n`),
    columns: terminalColumns,
    parseRubric: parseRubricArg,
    loadManifest: (path, rubricName) => loadManifest(path, rubricName),
    loadCases: (directory, tasks) => loadCases(directory, tasks),
    makeClient: (baseUrl, model, timeout) => (made = new OpenAICompatible(baseUrl, model, { timeoutMs: timeout * 1000 })),
    openRows,
    run: (client, variants, manifest, cases, options) => run(client as ModelClient, variants, manifest, cases, options),
    summarize,
    writeSummary,
    formatTable: (summary) => formatTable(summary as Parameters<typeof formatTable>[0]),
    printTable,
    exitStatus,
    ...given,
  };
  try {
    return (await runCriticCommand(argv, host)) ?? 0;
  } finally {
    // Its kept connections would hold the process open.
    (made as OpenAICompatible | null)?.close();
  }
}
