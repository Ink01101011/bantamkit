/**
 * The PDF lexer (#316, J105-PT67). The expected values are what `pdfread.py`'s `_parse` and
 * `_tokenize_content` answer; 25,000 seeded strings were compared with it when this was written.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PdfKeyword, PdfLexer, PdfLexError, PdfRef, parseObject, tokenizeContent } from '../dist/pdflex.js';

const bytes = (text) => new Uint8Array(Buffer.from(text, 'latin1'));

/** One form to compare: a name `/x`, a keyword `:x`, a PDF string `(x)` in latin-1. */
function show(value) {
  if (typeof value === 'string') return `/${value}`;
  if (value instanceof PdfKeyword) return `:${value.name}`;
  if (value instanceof PdfRef) return { ref: [value.num, value.gen] };
  if (value instanceof Uint8Array) return `(${Buffer.from(value).toString('latin1')})`;
  if (Array.isArray(value)) return value.map(show);
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [k, show(v)]));
  return value;
}
const parse = (text, at = 0) => {
  const [value, end] = parseObject(bytes(text), at);
  return [show(value), end];
};
const content = (text) => tokenizeContent(bytes(text)).map(show);

test('names, with # escapes and UTF-8', () => {
  assert.deepEqual(parse('/Type '), ['/Type', 5]);
  assert.deepEqual(parse('/A#20B#2'), ['/A B#2', 8]);
  assert.deepEqual(parse('/#C3#A9'), ['/é', 7]);
  assert.deepEqual(parse('/\xc3\xa9\xff'), ['/é\ufffd', 4]);
  assert.deepEqual(parse('/ 1'), ['/', 1]);
});

test('numbers are what int() and float() read', () => {
  const table = [
    ['12', 12], ['-7', -7], ['+5', 5], ['-0', 0], ['-0.0', -0], ['5.', 5], ['-.5', -0.5], ['--5', -5],
    ['1_000', 1000], ['1e5', 100000], ['1e999', Infinity], ['-inf', -Infinity], ['NaN', NaN], ['\x0b5', 5],
    ['9007199254740993', 9007199254740992],
  ];
  for (const [text, want] of table) assert.ok(Object.is(parse(text)[0], want), `${text}: ${parse(text)[0]}`);
  for (const text of ['0x10', '1__0', '1.2.3', '-', '.', '1a', 'infin']) assert.deepEqual(parse(text)[0], `:${text}`);
});

test('references, and what only looks like one', () => {
  assert.deepEqual(parse('5 0 R '), [{ ref: [5, 0] }, 5]);
  assert.deepEqual(parse('5\n0\rR/'), [{ ref: [5, 0] }, 5]);
  assert.deepEqual(parse('+5 0 R'), [{ ref: [5, 0] }, 6]);
  assert.deepEqual(parse('-0 0 R'), [{ ref: [0, 0] }, 6]);
  for (const text of ['5 0 Rx', '5 0 % c\nR', '5 345678 R', '5 0']) assert.deepEqual(parse(text), [5, 1]);
});

test('literal strings: escapes, nesting, line ends', () => {
  assert.deepEqual(parse('(a\\(b\\)c\\\\)'), ['(a(b)c\\)', 11]);
  assert.deepEqual(parse('(\\n\\r\\t\\b\\f\\x)')[0], '(\n\r\t\b\fx)');
  assert.deepEqual(parse('(\\101\\7\\0538\\400)')[0], '(A\x07+8\x00)');
  assert.deepEqual(parse('(a\\\r\nb\\\nc\\\rd\r\ne)')[0], '(abcd\r\ne)');
  assert.deepEqual(parse('(a(b(c(d)e)f)g) x'), ['(a(b(c(d)e)f)g)', 15]);
  assert.deepEqual(parse('(\\\\\\))'), ['(\\))', 6]);
  const long = 'x\\)'.repeat(60000);
  assert.deepEqual(parse(`(${long})`), [`(${'x)'.repeat(60000)})`, 180002]);
});

test('hex strings skip what is no digit; one without an end runs to the end', () => {
  assert.deepEqual(parse('<48 69\n2E>'), ['(Hi.)', 10]);
  assert.deepEqual(parse('<4X8%7>')[0], '(Hp)');
  assert.deepEqual(parse('<48'), ['(H)', 4]);
});

test('containers, and a malformed key skipped', () => {
  assert.deepEqual(parse('<</A 1/B[1 2 R 3 0 R]/C<</D(x)>>>>'), [
    { A: 1, B: [{ ref: [1, 2] }, { ref: [3, 0] }], C: { D: '(x)' } },
    34,
  ]);
  assert.deepEqual(parse('<< 1 (k) /A 2 /A 3 >>')[0], { A: 3 });
  assert.deepEqual(parse('% c >>\n[ % ]\n true false null ]'), [[true, false, null], 31]);
  assert.deepEqual(parse('[{ 1 2 add } 7]')[0], [[], 7]);
});

test('the errors say what was seen', () => {
  const table = [
    ['', 'the object data ends where an object was expected'],
    ['<</A', 'the object data ends where an object was expected'],
    ['<</A 1', 'a dictionary runs off the end of the data'],
    ['[1', 'an array runs off the end of the data'],
    ['(a', 'a literal string runs off the end of the data (no closing parenthesis)'],
    ['<</A>>', "unbalanced '>' in the object data"],
    ['[ }', "unbalanced '}' in the object data"],
    [`${'['.repeat(65)}1`, 'PDF object nesting is deeper than 64 levels'],
  ];
  for (const [text, message] of table) {
    assert.throws(() => parse(text), (error) => error instanceof PdfLexError && error.message === message, text);
  }
  assert.equal(parse('['.repeat(65) + ']'.repeat(65))[1], 130);
});

test('content: a bad byte is stepped over and always moves on', () => {
  assert.deepEqual(content('BT ) 1 } >> ] Tj'), [':BT', 1, ':Tj']);
  assert.deepEqual(content('[1 2 (a Tj'), [1, 2, ':a', ':Tj']);
  assert.deepEqual(content('<<41> Tj'), ['(A)', ':Tj']);
  assert.deepEqual(content(''), []);
  assert.equal(content(')'.repeat(200000)).length, 0);
});

test('content: an inline image is one keyword', () => {
  assert.deepEqual(content('q BI /W 1 ID \x01(\xff EI Q'), [':q', ':INLINE_IMAGE', ':Q']);
  assert.deepEqual(content('BI /W 1 xID EI Q'), [':INLINE_IMAGE', ':Q']);
  assert.deepEqual(content('BI ID (never ends'), [':INLINE_IMAGE']);
  assert.deepEqual(content('[BI] Tj'), [[':BI'], ':Tj']);
});

test('one lexer, many offsets: a window that cuts a token changes nothing', () => {
  const objects = [];
  let text = '';
  for (let n = 1; n <= 400; n += 1) {
    text += `${n} 0 obj\n`;
    const at = text.length;
    const body = `<</N ${n} 0 R/S(${'s'.repeat(n)})/A[${'1 0 R '.repeat(n % 90)}]>>`;
    text += body;
    objects.push([at, text.length, n]);
    text += n % 7 ? '\nendobj\n' : ' ';
  }
  const lexer = new PdfLexer(bytes(text));
  for (const [at, end, n] of objects) {
    const [value, stop] = lexer.parse(at);
    assert.equal(stop, end);
    assert.deepEqual(show(value.get('N')), { ref: [n, 0] });
    assert.equal(value.get('S').length, n);
    assert.equal(value.get('A').length, n % 90);
  }
});

/** What `run` does on `target`'s method `name`: the sum of `measure(this, answer)` over the calls. */
function sum(target, name, measure, run) {
  const real = target[name];
  let total = 0;
  target[name] = function (...args) {
    const answer = real.apply(this, args);
    total += measure(this, answer);
    return answer;
  };
  try {
    run();
  } finally {
    target[name] = real;
  }
  return total;
}

test('the work is linear: strings without an end, windows of rare tokens, images without data', () => {
  // Counts, not time: twice the text is twice the work.
  const steps = (text) => sum(RegExp.prototype, 'exec', () => 1, () => content(text));
  for (const unit of ['(', '(a ', '\\(', '((a) ', '[ ( ']) {
    const [half, all] = [800, 1600].map((count) => steps(`(${unit.repeat(count)}`));
    assert.ok(all < 2.5 * half, `${unit}: ${half}, then ${all}`);
  }
  const joined = (text) => sum(Array.prototype, 'join', (_, answer) => answer.length, () => tokenizeContent(bytes(text)));
  for (const text of ['+1 '.repeat(3200), `[${'+1 '.repeat(3200)}]`, `${'(a) Tj '.repeat(1000)}[${'+1 '.repeat(1000)}]`]) {
    assert.ok(joined(text) <= 2 * text.length, `${joined(text)} of ${text.length}`);
  }
  const searches = sum(RegExp.prototype, 'test', (pattern) => (pattern.source.startsWith('\\bID') ? 1 : 0), () => content('BI EI '.repeat(500)));
  assert.equal(searches, 1);
});

test('a string without an end hides none of those after it that have one', () => {
  assert.deepEqual(content('((a) (b(c(d))) (e'), ['(a)', '(b(c(d)))', ':e']);
  assert.deepEqual(content('(\\((x(y(z)))'), [':\\', '(x(y(z)))']);
  assert.deepEqual(content('(x \\(y (((a) b) c) z'), [':x', ':\\', ':y', '(((a) b) c)', ':z']);
});
