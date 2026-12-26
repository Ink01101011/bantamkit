// J103-K2 (#316 job103 K; audit J102-A F9 and P3): what THIS filesystem does with a name that is
// not UTF-8. Both runtimes hand the OS the same bytes for a path holding a surrogateescape code
// point (U+DC80..U+DCFF is the byte 0x80..0xFF), so what happens next is the filesystem's answer,
// shared by both and forced by it: APFS refuses the name (EILSEQ, "Illegal byte sequence"), ext4
// creates it. The cases that pin a per-side literal ask here which of the two they are on.

import fs, { mkdirSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** `{ takes, words }`: whether `dir`'s filesystem creates the name `b\x80`, and words for a case name. */
export function byteNames(dir) {
  mkdirSync(dir, { recursive: true });
  const probe = Buffer.concat([Buffer.from(join(dir, 'k2-byte-name-')), Buffer.from([0x80])]);
  let takes = true;
  try {
    mkdirSync(probe);
    rmSync(probe, { recursive: true, force: true });
  } catch (e) {
    if (e?.code !== 'EILSEQ') throw e;
    takes = false;
  }
  return {
    takes,
    words: takes
      ? 'this filesystem creates a name that is not UTF-8 (as ext4 does)'
      : 'this filesystem refuses a name that is not UTF-8 (EILSEQ, as APFS does)',
  };
}

// RUN AS A CHILD (`suites/store.mjs`, `byteFsCases`): the half APFS cannot show. `node:fs` is
// replaced before the port loads, so `osfs.ts` binds the stand-ins.
//   {op: 'sent', dist, paths, names} -> {sent: {fn: [hex]}, text: [str]}: the path each fs function
//     receives, as the bytes that reach the OS (a string as Node encodes it); nothing is touched.
//   {op: 'run', dist, root} -> a store, a usage ledger and an event log on a filesystem that takes any
//     byte: a Buffer path's bytes above 0x7f are kept on disk as `%xx`; a string path holding a lone
//     surrogate is a path that went round osfs.ts (Node would write U+FFFD) and is `lost`.
const ONE = ['appendFileSync', 'existsSync', 'lstatSync', 'mkdirSync', 'openSync', 'opendirSync', 'readdirSync',
  'readFileSync', 'readlinkSync', 'rmSync', 'rmdirSync', 'statSync', 'unlinkSync', 'writeFileSync'];
const TWO = ['linkSync', 'renameSync'];

/** Replace each path function of `node:fs`: `see(name, real, paths, rest)` answers the call. */
function replaceFs(see) {
  for (const [names, n] of [[ONE, 1], [TWO, 2]]) {
    for (const name of names) {
      const real = fs[name];
      fs[name] = (...a) => see(name, real, a.slice(0, n), a.slice(n));
    }
  }
  const native = fs.realpathSync.native;
  fs.realpathSync.native = (p, ...rest) => see('realpathSync.native', native, [p], rest);
  syncBuiltinESMExports();
}

async function sent({ dist, paths, names }) {
  let got = [];
  let on = false;
  replaceFs((name, real, ps, rest) => {
    if (!on) return real(...ps, ...rest);
    got.push(...ps.map((p) => Buffer.from(p).toString('hex')));
    return Buffer.alloc(0);
  });
  const osfs = await import(pathToFileURL(join(dist, 'osfs.js')).href);
  const out = {};
  const ask = (key, call, pick = 0) => {
    on = true;
    out[key] = paths.map((p) => {
      got = [];
      call(p);
      return got[pick];
    });
    on = false;
  };
  for (const name of ONE) ask(name, (p) => osfs[name](p));
  for (const name of TWO) {
    ask(`${name} (from)`, (p) => osfs[name](p, '/other'));
    ask(`${name} (to)`, (p) => osfs[name]('/other', p), 1);
  }
  ask('realpathSync.native', (p) => osfs.realpathSync.native(p));
  return { sent: out, text: names.map((n) => osfs.osText(Buffer.from(n))) };
}

async function run({ dist, root }) {
  mkdirSync(root, { recursive: true });
  const lost = [];
  const onDisk = (p) => {
    if (Buffer.isBuffer(p)) return [...p].map((c) => (c < 0x80 ? String.fromCharCode(c) : `%${c.toString(16)}`)).join('');
    if (typeof p === 'string' && !p.isWellFormed()) lost.push(JSON.stringify(p));
    return p;
  };
  replaceFs((name, real, ps, rest) => real(...ps.map(onDisk), ...rest));
  const load = (file) => import(pathToFileURL(join(dist, file)).href);
  const { MemoryStore } = await load('memory/store.js');
  const { UsageLedger } = await load('memory/usage.js');
  const { EventLog } = await load('eventlog.js');
  const open = () => new MemoryStore(`${root}/s\udc80x`, { today: () => '2026-01-02', now: () => '2026-01-02T00:00:00Z' });
  const store = open();
  const saved = store.save('project', 'x-fact', 'desc words here', 'body').status;
  const recalled = store.recall('desc words', 3, true).length;
  const again = open().recall('desc words', 3, true).length;
  const ledger = new UsageLedger(`${root}/t\udcffx`, `${root}/s\udc80x`);
  ledger.append('x-fact', 'recall_hit', '2026-01-02T00:00:00Z');
  const used = ledger.lastUsed('x-fact');
  mkdirSync(join(root, 'ev'));
  const log = new EventLog(`${root}/ev/ev\udc80.jsonl`, 1 << 20, () => 0);
  log.record('memory_save', 'saved', { tokens: 1 });
  return { saved, recalled, again, used, listed: fs.readdirSync(root).filter((n) => n !== 'ev').sort(), event: fs.readdirSync(join(root, 'ev')), failed: log.writeFailed, lost };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const request = JSON.parse(process.argv[2]);
  const answer = await (request.op === 'sent' ? sent(request) : run(request));
  process.stdout.write(JSON.stringify(answer));
}
