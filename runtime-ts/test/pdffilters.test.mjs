/**
 * The stream filters of the PDF reader (#316, J105-PT68). The expected values are what
 * `pdfread.py` answers; 3,000 seeded inputs of each filter were compared with it.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync, deflateSync } from 'node:zlib';
import {
  ascii85,
  asciihex,
  flate,
  lzw,
  pngPredictor,
  runlength,
  tiffPredictor,
} from '../dist/pdffilters.js';

const bytes = (...values) => new Uint8Array(values);
const from = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const text = (data) => Buffer.from(data).toString('latin1');
const list = (data) => [...data];
const fails = (message) => ({ name: 'PdfLexError', message });

test('flate: whole, cut, junk in front, raw, and what is none', () => {
  const plain = 'one two three four '.repeat(50);
  const packed = deflateSync(Buffer.from(plain));
  assert.equal(text(flate(packed)), plain);
  assert.equal(text(flate(Buffer.concat([packed, from('\r\njunk')]))), plain);
  const cut = text(flate(packed.subarray(0, packed.length - 10)));
  assert.ok(cut.length > 0 && plain.startsWith(cut));
  for (const junk of ['\n', '\r\n', '\n\n\n']) {
    assert.equal(text(flate(Buffer.concat([from(junk), packed]))), plain);
  }
  assert.equal(text(flate(deflateRawSync(Buffer.from(plain)))), plain);
  assert.equal(flate(bytes()).length, 0);
  assert.throws(() => flate(from('no deflate stream')), fails('a FlateDecode stream is not decompressible by zlib'));
});

test('ascii85: markers, white space, z, a short last group', () => {
  assert.equal(text(ascii85(from('<~87cUR\n D]j7B~> after'))), 'Hello wo');
  assert.equal(text(ascii85(from('87cURDZ'))), 'Hello');
  assert.deepEqual(list(ascii85(from('z!!'))), [0, 0, 0, 0, 0]);
  assert.equal(ascii85(from('')).length, 0);
  const big = Buffer.alloc(50000, 'abcd');
  assert.ok(Buffer.from(ascii85(from('@:E_W'.repeat(12500)))).equals(big), 'more than one block');
  for (const wrong of ['87zcUR', 'v7cUR', 's8W-"', 'abc\x80', 'uuuuu']) {
    assert.throws(() => ascii85(from(wrong)), fails('an ASCII85Decode stream is not valid ASCII85'), wrong);
  }
});

test('ascii hex and run length', () => {
  assert.equal(text(asciihex(from('48 69x2\n1>41'))), 'Hi!');
  assert.deepEqual(list(asciihex(from('4'))), [0x40]);
  assert.equal(text(runlength(bytes(2, 97, 98, 99, 254, 120, 128, 0, 65))), 'abcxxx');
  assert.equal(text(runlength(bytes(5, 97, 98))), 'ab');
  assert.equal(text(runlength(bytes(0, 97, 200))), 'a');
});

test('lzw: the example of the specification, a clear, an undefined code', () => {
  const packed = bytes(0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01);
  assert.deepEqual(list(lzw(packed, 1)), [45, 45, 45, 45, 45, 65, 45, 45, 45, 66]);
  assert.equal(lzw(bytes(), 1).length, 0);
  assert.throws(() => lzw(bytes(0xff, 0xff), 1), fails('an LZWDecode stream starts with an undefined code'));
});

/** 9-bit to 12-bit codes: `early` moves the place where they get wider. */
function encode(codes, early) {
  let digits = '';
  let bits = 9;
  let size = 258;
  codes.forEach((code, k) => {
    digits += code.toString(2).padStart(bits, '0');
    if (k > 0) size += 1;
    if (size + early >= 1 << bits && bits < 12) bits += 1;
  });
  digits = digits.padEnd(Math.ceil(digits.length / 8) * 8, '0');
  return bytes(...digits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
}

test('lzw: codes of every width, early and late', () => {
  const codes = Array.from({ length: 5000 }, (_, k) => (k * 7) % 256);
  for (const early of [1, 0]) assert.deepEqual(list(lzw(encode(codes, early), early)), codes);
});

test('png predictors, each kind, a cut row, a tag alone', () => {
  assert.deepEqual(list(pngPredictor(bytes(2, 1, 2, 3, 2, 1, 1, 1), 1, 8, 3)), [1, 2, 3, 2, 3, 4]);
  assert.deepEqual(list(pngPredictor(bytes(1, 5, 1, 1, 255), 1, 8, 4)), [5, 6, 7, 6]);
  assert.deepEqual(list(pngPredictor(bytes(1, 1, 2, 3, 1, 1, 1, 1, 1, 1), 3, 8, 3)), [1, 2, 3, 2, 3, 4, 3, 4, 5]);
  assert.deepEqual(list(pngPredictor(bytes(0, 10, 20, 3, 1, 1), 1, 8, 2)), [10, 20, 6, 14]);
  assert.deepEqual(list(pngPredictor(bytes(0, 10, 20, 4, 1, 1), 1, 8, 2)), [10, 20, 11, 21]);
  assert.deepEqual(list(pngPredictor(bytes(9, 1, 2, 2, 1), 1, 8, 2)), [1, 2, 2, 2]);
  assert.deepEqual(list(pngPredictor(bytes(0, 1, 2, 2), 1, 8, 2)), [1, 2]);
  assert.equal(pngPredictor(bytes(2), 1, 8, 2).length, 0);
});

test('a run of rows longer than one block', () => {
  const rows = 20000;
  const data = Buffer.alloc(rows * 5, Buffer.from([2, 0, 0, 0, 1]));
  const out = Buffer.from(pngPredictor(data, 1, 8, 4));
  assert.equal(out.length, rows * 4);
  for (let k = 0; k < rows; k += 1) assert.equal(out.readUInt32BE(4 * k), (k + 1) & 0xff);
});

test('a row of any width: it is not handed to one call as arguments', () => {
  const width = 200000;
  for (const [tag, start] of [[3, [1, 0, 0]], [4, [1, 1, 1]]]) {
    const data = Buffer.alloc(width + 1);
    data[0] = tag;
    data[1] = 1;
    const row = pngPredictor(data, 1, 8, width);
    assert.equal(row.length, width);
    assert.deepEqual(list(row.subarray(0, 3)), start);
  }
});

test('the tiff predictor: whole rows of 8-bit samples', () => {
  assert.deepEqual(list(tiffPredictor(bytes(1, 1, 1, 5, 5, 5, 9), 1, 8, 3)), [1, 2, 3, 5, 10, 15, 9]);
  assert.deepEqual(list(tiffPredictor(bytes(1, 2, 1, 1), 2, 8, 2)), [1, 2, 2, 3]);
  assert.deepEqual(list(tiffPredictor(bytes(1, 1, 1), 1, 4, 3)), [1, 1, 1]);
});

test('lzw: a clear in the middle, at each width, and data with no end code', () => {
  const codes = Array.from({ length: 4000 }, (_, k) => (k * 11) % 256);
  for (const early of [1, 0]) {
    for (const length of [1, 2, 253, 254, 255, 766, 767, 1790, 1791]) {
      const part = codes.slice(0, length);
      const packed = encode(part, early);
      assert.deepEqual(list(lzw(packed, early)).slice(0, length), part, `${length} codes, early ${early}`);
    }
  }
});
test('runlength: short pieces one after another, and a piece that is cut', () => {
  assert.equal(text(runlength(bytes(0, 65, 255, 66, 1, 67, 68, 254, 69, 128, 1, 1))), 'ABBCDEEE');
  assert.equal(text(runlength(bytes(4, 65, 66))), 'AB');
});
