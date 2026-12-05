"""#316 G8 (J96-4): each of docread's seams answers the same on both sides of its adapter row.

`runtime-ts/src/docseams.ts` is not compiled. Each function the generated reader reaches there is an
`[[adapter]]` row (`tools/ts2py-bantamkit/ts2py.toml`) whose Python half is the hand-written
reader's own primitive (`zipfile` / `zlib`, expat, `html.parser`, `email`, CPython's codecs). This
asks the Node half (`runtime-ts/dist/docseams.js`) and the Python half
(`bantamkit._generated._ts2py_adapters`) the same questions and holds the answers equal, OUTSIDE the
divergences J96-1 pinned UNRULED (DZ1-DZ4, DX1-DX7, DC1-DC6, DH1: `reader_j96.pins.json`,
`charsets_j96.pins.json`), which the inputs here stay clear of. `KNOWN` lists the seam answers
this probe found differing; each is a pin, not a pass.

Needs `node` and a built `runtime-ts/dist`; skips without them (the docread suite is the gate
that always runs both sides).
"""

from __future__ import annotations

import base64
import io
import json
import shutil
import subprocess
import zipfile
import zlib
from pathlib import Path

import pytest

from bantamkit._generated import _ts2py_adapters as A

REPO = Path(__file__).resolve().parents[2]
DIST = REPO / "runtime-ts" / "dist" / "docseams.js"
NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(
    NODE is None or not DIST.is_file(), reason="needs node and a built runtime-ts/dist"
)


def _b(data: bytes) -> dict:
    return {"b": base64.b64encode(data).decode()}


def _zip(entries: list[tuple[str, bytes]], method: int = zipfile.ZIP_DEFLATED) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=method) as zf:
        for name, data in entries:
            zf.writestr(name, data)
    return buf.getvalue()


# The Node half: each case is [seam, args]; bytes travel as {"b": base64}, and every answer comes
# back in one plain shape (Buffer -> {"b"}, an XmlElement -> its tree, a throw -> {"raised"}).
_NODE = r"""
import * as s from %s;
const cases = JSON.parse(await new Promise((ok) => {
  let t = ''; process.stdin.on('data', (c) => (t += c)); process.stdin.on('end', () => ok(t));
}));
const arg = (a) => (a && typeof a === 'object' && 'b' in a ? Buffer.from(a.b, 'base64') : a);
const tree = (e) => ({
  tag: e.tag, attrs: [...e.attrs.entries()], text: e.text, children: e.children.map(tree),
});
const shape = (v) => {
  if (v instanceof Uint8Array) return { b: Buffer.from(v).toString('base64') };
  if (v instanceof Map) return { map: [...v.entries()].map(([k, x]) => [k, shape(x)]) };
  if (v instanceof s.XmlElement) return tree(v);
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  }
  return v === undefined ? null : v;
};
const zipCall = (data, method, ...rest) => {
  const zr = s.ZipReader.from(data);
  if (method === 'namelist') return zr.namelist();
  if (method === 'infolist') return zr.infolist();
  if (method === 'has') return zr.has(rest[0]);
  if (method === 'close') return [zr.close(), zr.namelist()];
  return method === 'declaredSize' ? zr.declaredSize(rest[0]) : zr.read(rest[0]);
};
const out = cases.map(([seam, args]) => {
  try {
    const a = args.map(arg);
    if (seam === 'zip') return shape(zipCall(...a));
    if (seam === 'relTarget') return s.normJoin(s.posixDirname(a[0]), a[1]);
    if (seam === 'sheetTally') {
      const budget = a[3];
      return shape({ tally: s.sheetTally(s.parseXml(a[0]), a[1], a[2], budget), budget });
    }
    if (seam === 'sharedStringTexts' || seam === 'paragraphRows') {
      return shape(s[seam](s.parseXml(a[0])));
    }
    return shape(s[seam](...a));
  } catch (err) {
    // The reader's own refusal is compared by its sentence; any other raise by the fact of it.
    if (seam === 'sheetTally' && err instanceof Error && err.name === 'DocumentReadError') {
      return { raised: err.message };
    }
    return { raised: true };
  }
});
process.stdout.write(JSON.stringify(out));
"""

_PY = {
    "bytesRepr": A.doc_bytes_repr,
    "utf8Scan": A.doc_utf8_scan,
    "utf8Prefix": A.doc_utf8_prefix,
    "textRows": A.doc_text_rows,
    "decodeUtf8": A.doc_decode_utf8,
    "utf8Length": A.doc_utf8_length,
    "utf8Cut": A.doc_utf8_cut,
    "pySplit": A.doc_py_split,
    "pySplitlines": A.doc_py_splitlines,
    "pyInt": A.doc_py_int,
    "htmlHead": A.doc_html_head,
    "pyNormalizeEncoding": A.doc_py_normalize_encoding,
    "pyCodecModule": A.doc_py_codec_module,
    "decodeCharset": A.doc_decode_charset,
    "decodeBody": A.doc_decode_body,
    "crc32": A.doc_crc32,
    "decodeQuotedPrintable": A.doc_decode_quoted_printable,
    "a2bUu": A.doc_a2b_uu,
    "decodeUu": A.doc_decode_uu,
    "parseXml": A.doc_parse_xml,
    "unescape": A.doc_unescape,
    "htmlRows": A.doc_html_rows,
    "mimeLeaves": A.doc_mime_leaves,
    "normJoin": A.doc_norm_join,
    "relsMemberOf": A.doc_rels_member_of,
    "posixDirname": A.doc_posix_dirname,
}


def _py_shape(value):
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"b": base64.b64encode(bytes(value)).decode()}
    if isinstance(value, A.DocXmlElement):
        return {
            "tag": value.tag,
            "attrs": [list(kv) for kv in value._element.attrib.items()],
            "text": value.text,
            "children": [_py_shape(c) for c in value.children],
        }
    if isinstance(value, (list, tuple)) or type(value).__name__ == "generator":
        return [_py_shape(v) for v in value]
    if isinstance(value, dict):
        return {k: _py_shape(v) for k, v in value.items()}
    if isinstance(value, A._JsMap):
        return {"map": [[k, _py_shape(v)] for k, v in value]}
    if value is A._JS_UNDEFINED:
        return None
    return value


def _py_zip(data: bytes, method: str, *rest):
    zr = getattr(A.DocZipReader, "from")(data)
    if method == "close":
        # `close()` answers nothing on both sides; the reader still answers `namelist` (Node's
        # holds its Buffer; `ZipFile.namelist()` reads the directory already loaded).
        return [zr.close(), zr.namelist()]
    return getattr(zr, method)(*rest)


def _python(cases: list) -> list:
    out = []
    for seam, args in cases:
        real = [base64.b64decode(a["b"]) if isinstance(a, dict) and "b" in a else a for a in args]
        try:
            if seam == "zip":
                value = _py_zip(*real)
            elif seam == "relTarget":
                value = A.doc_norm_join(A.doc_posix_dirname(real[0]), real[1])
            elif seam == "sheetTally":
                budget = real[3]
                tally = A.doc_sheet_tally(A.doc_parse_xml(real[0]), real[1], real[2], budget)
                value = {"tally": tally, "budget": budget}
            elif seam in ("sharedStringTexts", "paragraphRows"):
                walk = A.doc_paragraph_rows
                if seam == "sharedStringTexts":
                    walk = A.doc_shared_string_texts
                value = walk(A.doc_parse_xml(real[0]))
            else:
                value = _PY[seam](*real)
            out.append(_py_shape(value))
        except Exception as error:  # noqa: BLE001 - a raise on either side is the answer compared
            if seam == "sheetTally" and type(error).__name__ == "DocumentReadError":
                out.append({"raised": str(error)})
                continue
            out.append({"raised": True})
    return out


def _node(cases: list) -> list:
    script = _NODE % json.dumps(DIST.as_uri())
    got = subprocess.run(
        [NODE, "--input-type=module", "-e", script],
        input=json.dumps(cases),
        capture_output=True,
        encoding="utf-8",
        timeout=120,
    )
    assert got.returncode == 0, got.stderr[-3000:]
    return json.loads(got.stdout)


def _compare(cases: list) -> list[str]:
    node, python = _node(cases), _python(cases)
    assert len(node) == len(python) == len(cases)
    return [
        f"{seam}{tuple(args)!r}: node {n!r} python {p!r}"
        for (seam, args), n, p in zip(cases, node, python, strict=True)
        if n != p
    ]


# ------------------------------------------------------------------------------------ the cases

_BYTES = [bytes([b]) for b in range(256)] + [b"", b"'\"", b"'", b'"', b"a\\b", b"\x00\x7f\x80\xff"]
_UTF8 = [
    b"", b"abc", "ž€😀".encode(), b"\xff", b"a\x80", b"\xc0\xaf", b"\xe0\x80\x80", b"\xed\xa0\x80",
    b"\xf4\x90\x80\x80", b"\xf5", b"a\xe2\x82", b"a\xe2", b"a\xf0\x9f\x98", b"\xe2\x82\xac\xe2",
    b"\xc2", b"\xc2\x41", b"\xf0\x80", b"ok\xe2\x28\xa1",
]
_STRINGS = ["", "a", "abc def", "ž", "€uro", "😀x😀", "a b", "x" * 300 + "ž" * 50]
_WS = [
    "a b", " a  b ", "a\tb\nc\x0bd\x0ce\rf", "a\x1cb\x1dc\x1ed\x1fe", "a\x85b", "a b c",
    "a　b", "a​b", "a b", "a\r\nb\n\rc", "line\n", "\n\n", "a\x1c\x1d",
]
_INTS = ["0", "007", "-1", "--1", "+1", " 1", "1 ", "1_0", "١٢", "x", "", "-", "1" * 4301, "9" * 30]
_HEADS = [
    "<!DOCTYPE html>", "<!doctype\nhtml>", "<html>", "<HTML lang=en>", "<htmlx>", "<head>",
    "<body>", "<bodyx", "x" * 3000 + "<html>", "<p>no</p>", "<html_>", "<htmlé>",
]
_LABELS = [
    "utf-8", "UTF8", "latin-1", "latin.1", "iso-8859-1", "cp1252", "windows-1252", "ascii",
    "us-ascii", "utf-16", "utf_16_le", "koi8-r", "x-mac-roman", "cp-437", "shift_jis",
    "nonsense", "", "  utf--8  ", "8859", "UTF-8-SIG",
]
_TEXTS = [b"plain ascii", "café".encode("latin-1"), "café".encode(), b"\x80\x81\x9f", b""]
_QP = [b"a=3Db", b"soft=\r\nbreak", b"=E2=82=AC", b"bad=zz", b"trail=", b"a\tb  \r\nc", b"=\n"]
_UU = [b"#86)C\n", b"`\n", b"!80``\n", b"M" + b"A" * 60 + b"\n", b""]
_UU_BODIES = [
    b"begin 644 a.txt\n#86)C\n`\nend\n", b"no begin line\n", b"begin 644 x\n!80``\n`\nend\n",
]
_XML = [
    b"<a/>", b'<a x="1" y="2"><b>t</b>tail<c/></a>', b"<?xml version='1.0'?><r>&lt;&amp;</r>",
    b'<w:d xmlns:w="urn:w"><w:p><w:t>hi</w:t></w:p></w:d>', b"<a>caf\xc3\xa9</a>", b"<a><b></a>",
    b"", b"<a>&#x41;&#66;</a>", b"<r><![CDATA[x<y]]></r>",
]
_HTML = [
    "<p>a</p><p>b</p>", "<table><tr><td>1</td><td>2</td></tr></table>", "x<br>y",
    "<script>no</script>yes", "&amp; &lt; &copy; &#65; &#x42;", "<style>p{}</style><div>d</div>",
    "<ul><li>one<li>two</ul>", "a&nbsp;b", "&#" + "9" * 4301 + ";",
]
_MIME = [
    b"Content-Type: text/plain; charset=utf-8\r\n\r\nhello",
    b"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=b\r\n\r\n--b\r\n"
    b"Content-Type: text/html; charset=iso-8859-1\r\n\r\ncaf\xe9\r\n--b\r\n"
    b"Content-Type: image/png\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0K\r\n--b--\r\n",
    b"Content-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\na=3Db",
]
_PATHS = [
    ("xl", "worksheets/sheet1.xml"), ("xl/worksheets", "../drawings/d.xml"), ("", "a.xml"),
    ("xl", "./a/./b.xml"), ("a/b", "../../../c"), ("xl", "worksheets/sheet1.xml/"),
]
# A target that starts with `/` never reaches `normJoin`: both readers strip it first.
_MEMBERS = ["xl/workbook.xml", "word/document.xml", "xl/worksheets/sheet1.xml", "a/b/c.xml"]
# Member names a crafted zip can carry (a `/`-rooted rel Target is used as written, unnormalised).
_ODD_MEMBERS = ["xl/./worksheets/sheet1.xml", "xl//a.xml", "xl/../xl/a.xml", "a.xml", "/a.xml"]
_TARGETS = ["media/i.png", "../media/i.png", ".", "./x.xml", "a/../../b"]


_NS_S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _sheet(rows: list[list[str]]) -> bytes:
    """A worksheet whose rows hold these `<c>` bodies (attributes and children, as written)."""
    body = "".join("<row>" + "".join(f"<c {c}" for c in row) + "</row>" for row in rows)
    return f'<worksheet xmlns="{_NS_S}"><sheetData>{body}</sheetData></worksheet>'.encode()


# Cells as `<c ` continues them: every `t` kind, every reference shape `columnIndex` places or
# refuses, shared-string indexes in and out of range, styles in and out of the date table, text
# carrying a tab / CR / LF, astral text, a duplicate column, and cells with nothing in them.
_CELLS = [
    'r="A1"><v>1</v></c>', 'r="B1" t="s"><v>0</v></c>', 'r="C1" t="s"><v>-1</v></c>',
    'r="D1" t="inlineStr"><is><t>in</t><r><t>line</t></r></is></c>', 'r="E1" t="b"><v>1</v></c>',
    'r="F1" t="b"><v>0</v></c>',
    'r="G1" t="str"><v>a\tb\rc\nd</v></c>', 'r="H1" t="e"><v>#N/A</v></c>',
    'r="I1" s="1"><v>45000</v></c>',
    'r="J1" s="2" t="n"><v>1.5</v></c>', 'r="K1" s="-1"><v>2</v></c>',
    'r="L1" s="99"><v>3</v></c>', 'r="M1" s="x"><v>4</v></c>', 'r="N1" s=""><v>5</v></c>',
    'r="ß1"><v>6</v></c>', 'r="AAAA1"><v>7</v></c>',
    'r="XFE1"><v>8</v></c>', 'r="XFD1"><v>9</v></c>',
    'r="B7 "><v>10</v></c>', 'r="1"><v>11</v></c>', 'r="a1"><v>12</v></c>', 'r=""><v>13</v></c>',
    '><v>14</v></c>', 'r="A1"><v>dup</v></c>', 'r="Z1"/>', 'r="Y1"><v></v></c>',
    'r="X1" t="inlineStr"/>', 'r="W1"><v>😀ž</v></c>', 'r="V1" t="s"><v> 1 </v></c>',
    'r="U1" t="s"><v>1_0</v></c>',
]
_SHARED = ["zero", "one\tTAB", "", "😀"] + [f"s{i}" for i in range(7)]
_STYLES = ["", "mm-dd-yy", "[h]:mm:ss"]
_BAD_CELLS = [
    'r="A1" t="s"><v>99</v></c>', 'r="A1" t="s"><v>x</v></c>', 't="s"><v>1.0</v></c>',
    'r="A1" t="s"/>', 'r="A1" t="s"><v>' + "9" * 4400 + "</v></c>",
]


def _sheet_cases() -> list:
    rnd = __import__("random").Random(9601)
    sheets = [[], [[]], [[], []], [_CELLS], [[c] for c in _CELLS], [_CELLS[:5], [], _CELLS[5:]]]
    for _ in range(40):
        sheets.append([rnd.sample(_CELLS, rnd.randrange(0, 8)) for _ in range(rnd.randrange(1, 6))])
    cases = []
    for rows in sheets:
        for budget in (
            {"remaining": 1 << 24, "total": 0, "dropped": 0},
            {"remaining": 9, "total": 2, "dropped": 1},
        ):
            cases.append(["sheetTally", [_b(_sheet(rows)), _SHARED, _STYLES, dict(budget)]])
    zero = {"remaining": 0, "total": 0, "dropped": 0}
    cases.append(["sheetTally", [_b(_sheet([_CELLS])), [], [], zero]])
    bad_budget = {"remaining": 9, "total": 0, "dropped": 0}
    for cell in _BAD_CELLS:
        cases.append(["sheetTally", [_b(_sheet([[cell]])), _SHARED, _STYLES, dict(bad_budget)]])
    return cases


_SST = [
    f'<sst xmlns="{_NS_S}"/>',
    f'<sst xmlns="{_NS_S}"><si><t>a</t></si><si><r><t>b</t></r><r><t>c</t></r></si></sst>',
    f'<sst xmlns="{_NS_S}"><si><t>x</t><rPh><t>phonetic</t></rPh></si><si/><si><t/></si></sst>',
    f'<sst xmlns="{_NS_S}"><si><r><rPr/><t xml:space="preserve"> sp </t></r><t>tail</t></si></sst>',
    f'<sst xmlns="{_NS_S}"><si><t>😀\t</t></si><other><t>no</t></other></sst>',
]
_DOCS = [
    f'<w:document xmlns:w="{_NS_W}"><w:body/></w:document>',
    f'<w:document xmlns:w="{_NS_W}"><w:body><w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r></w:p>'
    f'<w:p/><w:p><w:r><w:t>  </w:t></w:r></w:p><w:p><w:r><w:br/><w:t>c\td</w:t><w:cr/></w:r></w:p>'
    "</w:body></w:document>",
    f'<w:document xmlns:w="{_NS_W}"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell</w:t></w:r>'
    "<w:p><w:r><w:t>nested</w:t></w:r></w:p></w:p></w:tc></w:tr></w:tbl></w:body></w:document>",
    f'<w:document xmlns:w="{_NS_W}"><w:body><w:p><w:t>\u3000x\u3000</w:t>'
    '<w:t>' + chr(0x1F600) + '</w:t></w:p></w:body></w:document>',
]
_TEXT_FILES = ["", "a", "a\n", "a\r\n", "a\r\nb\rc\n\n", "\n", "\r", "x\n\r\n", "😀\n\x85\u2028y"]


def _cases() -> list:
    cases: list = []
    cases += [["bytesRepr", [_b(b)]] for b in _BYTES]
    cases += [["utf8Scan", [_b(b), final]] for b in _UTF8 for final in (True, False)]
    cases += [["decodeUtf8", [_b(b)]] for b in _UTF8 if b.decode("utf-8", "ignore").encode() == b]
    cases += [["utf8Prefix", [_b(b), final]] for b in _UTF8 for final in (True, False)]
    cases += [["textRows", [t]] for t in _TEXT_FILES]
    cases += _sheet_cases()
    cases += [["sharedStringTexts", [_b(x.encode())]] for x in _SST]
    cases += [["paragraphRows", [_b(x.encode())]] for x in _DOCS]
    cases += [["utf8Length", [s]] for s in _STRINGS]
    cases += [
        ["utf8Cut", [s, n]] for s in _STRINGS[:7] for n in range(len(s.encode()) + 2)
    ]
    cases += [["pySplit", [s]] for s in _WS] + [["pySplitlines", [s]] for s in _WS]
    cases += [["pyInt", [s]] for s in _INTS]
    cases += [["htmlHead", [s]] for s in _HEADS]
    cases += [["pyNormalizeEncoding", [s]] for s in _LABELS]
    cases += [["pyCodecModule", [s]] for s in _LABELS]
    simple = ["utf-8", "latin-1", "cp1252", "ascii", "nonsense", "utf-8-sig"]
    cases += [["decodeCharset", [_b(t), label]] for t in _TEXTS for label in simple]
    cases += [["decodeBody", [_b(t), label]] for t in _TEXTS for label in simple]
    cases += [["decodeBody", [None, "utf-8"]], ["decodeBody", [_b(b"x"), None]]]
    cases += [["crc32", [_b(b)]] for b in (b"", b"a", b"hello world", bytes(range(256)) * 9)]
    cases += [["decodeQuotedPrintable", [_b(b)]] for b in _QP]
    cases += [["a2bUu", [_b(b)]] for b in _UU]
    cases += [["decodeUu", [_b(b)]] for b in _UU_BODIES]
    cases += [["parseXml", [_b(b)]] for b in _XML]
    cases += [["unescape", [s]] for s in _HTML] + [["htmlRows", [s]] for s in _HTML]
    cases += [["mimeLeaves", [_b(b)]] for b in _MIME]
    cases += [["normJoin", list(p)] for p in _PATHS]
    cases += [["relsMemberOf", [m]] for m in _MEMBERS + _ODD_MEMBERS]
    cases += [["posixDirname", [m]] for m in _MEMBERS]
    # `relTargets` composes the two; at a top-level member their halves differ (`.` / `''`).
    cases += [["relTarget", [m, t]] for m in _MEMBERS + _ODD_MEMBERS for t in _TARGETS]
    good = _zip([("d/", b""), ("d/a.xml", b"<a/>"), ("x.bin", b"\x00" * 100)])
    stored = _zip([("s.txt", b"stored")], zipfile.ZIP_STORED)
    for data in (good, stored):
        cases += [["zip", [_b(data), "namelist"]], ["zip", [_b(data), "infolist"]]]
    cases += [["zip", [_b(good), "has", n]] for n in ("d/a.xml", "nope")]
    cases += [["zip", [_b(good), "declaredSize", n]] for n in ("x.bin", "nope")]
    cases += [["zip", [_b(good), "read", n]] for n in ("d/a.xml", "x.bin", "nope")]
    cases += [["zip", [_b(stored), "read", "s.txt"]], ["zip", [_b(b"not a zip"), "namelist"]]]
    cases += [["zip", [_b(good), "close"]]]
    return cases


# Seam answers this probe found differing between the two halves, each kept per side by the seam
# (no Python answer moves without a ruling) and reported UNRULED:
KNOWN: set[str] = {
    # `pyInt` past 2**53: Node's number is a float, Python's `int()` exact. Unobservable in the
    # reader: every use (`numFmtId`, a style index, a shared-string index, a part key) is a
    # lookup both sides miss at that size, and none is printed.
    "pyInt('999999999999999999999999999999',): node 1e+30 python 999999999999999999999999999999",
    # DZ4 (J96-1, pinned in `reader_j96.pins.json`): a rel Target ending in `/`.
    "normJoin('xl', 'worksheets/sheet1.xml/'): node 'xl/worksheets/sheet1.xml/' python "
    "'xl/worksheets/sheet1.xml'",
    # NEW in J96-4, UNRULED: Node's `posix.join` normalises the `.rels` path of a member whose
    # name carries `.` or `..` segments, `posixpath.join` does not. Reachable only through a
    # crafted package: a `/`-rooted sheet Target is used as written, so a zip holding a member
    # literally named `xl/./worksheets/sheet1.xml` has its drawing rels looked up at two paths.
    "relsMemberOf('xl/./worksheets/sheet1.xml',): node 'xl/worksheets/_rels/sheet1.xml.rels' "
    "python 'xl/./worksheets/_rels/sheet1.xml.rels'",
    "relsMemberOf('xl/../xl/a.xml',): node 'xl/_rels/a.xml.rels' python "
    "'xl/../xl/_rels/a.xml.rels'",
}


def test_every_seam_answers_the_same_on_both_sides():
    differ = _compare(_cases())
    assert [d for d in differ if d not in KNOWN] == []
    # A pin that stops differing is stale: it must be taken out, not carried.
    assert sorted(KNOWN - set(differ)) == []


def test_the_probe_sees_a_seam_that_answers_differently(monkeypatch):
    """Red proof: a Python half that is off by one byte is caught, so the green above is real."""
    monkeypatch.setitem(_PY, "crc32", lambda buf, *_: zlib.crc32(bytes(buf)) ^ 1)
    differ = _compare([["crc32", [_b(b"hello world")]]])
    assert len(differ) == 1 and differ[0].startswith("crc32")


def test_the_generated_reader_reaches_every_seam_through_its_row():
    """Each name above is a row's `py_name`, the one the generated module imports."""
    from bantamkit._generated import docread as generated

    for name in ("DocZipReader", "DocXmlElement", "DocBadZipFile", "DocXmlParseError"):
        assert getattr(generated, name) is getattr(A, name)
    for fn in _PY.values():
        assert getattr(generated, fn.__name__, fn) is fn


def test_the_probe_sees_a_walk_that_answers_differently(monkeypatch):
    """Red proof for the J96-P walks: a column fold off by one in the Python half is caught."""
    monkeypatch.setattr(A, "_doc_column", lambda ref, fallback: (fallback + 1, ""))
    differ = _compare(_sheet_cases()[:20])
    assert differ and all(d.startswith("sheetTally") for d in differ)


# --------------------------------------------------------------- the reader closes its zips

DATA = REPO / "runtime-py" / "tests" / "data" / "docread"


def _workbook(path: Path, sheet_target: str) -> Path:
    workbook = (
        f'<workbook xmlns="{_NS_S}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/'
        '2006/relationships"><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>'
    )
    rels = (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f'<Relationship Id="rId1" Target="{sheet_target}"/></Relationships>'
    )
    sheet = _sheet([['r="A1" t="inlineStr"><is><t>hello</t></is></c>']])
    path.write_bytes(
        _zip([("xl/workbook.xml", workbook.encode()), ("xl/_rels/workbook.xml.rels", rels.encode()),
              ("xl/worksheets/sheet1.xml", sheet)])
    )  # fmt: skip
    return path


def _readers_left_open(tmp_path: Path, monkeypatch) -> tuple[list, list]:
    """Every `ZipReader` the reader opens over a set of zips that read, refuse and raise, and
    the readers still holding a file afterwards. The exceptions are KEPT (their tracebacks hold
    the frames), so a reader only the collector would have closed is still open here."""
    from bantamkit import docread

    opened: list = []
    real = A.DocZipReader.open

    def recording(path, *rest):
        reader = real(path, *rest)
        opened.append(reader)
        return reader

    monkeypatch.setattr(A.DocZipReader, "open", staticmethod(recording))
    good = _workbook(tmp_path / "good.xlsx", "worksheets/sheet1.xml")
    missing = _workbook(tmp_path / "missing.xlsx", "worksheets/nowhere.xml")
    plain = tmp_path / "plain.zip"
    plain.write_bytes(_zip([("a.txt", b"not a package")]))
    files = [good, missing, plain] + sorted(DATA.glob("*.docx")) + sorted(DATA.glob("*.xlsx"))
    files += [DATA / "encrypted-mimetype.odt"]
    held: list = []
    for path in files:
        for call in (docread.extract, docread.sniff, docread.extract_xlsx, docread.extract_docx):
            try:
                held.append(call(path))
            except docread.DocumentReadError as error:
                held.append(error)
    return opened, [reader for reader in opened if reader._zf.fp is not None]


def test_the_reader_closes_every_zip_it_opens(tmp_path, monkeypatch):
    """J96-P: the hand-written reader opened every zip in a `with` block (`_zip_kind`,
    `extract_xlsx`, `extract_docx`); the generated one closes its `ZipReader` the same way
    (`ZipReader.close`), on a read, a refusal and a raise alike."""
    opened, left = _readers_left_open(tmp_path, monkeypatch)
    assert len(opened) > 40
    assert left == []


def test_the_close_check_sees_a_reader_left_open(tmp_path, monkeypatch):
    """Red proof: with `close` a no-op the same calls leave readers open, so the green is real."""
    monkeypatch.setattr(A.DocZipReader, "close", lambda self, *_: None)
    _, left = _readers_left_open(tmp_path, monkeypatch)
    assert left


def test_no_resource_warning_under_w_error(tmp_path):
    """The reads above under `-W error` in a child (a `ResourceWarning` would be an error)."""
    import sys

    good = _workbook(tmp_path / "good.xlsx", "worksheets/sheet1.xml")
    missing = _workbook(tmp_path / "missing.xlsx", "worksheets/nowhere.xml")
    script = (
        "import gc, sys\n"
        "from bantamkit import docread\n"
        "held = []\n"
        "for p in sys.argv[1:]:\n"
        "    for call in (docread.extract, docread.sniff, docread.extract_xlsx):\n"
        "        try:\n"
        "            held.append(call(p))\n"
        "        except docread.DocumentReadError as error:\n"
        "            held.append(error)\n"
        "del held\n"
        "gc.collect()\n"
        "print('ok')\n"
    )
    paths = [str(good), str(missing)]
    paths += [str(DATA / "bad-crc.docx"), str(DATA / "encrypted-mimetype.odt")]
    got = subprocess.run(
        [sys.executable, "-W", "error", "-X", "dev", "-c", script, *paths],
        capture_output=True,
        encoding="utf-8",
        timeout=120,
    )
    assert got.returncode == 0 and got.stdout.strip() == "ok", got.stderr[-3000:]
