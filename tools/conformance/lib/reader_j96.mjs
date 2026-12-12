/**
 * J96-1 (#316 G8 prep): the reader shapes the `docread` suite did not compare, and the
 * divergences a differential of the hand-written `docread.py` against `docread.ts` found.
 *
 * Two sets of files, both built here from bytes spelled here (no real document is copied in):
 *
 *   - `agree`: shapes both runtimes answer alike today and no case compared — zip streams that
 *     end oddly, central directories that lie in new ways, relationship targets that need
 *     normalising, XML the hand-written parser and expat both have to refuse or accept, HTML
 *     the tokenizer port has to chunk the way `HTMLParser` does, plain text at the edges of
 *     the strict UTF-8 decode, MIME `charset` parameters spelled oddly. The suite folds them
 *     into its own `extra` map, so each one is compared by the generic loop (sniff, rows,
 *     omissions, refusal sentence) and nothing here re-states that loop.
 *   - `unruled`: the sides differ today. Each one becomes a `ruling: UNRULED DIVERGENCE
 *     (J96-1)` case (required to differ: STALE the day they agree) and a literal per side
 *     (`reader_j96.pins.json`), so a change on either side is red even while the two still
 *     differ. Not ruled in docs/porting.md and not fixed: the owner rules each one. They go
 *     through the reference's `summaries` route (rows by digest), because one of them renders
 *     a 10,000,000-byte row on the port.
 *   - `ruled` (J98-2): a shape of `unruled` the owner RULED on 2026-12-10 (`G8_RULINGS` below;
 *     docs/porting.md, *G8 as it stands*), now answered alike: compared side to side (the full
 *     answer, no `ruling:`) and held to ONE literal (`pin` in `reader_j96.pins.json`) on each
 *     side, so the ruled answer cannot move on either runtime, or on both at once.
 *
 * `BANTAMKIT_J96_RECORD=<file>` makes the suite write the observed per-side answers as a pins
 * file instead of comparing them (the J95 `--j95b-record` idea, as an environment variable
 * because this suite takes no runner option).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const PINS = join(HERE, 'reader_j96.pins.json');
export const UNRULED_J96 = 'UNRULED DIVERGENCE (J96-1): not ruled in docs/porting.md and not fixed; ';
export const UNRULED_J96P = 'UNRULED DIVERGENCE (J96-P): not ruled in docs/porting.md and not fixed; ';
export const UNRULED_J103 = 'UNRULED DIVERGENCE (J103-A4): reported by J98-2, pinned nowhere until J103-A4; ';
export const UNRULED_J103AY = 'UNRULED DIVERGENCE (J103-AY): job E2, the table residue of the labels J103-AY routed; ';

/**
 * The owner's rulings of 2026-12-10 on the shapes below (G8; landed in J98-2): the row id and
 * the side whose answer both runtimes now give ("neither": one new answer on both). A file named
 * here leaves `unruled` for `ruled`.
 */
export const G8_RULINGS = {
  'j96-local-name-differs.xlsx': { id: 'DZ1', side: 'Python' },
  'j96-name-holds-a-nul.xlsx': { id: 'DZ2', side: 'Python' },
  'j96-name-utf8-flag-invalid-bytes.xlsx': { id: 'DZ3', side: 'neither (one reader error)' },
  'j96-rel-target-trailing-slash.xlsx': { id: 'DZ4', side: 'Python' },
  'j96-entity-amplification-sheet.xlsx': { id: 'DX1', side: 'Python' },
  'j96-entity-amplification-shared-strings.xlsx': { id: 'DX1', side: 'Python' },
  'j96-element-nesting-20000.xlsx': { id: 'DX2', side: 'Python' },
  'j96-comment-holds-double-dash.xlsx': { id: 'DX3', side: 'Python' },
  'j96-pi-target-XML.xlsx': { id: 'DX4', side: 'Python' },
  'j96-xml-decl-shift_jis.xlsx': { id: 'DX5', side: 'Node' },
  'j96-xml-decl-utf-7.xlsx': { id: 'DX5', side: 'Node' },
  // Landed in J103-A4 (J102-A U1); their tables' residue is `j103-xml-decl-*-residue.xlsx`, job E.
  'j96-xml-decl-euc-jp.xlsx': { id: 'DX5', side: 'Node' },
  'j96-xml-decl-gbk.xlsx': { id: 'DX5', side: 'Node' },
  'j96-xml-decl-big5.xlsx': { id: 'DX5', side: 'Node' },
  'j96-xml-decl-windows-874.xlsx': { id: 'DX6', side: 'Node' },
  'j96-xml-decl-version-2.0.xlsx': { id: 'DX7', side: 'Python' },
  'j96-charset-unicode-escape-lone-surrogate.mht': { id: 'DC3', side: 'Node (UTF-8)' },
  'j96-charset-backslash-escape.mht': { id: 'DC6', side: 'Python' },
  'j96-charset-trailing-comment.mht': { id: 'DC6', side: 'Python' },
  'j96-charset-single-quotes.mht': { id: 'DC6', side: 'Python' },
  'j96-charset-doubled-quotes.mht': { id: 'DC6', side: 'Python' },
  'j96p-rels-of-dot-segment-member-normalised.xlsx': { id: '.rels', side: 'Node' },
  'j96p-rels-of-dot-segment-member-as-written.xlsx': { id: '.rels', side: 'Node' },
};

/**
 * J103-AY (#316, J103-AR M3): one answer for every declared encoding, on driver decisions the owner
 * may overturn (`side`): the GB18030 and EUC-KR labels are read as the port reads them (G8 DX5's
 * routing, extended); UTF-8 under any of CPython's names is UTF-8; a byte map pyexpat accepts is
 * read through CPython's map; every other name, an optional part's included, is one refusal.
 */
export const J103AY_RULINGS = {
  'j103ay-xml-decl-gb18030.xlsx': { id: 'M3', side: 'Node (DX5 routing)', by: 'J103-AY' },
  'j103ay-xml-decl-euc-kr.xlsx': { id: 'M3', side: 'Node (DX5 routing)', by: 'J103-AY' },
  'j103ay-xml-decl-ks_c_5601-1987.xlsx': { id: 'M3', side: 'Node (DX5 routing)', by: 'J103-AY' },
  'j103ay-xml-decl-utf8-label.xlsx': { id: 'M3', side: 'Node (UTF-8)', by: 'J103-AY' },
  'j103ay-xml-decl-u8-label.xlsx': { id: 'M3', side: 'neither (UTF-8)', by: 'J103-AY' },
  'j103ay-xml-decl-mac-roman.xlsx': { id: 'M3', side: 'Python', by: 'J103-AY' },
  'j103ay-xml-decl-koi8-r.xlsx': { id: 'M3', side: 'Python', by: 'J103-AY' },
  'j103ay-xml-decl-cp932.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-utf-32.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-utf-7.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-iso-2022-jp.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-hz.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-cp037.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-x-made-up.xlsx': { id: 'M3', side: 'neither (one reader refusal)', by: 'J103-AY' },
  'j103ay-xml-decl-x-cp1252.xlsx': { id: 'M3', side: 'Python', by: 'J103-AY' },
  'j103ay-xml-styles-unknown-encoding.xlsx': { id: 'M3', side: 'neither (an optional part)', by: 'J103-AY' },
};

/** The J103-AY shapes: `J103AY_RULINGS`' files and the residue its routing leaves (job E2). */
function shapesJ103AY() {
  const enc = (label, bytes = []) => {
    const [pre, post] = `<?xml version="1.0" encoding="${label}"?>${sheet(cellRow('@'))}`.split('@');
    return rawZip(book({}, Buffer.concat([Buffer.from(pre, 'latin1'), Buffer.from(bytes), Buffer.from(post, 'latin1')])));
  };
  const ascii = [0x61, 0x62, 0x63];
  return {
    'xml-decl-gb18030.xlsx': { bytes: enc('GB18030', [0xd6, 0xd0, 0xce, 0xc4]), why: 'GB18030 `中文`: pyexpat raised `ValueError: multi-byte encodings are not supported` out of `extract`; the port read it. Both read it now (`gb18030` before expat on the Python half).' },
    'xml-decl-euc-kr.xlsx': { bytes: enc('EUC-KR', [0xc7, 0xcf, 0xb3, 0xaa]), why: 'EUC-KR `하나`: pyexpat raised the multi-byte `ValueError`; the port read it. Both read it now (`euc_kr` on the Python half).' },
    'xml-decl-ks_c_5601-1987.xlsx': { bytes: enc('ks_c_5601-1987', [0xc7, 0xcf, 0xb3, 0xaa]), why: 'the WHATWG EUC-KR label spelled with underscores: pyexpat raised the multi-byte `ValueError`; the port raised `LookupError` (its `TextDecoder` was handed `ks-c-5601-1987`). Both read `하나` now.' },
    'xml-decl-utf8-label.xlsx': { bytes: enc('utf8', [0xc3, 0xa9]), why: '`utf8` over `é`: pyexpat\'s handler read `utf8` one byte at a time (ASCII only) and refused the sheet as not well-formed; the port read `é`. Both read `é` now.' },
    'xml-decl-u8-label.xlsx': { bytes: enc('u8', [0xc3, 0xa9]), why: 'CPython\'s `u8` alias of UTF-8 over `é`: pyexpat refused it as not well-formed (ASCII only); the port raised `LookupError`. Both read `é` now.' },
    'xml-decl-mac-roman.xlsx': { bytes: enc('mac-roman', [0x8e]), why: '`mac-roman` (CPython\'s `mac_roman`): pyexpat read `é`; the port raised `LookupError` (no such WHATWG label). Both read `é` through CPython\'s map now.' },
    'xml-decl-koi8-r.xlsx': { bytes: enc('koi8-r', [0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]), why: '`koi8-r` `Привет`: both read it before and now, the port through CPython\'s map rather than its `TextDecoder`.' },
    'xml-decl-cp932.xlsx': { bytes: enc('cp932', [0x93, 0xfa, 0x96, 0x7b]), why: '`cp932`, a CPython name for a multi-byte codec no WHATWG label names: pyexpat raised the multi-byte `ValueError`, the port `LookupError`. One refusal on both now.' },
    'xml-decl-utf-32.xlsx': { bytes: enc('UTF-32', ascii), why: 'UTF-32: pyexpat raised the multi-byte `ValueError`, the port `LookupError`. One refusal on both now.' },
    'xml-decl-utf-7.xlsx': { bytes: enc('UTF-7', ascii), why: 'UTF-7 (G8 DX5 made it one `LookupError` on both, J98-2): one refusal on both now, in the reader\'s words.' },
    'xml-decl-iso-2022-jp.xlsx': { bytes: enc('ISO-2022-JP', ascii), why: 'ISO-2022-JP, a stateful codec: pyexpat read its one-call map of the 256 bytes (ASCII here, garbage past an escape); the port read it through `TextDecoder`. One refusal on both now (no byte map describes a stateful codec).' },
    'xml-decl-hz.xlsx': { bytes: enc('hz', ascii), why: '`hz`, a stateful codec: pyexpat read its one-call map; the port raised `LookupError`. One refusal on both now.' },
    'xml-decl-cp037.xlsx': { bytes: enc('cp037', ascii), why: 'EBCDIC `cp037`: expat refuses the map (`unknown encoding`, a not-well-formed refusal); the port raised `LookupError`. One encoding refusal on both now.' },
    'xml-decl-x-made-up.xlsx': { bytes: enc('x-made-up', ascii), why: 'a name no codec answers to: `LookupError` escaped `extract` on both. One refusal on both now.' },
    'xml-decl-x-cp1252.xlsx': { bytes: enc('x-cp1252', ascii), why: 'a WHATWG-only label CPython 3.12 does not know: pyexpat raised `LookupError`; the port read it as windows-1252. One refusal on both now.' },
    'xml-styles-unknown-encoding.xlsx': {
      bytes: rawZip([...book(), member('xl/styles.xml', '<?xml version="1.0" encoding="x-made-up"?><styleSheet/>')]),
      why: 'an optional `xl/styles.xml` declaring a name no codec answers to: `LookupError` escaped `extract` on both. Both read the sheet now and lose only the date formats, as for a broken styles part.',
    },
    'xml-decl-gb18030-residue.xlsx': {
      bytes: enc('GB18030', [0xd6, 0xd0, 0xce, 0xc4, 0xa6, 0xd9]),
      why: 'M3 residue, job E2: a GB18030 sheet holding 0xA6 0xD9 after `中文`: CPython\'s `gb18030` (2005) reads U+E78D, Node\'s TextDecoder (GB18030-2022) U+FE10 (the 229 sequences of the GBK residue).',
    },
    'xml-decl-euc-kr-residue.xlsx': {
      bytes: enc('EUC-KR', [0xc7, 0xcf, 0xb3, 0xaa, 0xa2, 0xe6]),
      why: 'M3 residue, job E2: an EUC-KR sheet holding 0xA2 0xE6 after `하나`: CPython\'s `euc_kr` reads it, Node\'s TextDecoder refuses it. Over every one- and two-byte sequence the two read 8,831 of 66,048 apart (8,829 Node reading where `euc_kr` refuses, 0x80 among them; 2 the other way).',
    },
  };
}

/**
 * J103-A4: J98-2's five unpinned differences (J102-A U6), pinned UNRULED by `unruledShapesJ103`
 * and moved here as each lands, on the planner's directions the owner accepted (ruling Q10,
 * RULINGS-2026-12-11): the row and the side both runtimes now give. A file named here leaves
 * `unruled` for `ruled`, as a `G8_RULINGS` file does.
 */
export const J103_RULINGS = {
  'j103-mime-type-encoded-word.mht': { id: 'U6 (a)', side: 'Python', by: 'J102-A' },
  'j103-mime-type-8bit-bytes.mht': { id: 'U6 (a)', side: 'Python', by: 'J102-A' },
  'j103-mime-boundary-comment.mht': { id: 'U6 (b)', side: 'Python', by: 'J102-A' },
  'j103-mime-boundary-rfc2231.mht': { id: 'U6 (b)', side: 'Python', by: 'J102-A' },
  'j103-mime-multipart-empty-rfc2231-value.mht': { id: 'U6 (c)', side: 'neither (one reader error)', by: 'J102-A' },
  'j103-mime-param-name-ends-star.mht': { id: 'U6 (c)', side: 'neither (one reader error)', by: 'J102-A' },
  'j103-rels-of-double-slash-member.xlsx': { id: 'U6 (d)', side: 'Node', by: 'J102-A' },
  'j103-rels-of-trailing-slash-member.xlsx': { id: 'U6 (d)', side: 'Node', by: 'J102-A' },
  'j103-xml-entity-chunk-latin1.xlsx': { id: 'U6 (e)', side: 'Python', by: 'J102-A' },
  'j103-xml-entity-chunk-utf16.xlsx': { id: 'U6 (e)', side: 'Python', by: 'J102-A' },
};

// ------------------------------------------------------------------ a raw zip writer
//
// `docread-fixtures.mjs`'s `zipBytes` always writes the same name in the local and the central
// header and always sets the UTF-8 flag; three of the shapes below need those to differ.

const crc = (b) => (typeof zlibCrc32 === 'function' ? zlibCrc32(b) : crc32js(b));
function crc32js(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}
const asBuf = (x) => (Buffer.isBuffer(x) ? x : Buffer.from(x, 'utf8'));

/**
 * One member: `name` (Buffer or str), its plain `data`, and overrides — `raw` (the stored
 * bytes), `method`, `crc`, `usize`, `flags`, `lname` (the LOCAL header's name), `offset` (point
 * the central entry at an earlier member's local header).
 */
function member(name, data, over = {}) {
  const plain = asBuf(data);
  const method = over.method ?? 8;
  const raw = over.raw ?? (method === 8 ? deflateRawSync(plain) : plain);
  return {
    cname: asBuf(name),
    lname: over.lname === undefined ? asBuf(name) : asBuf(over.lname),
    method,
    crc: over.crc ?? crc(plain),
    csize: raw.length,
    usize: over.usize ?? plain.length,
    raw,
    flags: over.flags ?? 0,
    offset: over.offset,
  };
}

function rawZip(members, comment = Buffer.alloc(0)) {
  const out = [];
  const central = [];
  let at = 0;
  const offsets = [];
  for (const m of members) {
    if (m.offset !== undefined) {
      offsets.push(offsets[m.offset]);
      continue;
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(m.flags, 6);
    local.writeUInt16LE(m.method, 8);
    local.writeUInt32LE(m.crc, 14);
    local.writeUInt32LE(m.csize, 18);
    local.writeUInt32LE(m.usize, 22);
    local.writeUInt16LE(m.lname.length, 26);
    offsets.push(at);
    out.push(local, m.lname, m.raw);
    at += 30 + m.lname.length + m.raw.length;
  }
  members.forEach((m, i) => {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(m.flags, 8);
    c.writeUInt16LE(m.method, 10);
    c.writeUInt32LE(m.crc, 16);
    c.writeUInt32LE(m.csize, 20);
    c.writeUInt32LE(m.usize, 24);
    c.writeUInt16LE(m.cname.length, 28);
    c.writeUInt32LE(offsets[i], 42);
    central.push(c, m.cname);
  });
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(members.length, 8);
  eocd.writeUInt16LE(members.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(at, 16);
  eocd.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...out, cd, eocd, comment]);
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RNS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const CT = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
const WB = `<workbook ${NS} ${RNS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const wbRels = (target) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target}"/></Relationships>`;
const SH = 'xl/worksheets/sheet1.xml';
const cellRow = (t) => `<row r="1"><c r="A1" t="inlineStr"><is><t>${t}</t></is></c></row>`;
const sheet = (rows, pre = '') => `${pre}<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`;
const SHEET = Buffer.from(sheet(cellRow('hello')), 'utf8');
/** The four members of a one-sheet workbook, the sheet's overrides in `over`. */
const book = (over = {}, sheetBytes = SHEET, target = 'worksheets/sheet1.xml') => [
  member('[Content_Types].xml', CT),
  member('xl/workbook.xml', WB),
  member('xl/_rels/workbook.xml.rels', wbRels(target)),
  member(over.cname ?? SH, sheetBytes, over),
];
/** A one-sheet workbook whose sheet XML is `xml` (bytes or str), deflated. */
const xmlBook = (xml, shared = null) =>
  rawZip([...book({}, asBuf(xml)), ...(shared === null ? [] : [member('xl/sharedStrings.xml', shared)])]);

/** A `^N` entity chain: `a` is ten `a`s and each next letter is ten of the one before. */
const laughs = (depth) =>
  '<!DOCTYPE worksheet [<!ENTITY a "aaaaaaaaaa">' +
  Array.from({ length: depth }, (_, i) => `<!ENTITY ${String.fromCharCode(98 + i)} "${`&${String.fromCharCode(97 + i)};`.repeat(10)}">`).join('') +
  ']>';
const mime = (params, body, cte = 'quoted-printable', type = 'text/plain') =>
  Buffer.from(`MIME-Version: 1.0\nContent-Type: ${type}; ${params}\nContent-Transfer-Encoding: ${cte}\n\n${body}\n`, 'latin1');
const latin = (s) => Buffer.from(s, 'latin1');

// ------------------------------------------------------------------------ the shapes

/** The XML shapes both readers answer alike (`agree`), as sheet XML. */
function xmlShapes() {
  const s = (rows, pre) => sheet(rows, pre);
  return {
    'attr-tab-newline': s('<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c><c r="\tB\n1" t="inlineStr"><is><t>y</t></is></c></row>'),
    'attr-charref-tab': s('<row r="1"><c r="A&#9;1" t="inlineStr"><is><t>y</t></is></c></row>'),
    'crlf-text': s(cellRow('a\r\nb\rc\nd')),
    'charref-cr': s(cellRow('a&#13;b&#xD;&#10;c')),
    'nul-charref': s(cellRow('a&#0;b')),
    'control-char': s(cellRow('a\x01b')),
    'fffe-char': s(cellRow('a￾b')),
    'astral': s(cellRow('a\u{1F600}b&#x1F601;')),
    'lone-surrogate-ref': s(cellRow('a&#xD800;b')),
    'cdata': s(cellRow('<![CDATA[<b>&amp;</b>]]>')),
    'cdata-split': s(cellRow('x<![CDATA[]]>y<![CDATA[z]]>')),
    'comment-in-text': s(cellRow('a<!-- c -->b')),
    'pi-in-text': s(cellRow('a<?p x?>b')),
    'unbound-prefix': s('<row r="1"><x:c r="A1"/></row>'),
    'dup-attr': s('<row r="1" r="2"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row>'),
    'dup-attr-ns': `<worksheet ${NS} xmlns:a="u" xmlns:b="u"><sheetData><row a:x="1" b:x="2" r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>`,
    'entity-in-attr-lt': s('<row r="1"><c r="A1" t="inlineStr"><is><t a="&e;">x</t></is></c></row>', '<!DOCTYPE worksheet [<!ENTITY e "a&lt;b">]>'),
    'entity-markup': s('<row r="1"><c r="A1" t="inlineStr"><is>&e;</is></c></row>', '<!DOCTYPE worksheet [<!ENTITY e "<t>inner</t>">]>'),
    'external-entity': s(cellRow('&e;'), '<!DOCTYPE worksheet [<!ENTITY e SYSTEM "file:///etc/passwd">]>'),
    'param-entity': s(cellRow('y'), '<!DOCTYPE worksheet [<!ENTITY % p "x"> %p;]>'),
    'undefined-entity': s(cellRow('&nbsp;')),
    'predefined-entities': s(cellRow('&amp;&lt;&gt;&quot;&apos;')),
    'bare-amp': s(cellRow('a & b')),
    'gt-in-attr': s('<row r="1"><c r="A1" t="inlineStr" x="a>b"><is><t>x</t></is></c></row>'),
    'lt-in-attr': s('<row r="1"><c r="A1" t="inlineStr" x="a<b"><is><t>x</t></is></c></row>'),
    'trailing-junk': `${s(cellRow('x'))}junk`,
    'trailing-element': `${s(cellRow('x'))}<x/>`,
    'trailing-ws-comment-pi': `${s(cellRow('x'))} \n<!-- c -->\n<?pi?>`,
    'mismatched-tag': s('<row r="1"><c r="A1" t="inlineStr"><is><t>x</is></t></c></row>'),
    'unclosed': s(cellRow('x')).slice(0, -12),
    'many-attrs': s(`<row r="1" ${Array.from({ length: 3000 }, (_, i) => `a${i}="${i}"`).join(' ')}><c r="A1" t="inlineStr"><is><t>x</t></is></c></row>`),
    'colon-name': s('<row r="1"><c r="A1" t="inlineStr" a:b:c="1"><is><t>x</t></is></c></row>'),
    'xmlns-empty-default': `<worksheet ${NS}><sheetData><row r="1" xmlns=""><c r="A1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>`,
    'xml-space-prefix': s('<row r="1" xml:space="preserve"><c r="A1" t="inlineStr"><is><t xml:space="preserve">  x  </t></is></c></row>'),
    'nonascii-attr-name': s('<row r="1"><c r="A1" t="inlineStr" ไทย="1"><is><t>x</t></is></c></row>'),
    'name-starts-digit': s('<row r="1"><1c r="A1"/></row>'),
    'whitespace-in-endtag': s('<row r="1"><c r="A1" t="inlineStr"><is><t>x</t ></is></c ></row>'),
    'doctype-after-root': `${s(cellRow('x'))}<!DOCTYPE x>`,
    'two-doctypes': `<!DOCTYPE a><!DOCTYPE b>${s(cellRow('x'))}`,
    'pi-xml-stylesheet': `<?xml-stylesheet href='a'?>${s(cellRow('x'))}`,
    'xml-decl-single-quotes': `<?xml version='1.0' encoding='utf-8' standalone='yes'?>${s(cellRow('x'))}`,
    'xml-decl-late': ` <?xml version='1.0'?>${s(cellRow('x'))}`,
    'xml-decl-bogus-encoding': `<?xml version="1.0" encoding="bogus-enc"?>${s(cellRow('x'))}`,
    'u2028-in-text': s(cellRow('a b\u0085c')),
    'laughs-3': s(cellRow('&d;'), laughs(8)),
    'deep-nesting-1000': s(cellRow('x')).replace('<sheetData>', `<sheetData>${'<d>'.repeat(1000)}`).replace('</sheetData>', `${'</d>'.repeat(1000)}</sheetData>`),
  };
}

/** XML shapes whose BYTES are not UTF-8 text, built from a codec. */
function xmlEncodedShapes() {
  const decl = (enc, body) => `<?xml version="1.0" encoding="${enc}"?>${sheet(cellRow(body))}`;
  return {
    'xml-decl-latin1': latin(decl('ISO-8859-1', 'caf\xe9')),
    'xml-decl-cp1252-undefined-byte': Buffer.from(latin(decl('windows-1252', 'a')).toString('latin1').replace('>a<', '>\x81<'), 'latin1'),
    'xml-decl-utf16-nobom': Buffer.from(decl('UTF-16', 'x'), 'utf16le'),
    'xml-decl-utf16-bom': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(decl('UTF-16', 'x'), 'utf16le')]),
    'xml-utf16be-bom': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(sheet(cellRow('x')), 'utf16le').swap16()]),
    'xml-bom-then-latin1-decl': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), latin(decl('ISO-8859-1', 'caf\xe9'))]),
    'xml-utf8-invalid': Buffer.from(sheet(cellRow('caf\x00')).replace('caf\x00', 'café'), 'latin1'),
    'xml-utf8-overlong': Buffer.concat([Buffer.from(sheet(cellRow('@@')).split('@@')[0]), Buffer.from([0xc0, 0xaf]), Buffer.from(sheet(cellRow('@@')).split('@@')[1])]),
    'xml-utf8-cesu': Buffer.concat([Buffer.from(sheet(cellRow('@@')).split('@@')[0]), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from(sheet(cellRow('@@')).split('@@')[1])]),
    'xml-empty': Buffer.alloc(0),
    'xml-only-bom': Buffer.from([0xef, 0xbb, 0xbf]),
    'xml-whitespace-only': Buffer.from('  \n'),
  };
}

/** HTML both readers chunk alike: the `HTMLParser` states the port copies, at their edges. */
function htmlShapes() {
  const H = '<html><body>';
  return {
    'script-unclosed': `${H}<p>a</p><script>var x = '<p>b</p>';`,
    'script-endtag-space': `${H}<p>a</p><script>x</script >y</p><p>z</p>`,
    'script-endtag-attr': `${H}<script>x</script foo>y<p>z</p>`,
    'script-nested-comment': `${H}<script><!-- <script> </script> --></script><p>after</p>`,
    'script-upper': `${H}<SCRIPT>x</SCRIPT><p>after</p>`,
    'style-lt': `${H}<style>a<b{}</style><p>after</p>`,
    'title-rcdata': '<html><head><title>a &amp; <b>b</b></title></head><body><p>x</p>',
    'textarea-rcdata': `${H}<textarea>a &lt; <p>b</p></textarea><p>after</p>`,
    'plaintext': `${H}<p>a</p><plaintext><p>b</p></plaintext>c`,
    'xmp': `${H}<xmp><p>a &amp;</p></xmp><p>b</p>`,
    'iframe': `${H}<iframe><p>a</p></iframe><p>b</p>`,
    'noscript': `${H}<noscript><p>a</p></noscript><p>b</p>`,
    'template': `${H}<template><p>a</p></template><p>b</p>`,
    // CPython 3.13 and 3.14 changed `HTMLParser`'s abrupt comment (`<!-->`): measured by J96-1,
    // their hand-written reader answered 3 rows here where 3.12.13 and the port answer 2. G8 DH1
    // (J98-2) vendors 3.12.13's parser on every Python, so a `--python <3.13 / 3.14 venv>` run
    // agrees; it went red on this file before, which was the point.
    'comment-abrupt': `${H}<p>a</p><!--><p>b</p><!---><p>c</p>`,
    'comment-bang-close': `${H}<p>a</p><!-- x --!><p>b</p>`,
    'comment-unclosed': `${H}<p>a</p><!-- x <p>b</p>`,
    'comment-dashes': `${H}<p>a</p><!-- x -- y ---><p>b</p>`,
    'bogus-comment-endtag': `${H}<p>a</p></ x><p>b</p></>c`,
    'bogus-comment-qmark': `${H}<p>a</p><?php echo 1 ?><p>b</p>`,
    'cdata-section': `${H}<p>a<![CDATA[x<y]]>b</p>`,
    'cdata-unclosed': `${H}<p>a<![CDATA[x<y</p>`,
    'decl-doctype-late': `${H}<p>a</p><!DOCTYPE html><p>b</p>`,
    'decl-bogus': `${H}<p>a</p><!foo><p>b</p><!>c`,
    'charref-out-of-range': `${H}<p>&#x110000;&#1114112;&#0;&#128;&#x80;&#x9F;&#xD800;&#xFFFE;</p>`,
    'charref-no-semicolon': `${H}<p>&#65&#x42 &#x43x</p>`,
    'entity-no-semicolon': `${H}<p>&amp &ampx &notit; &notin; &copy2 &AMP</p>`,
    'entity-in-attr': `${H}<p title="&amp &notit;">x</p><a href="?a=1&copy=2">y</a>`,
    'entity-unknown': `${H}<p>&bogus; &#xZZ; & ; &#; &#x;</p>`,
    'entity-long-prefix': `${H}<p>&CounterClockwiseContourIntegralx;</p>`,
    'lt-alone': `${H}<p>a < b <3 <> <= </p>`,
    'lt-at-eof': `${H}<p>a</p><`,
    'lt-slash-at-eof': `${H}<p>a</p></`,
    'amp-at-eof': `${H}<p>a &`,
    'amp-hash-at-eof': `${H}<p>a &#`,
    'amp-name-at-eof': `${H}<p>a &am`,
    'tag-unclosed-attr': `${H}<p class="x>a</p><p>b</p>`,
    'tag-unclosed-at-eof': `${H}<p>a</p><div class`,
    'attr-unquoted-gt': `${H}<p a=b>c>d</p>`,
    'tag-slash-attrs': `${H}<p/a/b/>x</p><br/><br />y`,
    'upper-block-tags': `${H}<P>a<BR>b<DIV>c</DIV></P>`,
    'td-th': `${H}<table><tr><td>a</td><td>b</td><th>c</th></tr><tr><td></td><td>e</td></tr></table>`,
    'nested-tables': `${H}<table><tr><td><table><tr><td>a</td></tr></table></td><td>b</td></tr></table>`,
    'pre-whitespace': `${H}<pre>  a\n\n   b\t c  </pre>`,
    'unicode-spaces': `${H}<p>a  b c　d​e</p>`,
    'crlf': `${H}<p>a\r\nb\rc</p>`,
    'nul': `${H}<p>a\x00b</p>`,
    'controls': `${H}<p>a\x0bb\x0cc\x1cd\x85e f</p>`,
    'astral': `${H}<p>a\u{1F600}b &#x1F601; &#128512;</p>`,
    'surrogate-pair-refs': `${H}<p>&#xD83D;&#xDE00;</p>`,
    'bom': `﻿${H}<p>a</p>`,
    'huge-attr': `${H}<p title='${'x'.repeat(200000)}'>a</p>`,
    'many-tags': `${H}${'<p>a</p>'.repeat(20000)}`,
    'deep-divs': `${H}${'<div>'.repeat(20000)}x${'</div>'.repeat(20000)}`,
    'unicode-tag-name': `${H}<ไทย>a</ไทย><p>b</p>`,
    'endtag-in-attr': `${H}<p onclick="</script>">a</p>`,
    'stray-end-tags': `${H}</p></div></body>a</html>b`,
  };
}

/** Plain text at the edges of the strict UTF-8 decode, and file names that are not ASCII. */
function textShapes() {
  return {
    'utf8-bom.txt': Buffer.from('﻿hello\n', 'utf8'),
    'utf16le-bom.txt': Buffer.from('﻿hello\n', 'utf16le'),
    'utf16be-bom.txt': Buffer.from('﻿hello\n', 'utf16le').swap16(),
    'cesu-surrogate.txt': latin('a\xed\xa0\x80b\n'),
    'overlong.txt': latin('a\xc0\xafb\n'),
    'nul-mid.txt': latin('abc\x00def\n'),
    'controls.txt': latin('a\x01b\x7fc\n'),
    'ansi-escape.txt': latin('a\x1b[31mred\x1b[0m\n'),
    'mixed-newlines.txt': latin('a\r\nb\rc\nd'),
    'unicode-newlines.txt': Buffer.from('a b c\u0085d\x1ce\n', 'utf8'),
    'ff-vt.txt': latin('a\x0cb\x0bc\n'),
    'cut-utf8-tail.txt': Buffer.from('abcไ', 'utf8').subarray(0, -1),
    'cut-utf8-at-4096.txt': Buffer.concat([Buffer.alloc(4095, 0x61), Buffer.from('ไ', 'utf8')]),
    'invalid-at-5000.txt': Buffer.concat([Buffer.alloc(5000, 0x61), Buffer.from([0xff])]),
    'only-whitespace.txt': latin(' \n\t\n'),
    'long-line.txt': Buffer.alloc(100000, 0x78),
    'astral.txt': Buffer.from('ab\u{1F600}cd\nไทยภาษา\n\u{1F600}\u{1F600}\u{1F600}\nx\n', 'utf8'),
    'mime-looking.txt': latin('From: x\nSubject: y\n\nbody\n'),
    'html-looking.txt': latin('<!doctype html><p>x</p>'),
    'café.txt': latin('nfc name\n'),
    'café-nfd.txt': latin('nfd name\n'),
    'ไทย.txt': latin('thai name\n'),
    '日本語.md': latin('cjk name\n'),
    'emoji\u{1F600}.txt': latin('astral name\n'),
    ' lead-space.txt': latin('leading space\n'),
    'trail-dot.txt.': latin('trailing dot\n'),
    'noext': latin('no suffix\n'),
    '.hidden': latin('dot file\n'),
    'a b.TXT': latin('upper suffix\n'),
    'UPPER.XLSX': latin('a text file named like a workbook\n'),
    'back\\slash.txt': latin('a backslash in the name\n'),
    'new\nline.txt': latin('a newline in the name\n'),
    'tab\tname.txt': latin('a tab in the name\n'),
  };
}

/** Zip shapes both readers answer alike. */
/**
 * J98-2: the edges of the zip rulings (G8 DZ1-DZ3), both runtimes answering alike since. The
 * local-header check decodes the LOCAL name strictly under its flag bit 11 (a `UnicodeDecodeError`
 * escapes on both, as CPython's `ZipFile.open` lets it), runs before the encrypted check, and
 * compares against the central name BEFORE its NUL cut, so a sheet whose name holds a NUL in
 * both headers is listed cut and read.
 */
function j98ZipShapes() {
  return {
    'zip-local-name-not-utf8.xlsx': rawZip(book({ lname: latin('xl/worksheets/sheet\xff.xml'), flags: 0x800 })),
    'zip-local-name-differs-encrypted.xlsx': rawZip(book({ lname: 'xl/worksheets/OTHER.xml', flags: 0x1 })),
    'zip-local-name-differs-in-case.xlsx': rawZip(book({ lname: 'xl/worksheets/SHEET1.xml' })),
    'zip-sheet-name-holds-a-nul.xlsx': rawZip(book({ cname: latin(`${SH}\x00junk`), lname: latin(`${SH}\x00junk`) })),
    'zip-sheet-name-nul-local-differs.xlsx': rawZip(book({ cname: latin(`${SH}\x00junk`), lname: latin(`${SH}\x00JUNK`) })),
    'zip-media-name-not-utf8-flagged.xlsx': rawZip([...book(), member(latin('xl/media/\xc3.png'), 'x', { flags: 0x800 })]),
  };
}

/**
 * J98-2: the edges of the XML rulings (G8 DX1-DX7), both runtimes answering alike since: expat's
 * comment, reserved-target and version rules where the J96 shapes did not reach (a comment ending
 * `--->`, `<?xml?>` inside the internal subset, versions `""` / `1` / `1:0`), the amplification
 * guard at 10^9 characters and through an attribute, deep nesting inside a cell, and the
 * Shift_JIS / windows-874 / UTF-7 decoders on the bytes where ICU's tables and CPython's codecs
 * part (0x7F and 0x80 in Shift_JIS, the C1 bytes of windows-874, the `ms932` and `utf7` labels).
 */
function j98XmlShapes() {
  const cell = (t) => sheet(cellRow(t));
  const decl = (enc, body) =>
    Buffer.concat([latin(`<?xml version="1.0" encoding="${enc}"?><worksheet ${NS}><sheetData>${cellRow('').split('<t></t>')[0]}<t>`), body, latin(`</t>${cellRow('').split('<t></t>')[1]}</sheetData></worksheet>`)]);
  const deep = (n) => `${'<d>'.repeat(n)}${'</d>'.repeat(n)}`;
  return {
    'xml-comment-ends-three-dashes.xlsx': xmlBook(`<!-- c --->${cell('x')}`),
    'xml-comment-double-dash-in-shared-strings.xlsx': xmlBook(sheet('<row r="1"><c r="A1" t="s"><v>0</v></c></row>'), `<sst ${NS}><si><t>a</t><!-- a -- b --></si></sst>`),
    'xml-comment-empty.xlsx': xmlBook(`<!---->${cell('x')}`),
    'xml-pi-xml-in-internal-subset.xlsx': xmlBook(`<!DOCTYPE worksheet [<?xml x?>]>${cell('x')}`),
    'xml-pi-target-xml-stylesheet.xlsx': xmlBook(`<?xml-stylesheet href="a.css"?>${cell('x')}`),
    'xml-pi-target-Xml-at-start.xlsx': xmlBook(`<?Xml version="1.0"?>${cell('x')}`),
    'xml-decl-version-empty.xlsx': xmlBook(`<?xml version=""?>${cell('x')}`),
    'xml-decl-version-1.xlsx': xmlBook(`<?xml version='1' encoding='utf-8'?>${cell('x')}`),
    'xml-decl-version-colon.xlsx': xmlBook(`<?xml version="1:0"?>${cell('x')}`),
    'xml-entity-amplification-1e9.xlsx': xmlBook(sheet(cellRow('&i;'), laughs(8))),
    'xml-entity-amplification-attribute.xlsx': xmlBook(sheet('<row r="1"><c r="A1" s="&g;" t="inlineStr"><is><t>x</t></is></c></row>', laughs(6))),
    'xml-entity-chain-under-the-threshold.xlsx': xmlBook(sheet(cellRow('&e;'), laughs(4))),
    'xml-nesting-100000-in-a-cell.xlsx': xmlBook(sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>x</t>${deep(100000)}</is></c></row>`)),
    'xml-decl-ms932.xlsx': xmlBook(decl('MS932', Buffer.from([0x93, 0xfa, 0x96, 0x7b]))),
    'xml-decl-shift_jis-byte-7f.xlsx': xmlBook(decl('Shift_JIS', Buffer.from([0x61, 0x7f]))),
    'xml-decl-shift_jis-byte-1c.xlsx': xmlBook(decl('Shift_JIS', Buffer.from([0x61, 0x1c]))),
    'xml-decl-shift_jis-byte-80.xlsx': xmlBook(decl('Shift_JIS', Buffer.from([0x61, 0x80]))),
    'xml-decl-shift_jis-after-a-bom.xlsx': xmlBook(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), decl('Shift_JIS', Buffer.from([0x93, 0xfa]))])),
    'xml-decl-windows-874-c1-byte.xlsx': xmlBook(decl('windows-874', Buffer.from([0xe4, 0x81, 0x80]))),
    'xml-decl-dos-874.xlsx': xmlBook(decl('dos-874', Buffer.from([0xe4, 0xb7, 0xc2]))),
    'xml-decl-utf7-label.xlsx': xmlBook(decl('utf7', latin('+AGE-'))),
  };
}

/**
 * J98-2: the edges of the charset rulings, both runtimes answering alike since. DC6: the
 * `Content-Type` parameters as `email.policy.default` parses and re-renders them before
 * `get_param` reads them (a comment before the value, RFC 2231 `charset*` and its sections, an
 * encoded word inside the quotes, a comment that never closes, a quote inside a comment, a
 * duplicate name, the empty RFC 2231 value whose `IndexError` escapes `email`, a UTF-16 RFC 2231
 * value whose `UnicodeDecodeError` does). DC3-DC5: the text codecs read as UTF-8.
 */
function j98CharsetShapes() {
  return {
    'charset-comment-before-the-value.mht': mime('charset=(c)cp1252', 'caf=E9'),
    'charset-rfc2231.mht': mime("charset*=us-ascii'en'cp1252", 'caf=E9'),
    'charset-rfc2231-sections.mht': mime('charset*0=cp; charset*1=1252', 'caf=E9'),
    'charset-rfc2231-quoted.mht': mime(`charset*="utf-8''cp1252"`, 'caf=E9'),
    'charset-encoded-word-in-quotes.mht': mime('charset="=?us-ascii?q?cp1252?="', 'caf=E9'),
    'charset-comment-never-closes.mht': mime('charset=cp1252 (c', 'caf=E9'),
    'charset-quote-in-a-comment.mht': mime('format=flowed (a"b); charset=cp1252', 'caf=E9'),
    'charset-duplicate-name-unquoted.mht': mime('charset=cp1252; charset=utf-8', 'caf=E9'),
    'charset-rfc2231-empty-value.mht': mime(`charset*="utf-8''"`, 'caf=E9'),
    'charset-rfc2231-utf16-truncated.mht': mime("charset*=utf-16''%00c%00p", 'caf=E9'),
    'charset-raw-unicode-escape.mht': mime('charset=raw_unicode_escape', 'caf\\u00e9 =C3=A9', 'quoted-printable'),
    'charset-charmap.mht': mime('charset=charmap', 'caf=C3=A9 =E9'),
    'charset-punycode.mht': mime('charset=punycode', 'abc-def'),
  };
}

/**
 * J98-2, G8 DH1: markup CPython 3.13.x / 3.14.x's own `HTMLParser` reads differently from
 * 3.12.13's (measured: 505 of 20,000 seeded fragments), which the reader now vendors on every
 * Python. A `--python <3.13 or 3.14 interpreter>` run of this suite holds them to 3.12's answer.
 */
function j98HtmlShapes() {
  const H = '<html><body>';
  return {
    'comment-bang-close.html': `${H}<p>a</p><!-- x --!><p>b</p><!--->x<!--x--!--><p>c</p>`,
    'comment-abrupt-then-text.html': `${H}</a b><!--->x<!--->x<![endif]><p>d</p>`,
    'abrupt-comment-angle-run.html': `${H}</p><!--><<<!-- x -->><p>e</p>`,
    'noframes-comment.html': `${H}&amp;--!><!--->x&><noframes><!--x--!--></p\n><!---></a b><p>f</p>`,
  };
}

function zipShapes() {
  const plain = SHEET;
  const half = Math.floor(plain.length / 2);
  const first = plain.subarray(0, half);
  const syncFlushed = deflateRawSync(plain, { finishFlush: 2 /* Z_SYNC_FLUSH */ });
  const stream17 = Buffer.from(sheet(cellRow('a'.repeat(17 * 1024 * 1024))), 'utf8');
  const sheet2 = (target) => [
    member('[Content_Types].xml', CT),
    member('xl/workbook.xml', WB),
    member('xl/_rels/workbook.xml.rels', wbRels(target)),
    member(SH, plain),
  ];
  const out = {
    'deflate-trailing-garbage.xlsx': rawZip(book({ raw: Buffer.concat([deflateRawSync(plain), Buffer.from('GARBAGE!')]) })),
    'deflate-two-streams-whole-crc.xlsx': rawZip(book({ raw: Buffer.concat([deflateRawSync(plain.subarray(0, half)), deflateRawSync(plain.subarray(half))]) })),
    'deflate-two-streams-first-crc.xlsx': rawZip(book({ raw: Buffer.concat([deflateRawSync(first), deflateRawSync(plain.subarray(half))]) }, first)),
    'deflate-sync-flush-no-final-block.xlsx': rawZip(book({ raw: syncFlushed })),
    'deflate-stored-block-bad-length.xlsx': rawZip(book({ raw: Buffer.from([0x01, 0x05, 0x00, 0x00, 0x00, 0x68, 0x65, 0x6c, 0x6c, 0x6f]) })),
    'declares-more-than-it-holds.xlsx': rawZip(book({ usize: plain.length + 100 })),
    'declares-the-ceiling-over-a-longer-stream.xlsx': rawZip(book({ usize: 16 * 1024 * 1024 }, stream17)),
    'two-entries-one-local-header.xlsx': rawZip([...book(), { ...member('xl/worksheets/sheet2.xml', plain), offset: 3 }]),
    'data-descriptor-flag.xlsx': rawZip(book().map((m) => ({ ...m, flags: 8 }))),
    'comment-holds-a-fake-eocd.xlsx': rawZip(book(), Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)])),
    'name-cp437-high-bytes.xlsx': rawZip([...book(), member(latin('xl/media/\x80\x81\xe9.png'), 'x')]),
    'name-backslash.xlsx': rawZip([member('[Content_Types].xml', CT), member('xl/workbook.xml', WB), member('xl/_rels/workbook.xml.rels', wbRels('worksheets\\sheet1.xml')), member('xl/worksheets\\sheet1.xml', plain)]),
    'method-99.xlsx': rawZip(book({ method: 99, raw: deflateRawSync(plain) })),
  };
  // `posix.normalize` against `posixpath.normpath` on what a relationship target can say.
  // Every one of these agrees; the trailing slash does not, and is in `unruled` below.
  const targets = {
    'dotdot-above-root': '../../../xl/worksheets/sheet1.xml',
    'absolute': '/xl/worksheets/sheet1.xml',
    'double-slash-absolute': '//xl/worksheets/sheet1.xml',
    'triple-slash-absolute': '///xl/worksheets/sheet1.xml',
    'double-slash': 'worksheets//sheet1.xml',
    'dot-segments': './worksheets/./sheet1.xml',
    'dotdot-back-in': 'worksheets/../worksheets/sheet1.xml',
    'empty': '',
    'dot': '.',
    'percent-escape': 'worksheets/sheet%31.xml',
    'backslash-dotdot': '..\\xl\\worksheets\\sheet1.xml',
  };
  for (const [tag, target] of Object.entries(targets)) out[`rel-${tag}.xlsx`] = rawZip(sheet2(target));
  return out;
}

/** MIME `charset` parameters both readers parse alike. */
function mimeShapes() {
  return {
    'charset-unquoted.mht': mime('charset=cp1252', 'caf=E9'),
    'charset-spaced.mht': mime('CHARSET = "cp1252" ; format=flowed', 'caf=E9'),
    'charset-duplicate.mht': mime('charset="cp1252"; charset="utf-8"', 'caf=E9'),
    'charset-folded.mht': Buffer.from('MIME-Version: 1.0\nContent-Type: text/plain;\n charset="cp1252"\nContent-Transfer-Encoding: quoted-printable\n\ncaf=E9\n', 'latin1'),
    'charset-unterminated-quote.mht': mime('charset="cp1252', 'caf=E9'),
  };
}

/**
 * The shapes the two runtimes answer DIFFERENTLY today, each with the one-line why. Measured
 * by J96-1 on CPython 3.12.13 against Node v26.13.0 (and on 3.11.15, 3.13.18, 3.14.10: same
 * difference unless the why says otherwise).
 */
function unruledShapes() {
  const plain = SHEET;
  const decl = (enc, text, codec) => codec(`<?xml version="1.0" encoding="${enc}"?>${sheet(cellRow(text))}`);
  const sjis = (s) => Buffer.concat([Buffer.from(s.split('日本')[0], 'latin1'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from(s.split('日本')[1], 'latin1')]);
  const eucjp = (s) => Buffer.concat([Buffer.from(s.split('日本')[0], 'latin1'), Buffer.from([0xc6, 0xfc, 0xcb, 0xdc]), Buffer.from(s.split('日本')[1], 'latin1')]);
  const gbk = (s) => Buffer.concat([Buffer.from(s.split('中文')[0], 'latin1'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from(s.split('中文')[1], 'latin1')]);
  const big5 = (s) => Buffer.concat([Buffer.from(s.split('中文')[0], 'latin1'), Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]), Buffer.from(s.split('中文')[1], 'latin1')]);
  const cp874 = (s) => Buffer.concat([Buffer.from(s.split('ไทย')[0], 'latin1'), Buffer.from([0xe4, 0xb7, 0xc2]), Buffer.from(s.split('ไทย')[1], 'latin1')]);
  return {
    // ---- zip
    'local-name-differs.xlsx': {
      bytes: rawZip([...book().slice(0, 3), member(SH, plain, { lname: 'xl/worksheets/OTHER.xml' })]),
      why: 'a member whose LOCAL header names another file than its central entry: CPython\'s zipfile refuses it (`File name in directory ... and header ... differ.`, the reader\'s "is damaged" sentence) and the port\'s ZipReader never reads the local name, so it renders the sheet. J96-1 recommends the reference (the check is one comparison).',
    },
    'name-holds-a-nul.xlsx': {
      bytes: rawZip([...book(), member(latin('xl/media/a\x00b.png'), 'x')]),
      why: 'a member name holding a NUL: CPython\'s ZipInfo cuts the name at the NUL (`xl/media/a`, so the media omission reads `what: "?"`); the port keeps it whole (`what: "png"`). J96-1 recommends the reference.',
    },
    'name-utf8-flag-invalid-bytes.xlsx': {
      bytes: rawZip([...book(), member(latin('bad\xff\xfename.xml'), 'x', { flags: 0x800 })]),
      why: 'a member whose name is flagged UTF-8 (bit 11) and is not: CPython decodes it strictly and `UnicodeDecodeError` escapes BOTH `sniff` and `extract` (no DocumentReadError, no container named); the port decodes with U+FFFD and reads the workbook. J96-1 recommends neither as it stands: refuse in the reader\'s words, or read as the port does.',
    },
    'rel-target-trailing-slash.xlsx': {
      bytes: rawZip([member('[Content_Types].xml', CT), member('xl/workbook.xml', WB), member('xl/_rels/workbook.xml.rels', wbRels('worksheets/sheet1.xml/')), member(SH, plain)]),
      why: 'a relationship Target ending in `/`: `posixpath.normpath` drops the slash and the reference reads the sheet; `path.posix.normalize` keeps it and the port refuses `has no xl/worksheets/sheet1.xml/`. The one input on which the `path.normalize` adapter is not exact. J96-1 recommends the reference.',
    },
    // ---- xml
    'entity-amplification-sheet.xlsx': {
      bytes: xmlBook(sheet(cellRow('&g;'), laughs(8))),
      why: 'an internal-subset entity chain that expands to 10,000,000 characters from a 0.4 KB sheet: expat\'s amplification guard refuses it (the reader\'s "not well-formed XML" sentence); the port expands it and renders a 10,000,000-byte row. At 10^9 the port spends 8.2 s and 2.7 GB and throws `RangeError: Invalid string length` (measured, not pinned). J96-1 recommends the reference.',
    },
    'entity-amplification-shared-strings.xlsx': {
      bytes: xmlBook(sheet('<row r="1"><c r="A1" t="s"><v>0</v></c></row>'), `${laughs(8)}<sst ${NS}><si><t>&g;</t></si></sst>`),
      why: 'the same entity chain in `xl/sharedStrings.xml`: the reference refuses the shared strings as not well-formed; the port renders the 10,000,000-character string. J96-1 recommends the reference.',
    },
    'element-nesting-20000.xlsx': {
      bytes: xmlBook(sheet(cellRow('x')).replace('<sheetData>', `<sheetData>${'<d>'.repeat(20000)}`).replace('</sheetData>', `${'</d>'.repeat(20000)}</sheetData>`)),
      why: 'a sheet nested 20,000 elements deep: expat and ElementTree read it; the port throws `RangeError: Maximum call stack size exceeded` out of `extract` (the overflow starts near 5,000 levels on Node v26.13.0). J96-1 recommends the reference (an iterative walk).',
    },
    'comment-holds-double-dash.xlsx': {
      bytes: xmlBook(sheet(cellRow('a<!-- c -- d -->b'))),
      why: '`--` inside an XML comment: expat refuses it (not well-formed, XML 1.0 production 15); the port reads `ab`. J96-1 recommends the reference.',
    },
    'pi-target-XML.xlsx': {
      bytes: xmlBook(`<?XML x?>${sheet(cellRow('x'))}`),
      why: 'a processing instruction whose target is `XML` (reserved, any case): expat refuses it; the port reads the sheet. J96-1 recommends the reference.',
    },
    'xml-decl-shift_jis.xlsx': {
      bytes: rawZip(book({}, decl('Shift_JIS', '日本', sjis))),
      why: 'an XML declaration naming a multi-byte codec: pyexpat raises `ValueError: multi-byte encodings are not supported`, which escapes `extract` as a bare ValueError; the port decodes through TextDecoder and reads `日本`. Same for EUC-JP, GBK and Big5 below. J96-1 recommends the port\'s reading, or a DocumentReadError on both.',
    },
    'xml-decl-euc-jp.xlsx': { bytes: rawZip(book({}, decl('EUC-JP', '日本', eucjp))), why: 'as xml-decl-shift_jis.xlsx, for EUC-JP. Ruled "Node" (G8 DX5, 2026-12-10), landed in J103-A4 (J102-A U1): the Python half decodes the label through `euc_jp` before expat and reads `日本`, as the port does; the sequences the two tables still read apart are pinned UNRULED (job E).' },
    'xml-decl-gbk.xlsx': { bytes: rawZip(book({}, decl('GBK', '中文', gbk))), why: 'as xml-decl-shift_jis.xlsx, for GBK. Ruled "Node" (G8 DX5, 2026-12-10), landed in J103-A4 (J102-A U1): the Python half decodes the label through `gb18030` before expat and reads `中文`, as the port does; the sequences the two tables still read apart are pinned UNRULED (job E).' },
    'xml-decl-big5.xlsx': { bytes: rawZip(book({}, decl('Big5', '中文', big5))), why: 'as xml-decl-shift_jis.xlsx, for Big5. Ruled "Node" (G8 DX5, 2026-12-10), landed in J103-A4 (J102-A U1): the Python half decodes the label through `cp950` before expat and reads `中文`, as the port does; the sequences the two tables still read apart are pinned UNRULED (job E).' },
    'xml-decl-utf-7.xlsx': {
      bytes: rawZip(book({}, Buffer.from(`<?xml version="1.0" encoding="UTF-7"?>${sheet(cellRow('x'))}`))),
      why: 'an XML declaration naming UTF-7: pyexpat raises `ValueError: multi-byte encodings are not supported`; the port raises `LookupError: unknown encoding: utf-7`. Both escape `extract`, as different classes. J96-1 recommends one DocumentReadError on both.',
    },
    'xml-decl-windows-874.xlsx': {
      bytes: rawZip(book({}, decl('windows-874', 'ไทย', cp874))),
      why: 'an XML declaration naming `windows-874`: CPython 3.11-3.13 have no such label and `LookupError: unknown encoding` escapes `extract`; CPython 3.14 added the alias and reads `ไทย`; the port reads `ไทย` (TextDecoder). The reference\'s answer moves with the interpreter. J96-1 recommends the port.',
    },
    'xml-decl-version-2.0.xlsx': {
      bytes: xmlBook(`<?xml version="2.0"?>${sheet(cellRow('x'))}`),
      why: 'an XML declaration with `version="2.0"`: expat accepts any version string and the reference reads `x`; the port accepts `1.x` only and refuses the sheet as not well-formed. J96-1 recommends the reference.',
    },
    // ---- MIME charset parameters
    'charset-backslash-escape.mht': {
      bytes: mime('charset="c\\p1252"', 'caf=E9'),
      why: 'a quoted `charset` holding a backslash escape: `email.policy.default` unquotes `c\\p1252` to `cp1252` and the reference reads `café`; the port keeps the backslash, finds no codec and reads `caf�`. J96-1 recommends the reference.',
    },
    'charset-trailing-comment.mht': {
      bytes: mime('charset=cp1252 (comment)', 'caf=E9'),
      why: 'an RFC 822 comment after the `charset` value: the reference drops it and reads `café`; the port keeps `cp1252 (comment)`, finds no codec and reads `caf�`. J96-1 recommends the reference.',
    },
    'charset-single-quotes.mht': {
      bytes: mime("charset='cp1252'", 'caf=E9'),
      why: "`charset='cp1252'` (single quotes are not MIME quoting): the reference keeps the quotes, finds no codec and reads `caf�`; the port strips them and reads `café`. J96-1 recommends the reference.",
    },
    'charset-doubled-quotes.mht': {
      bytes: mime('charset=""cp1252""', 'caf=E9'),
      why: '`charset=""cp1252""`: the reference parses an empty quoted string and reads `caf�`; the port strips both pairs and reads `café`. J96-1 recommends the reference.',
    },
    'charset-unicode-escape-lone-surrogate.mht': {
      bytes: mime('charset="unicode_escape"', 'A\\ud800B', '7bit'),
      why: 'a part labelled `unicode_escape` whose body escapes a lone surrogate: the reference decodes it to U+D800 and then `UnicodeEncodeError` escapes `extract` when the row is measured; the port has no decoder for the label and reads the bytes as UTF-8 (`A\\ud800B`). J96-1 recommends that neither side raises.',
    },
  };
}

/**
 * J96-P: the `.rels` path of a member whose name carries `.` / `..` segments. A `/`-rooted sheet
 * Target is used as written (both readers strip the slash and nothing else), so a package can
 * hold a member literally named `xl/./worksheets/sheet1.xml`. The sheet's own relationships are
 * then looked up at `posix.join(dirname, '_rels', basename + '.rels')` on Node, which normalises
 * (`xl/worksheets/_rels/sheet1.xml.rels`), and at `posixpath.join(...)` on Python, which does not
 * (`xl/./worksheets/_rels/sheet1.xml.rels`). The two files put the drawing's relationships at one
 * path each, so one side finds the image the sheet shows and the other does not. Found by J96-4
 * (`relsMemberOf`, `test_docread_seams.py`); `docread.ts` at 9831c24e joined the same way, so it
 * predates the generated reader.
 */
/**
 * J98-2: the `.rels` ruling's other edge, a `..` segment (`xl/worksheets/../worksheets/
 * sheet1.xml`), its relationships at the normalised path: both look there since the ruling.
 */
function j98RelsShapes() {
  const written = 'xl/worksheets/../worksheets/sheet1.xml';
  const drawingRels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>';
  return {
    'rels-of-dotdot-segment-member.xlsx': rawZip([
      member('[Content_Types].xml', CT),
      member('xl/workbook.xml', WB),
      member('xl/_rels/workbook.xml.rels', wbRels(`/${written}`)),
      member(written, SHEET),
      member('xl/worksheets/_rels/sheet1.xml.rels', drawingRels),
      member('xl/media/image1.png', 'png'),
    ]),
  };
}

function unruledShapesJ96P() {
  const written = 'xl/./worksheets/sheet1.xml';
  const drawingRels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>';
  const pkg = (relsAt) => rawZip([
    member('[Content_Types].xml', CT),
    member('xl/workbook.xml', WB),
    member('xl/_rels/workbook.xml.rels', wbRels(`/${written}`)),
    member(written, SHEET),
    member(relsAt, drawingRels),
    member('xl/media/image1.png', 'png'),
  ]);
  return {
    'rels-of-dot-segment-member-normalised.xlsx': {
      bytes: pkg('xl/worksheets/_rels/sheet1.xml.rels'),
      why: 'a sheet member literally named `xl/./worksheets/sheet1.xml` (its `/`-rooted Target used as written) whose relationships sit at the NORMALISED path `xl/worksheets/_rels/sheet1.xml.rels`: Node\'s `posix.join` looks there and counts the sheet\'s image in the part\'s `media` omission; Python\'s `posixpath.join` looks at `xl/./worksheets/_rels/sheet1.xml.rels`, finds nothing, and the part carries no media omission (the package-level count is the same on both). Found by J96-4 (`relsMemberOf`), present since before the generated reader.',
    },
    'rels-of-dot-segment-member-as-written.xlsx': {
      bytes: pkg('xl/./worksheets/_rels/sheet1.xml.rels'),
      why: 'the same package with the relationships at the path AS WRITTEN, `xl/./worksheets/_rels/sheet1.xml.rels`: now Python finds them and counts the image on the part and Node does not. The pair is the whole of the difference: neither side is right about both.',
    },
  };
}

/**
 * J103-A4 (#316, J102-A U6): the five differences J98-2 reported and nothing pinned
 * (docs/porting.md, the two "Pre-existing, outside every G8 row" paragraphs of J98-2), one file or
 * two each, so either side moving is red:
 *
 *   (a) `get_content_type()` reads the RENDERED `Content-Type` (`policy.default`'s header parser,
 *       then `str()`) on Python and the raw header on Node;
 *   (b) a multipart's `boundary`, read the same two ways (`get_boundary()`);
 *   (c) an `IndexError` out of that header parser (an empty RFC 2231 value of a parameter other than
 *       `charset`, a parameter name that ends `*` with nothing after it): Python lets it escape
 *       `extract`, Node reads;
 *   (d) the `.rels` path of a member named with a doubled `/` or a trailing `/`: `posixpath` keeps
 *       them, Node's `posix` folds / skips them;
 *   (e) expat 2.6.3 converts a non-UTF-8 document's prolog tokens to UTF-8 in 1,024-byte chunks for
 *       ElementTree's default handler, which reads a chunk that starts with `&` as an undefined
 *       entity: an entity value, attribute default or system literal holding `&` at that boundary is
 *       refused ("undefined entity"); the port reads it.
 */
function unruledShapesJ103() {
  const multi = (params) =>
    Buffer.from(
      `MIME-Version: 1.0\nContent-Type: multipart/mixed; ${params}\n\npre\n--b\nContent-Type: text/plain\n\none\n--b\n` +
        'Content-Type: text/html\n\n<p>two</p>\n--b--\n',
      'latin1',
    );
  const leaf = (ctype) => Buffer.from(`MIME-Version: 1.0\nContent-Type: ${ctype}\nContent-Transfer-Encoding: quoted-printable\n\ncaf=E9\n`, 'latin1');
  const drawingRels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>';
  const relsPkg = (written) => rawZip([
    member('[Content_Types].xml', CT),
    member('xl/workbook.xml', WB),
    member('xl/_rels/workbook.xml.rels', wbRels(`/${written}`)),
    member(written, SHEET),
    member('xl/worksheets/_rels/sheet1.xml.rels', drawingRels),
    member('xl/media/image1.png', 'png'),
  ]);
  // U1's residue: one two-byte sequence the CPython codec and Node's TextDecoder both read, as
  // different characters, after `日本` / `中文`, which the two read alike.
  const residue = (encoding, lead, seq) =>
    rawZip(book({}, Buffer.concat([
      Buffer.from(`<?xml version="1.0" encoding="${encoding}"?>${sheet(cellRow('@'))}`.split('@')[0], 'latin1'),
      Buffer.from(lead), Buffer.from(seq),
      Buffer.from(`<?xml version="1.0" encoding="${encoding}"?>${sheet(cellRow('@'))}`.split('@')[1], 'latin1'),
    ])));
  const chunked = (encoding, codec) =>
    rawZip(book({}, codec(`<?xml version="1.0" encoding="${encoding}"?><!DOCTYPE worksheet [<!ENTITY d "x"><!ENTITY e "${'y'.repeat(1023)}&d;">]>${sheet(cellRow('&e;'))}`)));
  return {
    'xml-decl-euc-jp-residue.xlsx': {
      bytes: residue('EUC-JP', [0xc6, 0xfc, 0xcb, 0xdc], [0xa1, 0xc1]),
      why: 'U1 residue, job E: an EUC-JP sheet holding 0xA1 0xC1 after `日本`: CPython\'s `euc_jp` reads U+301C WAVE DASH, Node\'s TextDecoder U+FF5E FULLWIDTH TILDE. Over every one- and two-byte sequence, the 0x8F three-byte row and the 0x81-0x84 four-byte rows, the two tables read 15,418 sequences apart (7 both reading, differently; 15,411 Node reading where `euc_jp` refuses). The table is job E\'s.',
    },
    'xml-decl-gbk-residue.xlsx': {
      bytes: residue('GBK', [0xd6, 0xd0, 0xce, 0xc4], [0xa6, 0xd9]),
      why: 'U1 residue, job E: a GBK sheet holding 0xA6 0xD9 after `中文`: CPython\'s `gb18030` (2005) reads U+E78D, a private-use code point, Node\'s TextDecoder (GB18030-2022) U+FE10. Over the same sequences the two tables read 229 apart (21 both reading, differently; 208 Node reading where `gb18030` refuses, 0x80 the euro sign among them). The table is job E\'s.',
    },
    'xml-decl-big5-residue.xlsx': {
      bytes: residue('Big5', [0xa4, 0xa4, 0xa4, 0xe5], [0xc6, 0xa1]),
      why: 'U1 residue, job E: a Big5 sheet holding 0xC6 0xA1 after `中文`: CPython\'s `cp950` reads U+30FE, Node\'s TextDecoder (WHATWG Big5, HKSCS) U+F6B1. Over the same sequences the two tables read 15,510 apart (250 both reading, differently; 15,260 Node reading where `cp950` refuses). The table is job E\'s.',
    },
    'mime-type-encoded-word.mht': {
      bytes: leaf('text/=?utf-8?q?plain?=; charset=cp1252'),
      why: '(a) a `Content-Type` whose subtype is an RFC 2047 encoded word: Python renders the header first (`text/plain`) and reads `café`; Node splits the raw header, finds `text/=?utf-8?q?plain?=` and counts the part as media, refusing the file as carrying no text.',
    },
    'mime-type-8bit-bytes.mht': {
      bytes: leaf('text/plain\xc3\xa9'),
      why: '(a) UTF-8 bytes after the type: Python renders the header, decoding them (`text/plainé`); Node reads the raw bytes one character each (`text/plainã©`). Both count the part as media and refuse the file, naming the type in the sentence.',
    },
    'mime-boundary-comment.mht': {
      bytes: multi('boundary=b (c)'),
      why: '(b) `boundary=b (c)`: Python reads the rendered header, where the comment is not part of the value, so the boundary is `b` and both parts are read; Node reads `b (c)` from the raw header, finds no boundary line and refuses the file as carrying no text.',
    },
    'mime-boundary-rfc2231.mht': {
      bytes: multi("boundary*=utf-8''b"),
      why: "(b) an RFC 2231 `boundary*=utf-8''b`: Python's `get_boundary()` decodes it to `b` and reads both parts; Node's raw `get_param` finds no `boundary` and refuses the file.",
    },
    'mime-multipart-empty-rfc2231-value.mht': {
      bytes: multi(`boundary=b; x*="utf-8''"`),
      why: "(c) an empty RFC 2231 value of a parameter other than `charset` on a multipart header: Python's header parser raises `IndexError: list index out of range`, which escapes `extract`; Node never renders a multipart's header and reads both parts.",
    },
    'mime-param-name-ends-star.mht': {
      bytes: leaf('text/plain; charset*'),
      why: "(c) a parameter name that ends `*` with nothing after it: Python's `get_parameter` indexes an empty string (`IndexError: string index out of range`, out of `extract`); Node's port of it raises a `HeaderParseError` there, which the parameter loop recovers from, and reads `café`.",
    },
    'rels-of-double-slash-member.xlsx': {
      bytes: relsPkg('xl//worksheets/sheet1.xml'),
      why: '(d) a sheet member literally named `xl//worksheets/sheet1.xml` whose relationships sit at `xl/worksheets/_rels/sheet1.xml.rels`: Node\'s `posix.join` folds the `//` and counts the image on the part; Python\'s `posixpath.join` looks at `xl//worksheets/_rels/sheet1.xml.rels` and does not.',
    },
    'rels-of-trailing-slash-member.xlsx': {
      bytes: relsPkg('xl/worksheets/sheet1.xml/'),
      why: '(d) a sheet member literally named `xl/worksheets/sheet1.xml/`: Node\'s `dirname` / `basename` skip the trailing `/` and look at `xl/worksheets/_rels/sheet1.xml.rels` (the image counted); Python\'s look at `xl/worksheets/sheet1.xml/_rels/.rels` (nothing).',
    },
    'xml-entity-chunk-latin1.xlsx': {
      bytes: chunked('ISO-8859-1', (s) => Buffer.from(s, 'latin1')),
      why: '(e) an ISO-8859-1 sheet whose entity value puts `&` at byte 1,024 of the quoted literal: expat hands the literal to ElementTree\'s default handler in 1,024-byte UTF-8 chunks, the second starts with `&` and is read as an undefined entity, so Python refuses the sheet as not well-formed; Node reads it.',
    },
    'xml-entity-chunk-utf16.xlsx': {
      bytes: chunked('UTF-16', (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')])),
      why: '(e) the same in UTF-16 with a byte-order mark: the chunk is counted in UTF-8 bytes after conversion, so the boundary is the same character; Python refuses, Node reads.',
    },
  };
}

/**
 * J96-X: two Python halves no case could tell from a wrong one (J96-R's mutations M1 and M3).
 *
 * - `xlsx-budget-multibyte`: one workbook whose rendering crosses `XLSX_MAX_TEXT_BYTES` in
 *   UTF-8 BYTES and not in characters: four rows each holding a shared string of 1,100,000
 *   four-byte characters (4,400,000 bytes, 17,600,000 in all) and a fifth row `x`. Charged in
 *   bytes, the fourth row lands past 16 MiB and the fifth is not rendered (`size-cap`, one row);
 *   charged in characters (4,400,000 in all) every row is.
 * - `docx-breaks-mid-paragraph`: `<w:cr/>`, `<w:br/>` and `<w:tab/>` between two runs of one
 *   paragraph, each a space in the row (`a b`), where a reader that drops one joins the words.
 */
function j96xShapes() {
  const astral = String.fromCodePoint(0x1f600).repeat(1_100_000);
  const rows =
    [1, 2, 3, 4].map((n) => `<row r="${n}"><c r="A${n}" t="s"><v>0</v></c></row>`).join('') +
    '<row r="5"><c r="A5" t="inlineStr"><is><t>x</t></is></c></row>';
  const shared = `<sst ${NS}><si><t>${astral}</t></si></sst>`;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const para = (between) => `<w:p><w:r><w:t>a</w:t>${between}<w:t>b</w:t></w:r></w:p>`;
  const body = ['<w:cr/>', '<w:br/>', '<w:tab/>', '</w:r><w:r><w:cr/></w:r><w:r>'].map(para).join('');
  return {
    'xlsx-budget-multibyte.xlsx': xmlBook(sheet(rows), shared),
    'docx-breaks-mid-paragraph.docx': rawZip([
      member('[Content_Types].xml', CT),
      member('word/document.xml', `<w:document ${W}><w:body>${body}</w:body></w:document>`),
    ]),
  };
}

/**
 * Every file this lib adds, as `{agree: {name: bytes}, unruled: {name: {bytes, why, unit}},
 * ruled: {name: {bytes, why, unit, id, side}}}`.
 */
export function j96Files() {
  const agree = {};
  for (const [k, v] of Object.entries(j96xShapes())) agree[`j96x-${k}`] = v;
  for (const [k, v] of Object.entries(zipShapes())) agree[`j96-zip-${k}`] = v;
  for (const [k, v] of Object.entries(j98ZipShapes())) agree[`j98-${k}`] = v;
  for (const [k, v] of Object.entries(j98XmlShapes())) agree[`j98-${k}`] = v;
  for (const [k, v] of Object.entries(j98CharsetShapes())) agree[`j98-${k}`] = v;
  for (const [k, v] of Object.entries(j98HtmlShapes())) agree[`j98-${k}`] = Buffer.from(v, 'utf8');
  for (const [k, v] of Object.entries(j98RelsShapes())) agree[`j98-${k}`] = v;
  for (const [k, v] of Object.entries(xmlShapes())) agree[`j96-xml-${k}.xlsx`] = xmlBook(v);
  for (const [k, v] of Object.entries(xmlEncodedShapes())) agree[`j96-${k}.xlsx`] = rawZip(book({}, v));
  for (const [k, v] of Object.entries(htmlShapes())) agree[`j96-html-${k}.html`] = Buffer.from(v, 'utf8');
  agree['j96-html-invalid-utf8.html'] = latin('<html><body><p>caf\xe9 \xff\xfe \xc3</p>');
  agree['j96-html-utf16le-bom.html'] = Buffer.from('﻿<html><body><p>a</p>', 'utf16le');
  agree['j96-html-latin1-meta.html'] = latin('<html><head><meta charset="iso-8859-1"></head><body><p>caf\xe9</p>');
  for (const [k, v] of Object.entries(textShapes())) agree[`j96-text-${k}`] = v;
  for (const [k, v] of Object.entries(mimeShapes())) agree[`j96-mime-${k}`] = v;
  // J96-P: a `charset` label holding a NUL (J96-1's `l010.mht`): both read the body as UTF-8.
  // 0.40.0's Python raised `ValueError: embedded null character` out of `extract`; since #344
  // (`stdlib312.codec_decode`) the label falls back to UTF-8 (migration row 79).
  agree['j96p-mime-charset-holds-a-nul.mht'] = mime(`charset="UTF-8${String.fromCharCode(0)}"`, 'caf=C3=A9');
  const unruled = {};
  const ruled = {};
  const place = (name, v) => {
    const r = G8_RULINGS[name] ?? J103_RULINGS[name] ?? J103AY_RULINGS[name];
    if (r === undefined) unruled[name] = v;
    else ruled[name] = { ...v, ...r };
  };
  for (const [k, v] of Object.entries(unruledShapes())) place(`j96-${k}`, { ...v, unit: 'J96-1' });
  for (const [k, v] of Object.entries(unruledShapesJ96P())) place(`j96p-${k}`, { ...v, unit: 'J96-P' });
  for (const [k, v] of Object.entries(unruledShapesJ103())) place(`j103-${k}`, { ...v, unit: 'J103-A4' });
  for (const [k, v] of Object.entries(shapesJ103AY())) place(`j103ay-${k}`, { ...v, unit: 'J103-AY' });
  return { agree, unruled, ruled };
}

/**
 * The page windows over `j96-text-astral.txt`: a row of astral and Thai characters cut at
 * every byte ceiling from 1 to 14, from three offsets. `page()`'s cut must land on a code
 * point on both sides — UTF-16 units against code points is the trap — and no case cut a row
 * that was not ASCII before J96-1.
 */
export function j96Pages(path) {
  const out = [];
  for (let maxBytes = 1; maxBytes <= 14; maxBytes += 1) {
    for (const offset of [0, 1, 2]) {
      out.push({ name: `j96 astral row cut at ${maxBytes} bytes from row ${offset}`, path, part: 'document', offset, limit: 3, max_bytes: maxBytes });
    }
  }
  return out;
}

// -------------------------------------------------------------------- the pins

/** One side's answer, compact: what was refused and why, or what was read, by digest. */
export function j96Brief(answer) {
  const side = (x) => {
    if (x === undefined) return 'absent';
    if (x.error) return `ERR ${x.error.type}: ${x.error.message}`;
    if (x.kind !== undefined && x.parts === undefined) return `${x.kind}: ${x.what}`;
    return `${x.kind} parts=${x.parts.length} text_bytes=${x.text_bytes} rows=${x.parts.map((p) => `${p.rows}:${p.rows_sha256.slice(0, 16)}`).join(',')} omissions=${JSON.stringify([...x.omissions, ...x.parts.flatMap((p) => p.omissions)])}`;
  };
  return { sniff: side(answer.sniff), extract: side(answer.extract) };
}

export function j96Pins() {
  return existsSync(PINS) ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
}

/** Writes the pins file when `BANTAMKIT_J96_RECORD` names one; answers whether it did. */
export function j96Record(observed) {
  const target = process.env.BANTAMKIT_J96_RECORD;
  if (!target) return false;
  writeFileSync(target === '1' ? PINS : target, `${JSON.stringify(observed, null, 1)}\n`);
  return true;
}

export const j96Digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
