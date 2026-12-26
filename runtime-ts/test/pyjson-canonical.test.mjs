// CPython's serializer and text rules that the port reproduces (`pyjson.ts`, `memory/pyfs.ts`).
// These cases stood in the Shiftwork tests until J105-BA7 removed that module.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const { dumpJson, fromJs, parseJson, toJs } = await import(new URL('pyjson.js', dist));
const { pyReadText, pyReplace, pyRepr, pySuffix } = await import(new URL('memory/pyfs.js', dist));

test('ensure_ascii: every non-ASCII codepoint leaves as \\uXXXX, astral as a surrogate pair', () => {
  assert.equal(dumpJson(fromJs({ th: 'แ', dash: '—', face: '😀' })), '{"th": "\\u0e41", "dash": "\\u2014", "face": "\\ud83d\\ude00"}');
});

test('ensure_ascii escapes DEL and every C0 control, and does NOT escape a solidus', () => {
  assert.equal(dumpJson(fromJs('\x7f')), '"\\u007f"');
  assert.equal(dumpJson(fromJs('\b\f\n\r\t\v\x07\0')), '"\\b\\f\\n\\r\\t\\u000b\\u0007\\u0000"');
  assert.equal(dumpJson(fromJs('a/b')), '"a/b"');
  assert.equal(dumpJson(fromJs('  ')), '"\\u00a0\\u2028"');
});

test('separators: `, ` and `: ` with no indent, `,` and `: ` with one', () => {
  assert.equal(dumpJson(fromJs({ a: 1, b: [1, 2] })), '{"a": 1, "b": [1, 2]}');
  assert.equal(dumpJson(fromJs({ a: 1, b: [1, 2] }), { indent: 2 }), '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}');
  assert.equal(dumpJson(fromJs({ a: {}, b: [] }), { indent: 2 }), '{\n  "a": {},\n  "b": []\n}');
  assert.equal(dumpJson(fromJs([]), { indent: 2 }), '[]');
});

test('sort_keys is a CODEPOINT sort, which UTF-16 gets wrong for every astral key', () => {
  // 'z' < U+E000 < U+1F600 by codepoint. By UTF-16 unit the lead surrogate 0xD83D sorts
  // BEFORE 0xE000, so a bare `.sort()` emits these three keys in the wrong order.
  assert.equal(
    dumpJson(fromJs(new Map([['\u{1F600}', 1], ['', 2], ['z', 3]])), { sortKeys: true }),
    '{"z": 3, "\\ue000": 2, "\\ud83d\\ude00": 1}',
  );
  assert.equal(
    dumpJson(fromJs(new Map([['b', 1], ['A', 2], ['a', 3], ['_', 4], ['', 5]])), { sortKeys: true }),
    '{"": 5, "A": 2, "_": 4, "a": 3, "b": 1}',
  );
});

test('sort_keys off keeps insertion order, and an update to an existing key keeps its slot', () => {
  const m = new Map([['a', 1], ['b', 2]]);
  m.set('a', 9);
  m.set('c', 3);
  assert.equal(dumpJson(fromJs(m)), '{"a": 9, "b": 2, "c": 3}');
});

test('float boundaries: repr is shortest-round-trip in BOTH runtimes and formats in neither the same way', () => {
  const dump = (literal) => dumpJson(parseJson(`{"n": ${literal}}`));
  assert.equal(dump('5.0'), '{"n": 5.0}'); // JSON.stringify says 5
  assert.equal(dump('-0.0'), '{"n": -0.0}'); // JSON.stringify says 0
  assert.equal(dump('0.30000000000000004'), '{"n": 0.30000000000000004}'); // 17 significant digits
  assert.equal(dump('1234567890123456.7'), '{"n": 1234567890123456.8}');
  assert.equal(dump('1e16'), '{"n": 1e+16}'); // JS: 10000000000000000
  assert.equal(dump('1e-5'), '{"n": 1e-05}'); // JS: 0.00001, and no zero-padded exponent
  assert.equal(dump('1e-4'), '{"n": 0.0001}');
  assert.equal(dump('1e21'), '{"n": 1e+21}');
  assert.equal(dump('5e-324'), '{"n": 5e-324}');
  assert.equal(dump('1.7976931348623157e308'), '{"n": 1.7976931348623157e+308}');
});

test('an integer too large for a double survives exactly, because it is not a double', () => {
  assert.equal(dumpJson(parseJson('{"n": 12345678901234567890123}')), '{"n": 12345678901234567890123}');
  // The same digits through a JS number lose the tail.
  assert.equal(dumpJson(fromJs({ n: 12345678901234567890123 })), '{"n": 1.2345678901234568e+22}');
});

test('allow_nan is on: NaN and Infinity leave as bare words no JSON parser accepts', () => {
  assert.equal(dumpJson(parseJson('{"a": NaN, "b": Infinity, "c": -Infinity}')), '{"a": NaN, "b": Infinity, "c": -Infinity}');
});

test('toJs makes __proto__ an own key and never sets the prototype', () => {
  const line = toJs(parseJson('{"unit": "a", "__proto__": {"tokens": 777}}'));
  assert.equal(Object.getPrototypeOf(line), Object.prototype);
  assert.ok(Object.hasOwn(line, '__proto__'));
  assert.deepEqual(Object.keys(line), ['unit', '__proto__']);
  assert.equal('tokens' in line, false);
  assert.equal(dumpJson(fromJs(line)), '{"unit": "a", "__proto__": {"tokens": 777}}');
});

const fresh = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-pyfs-')));

test('read_text folds CRLF', () => {
  const root = fresh();
  writeFileSync(join(root, 'crlf.json'), '{\r\n}\r\n', 'utf8');
  assert.equal(pyReadText(join(root, 'crlf.json')), '{\n}\n');
  rmSync(root, { recursive: true, force: true });
});

test('PurePath.suffix: a leading dot is not a suffix', () => {
  for (const [path, suffix] of [['/a/.json', ''], ['/a/cp.json', '.json'], ['/a/cp.a.json', '.json'], ['/a/cp.', ''], ['/a/cp', '']])
    assert.equal(pySuffix(path), suffix, path);
});

test('os.replace prints BOTH names: OSError.filename2 is not decoration', () => {
  const root = fresh();
  const src = join(root, 'a.tmp');
  writeFileSync(src, 'x', 'utf8');
  const dst = join(root, 'missing', 'b.json');
  const head = process.platform === 'win32'
    ? '[WinError 3] The system cannot find the path specified'
    : '[Errno 2] No such file or directory';
  assert.throws(() => pyReplace(src, dst), { message: `${head}: ${pyRepr(src)} -> ${pyRepr(dst)}` });
  rmSync(root, { recursive: true, force: true });
});
