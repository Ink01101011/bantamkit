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
 *     Not ruled in docs/porting.md and not fixed: the owner rules each one. (None left since
 *     J95-F: every G7 direct-call divergence is ruled and a compared case.)
 *
 * `--j95b-record=<file>` (a runner option) writes the observations as a pins file instead of
 * comparing. `args` entries equal to '<HOME>' are replaced by a scratch directory the spec's
 * `home` function filled.
 */
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { foldsCase, foldsNormalForms } from './platform.mjs';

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
/**
 * A repository holding one 68,000,000-byte blob tagged `big` (loose and compressed, so small on disk).
 *
 * STDIN IS A FILE, AND EACH CALL IS BOUNDED (J100-X, #343). This was `execFileSync(..., { input:
 * <68 MB> })` with no `timeout`, and on 2026-12-06 that `git hash-object -w --stdin` never saw EOF
 * and held `--all` for four days (the pipe-input hang `run.mjs`'s `runPython` documents). The blob is
 * written to a file beside the repository and handed over as fd 0, which always reaches EOF; the
 * blob, its sha and the tag are the same bytes as before. The bound is generous (the call takes
 * about a second): it is there so a hang is an error naming git, not a silent run.
 */
const GIT_BOUND = { timeout: 300_000, killSignal: 'SIGKILL' };
const bigBlob = (dir) => {
  execFileSync('git', ['init', '-q', dir], { env: { ...process.env, ...GIT_ENV }, ...GIT_BOUND });
  const blob = `${dir}.big-blob`;
  writeFileSync(blob, Buffer.alloc(68_000_000, 'a'));
  const fd = openSync(blob, 'r');
  let sha;
  try {
    sha = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, stdio: [fd, 'pipe', 'pipe'], env: { ...process.env, ...GIT_ENV }, ...GIT_BOUND }).toString().trim();
  } finally {
    closeSync(fd);
    rmSync(blob, { force: true });
  }
  execFileSync('git', ['update-ref', 'refs/tags/big', sha], { cwd: dir, env: { ...process.env, ...GIT_ENV }, ...GIT_BOUND });
};
/**
 * J95-5: a repository with two commits at fixed dates (so the shas are the same on every run):
 * `README.md` and `src/a.ts` (`init ก`), then `src/a.ts` again (a subject holding a tab and `é`).
 */
const historyRepo = (dir) => {
  const env = { ...process.env, ...GIT_ENV, GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z' };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: dir, env });
  git('init', '-q');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'README.md'), 'r\n');
  writeFileSync(join(dir, 'src', 'a.ts'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'init ก');
  writeFileSync(join(dir, 'src', 'a.ts'), 'y\n');
  git('commit', '-qam', 'two\twith tab é');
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
    // J95-1C: RULED by the owner 2026-12-04 Q11 (J95-1B's S6): a record not of the written shape
    // is unreadable on both runtimes (every key statusLine reads is type-checked, the file decoded
    // as strict UTF-8). The six below were UNRULED; Python moved on `lang: null` with `fixed`,
    // `parts` a string, `mode: null` and `rawLang: false`, Node on all but `parts` a string.
    { name: 'statusLine/fixed with no lang', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ mode: 'fixed', lang: undefined })) },
    { name: 'statusLine/fixed with lang null', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ mode: 'fixed' })) },
    { name: 'statusLine/parts a string', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ parts: 'ab' })) },
    { name: 'statusLine/mode null', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ mode: null })) },
    { name: 'statusLine/bytes a float', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ bytes: 1.5 })) },
    { name: 'statusLine/rawLang false', fn: 'rn.statusLine', args: ['<HOME>'], home: writeState(rec({ rawLang: false })) },
    { name: 'statusLine/invalid UTF-8 inside a value', fn: 'rn.statusLine', args: ['<HOME>'], home: (h) => { writeState('')(h); const [a, b] = rec({ mode: 'MARK' }).split('MARK'); writeFileSync(join(h, '.bantamkit', 'hooks', 'reply-native.json'), Buffer.concat([Buffer.from(a), Buffer.from([0x6c, 0xff]), Buffer.from(b)])); } },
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
    // J95-1C (#316 G7: replynative.ts generated). RULED by the owner 2026-12-04 Q9 (J95-1B's
    // S1, Python's answer): the quote rule counts code points, so `'😀'` (one character, two
    // units) stays on both runtimes; Node's answer moved (it blanked the span).
    { name: 'frame/a single astral character in single quotes', fn: 'rn.frame', args: ["x'😀'y"] },
  ],
  'touch-summary': [
    // capBytes: compared only through lastSessionLine/compactLine before.
    { name: 'capBytes/ascii under', fn: 'sum.capBytes', args: ['abc', 5] },
    { name: 'capBytes/thai cut inside a character', fn: 'sum.capBytes', args: ['กขค', 4] },
    { name: 'capBytes/astral cut', fn: 'sum.capBytes', args: ['a😀b', 3] },
    { name: 'capBytes/zero', fn: 'sum.capBytes', args: ['abc', 0] },
    // J95-1C (#316 G7: touch/summary.ts generated). RULED by the owner 2026-12-04: Q8 (J95-1B's
    // S5): `capBytes` never refuses a lone surrogate, which counts as U+FFFD's three bytes (Node's
    // answer; Python raised UnicodeEncodeError), so the two summary lines naming such a path
    // (S2, S3) answer as Node at this level; Q10 (S4): a `now` that is not a ledger stamp is
    // refused, as RangeError on both (Python's refusal; Node rendered `NaN d ago`).
    { name: 'capBytes/a lone surrogate under the cap', fn: 'sum.capBytes', args: ['a\udc80b', 100] },
    { name: 'capBytes/a lone surrogate cut', fn: 'sum.capBytes', args: ['a\ud800bcdef', 4] },
    { name: 'lastSessionLine/an edited path with a lone surrogate', fn: 'sum.lastSessionLine', args: [[row(1, 'edit', 'Src/\udc80.ts')], '2026-11-01T00:00:00Z', [], 0] },
    { name: 'compactLine/an edited path with a lone surrogate', fn: 'sum.compactLine', args: [[row(1, 'edit', 'a\ud800.ts')], 's1'] },
    { name: 'lastSessionLine/now not a ledger stamp', fn: 'sum.lastSessionLine', args: [[row(1, 'edit', 'a.ts')], '2026-11-01T00:00:00.5Z', [], 0] },
    // G7-4, the four direct-call moves (J95-X, J95-R finding D): answers that moved to Node's in G7
    // with no ruling, held here by J95-X; RULED "Node" by the owner on 2026-12-10 (landed in
    // J98-1; docs/porting.md, *G7 as it stands*; migration row 81). v0.40.0's Python:
    // `ageText(NaN)` 'just now', `ageText(Infinity)` ValueError, `capBytes('abc', NaN)` TypeError;
    // both runtimes answer as Node (J95-1C, 4c151db2), and the literal holds that answer.
    // A number spelled as a string here (`'NaN'`) is converted on each side (JSON has no NaN).
    { name: 'ageText/NaN seconds (G7-4, ruled Node)', fn: 'sum.ageTextNum', args: ['NaN'] },
    { name: 'ageText/Infinity seconds (G7-4, ruled Node)', fn: 'sum.ageTextNum', args: ['Infinity'] },
    { name: 'capBytes/a NaN cap (G7-4, ruled Node)', fn: 'sum.capBytesNum', args: ['abc', 'NaN'] },
    // `window` over seq 2**60 and 2**60 - 1 with `seqNow` 2**60, each side's own integers (Python
    // ints, so 2**60 - 1 is exact; JS doubles, so it is 2**60). v0.40.0's Python answered
    // ['Src/a.ts', 'b']; both answer [] (J95-3, c1194768; G7-4). Direct calls only.
    { name: 'window/seq 2**60 and 2**60 - 1 (G7-4, ruled Node)', fn: 'ctx.windowPow', args: [60] },
  ],
  'touch-graph': [
    { name: 'sha16Text/ascii', fn: 'graph.sha16Text', args: ['abc'] },
    { name: 'sha16Text/thai and astral', fn: 'graph.sha16Text', args: ['ก😀'] },
    // J95-5 (#316 G7: touch/graph.ts generated). RULED by the owner 2026-12-04: Q8 (J95-1B's S5):
    // `sha16Text` never refuses a lone surrogate, which hashes as U+FFFD's three bytes (EF BF BD),
    // Node's answer (the hand-written Python raised UnicodeEncodeError). A low surrogate in
    // U+DC80..U+DCFF too: the text is not a path, so it is not the surrogateescape byte the G2
    // path policy hashes for a file name (`hash_hex`).
    { name: 'sha16Text/a lone surrogate', fn: 'graph.sha16Text', args: ['[1,"\ud800"]'] },
    { name: 'sha16Text/a lone low surrogate U+DC80 (J95-5)', fn: 'graph.sha16Text', args: ['a\udc80b'] },
    // recallfile's pure helpers: compared before only through `memory_recall file=` (recall-queries, wire).
    { name: 'normalizeFile/windows separators and spaces', fn: 'rf.normalizeFile', args: ['  src\\a.ts \n'] },
    { name: 'normalizeFile/U+FEFF and U+0085 around', fn: 'rf.normalizeFile', args: ['﻿src/a.ts\u0085'] },
    { name: 'lastTouch/latest of several', fn: 'rf.lastTouch', args: [[row(1, 'read', 'a.ts', 's1', '2026-11-01T00:00:00Z'), row(2, 'edit', 'a.ts', 's2', '2026-11-03T00:00:00Z'), row(3, 'read', 'a.ts', 's3', 'junk')], 'a.ts'] },
    { name: 'lastTouch/none', fn: 'rf.lastTouch', args: [[row(1, 'use', 'a.ts')], 'a.ts'] },
    { name: 'linkedNames/strong then weak by weight', fn: 'rf.linkedNames', args: [GRAPH, 'src/a.ts', '2026-12-01T00:00:00Z'] },
    { name: 'linkedNames/path not in the graph', fn: 'rf.linkedNames', args: [GRAPH, 'nope', '2026-12-01T00:00:00Z'] },
    // J95-5 (#316 G7: touch/recallfile.ts generated). The three-way sweep (hand-written Python,
    // generated Python, Node) found the hand-written `linked_names` refusing what Node answers.
    // RULED by the owner 2026-12-05 as Node (landed in J95-F: the shim's refusal goes, both answer
    // as the generated module). F5: a `now` that is not a ledger stamp (NaN weights, no raise). F6: `strong`/`weak` not a mapping, a strong
    // entry not iterable, a weak entry a non-empty non-mapping. Agreeing neighbours: the two above,
    // and a strong entry that is a string (iterated, no edge) on both.
    // J95-5: `historyLine` and `ambiguous` were compared only through `memory_recall file=`
    // (`wire`), which never reached the commit half (a sha cut at 8 stayed green there).
    { name: 'historyLine/a touched file with a commit (J95-5)', fn: 'rf.historyLine', home: historyRepo,
      args: ['<HOME>', 'src/a.ts', [row(1, 'read', 'src/a.ts', 's1', '2026-11-02T00:00:00Z'), row(2, 'edit', 'src/a.ts', 's1', '2026-11-03T04:05:06Z')], 'a.ts'] },
    { name: 'historyLine/never touched, never committed (J95-5)', fn: 'rf.historyLine', home: historyRepo, args: ['<HOME>', 'nope.md', [], 'nope.md'] },
    { name: 'ambiguous/seven matches, five shown (J95-5)', fn: 'rf.ambiguous',
      args: ['a.ts', ['x/a.ts', 'y/a.ts', 'z/q/a.ts', 'é/a.ts', 'B/a.ts', 'b/a.ts', 'ก/a.ts'], ['x/a.ts', 'y/a.ts', 'z/q/a.ts', 'é/a.ts', 'B/a.ts', 'b/a.ts', 'ก/a.ts', 'z/r/a.ts']] },
    { name: 'linkedNames/a strong entry that is a string (J95-5)', fn: 'rf.linkedNames', args: [{ strong: { 'src/a.ts': 'ab' }, weak: {} }, 'src/a.ts', '2026-12-01T00:00:00Z'] },
    { name: 'linkedNames/now not a ledger stamp (J95-5)', fn: 'rf.linkedNames', args: [GRAPH, 'src/a.ts', '2026-12-01T00:00:00.5Z'] },
    { name: 'linkedNames/strong and weak as arrays (J95-5)', fn: 'rf.linkedNames', args: [{ strong: [], weak: [] }, 'src/a.ts', '2026-12-01T00:00:00Z'] },
    { name: 'linkedNames/a strong entry that is a number (J95-5)', fn: 'rf.linkedNames', args: [{ strong: { 'src/a.ts': 5 }, weak: {} }, 'src/a.ts', '2026-12-01T00:00:00Z'] },
    { name: 'linkedNames/a weak entry that is a list (J95-5)', fn: 'rf.linkedNames', args: [{ strong: {}, weak: { 'src/a.ts': ['f1'] } }, 'src/a.ts', '2026-12-01T00:00:00Z'] },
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
    // J95-3 (#316 G7: touch/log.ts generated): what the J95-3 three-way sweep found the
    // hand-written Python answering apart from Node (pinned UNRULED in fcbe56e7), each beside an
    // agreeing neighbour. The generated Python answers Node's; red with the hand-written module
    // back. RULED by the owner 2026-12-04 (Q17-Q19, Python as Node): a bound folds by code-point
    // `ts` order (Q17; v0.40.0's Python answer, which J88-2's generated `_is_old` had moved to
    // UTF-16 units); `tail` keeps (Q18) and `currentSeq` reads (Q19) an integral `seq` the parser
    // reads as a float (`1e20`, `-0`, `3.0`).
    { name: 'boundBody/ASCII stamps fold the older half (J95-3)', fn: 'log.boundBody', args: [touchLog(stamped(['2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z']))] },
    { name: 'boundBody/a ts above U+FFFF against a cut in U+E000-U+FFFF (J95-3)', fn: 'log.boundBody', args: [touchLog(stamped(['A\u{1F600}', 'A\uFFFD']))] },
    { name: 'tail/integer seqs (J95-3)', fn: 'log.tail', args: ['<HOME>', 'x', 's1', 1], home: touchFile(['{"ts":"t","session":"s1","seq":2,"op":"read","path":"a"}', '{"ts":"t","session":"s1","seq":9007199254740991,"op":"read","path":"b"}']) },
    { name: 'tail/a seq JSON.parse reads as a float: 1e20 and -0 (J95-3)', fn: 'log.tail', args: ['<HOME>', 'x', 's1', -1], home: touchFile(['{"ts":"t","session":"s1","seq":1e20,"op":"edit","path":"a"}', '{"ts":"t","session":"s1","seq":-0,"op":"edit","path":"b"}', '{"ts":"t","session":"s1","seq":3,"op":"edit","path":"c"}']) },
    { name: 'currentSeq/an integer (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":3}') },
    { name: 'currentSeq/3.0 (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":3.0}') },
    { name: 'currentSeq/1e20 (J95-3)', fn: 'log.currentSeq', args: ['<HOME>', 's'], home: seqFile('{"seq":1e20}') },
  ],
  'touch-refs': [
    // headPrint reads `.git/HEAD` as text: Python opens it with universal newlines.
    { name: 'headPrint/HEAD with CRLF', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead('ref: refs/heads/main\r\n', { 'refs/heads/main': `${'0123456789abcdef'.repeat(2)}01234567\n` }) },
    { name: 'headPrint/HEAD with an invalid byte', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead(Buffer.from([...Buffer.from('ref: refs/heads/m'), 0xff, ...Buffer.from('x\n')])) },
    // RULED by the owner 2026-12-04 (Q14, landed in J95-4): `headPrint` reads `.git/HEAD` raw on
    // both (the generated Python reads bytes as Node does); was UNRULED (J95-1B): Python's universal
    // newlines turned the CR into a line end, so the ref path it read and the sha16 moved.
    { name: 'headPrint/HEAD with a CR inside', fn: 'repo.headPrint', args: ['<HOME>'], home: gitHead('ref: refs/heads/a\rb\n') },
    // RULED by the owner 2026-12-04 (Q15, landed in J95-4): `git()` answers null above 64 MiB
    // (`GIT_MAX_BUFFER`) on both; Python reads at most the cap, then kills and reaps the child. Was
    // UNRULED (J95-1B): Python had no cap and answered all 68,000,000 characters.
    { name: 'git/output over 64 MiB', fn: 'repo.gitLen', args: ['<HOME>', ['cat-file', '-p', 'big']], home: bigBlob },
    // J95-4 three-way sweep finding F1, RULED by the owner 2026-12-05 as Node (landed in J95-F): a
    // cwd or path holding a NUL, or a cwd the OS cannot encode, answers the repository above it
    // (`relPath` `Src/a\u0000b.ts`) on both. Was UNRULED: the hand-written `find_repo` / `relpath`
    // (kept by the shim until J95-F) answered no repository (`os.path.realpath` raised ValueError,
    // or the cwd raised UnicodeEncodeError) and None.
    { name: 'findRepo/a subdirectory (J95-4)', fn: 'repo.findAt', args: ['<HOME>', '/Src'], home: gitHead('ref: refs/heads/main\n') },
    { name: 'findRepo/a cwd holding a NUL (J95-4)', fn: 'repo.findAt', args: ['<HOME>', '/a\u0000b'], home: gitHead('ref: refs/heads/main\n') },
    { name: 'findRepo/a cwd holding a lone high surrogate (J95-4)', fn: 'repo.findAt', args: ['<HOME>', '/x\ud800'], home: gitHead('ref: refs/heads/main\n') },
    { name: 'relPath/a file in the repository (J95-4)', fn: 'repo.relAt', args: ['<HOME>', '/Src/a.ts'], home: gitHead('ref: refs/heads/main\n') },
    { name: 'relPath/a path holding a NUL (J95-4)', fn: 'repo.relAt', args: ['<HOME>', '/Src/a\u0000b.ts'], home: gitHead('ref: refs/heads/main\n') },
    // G7-3 (J95-X, J95-R finding C): `relPath` of a dangling symlink inside the repository moved to
    // Node's answer (`dangle`) in J95-4 (43b46fa6) with no ruling; v0.40.0's Python answered None
    // (no touch row for a PostToolUse Edit of it). RULED "Node" by the owner on 2026-12-10 (landed
    // in J98-1; docs/porting.md, *G7 as it stands*; migration row 80): `'dangle'` on both.
    { name: 'relPath/a dangling symlink in the repository (G7-3, ruled Node)', fn: 'repo.relAt', args: ['<HOME>', '/dangle'], home: (dir) => { gitHead('ref: refs/heads/main\n')(dir); symlinkSync(join(dir, 'nowhere'), join(dir, 'dangle')); } },
  ],
  'touch-turn': [
    // J95-4 three-way sweep findings F2-F4, RULED by the owner 2026-12-05 as Node (landed in J95-F),
    // each beside an agreeing neighbour: `changed` compares `JSON.stringify` text (`true` is not `1`,
    // a `null` entry is not an absent one); `saveTurn` writes integer-like keys first (`2`, `10`,
    // `a`); `loadTurn` refuses `NaN` (no turn) and orders integer-like keys first. Was UNRULED: the
    // hand-written Python (kept by the shim until J95-F) compared with `!=` (unchanged), wrote
    // `sort_keys` order (`10`, `2`, `a`), read `NaN` and kept the file's key order.
    { name: 'changed/a moved triple (J95-4)', fn: 'turn.changed', args: [{ a: ['M ', '1', 2], b: ['??', '1', 1] }, { a: ['M ', '2', 2], c: [' M', '-', -1] }] },
    { name: 'changed/true against 1 (J95-4)', fn: 'turn.changed', args: [{ a: ['M ', '1', true] }, { a: ['M ', '1', 1] }] },
    { name: 'changed/a null entry against none (J95-4)', fn: 'turn.changed', args: [{ a: null }, {}] },
    { name: 'saveTurn/word keys (J95-4)', fn: 'turn.saveTurn', args: ['<HOME>', { b: ['M ', '1', 2], a: ['??', '2', 1] }, 7] },
    { name: 'saveTurn/integer-like keys (J95-4)', fn: 'turn.saveTurn', args: ['<HOME>', { 10: ['M ', '1', 2], 2: ['??', '2', 1], a: [' M', '3', 3] }, 7] },
    { name: 'loadTurn/a plain turn (J95-4)', fn: 'turn.loadTurn', args: ['<HOME>', '{"seq":7,"status":{"a":["M ","1",2]}}'] },
    { name: 'loadTurn/NaN in an entry (J95-4)', fn: 'turn.loadTurn', args: ['<HOME>', '{"seq":1,"status":{"a":NaN}}'] },
    { name: 'loadTurn/integer-like keys (J95-4)', fn: 'turn.loadTurn', args: ['<HOME>', '{"seq":1,"status":{"10":1,"2":2,"a":3}}'] },
  ],
  'storage-tiers': [
    // J95-6 (#316 G7): the native resolver and `realDir`, split out of the hook dispatcher into
    // `hooknative.ts` and generated. `realDir` answers the on-disk spelling on both (owner ruling
    // 2026-12-04, Q1, the realDir half: was the spelling given on Python). The sweep's findings
    // S1-S5, RULED by the owner 2026-12-05 as Node (landed in J95-F; the hooknative shim held the
    // hand-written answers until then), each beside an agreeing neighbour: S1 a dangling link
    // answers the link (was its target, `os.path.realpath`); S2 a path holding a NUL answers the
    // path (was ValueError); S3 the override is trimmed by JS `trim` (U+FEFF trimmed, U+0085 kept;
    // was `str.strip`); S4 a settings.json holding `NaN` is no settings answer (null; was the
    // configured directory, CPython `json`); S5 a lone surrogate in a fact description is escaped
    // (`\udc80`; was written raw). `<HOME>` stands for the scratch directory on both sides.
    // Q1 realDir (owner 2026-12-05, accepted as it stands): an absolute directory is NOT
    // NFC-normalised, on disk or not (J95-F's two NFD cases).
    { name: 'realDir/a directory spelled as the disk spells it (J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/Dir'], home: (h) => mkdirSync(join(h, 'Dir')) },
    { name: 'realDir/a directory spelled in another case (Q1, J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/dir'], home: (h) => mkdirSync(join(h, 'Dir')), folds: foldsCase, exact: { ok: '<HOME>/dir' } },
    { name: 'realDir/NFC given, NFD on disk (Q1, J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/caf\u00e9'], home: (h) => mkdirSync(join(h, 'cafe\u0301')), folds: foldsNormalForms, exact: { ok: '<HOME>/caf\u00e9' } },
    { name: 'realDir/an NFD directory given as NFD stays NFD (Q1, J95-F)', fn: 'hn.realDir', args: ['<HOME>', '/cafe\u0301'], home: (h) => mkdirSync(join(h, 'cafe\u0301')) },
    { name: 'realDir/a missing NFD directory stays NFD (Q1, J95-F)', fn: 'hn.realDir', args: ['<HOME>', '/nope/cafe\u0301'], home: () => {} },
    { name: 'realDir/a link to a directory (J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/Link'], home: (h) => { mkdirSync(join(h, 'Dir')); symlinkSync(join(h, 'Dir'), join(h, 'Link')); } },
    { name: 'realDir/a dangling link (J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/Dangling'], home: (h) => symlinkSync(join(h, 'nowhere'), join(h, 'Dangling')) },
    { name: 'realDir/a path holding a NUL (J95-6)', fn: 'hn.realDir', args: ['<HOME>', '/Dir\u0000x'], home: (h) => mkdirSync(join(h, 'Dir')) },
    { name: 'nativeMemoryDir/a plain override (J95-6)', fn: 'hn.dirEnv', args: ['<HOME>', '/x/native'], home: () => {} },
    { name: 'nativeMemoryDir/an override edged with U+0085 (J95-6)', fn: 'hn.dirEnv', args: ['<HOME>', '/x/native\u0085'], home: () => {} },
    { name: 'nativeMemoryDir/an override edged with U+FEFF (J95-6)', fn: 'hn.dirEnv', args: ['<HOME>', '﻿/x/native'], home: () => {} },
    { name: 'nativeMemoryDir/settings naming a readable index (J95-6)', fn: 'hn.dirEnv', args: ['<HOME>', null], home: (h) => { mkdirSync(join(h, '.claude')); mkdirSync(join(h, 'nat')); writeFileSync(join(h, 'nat', 'MEMORY.md'), '# m\n'); writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: join(h, 'nat') })); } },
    { name: 'nativeMemoryDir/settings holding NaN (J95-6)', fn: 'hn.dirEnv', args: ['<HOME>', null], home: (h) => { mkdirSync(join(h, '.claude')); mkdirSync(join(h, 'nat')); writeFileSync(join(h, 'nat', 'MEMORY.md'), '# m\n'); writeFileSync(join(h, '.claude', 'settings.json'), `{"x": NaN, "autoMemoryDirectory": ${JSON.stringify(join(h, 'nat'))}}`); } },
    { name: 'nativeFactText/a plain description (J95-6)', fn: 'hn.factText', args: ['alpha', 'user', 'say "hi"\tก'] },
    { name: 'nativeFactText/a description holding a lone surrogate (J95-6)', fn: 'hn.factText', args: ['alpha', 'user', 'a\udc80b'] },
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
  const turn = await D('touch/bashturn');
  const ctx_ = await D('touch/context');
  const hn = await D('hooknative');
  const refsMod = await D('touch/refs');
  const fs = await import('node:fs');
  const under = (home, p) => {
    const h = fs.realpathSync.native(home);
    return p.startsWith(h) ? `<HOME>${p.slice(h.length)}` : p;
  };
  return {
    'rn.frame': (a) => rn.frame(a[0]),
    'rn.classify': (a) => rn.classify(a[0]),
    'rn.statusLine': (a) => rn.statusLine(a[0]),
    'sum.capBytes': (a) => sum.capBytes(a[0], a[1]),
    'sum.capBytesNum': (a) => sum.capBytes(a[0], Number(a[1])),
    'sum.ageTextNum': (a) => sum.ageText(Number(a[0])),
    'ctx.windowPow': (a) => ctx_.window([row(2 ** a[0], 'edit', 'Src/a.ts', 's0'), row(2 ** a[0] - 1, 'edit', 'b', 's0')], 2 ** a[0]),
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
    'rf.historyLine': (a) => rf.historyLine(repo.findRepo(a[0]), a[1], a[2], a[3]),
    'rf.ambiguous': (a) => rf.ambiguous(a[0], a[1], new refsMod.FileSet(a[2])),
    'repo.headPrint': (a) => {
      const found = repo.findRepo(a[0]);
      return found === null ? null : repo.headPrint(found);
    },
    'repo.findAt': (a) => {
      const found = repo.findRepo(a[0] + a[1]);
      return found === null ? null : under(a[0], found.top);
    },
    'repo.relAt': (a) => {
      const found = repo.findRepo(a[0]);
      return found === null ? 'no repository' : repo.relPath(found, a[0] + a[1]);
    },
    'turn.changed': (a) => turn.changed(new Map(Object.entries(a[0])), new Map(Object.entries(a[1]))),
    'turn.saveTurn': (a) => {
      turn.saveTurn(a[0], 's', new Map(Object.entries(a[1])), a[2]);
      return fs.readFileSync(join(a[0], 'ledger-s.turn.json'), 'utf8');
    },
    'turn.loadTurn': (a) => {
      fs.mkdirSync(a[0], { recursive: true });
      fs.writeFileSync(join(a[0], 'ledger-s.turn.json'), a[1]);
      const got = turn.loadTurn(a[0], 's');
      return JSON.stringify(got === null ? null : [got[0], [...got[1]]]);
    },
    'hn.realDir': (a) => under(a[0], hn.realDir(a[0] + a[1])),
    'hn.dirEnv': (a) => {
      const key = 'CLAUDE_COWORK_MEMORY_PATH_OVERRIDE';
      const before = process.env[key];
      if (a[1] === null) delete process.env[key];
      else process.env[key] = a[1];
      try {
        const got = hn.nativeMemoryDir(a[0]);
        return got === null ? null : got.startsWith(a[0]) ? `<HOME>${got.slice(a[0].length)}` : got;
      } finally {
        if (before === undefined) delete process.env[key];
        else process.env[key] = before;
      }
    },
    'hn.factText': (a) => hn.nativeFactText(a[0], a[1], a[2]),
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
    // `exact`: the answer on a disk that keeps the two spellings apart, where the one given names nothing.
    const pin = spec.exact && !spec.folds(ctx.scratch) ? { pin: spec.exact } : pins[key];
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
