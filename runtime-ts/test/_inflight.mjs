/**
 * An expired-wait appender caught mid-flight (#208 items 2-3), for the rewrite tests.
 *
 * It is a separate PROCESS, because the rewrite under test is synchronous and blocks this
 * one. The caller creates the appender's marker `<log>.<pid>.<hex>.writing` first, as an
 * unlocked `append` does before it opens the log; the child then waits for the rewrite's
 * `.keep` link to name a file the log no longer is (the rename happened), appends `chunks` to
 * that old file one write at a time, and removes the marker, as the appender does once its
 * line is written. The rewrite must carry every byte over.
 *
 * The chunks go to the child in a FILE, not on the command line (Windows takes 32,767 characters,
 * a case carries 70,000 bytes) and not on a pipe (a pipe is filled by this process's event loop,
 * which the synchronous rewrite blocks).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHILD = `
const fs = require('node:fs');
const path = require('node:path');
const [log, mark, data] = process.argv.slice(1);
const chunks = JSON.parse(fs.readFileSync(data, 'utf8'));
const dir = path.dirname(log);
const deadline = Date.now() + 10000;
const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
for (;;) {
  if (Date.now() > deadline) break;
  try {
    const keep = fs.readdirSync(dir).find((n) => n.endsWith('.keep'));
    if (keep && fs.statSync(path.join(dir, keep)).ino !== fs.statSync(log).ino) {
      const fd = fs.openSync(path.join(dir, keep), 'a');
      for (const c of chunks) fs.writeSync(fd, Buffer.from(c, 'base64'));
      fs.closeSync(fd);
      break;
    }
  } catch {}
  nap();
}
fs.rmSync(mark, { force: true });
`;

/** Windows takes a command line of 32,767 characters; past that `spawn` fails with ENAMETOOLONG. */
function refuseLongArgv(command) {
  const size = command.join(' ').length;
  if (size > 30_000) throw new Error(`_inflight.mjs inflight(): the command line is ${size} characters, over the 30,000 allowed for Windows; pass the data through a file or stdin`);
}

/** Start the appender; await the returned promise after the rewrite returns. */
export function inflight(log, mark, chunks) {
  const scratch = mkdtempSync(join(tmpdir(), 'bantamkit-inflight-'));
  const data = join(scratch, 'chunks.json');
  writeFileSync(data, JSON.stringify(chunks.map((c) => Buffer.from(c).toString('base64'))));
  const argv = ['-e', CHILD, log, mark, data];
  refuseLongArgv([process.execPath, ...argv]);
  const child = spawn(process.execPath, argv, {
    stdio: 'ignore',
  });
  return new Promise((resolve) =>
    child.on('exit', (code) => {
      rmSync(scratch, { recursive: true, force: true });
      resolve(code);
    }),
  );
}
