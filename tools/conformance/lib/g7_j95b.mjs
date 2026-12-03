/**
 * J95-1B (#316 G7 prep, second half): direct calls of the pure G7 functions the ten G7 suites
 * did not compare one by one, and the divergences a seeded sweep of the hand-written Python
 * against Node found. Each owning suite calls `j95bSuite(ctx, '<suite>')` and gets its specs.
 *
 * One spec is one call of one function (`fn`, `args`) on both sides: Python through
 * `ref/touch_ref.py` (`run_j95b`, a refusal answered as its class name), Node in process against
 * `runtime-ts/dist`. The answer is `{ok: value}` or `{threw: class}`.
 *   - agree: a differential case and a literal per side (`g7_j95b.pins.json`), so a change
 *     landing on both runtimes is still red.
 *   - unruled: the sides differ today. A `ruling: UNRULED DIVERGENCE (J95-1B)` case (required to
 *     differ: STALE the day they agree) and a literal per side (red the day either moves).
 *     Not ruled in docs/porting.md and not fixed: the owner rules each one.
 *
 * `--j95b-record=<file>` (a runner option) writes the observations as a pins file instead of
 * comparing. `args` entries equal to '<HOME>' are replaced by a scratch directory the spec's
 * `home` function filled.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REF = join(HERE, '..', 'ref', 'touch_ref.py');
const PINS = join(HERE, 'g7_j95b.pins.json');
export const UNRULED_B = 'UNRULED DIVERGENCE (J95-1B): not ruled in docs/porting.md and not fixed; ';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const row = (seq, op, path, session = 's1', ts = '2026-11-01T00:00:00Z') => ({ ts, session, seq, op, path });
const writeState = (text) => (home) => {
  mkdirSync(join(home, '.bantamkit', 'hooks'), { recursive: true });
  writeFileSync(join(home, '.bantamkit', 'hooks', 'reply-native.json'), text);
};
/** A reply-native state record as the hook writes it, with `over` replacing (or, as undefined, dropping) keys. */
const rec = (over) => {
  const base = { event: 'UserPromptSubmit', ts: '2026-11-01T00:00:00Z', mode: 'latest', lang: null, rawLang: null, parts: ['core', 'th'], bytes: 885, reason: null };
  return JSON.stringify({ ...base, ...over });
};
const GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@b', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@b' };
/** A bare-minimum `.git` dir (HEAD and loose refs only) under the spec's directory. */
const gitHead = (head, refs = {}) => (dir) => {
  mkdirSync(join(dir, '.git', 'refs', 'heads'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), head);
  for (const [k, v] of Object.entries(refs)) writeFileSync(join(dir, '.git', k), v);
};
/** A repository holding one 68,000,000-byte blob tagged `big` (loose and compressed, so small on disk). */
const bigBlob = (dir) => {
  execFileSync('git', ['init', '-q', dir], { env: { ...process.env, ...GIT_ENV } });
  const sha = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: Buffer.alloc(68_000_000, 'a'), env: { ...process.env, ...GIT_ENV } }).toString().trim();
  execFileSync('git', ['update-ref', 'refs/tags/big', sha], { cwd: dir, env: { ...process.env, ...GIT_ENV } });
};
/** J95-3: a touch log's bytes, base64, one JSON line per row. */
const touchLog = (rows) => Buffer.from(rows.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8').toString('base64');
/** 20 read rows under each `ts` in order, paths `<k><nn>`. */
const stamped = (stamps) => stamps.flatMap((ts, k) => Array.from({ length: 20 }, (_, i) => ({ ts, session: 's', seq: k * 100 + i, op: 'read', path: `${'ab'[k]}${String(i).padStart(2, '0')}` })));
/** J95-3: `<home>/.bantamkit/touch/x.jsonl` holding these lines. */
const touchFile = (lines) => (home) => {
  mkdirSync(join(home, '.bantamkit', 'touch'), { recursive: true });
  writeFileSync(join(home, '.bantamkit', 'touch', 'x.jsonl'), lines.map((l) => `${l}\n`).join(''));
};
/** J95-3: `<home>/ledger-s.seq.json` holding `text`. */
const seqFile = (text) => (home) => writeFileSync(join(home, 'ledger-s.seq.json'), text);
const GRAPH = {
  strong: { 'src/a.ts': [['f1', null], ['f2', 'sym'], ['f1', 'x']] },
  weak: { 'src/a.ts': { f3: ['2026-11-30T00:00:00Z', 'junk', 7], f4: ['2026-11-01T00:00:00Z'], f2: ['2026-11-30T00:00:00Z'] } },
};

/** suite -> specs. `why` is present exactly on the unruled ones. */
const SPECS = {
  'reply-native': [
    // statusLine(home): no suite called it (only the MCP status text reaches it, unread by any case).
    { name: 'statusLine/no state file', fn: 'rn.statusLine', args: ['<HOME>'], home: () => {} },
    { name: 'statusLine/fixed th', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ mode: 'fixed', lang: 'th' })) },
    { name: 'statusLine/latest, invalid lang', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ rawLang: 'th-TH', parts: [], bytes: 0, reason: 'invalid-lang' })) },
    { name: 'statusLine/nothing injected, no reason', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ parts: [], bytes: 0, reason: null })) },
    { name: 'statusLine/a record missing parts', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ parts: undefined })) },
    { name: 'statusLine/fixed with no lang', fn: 'rn.statusLine', args: ['<HOME>'], why: 'a `fixed` record with no `lang` key: Python `rec[\'lang\']` raises KeyError (`the last record is unreadable`); Node prints `fixed undefined`. Node checks only mode/event/ts/parts/bytes for presence.', home: writeState(rec({ mode: 'fixed', lang: undefined })) },
    { name: 'statusLine/fixed with lang null', fn: 'rn.statusLine', args: ['<HOME>'], why: '`mode: fixed, lang: null`: Python prints `fixed None`, Node `fixed null` (the same spelling difference as `mode: null`).', home: writeState(rec({ mode: 'fixed' })) },
    { name: 'statusLine/parts a string', fn: 'rn.statusLine', args: ['<HOME>'], why: '`parts: "ab"`: Python `"+".join("ab")` prints `injected a+b`; Node `"ab".join` is not a function, so `the last record is unreadable`.', home: writeState(rec({ parts: 'ab' })) },
    { name: 'statusLine/mode null', fn: 'rn.statusLine', args: ['<HOME>'], why: '`mode: null`: Python prints `reply-native: None`; Node `String(null)` prints `reply-native: null`.', home: writeState(rec({ mode: null })) },
    { name: 'statusLine/bytes a float', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ bytes: 1.5 })) },
    { name: 'statusLine/rawLang false', fn: 'rn.statusLine', args: ['<HOME>'], why: '`rawLang: false`: both print the tail (neither is null), Python spelling it `False`, Node `false`.', home: writeState(rec({ rawLang: false })) },
    { name: 'statusLine/invalid UTF-8 inside a value', fn: 'rn.statusLine', args: ['<HOME>'], why: 'an invalid byte inside a string value: Python `read_text(encoding="utf-8")` raises (`the last record is unreadable`); Node decodes it as U+FFFD and prints the line with `l\ufffd` as the mode.', home: (h) => { writeState('')(h); const [a, b] = rec({ mode: 'MARK' }).split('MARK'); writeFileSync(join(h, '.bantamkit', 'hooks', 'reply-native.json'), Buffer.concat([Buffer.from(a), Buffer.from([0x6c, 0xff]), Buffer.from(b)])); } },
    { name: 'statusLine/state not JSON', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState('{"mode":') },
    { name: 'statusLine/state an array', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState('[1]') },
    { name: 'statusLine/state with a BOM', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState('﻿{"mode":"off"}') },
    { name: 'statusLine/state not UTF-8', fn: 'rn.statusLine', args: ['<HOME>'], home: (h) => { writeState('')(h); writeFileSync(join(h, '.bantamkit', 'hooks', 'reply-native.json'), Buffer.from([0x7b, 0xff, 0x7d])); } },
    { name: 'statusLine/state a directory', fn: 'rn.statusLine', args: ['<HOME>'], home: (h) => mkdirSync(join(h, '.bantamkit', 'hooks', 'reply-native.json'), { recursive: true }) },
    // frame: a quoted span of two or more code points, and the BMP neighbours of the astral case.
    { name: 'frame/quoted two BMP chars', fn: 'rn.frame', args: ["x'ab'y"] },
    { name: 'frame/quoted one BMP char kept', fn: 'rn.frame', args: ["x'é'y"] },
    { name: 'frame/quoted astral plus one', fn: 'rn.frame', args: ["x'😀a'y"] },
    { name: 'classify/thai beside a quoted emoji', fn: 'rn.classify', args: ["'😀' ทำต่อ"] },
    {
      name: 'frame/a single astral character in single quotes',
      fn: 'rn.frame',
      args: ["x'😀'y"],
      why: "`'[^'\\n]{2,}'` counts UTF-16 code units in JS (no `u` flag) and code points in Python: `'😀'` is two units, so Node blanks the span and Python keeps it. `classify` cannot differ (one astral character holds no Thai or kana), but `frame` is the contract string generated `skills`/`skillminecore` consume.",
    },
  ],
  'touch-summary': [
    // capBytes: compared only through lastSessionLine/compactLine before.
    { name: 'capBytes/ascii under', fn: 'sum.capBytes', args: ['abc', 5] },
    { name: 'capBytes/thai cut inside a character', fn: 'sum.capBytes', args: ['กขค', 4] },
    { name: 'capBytes/astral cut', fn: 'sum.capBytes', args: ['a😀b', 3] },
    { name: 'capBytes/zero', fn: 'sum.capBytes', args: ['abc', 0] },
    { name: 'capBytes/a lone surrogate under the cap', fn: 'sum.capBytes', args: ['a\udc80b', 100],
      why: 'Python `str.encode("utf-8")` raises UnicodeEncodeError on a lone surrogate; Node `Buffer.from(s, "utf8")` writes EF BF BD and answers the text unchanged when it fits.' },
    { name: 'capBytes/a lone surrogate cut', fn: 'sum.capBytes', args: ['a\ud800bcdef', 4],
      why: 'as above, cut: Node counts U+FFFD (3 bytes) and returns a cut decoded with U+FFFD; Python raises.' },
    { name: 'lastSessionLine/an edited path with a lone surrogate', fn: 'sum.lastSessionLine', args: [[row(1, 'edit', 'Src/\udc80.ts')], '2026-11-01T00:00:00Z', [], 0],
      why: 'the touch row both runtimes record for an Edit of `Src/\\udc80.ts` (hooks J95-1 `post-edit/name-lone-low-surrogate`, agreeing) makes Python `cap_bytes` raise, so the next SessionStart has no touch line (logged `touchBytes: 0`, no error); Node injects `edited 1 file — Src/\\udc80.ts`.' },
    { name: 'compactLine/an edited path with a lone surrogate', fn: 'sum.compactLine', args: [[row(1, 'edit', 'a\ud800.ts')], 's1'],
      why: 'as lastSessionLine: Python raises out of `cap_bytes`, Node answers the line.' },
    { name: 'lastSessionLine/now not a ledger stamp', fn: 'sum.lastSessionLine', args: [[row(1, 'edit', 'a.ts')], '2026-11-01T00:00:00.5Z', [], 0],
      why: 'Python `parse_ts(now)` raises ValueError; Node `parseTs` gives NaN and renders `NaN d ago`. `now` is the hook clock, so no user data reaches it.' },
  ],
  'touch-graph': [
    { name: 'sha16Text/ascii', fn: 'graph.sha16Text', args: ['abc'] },
    { name: 'sha16Text/thai and astral', fn: 'graph.sha16Text', args: ['ก😀'] },
    { name: 'sha16Text/a lone surrogate', fn: 'graph.sha16Text', args: ['[1,"\ud800"]'],
      why: 'Python `text.encode("utf-8")` raises UnicodeEncodeError; Node hashes EF BF BD. Its one caller hashes `dumps([...])` of head prints, ASCII-escaped, so no surrogate reaches it today.' },
    // recallfile's pure helpers: compared before only through `memory_recall file=` (recall-queries, wire).
    { name: 'normalizeFile/windows separators and spaces', fn: 'rf.normalizeFile', args: ['  src\\a.ts \n'] },
    { name: 'normalizeFile/U+FEFF and U+0085 around', fn: 'rf.normalizeFile', args: ['﻿src/a.ts\u0085'] },
    { name: 'lastTouch/latest of several', fn: 'rf.lastTouch', args: [[row(1, 'read', 'a.ts', 's1', '2026-11-01T00:00:00Z'), row(2, 'edit', 'a.ts', 's2', '2026-11-03T00:00:00Z'), row(3, 'read', 'a.ts', 's3', 'junk')], 'a.ts'] },
    { name: 'lastTouch/none', fn: 'rf.lastTouch', args: [[row(1, 'use', 'a.ts')], 'a.ts'] },
    { name: 'linkedNames/strong then weak by weight', fn: 'rf.linkedNames', args: [GRAPH, 'src/a.ts', '2026-12-01T00:00:00Z'] },
    { name: 'linkedNames/path not in the graph', fn: 'rf.linkedNames', args: [GRAPH, 'nope', '2026-12-01T00:00:00Z'] },
  ],
  'touch-log': [
    // isAgentId / AGENT_ID: no case asked it directly.
    { name: 'isAgentId/plain', fn: 'log.isAgentId', args: ['a-b_C9'] },
    { name: 'isAgentId/trailing newline', fn: 'log.isAgentId', args: ['abc\n'] },
    { name: 'isAgentId/64 kept', fn: 'log.isAgentId', args: ['x'.repeat(64)] },
    { name: 'isAgentId/65 refused', fn: 'log.isAgentId', args: ['x'.repeat(65)] },
    { name: 'isAgentId/empty', fn: 'log.isAgentId', args: [''] },
    { name: 'isAgentId/arabic-indic digit', fn: 'log.isAgentId', args: ['٣'] },
    { name: 'isAgentId/fullwidth letter', fn: 'log.isAgentId', args: ['ａ'] },
    // J95-3 (#316 G7 prep for touch/log.ts generated): what the J95-3 three-way sweep found the
    // hand-written Python answering apart from Node, each beside an agreeing neighbour.
    { name: 'boundBody/ASCII stamps fold the older half (J95-3)', fn: 'log.boundBody', args: [touchLog(stamped(['2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z']))] },
    { name: 'boundBody/a ts above U+FFFF against a cut in U+E000-U+FFFF (J95-3)', fn: 'log.boundBody', args: [touchLog(stamped(['A\u{1F600}', 'A\uFFFD']))],
      why: "which rows a bounding fold reduces: `boundBody` (touch/log.ts) compares a row's `ts` with the cut `<ts>~` by code point (`cmpCodepoint`), the hand-written `bound_body` through `storage.logsegment._is_old`, generated since J88-2 and JS `<`, by UTF-16 unit (the J88-1F `G2 as Node` ruling covers `LogSegment.fold`, not the touch bound). They part only when one `ts` holds a character above U+FFFF and the other one in U+E000-U+FFFF: here Python folds 40 rows (the 20 under `A\u{1F600}` are older than `A\uFFFD~` by unit), Node 20. These are the BYTES a bound writes to the touch log. Every `ts` bantamkit writes is an ASCII stamp; the 39 real logs hold no other." },
    { name: 'tail/integer seqs (J95-3)', fn: 'log.tail', args: ['<HOME>', 'x', 's1', 1], home: touchFile(['{"ts":"t","session":"s1","seq":2,"op":"read","path":"a"}', '{"ts":"t","session":"s1","seq":9007199254740991,"op":"read","path":"b"}']) },
    { name: 'tail/a seq JSON.parse reads as a float: 1e20 and -0 (J95-3)', fn: 'log.tail', args: ['<HOME>', 'x', 's1', -1], home: touchFile(['{"ts":"t","session":"s1","seq":1e20,"op":"edit","path":"a"}', '{"ts":"t","session":"s1","seq":-0,"op":"edit","path":"b"}', '{"ts":"t","session":"s1","seq":3,"op":"edit","path":"c"}']),
      why: "a touch row whose `seq` is an integral number the parser reads as a float (`1e20`, `-0`): Node's `Number.isInteger` takes it, so `tail` answers the row; the hand-written `tail`'s `_int` takes only a Python `int`, so it drops it. The Bash turn reads `tail` to leave out the paths the turn already edited, so the rows a Bash turn appends can differ. bantamkit writes `seq` from its counter as an integer; only a hand-edited or foreign row has such a `seq`." },
    { name: 'currentSeq/an integer (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":3}') },
    { name: 'currentSeq/3.0 (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":3.0}'),
      why: "the seq counter file `<hooks>/ledger-<session>.seq.json` holding `{\"seq\":3.0}`: Node's `JSON.parse` reads 3 and `currentSeq` answers 3 (the next touch row is seq 4); the hand-written `current_seq` reads it with `json.loads` as the float 3.0, which `_int` refuses, and answers 0 (the next row is seq 1). bantamkit writes the counter as an integer; only a hand edit reaches this." },
    { name: 'currentSeq/1e20 (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":1e20}'),
      why: 'as `3.0`: `{"seq":1e20}` is 1e20 on Node and 0 on the hand-written Python.' },
  ],
  'touch-refs': [
    // headPrint reads `.git/HEAD` as text: Python opens it with universal newlines.
    { name: 'headPrint/HEAD with CRLF', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead('ref: refs/heads/main\r\n', { 'refs/heads/main': `${'0123456789abcdef'.repeat(2)}01234567\n` }) },
    { name: 'headPrint/HEAD with an invalid byte', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead(Buffer.from([...Buffer.from('ref: refs/heads/m'), 0xff, ...Buffer.from('x\n')])) },
    { name: 'headPrint/HEAD with a CR inside', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead('ref: refs/heads/a\rb\n'),
      why: '`.git/HEAD` holding a CR inside the ref name (git itself refuses such a name; a hand-written HEAD): Python `open(..., encoding="utf-8")` reads with universal newlines, so `\\r` becomes `\\n` and both the ref path it reads and the sha16 differ; Node reads raw. A graph cache written by one side is then stale to the other.' },
    // git(): Node's spawnSync `maxBuffer` (64 MiB) answers null; Python has no cap.
    { name: 'git/output over 64 MiB', fn: 'repo.gitLen', args: ['<HOME>', ['cat-file', '-p', 'big']], home: bigBlob,
      why: 'a git answer over 64 MiB (here `cat-file -p` of a 68,000,000-byte blob): Node `spawnSync` stops at `maxBuffer` (ENOBUFS) and `git()` answers null; Python `subprocess.run` has no cap and answers all 68,000,000 characters. Reaching it through `ls-files`/`log`/`status` needs a repository of about a million paths.' },
  ],
  statusline: [
    // The pure pieces, compared before only through the `--statusline` process.
    { name: 'columns/emoji states are two wide', fn: 'sl.columns', args: ['bantamkit Active 🟢'] },
    { name: 'columns/combining mark', fn: 'sl.columns', args: ['éx'] },
    { name: 'columns/thai and CJK', fn: 'sl.columns', args: ['สวัสดี漢字'] },
    { name: 'parse/CRLF and a blank line', fn: 'sl.parse', args: [b64('{"tool":"memory_recall","outcome":"ok"}\r\n\r\n{"tool":"x","outcome":"raised"}\r\n')] },
    { name: 'parse/invalid UTF-8 line dropped', fn: 'sl.parse', args: [Buffer.concat([Buffer.from('{"tool":"a","outcome":"ok","detail":"'), Buffer.from([0xff]), Buffer.from('"}\n{"tool":"b","outcome":"ok"}\n')]).toString('base64')] },
    { name: 'parse/non-string outcome', fn: 'sl.parse', args: [b64('{"tool":"a","outcome":1}\n{"tool":2,"outcome":"ok"}\n')] },
    { name: 'render/healthy', fn: 'sl.render', args: [b64('{"tool":"memory_recall","outcome":"ok"}\n'.repeat(3))] },
    { name: 'render/degraded', fn: 'sl.render', args: [b64('{"tool":"memory_recall","outcome":"ok"}\n{"tool":"memory_save","outcome":"refused-budget"}\n')] },
    { name: 'render/empty', fn: 'sl.render', args: [b64('')] },
    // J95-2 (#316 G7): statusline generated. Lines the hand-written Python read differently from
    // Node before generation (never pinned); the generated Python answers Node's, red with the
    // hand-written module back. A BOM before a record (TextDecoder drops it; `bytes.decode` kept it,
    // so `json.loads` refused the line), NaN / Infinity (JSON.parse refuses them; `json.loads` read
    // them), and a line nested past CPython's recursion limit (`json.loads` raised RecursionError
    // out of `parse`, so the hand-written line was `state unavailable`).
    { name: 'parse/a UTF-8 BOM before a record (J95-2)', fn: 'sl.parse', args: [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"tool":"memory_save","outcome":"saved"}\n{"tool":"b","outcome":"ok"}\n')]).toString('base64')] },
    { name: 'parse/NaN and Infinity in a record (J95-2)', fn: 'sl.parse', args: [b64('{"tool":"a","outcome":"ok","n":NaN}\n{"tool":"b","outcome":"ok","n":-Infinity}\n{"tool":"c","outcome":"ok","n":1e400}\n')] },
    { name: 'render/a line nested 100,000 deep (J95-2)', fn: 'sl.render', args: [b64(`${'['.repeat(100000)}\n{"tool":"memory_recall","outcome":"raised"}\n`)] },
    { name: 'columns/astral and lone surrogates count one each (J95-2)', fn: 'sl.columns', args: ['😀\udc80a\ud800🟢⚪🟠\u{1F7E2}'] },
  ],
};

async function nodeFns(ctx) {
  const D = (m) => import(pathToFileURL(join(ctx.runtimeTs, 'dist', `${m}.js`)).href);
  const [rn, sl, sum, graph, log, rf, repo] = await Promise.all([D('replynative'), D('statusline'), D('touch/summary'), D('touch/graph'), D('touch/log'), D('touch/recallfile'), D('touch/repo')]);
  return {
    'rn.frame': (a) => rn.frame(a[0]),
    'rn.classify': (a) => rn.classify(a[0]),
    'rn.statusLine': (a) => rn.statusLine(a[0]),
    'sum.capBytes': (a) => sum.capBytes(a[0], a[1]),
    'sum.lastSessionLine': (a) => sum.lastSessionLine(a[0], a[1], (p) => p, a[2], a[3]),
    'sum.compactLine': (a) => sum.compactLine(a[0], a[1], (p) => p),
    'graph.sha16Text': (a) => graph.sha16Text(a[0]),
    'log.isAgentId': (a) => log.isAgentId(a[0]),
    'log.boundBody': (a) => log.boundBody(Buffer.from(a[0], 'base64')).toString('base64'),
    'log.tail': (a) => {
      const l = new log.TouchLog(a[0], a[1]);
      const rows = l.tail(a[2], a[3]);
      return [rows, l.skipped];
    },
    'log.currentSeq': (a) => log.currentSeq(a[0], a[1]),
    'sl.columns': (a) => sl.columns(a[0]),
    'sl.parse': (a) => sl.parse(Buffer.from(a[0], 'base64')),
    'sl.render': (a) => sl.render(sl.summarise(sl.parse(Buffer.from(a[0], 'base64')))),
    'rf.normalizeFile': (a) => rf.normalizeFile(a[0]),
    'rf.lastTouch': (a) => rf.lastTouch(a[0], a[1]),
    'rf.linkedNames': (a) => rf.linkedNames(a[0], a[1], a[2]),
    'repo.headPrint': (a) => {
      const found = repo.findRepo(a[0]);
      return found === null ? null : repo.headPrint(found);
    },
    'repo.gitLen': (a) => {
      const found = repo.findRepo(a[0]);
      const out = found === null ? null : repo.git(found, a[1]);
      return out === null ? null : out.length;
    },
  };
}

/** The cases and notes for one owning suite. */
export async function j95bSuite(ctx, suite) {
  const specs = SPECS[suite] || [];
  const cases = [];
  const notes = [];
  if (specs.length === 0) return { cases, notes };
  const recordTo = ctx.options && ctx.options['j95b-record'];
  const pins = recordTo ? {} : JSON.parse(readFileSync(PINS, 'utf8'));
  const fns = await nodeFns(ctx);
  const root = join(ctx.scratch, `j95b-${suite}`);
  rmSync(root, { recursive: true, force: true });
  const calls = specs.map((spec, i) => {
    const home = join(root, `h${i}`);
    mkdirSync(home, { recursive: true });
    if (spec.home) spec.home(home);
    return [spec.fn, spec.args.map((x) => (x === '<HOME>' ? home : x))];
  });
  const py = ctx.runPython(REF, { suite: 'j95b', calls }).results;
  const node = calls.map(([fn, args]) => {
    try {
      return { ok: JSON.parse(JSON.stringify(fns[fn](JSON.parse(JSON.stringify(args))) ?? null)) };
    } catch (e) {
      return { threw: e && e.name ? e.name : 'Error' };
    }
  });
  rmSync(root, { recursive: true, force: true });
  const recorded = recordTo && existsPins() ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
  specs.forEach((spec, i) => {
    const key = `${suite} ${spec.name}`;
    const label = `J95-1B ${spec.name}`;
    if (recordTo) {
      recorded[key] = spec.why ? { py: py[i], nd: node[i] } : { pin: py[i] };
      return;
    }
    const pin = pins[key];
    if (!pin) throw new Error(`g7_j95b: no pin for ${key} in ${PINS}`);
    if (spec.why) {
      cases.push({ name: `${label}: ruling`, kind: 'json', expected: py[i], actual: node[i], ruling: UNRULED_B + spec.why });
      cases.push({ name: `${label}: the reference`, kind: 'json', expected: pin.py, actual: py[i] });
      cases.push({ name: `${label}: the port`, kind: 'json', expected: pin.nd, actual: node[i] });
    } else {
      cases.push({ name: `${label}: the two runtimes agree`, kind: 'json', expected: py[i], actual: node[i] });
      cases.push({ name: `${label}: the reference`, kind: 'json', expected: pin.pin, actual: py[i] });
      cases.push({ name: `${label}: the port`, kind: 'json', expected: pin.pin, actual: node[i] });
    }
  });
  if (recordTo) writeFileSync(recordTo, `${JSON.stringify(recorded, null, 1)}\n`);
  notes.push(`J95-1B: ${specs.filter((s) => !s.why).length} agreeing and ${specs.filter((s) => s.why).length} UNRULED DIVERGENCE direct-call specs (${cases.length} cases)`);
  return { cases, notes };
}

function existsPins() {
  try {
    readFileSync(PINS);
    return true;
  } catch {
    return false;
  }
}
