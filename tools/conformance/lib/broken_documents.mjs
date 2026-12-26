/**
 * Documents that are a little broken, run side to side through the reference's `summaries` route:
 * mails whose base64, headers or parts do not hold what they say, which Python's `email` package
 * decides, and sheets in an East Asian encoding or with namespaces that mean nothing, which
 * CPython's tables and expat decide.
 */

import { ROOT_RELS, SHEET_NS, zipBytes } from '../../../runtime-ts/test/docread-fixtures.mjs';

const LONG = Buffer.from('a long line of text that is more than forty').toString('base64');
const headed = (headers, body) => Buffer.from(`MIME-Version: 1.0\n${headers}\n\n${body}`, 'latin1');
const base64 = (body, value = 'base64') => headed(`Content-Transfer-Encoding: ${value}`, body);
const multi = (inside) => headed('Content-Type: multipart/mixed; boundary=b', inside);

/** `{name: bytes}`, every name a `.mht`. */
export function brokenMails() {
  return {
    'base64-other-characters.mht': base64('aGVs*bG8g\nd29y bGQ=\n'),
    'base64-early-padding.mht': base64('aGVsbG8=\naGVsbG8=\n'),
    'base64-padding-first.mht': base64('=aGVsbG8='),
    'base64-no-padding.mht': base64('aGVsbG8gd29ybGQ'),
    'base64-url-alphabet.mht': base64('4LiB4LiC_-==\n'),
    'base64-is-text.mht': base64('--d\n'),
    'base64-one-word.mht': base64('hello'),
    'base64-cut.mht': base64(LONG.slice(0, 57)),
    'base64-cut-late.mht': base64(LONG.slice(0, 58)),
    'encoding-comment.mht': base64('aGVsbG8=', 'BASE64 (made by hand)'),
    'encoding-semicolon.mht': base64('aGVsbG8=', 'base64;'),
    'encoding-quoted.mht': base64('aGVsbG8=', '"base64"'),
    'encoding-second-word.mht': base64('a=3Db=\nc', 'quoted-printable x'),
    'from-line-last.mht': Buffer.from('MIME-Version: 1.0\nFrom me to you\n\nhello\n'),
    'from-line-inside.mht': headed('From me\nX: y', 'hello\n'),
    'from-line-before-message.mht': Buffer.from('MIME-Version: 1.0\nContent-Type: message/rfc822\nFrom me\n\nFrom you\n\nhello\n'),
    'from-line-in-part.mht': multi('--b\nX: y\nFrom me\n\none\n--b--\n'),
    'delivery-status.mht': headed('Content-Type: message/delivery-status', 'Reporting-MTA: dns; a\n\nnot a header\n\n\nStatus: 5.0.0\n'),
    'delivery-status-in-report.mht': multi('--b\n\nIt failed.\n--b\nContent-Type: message/delivery-status\n\nA: b\n\nrest\n\n--b--\n'),
  };
}

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS =
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" ' +
  `Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
const book = (sheet) =>
  zipBytes([
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', `<workbook ${SHEET_NS} xmlns:r="${OFFICE}"><sheets><sheet name="s" sheetId="1" r:id="r1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', RELS],
    ['xl/worksheets/sheet1.xml', sheet],
  ]);
const cell = (attrs, text) =>
  `<worksheet ${SHEET_NS}${attrs}><sheetData><row><c t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`;
/** A sheet that declares `label` and holds the bytes `hex`. */
const encoded = (label, hex) => {
  const [before, after] = `<?xml version="1.0" encoding="${label}"?>${cell('', '@')}`.split('@');
  return book(Buffer.concat([Buffer.from(before), Buffer.from(hex, 'hex'), Buffer.from(after)]));
};

/** `{name: bytes}`, every name an `.xlsx`. */
export function brokenSheets() {
  const out = {};
  const texts = {
    'euc-kr': { syllable: '8c63b9e6b0a2c7cf', euro: 'c7cfa2e6', lone: 'c7cf80' },
    'ks_c_5601-1987': { syllable: '8c63' },
    'euc-jp': { circled: 'ada1adea', ibm: 'f9a1fcfe', supplement: '8fb0a1', unassigned: 'a9a1' },
    gb2312: { euro: '80a3e3', 'four-bytes': '8130813084318437', unassigned: 'ff' },
    big5: { 'hong-kong': '8740a4a4', euro: 'a3e1', pair: '8862', unassigned: 'a4ff' },
    'big5-hkscs': { 'hong-kong': '8740a145', windows: 'a1c3' },
    shift_jis: { circled: '8740fa40', delete: '7f61', unassigned: 'fd' },
    'windows-874': { control: '81a1', unassigned: 'db' },
  };
  for (const [label, shapes] of Object.entries(texts)) {
    for (const [name, hex] of Object.entries(shapes)) out[`sheet-${label}-${name}.xlsx`] = encoded(label, hex);
  }
  const attrs = {
    'prefix-undeclared': 'xmlns:p=""',
    'prefix-undeclared-by-entity-text': 'xmlns:p="&#32;"',
    'prefix-xml-moved': 'xmlns:xml="u"',
    'prefix-xmlns': 'xmlns:xmlns="u"',
    'prefix-for-xml-name': 'xmlns:p="http://www.w3.org/XML/1998/namespace"',
    'prefix-twice': 'xmlns:p="u" xmlns:p="v"',
    'prefix-with-brace': 'xmlns:p="u}v"',
    'name-with-two-colons': 'xmlns:p="u" p:a:b="1"',
    'name-starts-with-digit': 'xmlns:p="u" p:1="1"',
  };
  for (const [name, attr] of Object.entries(attrs)) out[`sheet-${name}.xlsx`] = book(cell(` ${attr}`, 'one'));
  out['sheet-attributes-touch.xlsx'] = book(cell(' a="1"b="2"', 'one'));
  out['sheet-no-break-space-after.xlsx'] = book(`${cell('', 'one')}\u00a0`);
  out['sheet-end-tag-other-prefix.xlsx'] = book(cell(' xmlns:p="u" xmlns:q="u"', '<p:a></q:a>'));
  out['sheet-instruction-with-colon.xlsx'] = book(cell('', '<?a:b c?>one'));
  return out;
}

/** `{name: bytes}`: PDFs with more pages than are read, with a text on the first and without one. */
export function longPdfs() {
  const long = (first) => {
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Kids [${first}${'<</Type/Page>>'.repeat(20_500)}] >>`,
      '<< /Length 36 >>\nstream\nBT /F1 12 Tf 72 700 Td (first) Tj ET\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    const body = objects.map((object, i) => `${i + 1} 0 obj\n${object}\nendobj\n`).join('');
    return Buffer.from(`%PDF-1.7\n${body}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  };
  const page = '<</Type/Page/Contents 3 0 R/Resources<</Font<</F1 4 0 R>>>>>>';
  return { 'long.pdf': long(page), 'long-no-text.pdf': long('') };
}
