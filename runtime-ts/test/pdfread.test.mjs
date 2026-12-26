/**
 * The pages of a PDF as rows (#316, J105-PT70). The expected values are what `pdfread.py` answered
 * before it was compiled from here; 20,000 seeded documents were compared with it as well.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { pdfParts } from '../dist/docpdf.js';
import { PdfLexError } from '../dist/pdflex.js';
import { readPdf } from '../dist/pdfread.js';

const HELVETICA = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
const OTHER =
  '<< /Type /Font /Subtype /Type1 /BaseFont /Other /Encoding ' +
  '<< /BaseEncoding /WinAnsiEncoding /Differences [97 /B /C 100 /g7] >> >>';
const TYPE0 =
  '<< /Type /Font /Subtype /Type0 /BaseFont /AB+Sub /Encoding /Identity-H /DescendantFonts [11 0 R] /ToUnicode 12 0 R >>';
const CMAP = '1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0024> <0048> <0045> <0069> endbfchar';

const stream = (header, data) => `<< ${header} /Length ${data.length} >>\nstream\n${data}\nendstream`;
/** A page for each `[content, page entries, fonts]`, over the fonts 8 to 10 and `extra`; latin-1. */
function pdf(pages, extra = {}, trailer = '') {
  const objects = {
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: `<< /Type /Pages /Kids [${pages.map((_, n) => `${20 + 2 * n} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    8: OTHER, 9: HELVETICA, 10: TYPE0,
    11: '<< /Type /Font /Subtype /CIDFontType2 /DW 500 >>',
    12: stream('', CMAP),
    ...extra,
  };
  pages.forEach(([content, entries = '', fonts = '/F1 9 0 R /F2 8 0 R /F3 10 0 R'], n) => {
    objects[20 + 2 * n] =
      `<< /Type /Page /Parent 2 0 R ${entries} /Contents ${21 + 2 * n} 0 R /Resources ` +
      `<< /Font << ${fonts} >> /XObject << /Fm 7 0 R /Im 6 0 R >> >> >>`;
    objects[21 + 2 * n] = content.startsWith('<<') ? content : stream('', content);
  });
  const body = Object.entries(objects).map(([n, text]) => `${n} 0 obj\n${text}\nendobj\n`).join('');
  return Buffer.from(`%PDF-1.7\n${body}trailer << /Root 1 0 R ${trailer} >>\n%%EOF\n`, 'latin1');
}
const text = (body, start = '/F1 12 Tf 72 720 Td') => `BT ${start} ${body} ET`;
const rows = (...args) => readPdf(pdf(...args)).pages.map((page) => page.rows);
const one = (body, extra) => rows([[body]], extra)[0];
const form = (body, header = '') => ({ 7: stream(`/Type /XObject /Subtype /Form ${header}`, body) });

test('operators: lines, spacing, arrays, quotes, operands that are missing or wrong', () => {
  const table = [
    [text('(one) Tj 0 -20 Td (two) Tj'), ['one', 'two']],
    [text('14 TL (a) Tj T* (b) Tj (c) \' 1 2 (d) "'), ['a', 'b', 'c', 'd']],
    [text('0 -14 TD (a) Tj T* (b) Tj'), ['a', 'b']],
    [text('[(In) -20 (voice) -400 (7)] TJ'), ['Invoice 7']],
    [text('(a) Tj 1 0 0 1 200 720 Tm (b) Tj 1 0 0 1 100 721 Tm (m) Tj'), ['a m b']],
    [text('50 Tz (wide) Tj 100 Tz 3 Tc (ab) Tj 9 Tw (a b) Tj'), ['wideaba b']],
    [text('(a) Tj Td /x 3 Td (b) Tj 5 Tm Tf (c) Tj Tj 7 Tj TJ'), ['abc']],
    [text('(a) Tj 5 Ts (up) Tj'), ['up', 'a']],
    [text('(   ) Tj 0 -20 Td (\\240) Tj 0 -20 Td ( real ) Tj'), ['real']],
    ['(no font) Tj', []],
    [`2 0 0 2 0 0 cm q 1 0 0 1 0 50 cm ${text('(q) Tj')} Q Q ${text('(Q) Tj')}`, ['q', 'Q']],
    [`0 1 -1 0 0 0 cm ${text('(up) Tj 0 -20 Td (left) Tj')}`, ['up left']],
  ];
  for (const [content, want] of table) assert.deepEqual(one(content), want, content);
});

test('a page turned by 90 degrees has its rows across', () => {
  const body = 'BT /F1 12 Tf 0 1 -1 0 100 72 Tm (first) Tj 0 1 -1 0 120 72 Tm (second) Tj ET';
  assert.deepEqual(rows([[body, '/Rotate 90'], [body, '/Rotate -270'], [body]]), [
    ['second', 'first'], ['second', 'first'], ['firstsecond'],
  ]);
});

test('two heights on one baseline are placed run by run', () => {
  const body =
    'BT /F1 10 Tf 1 0 0 1 180 703 Tm (top) Tj 1 0 0 1 50 700 Tm (mmm) Tj (bb) Tj' +
    ' /F1 4 Tf 1 0 0 1 55 700 Tm (small) Tj ET';
  assert.deepEqual(one(body), ['mmm top', 'smallbb']);
});

test('a character without a meaning is counted, and shown to the audit only', () => {
  const raw = pdf([[text('/F3 12 Tf <002400450099> Tj /F2 12 Tf (ad) Tj /Gone 12 Tf (xy) Tj')]]);
  const [page] = readPdf(raw).pages;
  assert.deepEqual(page, {
    number: 1, rows: ['HiB'], showOps: 3, vouched: 3, unmapped: 4,
    unmappedFonts: ['?', 'AB+Sub', 'Other'], images: 0, imageBytes: 0, imageKinds: [], unread: [], deepForms: 0,
  });
  assert.deepEqual(readPdf(raw, false).pages[0], { ...page, rows: ['Hi\u0099Bdxy'] });
});

test('a font is kept by its object, not by its name', () => {
  const body = text('(ab) Tj');
  const inline = '/F1 << /Type /Font /Subtype /Type1 /BaseFont /X /Encoding << /Differences [97 /D /E] >> >>';
  const pages = [[body, '', '/F1 9 0 R'], [body, '', '/F1 8 0 R'], [body, '', inline], [body, '', '/F1 9 0 R']];
  assert.deepEqual(rows(pages), [['ab'], ['BC'], ['DE'], ['ab']]);
});

test('forms: a matrix, a new code of the font of the page, one that draws itself', () => {
  const fonts = '/Resources << /Font << /F1 8 0 R >> /XObject << /Fm 7 0 R >> >>';
  const page = text('/F2 12 Tf (x) Tj /Fm Do 0 -40 Td (a) Tj');
  assert.deepEqual(one(page, form(text('(a) Tj', '/F1 12 Tf 72 700 Td'), fonts)), ['x', 'B', 'B']);
  assert.deepEqual(one(page, form(text('(b) Tj'), `/Matrix [1 0 0 1 0 60] ${fonts}`)), ['C', 'x', 'B']);
  assert.deepEqual(one(`/Fm Do ${page}`, form(text('/Fm Do (b) Tj'), fonts)), ['CxC', 'B']);
});

test('images: drawn, inline, and a stream that is one', () => {
  const image = { 6: '<< /Subtype /Image /Filter /DCTDecode /Length 4 >>\nstream\nabcd\nendstream' };
  const [page] = readPdf(pdf([['/Im Do /Im Do BI /W 1 /H 1 ID \x01 EI']], image)).pages;
  assert.deepEqual([page.images, page.imageBytes, page.imageKinds], [3, 8, ['DCTDecode', 'inline']]);
});

test('streams: compressed, broken, and several that make one page', () => {
  const packed = deflateSync(Buffer.from(text('(packed) Tj'))).toString('latin1');
  assert.deepEqual(one(stream('/Filter /FlateDecode', packed)), ['packed']);
  assert.deepEqual(one(stream('/Filter /FlateDecode', 'no zlib')), []);
  const two = { 30: stream('', text('(a) Tj')), 31: stream('', '(b) Tj'), 21: '[30 0 R 31 0 R 30 0 R]' };
  assert.deepEqual(readPdf(pdf([['']], {})).pages[0].rows, []);
  const raw = pdf([['']]).toString('latin1').replace(/21 0 obj[^]*?endobj/, () =>
    Object.entries(two).map(([n, body]) => `${n} 0 obj\n${body}\nendobj`).join('\n'));
  assert.deepEqual(readPdf(Buffer.from(raw, 'latin1')).pages[0].rows, ['aa', 'b']);
});

/** One page of these streams, each a content or a stream object. */
function streams(list, extra = {}) {
  const numbers = list.map((_, n) => 40 + n);
  const objects = Object.fromEntries(list.map((data, n) => [40 + n, data.startsWith('<<  /') ? data : stream('', data)]));
  const raw = pdf([['']], { ...extra, ...objects }).toString('latin1');
  return Buffer.from(raw.replace('/Contents 21 0 R', `/Contents [${numbers.map((n) => `${n} 0 R`).join(' ')}]`), 'latin1');
}
const BROKEN = stream(' /Filter /FlateDecode', 'no zlib');
const SHOWN = text('(Visible) Tj');

test('the content streams of a page are one, divided between tokens', () => {
  const table = [
    [['BT /F1 12 Tf 72 720 Td (one) Tj', '0 -30 Td (two) Tj ET'], ['one', 'two']],
    [['BT /F1 12 Tf 72 720', 'Td [(in) -20', '(voice)', '] TJ ET'], ['invoice']],
    [['q 1 0 0 1 0 50 cm', `${SHOWN} Q`, 'BT 72 740 Td (low) Tj ET'], ['Visible', 'low']],
    [['BT /F1 12 Tf 72 720 Td (one) Tj', BROKEN, 'T* (two) Tj ET'], ['onetwo']],
    // A token that is cut takes nothing of the next stream with it.
    [[`${SHOWN} (cut`, 'BT 72 600 Td (next\\)) Tj ET'], ['Visible', 'next)']],
    [[`${SHOWN} <48`, 'BT 72 600 Td (next) Tj ET'], ['Visible', 'next']],
    [[`${SHOWN} /P << /A 1`, 'BT 72 600 Td (next) Tj ET'], ['Visible', 'next']],
    [[`${SHOWN} BI /W 1 ID x`, 'BT 72 600 Td (next) Tj ET'], ['Visible', 'next']],
    [[`${SHOWN} BI /W 1 ID x`, 'BT 72 600 Td (next) Tj ET BI /W 1 ID y EI'], ['Visible', 'next']],
    [[`${SHOWN} BI /W 1`, 'ID (no) Tj EI', 'BT 72 600 Td (z) Tj ET'], ['Visible', 'z']],
  ];
  for (const [list, want] of table) assert.deepEqual(readPdf(streams(list)).pages[0].rows, want, list.join(' | '));
});

test('what could not be read is an omission, and its page is no scan', () => {
  const omitted = (raw) => pdfParts(raw).parts.map((part) => part.omissions.map((o) => [o.subject, o.count, o.what]));
  const zlib = ['unread-stream', 1, 'a FlateDecode stream is not decompressible by zlib'];
  assert.deepEqual(omitted(streams([SHOWN, BROKEN])), [[zlib]]);
  assert.deepEqual(omitted(pdf([[SHOWN], [BROKEN], ['']])).map((list) => list.map(([subject]) => subject)), [[], ['unread-stream'], ['unread-page']]);
  const form = { 7: '<< /Subtype /Form /Filter /What /Length 1 >>\nstream\nx\nendstream' };
  assert.deepEqual(omitted(pdf([[`${SHOWN} /Fm Do /Fm Do`]], form)), [
    [['unread-stream', 1, 'stream filter /What is one this reader does not implement']],
  ]);
  const { parts, refusal } = pdfParts(streams([BROKEN]));
  assert.deepEqual(parts, []);
  assert.equal(
    refusal,
    'its 1 page(s) carry no text-showing operator in what this reader could read, and it could not read ' +
      '1 content stream(s) (a FlateDecode stream is not decompressible by zlib), which may hold text',
  );
  assert.match(pdfParts(streams([text('(  ) Tj'), BROKEN])).refusal, /whitespace.*; and this reader could not read 1 content/);
  assert.match(pdfParts(pdf([['']])).refusal, /it is a scan/);
});

test('a form nested deeper than 8 is an omission', () => {
  const chain = (last) => {
    const out = {};
    for (let n = 50; n <= last; n += 1) {
      const next = `/Subtype /Form /Resources << /Font << /F1 9 0 R >> /XObject << /Fm ${n + 1} 0 R >> >>`;
      out[n] = stream(next, n < last ? '/Fm Do /Fm Do' : text('(deep) Tj', '/F1 12 Tf 72 600 Td'));
    }
    return { ...out, 7: out[50] };
  };
  const part = (last) => pdfParts(pdf([[`${SHOWN} /Fm Do`]], chain(last))).parts[0];
  assert.deepEqual(part(57).omissions, []);
  assert.equal(part(57).rows.length, 2);
  assert.deepEqual(part(58), {
    name: 'page 1', index: 0, rows: ['Visible'],
    omissions: [{ subject: 'size-cap', count: 1, size: 0, what: 'form(s) nested deeper than 8; this reader opens 8 levels', facts: [] }],
  });
  assert.match(pdfParts(pdf([['/Fm Do']], chain(58))).refusal, /could not read 1 form\(s\) nested deeper than 8/);
});

test('what is no PDF, has no page or is encrypted is refused by name', () => {
  const refused = (raw, words) =>
    assert.throws(() => readPdf(raw), (error) => error instanceof PdfLexError && words.test(error.message));
  refused(Buffer.from('hello'), /does not begin/);
  refused(Buffer.from('%PDF-1.4\n1 0 obj\n<< /A 1 >>\nendobj\n'), /yielded no page at all: 1 objects/);
  refused(pdf([[text('(a) Tj')]], { 40: '<< /Filter /Standard >>' }, '/Encrypt 40 0 R'), /ENCRYPTED PDF/);
});
