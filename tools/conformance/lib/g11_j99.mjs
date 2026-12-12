/**
 * J99-1 (#316 G11 prep): the public answers of `client`, `contract`, `assets`, `experiment` and
 * `errors` that no suite compared one by one, and the divergences a sweep of the hand-written
 * Python against Node found with odd inputs. Each owning suite calls `j99Suite(ctx, '<suite>')`:
 *   - validate:   direct calls. `contract` (`load_contract` over a pack holding an odd
 *                 `contracts/default.yaml`, every renderer, `extract_json`, `schema_error`),
 *                 `assets` (`assets_root`, every loader over odd pack files), `experiment`
 *                 (`full_sha`, `score_value`, `rank`, `spent`), the error classes and the client's
 *                 constants and constructor fields. Python through `ref/g11_j99_ref.py`, Node
 *                 in-process over `runtime-ts/dist`.
 *   - llm-client: `OpenAICompatible.chat` against a loopback stub of this file's own, BOTH sides
 *                 as processes with an environment built from nothing (the proxy specs set
 *                 HTTP_PROXY, which only a fresh process reads).
 *
 * ISOLATION. No spec reaches a network host or reads a real key: every URL is 127.0.0.1 (the
 * stub, or a port the stub opened and closed), every key is a literal written here, the client
 * processes get HOME / USERPROFILE / TMPDIR under the scratch and no variable from the operator.
 * The packs are written under the scratch; `BANTAMKIT_ASSETS` names one for one call and is
 * restored after it.
 *
 * One spec is one input on both sides (J97-1's shape, `g9_j97.mjs`):
 *   - agree: a differential case, and a literal per side (`g11_j99.pins.json`), so a change
 *     landing on both runtimes is still red.
 *   - unruled (`why` present): the sides differ today. A `ruling: UNRULED DIVERGENCE (J99-1)`
 *     case (required to differ: STALE the day they agree) and a literal per side (red the day
 *     either moves). Not ruled in docs/porting.md and not fixed: the owner rules each one.
 *
 * `BANTAMKIT_J99_RECORD=1` writes the observations as the pins file instead of comparing (and
 * refuses to write if an agree spec differs or an unruled spec agrees).
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REF = join(HERE, '..', 'ref', 'g11_j99_ref.py');
const PINS = join(HERE, 'g11_j99.pins.json');
export const UNRULED_J99 = 'UNRULED DIVERGENCE (J99-1): not ruled in docs/porting.md and not fixed; ';
/** Q3b (RULINGS-2026-12-11, third table), J103-D3: the one ruled difference of `assets_root()`. */
const J103_D3_PATH_TYPE =
  'RULED Q3b (2026-12-11), a LANGUAGE difference: `assets_root()` returns a `pathlib.Path` on Python and a string on Node, because JS has no path type; the string values are equal (`assets_root/BANTAMKIT_ASSETS ...` and `assets_root/loaders spelled ...` compare `str(path)`). docs/porting.md, J103-D3.';
const RECORD = process.env.BANTAMKIT_J99_RECORD === '1';

/** JSON cannot carry these; both sides tag them the same way (`tag` in the reference). */
function tag(v) {
  if (v === undefined) return 'undefined';
  if (typeof v === 'bigint') return v <= 2n ** 53n && v >= -(2n ** 53n) ? Number(v) : `bigint:${v}`;
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'nonfinite:nan';
    if (!Number.isFinite(v)) return v > 0 ? 'nonfinite:inf' : 'nonfinite:-inf';
    if (Object.is(v, -0)) return 'negzero';
    if (Number.isInteger(v) && Math.abs(v) > 2 ** 53) return `big-number:${v}`;
    return v;
  }
  if (Array.isArray(v)) return v.map(tag);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, tag(x)]));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tag(x)]));
  return v;
}
const threw = (e) => ({ threw: e && e.name && e.name !== 'Error' ? e.name : e?.constructor?.name ?? typeof e, message: e?.message ?? String(e) });

// ------------------------------------------------------------------------- the direct calls

/** The packs: each a directory written under the scratch, named by the specs below. */
function packs(root, repoRoot) {
  const shipped = readFileSync(join(repoRoot, 'assets', 'contracts', 'default.yaml'), 'utf8');
  const lines = shipped.split('\n');
  const swap = (key, line) => lines.map((l) => (l.startsWith(`${key}:`) ? line : l)).join('\n');
  const add = (extra) => `${shipped}${extra}`;
  const CONTRACTS = {
    'shipped': shipped,
    'CRLF line ends': shipped.replace(/\n/g, '\r\n'),
    'lone CR line ends': shipped.replace(/\n/g, '\r'),
    'a UTF-8 BOM first': `\ufeff${shipped}`,
    'a --- start and a ... end': `---\n${shipped}...\n`,
    'a second document': add('---\nname: second\n'),
    'a block scalar': add('extra: |\n  a block\n'),
    'a folded scalar': add('extra: >\n  folded\n  text\n'),
    'a single-quoted value': add("extra: 'it''s'\n"),
    'a flow mapping value': add('extra: {a: 1}\n'),
    'a flow sequence value': add('extra: [a, b]\n'),
    'an anchor and an alias': add('extra: &x "v"\nmore: *x\n'),
    'a plain int value': add('extra: 5\n'),
    'a plain null value': add('extra: ~\n'),
    'a plain bool value': add('extra: yes\n'),
    'a plain date value': add('extra: 2026-12-11\n'),
    'a yes key': add('yes: "a yes key"\n'),
    'a quoted key': add('"quoted key": "v"\n'),
    'a key with a space before the colon': add('extra : "v"\n'),
    'a Thai key': add('ไทย: "v"\n'),
    'a plain value with a colon': add('extra: a: b\n'),
    'a plain value with a comment': add('extra: plain # note\n'),
    'a comment after the quote': add('extra: "v" # note\n'),
    'content after the quote': add('extra: "v" x\n'),
    'a duplicate key': add('parse_error: "second: {detail}"\n'),
    'a tab after the colon': add('extra:\t"v"\n'),
    'a key with no space after the colon': add('extra:"v"\n'),
    'a hex escape': add('extra: "\\x41\\u00e9\\U0001F600"\n'),
    'the YAML-only escapes': add('extra: "\\N\\_\\L\\P\\e\\a\\0"\n'),
    'an unknown escape': add('extra: "\\q"\n'),
    'a short hex escape': add('extra: "\\x4"\n'),
    'a double-quoted value over two lines': add('extra: "one\n  two"\n'),
    'a plain value over two lines': add('extra: one\n  two\n'),
    'a NEL inside a value': add('extra: "a\u0085b"\n'),
    'a U+2028 inside a value': add('extra: "a\u2028b"\n'),
    'a U+2028 inside a plain value': add('extra: a\u2028b\n'),
    'a tab inside a quoted value': add('extra: "a\tb"\n'),
    'an indented first key': `  ${shipped}`,
    'a sequence document': '- a\n- b\n',
    'an empty file': '',
    'only comments': '# nothing\n',
    'a key missing': lines.filter((l) => !l.startsWith('loop_warn:')).join('\n'),
    'a null name': swap('name', 'name: null'),
    'not UTF-8': Buffer.concat([Buffer.from(shipped), Buffer.from('extra: "caf\xe9"\n', 'latin1')]),
    // J103-D4 (C1-C5 enforced: the generated subset reader on both runtimes): the shapes YAML
    // refuses that the old Node reader read (C3's family), a BOM before a comment, a `#` right after
    // the colon (YAML's null), an indicator opening a plain value, a non-mapping document, a key past
    // YAML's 1024 characters, a `\U` escape past U+10FFFF and a character YAML does not allow.
    'a tab before the colon': add('extra\t: "v"\n'),
    'a tab after a quoted value': add('extra: "v"\t# c\n'),
    'a tab inside a plain value': add('extra: a\tb\n'),
    'a tab-only line': add('\t\n'),
    'a tab inside a comment': add('extra: v # c\td\n'),
    'a final colon in a plain value': add('extra: a:\n'),
    'a colon without a space in a plain value': add('extra: a:b\n'),
    'a NEL inside a plain value': add('extra: a\u0085b\n'),
    'a U+2029 inside a plain value': add('extra: a\u2029b\n'),
    'a U+2028 inside a comment': add('# a\u2028b: c\n'),
    'a BOM before a comment': `\ufeff# c\n${shipped}`,
    'a hash after the colon': add('extra: #x\n'),
    'a sequence indicator value': add('extra: - a\n'),
    'a reserved indicator value': add('extra: @a\n'),
    'a sequence entry line': add('- extra: v\n'),
    'a key holding a comment': add('extra #x: v\n'),
    'a key of 1024 characters': add(`${'k'.repeat(1024)}: "v"\n`),
    'a key of 1025 characters': add(`${'k'.repeat(1025)}: "v"\n`),
    'a U escape past U+10FFFF': add('extra: "\\U00110000"\n'),
    'a raw control character': add('extra: "a\x07b"\n'),
    'a no-break space line': add('\u00a0\n'),
    'a no-break space after a plain value': add('extra: a\u00a0\n'),
    'a flow sequence document': '[a, b]\n',
    'a scalar document': 'just text\n',
  };
  const TEMPLATES = {
    'positional {0}': 'parse_error: "got {0}"',
    'empty {}': 'parse_error: "got {}"',
    'attribute {detail.x}': 'parse_error: "got {detail.x}"',
    'index {detail[0]}': 'parse_error: "got {detail[0]}"',
    'conversion {detail!r}': 'parse_error: "got {detail!r}"',
    'format spec {detail:>12}': 'parse_error: "got {detail:>12}"',
    'a lone }': 'parse_error: "got } {detail}"',
    'a lone { at the end': 'parse_error: "got {detail} {"',
    'an unknown field': 'parse_error: "got {nope}"',
    'doubled braces': 'parse_error: "{{literal}} {detail}"',
    'a field holding a space': 'parse_error: "got { detail }"',
    // J103-D5 (C6 enforced): more shapes of the one rule (`{name}` fields, `{{` / `}}`, nothing else).
    'a lone } at the end': 'parse_error: "got {detail} }"',
    'a brace inside a field': 'parse_error: "got {de{tail}"',
    'braces around a field': 'parse_error: "{{{detail}}}"',
    'no field at all': 'parse_error: "plain"',
  };
  const dirs = {};
  for (const [name, text] of Object.entries(CONTRACTS)) {
    const d = join(root, 'packs', `contract-${Object.keys(dirs).length}`);
    mkdirSync(join(d, 'contracts'), { recursive: true });
    writeFileSync(join(d, 'contracts', 'default.yaml'), text);
    dirs[`contract:${name}`] = d;
  }
  for (const [name, line] of Object.entries(TEMPLATES)) {
    const d = join(root, 'packs', `template-${Object.keys(dirs).length}`);
    mkdirSync(join(d, 'contracts'), { recursive: true });
    writeFileSync(join(d, 'contracts', 'default.yaml'), swap('parse_error', line));
    dirs[`template:${name}`] = d;
  }
  // J103-D5 (C8 enforced): a contract without a key that is not in REQUIRED_KEYS, which a renderer reads.
  {
    const d = join(root, 'packs', 'nokey-read-unknown-part');
    mkdirSync(join(d, 'contracts'), { recursive: true });
    writeFileSync(join(d, 'contracts', 'default.yaml'), lines.filter((l) => !l.startsWith('bantamkit_read_unknown_part:')).join('\n'));
    dirs['nokey:bantamkit_read_unknown_part'] = d;
  }
  // One pack for the loaders: each file an odd shape of what a pack may hold.
  const p = join(root, 'packs', 'loaders');
  for (const sub of ['tools', 'schemas', 'skills', 'langs']) mkdirSync(join(p, sub), { recursive: true });
  const tool = (o) => JSON.stringify(o);
  const files = {
    'tools/plain.json': tool({ name: 'plain', description: 'd', parameters: { type: 'object' }, surfaces: ['mcp'] }),
    'tools/nameless.json': tool({ description: 'd', parameters: {} }),
    'tools/list.json': '[1, 2]',
    'tools/nan.json': '{"name": "n", "description": "d", "parameters": {"maximum": NaN}}',
    'tools/bigint.json': '{"name": "n", "description": "d", "parameters": {"maximum": 12345678901234567890}}',
    'tools/float.json': '{"name": "n", "description": "d", "parameters": {"maximum": 1.0, "minimum": 1e400}}',
    'tools/bom.json': `\ufeff${tool({ name: 'b', description: 'd', parameters: {} })}`,
    'tools/broken.json': '{"name": ',
    'tools/dupe.json': '{"name": "a", "name": "b", "description": "d", "parameters": {}}',
    'tools/proto.json': '{"name": "p", "description": "d", "parameters": {"__proto__": {"x": 1}}}',
    'tools/surrogate.json': '{"name": "s\\ud800", "description": "d", "parameters": {}}',
    'tools/deep.json': `{"name": "n", "description": "d", "parameters": ${'['.repeat(100000)}${']'.repeat(100000)}}`,
    'tools/crlf.json': '{"name": "c",\r\n "description": "a\\r\\nb",\r\n "parameters": {}}',
    // J103-D3 (A2, A3 enforced): a manifest without `parameters`, documents that are not objects,
    // the infinities, and ints at and past 2**53.
    'tools/noparams.json': tool({ name: 'n', description: 'd' }),
    'tools/str.json': '"s"',
    'tools/null.json': 'null',
    'tools/float2.json': '2.0',
    'tools/inf.json': '{"name": "n", "description": "d", "parameters": {"maximum": Infinity, "minimum": -Infinity}}',
    'tools/edge.json': '{"name": "n", "description": "d", "parameters": {"a": 9007199254740992, "b": -9007199254740993, "c": 18446744073709551616}}',
    // J103-DX (F3): an int token past CPython's 4,300-digit limit is `json.loads`'s builtin `ValueError`.
    'tools/digits.json': `{"name": "n", "description": "d", "parameters": {"maximum": ${'1'.repeat(4301)}}}`,
    'tools/digits4300.json': `{"name": "n", "description": "d", "parameters": {"maximum": ${'1'.repeat(4300)}}}`,
    'schemas/digits.json': `{"maximum": -${'1'.repeat(5000)}}`,
    'schemas/plain.json': tool({ type: 'object', required: ['a'] }),
    'schemas/notutf8.json': Buffer.from('{"title": "caf\xe9"}', 'latin1'),
    'schemas/trailing.json': '{"a": 1} x',
    'schemas/empty.json': '',
    'skills/crlf.md': '# t\r\nline\r\n',
    'skills/lonecr.md': '# t\rline\r',
    'skills/bom.md': '\ufeff# t\n',
    'skills/notutf8.md': Buffer.from('caf\xe9\n', 'latin1'),
    'langs/trail.md': 'directive\r\n\n\r\n',
    'langs/inner.md': 'a\n\nb\n',
    'langs/ws.md': 'directive \t\n',
    'langs/nel.md': 'directive\u0085\n',
    'langs/u2028.md': 'directive\u2028',
  };
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(p, rel), text);
  mkdirSync(join(p, 'tools', 'isdir.json'), { recursive: true });
  dirs.loaders = p;
  // J103-D3 (A1 enforced): the override spelled with a doubled separator, a `.` and a `..`, and a
  // `..` after a symlink, which the OS resolves from the link's target (`pathlib` keeps the `..`;
  // `path.join` dropped it, so Node read `packs/loaders` where Python found nothing).
  mkdirSync(join(root, 'packs', 'far', 'inner'), { recursive: true });
  if (process.platform !== 'win32') symlinkSync(join(root, 'packs', 'far', 'inner'), join(root, 'packs', 'hop'));
  dirs['loaders spelled //'] = `${join(root, 'packs')}//loaders//`;
  dirs['loaders spelled /./'] = `${join(root, 'packs')}/./loaders/.`;
  dirs['loaders spelled ..'] = `${join(root, 'packs', 'far')}/../loaders`;
  dirs['loaders past a symlink'] = `${join(root, 'packs', 'hop')}/../../loaders`;
  // J103-DX (review finding F6; npm 91): a pack whose `tools/` cannot be searched (`chmod 000`).
  // POSIX and not root only (root searches anything); the caller restores the mode in a `finally`.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const sealed = join(root, 'packs', 'sealed');
    mkdirSync(join(sealed, 'tools'), { recursive: true });
    writeFileSync(join(sealed, 'tools', 't.json'), tool({ name: 't', description: 'd', parameters: {} }));
    chmodSync(join(sealed, 'tools'), 0o000);
    dirs.sealed = sealed;
  }
  return dirs;
}

const omission = (o) => ({ subject: 'media', count: 2, size: 10, where: ['A1'], what: 'images', ...o });
const part = (o) => ({ document: 'd.xlsx', kind: 'xlsx', index: 0, part: 'Sheet1', row_count: 3, rows: ['h', 'r1', 'r2'], ...o });

/** [name, fn, args, pack key | null, why?] */
function directSpecs(dirs) {
  const L = dirs.loaders;
  const specs = [];
  // `posix`: the spec names a path Windows spells or refuses differently (a drive-less absolute root,
  // a reserved or trailing-dot name, a tab, a directory read): withheld on win32 (J97-X, S6).
  const add = (name, fn, args, pack = null, posix = false) => specs.push({ name, fn, args, pack, posix });
  // ---- contract: the asset
  for (const key of Object.keys(dirs)) if (key.startsWith('contract:')) add(`load_contract/${key.slice(9)}`, 'load_contract', [], key);
  add('load_contract/a name that is not there', 'load_contract', ['nope'], 'contract:shipped');
  // J103-D4: the contract's path is built as `pathlib` builds it (`pyJoin`, as the loaders since
  // J103-D3): a `..` after a directory that is not there stays for the OS to refuse, and an absolute
  // name replaces the pack (Node's `path.join` read `contracts/default.yaml` and `<pack>/contracts/x`).
  add('load_contract/a name with .. after a missing directory', 'load_contract', ['nothere/../default'], 'contract:shipped', true);
  add('load_contract/an absolute name', 'load_contract', ['/nonexistent-j103-d4/x'], 'contract:shipped', true);
  add('REQUIRED_KEYS', 'required_keys', []);
  // J103-DX (F1): the reader itself (npm's public `parseContractDocument`; Python's generated twin)
  // splits at `\r\n`, `\r` and `\n`, CPython's universal newlines, which `load_contract` applies
  // before it: a text answers what the same file answers (each literal is `yaml.safe_load`'s mapping).
  for (const [n, t] of [
    ['CRLF', 'a: v\r\nb: w'], ['CRLF, a final CRLF', 'a: v\r\nb: w\r\n'], ['a quoted value before CRLF', 'a: "v"\r\nb: w'],
    ['a lone CR', 'a: v\rb: w'], ['a final lone CR', 'a: v\r'], ['a comment before CRLF', 'a: v # c\r\nb: w'],
    ['CR then LF then CR', 'a: v\r\n\rb: w'], ['LF only (control)', 'a: v\nb: w\n'],
  ]) add(`parse_contract_document/${n}`, 'parse_contract_document', [t]);
  // J103-DX (review finding F5): `pyAdd` is the generated code's `a + b`; with a str or a list on the
  // left and anything but its own kind on the right CPython says `can only concatenate ...` (Node said
  // `unsupported operand type(s)` for `None`, a list or a dict on the right: 77 of J103-DR's 2,325
  // grid calls). The left sides that reach that branch against the grid's 25 values, and three
  // left sides that do not, as the control.
  {
    const vals = [null, true, false, 0, 1, -3, 7, 2.5, -0.5, '', 'a', '3', ' 7 ', '١٢', '1_0', 'x y', '🐔', [], [1], ['a', 'b'], ['a', 1], [1, 2, 3], {}, { a: 1 }, { b: [1] }];
    const show = (v) => JSON.stringify(v);
    for (const l of ['', 'a', [], ['a', 1]]) for (const r of vals) add(`py_add/${show(l)} + ${show(r)}`, 'py_add', [l, r]);
    for (const l of [null, 1, true]) for (const r of ['a', [1], {}]) add(`py_add/${show(l)} + ${show(r)}`, 'py_add', [l, r]);
  }
  for (const key of Object.keys(dirs)) if (key.startsWith('template:')) add(`parse_error_message template/${key.slice(9)}`, 'parse_error_message', ['D'], key);
  // ---- contract: the sentences, over the shipped pack
  for (const [n, v] of [['braces', '{x} {{y}} }'], ['$\' and $&', "'A1' does not match '^[a-z]+$' $& $1"], ['a lone surrogate', 'a\ud800b'], ['empty', ''], ['astral', '🐔 ไทย']]) {
    add(`schema_retry_feedback/${n}`, 'schema_retry_feedback', [v]);
    add(`parse_error_message/${n}`, 'parse_error_message', [v]);
    add(`validation_error_message/${n}`, 'validation_error_message', [v, v]);
    add(`document_error/${n}`, 'document_error', [v]);
    add(`tool_failed/${n}`, 'tool_failed', [v, v]);
  }
  for (const [n, v] of [['an int', 5], ['a float', 1.5], ['an integral float', 2.0], ['null', null], ['true', true], ['a list', ['a', 1]], ['an object', { a: 1 }]]) {
    add(`document_error/${n}`, 'document_error', [v]);
    add(`tool_failed/detail ${n}`, 'tool_failed', ['t', v]);
    add(`parse_error_message/${n}`, 'parse_error_message', [v]);
  }
  add('document_manifest/no parts', 'document_manifest', [[]]);
  add('document_manifest/no parts, a document with omissions', 'document_manifest', [[], [{ document: 'x', omissions: [omission()] }]]);
  add('document_manifest/one part, three rows', 'document_manifest', [[part()]]);
  add('document_manifest/rows 0, 1, 2 and 5', 'document_manifest', [[part({ rows: [] }), part({ rows: ['h'] }), part({ rows: ['h', 'a'] }), part({ rows: ['h', 'a', 'b', 'c', 'd'], row_count: 5 })]]);
  add('document_manifest/a row count of 0', 'document_manifest', [[part({ rows: [], row_count: 0 })]]);
  add('document_manifest/every omission subject', 'document_manifest', [[part({ omissions: [omission(), omission({ subject: 'blank-rows' }), omission({ subject: 'number-format', where: ['A1', 'B2'] }), omission({ subject: 'unmapped-text' }), omission({ subject: 'brand-new' })] })]]);
  for (const [n, facts] of [['no operator', { show_ops: 0 }], ['unmapped', { show_ops: 3, vouched: 0, unmapped: 2, images: 1, image_bytes: 9 }], ['whitespace', { show_ops: 3, vouched: 1 }], ['no character', { show_ops: 3 }], ['no facts', undefined], ['float facts', { show_ops: 2.7, vouched: 1.9, images: 1.5 }], ['negative facts', { show_ops: -1, unmapped: -2 }], ['string facts', { show_ops: '3', vouched: '0', unmapped: '2' }], ['a non-numeric string', { show_ops: 'x' }], ['null facts', null], ['a null show_ops', { show_ops: null }], ['a boolean show_ops', { show_ops: true, vouched: false }]]) {
    const om = { subject: 'unread-page', count: 1 };
    if (facts !== undefined) om.facts = facts;
    add(`document_manifest/unread-page ${n}`, 'document_manifest', [[part({ omissions: [om] })]]);
  }
  add('document_manifest/package media before its part, and one for no part', 'document_manifest', [[part()], [{ document: 'd.xlsx', omissions: [omission()] }, { document: 'other.xlsx', omissions: [omission(), omission({ subject: 'blank-rows' })] }]]);
  add('document_manifest/a duplicate document, the later wins', 'document_manifest', [[part()], [{ document: 'd.xlsx', omissions: [omission({ count: 1 })] }, { document: 'd.xlsx', omissions: [omission({ count: 7 })] }]]);
  add('document_manifest/a document with null omissions', 'document_manifest', [[part()], [{ document: 'd.xlsx', omissions: null }]]);
  add('document_manifest/braces and astral text in values', 'document_manifest', [[part({ document: '{x}.xlsx', part: '🐔 {0}', rows: ['{row}', 'ไทย', '$\''] })]]);
  add('document_manifest/a media omission without size', 'document_manifest', [[part({ omissions: [{ subject: 'media', count: 2 }] })]]);
  add('document_manifest/a number-format omission without where', 'document_manifest', [[part({ omissions: [{ subject: 'number-format', count: 2, what: 'w' }] })]]);
  add('document_manifest/an omission without what', 'document_manifest', [[part({ omissions: [{ subject: 'brand-new', count: 2 }] })]]);
  add('document_manifest/an omission without subject', 'document_manifest', [[part({ omissions: [{ count: 2, what: 'w' }] })]]);
  add('document_manifest/a float count and row count', 'document_manifest', [[part({ row_count: 3.0, index: 1.5, omissions: [omission({ count: 2.0, size: 1.5 })] })]]);
  add('document_manifest/a boolean count', 'document_manifest', [[part({ omissions: [omission({ count: true })] })]]);
  add('document_manifest/a part without rows', 'document_manifest', [[{ document: 'd', kind: 'k', index: 0, part: 'p', row_count: 1 }]]);
  add('document_page/a middle page', 'document_page', ['d.xlsx', 'Sheet1', 10, ['a', 'b'], 30, 12]);
  add('document_page/the last page', 'document_page', ['d.xlsx', 'Sheet1', 28, ['a', 'b'], 30, null]);
  add('document_page/an empty page', 'document_page', ['d.xlsx', 'Sheet1', 30, [], 30, null]);
  add('document_page/truncated', 'document_page', ['d.xlsx', 'Sheet1', 0, ['a'], 30, 1, 2048]);
  add('document_page/the bantamkit_read continuation', 'document_page', ['d.xlsx', 'Sheet1', 0, ['a'], 30, 1, 0, 'bantamkit_read_page_next']);
  add('document_page/an unknown next key', 'document_page', ['d.xlsx', 'Sheet1', 0, ['a'], 30, 1, 0, 'nope']);
  add('document_page/a float offset', 'document_page', ['d', 'p', 1.5, ['a', 'b'], 3, 3.5]);
  add('document_page/a negative offset', 'document_page', ['d', 'p', -2, ['a', 'b'], 3, 0]);
  add('document_page/a float truncation', 'document_page', ['d', 'p', 0, ['a'], 3, null, 0.0]);
  add('document_page/rows holding tabs and newlines', 'document_page', ['d', 'p', 0, ['a\tb', 'c\nd', ''], 3, null]);
  add('document_offset_past_end/past', 'document_offset_past_end', ['Sheet1', 50, 30]);
  add('document_offset_past_end/no rows', 'document_offset_past_end', ['Sheet1', 0, 0]);
  add('document_offset_past_end/a float row count', 'document_offset_past_end', ['Sheet1', 5, 2.5]);
  add('bantamkit_read_unknown_part/three parts', 'bantamkit_read_unknown_part', ['x', '/p/d.xlsx', ['a', 'b', 'c']]);
  add('bantamkit_read_unknown_part/no parts', 'bantamkit_read_unknown_part', ['x', 'd', []]);
  add('bantamkit_read_unknown_part/a non-string part name', 'bantamkit_read_unknown_part', ['x', 'd', ['a', 1, null]]);
  // J103-D5 (C6-C8 enforced, and the ten sentences only Python had, now generated on both).
  add('bantamkit_read_unknown_part/a contract without the key', 'bantamkit_read_unknown_part', ['x', 'd', ['a']], 'nokey:bantamkit_read_unknown_part');
  for (const [n, v] of [['a nested list and object', [[1, null], { b: true }]], ['an empty object', {}], ['an empty list', []], ['a huge integer', 1e20], ['a negative float', -0.5]]) {
    add(`document_error/${n}`, 'document_error', [v]);
    add(`tool_failed/detail ${n}`, 'tool_failed', ['t', v]);
  }
  add('document_page/rows null', 'document_page', ['d', 'p', 0, null, 3, null]);
  add('document_page/a string offset', 'document_page', ['d', 'p', '1', ['a'], 3, null]);
  add('document_page/a non-string row', 'document_page', ['d', 'p', 0, ['a', 2, null, { k: 1 }], 4, null]);
  add('document_offset_past_end/a string row count', 'document_offset_past_end', ['Sheet1', 5, '3']);
  add('document_offset_past_end/a null row count', 'document_offset_past_end', ['Sheet1', 5, null]);
  add('document_manifest/a string row count', 'document_manifest', [[part({ row_count: '3' })]]);
  add('document_manifest/a document entry without document', 'document_manifest', [[part()], [{ omissions: [omission()] }]]);
  add('document_manifest/an omission that is a string', 'document_manifest', [[part({ omissions: ['media'] })]]);
  add('document_manifest/where a string', 'document_manifest', [[part({ omissions: [omission({ subject: 'number-format', where: 'AB' })] })]]);
  add('document_manifest/where holding a number', 'document_manifest', [[part({ omissions: [omission({ subject: 'number-format', where: ['A1', 2] })] })]]);
  add('document_manifest/unread-page facts a list', 'document_manifest', [[part({ omissions: [{ subject: 'unread-page', count: 1, facts: [1] }] })]]);
  add('document_manifest/unread-page string facts with spaces and underscores', 'document_manifest', [[part({ omissions: [{ subject: 'unread-page', count: 1, facts: { show_ops: ' 1_0 ', vouched: '+0', unmapped: '-2' } }] })]]);
  add('document_manifest/unread-page a float string', 'document_manifest', [[part({ omissions: [{ subject: 'unread-page', count: 1, facts: { show_ops: '1.5' } }] })]]);
  add('document_manifest/unread-page a list show_ops', 'document_manifest', [[part({ omissions: [{ subject: 'unread-page', count: 1, facts: { show_ops: [1] } }] })]]);
  add('document_manifest/parts not a list', 'document_manifest', [5]);
  add('document_manifest/a list document, documents given', 'document_manifest', [[part({ document: ['a'] })], [{ document: 'x', omissions: [] }]]);
  add('document_manifest/a list document, no documents', 'document_manifest', [[part({ document: ['a'] })]]);
  add('document_manifest/a list document in documents', 'document_manifest', [[part()], [{ document: ['a'], omissions: [] }]]);
  add('schema_instruction/an object schema', 'schema_instruction', [{ type: 'object', properties: { a: { type: 'string', minLength: 1 } }, required: ['a'] }]);
  add('schema_instruction/an empty schema', 'schema_instruction', [{}]);
  add('schema_instruction/non-ASCII, a float and null', 'schema_instruction', [{ description: 'ไทย 🐔', minimum: 1.5, default: null }]);
  add('critique_feedback/ints and text', 'critique_feedback', [3, 4, 'needs a citation']);
  add('critique_feedback/odd values', 'critique_feedback', [null, true, ['a', 1]]);
  add('critique_feedback/braces in the feedback', 'critique_feedback', [1.5, 2, '{x} }']);
  add('json_answer_retry', 'json_answer_retry', []);
  add('loop_note/three', 'loop_note', [3]);
  add('loop_note/null', 'loop_note', [null]);
  add('loop_warn', 'loop_warn', []);
  add('document_unknown/two documents', 'document_unknown', ['x.xlsx', ['a.xlsx', 'b.csv']]);
  add('document_unknown/none', 'document_unknown', ['x', []]);
  add('document_unknown/a non-string name', 'document_unknown', ['x', ['a', 1]]);
  add('document_unknown/a string of names', 'document_unknown', ['x', 'ab']);
  const paste = (o) => ({ document: 'd.xlsx', kind: 'xlsx', index: 0, part: 'Sheet1', row_count: 3, rows: ['h', 'r1', 'r2'], ...o });
  add('document_paste/complete', 'document_paste', [[paste()]]);
  add('document_paste/partial', 'document_paste', [[paste({ rows: ['h'] })]]);
  add('document_paste/nothing fitted', 'document_paste', [[paste({ rows: [] })]]);
  add('document_paste/three parts', 'document_paste', [[paste(), paste({ part: 'S2', index: 1, rows: ['x'], row_count: 9 }), paste({ part: 'S3', rows: [] })]]);
  add('document_paste/no parts', 'document_paste', [[]]);
  add('document_paste/a part without row_count', 'document_paste', [[{ document: 'd', kind: 'k', index: 0, part: 'p', rows: ['a'] }]]);
  add('document_paste/a non-string row', 'document_paste', [[paste({ rows: ['h', 2, 'r2'] })]]);
  add('document_paste/a float row count', 'document_paste', [[paste({ row_count: 2.5, rows: ['a'] })]]);
  add('document_paste/a boolean row count', 'document_paste', [[paste({ row_count: true, rows: ['a'] })]]);
  add('tool_arguments/two', 'tool_arguments', ['t', ['a', 'b']]);
  add('tool_arguments/none', 'tool_arguments', ['t', []]);
  add('tool_arguments/null', 'tool_arguments', ['t', null]);
  add('tool_arguments/a non-string name', 'tool_arguments', ['t', ['a', 2]]);
  add('tool_argument_types/one', 'tool_argument_types', ['t', [['name', 'string', 'object']]]);
  add('tool_argument_types/three', 'tool_argument_types', ['t', [['a', 'string', 'integer'], ['b', 'integer', 'string'], ['c', 'array', 'null']]]);
  add('tool_argument_types/none', 'tool_argument_types', ['t', []]);
  add('tool_argument_types/two values', 'tool_argument_types', ['t', [['a', 'b']]]);
  add('tool_argument_types/four values', 'tool_argument_types', ['t', [['a', 'b', 'c', 'd']]]);
  add('tool_argument_types/a number', 'tool_argument_types', ['t', [5]]);
  // ---- contract: extract_json and schema_error, the inputs `validate` does not hold
  for (const [n, t] of [
    ['a fence then U+001C', '```json\x1c{"a": 1}```'], ['a fence then U+0085', '```json\x85{"a": 1}```'], ['a fence then U+FEFF', '```json\ufeff{"a": 1}```'],
    ['a fence then U+2028', '```json\u2028{"a": 1}```'], ['an upper-case JSON fence', '```JSON\n{"a": 1}\n```'], ['a tilde fence', '~~~json\n{"a": 1}\n~~~'],
    ['an unclosed fence', '```json\n{"a": 1}'], ['two fences', '```\n[1]\n``` and ```\n{"b": 2}\n```'], ['NaN', '{"a": NaN}'], ['a big int', '[123456789012345678901234567890]'],
    ['1e400', '[1e400, -1e400, -0.0, 1E5]'], ['nested 100,000 levels', `${'['.repeat(100000)}${']'.repeat(100000)}`], ['a lone surrogate escape', '{"a": "\\ud800"}'], ['a raw lone surrogate', '{"a": "\ud800"}'],
    ['prose led by U+FEFF', '\ufeff {"a": 1}'], ['prose with a U+3000 pad', '\u3000{"a": 1}\u3000'], ['a duplicate key', '{"a": 1, "a": 2}'], ['an empty text', ''],
  ]) {
    add(`extract_json/${n}`, 'extract_json', [t]);
    add(`schema_error/${n}`, 'schema_error', [t, { type: 'object' }]);
  }
  // J103-DX (F3): an int token past 4,300 digits (CPython's default `sys.int_max_str_digits`) is the
  // builtin `ValueError` `json` raises at that token, on both runtimes (Node read it as a BigInt).
  {
    const big = '1'.repeat(5000);
    for (const [n, t, schema] of [
      ['a bare 5,000-digit int', big, {}], ['an object holding one', `{"a": ${big}}`, { type: 'object' }],
      ['a negative one', `{"a": -${big}}`, {}], ['one in a list of strings', `[${big}]`, { type: 'array', items: { type: 'string' } }],
      ['4,301 digits', `[${'9'.repeat(4301)}]`, {}], ['4,300 digits (control)', `[${'9'.repeat(4300)}]`, {}],
      ['one before a syntax error', `{"a": ${big}, "b": }`, {}], ['one after a syntax error', `{"b": , "a": ${big}}`, {}],
      ['one with a fraction (a float, control)', `[${big}.5]`, {}], ['one in prose', `see {"a": ${big}} here`, {}],
      ['one in a fence', `\`\`\`json\n[${big}]\n\`\`\``, {}],
    ]) {
      // (`extract_json` over a malformed text raises the decoder's error, whose class name is F4's.)
      if (n !== 'one after a syntax error') add(`extract_json/int digits: ${n}`, 'extract_json', [t]);
      add(`schema_error/int digits: ${n}`, 'schema_error', [t, schema]);
    }
  }
  // ---- assets
  for (const [n, v] of [['a relative path', 'rel/pack'], ['doubled and trailing slashes', '/x//y/'], ['a trailing /.', '/x/y/.'], ['a ..', '/x/y/../z'], ['a tilde', '~/pack'], ['a space', ' '], ['a trailing space', '/x/y ']]) {
    add(`assets_root/BANTAMKIT_ASSETS ${n}`, 'assets_root', [], `raw:${v}`, true);
  }
  // J103-D8: an override of EXACTLY two separators is a root `pathlib` keeps (`//`), and every
  // loader path built under it starts with `//`; Node's `pyJoin` answered `/` (J103-D3's sweep:
  // 6 of 4,061 calls). `//.` and `//./` spell the same root; `///` is the control (one root).
  for (const [n, v] of [['exactly //', '//'], ['//.', '//.'], ['//./', '//./'], ['///', '///']]) {
    add(`assets_root/BANTAMKIT_ASSETS ${n}`, 'assets_root', [], `raw:${v}`, true);
    add(`load_tool_asset/absent, BANTAMKIT_ASSETS ${n}`, 'load_tool_asset', ['absent'], `raw:${v}`, true);
    add(`load_skill/absent, BANTAMKIT_ASSETS ${n}`, 'load_skill', ['absent'], `raw:${v}`, true);
    add(`load_schema/absent, BANTAMKIT_ASSETS ${n}`, 'load_schema', ['absent'], `raw:${v}`, true);
    add(`load_contract/default, BANTAMKIT_ASSETS ${n}`, 'load_contract', [], `raw:${v}`, true);
  }
  for (const name of ['plain', 'nameless', 'list', 'nan', 'bigint', 'float', 'bom', 'broken', 'dupe', 'proto', 'surrogate', 'deep', 'crlf', 'isdir', 'absent', 'noparams', 'str', 'null', 'float2', 'inf', 'edge', 'digits', 'digits4300']) {
    add(`load_tool_asset/${name}`, 'load_tool_asset', [name], 'loaders', name === 'isdir');
    add(`load_tool/${name}`, 'load_tool', [name], 'loaders', name === 'isdir');
  }
  for (const name of ['plain', 'notutf8', 'trailing', 'empty', 'absent', 'digits']) add(`load_schema/${name}`, 'load_schema', [name], 'loaders');
  // J103-D3 (A1, Q3b): the root's VALUE is enforced above (`str(path)` on Python); its TYPE is ruled
  // a language difference: `pathlib.Path` on Python, a string on Node (JS has no path type).
  specs.push({ name: 'assets_root/the return type', fn: 'assets_root_type', args: [], pack: 'loaders', posix: true, ruled: J103_D3_PATH_TYPE });
  // J103-D3 (A1 enforced): every loader under an override `pathlib` and `path.join` spell apart.
  for (const pack of ['loaders spelled //', 'loaders spelled /./', 'loaders spelled ..', 'loaders past a symlink']) {
    const posix = pack === 'loaders past a symlink';
    add(`assets_root/${pack}`, 'assets_root', [], pack, posix);
    add(`load_tool/plain, ${pack}`, 'load_tool', ['plain'], pack, posix);
    add(`load_tool_asset/absent, ${pack}`, 'load_tool_asset', ['absent'], pack, posix);
    add(`load_skill/crlf, ${pack}`, 'load_skill', ['crlf'], pack, posix);
  }
  // J103-DX (F6): npm 91's move, pinned: a loader over a `tools/` it cannot search raises
  // `PermissionError: [Errno 13] Permission denied: '<pack>/tools/<name>.json'` on both (it said
  // `tool asset not found` on Node before J103-D3), for a name that is there and one that is not.
  if (dirs.sealed !== undefined) {
    add('load_tool_asset/t, tools/ unsearchable (chmod 000)', 'load_tool_asset', ['t'], 'sealed', true);
    add('load_tool/t, tools/ unsearchable (chmod 000)', 'load_tool', ['t'], 'sealed', true);
    add('load_tool_asset/absent, tools/ unsearchable (chmod 000)', 'load_tool_asset', ['absent'], 'sealed', true);
  }
  for (const name of ['crlf', 'lonecr', 'bom', 'notutf8', 'absent']) add(`load_skill/${name}`, 'load_skill', [name], 'loaders');
  for (const name of ['trail', 'inner', 'ws', 'nel', 'u2028', 'absent']) add(`load_lang/${name}`, 'load_lang', [name], 'loaders');
  for (const name of ['', '.', ' ', 'a\u2028b', 'CON', 'trail.', '-', 'ไทย', 'a\tb', '..x', 'x..', '%2e%2e', 'a\u0000b', 'a:b', 'a/b', 'a\\b']) {
    add(`load_skill/name ${JSON.stringify(name)}`, 'load_skill', [name], 'loaders', ['CON', 'trail.', ' ', 'a\tb', 'a\u2028b'].includes(name));
  }
  // ---- experiment
  for (const v of ['a'.repeat(40), 'a'.repeat(64), 'A'.repeat(40), 'a'.repeat(41), `${'a'.repeat(40)}\n`, 'g'.repeat(40), '', 40, null, ['a'.repeat(40)], '٠'.repeat(40)]) {
    add(`full_sha/${JSON.stringify(v).slice(0, 50)}`, 'full_sha', [v]);
  }
  for (const v of ['0', '-0', '1', '1.5', '-1.5e3', '1E5', '1e400', '-1e400', '1e-400', '00', '01', '.5', '5.', '+1', ' 1', '1 ', '1\n', '١', '１', '0x10', 'NaN', 'Infinity', '1_0', '', '9007199254740993', '0.1', 5, null, true]) {
    add(`score_value/${JSON.stringify(v)}`, 'score_value', [v]);
  }
  const E = (id, score) => ({ id, score, sha: 'a'.repeat(40) });
  for (const [n, entries, dir] of [
    ['minimize', [E('b', '2'), E('a', '1'), E('c', '3')], 'minimize'],
    ['maximize', [E('b', '2'), E('a', '1'), E('c', '3')], 'maximize'],
    ['ties fall to the id by code point', [E('\uffff', '1'), E('😀', '1'), E('B', '1'), E('a', '1')], 'minimize'],
    ['an unparseable score counts 0', [E('a', 'x'), E('b', '-1'), E('c', '1')], 'minimize'],
    ['-0 ties 0', [E('b', '-0'), E('a', '0')], 'maximize'],
    ['an infinite score', [E('a', '1e400'), E('b', '-1e400'), E('c', '0')], 'maximize'],
    ['an unknown direction minimizes', [E('b', '2'), E('a', '1')], 'sideways'],
    ['an empty list', [], 'minimize'],
    ['an entry without score', [{ id: 'a', sha: 'x' }, E('b', '-1')], 'minimize'],
    ['an entry without id', [{ score: '1', sha: 'x' }, E('b', '1')], 'minimize'],
    ['a numeric score', [E('a', 2), E('b', 1)], 'minimize'],
    ['a numeric id', [E(2, '1'), E(1, '1')], 'minimize'],
    // J103-D2 (X1 enforced): an entry that is not a mapping, and a str id tied with an int id.
    ['a list entry', [[1], E('b', '1')], 'minimize'],
    ['a null entry', [E('b', '1'), null], 'minimize'],
    ['a str id tied with an int id', [E('a', '1'), E(1, '1')], 'minimize'],
  ]) {
    add(`rank/${n}`, 'rank', [entries, dir]);
  }
  const line = (o) => ({ unit: 'u', tokens: 10, duration_ms: 5, ...o });
  for (const [n, lines] of [
    ['two lines', [line(), line({ tokens: 3 })]],
    ['uncommitted annuls the line above', [line(), line({ tokens: 3 }), { unit: 'u', event: 'uncommitted' }]],
    ['uncommitted first', [{ unit: 'u', event: 'uncommitted' }, line()]],
    ['other units and events', [line({ unit: 'v' }), line({ event: 'clock_in' }), line({ event: null }), line({ event: false }), line({ event: '' })]],
    ['floats are truncated', [line({ tokens: 2.9, duration_ms: 0.5 })]],
    ['negatives and strings count 0', [line({ tokens: -1, duration_ms: '7' }), line({ tokens: true, duration_ms: null })]],
    ['a negative zero', [line({ tokens: -0.0 })]],
    ['a big float', [line({ tokens: 1e20 })]],
    ['not lines', [null, 1, 'x', [line()], line()]],
    ['a missing figure', [{ unit: 'u' }]],
    ['no lines', []],
  ]) {
    add(`spent/${n}`, 'spent', [lines, 'u']);
  }
  add('CANDIDATE_DIMENSIONS', 'candidate_dimensions', []);
  // ---- the error classes
  for (const args of [['BantamError', 'x'], ['TransportError', 'y'], ['AssetNotFound', 'z'], ['APIError', 404, 'b'.repeat(300)], ['APIError', 500, 'it\'s "q" 🐔'], ['APIError', 418, ''], ['BantamError', '']]) {
    add(`error/${args.join(' ').slice(0, 40)}`, 'error', args);
  }
  // ---- the client's constants and constructor fields (no request is made)
  add('client constants', 'client_constants', []);
  for (const [n, base, model, kw] of [
    ['defaults', 'http://127.0.0.1:9/v1', 'm', {}],
    ['trailing slashes', 'http://127.0.0.1:9/v1///', 'm', {}],
    ['only slashes', '///', 'm', {}],
    ['every option', 'http://127.0.0.1:9', 'qwen', { api_key: 'k', timeout: 1.5, max_retries: 5, seed: 7 }],
    ['a zero seed', 'http://127.0.0.1:9', 'm', { seed: 0 }],
  ]) {
    add(`client fields/${n}`, 'client_fields', [base, model, kw]);
  }
  return process.platform === 'win32' ? specs.filter((x) => !x.posix) : specs;
}

/** Every string naming a path under the scratch: `<ROOT>`, and `/` for the platform's separator. */
function maskRoot(v, root) {
  const walk = (x) => {
    if (typeof x === 'string') {
      const m = x.split(root).join('<ROOT>');
      return m.includes('<ROOT>') ? m.replace(/\\/g, '/') : m;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v);
}

async function observeDirect(ctx, specs, dirs, home) {
  const packOf = (s) => (s.pack === null ? null : s.pack.startsWith('raw:') ? s.pack.slice(4) : dirs[s.pack]);
  const answer = runRef(ctx, { calls: specs.map((s) => ({ fn: s.fn, args: s.args, assets: packOf(s) })) }, home);
  const dist = (m) => import(pathToFileURL(join(ctx.runtimeTs, 'dist', m)).href);
  const [c, a, x, cl, er, pj, cd, cs] = await Promise.all([dist('contract.js'), dist('assets.js'), dist('experiment.js'), dist('client.js'), dist('errors.js'), dist('pyjson.js'), dist('contractdoc.js'), dist('contractseams.js')]);
  const saved = process.env.BANTAMKIT_ASSETS;
  delete process.env.BANTAMKIT_ASSETS;
  const shipped = c.loadContract();
  const delta = (data) => {
    const out = {};
    for (const [k, v] of Object.entries(data)) if (!(k in shipped) || shipped[k] !== v) out[k] = v;
    return { n: Object.keys(data).length, delta: out, missing: Object.keys(shipped).filter((k) => !(k in data)) };
  };
  const camel = { schema_instruction: 'schemaInstruction', critique_feedback: 'critiqueFeedback', json_answer_retry: 'jsonAnswerRetry', loop_note: 'loopNote', loop_warn: 'loopWarn', document_unknown: 'documentUnknown', document_paste: 'documentPaste', tool_arguments: 'toolArguments', tool_argument_types: 'toolArgumentTypes', schema_retry_feedback: 'schemaRetryFeedback', parse_error_message: 'parseErrorMessage', validation_error_message: 'validationErrorMessage', document_manifest: 'documentManifest', document_page: 'documentPage', document_offset_past_end: 'documentOffsetPastEnd', bantamkit_read_unknown_part: 'bantamkitReadUnknownPart', document_error: 'documentError', tool_failed: 'toolFailed', schema_error: 'schemaError' };
  const node = (s) => {
    const f = s.fn;
    if (f === 'load_contract') return delta(c.loadContract(...s.args));
    if (f === 'required_keys') return [...c.REQUIRED_KEYS];
    if (f === 'parse_contract_document') return cd.parseContractDocument(...s.args);
    if (f === 'py_add') return cs.pyAdd(...s.args);
    if (camel[f]) return c[camel[f]](...s.args);
    if (f === 'extract_json') return pj.reprValue(c.extractJson(...s.args));
    if (f === 'assets_root') return a.assetsRoot();
    if (f === 'assets_root_type') return typeof a.assetsRoot();
    if (f === 'load_tool') return a.loadTool(...s.args);
    if (f === 'load_tool_asset') return a.loadToolAsset(...s.args);
    if (f === 'load_schema') return a.loadSchema(...s.args);
    if (f === 'load_skill') return a.loadSkill(...s.args);
    if (f === 'load_lang') return a.loadLang(...s.args);
    if (f === 'full_sha') return x.fullSha(...s.args);
    if (f === 'score_value') return x.scoreValue(...s.args);
    if (f === 'rank') return x.rank(...s.args);
    if (f === 'spent') return x.spent(...s.args);
    if (f === 'candidate_dimensions') return [...x.CANDIDATE_DIMENSIONS];
    if (f === 'error') {
      const [name, ...rest] = s.args;
      const cls = { BantamError: er.BantamError, TransportError: cl.TransportError, APIError: cl.APIError, AssetNotFound: a.AssetNotFound }[name];
      const e = new cls(...rest);
      const o = { name: e.name, message: e.message, bantam: e instanceof er.BantamError };
      if (e instanceof cl.APIError) Object.assign(o, { status: e.statusCode, body: e.body });
      return o;
    }
    if (f === 'client_constants') return { BODY_SNIPPET: cl.BODY_SNIPPET, MEASURED: cl.MEASURED, UNREPORTED: cl.UNREPORTED, UNCHECKED: cl.UNCHECKED };
    if (f === 'client_fields') {
      const [base, model, kw] = s.args;
      const o = {};
      if ('api_key' in kw) o.apiKey = kw.api_key;
      if ('timeout' in kw) o.timeoutMs = kw.timeout * 1000;
      if ('max_retries' in kw) o.maxRetries = kw.max_retries;
      if ('seed' in kw) o.seed = kw.seed;
      const k = new cl.OpenAICompatible(base, model, o);
      return { baseUrl: k.baseUrl, model: k.model, apiKey: k.apiKey, maxRetries: k.maxRetries, timeoutMs: k.timeoutMs, seed: k.seed, responseFormatUnsupported: k.responseFormatUnsupported };
    }
    throw new Error(`g11_j99: unknown fn ${f}`);
  };
  const out = [];
  try {
    for (const [i, s] of specs.entries()) {
      const pack = packOf(s);
      if (pack === null) delete process.env.BANTAMKIT_ASSETS;
      else process.env.BANTAMKIT_ASSETS = pack;
      let nd;
      try {
        nd = { ok: tag(node(s)) };
      } catch (e) {
        nd = threw(e);
      }
      delete process.env.BANTAMKIT_ASSETS;
      out.push({ py: answer.results[i], node: nd });
    }
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
  // the pack paths are the scratch's; neither side's answer may depend on where that is
  const root = dirname(dirname(dirs.loaders));
  return out.map((o) => maskRoot(o, root));
}

// ------------------------------------------------------------------------- the client calls

/** A process environment built from nothing: no operator variable reaches either client. */
function bareEnv(home, extra = {}) {
  mkdirSync(join(home, '.tmp'), { recursive: true });
  return { PATH: '/usr/bin:/bin', HOME: home, USERPROFILE: home, TMPDIR: join(home, '.tmp'), LANG: 'en_US.UTF-8', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}), ...extra };
}

function runRef(ctx, payload, home, extra = {}) {
  const r = spawnSync(ctx.python, [REF], { input: JSON.stringify(payload), env: bareEnv(home, extra), timeout: 600_000, maxBuffer: 256 << 20 });
  if (r.error || r.status !== 0) throw new Error(`g11_j99: the reference failed: ${r.error?.message ?? ''}${r.stderr}`);
  return JSON.parse(r.stdout.toString('utf8'));
}

const OK_BODY = JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'drafted' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3 } });

/** The stub, as source (one process, both sides; it logs every request, then answers by scenario). */
const STUB = `
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const log = process.argv[2];
const OK = ${JSON.stringify(OK_BODY)};
const L = (s) => Buffer.from(s, 'latin1');
const answers = {
  ok: () => [200, OK],
  nonutf8: () => [200, Buffer.concat([L('{"choices":[{"message":{"content":"caf'), L('\\xe9'), L('"}}]}')])],
  latin1charset: () => [200, L('{"choices":[{"message":{"content":"caf\\xe9"}}]}'), { 'Content-Type': 'application/json; charset=iso-8859-1' }],
  utf16: () => [200, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(OK, 'utf16le')])],
  utf16nobom: () => [200, Buffer.from(OK, 'utf16le')],
  utf32: () => [200, Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), ...[...OK].map((c) => { const b = Buffer.alloc(4); b.writeUInt32LE(c.codePointAt(0)); return b; })])],
  gzipped: () => [200, gzipSync(OK), { 'Content-Encoding': 'gzip' }],
  empty200: () => [200, ''],
  e204: () => [204, ''],
  nulljson: () => [200, 'null'],
  nan: () => [200, '{"choices":[{"message":{"content":"x"}}],"usage":{"prompt_tokens":NaN,"completion_tokens":Infinity}}'],
  bigint: () => [200, '{"choices":[{"message":{"content":"x"}}],"usage":{"prompt_tokens":1180591620717411303424,"completion_tokens":18446744073709551617}}'],
  floats: () => [200, '{"choices":[{"message":{"content":1.0}}],"usage":{"prompt_tokens":1e400,"completion_tokens":-0.0}}'],
  deep: () => [200, '{"choices":[{"message":{"content":"x"}}],"x":' + '['.repeat(100000) + ']'.repeat(100000) + '}'],
  e500bad: () => [500, Buffer.concat([L('boom '), L('\\xe9\\xff\\xf0\\x80\\x80'), L(' end')])],
  e404bad: () => [404, Buffer.concat([L('nf '), L('\\xe9\\xff')])],
  e500latin1: () => [500, L('caf\\xe9'), { 'Content-Type': 'text/plain; charset=latin-1' }],
  e404latin1: () => [404, L('caf\\xe9'), { 'Content-Type': 'text/plain; charset=iso-8859-1' }],
  e404utf16: () => [404, Buffer.from('nf', 'utf16le'), { 'Content-Type': 'text/plain; charset=utf-16le' }],
  e304: () => [304, ''],
  e300: () => [300, 'many'],
  e201: () => [201, OK],
  choicestr: () => [200, '{"choices":["x"]}'],
  msglist: () => [200, '{"choices":[{"message":[1]}]}'],
  usagelist: () => [200, '{"choices":[{"message":{"content":"x"},"finish_reason":["a"]}],"usage":[1]}'],
  contentobj: () => [200, '{"choices":[{"message":{"content":{"a":[1,2.5,null,true]}}}]}'],
  wsjson: () => [200, ' \\n\\t' + OK + ' \\n'],
  trailing: () => [200, OK + ' x'],
  bomjsoncrlf: () => [200, '\\ufeff' + OK.replace(/,/g, ',\\r\\n')],
};
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const viaProxy = /^https?:\\/\\//i.test(req.url);
    const path = viaProxy ? new URL(req.url).pathname : req.url;
    const [, side, scenario, k] = path.split('/');
    appendFileSync(log, JSON.stringify({ side, scenario, k: ((k ?? '').match(/^k[0-9]+/) ?? [null])[0], viaProxy, path: '/' + path.split('/').slice(2).join('/'), method: req.method,
      authorization: req.headers.authorization ?? null, contentType: req.headers['content-type'] ?? null, contentLength: req.headers['content-length'] ?? null,
      names: Object.keys(req.headers).sort(), connection: req.headers.connection ?? null, acceptEncoding: req.headers['accept-encoding'] ?? null,
      userAgent: (req.headers['user-agent'] ?? '').replace(/[0-9.]+$/, '<v>') || null, body: body.toString('base64') }) + '\\n');
    const [status, text, headers = {}] = (answers[scenario] ?? (() => [599, 'unknown']))();
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(text);
  });
});
const closed = createServer();
closed.listen(0, '127.0.0.1', () => {
  const cp = closed.address().port;
  closed.close(() => server.listen(0, '127.0.0.1', () => process.stdout.write(server.address().port + ' ' + cp + '\\n')));
});
process.on('SIGTERM', () => process.exit(0));
`;

/** The Node side of a client spec, as its own process (it reads the environment it is given). */
const NODE_DRIVER = `
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { OpenAICompatible, APIError } = await import(pathToFileURL(process.argv[2]).href);
${tag.toString()}
const cases = JSON.parse(readFileSync(0, 'utf8'));
const out = [];
for (const c of cases) {
  const kw = c.kw ?? {};
  const opts = { sleep: async () => {} };
  if ('api_key' in kw) opts.apiKey = kw.api_key;
  if ('timeout' in kw) opts.timeoutMs = kw.timeout * 1000;
  if ('max_retries' in kw) opts.maxRetries = kw.max_retries;
  if ('seed' in kw) opts.seed = kw.seed;
  let o;
  try {
    const cl = new OpenAICompatible(c.base, c.model ?? 'm', opts);
    try {
      const r = await cl.chat(c.messages, c.rf == null ? {} : { responseFormat: c.rf });
      o = { ok: tag({ role: r.message.role, content: r.message.content, promptTokens: r.usage.promptTokens, completionTokens: r.usage.completionTokens, finishReason: r.usage.finishReason, verdict: r.usage.promptTokensVerdict, memo: cl.responseFormatUnsupported }) };
    } catch (e) {
      o = { threw: e.name && e.name !== 'Error' ? e.name : e.constructor.name, message: e.message };
      if (e instanceof APIError) Object.assign(o, { status: e.statusCode, body: e.body });
    }
  } catch (e) {
    o = { threw: e.name && e.name !== 'Error' ? e.name : e.constructor.name, message: e.message };
  }
  out.push(o);
}
process.stdout.write(JSON.stringify(out));
`;

const U = [{ role: 'user', content: 'x' }];

/**
 * [name, scenario, base(side, k) override | null, kw, extra env, why?]. The base names the stub as
 * `http://127.0.0.1:<port>/<side>/<scenario>/k<i>` unless the spec spells its own.
 */
function clientSpecs() {
  const specs = [];
  const add = (name, scenario, o = {}) => specs.push({ name, scenario, ...o });
  for (const s of ['nonutf8', 'latin1charset', 'utf16', 'utf16nobom', 'utf32', 'gzipped', 'empty200', 'e204', 'nulljson', 'nan', 'bigint', 'floats', 'deep', 'e500bad', 'e404bad', 'e500latin1', 'e404latin1', 'e404utf16', 'e304', 'e300', 'e201', 'choicestr', 'msglist', 'usagelist', 'contentobj', 'wsjson', 'trailing', 'bomjsoncrlf']) {
    add(`a response: ${s}`, s);
  }
  add('the request header set', 'ok', { headers: true });
  add('a base URL with no scheme', 'ok', { base: (p) => `127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a base URL whose host reads as a scheme', 'ok', { base: (p) => `localhost:${p.port}/<side>/ok/<k>` });
  add('an empty base URL', 'ok', { base: () => '' });
  add('an ftp base URL', 'ok', { base: (p) => `ftp://127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a base URL led by a space', 'ok', { base: (p) => ` http://127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a base URL ending in a space', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k> ` });
  add('a base URL holding a backslash', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>\\x` });
  add('a base URL holding a space', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>/a b` });
  add('a base URL holding Thai', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>/ไทย` });
  add('a base URL holding a bad percent escape', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>/%zz` });
  add('a base URL with a query', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>?x=1` });
  add('a base URL with a fragment', 'ok', { base: (p) => `http://127.0.0.1:${p.port}/<side>/ok/<k>#f` });
  add('an upper-case scheme', 'ok', { base: (p) => `HTTP://127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a user and password in the base URL', 'ok', { base: (p) => `http://u:p%40ss@127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a user alone in the base URL', 'ok', { base: (p) => `http://u@127.0.0.1:${p.port}/<side>/ok/<k>` });
  add('a key ending in a newline', 'ok', { kw: { api_key: 'sk-abc\n' } });
  add('a key holding a Latin-1 letter', 'ok', { kw: { api_key: 'sk-é' } });
  add('a key holding Thai', 'ok', { kw: { api_key: 'sk-ไทย' } });
  add('an empty key', 'ok', { kw: { api_key: '' } });
  add('a key with spaces at both ends', 'ok', { kw: { api_key: ' sk ' } });
  add('a key holding a tab', 'ok', { kw: { api_key: 'a\tb' } });
  // httpx's words for a zero timeout are the platform's (EINPROGRESS here, a timeout elsewhere).
  add('a zero timeout', 'ok', { kw: { timeout: 0 }, wholeTail: true });
  add('a negative attempt count', 'ok', { kw: { max_retries: -1 } });
  add('a seed of 0', 'ok', { kw: { seed: 0 } });
  add('a negative seed', 'ok', { kw: { seed: -3 } });
  add('a Thai model name', 'ok', { model: 'ไทย/🐔' });
  add('a string response_format', 'ok', { rf: 'json' });
  add('an empty response_format', 'ok', { rf: {} });
  add('an empty role and content', 'ok', { messages: [{ role: '', content: '' }] });
  add('no messages', 'ok', { messages: [] });
  add('U+2028 and a NUL in content', 'ok', { messages: [{ role: 'user', content: 'a\u2028b\u0000c\u007f' }] });
  // The proxy variables: the base is the port the stub closed, the proxy is the stub.
  for (const [n, env] of [['HTTP_PROXY', { HTTP_PROXY: '<proxy>' }], ['http_proxy', { http_proxy: '<proxy>' }], ['ALL_PROXY', { ALL_PROXY: '<proxy>' }], ['HTTP_PROXY with NODE_USE_ENV_PROXY=1', { HTTP_PROXY: '<proxy>', NODE_USE_ENV_PROXY: '1' }], ['HTTP_PROXY with NO_PROXY naming the host', { HTTP_PROXY: '<proxy>', NO_PROXY: '127.0.0.1' }]]) {
    add(`${n} names a proxy, the base a closed port`, 'ok', { base: (p) => `http://127.0.0.1:${p.closed}/<side>/ok/<k>`, kw: { max_retries: 1 }, env });
  }
  return specs;
}

/** A transport failure's tail is the OS's or the library's words: kept only as their kind. */
function maskClient(o, ports, whole) {
  const s = JSON.stringify(o).split(`:${ports.port}`).join(':<PORT>').split(`:${ports.closed}`).join(':<CLOSED>');
  const v = JSON.parse(s);
  if (typeof v.message === 'string') {
    v.message = v.message.replace(/^(chat failed after -?\d+ attempts: )(\[(?:Errno|WinError) -?\d+\].*|(?:connect|read|write) E[A-Z]+.*)$/s, '$1<the OS words>');
    if (whole) v.message = v.message.replace(/^(chat failed after -?\d+ attempts: ).*$/s, '$1<the library or OS words>');
  }
  return v;
}

async function startStub(root) {
  const script = join(root, 'g11-j99-stub.mjs');
  const log = join(root, 'g11-j99-requests.jsonl');
  writeFileSync(script, STUB);
  writeFileSync(log, '');
  const child = spawn(process.execPath, [script, log], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [port, closed] = await new Promise((resolve, reject) => {
    let buf = '';
    child.on('error', reject);
    child.stdout.on('data', (d) => {
      buf += d;
      if (buf.includes('\n')) resolve(buf.trim().split(' ').map(Number));
    });
  });
  return { child, log, port, closed };
}

async function observeClient(ctx, specs, root) {
  const home = join(root, 'home');
  const driver = join(root, 'g11-j99-node-driver.mjs');
  writeFileSync(driver, NODE_DRIVER);
  const stub = await startStub(root);
  const ports = { port: stub.port, closed: stub.closed };
  const answers = { py: [], node: [] };
  try {
    // one batch per distinct extra environment, so each process reads only its own
    const groups = new Map();
    specs.forEach((s, i) => {
      const key = JSON.stringify(s.env ?? {});
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    });
    for (const [key, idx] of groups) {
      const env = Object.fromEntries(Object.entries(JSON.parse(key)).map(([k, v]) => [k, v === '<proxy>' ? `http://127.0.0.1:${stub.port}` : v]));
      for (const side of ['py', 'node']) {
        const cases = idx.map((i) => {
          const s = specs[i];
          const base = (s.base ?? ((p) => `http://127.0.0.1:${p.port}/<side>/${s.scenario}/<k>`))(ports).replace('<side>', side).replace('<k>', `k${i}`);
          return { base, model: s.model ?? 'm', kw: s.kw ?? {}, messages: s.messages ?? U, rf: s.rf ?? null };
        });
        let got;
        if (side === 'py') got = runRef(ctx, { client: cases }, home, env).results;
        else {
          const r = spawnSync(process.execPath, [driver, join(ctx.runtimeTs, 'dist', 'client.js')], { input: JSON.stringify(cases), env: bareEnv(home, env), timeout: 600_000, maxBuffer: 256 << 20 });
          if (r.error || r.status !== 0) throw new Error(`g11_j99: the node driver failed: ${r.error?.message ?? ''}${r.stderr}`);
          got = JSON.parse(r.stdout.toString('utf8'));
        }
        idx.forEach((i, j) => {
          answers[side][i] = got[j];
        });
      }
    }
  } finally {
    stub.child.kill('SIGTERM');
  }
  const rows = readFileSync(stub.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return specs.map((s, i) => {
    const o = {};
    for (const side of ['py', 'node']) {
      const reqs = rows.filter((r) => r.side === side && r.k === `k${i}`);
      const view = s.headers
        ? reqs.map((r) => ({ names: r.names, connection: r.connection, acceptEncoding: r.acceptEncoding, userAgent: r.userAgent }))
        : reqs.map((r) => ({ viaProxy: r.viaProxy, method: r.method, path: r.path.replace(`/k${i}`, '/<k>'), authorization: r.authorization, contentType: r.contentType, contentLength: r.contentLength, body: r.body }));
      o[side] = { answer: maskClient(answers[side][i], ports, s.wholeTail), requests: view };
    }
    return o;
  });
}

// ------------------------------------------------------------------------------ the cases

function casesFor(suite, specs, observed, pins, record, notes, how) {
  const cases = [];
  const bad = [];
  specs.forEach((spec, i) => {
    const o = observed[i];
    const key = `${suite}::${spec.name}`;
    const same = JSON.stringify(o.py) === JSON.stringify(o.node);
    if (record) {
      if ((spec.why || spec.ruled) && same) bad.push(`${key}: ${spec.ruled ? 'ruled' : 'UNRULED'} but agrees`);
      if (!spec.why && !spec.ruled && !same) bad.push(`${key}: agree but differs:\n  py   ${JSON.stringify(o.py).slice(0, 600)}\n  node ${JSON.stringify(o.node).slice(0, 600)}`);
      record[key] = { py: o.py, node: o.node };
      return;
    }
    const pin = pins[key];
    if (spec.ruled) cases.push({ name: `J99-1 ${key}`, kind: 'json', expected: o.py, actual: o.node, ruling: spec.ruled });
    else if (spec.why) cases.push({ name: `J99-1 ${key}`, kind: 'json', expected: o.py, actual: o.node, ruling: UNRULED_J99 + spec.why });
    else cases.push({ name: `J99-1 ${key}`, kind: 'json', expected: o.py, actual: o.node });
    for (const side of ['py', 'node']) {
      cases.push({ name: `LITERAL: J99-1 ${key} (${side})`, kind: 'json', expected: pin ? pin[side] : 'NO PIN RECORDED (BANTAMKIT_J99_RECORD=1)', actual: o[side] });
    }
  });
  if (bad.length) throw new Error(`g11_j99: refusing to record pins:\n${bad.join('\n')}`);
  notes.push(`J99-1 (#316 G11 prep): ${specs.filter((s) => !s.why && !s.ruled).length} agreeing, ${specs.filter((s) => s.ruled).length} ruled and ${specs.filter((s) => s.why).length} UNRULED DIVERGENCE specs (${cases.length} cases); ${how}`);
  return cases;
}

/**
 * Each divergence family: what each side answers, who would notice, and the recommendation
 * (J99-1's report, `.shiftwork/briefs-job99/J99-1-report.md`, section 5). `WHY` maps every pinned
 * key to its family's sentence.
 */
const FAMILIES = {
  // C1-C5 (a pack contract outside the subset, malformed, refused by YAML only, read apart, or empty /
  // a non-mapping) are enforced since J103-D4: `contractdoc.ts` is generated and both runtimes read a
  // contract with it (docs/porting.md, J103-D4, has the subset in one table).
  // C6-C8 (a template outside `{name}` fields, a non-string field, a record missing a key or holding
  // a value the builtin refuses, a contract without a key a renderer reads) are enforced since
  // J103-D5: `contractrender.ts` is generated and both runtimes render with it.
  C9: ['validate', 'a model output nested 100,000 levels: both crash, Python RecursionError, Node RangeError; recommended: neither: one "nested too deeply" refusal, as G9 D12 was ruled', [
    'extract_json/nested 100,000 levels', 'schema_error/nested 100,000 levels']],
  // C10 (`extract_json('')`: Python `ValueError`, Node `PyValueError`) is enforced since J103-D6:
  // `contract.ts` is generated and both runtimes raise the builtin name, `ValueError`.
  // A1 (`assets_root()` and the loaders' paths under an override `pathlib` and `path.join` spell
  // apart) and A2 (`load_tool` over a manifest without a key, or not an object) are enforced since
  // J103-D3: assets.ts is generated and answers as Python.
  A3: ['validate', 'a malformed pack JSON asset (a BOM, broken, trailing data, empty) is refused with CPython\'s `json` sentence on both sides since J103-D3 (the loaders read through pyjson), under two class names: `JSONDecodeError` on Python, `SyntaxError` on Node, because `shiftwork.ts`\'s `accountingSchema` reads the refusal by that name to answer ACCOUNTING_SHAPE_UNREADABLE (J103-A3\'s file in wave 1); 100,000 levels RecursionError vs RangeError waits for J103-A3\'s fixed depth limit (J103-DM); recommended: Python (the class name `JSONDecodeError` once that catch holds `PyJSONDecodeError`)', [
    'load_tool_asset/bom', 'load_tool/bom', 'load_tool_asset/broken', 'load_tool/broken', 'load_tool_asset/deep', 'load_tool/deep', 'load_schema/trailing', 'load_schema/empty']],
  // X1 (`rank` over an entry without `score` or `id`, or with a numeric id) is enforced since
  // J103-D2: experiment.ts is generated and answers as Python (KeyError, ids compared as Python).
  L1: ['llm-client', 'a 200 body that is not UTF-8: Python lets UnicodeDecodeError escape `chat` (the drafter says unreachable), Node decodes with U+FFFD and answers (the drafter drafts with U+FFFD); recommended: Python (refuse), the sentence to be the landing unit\'s', [
    'a response: nonutf8', 'a response: latin1charset']],
  L2: ['llm-client', 'a UTF-16 or UTF-32 JSON body: Python (`json.loads(bytes)` detects the encoding) answers, Node raises JSONDecodeError; recommended: Python (port the detection into pyjson)', [
    'a response: utf16', 'a response: utf16nobom', 'a response: utf32']],
  L3: ['llm-client', 'a gzip body: httpx asked for gzip and decodes it, Node asked for nothing and raises JSONDecodeError; only a server compressing unasked would show it to Node; recommended: ruled-different with the header set (L7)', [
    'a response: gzipped']],
  L4: ['llm-client', '`usage` counts past 2**53: Python keeps the exact int, Node rounds to a double; recommended: Python', [
    'a response: bigint']],
  L5: ['llm-client', 'a response nested 100,000 levels: both crash, Python RecursionError, Node RangeError; recommended: neither: one "nested too deeply" refusal (G9 D12)', [
    'a response: deep']],
  L6: ['llm-client', 'an error body in a declared charset (latin-1, UTF-16): Python decodes with the charset, Node always as UTF-8 (U+FFFD, NULs); recommended: Python', [
    'a response: e500latin1', 'a response: e404latin1', 'a response: e404utf16']],
  L7: ['llm-client', 'the request header set: httpx adds Accept, Accept-Encoding: gzip, deflate, User-Agent python-httpx and keep-alive; Node sends Connection: close and none of those; the endpoint sees it; recommended: ruled-different (each HTTP library\'s defaults)', [
    'the request header set']],
  L8: ['llm-client', 'a base URL that is not http(s) (no scheme, a host read as a scheme, empty, ftp, a leading space): Python retries and raises TransportError with httpx\'s sentence after N attempts and N-1 waits, Node throws TypeError at once (or trims the space and sends); BANTAMKIT_LLM_URL without http:// is a plausible mistake; recommended: neither: one BantamError before the first attempt', [
    'a base URL with no scheme', 'a base URL whose host reads as a scheme', 'an empty base URL', 'an ftp base URL', 'a base URL led by a space']],
  L9: ['llm-client', 'a backslash in the base URL\'s path is sent as is by Python and turned into `/` by Node\'s WHATWG URL; recommended: Python', [
    'a base URL holding a backslash']],
  L10: ['llm-client', 'credentials in the base URL: Python sends `Authorization: Basic <user:password>` (replacing the Bearer key), Node sends `Bearer <key>` and drops them; the skill drafter sends no key, so BANTAMKIT_LLM_URL is where a user would put them; recommended: Python', [
    'a user and password in the base URL', 'a user alone in the base URL']],
  L11: ['llm-client', 'an API key that is not a valid header value (a trailing newline, non-ASCII, empty, padded): Python raises UnicodeEncodeError or retries and raises TransportError quoting the key ("Illegal header value b\'Bearer sk-...\'"), Node sends it (Latin-1, empty, trimmed) or throws TypeError at once; recommended: neither: refuse before sending, one BantamError that does NOT quote the key', [
    'a key ending in a newline', 'a key holding a Latin-1 letter', 'a key holding Thai', 'an empty key', 'a key with spaces at both ends']],
  L12: ['llm-client', 'a zero timeout: Python fails every attempt (no time to connect), Node reads 0 as no timeout and answers; recommended: Python (0 is no time)', [
    'a zero timeout']],
  L13: ['llm-client', 'HTTP_PROXY / http_proxy / ALL_PROXY: httpx (trust_env) sends through the proxy, Node ignores them (also with NODE_USE_ENV_PROXY=1, the client passes `agent: false`); a user behind a proxy, or with a proxy and a local endpoint not in NO_PROXY, would see one runtime reach the endpoint and the other not; recommended: Python (honour the standard variables and NO_PROXY), the owner to confirm', [
    'HTTP_PROXY names a proxy, the base a closed port', 'http_proxy names a proxy, the base a closed port', 'ALL_PROXY names a proxy, the base a closed port', 'HTTP_PROXY with NODE_USE_ENV_PROXY=1 names a proxy, the base a closed port']],
};
const WHY = {};
for (const [id, [suite, sentence, names]] of Object.entries(FAMILIES)) for (const n of names) WHY[`${suite}::${n}`] = `${id}: ${sentence}`;

export { FAMILIES };

export async function j99Suite(ctx, suite) {
  const root = join(ctx.scratch, `g11-j99-${suite}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, 'home'), { recursive: true });
  const notes = [];
  let specs;
  let observed;
  let how;
  if (suite === 'validate') {
    const dirs = packs(root, ctx.repoRoot);
    specs = directSpecs(dirs);
    try {
      observed = await observeDirect(ctx, specs, dirs, join(root, 'home'));
    } finally {
      if (dirs.sealed !== undefined) chmodSync(join(dirs.sealed, 'tools'), 0o755);
    }
    if (dirs.sealed === undefined) notes.push('J103-DX (F6): the 3 `tools/ unsearchable (chmod 000)` specs are withheld: Windows, or root (which searches anything)');
    how = 'direct calls on both sides, Python in a process with an environment built from nothing, every pack under the scratch';
  } else if (suite === 'llm-client') {
    specs = clientSpecs();
    observed = await observeClient(ctx, specs, root);
    how = 'both clients as processes with an environment built from nothing, against a loopback stub; no network host, no real key';
  } else {
    return { cases: [], notes };
  }
  for (const s of specs) {
    const w = WHY[`${suite}::${s.name}`];
    if (w) s.why = w;
  }
  const pinsAll = existsSync(PINS) ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
  const record = RECORD ? {} : null;
  const cases = casesFor(suite, specs, observed, pinsAll, record, notes, how);
  if (RECORD) {
    for (const k of Object.keys(pinsAll)) if (k.startsWith(`${suite}::`)) delete pinsAll[k];
    Object.assign(pinsAll, record);
    const sorted = Object.fromEntries(Object.keys(pinsAll).sort().map((k) => [k, pinsAll[k]]));
    writeFileSync(PINS, `${JSON.stringify(sorted, null, 1)}\n`);
    notes.push(`J99-1: recorded ${Object.keys(record).length} ${suite} pins into ${PINS}`);
  }
  return { cases, notes };
}

/** For the survey script: every spec's two answers, nothing compared. */
export async function j99Survey(ctx, suite) {
  const root = join(ctx.scratch, `g11-j99-${suite}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, 'home'), { recursive: true });
  if (suite === 'validate') {
    const dirs = packs(root, ctx.repoRoot);
    const specs = directSpecs(dirs);
    return { specs, observed: await observeDirect(ctx, specs, dirs, join(root, 'home')) };
  }
  const specs = clientSpecs();
  return { specs, observed: await observeClient(ctx, specs, root) };
}
