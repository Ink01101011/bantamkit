#!/usr/bin/env node
/**
 * `bantamkit-memory` on Node: the host over `process` and the error edge. The command itself is
 * `command.ts`, written once for both runtimes (#316 J105-PT29); the Python host is
 * `runtime-py/src/bantamkit/memory/__main__.py`.
 */
import { terminalColumns } from '../terminalwidth.js';
import { runCommand } from './command.js';

/** A reader that closed the pipe wants no more of the answer; unheard, its `error` is exit 1. */
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE') throw e;
  });
}

export function main(argv: readonly string[]): number {
  return runCommand(argv, {
    out: (text: string): void => {
      process.stdout.write(text);
    },
    err: (text: string): void => {
      process.stderr.write(text);
    },
    columns: terminalColumns,
    stop: (code: number): number => code,
  });
}

process.exitCode = main(process.argv.slice(2));
