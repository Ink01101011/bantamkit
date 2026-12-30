// Counts what one call does on the file system, by wrapping node:fs. Installed only after the timed runs (or, in a
// spawned process, by --import with BENCH_COUNT_FILE set). A nested call made by a wrapped one is not counted.
import fs, { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const FACT = /[\\/](facts|archive)[\\/][^\\/]+\.md$/;
const zero = () => ({ factReads: 0, reads: 0, bytesRead: 0, filesWritten: 0 });
let now = zero();
let depth = 0;
let installed = false;
const fds = new Set();

const opened = (path, write) => {
  if (write) now.filesWritten++;
  else {
    now.reads++;
    if (FACT.test(String(path))) now.factReads++;
  }
};
const writing = (flags) => (typeof flags === 'number' ? (flags & 3) !== 0 : /[wa+]/.test(flags ?? 'r'));

function wrap(name, after) {
  const real = fs[name];
  fs[name] = Object.assign(function (...args) {
    depth++;
    let out;
    try {
      out = real.apply(this, args);
    } finally {
      depth--;
    }
    if (depth === 0) after(args, out);
    return out;
  }, real);
}

export function install() {
  if (installed) return;
  installed = true;
  wrap('openSync', ([path, flags], fd) => {
    opened(path, writing(flags));
    if (!writing(flags)) fds.add(fd);
  });
  wrap('closeSync', ([fd]) => fds.delete(fd));
  wrap('readSync', ([fd], n) => {
    if (fds.has(fd)) now.bytesRead += n;
  });
  wrap('readFileSync', ([path], data) => {
    if (typeof path !== 'number') opened(path, false);
    else if (!fds.has(path)) return;
    now.bytesRead += typeof data === 'string' ? Buffer.byteLength(data) : data.length;
  });
  for (const name of ['writeFileSync', 'appendFileSync']) {
    wrap(name, ([path]) => {
      if (typeof path !== 'number') opened(path, true);
    });
  }
  syncBuiltinESMExports();
}

export const reset = () => {
  now = zero();
};
export const snapshot = () => ({ ...now });

if (process.env.BENCH_COUNT_FILE) {
  const out = process.env.BENCH_COUNT_FILE;
  const write = writeFileSync;
  install();
  process.on('exit', () => write(out, JSON.stringify(now)));
}
