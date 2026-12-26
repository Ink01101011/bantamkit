import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { extract, extractMhtml } from '../dist/docread.js';
import { WORD_NS, zipBytes } from './docread-fixtures.mjs';

// Documents that are a little broken: the text Python's own libraries read in them, on both
// packages. `runtime-py/tests/test_document_broken.py` holds the same inputs and the same answers.

const dir = mkdtempSync(join(tmpdir(), 'document-broken-'));
after(() => rmSync(dir, { recursive: true, force: true }));

function save(name, bytes) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
}

const LONG = 'a long line of text that is more than forty';
const long64 = Buffer.from(LONG).toString('base64');
const base64 = (body, value = 'base64') => `MIME-Version: 1.0\nContent-Transfer-Encoding: ${value}\n\n${body}`;
const MAILS = {
  'other characters inside': [base64('aGVs*bG8g\nd29y bGQ=\n'), [['hello world']]],
  'no padding': [base64('aGVsbG8gd29ybGQ'), [['hello world']]],
  'text after the padding': [base64('aGVsbG8gd29ybGQ=\n--\nThis list\n'), [['hello world']]],
  'a word, not base64': [base64('hello'), [['hello']]],
  'cut one character into a group': [base64(`${long64.slice(0, 57)}\n`), [[LONG.slice(0, 42)]]],
  'a pad inside a group': [base64('aGVsbG=8gd29ybGQ='), [['hello world']]],
  'a pad inside a group of a whole length': [base64('aGVsbG=8gd29ybGQ'), [['hello world']]],
  'cut after forty characters': [base64(long64.slice(0, 41)), [[LONG.slice(0, 30)]]],
  'a short run stays as it is': [base64(long64.slice(0, 37)), [[long64.slice(0, 37)]]],
  'one other character in a long body': [base64(`*${long64.slice(0, 48)}`), [[LONG.slice(0, 36)]]],
  'a part that is a From line': ['MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n--b\nFrom you\n\nhello\n--b--\n', [['hello']]],
  'a From line and a header before a message inside': ['MIME-Version: 1.0\nContent-Type: message/rfc822\nFrom me\n\nFrom you\nX: y\n\nhello\n', [['hello']]],
  'a comment after the encoding': [base64('aGVsbG8=', 'BASE64 (made by hand)'), [['hello']]],
  'a semicolon after the encoding': [base64('aGVsbG8=', 'base64;'), [['hello']]],
  'an encoding in quotes is none': [base64('aGVsbG8=', '"base64"'), [['aGVsbG8=']]],
  'a From line ends the headers': ['MIME-Version: 1.0\nFrom me to you\n\nhello\n', [['From me to you', 'hello']]],
  'a From line between headers': ['MIME-Version: 1.0\nFrom me\nX: y\n\nhello\n', [['hello']]],
  'a From line of two lines ends the headers': ['MIME-Version: 1.0\nFrom me\n to you\n\nhello\n', [['hello']]],
  'a From line opens the message': ['From me\nMIME-Version: 1.0\n\nhello\n', [['hello']]],
  'a From line before a message inside': [
    'MIME-Version: 1.0\nContent-Type: message/rfc822\nFrom me\n\nFrom you\n\nhello\n',
    [['From you', 'hello']],
  ],
  'a delivery status': [
    'MIME-Version: 1.0\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; a\n\nnot a header\n\nStatus: 5.0.0\n',
    [['not a header']],
  ],
};

for (const [name, [mail, rows]] of Object.entries(MAILS)) {
  test(`a broken mail: ${name}`, () => {
    const doc = extractMhtml(save('mail.mht', mail));
    assert.deepEqual(doc.parts.map((part) => [...part.rows]), rows);
  });
}

/** A Word document whose one part holds `body` in a declared encoding. */
function word(label, body, attrs = '') {
  const [before, end] = `<?xml version="1.0" encoding="${label}"?><w:document ${WORD_NS}${attrs}><w:p><w:t>@</w:t></w:p></w:document>`.split('@');
  return save('word.docx', zipBytes([['word/document.xml', Buffer.concat([Buffer.from(before), body, Buffer.from(end)])]]));
}
const rowsOf = (path) => extract(path).parts.flatMap((part) => [...part.rows]);
const REFUSED = /its word\/document\.xml is not well-formed XML/;

const ENCODED = {
  'euc-kr 8c63b9e6a2e6': '\ub620\ubc29\u20ac',
  'ks_c_5601-1987 c7cf': '\ud558',
  'euc-jp ada1adeaf9a1a1c1': '\u2460\u3231\u7e8a\u301c',
  'gb2312 80d6d0a6d9': '\u20ac\u4e2d\ue78d',
  'big5 8740a4a4c6a1': '\u43f0\u4e2d\u30fe',
  'big5-hkscs a145f9fea1c3': '\u2022\uffed\uffe3',
  'big5-hkscs a3e1c6cf': '\u20ac\u306b',
  'shift_jis 93fa87407f': '\u65e5\u2460\u007f',
  'windows-874 a18581': '\u0e01\u2026\u0081',
};

for (const [name, text] of Object.entries(ENCODED)) {
  test(`an Office part in an East Asian encoding: ${name}`, () => {
    const [label, hex] = name.split(' ');
    assert.deepEqual(rowsOf(word(label, Buffer.from(hex, 'hex'))), [text]);
  });
}

for (const name of ['euc-kr 80', 'euc-jp a9a1', 'euc-jp 8040', 'gbk ff', 'big5 a4ff', 'shift_jis fd', 'windows-874 db']) {
  test(`bytes that are no character refuse the part: ${name}`, () => {
    const [label, hex] = name.split(' ');
    assert.throws(() => extract(word(label, Buffer.from(hex, 'hex'))), REFUSED);
  });
}

for (const label of ['euc-jp', 'gbk', 'big5', 'big5-hkscs', 'shift_jis', 'euc-kr']) {
  test(`a part that ends in half a character is refused: ${label}`, () => {
    const part = Buffer.from(`<?xml version="1.0" encoding="${label}"?><w:document ${WORD_NS}/>`);
    for (let code = 0x80; code < 0x100; code += 1) {
      const path = save('word.docx', zipBytes([['word/document.xml', Buffer.concat([part, Buffer.of(code)])]]));
      assert.throws(() => extract(path), REFUSED, code.toString(16));
    }
  });
}

const NAMESPACES = ['p=""', 'xml="u"', 'xmlns="u"', 'p="http://www.w3.org/2000/xmlns/"', 'p="u" xmlns:p="v"', 'p="u" p:a:b="1"', 'p="u"a="1"', 'p="u}v"', 'p="http://www.w3.org/XML/1998/namespace"', 'p="u" :a="1"', 'p="u" p:1="1"'];
for (const attrs of NAMESPACES) {
  test(`a namespace that means nothing refuses the part: xmlns:${attrs}`, () => {
    assert.throws(() => extract(word('utf-8', Buffer.from('a'), ` xmlns:${attrs}`)), REFUSED);
  });
}

const MARKUP = {
  'an element with a colon first': '<x xmlns="u"><:a/></x>',
  'an attribute with a colon first': '<x xmlns="u" :a="1"/>',
  'an element with two colons': '<q:a:b/>',
  'an end tag with another prefix': '<q:a></r:a>',
  'an instruction with a colon': '<?a:b c?>',
  'an instruction whose name goes on': '<?a+b?>',
};
for (const [name, markup] of Object.entries(MARKUP)) {
  test(`${name} refuses the part`, () => {
    assert.throws(() => extract(word('utf-8', Buffer.from(markup), ' xmlns:q="u" xmlns:r="u"')), REFUSED);
  });
}

test('what stands beside the root is an instruction or white space', () => {
  const read = (before, after) =>
    rowsOf(save('word.docx', zipBytes([['word/document.xml', `${before}<w:document ${WORD_NS}><w:p><w:t>a</w:t></w:p></w:document>${after}`]])));
  assert.deepEqual(read('<?a b?>', ' \t\r\n<?a?>'), ['a']);
  assert.deepEqual(read('<!DOCTYPE d [<?a b?>]>', ''), ['a']);
  for (const inside of ['<? b?>', '<?a:b c?>', '<?a+b?>', '<?1?>']) assert.throws(() => read(`<!DOCTYPE d [${inside}]>`, ''), REFUSED);
  for (const [before, after] of [['<?a:b c?>', ''], ['', '<?a:b c?>'], ['', '\u00a0'], ['', 'a']]) {
    assert.throws(() => read(before, after), REFUSED);
  }
});

test("no answer comes from a table of the runtime's own decoder", () => {
  // UTF-8 and UTF-16 are arithmetic; every other `TextDecoder` holds a table that is ICU's.
  const src = new URL('../src/', import.meta.url);
  const labels = [];
  for (const file of readdirSync(src, { recursive: true }).filter((name) => name.endsWith('.ts'))) {
    for (const [, label] of readFileSync(new URL(file, src), 'utf8').matchAll(/new TextDecoder\(([^,)]*)/g)) labels.push(label);
  }
  assert.ok(labels.length > 20);
  const other = labels.filter((label) => label !== "'utf-8'");
  assert.deepEqual([...new Set(other)].sort(), ["'utf-16be'", "'utf-16le'", "encoding === 'utf-16be' ? 'utf-16be' : 'utf-16le'", 'label', 'order'].sort());
});
