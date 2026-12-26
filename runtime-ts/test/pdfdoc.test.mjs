/**
 * The object graph of a PDF (#316, J105-PT68). The expected values are what `pdfread.py`'s
 * `PdfDocument` answers; 2,000 seeded documents were compared with it.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { PdfDocument, pdfVersion } from '../dist/pdfdoc.js';
import { PdfRef } from '../dist/pdflex.js';

const from = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const text = (data) => Buffer.from(data).toString('latin1');
const doc = (body) => new PdfDocument(from(`%PDF-1.7\n${body}`));
const ref = (num) => new PdfRef(num, 0);
const fails = (message) => ({ name: 'PdfLexError', message });
const stream = (entries, data) => `<< ${entries} /Length ${data.length} >>\nstream\n${data}\nendstream`;
const contents = (d) => d.pages().map(([page]) => page.get('Contents').num);

const TREE =
  '1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj 2 0 obj <</Type/Pages/Rotate 90/Kids[3 0 R 4 0 R]>> endobj ' +
  '3 0 obj <</Type/Page/Contents 9 0 R>> endobj 4 0 obj <</Kids[5 0 R 2 0 R]/Rotate 0>> endobj ' +
  '5 0 obj <</Contents 8 0 R>> endobj ';

test('the header', () => {
  assert.equal(pdfVersion(from('junk %PDF-1.4\n')), '1.4');
  assert.throws(() => pdfVersion(from('PK')), fails('it does not begin with a %PDF- header, so it is not a PDF'));
});

test('the last definition of a number wins, and an unreadable object is left out', () => {
  const d = doc('1 0 obj 5 endobj 2 0 obj ) endobj 1 0 obj 6 endobj 3 0 obj 1 0 R endobj');
  assert.deepEqual([...d.objects.keys()], [1, 3]);
  assert.equal(d.resolve(ref(3)), 6);
  assert.equal(d.resolve(ref(9)), null);
});

test('references that go round are given up after 32', () => {
  const d = doc('1 0 obj 2 0 R endobj 2 0 obj 1 0 R endobj');
  assert.ok(d.resolve(ref(1)) instanceof PdfRef);
  assert.equal(d.asDict(ref(1)), null);
});

test('stream data: /Length that is honest, lies, is a reference or missing', () => {
  const data = 'a 7 0 obj 8 endobj b';
  const lengths = [`/Length ${data.length}`, '/Length 3', '/Length 9999', '/Length 6 0 R', ''];
  for (const length of lengths) {
    for (const start of ['\nstream\n', ' % note\n stream\r\n', 'stream\r', `${' '.repeat(11)}stream\r\n`, `${' '.repeat(9)}stream\r\n`]) {
      const d = doc(`1 0 obj <<${length}>>${start}${data}\nendstream endobj 2 0 obj 3 endobj`);
      assert.equal(text(d.dataOf(ref(1))), data, length + start);
      assert.deepEqual([...d.objects.keys()], [1, 2], 'no object inside the data');
    }
  }
  assert.throws(() => doc('1 0 obj 5 endobj').dataOf(ref(1)), fails('expected a stream and found none'));
});

test('filters: a chain, their parameters, an image, an unknown one', () => {
  const rows = deflateSync(from('\x02ab\x02\x01\x01')).toString('hex');
  const d = doc(
    `1 0 obj ${stream('/Filter [/AHx /Fl] /DP [null 5 0 R]', rows)} endobj 5 0 obj <</Predictor 12/Columns 2>> endobj ` +
      `2 0 obj ${stream('/Filter /DCTDecode', 'x')} endobj 3 0 obj ${stream('/Filter /Nope', 'x')} endobj ` +
      `4 0 obj ${stream('/Filter (Fl)', 'x')} endobj`,
  );
  assert.equal(text(d.dataOf(ref(1))), 'abbc');
  assert.throws(() => d.dataOf(ref(2)), { name: 'PdfImageData', filterName: 'DCTDecode' });
  assert.throws(() => d.dataOf(ref(3)), fails('stream filter /Nope is one this reader does not implement'));
  assert.throws(() => d.dataOf(ref(4)), fails("stream filter /b'Fl' is one this reader does not implement"));
});

test('object streams: a direct object wins, a wrong offset costs one object', () => {
  const head = '1 0 2 3 3 900 x 0 4 3 ';
  const body = '10 <</A(b)>> ';
  const d = doc(`2 0 obj 7 endobj 9 0 obj ${stream(`/Type/ObjStm/N 9/First ${head.length}`, head + body)} endobj`);
  assert.deepEqual([...d.objects.keys()], [2, 9, 1, 4]);
  assert.equal(d.resolve(ref(1)), 10);
  assert.equal(d.resolve(ref(2)), 7);
  assert.equal(text(d.asDict(ref(4)).get('A')), 'b');
});

test('the page tree: order, inheritance, a loop', () => {
  const d = doc(`${TREE} trailer <</Root 1 0 R>>`);
  assert.deepEqual(contents(d), [9, 8]);
  assert.deepEqual(d.pages().map(([, inherited]) => inherited.get('Rotate')), [90, 0]);
});

test('without a trailer the last catalog counts, without a tree every page', () => {
  assert.deepEqual(contents(doc(TREE)), [9, 8]);
  assert.deepEqual(contents(doc('4 0 obj <</Type/Page/Contents 1 0 R>> 3 0 obj <</Type/Page/Contents 2 0 R>>')), [2, 1]);
  assert.deepEqual(doc('1 0 obj 5 endobj').pages(), []);
});

test('a cross-reference stream is a trailer', () => {
  const d = doc(`${TREE} 7 0 obj ${stream('/Type/XRef/Root 1 0 R', 'x')} endobj 8 0 obj <</Type/Catalog>> endobj`);
  assert.equal(d.trailers().length, 1);
  assert.deepEqual(contents(d), [9, 8]);
});

test('an encrypted file is refused by name', () => {
  const said = (handler) =>
    `it is an ENCRYPTED PDF (/Encrypt, security handler /${handler}) and this reader decrypts nothing — no file on the ` +
    'corpus it was measured against was encrypted, so decryption here would be unmeasured code';
  const refuse = (encrypt) => () => doc(`5 0 obj <</Filter/Standard>> endobj trailer <</Encrypt ${encrypt}>>`).refuseEncrypted();
  assert.throws(refuse('5 0 R'), fails(said('Standard')));
  assert.throws(refuse('6 0 R'), fails(said('?')));
  assert.throws(refuse('<</Filter[/A 1 null(b)]>>'), fails(said("['A', 1, None, b'b']")));
  doc('trailer <</Root 1 0 R>>').refuseEncrypted();
});
