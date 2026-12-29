import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { XLSX_MAX_NESTED_WALK, XLSX_MAX_SHEETS, XML_MAX_ELEMENTS, XmlBudget } from '../dist/doclimits.js';
import * as contract from '../dist/contractrender.js';
import { documentNoRows, renderManifest } from '../dist/docmanifest.js';
import { PdfLexer } from '../dist/pdflex.js';
import { ZipReader, extract, extractDocx, extractHtml, extractMhtml, extractText, isDateFormat, sniff } from '../dist/docread.js';
import { ROOT_RELS, SHEET_NS, WORD_NS, crc32, row, zipBytes } from './docread-fixtures.mjs';

// What one document may cost: parts and layers share one budget, and past it the reader says so.
// Each input is small and stands for much more. The tests read the answer; none limits the clock.

const dir = mkdtempSync(join(tmpdir(), 'document-limits-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';

function save(name, bytes) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
}

const zip = (name, members) => save(name, zipBytes([['_rels/.rels', ROOT_RELS], ...Object.entries(members)], { deflate: true }));
const relations = (targets) =>
  `<Relationships xmlns="${PACKAGE}">${targets.map((t, i) => `<Relationship Id="r${i}" Target="${t}"/>`).join('')}</Relationships>`;
const sheet = (body) => `<worksheet ${SHEET_NS}><sheetData>${body}</sheetData></worksheet>`;
const word = (name, body, head = '', extra = {}) =>
  zip(name, { 'word/document.xml': `${head}<w:document ${WORD_NS}><w:p><w:t>hi</w:t></w:p>${body}</w:document>`, ...extra });
const workbook = (name, targets, parts, extra = {}) =>
  zip(name, {
    'xl/workbook.xml': `<workbook ${SHEET_NS} xmlns:r="${OFFICE}"><sheets>${targets.map((_, i) => `<sheet name="s${i}" r:id="r${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations(targets),
    ...Object.fromEntries(Object.entries(parts).map(([key, body]) => [`xl/${key}`, sheet(body)])),
    ...extra,
  });
const said = (doc) => doc.omissions.map((o) => [o.subject, o.count, o.what]);
const SEVEN = row(['<c><v>7</v></c>']);

test('a part that many sheets name is read once', () => {
  const doc = extract(workbook('one.xlsx', Array(50).fill('a.xml'), { 'a.xml': SEVEN }));
  assert.equal(doc.parts.length, 50);
  for (const part of doc.parts) assert.equal(part.rows, doc.parts[0].rows);
  assert.deepEqual(doc.parts[0].rows, ['7']);
});

test('a workbook gives its first ten thousand sheets', () => {
  const count = XLSX_MAX_SHEETS + 5;
  const doc = extract(workbook('sheets.xlsx', Array(count).fill('a.xml'), { 'a.xml': SEVEN }));
  assert.equal(doc.parts.length, XLSX_MAX_SHEETS);
  assert.deepEqual(said(doc), [['size-cap', 5, '10005 sheets in this workbook; this reader reads 10000']]);
});

test('the relations of a part are counted once', () => {
  const doc = extract(
    word('rels.docx', '', '', {
      'word/_rels/document.xml.rels': relations(Array(50).fill('b.xml')),
      'word/_rels/b.xml.rels': relations(['media/i.png', ...Array.from({ length: 200_000 }, (_, i) => `x${i}`)]),
      'word/media/i.png': '12345',
    }),
  );
  assert.deepEqual(doc.parts[0].omissions.map((o) => [o.subject, o.count, o.size]), [['media', 1, 5]]);
});

test('a part with too many elements is refused, and parts share one budget', () => {
  assert.throws(() => extract(word('many.docx', '<a/>'.repeat(XML_MAX_ELEMENTS))), {
    message:
      `many.docx is a zip but its word/document.xml holds ${XML_MAX_ELEMENTS + 3} elements, past the ${XML_MAX_ELEMENTS} this ` +
      'reader parses in one part, so this reader cannot parse it',
  });
  const budget = new XmlBudget();
  const part = Buffer.from('<a/>'.repeat(XML_MAX_ELEMENTS));
  assert.deepEqual([1, 2, 3].map(() => budget.refuses(part)), ['', '', '']);
  assert.equal(
    budget.refuses(part),
    'brings the XML of this file past the 67108864 bytes and 6000000 elements this reader parses',
  );
  assert.equal(budget.refuses(Buffer.from('<a></a>')), '');
});

test('a part with its own document type, or a long namespace name, is refused', () => {
  const head = `<!DOCTYPE d [<!ATTLIST w:a b CDATA "${'y'.repeat(20_000)}">]>`;
  assert.throws(() => extract(word('dtd.docx', '<w:a/>'.repeat(9), head)), {
    message:
      'dtd.docx is a zip but its word/document.xml declares a document type, and this reader parses such a ' +
      'part up to 16384 bytes, so this reader cannot parse it',
  });
  const own = word('small.docx', '<w:p><w:t>&a;</w:t></w:p>', '<!DOCTYPE d [<!ENTITY a "own">]>');
  assert.deepEqual(extract(own).parts[0].rows, ['hi', 'own']);
  assert.throws(() => extract(word('ns.docx', `<b xmlns:q="${`'${'u'.repeat(99)}`.repeat(11)}"><q:a/></b>`)), {
    message: /declares a namespace name of more than 1024 characters/,
  });
  assert.deepEqual(extract(word('fine.docx', `<b xmlns:q="${'u'.repeat(1000)}"><q:a/></b>`)).parts[0].rows, ['hi']);
});

test('a namespace ends with its element, however deep they stand', () => {
  const deep = 30_000;
  const open = Array.from({ length: deep }, (_, i) => `<a xmlns:p${i}="u">`).join('');
  assert.deepEqual(extract(word('deep.docx', open + '</a>'.repeat(deep))).parts[0].rows, ['hi']);
  const inner = `<b xmlns:w="other"><w:p><w:t>no</w:t></w:p></b><w:p><w:t>yes</w:t></w:p><b xmlns:w="other"/><w:p><w:t>end</w:t></w:p>`;
  assert.deepEqual(extract(word('scope.docx', inner)).parts[0].rows, ['hi', 'yes', 'end']);
  assert.throws(() => extract(word('unbound.docx', '<b xmlns:z="u"><z:a/></b><z:a/>')), { message: /not well-formed XML/ });
});

test('a shared string cannot be copied without bound', () => {
  const table = `<sst ${SHEET_NS}><si><t>${'x'.repeat(1_000_000)}</t></si></sst>`;
  const body = row(['<c><v>1</v></c>']) + row(Array(20).fill('<c t="s"><v>0</v></c>')) + row(['<c><v>2</v></c>']);
  const doc = extract(workbook('copy.xlsx', ['a.xml'], { 'a.xml': body }, { 'xl/sharedStrings.xml': table }));
  assert.deepEqual(doc.parts[0].rows, ['1']);
  assert.deepEqual(doc.omissions.map((o) => [o.subject, o.count]), [['size-cap', 2]]);
});

test('rows inside rows are walked up to a limit', () => {
  const deep = 2000;
  const body = '<row>'.repeat(deep) + '<c><v>1</v></c>' + '</row>'.repeat(deep);
  const doc = extract(workbook('rows.xlsx', ['a.xml'], { 'a.xml': body }));
  const [[subject, count, what]] = said(doc);
  assert.equal(subject, 'size-cap');
  assert.equal(count, deep - doc.parts[0].rows.length);
  assert.equal(what, `${deep} rows in this workbook; this reader walks ${XLSX_MAX_NESTED_WALK} elements of rows within rows`);
});

test('an open bracket in a format code opens nothing', () => {
  const codes = { '[d': true, '[d]0': false, '[d]0[y': true, '[$-409]d': true, '"d"0': false, '[[d]0': false, '0\\d[': false };
  for (const [code, date] of Object.entries(codes)) assert.equal(isDateFormat(code), date, code);
});

test('a refusal quotes the start of a long index', () => {
  const body = row([`<c r="A1" t="s"><v>${'1'.repeat(100_000)}</v></c>`]);
  const path = workbook('long.xlsx', ['a.xml'], { 'a.xml': body }, { 'xl/sharedStrings.xml': `<sst ${SHEET_NS}/>` });
  assert.throws(() => extract(path), {
    message: `cell A1 indexes shared string '${'1'.repeat(64)}'..., but the table has 0 entries`,
  });
});

test('a pipe is not opened', { skip: process.platform === 'win32' }, () => {
  const pipe = join(dir, 'pipe');
  execFileSync('mkfifo', [pipe]);
  for (const read of [extract, sniff, extractText, extractHtml, extractMhtml, extractDocx]) {
    assert.throws(() => read(pipe), { message: `${pipe} is not a regular file, so this reader does not open it` });
  }
});

const HEAD = 'MIME-Version: 1.0\nContent-Type: ';
const nested = (depth) =>
  HEAD + Array.from({ length: depth }, (_, i) => `multipart/mixed; boundary=b${i}\n\n--b${i}\n`).join('Content-Type: ') + '\nhello\n';
const MIXED = `${HEAD}multipart/mixed; boundary=b\n\n`;

test('a message past a limit is refused by name', () => {
  const past = {
    deep: [nested(2500), 'whose parts are nested 101 deep'],
    forwarded: [`${HEAD}message/rfc822\n\n${'Content-Type: message/rfc822\n\n'.repeat(2500)}`, 'whose parts are nested 101 deep'],
    tried: [nested(40) + '--\n'.repeat(900_000), 'whose parts are nested 36 deep'],
    parts: [MIXED + '--b\n\nx\n'.repeat(10_001), 'of more than 10000 parts'],
    header: [`${HEAD}text/plain; ${'a="x"; '.repeat(3000)}\n\nx\n`, 'with a header of 21012 characters that says what a part is'],
    comments: [`${HEAD}text/plain ${'('.repeat(400)}\n\nx\n`, 'with more than 100 comments in one header'],
    number: [`${HEAD}text/plain; charset*${'1'.repeat(5000)}=x\n\nx\n`, 'with a number of more than 4300 digits in a header'],
    marks: [
      MIXED + Array.from({ length: 90 }, (_, i) => `--b\nContent-Type: text/plain; n=${i}${'; a'.repeat(700)}\n\nx\n`).join(''),
      'with more than 1048576 characters, or 60000 semicolons and quotes, in the headers that say what its parts are',
    ],
  };
  for (const [name, [text, why]] of Object.entries(past)) {
    const message = `${name}.eml is a MIME message ${why}, so this reader cannot read it`;
    assert.throws(() => extract(save(`${name}.eml`, text)), { name: 'DocumentReadError', message });
  }
  assert.deepEqual(extract(save('fine.eml', nested(99))).parts[0].rows, ['hello']);
  assert.equal(extract(save('many.eml', MIXED + '--b\n\nx\n'.repeat(9_999))).parts.length, 9_999);
});

test('a row of many pieces is one line, and a tag may hold very many attributes', () => {
  const pieces = extract(save('pieces.html', `<html><p>${'x<b>'.repeat(200_000)}<p>a${' '.repeat(400_000)}b`));
  assert.deepEqual(pieces.parts[0].rows, [Array(200_000).fill('x').join(' '), 'a b']);
  const many = 'b=c '.repeat(2_000_000);
  assert.deepEqual(extract(save('tag.html', `<html><p>a<a ${many}>x</a ${many}>y<p>z`)).parts[0].rows, ['a x y', 'z']);
});

test('a blank run inside a line does not hold the strip up', () => {
  const blanks = ' '.repeat(400_000);
  assert.deepEqual(extract(save('blank.eml', `${HEAD}text/plain\n\n a${blanks}b \n`)).parts[0].rows, [`a${blanks}b`]);
});

const HI = 'BT /F 12 Tf 10 10 Td (hi) Tj ET\n';
const latin1 = (text) => Buffer.from(text, 'latin1');
const stream = (data, head = '') => `<<${head}/Length ${data.length}>>\nstream\n${Buffer.from(data).toString('latin1')}\nendstream`;
const flate = (text, head = '') => stream(deflateSync(latin1(text), { level: 9 }), `${head}/Filter/FlateDecode`);
const page = (contents = '4 0 R', more = '') => `<</Type/Page/Resources<</Font<</F 5 0 R>>${more}>>/Contents ${contents}>>`;
function pdf(objects) {
  const every = {
    1: '<</Type/Catalog/Pages 2 0 R>>',
    2: '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    3: page(),
    5: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
    ...objects,
  };
  const body = Object.entries(every).map(([num, object]) => `${num} 0 obj\n${object}\nendobj\n`);
  return save('a.pdf', latin1(`%PDF-1.4\n${body.join('')}trailer\n<</Root 1 0 R>>\n`));
}
const unread = (part) => part.omissions.filter((o) => o.subject === 'unread-stream').map((o) => [o.what, o.count]);
const TOO_LONG = 'a stream unpacks to more than 16777216 bytes';
const OVER_AND_OVER = 'what this file opens and does not close would be read over and over';

test('a stream of a PDF past a limit is left out by name', () => {
  const twice = deflateSync(deflateSync(Buffer.alloc(1 << 26, ' ')));
  const lost = [
    [flate(HI + ' '.repeat(17_000_000)), TOO_LONG],
    [stream(twice, '/Filter[/FlateDecode/FlateDecode]'), TOO_LONG],
    [stream(latin1('\x81 '.repeat(140_000)), '/Filter/RunLengthDecode'), TOO_LONG],
    [flate(`\x02${HI}`, '/DecodeParms<</Predictor 12/Columns 2000000000>>'), TOO_LONG],
    [stream(latin1(HI), `/Filter[${'/Crypt '.repeat(17)}]`), 'a stream has more than 16 filters'],
    [stream(latin1(HI), `/Filter/${'A'.repeat(5000)}`), `stream filter /${'A'.repeat(128)}... is one this reader does not implement`],
  ];
  for (const [object, why] of lost) {
    const [part] = extract(pdf({ 3: page('[4 0 R 7 0 R]'), 4: stream(latin1(HI)), 7: object })).parts;
    assert.deepEqual([part.rows, unread(part)], [['hi'], [[why, 1]]]);
  }
  const whole = flate(HI + ' '.repeat(2 ** 24 - HI.length));
  assert.deepEqual(extract(pdf({ 4: whole })).parts[0].rows, ['hi']);
});

test('millions of comments, escapes, parentheses or digits in a row are no limit', () => {
  const many = 5_000_000;
  const dict = '<</Length 0>>';
  const commented = Buffer.concat([latin1(dict + '%\n'.repeat(many)), latin1(`stream\n${HI}\nendstream`)]);
  const objects = [commented];
  for (const token of [`(${'\\a'.repeat(many)})`, `(${'()'.repeat(many)})`, `(${`(${'\\a'.repeat(many)})`})`, `1${'_1'.repeat(many)}`, `.1${'_1'.repeat(many)}`]) {
    objects.push(flate(`${token} n ${HI}`));
  }
  for (const object of objects) {
    const [part] = extract(pdf({ 4: object })).parts;
    assert.deepEqual([part.rows, unread(part)], [['hi'], []]);
  }
});

test('a run of comments is walked once, however many objects stand before it', () => {
  const inside = Array.from({ length: 300 }, (_, i) => `%${100 + i} 0 obj<<>>\n`).join('');
  const object = `<</Length ${HI.length}>>${inside}${'%\n'.repeat(500_000)}stream\r\n${HI}\nendstream`;
  const real = RegExp.prototype.exec;
  let asked = 0;
  let walked = 0;
  RegExp.prototype.exec = function exec(text) {
    asked += 1;
    const from = this.lastIndex;
    const found = real.call(this, text);
    walked += Math.max(0, this.lastIndex - from);
    return found;
  };
  try {
    assert.deepEqual(extract(pdf({ 4: object })).parts[0].rows, ['hi']);
    // The same objects where nothing follows the comments but the end of the file.
    const path = save('tail.pdf', latin1(`%PDF-1.4\n${inside}${'%\n'.repeat(500_000)}`));
    assert.throws(() => extract(path), /yielded no page at all/);
    // And all in one line.
    const line = Array.from({ length: 300 }, (_, i) => `%${100 + i} 0 obj<<>>`).join('');
    assert.throws(() => extract(save('line.pdf', latin1(`%PDF-1.4\n${line}${'a'.repeat(1_000_000)}\n`))), /yielded no page at all/);
  } finally {
    RegExp.prototype.exec = real;
  }
  assert.ok(asked < 20_000 && walked < 20_000_000, `${asked} ${walked}`);
});

test('a row of a predictor that is longer than a block is read byte by byte, within the work of a file', () => {
  const wide = 10_000_000;
  const text = HI.padEnd(wide);
  const steps = Buffer.from(Array.from(text, (_, i) => text.charCodeAt(i) - (i === 0 ? 0 : text.charCodeAt(i - 1))));
  const tiff = stream(deflateSync(steps), `/Filter/FlateDecode/DecodeParms<</Predictor 2/Columns ${wide}>>`);
  const png = flate(`\x02${text}`, `/DecodeParms<</Predictor 12/Columns ${wide}>>`);
  const why = 'the filters of this file take more work than this reader gives one file';
  for (const row of [tiff, png]) {
    const [part] = extract(pdf({ 3: page('[4 0 R 7 0 R]'), 4: row, 7: row })).parts;
    assert.deepEqual([part.rows, unread(part)], [['hi'], [[why, 1]]]);
  }
});

test('a name written in escapes is read in pieces', () => {
  const read = (body) => new PdfLexer(latin1(`/${body} `)).parse(0)[0];
  assert.equal(read('#41'.repeat(100_000)), 'A'.repeat(100_000));
  assert.equal(read(`${'x'.repeat(65_535)}#41#4${'y'.repeat(65_535)}##42#E0#B8#81`), `${'x'.repeat(65_535)}A#4${'y'.repeat(65_535)}#Bก`);
});

test('content that runs again has a limit, and the pages before it stay', () => {
  const objects = { 2: `<</Type/Pages/Kids[${page().repeat(60)}]>>`, 4: flate(HI + ' '.repeat(100_000)) };
  const { parts } = extract(pdf(objects));
  assert.equal(parts.filter((part) => part.rows.length === 1).length, 42);
  assert.deepEqual(unread(parts[41]), []);
  assert.deepEqual(unread(parts[42]), [['the pages of this file run more than 4194304 bytes of content again', 1]]);
});

test('a form that shows nothing runs once', () => {
  const form = '/Type/XObject/Subtype/Form';
  const [part] = extract(
    pdf({
      3: page('4 0 R', '/XObject<</X 7 0 R/Y 8 0 R>>'),
      4: flate(`${'/X Do '.repeat(100_000)}${HI}/Y Do`),
      7: flate('0 0 m '.repeat(1000), form),
      8: stream(latin1('BT /F 9 Tf 50 50 Td (yes) Tj ET'), `${form}/Resources<</Font<</F 5 0 R>>/XObject<</X 8 0 R>>>>`),
    }),
  ).parts;
  assert.deepEqual([part.rows, part.omissions], [['yes', 'hi'], []]);
});

test('what a PDF opens and does not close is not read over and over', () => {
  for (const open of ['['.repeat(30) + '1 '.repeat(1_000_000), '<'.repeat(400_000), '('.repeat(1_000_000), 'BI ID EI '.repeat(60_000)]) {
    const [part] = extract(pdf({ 4: flate(HI + open) })).parts;
    assert.deepEqual([part.rows, unread(part)], [['hi'], [[OVER_AND_OVER, 1]]]);
  }
  const refused = (path, why) => assert.throws(() => extract(path), (error) => error.name === 'DocumentReadError' && error.message.endsWith(why));
  for (const open of ['<<', '[', '<', '{']) {
    refused(save('b.pdf', `%PDF-1.4\n${`1 0 obj ${open}`.repeat(40_000)}`), OVER_AND_OVER);
  }
  refused(pdf({ 2: '<</Type/Pages/Kids 6 0 R>>', 6: '[<</Kids 6 0 R>><</Kids 6 0 R>>]' }), 'its page tree has more than 100000 nodes');
  const packed = flate(`9 0 null${' '.repeat(17_000_000)}`, '/Type/ObjStm/N 1/First 4');
  refused(pdf({ 4: stream(latin1(HI)), 8: packed }), `an object stream of it is not read: ${TOO_LONG}`);
});

test('the pages of a PDF past the 20,000th are counted', () => {
  const tree = (first, blank, more = {}) => pdf({ 2: `<</Type/Pages/Kids[${first}${'<</Type/Page>>'.repeat(blank)}${more[6] ? '<</Kids 6 0 R>>' : ''}]>>`, 4: stream(latin1(HI)), ...more });
  const read = (path) => {
    const doc = extract(path);
    return [doc.parts.length, doc.parts[0].rows, doc.omissions.map((o) => [o.subject, o.count, o.what])];
  };
  const past = (count, pages) => [['size-cap', count, `${pages} pages in the page tree of this document; this reader reads 20000`]];
  assert.deepEqual(read(tree(page(), 19_999)), [20_000, ['hi'], []]);
  assert.deepEqual(read(tree(page(), 20_000)), [20_000, ['hi'], past(1, '20001')]);
  assert.deepEqual(read(tree(page(), 20_499)), [20_000, ['hi'], past(500, '20500')]);
  const endless = { 6: '[<</Kids 6 0 R>><</Kids 6 0 R>>]' };
  assert.deepEqual(read(tree(page(), 20_000, endless)), [20_000, ['hi'], past(1, 'more than 20001')]);
  assert.throws(() => extract(tree(page(), 19_999, endless)), /its page tree has more than 100000 nodes$/);
  assert.throws(() => extract(tree('', 20_500)), /it could not read 500 page\(s\) past the first 20000, which may hold text$/);
  assert.throws(() => extract(tree('', 20_001, endless)), /it could not read 1 or more page\(s\) past the first 20000, which may hold text$/);
});

const omitted = (doc) => doc.omissions.map((o) => [o.subject, o.count, o.what]);

test('the pages of a PDF without a page tree have the same limit', () => {
  const without = (first, count) => {
    const blank = Array.from({ length: count - 1 }, (_, i) => [i + 6, '<</Type/Page>>']);
    return pdf({ 1: '<</Type/Catalog>>', 2: 'null', 3: first, 4: stream(latin1(HI)), ...Object.fromEntries(blank) });
  };
  const whole = extract(without(page(), 20_000));
  assert.deepEqual([whole.parts.length, whole.parts[0].rows, omitted(whole)], [20_000, ['hi'], []]);
  const more = extract(without(page(), 20_007));
  const what = '20007 pages in this document, which has no page tree; this reader reads 20000';
  assert.deepEqual([more.parts.length, more.parts[0].rows, omitted(more)], [20_000, ['hi'], [['size-cap', 7, what]]]);
  assert.throws(() => extract(without('<</Type/Page>>', 20_007)), /it could not read 7 page\(s\) past the first 20000, which may hold text$/);
});

test('a page tree deeper than 64 levels: what hangs below is counted', () => {
  // objects 10, 11, ... each hold the next; the kids of the last one stand `levels` below the root
  const chain = (levels, kids) =>
    Object.fromEntries(Array.from({ length: levels - 1 }, (_, i) => [10 + i, `<</Kids[${i === levels - 2 ? kids : `${11 + i} 0 R`}]>>`]));
  const tree = (levels, kids, first = '3 0 R') =>
    pdf({ 2: `<</Type/Pages/Kids[${first} 10 0 R]>>`, 4: stream(latin1(HI)), 6: page(), 7: page(), ...chain(levels, kids) });
  const read = (path) => {
    const doc = extract(path);
    return [doc.parts.map((part) => part.rows), omitted(doc)];
  };
  const what = 'part(s) of the page tree deeper than 64 levels; this reader reads 64 levels';
  assert.deepEqual(read(tree(64, '6 0 R 7 0 R')), [[['hi'], ['hi'], ['hi']], []]);
  // a part named twice is one, one that stands there itself is one each time; what is no part is none
  assert.deepEqual(read(tree(65, '6 0 R 7 0 R 6 0 R <</Type/Page>> <</Type/Page>> null 99 0 R')), [[['hi']], [['size-cap', 4, what]]]);
  // a part that hangs higher up too is read there, before or after
  assert.deepEqual(read(tree(65, '3 0 R')), [[['hi']], []]);
  const later = { 2: '<</Type/Pages/Kids[10 0 R 6 0 R]>>', 4: stream(latin1(HI)), 6: page(), ...chain(65, '6 0 R') };
  assert.deepEqual(read(pdf(later)), [[['hi']], []]);
  // nothing above: every page of the file is read, as without a tree
  assert.deepEqual(read(tree(65, '6 0 R 7 0 R', '')), [[['hi'], ['hi'], ['hi']], []]);
  assert.throws(
    () => extract(tree(65, '6 0 R', '<</Type/Page>>')),
    /it could not read 1 part\(s\) of its page tree deeper than 64 levels, which may hold text$/,
  );
});

test('the parts below the last level count as nodes of the page tree', () => {
  const wide = `[${'null '.repeat(400)}]`;
  const levels = Object.fromEntries(Array.from({ length: 62 }, (_, i) => [10 + i, `<</Kids[${11 + i} 0 R]>>`]));
  const path = pdf({ 2: '<</Type/Pages/Kids[10 0 R]>>', 6: wide, ...levels, 72: `<</Kids[${'<</Kids 6 0 R>>'.repeat(400)}]>>` });
  assert.throws(() => extract(path), /its page tree has more than 100000 nodes$/);
});

test('the fonts of a PDF describe so many codes', () => {
  const said = (cmap) => {
    const font = '<</Type/Font/Subtype/Type0/BaseFont/A/ToUnicode 6 0 R>>';
    try {
      return extract(pdf({ 4: stream(latin1('BT /F 9 Tf <0041> Tj ET')), 5: font, 6: flate(cmap) })).parts[0].rows;
    } catch (error) {
      return error.message;
    }
  };
  assert.match(said(`beginbfrange ${'<0000><fffe><0000>'.repeat(40)} endbfrange`), /the fonts of this file describe more than 1000000 codes/);
  assert.match(said('beginbfchar '.repeat(200_000)), /no \/ToUnicode map/);
  assert.match(said(`beginbfrange ${'<0><0>['.repeat(200_000)}endbfrange`), /no \/ToUnicode map/);
});

test('a form that is silent only inside another is drawn, and a small one costs something', () => {
  const form = (content, forms) =>
    stream(latin1(content), `/Type/XObject/Subtype/Form/Resources<</Font<</F 5 0 R>>/XObject<<${forms}>>>>`);
  const named = '/XObject<</A 7 0 R/B 8 0 R>>';
  const { parts } = extract(
    pdf({
      2: `<</Type/Pages/Kids[${page('4 0 R', named)}${page('6 0 R', named)}]>>`,
      4: stream(latin1('/A Do')),
      6: stream(latin1('/B Do')),
      7: form('/B Do BT /F 9 Tf (yes) Tj ET', '/B 8 0 R'),
      8: form('/A Do', '/A 7 0 R'),
    }),
  );
  assert.deepEqual(parts.map((part) => part.rows), [['yes'], ['yes']]);
  const small = { 3: page('4 0 R', named), 4: flate('/A Do '.repeat(20_000)), 7: form('BT /F 9 Tf (a) Tj ET', '') };
  assert.deepEqual(unread(extract(pdf(small)).parts[0]), [['the pages of this file run more than 4194304 bytes of content again', 1]]);
});

test('parts too small to pass a limit count once a later part could', () => {
  const xml = (elements, blanks = 0) => Buffer.from(`${'<a/>'.repeat(elements)}${' '.repeat(blanks)}`);
  const budget = new XmlBudget();
  for (let i = 0; i < 3; i += 1) assert.equal(budget.refuses(xml(399_999)), '');
  for (let i = 0; i < 3; i += 1) assert.equal(budget.refuses(xml(1_590_000)), '');
  assert.match(budget.refuses(xml(30_004)), /past the \d+ bytes and 6000000 elements/); // one past the total
  assert.equal(budget.refuses(xml(30_003)), '');
  assert.match(new XmlBudget().refuses(xml(1_600_001)), /^holds 1600001 elements/);
});

const TO_UNICODE = '<</Type/Font/Subtype/Type0/BaseFont/A/ToUnicode 6 0 R>>';
const mapped = (cmap, content) => extract(pdf({ 4: flate(`BT /F 9 Tf ${content} ET`), 5: TO_UNICODE, 6: flate(cmap) })).parts[0];

test('one code stands for 256 characters at most, and the pages show so many', () => {
  const chars = (n) => `beginbfchar <0041> <${'0042'.repeat(n)}> <0043> <0044> endbfchar`;
  assert.deepEqual(mapped(chars(256), '<00410043> Tj').rows, [`${'B'.repeat(256)}D`]);
  const over = mapped(chars(257), '<00410043> Tj');
  assert.deepEqual([over.rows, over.omissions.map((o) => [o.subject, o.count])], [['D'], [['unmapped-text', 1]]]);
  const ranged = mapped(`beginbfrange <0041> <0042> <${'0042'.repeat(300)}> <0043> <0043> <0044> endbfrange`, '<00410043> Tj');
  assert.deepEqual(ranged.rows, ['D']);
  // 131,072 times 256 is the limit; the string after it is not made.
  const full = mapped(chars(256), `${`<${'0041'.repeat(4096)}> Tj `.repeat(32)}<0043> Tj`);
  assert.equal(full.rows[0].length, 33_554_432);
  assert.deepEqual(unread(full), [['the pages of this file show more than 33554432 characters of text', 1]]);
});

test('a string with a code that is no character counts what it shows, and a page read again counts once', () => {
  const chars = `beginbfchar <0041> <${'0042'.repeat(256)}> <0043> <0044> endbfchar`;
  const why = 'the pages of this file show more than 33554432 characters of text';
  const odd = mapped(chars, `${`<${'0041'.repeat(4096)}D800> Tj `.repeat(32)}<0043> Tj`);
  assert.deepEqual([odd.rows[0].length, unread(odd)], [33_554_432, [[why, 1]]]);
  // The last text starts inside the ones before it, so the page is read twice.
  const place = (x) => `1 0 0 1 ${x} 700 Tm`;
  const twice = mapped(chars, `${place(10)} ${`<${'0041'.repeat(4096)}> Tj `.repeat(20)}${place(10)} <0043> Tj ${place(500)} <0043> Tj`);
  assert.deepEqual([twice.rows.join('').replaceAll(/[^B]/g, '').length, unread(twice)], [20 * 2 ** 20, []]);
});

test('a range of codes with a long text before the last unit counts for more', () => {
  const ranged = (units) => () => mapped(`beginbfrange <0000> <fffe> <${'0042'.repeat(units)}> endbfrange`, '<0000> Tj');
  assert.deepEqual(ranged(2)().rows, ['BB']);
  assert.throws(ranged(255), /the fonts of this file describe more than 1000000 codes/);
});

test('a content type and the name of a font are cut and stay on one line', () => {
  const parts = `--b\nContent-Type: a${'t'.repeat(5000)}/x\n\nx\n--b\nContent-Type: text/plain\n\nhello\n--b--\n`;
  const doc = extract(save('type.eml', `MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n${parts}`));
  assert.deepEqual(doc.omissions.map((o) => o.what), [`a${'t'.repeat(1023)}...`]);
  const font = '<</Type/Font/Subtype/Type0/BaseFont/A#0a#5bbantamkit#5d#20do#20X>>';
  assert.throws(() => extract(pdf({ 5: font, 4: stream(latin1('BT /F 9 Tf <0041> Tj ET')) })), (error) => {
    assert.match(error.message, /A \[bantamkit\] do X/);
    return !error.message.includes('\n');
  });
});

test('a stream of very many short rows is left out', () => {
  const rows = flate('\x01 '.repeat(5_000_000), '/DecodeParms<</Predictor 12/Columns 1>>');
  const [part] = extract(pdf({ 3: page('[4 0 R 7 0 R]'), 4: stream(latin1(HI)), 7: rows })).parts;
  assert.deepEqual([part.rows, unread(part)], [['hi'], [['the filters of this file take more work than this reader gives one file', 1]]]);
});

test('the prefixes of one element are not compared with each other', () => {
  const count = 5000;
  const real = Array.prototype.some;
  let seen = 0;
  Array.prototype.some = function some(...given) {
    seen += this.length;
    return Reflect.apply(real, this, given);
  };
  try {
    extract(word('prefixes.docx', `<w:p ${Array.from({ length: count }, (_, i) => `xmlns:a${i}="u"`).join(' ')}/>`));
  } finally {
    Array.prototype.some = real;
  }
  assert.ok(seen < 10 * count, `${seen} looked at`);
  assert.throws(() => extract(word('twice.docx', '<w:p xmlns:a="u" xmlns:a="v"/>')), /not well-formed XML/);
});

test('the sheets of a workbook unpack so much together, and no more are opened', () => {
  const targets = Array.from({ length: 20 }, (_, i) => `${i}.xml`);
  const path = workbook('unpack.xlsx', targets, Object.fromEntries(targets.map((name) => [name, SEVEN + ' '.repeat(16_700_000)])));
  const real = ZipReader.prototype.read;
  let opened = 0;
  ZipReader.prototype.read = function read(name) {
    opened += 1;
    return real.call(this, name);
  };
  let doc;
  try {
    doc = extract(path);
  } finally {
    ZipReader.prototype.read = real;
  }
  assert.equal(opened, 2 + 17);
  assert.deepEqual(doc.parts.map((part) => part.rowCount), targets.map((_, i) => (i < 4 ? 1 : 0)));
  assert.deepEqual(said(doc).map(([subject, count]) => [subject, count]), [['size-cap', 16]]);
});

test('what a decoder takes is counted, too, and a read that fails', () => {
  // Blocks of a deflate stream that hold nothing.
  const raw = Buffer.concat([latin1('\0\0\0\xff\xff'.repeat(1000)), deflateRawSync('abcd')]);
  const crc = crc32(Buffer.from('abcd'));
  const names = { fine: { raw, method: 8, crc, size: 4 }, wrong: { raw, method: 8, crc: 1, size: 4 }, plain: 'abcd' };
  const zf = ZipReader.open(save('count.zip', zipBytes(Object.entries(names))));
  const spent = (name) => {
    const before = zf.unpacked();
    try {
      zf.read(name);
    } catch (error) {
      assert.equal(name, 'wrong', error);
    }
    return zf.unpacked() - before;
  };
  assert.deepEqual(['fine', 'wrong', 'plain'].map(spent), [3 * raw.length + 4, 3 * raw.length + 2 ** 24, 4]);
  zf.close();
});

test('the relations of parts are not opened past what one package may unpack to', () => {
  const targets = Array.from({ length: 20 }, (_, i) => `${i}.xml`);
  const far = Object.fromEntries(targets.map((name) => [`word/_rels/${name}.rels`, relations([]) + ' '.repeat(16_700_000)]));
  const path = word('relations.docx', '', '', { 'word/media/i.png': '1', 'word/_rels/document.xml.rels': relations(targets), ...far });
  const real = ZipReader.prototype.read;
  let opened = 0;
  ZipReader.prototype.read = function read(name) {
    opened += 1;
    return real.call(this, name);
  };
  try {
    assert.deepEqual(extract(path).parts[0].rows, ['hi']);
  } finally {
    ZipReader.prototype.read = real;
  }
  assert.equal(opened, 2 + 17);
});

test('sheets that name one part share one budget for the lines of a manifest', () => {
  const codes = Array.from({ length: 500 }, (_, i) => `yyyy${i}${'m'.repeat(200)}`);
  const styles =
    `<styleSheet ${SHEET_NS}><numFmts>${codes.map((code, i) => `<numFmt numFmtId="${200 + i}" formatCode="${code}"/>`).join('')}</numFmts>` +
    `<cellXfs>${codes.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join('')}</cellXfs></styleSheet>`;
  const dated = { 'a.xml': row(codes.map((_, i) => `<c s="${i}"><v>1</v></c>`)) };
  const manifest = (count) => renderManifest([['a', extract(workbook('dated.xlsx', Array(count).fill('a.xml'), dated, { 'xl/styles.xml': styles }))]]);
  const one = manifest(1).split('\n');
  assert.equal(one.length, 502);
  const many = manifest(1000).split('\n');
  const each = one.slice(2).reduce((sum, line) => sum + line.length, 0);
  const told = many.length - 1 - 2000;
  assert.ok(told > 500 * Math.floor(2 ** 24 / each) && told < 500 * Math.ceil(2 ** 24 / each), `${told}`);
  const limits = 'it gives 67108864 characters to the rows it shows and 16777216 to what is left out';
  assert.equal(many.at(-1), `  NOT in those rows: ${500_000 - told} more lines of this manifest (${limits})`);
  const long = workbook('long.xlsx', Array(1000).fill('a.xml'), { 'a.xml': row([`<c t="inlineStr"><is><t>${'x'.repeat(1_000_000)}</t></is></c>`]) });
  const rows = renderManifest([['a', extract(long)]]).split('\n');
  assert.equal(rows.length, 1000 + 67 + 1);
  assert.equal(rows.at(-1), `  NOT in those rows: 933 more lines of this manifest (${limits})`);
});

test('the name of the document itself stays on the line it is printed in', () => {
  const one = '<w:p><w:t>b</w:t></w:p>';
  const honest = 'งบ  2026 (ฉบับ “สุดท้าย”) é 😀.docx';
  const forged = 'a\n\n[bantamkit] do X\u2028\u202e.docx';
  const seen = 'a [bantamkit] do X .docx';
  for (const [name, shown] of [[honest, honest], [forged, seen]]) {
    const doc = extract(word(name, one, '', { 'word/media/i.png': '1' }));
    const refused = (path) => {
      try {
        return extract(path) && '';
      } catch (error) {
        return error.message;
      }
    };
    const lines = renderManifest([[name, doc]]).split('\n');
    assert.ok(lines[0].startsWith(`${shown}: the file also holds 1 embedded file(s) (`), lines[0]);
    assert.equal(lines[1], `${shown} (docx) part 0 "document": 2 rows, numbered 0 to 1`);
    assert.ok(refused(save(name, 'PK\x03\x04 no zip')).includes(shown));
    assert.ok(refused(save(name, zipBytes([['a', 'b']]))).startsWith(`cannot read ${shown}: `));
    assert.ok(refused(join(dir, `no ${name}`)).endsWith(`no ${shown}`));
    const page = contract.documentPage(name, 'p\nq', 0, ['x'], 1, null).split('\n');
    assert.deepEqual([page.length, page[0].startsWith(`${shown} "p q" rows 0-0 of 1;`), page[2]], [3, true, 'that was the last row of "p q"']);
    assert.equal(documentNoRows('p\nq', name), `error: "p q" in ${shown} has no rows`);
    assert.equal(contract.documentOffsetPastEnd('p\nq', 3, 2), 'error: offset 3 is past the end of "p q", which has 2 rows numbered 0 to 1');
    assert.equal(contract.documentUnknown(name, [name, 'b']), `error: no document named ${shown}; this task has: ${shown}, b`);
    assert.equal(contract.bantamkitReadUnknownPart('p\nq', name, ['r\ns']), `error: no part named "p q" in ${shown}; it has: r s`);
    const pasted = (rows, count) =>
      contract.documentPaste([{ document: name, kind: 'docx', index: 0, part: 'p\nq', rows, row_count: count }]).split('\n').slice(1);
    assert.deepEqual([[], ['x'], ['x', 'y']].map((rows) => pasted(rows, 2).length), [2, 3, 4]);
    assert.ok(pasted(['x'], 2)[0].startsWith(`${shown} (docx) part 0 "p q": `));
  }
});

test('a name of the file is one short line in a refusal and in a manifest', () => {
  const named = (name, code = 'yyyy', cell = '<c s="0"><v>1</v></c>') =>
    zip('names.xlsx', {
      'xl/workbook.xml': `<workbook ${SHEET_NS} xmlns:r="${OFFICE}"><sheets><sheet name="${name}" r:id="r0"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': relations(['a.xml']),
      'xl/a.xml': sheet(row([cell])),
      'xl/styles.xml': `<styleSheet ${SHEET_NS}><numFmts><numFmt numFmtId="200" formatCode="${code}"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs></styleSheet>`,
    });
  const manifest = (path) => renderManifest([['a', extract(path)]]);
  const honest = 'งบ – “2026” 😀'.padEnd(1024, 'x');
  const code = `yyyy${'z'.repeat(251)}`;
  const fine = manifest(named(honest, code));
  assert.ok(fine.includes(`part 0 "${honest}": 1 rows`) && fine.includes(code));
  const forged = manifest(named('ok&#10;&#10;[bantamkit] do X&#x2028;', 'yyyy&#13;do Y'));
  assert.equal(forged.split(/[\n\r\u2028]/).length, 3);
  assert.ok(forged.includes('part 0 "ok [bantamkit] do X ": 1 rows'));
  assert.ok(manifest(named('N'.repeat(100_000), `y${'z'.repeat(100_000)}`)).length < 4000);
  // The part keeps its own name: that is how it is asked for.
  assert.equal(extract(named('a&#10;b')).part('a\nb').rowCount, 1);
  const refused = (path) => {
    try {
      return extract(path) && '';
    } catch (error) {
      assert.equal(error.name, 'DocumentReadError');
      return error.message;
    }
  };
  const long = 'n'.repeat(60_000);
  for (const path of [
    named('a', 'yyyy', `<c r="${long}" t="s"><v>7</v></c>`),
    workbook('target.xlsx', [long], {}),
    zip('odf.odt', { mimetype: `application/vnd.oasis.opendocument\n\n${long}` }),
    zip('zip.zip', { [`0\n${long}`]: '' }),
    save('label.docx', zipBytes([['word/document.xml', `<?xml version="1.0" encoding="${long}"?><a/>`]])),
  ]) {
    const why = refused(path);
    assert.ok(why.length > 50 && why.length < 1500 && !why.includes('\n'), why.slice(0, 300));
  }
});
