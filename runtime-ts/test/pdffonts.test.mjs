/**
 * The fonts of the PDF reader (#316, J105-PT69). The expected values are what `pdfread.py` answers;
 * 5,262 glyph names, 2,000 seeded CMaps, 500 seeded font dictionaries and every code point were
 * compared with it when this was written.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  baseEncoding, buildFont, glyphToUnicode, parseCmap, undeclaredFont, vouchable,
} from '../dist/pdffonts.js';
import { utf16Text } from '../dist/pdffontseams.js';
import { PdfBudget, PdfKeyword, PdfLexError, PdfRef, PdfStream } from '../dist/pdflex.js';
import { isGraphic } from '../dist/pyunicode.js';

const bytes = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const cmap = (text) => {
  const [mapping, lengths] = parseCmap(bytes(text));
  return [Object.fromEntries(mapping), [...lengths].sort()];
};
const chars = (body) => cmap(`beginbfchar\n${body}\nendbfchar`);
const ranges = (body) => cmap(`beginbfrange\n${body}\nendbfrange`);
/** Objects by number; a stream with `Bad` in its dictionary throws that. */
const source = (objects = {}) => ({
  budget: new PdfBudget(),
  resolve(node) {
    for (let i = 0; node instanceof PdfRef && i < 32; i += 1) node = objects[node.num] ?? null;
    return node;
  },
  dataOf(node) {
    const stream = this.resolve(node);
    if (stream.dict.has('Bad')) throw stream.dict.get('Bad');
    return stream.raw;
  },
});
const dict = (record) => new Map(Object.entries(record));
const font = (record, objects) => buildFont(source(objects), 'F1', dict(record));
const said = (f, code) => f.glyph(code).text;

test('glyph names: the list, uniXXXX, a suffix, and null for an index', () => {
  const table = [
    ['A', 'A'], ['z', 'z'], ['quotedblleft', '\u201c'], ['fi', 'fi'], ['nbspace', '\u00a0'], ['minus', '\u2212'],
    ['uni0E01', '\u0e01'], ['u1F600', '\u{1f600}'], ['uni0041\n', 'A'], ['u10FFFF', '\u{10ffff}'], ['uniD800', '\ud800'],
    ['bullet.alt', '\u2022'], ['A.b.c', 'A'],
    ['g7', null], ['cid102', null], ['index7', null], ['', null], ['.notdef', null], ['un0041', null], ['uni004', null],
    ['u110000', null], ['uni0041.sc', null], ['eacute', null], ['uni0041\n\n', null],
  ];
  for (const [name, want] of table) assert.equal(glyphToUnicode(name), want, name);
});

test('no control, private, unassigned or replacement character is vouched for', () => {
  for (const text of ['', 'a\t\n\r b', '\u00e9', '\u0e01', '\u0301', '\u20dd', '\u203f', '\u{1f600}', '\u2028']) assert.ok(vouchable(text), text);
  for (const text of ['\x00', '\x7f', '\x0b', '\u00ad', '\u200b', '\ue000', '\ufffd', '\ud800', '\u0378', '\uffff', 'a\ufeff']) {
    assert.ok(!vouchable(text), JSON.stringify(text));
  }
  // Assigned after Unicode 15.0, which both runtimes answer from.
  for (const cp of [0x1c89, 0x105c0, 0x2ebf0]) assert.equal(isGraphic(cp), false);
  let count = 0;
  for (let cp = 0; cp < 0x110000; cp += 1) if (isGraphic(cp)) count += 1;
  assert.equal(count, 149016);
});

test('base encodings', () => {
  const win = baseEncoding('WinAnsiEncoding');
  assert.equal(win.get(0x80), '\u20ac');
  assert.equal(win.get(0xe9), '\u00e9');
  for (const code of [31, 127, 0x81, 0xad]) assert.equal(win.get(code), undefined);
  assert.equal(baseEncoding('MacRomanEncoding').get(0x8e), '\u00e9');
  assert.equal(baseEncoding('MacRomanEncoding').get(0xf0), undefined);
  for (const name of ['', 'StandardEncoding', 'MacExpertEncoding']) {
    assert.deepEqual([...baseEncoding(name).keys()], Array.from({ length: 95 }, (_, k) => k + 32));
  }
});

test('utf16Text: an odd digit, half a unit, surrogates, a byte order mark', () => {
  const table = [
    ['', ''], ['0041', 'A'], ['004', '@'], ['41', '\ufffd'], ['d83dDE00', '\u{1f600}'], ['D83D0041', '\ufffdA'],
    ['DC00', '\ufffd'], ['D83DDE', '\ufffd'], ['004100', 'A\ufffd'], ['FEFF0041', '\ufeffA'], ['10000', '\u1000\ufffd'],
  ];
  for (const [hex, want] of table) assert.equal(utf16Text(hex), want, hex);
});

test('bfchar: all three ways to read a block', () => {
  assert.deepEqual(chars('<0001> <0041>\n<0002><0042>'), [{ 1: 'A', 2: 'B' }, [2]]);
  assert.deepEqual(chars('<0001> <00660069>\n<0002> <>\n<0003> <0042>'), [{ 1: 'fi', 2: '', 3: 'B' }, [2]]);
  assert.deepEqual(chars('<01> <0041>\n<000002> <D83DDE00>\n<3> <41>'), [{ 1: 'A', 2: '\u{1f600}', 3: '\ufffd' }, [1, 3]]);
  // What is no pair is passed over, and the last of two wins.
  assert.deepEqual(chars('<0001> x <0002> <0041> <0002> <0042> <0003>'), [{ 2: 'B' }, [2]]);
  assert.deepEqual(chars('<0001> <FFFF>\n<FFFF> <00410042>'), [{ 1: '\uffff', 65535: 'AB' }, [2]]);
  assert.deepEqual(chars('<00410042> <0041>'), [{ 4259906: 'A' }, [4]]);
  assert.deepEqual(chars('<0001>\xa0<0041>'), [{}, []]);
  assert.deepEqual(cmap('beginbfchar <0001> <0041>'), [{}, []]);
  assert.deepEqual(chars(''), [{}, []]);
});

test('bfrange: one text that counts up, or a list', () => {
  assert.deepEqual(ranges('<0001> <0003> <0041>\n<0005> <0005> <0061>'), [{ 1: 'A', 2: 'B', 3: 'C', 5: 'a' }, [2]]);
  assert.deepEqual(ranges('<20> <21> <0020>'), [{ 32: ' ', 33: '!' }, [1]]);
  assert.deepEqual(ranges('<20> <21> <>'), [{ 32: '\x00', 33: '\x01' }, [1]]);
  assert.deepEqual(ranges('<0001> <0002> <D83DDE00>'), [{ 1: '\u{1f600}', 2: '\u{1f601}' }, [2]]);
  assert.deepEqual(ranges('<0001> <0004> [<0041> null <00420043>\n<44>]'), [{ 1: 'A', 2: 'BC', 3: '\ufffd' }, [2]]);
  assert.deepEqual(ranges('<0001> <0002> [<0041> <0042> <0043>] <0007> <0007> []'), [{ 1: 'A', 2: 'B' }, [2]]);
  // Into the surrogates, and past four digits.
  assert.deepEqual(ranges('<0001> <0002> <D7FF>'), [{ 1: '\ud7ff', 2: '\ufffd' }, [2]]);
  assert.deepEqual(ranges('<0001> <0002> <FFFF>'), [{ 1: '\uffff', 2: '\u1000\ufffd' }, [2]]);
  // The wrong way round, and too long.
  assert.deepEqual(ranges('<0002> <0001> <0041>\n<000000> <010000> <0041>'), [{}, [2, 3]]);
});

test('code lengths come from the code spaces too', () => {
  const space = (body) => cmap(`1 begincodespacerange ${body} endcodespacerange`)[1];
  assert.deepEqual(space('<00> <FF>'), [1]);
  assert.deepEqual(space('<0000> <FFFF> <0> <1> <> <00>'), [1, 2]);
});

test('a list too long for the patterns of the bulk path is read all the same', () => {
  const rows = (make) => Array.from({ length: 400000 }, (_, k) => make((k % 65536).toString(16).padStart(4, '0'))).join('\n');
  assert.equal(parseCmap(bytes(`beginbfchar\n${rows((c) => `<${c}> <00410042>`)}\nendbfchar`))[0].size, 65536);
  assert.equal(parseCmap(bytes(`beginbfrange\n${rows((c) => `<${c}> <${c}> <0041>`)}\nendbfrange`))[0].size, 65536);
  assert.equal(parseCmap(bytes(`beginbfrange <0000> <FFFF> [${rows(() => '<00410042>')}] endbfrange`))[0].size, 65536);
});

test('a simple font: base encoding, differences, widths', () => {
  const f = font({
    Subtype: 'Type1', BaseFont: 'ABC+Arial', FirstChar: 65, Widths: [500, null, new PdfRef(9, 0), true],
    Encoding: dict({ BaseEncoding: 'WinAnsiEncoding', Differences: [65, 'g1', 'bullet', 66.9, 'fi', null, 'C'] }),
    FontDescriptor: dict({ MissingWidth: 250 }),
  }, { 9: 333.5 });
  assert.equal(f.basefont, 'ABC+Arial');
  assert.deepEqual([65, 66, 67, 68, 0x80, 0x81].map((c) => said(f, c)), [null, 'fi', 'C', 'D', '\u20ac', null]);
  assert.deepEqual([64, 65, 66, 67, 68, 69].map((c) => f.glyph(c).width), [250, 500, 250, 333.5, 1, 250]);
  assert.deepEqual(f.codes(bytes('A\xff')), [65, 255]);
  assert.equal(f.glyph(65).unvouched, 'A');
  assert.equal(f.glyph(65), f.glyph(65));
});

test('a composite font says nothing without a CMap', () => {
  const child = dict({ DW: 800, W: [1, [500, 600], 10, 12, 300, 20, 'x', 5] });
  const f = font({ Subtype: 'Type0', Encoding: 'Identity-H', DescendantFonts: [new PdfRef(3, 0)] }, { 3: child });
  assert.deepEqual(f.codes(bytes('\x00A\x01')), [65, 256]);
  assert.equal(said(f, 65), null);
  assert.deepEqual([0, 1, 2, 3, 10, 12, 13, 20].map((c) => f.glyph(c).width), [800, 500, 600, 800, 300, 300, 800, 800]);
  const mapped = (text) => font({ Subtype: 'Type0', ToUnicode: new PdfStream(new Map(), bytes(text)) });
  assert.equal(said(mapped('beginbfchar <0041> <0042> endbfchar'), 65), 'B');
  assert.deepEqual(mapped('beginbfchar <41> <0042> endbfchar').codes(bytes('AB')), [65, 66]);
  assert.equal(said(mapped('beginbfchar <0041> <E000> endbfchar'), 65), null);
  // Adding 1 to 2^53 gives 2^53: a loop over the codes themselves would not end.
  font({ Subtype: 'Type0', DescendantFonts: [dict({ W: [2 ** 53, 2 ** 53 + 10, 5] })] });
});

test('wrong types: what is not there is not guessed, and names read as Python prints them', () => {
  const name = (value) => font({ BaseFont: value }).basefont;
  const table = [
    [null, '?'], ['', '?'], [0, '?'], [false, '?'], [[], '?'], [new Map(), '?'], [new Uint8Array(0), '?'],
    [true, 'True'], [2.5, '2.5'], [1e-7, '1e-07'], [NaN, 'nan'], [new PdfKeyword('x'), 'x'], [bytes("a'\n"), 'b"a\'\\n"'],
    [[1, 'a', null, new PdfRef(1, 0)], "[1, 'a', None, Ref(num=1, gen=0)]"],
    [new PdfStream(dict({ A: 1 }), bytes('x')), "Stream(d={'A': 1}, raw=b'x')"],
  ];
  for (const [value, want] of table) assert.equal(name(value), want);
  assert.equal(font({ Subtype: new PdfKeyword('Type0') }).twoByte, true);
  assert.equal(said(font({ Encoding: new PdfKeyword('WinAnsiEncoding') }), 0x80), null);
  const failing = (Bad) => () => font({ ToUnicode: new PdfStream(dict({ Bad }), bytes('')) });
  assert.equal(failing(new PdfLexError('no'))().toUnicode.size, 0);
  assert.equal(failing(Object.assign(new Error('DCTDecode'), { name: 'PdfImageData' }))().toUnicode.size, 0);
  assert.throws(failing(new TypeError('mine')), { message: 'mine' });
  assert.equal(buildFont(source(), 'F', null).glyph(65).text, 'A');
  assert.throws(() => font({ Encoding: dict({ Differences: [Infinity] }) }), { message: 'cannot convert float infinity to integer' });
  assert.throws(() => font({ Encoding: dict({ Differences: [NaN] }) }), { message: 'cannot convert float NaN to integer' });
});

test('a font the page never declares', () => {
  const f = undeclaredFont('F9');
  assert.deepEqual([f.name, f.basefont, said(f, 65), f.glyph(65).unvouched, f.glyph(65).width], ['F9', '?', null, 'A', 500]);
  assert.equal(f.glyph(0x110000).unvouched, '\ufffd');
});
