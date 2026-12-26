"""#316 G8 (J96-4): each of docread's seams answers the same on both sides of its adapter row.

`runtime-ts/src/docseams.ts` is not compiled. Each function the generated reader reaches there is an
`[[adapter]]` row (`tools/crabpot-bantamkit/crabpot.toml`) whose Python half is the hand-written
reader's own primitive (`zipfile` / `zlib`, expat, `html.parser`, `email`, CPython's codecs). This
asks the Node half (`runtime-ts/dist/docseams.js`) and the Python half
(`bantamkit._generated._crabpot_adapters`) the same questions and holds the answers equal, OUTSIDE
the divergences J96-1 pinned UNRULED (DZ1-DZ4, DX1-DX7, DC1-DC6, DH1: `reader_j96.pins.json`,
`charsets_j96.pins.json`), which the inputs here stay clear of. `KNOWN` lists the seam answers
this probe found differing; each is a pin, not a pass.

Needs `node` and a built `runtime-ts/dist`; skips without them (the docread suite is the gate
that always runs both sides).
"""

from __future__ import annotations

import base64
import io
import itertools
import json
import shutil
import subprocess
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path

import pytest

from bantamkit._generated import _crabpot_adapters as A
from bantamkit._generated import docread as G
from bantamkit._generated.doclimits import MIME_LIMITS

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
# back in one plain shape (Buffer -> {"b"}, an XmlElement -> its tree, a throw -> {"raised": [its
# class name, its message]}). J98-X: a raise used to be compared by the fact of it (`{"raised":
# true}`), so a half that raised the wrong class or sentence (Python DZ3, the UTF-7 label, Node's
# amplification guard) still matched; and an XmlElement is shaped as a FLAT list of its elements
# in document order (`{"tree": [[depth, tag, attrs, text], ...]}`), walked without recursion on
# both sides, so a 30,000-deep document is compared by its tree rather than by the probe's own
# stack overflow (which both `JSON.stringify` and `json.loads` hit on a nested shape).
_NODE = r"""
import * as s from %s;
// The four walks are `docread.ts`'s own, compiled since J105-PT96.
import * as r from %s;
const cases = JSON.parse(await new Promise((ok) => {
  let t = ''; process.stdin.on('data', (c) => (t += c)); process.stdin.on('end', () => ok(t));
}));
const arg = (a) => (a && typeof a === 'object' && 'b' in a ? Buffer.from(a.b, 'base64') : a);
const tree = (root) => {
  const flat = [];
  const todo = [[root, 0]];
  while (todo.length) {
    const [e, depth] = todo.pop();
    flat.push([depth, e.tag, [...e.attrs.entries()], e.text]);
    for (let i = e.children.length - 1; i >= 0; i--) todo.push([e.children[i], depth + 1]);
  }
  return { tree: flat };
};
const shape = (v) => {
  if (v instanceof Uint8Array) return { b: Buffer.from(v).toString('base64') };
  // J103-A4: `pyInt` past 2**53 is a bigint, written as the exact integer `json.loads` reads.
  if (typeof v === 'bigint') return JSON.rawJSON(v.toString());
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
      return shape({ tally: r.sheetTally(s.parseXml(a[0]), a[1], a[2], budget), budget });
    }
    if (seam === 'sharedStringTexts' || seam === 'paragraphRows') {
      return shape(r[seam](s.parseXml(a[0])));
    }
    if (seam === 'textRows' || seam === 'htmlRows') return r[seam](a[0]);
    return shape(s[seam](...a));
  } catch (err) {
    // Every raise is compared by its class (the JS `name`, or the constructor's name for a
    // subclass that keeps `Error`'s) and its message, without the parser's position (` at offset
    // N`), which the reader never shows (`parsePart`).
    if (!(err instanceof Error)) return { raised: [typeof err, String(err)] };
    const cls = err.name === 'Error' && err.constructor !== Error ? err.constructor.name : err.name;
    return { raised: [cls, err.message.replace(/ at offset \d+$/, '')] };
  }
});
process.stdout.write(JSON.stringify(out));
"""

_PY = {
    "bytesRepr": A.doc_bytes_repr,
    "utf8Scan": A.doc_utf8_scan,
    "utf8Prefix": A.doc_utf8_prefix,
    "textRows": G.text_rows,
    "decodeUtf8": A.doc_decode_utf8,
    "utf8Length": A.doc_utf8_length,
    "utf8Cut": A.doc_utf8_cut,
    "pySplit": A.doc_py_split,
    "pySplitlines": A.doc_py_splitlines,
    "pyInt": A.doc_py_int,
    "pyNormalizeEncoding": A.doc_py_normalize_encoding,
    "pyCodecModule": A.doc_py_codec_module,
    "decodeCharset": A.doc_decode_charset,
    "crc32": A.doc_crc32,
    "decodeQuotedPrintable": A.doc_decode_quoted_printable,
    "a2bUu": A.doc_a2b_uu,
    "decodeUu": A.doc_decode_uu,
    "parseXml": A.doc_parse_xml,
    "unescape": A.doc_unescape,
    "htmlRows": G.html_rows,
    "mimeLeaves": A.doc_mime_leaves,
    "countBytes": A.doc_count_bytes,
    "normJoin": A.doc_norm_join,
    "relsMemberOf": A.doc_rels_member_of,
    "posixDirname": A.doc_posix_dirname,
}


def _py_tree(root) -> dict:
    """An element's tree as the Node half shapes it: flat, in document order (see `_NODE`)."""
    flat = []
    todo = [(root, 0)]
    while todo:
        e, depth = todo.pop()
        flat.append([depth, e.tag, [list(kv) for kv in e.attrib.items()], e.text or ""])
        todo.extend((c, depth + 1) for c in reversed(e))
    return {"tree": flat}


def _raised(error: BaseException) -> dict:
    """A raise as the Node half reports one: the JS `name` an adapter error class carries (the
    class name of any other) and the message as Python prints it (`str`), without expat's position
    (`: line L, column C`), which the reader never shows (`parsePart`)."""
    name = error.name if isinstance(error, A._JsError) else type(error).__name__
    message = str(error)
    return {"raised": [name, __import__("re").sub(r": line \d+, column \d+$", "", message)]}


# A port class that stands for a Python one under another name: the port's `BinasciiError`
# (docseams.ts) is `binascii.Error` (named `Error`) and the `ValueError` `_decode_uu` raises for a
# missing `begin` line, both of which `get_payload` catches as a `ValueError`; and the library
# classes the reader catches as they are (the rows' `raises`, J105-PT96).
_SAME_CLASS = {
    ("BinasciiError", "Error"),
    ("BinasciiError", "ValueError"),
    ("XmlParseError", "ParseError"),
    ("RangeError", "KeyError"),
    ("ZipMemberUnreadable", "RuntimeError"),
    ("ZipMemberUnreadable", "NotImplementedError"),
}


def _same(node, python) -> bool:
    if node == python:
        return True
    if not (isinstance(node, dict) and isinstance(python, dict)):
        return False
    if set(node) != {"raised"} or set(python) != {"raised"}:
        return False
    (n_cls, n_msg), (p_cls, p_msg) = node["raised"], python["raised"]
    return (n_cls, p_cls) in _SAME_CLASS and n_msg == p_msg


def _py_shape(value):
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"b": base64.b64encode(bytes(value)).decode()}
    if isinstance(value, A.DocXmlElement):
        return _py_tree(value)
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
                tally = G.sheet_tally(A.doc_parse_xml(real[0]), real[1], real[2], budget)
                value = {"tally": tally, "budget": budget}
            elif seam in ("sharedStringTexts", "paragraphRows"):
                walk = G.paragraph_rows if seam == "paragraphRows" else G.shared_string_texts
                value = walk(A.doc_parse_xml(real[0]))
            else:
                value = _PY[seam](*real)
            out.append(_py_shape(value))
        except Exception as error:  # noqa: BLE001 - a raise on either side is the answer compared
            out.append(_raised(error))
    return out


def _node(cases: list) -> list:
    script = _NODE % (json.dumps(DIST.as_uri()), json.dumps(DIST.with_name("docread.js").as_uri()))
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
        if not _same(n, p)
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
_INTS = [
    "0", "007", "-1", "--1", "+1", " 1", "1 ", "1_0", "١٢", "x", "", "-", "1" * 4301, "9" * 30,
    # J103-A4 (U5): either side of 2**53, both signs, and the 4,300-digit cap.
    "9007199254740991", "9007199254740992", "9007199254740993", "-9007199254740993",
    "18446744073709551616", "1" * 4300, "-" + "9" * 4300,
]
_HEADS = [
    "<!DOCTYPE html>", "<!doctype\nhtml>", "<html>", "<HTML lang=en>", "<htmlx>", "<head>",
    "<body>", "<bodyx", "x" * 3000 + "<html>", "<p>no</p>", "<html_>", "<htmlé>",
    # J96-X: the 2,048-character window, at its edge and well inside it.
    *("x" * n + "<html>" for n in (500, 511, 512, 600, 2041, 2042, 2043, 2044)),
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
    # J103-AY (J103-AR m3): an undefined entity, in text and in an attribute, and an entity
    # literal whose quote is never closed: expat's words on both sides.
    b"<a>&d;</a>", b'<a b="&d;"/>', b"<!DOCTYPE a [<!ENTITY e \"x'>]><a>&e;</a>",
    b"<!DOCTYPE a [<!ENTITY e 'x\">]><a/>", b'<!DOCTYPE a [<!ENTITY e "x]><a/>',
    b'<!DOCTYPE a SYSTEM "x><a/>',
    # J103-AY: a byte map expat converts itself keeps its 1,024-byte default-handler chunks (an
    # `&` at 1,024 bytes into an entity literal), as before M3's routing.
    *(_CHUNK_KOI8 := [
        b'<?xml version="1.0" encoding="%s"?><!DOCTYPE a [<!ENTITY d "x"><!ENTITY e "' % label
        + b"y" * 1023 + b'&d;">]><a>&e;</a>'
        for label in (b"koi8-r", b"iso-8859-5", b"cp437")
    ]),
    b'<w:d xmlns:w="urn:w"><w:p><w:t>hi</w:t></w:p></w:d>', b"<a>caf\xc3\xa9</a>", b"<a><b></a>",
    b"", b"<a>&#x41;&#66;</a>", b"<r><![CDATA[x<y]]></r>",
    # J98-2, the G8 XML rulings (DX1-DX7), both sides alike since: expat's comment rule, the
    # reserved `xml` target, any version, its amplification guard, depth, and the Shift_JIS /
    # windows-874 / UTF-7 declarations the Python half decodes as the port does.
    b"<a><!-- c -- d --></a>", b"<a><!-- c ---></a>", b"<a><!----></a>", b"<?XML x?><a/>",
    b"<!DOCTYPE a [<?xml x?>]><a/>", b"<!DOCTYPE a [<!ENTITY e '<?xml x?>'>]><a>&e;</a>",
    b'<?xml version="2.0"?><a/>', b'<?xml version=""?><a/>', b'<?xml version="1:0"?><a/>',
    b"<!DOCTYPE a [<!ENTITY a 'aaaaaaaaaa'>"
    + b"".join(b"<!ENTITY %c '%s'>" % (98 + i, b"&%c;" % (97 + i) * 10) for i in range(8))
    + b"]><a>&i;</a>",
    b"<a>" + b"<d>" * 30000 + b"</d>" * 30000 + b"</a>",
    b'<?xml version="1.0" encoding="Shift_JIS"?><a>\x93\xfa\x96\x7b</a>',
    b'<?xml version="1.0" encoding="ms932"?><a>a\x7f</a>',
    b'<?xml version="1.0" encoding="windows-874"?><a>\xe4\x81</a>',
    b'<?xml version="1.0" encoding="UTF-7"?><a/>',
    # J103-A4 (U5): the reserved target in each case at each place expat words differently.
    *(
        doc % pi
        for pi in (b"<?XML x?>", b"<?Xml?>", b"<?xml x?>", b"<?xml?>")
        for doc in (
            b"%s<a/>", b" %s<a/>", b"<!--c-->%s<a/>", b"<!DOCTYPE a [%s]><a/>", b"<a>%s</a>",
            b"<a><b>x%s</b></a>", b"<a/>%s", b"<a/> %s",
            b'<!DOCTYPE a [<!ENTITY e "%s">]><a>&e;</a>',
        )
    ),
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
    # Folded, repeated and commented headers, nested parts, a digest, a charset with no decoder.
    b"X: y\nContent-Type:\n text/plain;\n\tcharset=latin1\nContent-Type: text/html\n\n\xe9\n",
    b"Content-Type: multipart/mixed; boundary=a (((one)))\n\n--a\nContent-Type: multipart/digest;"
    b" boundary=\"b;c\"\n\n--b;c\n\nA: b\n\nx\n--b;c--\n--a\n\n--b;c\ny\n--a--\n",
    b"Content-Type: message/rfc822\r\rContent-Type: message/rfc822\r\rA: b\r\rx",
    b"Content-Type: text/plain; charset*=idna''utf-8\n\nx",
    b"Content-Type: text/plain; charset*=undefined'en'utf-8; a*0*=punycode''%41\n\nx",
    b"Content-Type: text/plain; charset*" + b"1" * 4301 + b"=x\n\nx",
]
_MIME_LIMITS = dict(MIME_LIMITS)
_TIGHT = dict(parts=3, depth=2, lines=40, header=60, headers=100, marks=8, comments=2)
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


def _sheet(rows: list[list[str]], number: str = "") -> bytes:
    """A worksheet whose rows hold these `<c>` bodies (attributes and children, as written), each
    row with the attribute `r="number"` where one is given."""
    tag = f'<row r="{number}">' if number else "<row>"
    body = "".join(tag + "".join(f"<c {c}" for c in row) + "</row>" for row in rows)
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


def _column_name(index: int) -> str:
    name = ""
    index += 1
    while index:
        index, rest = divmod(index - 1, 26)
        name = chr(65 + rest) + name
    return name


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
            # A row that says its number places most cells without `columnIndex` (J105-PT96).
            for number in ("", "1"):
                sheet = _b(_sheet(rows, number))
                cases.append(["sheetTally", [sheet, _SHARED, _STYLES, dict(budget)]])
    zero = {"remaining": 0, "total": 0, "dropped": 0}
    cases.append(["sheetTally", [_b(_sheet([_CELLS])), [], [], zero]])
    # J96-X (J96-R's M1): rows of non-ASCII text at the budget, where a budget charged in
    # characters rather than UTF-8 bytes renders a different number of rows.
    wide = [[f'r="A{n}" t="inlineStr"><is><t>{text}</t></is></c>'] for n, text in enumerate(
        ["ééé", "€€", "😀", "ž" * 5, "x"], start=1
    )]
    for remaining in (1, 6, 7, 10, 12, 13, 17, 20, 27, 40):
        budget = {"remaining": remaining, "total": 0, "dropped": 0}
        cases.append(["sheetTally", [_b(_sheet(wide)), [], [], budget]])
    # J105-PT96: the cell after the last one is placed by comparing its reference with the next
    # column's name and the row's number. Each sheet here is one that guess could get wrong: a row
    # number that is no number, another row's, none beside a reference of letters only; cells past
    # the names made so far and past `XFD`; gaps, empty cells, small letters and a step back.
    value = "><v>7</v></c>"
    wide_row = [f'r="{_column_name(k)}1"' + value for k in range(600)]
    guesses = [
        ("", ['r="A"', 'r="B"']), ("x", ['r="Ax"', 'r="B1"']), ("1 ", ['r="A1 "', 'r="B1"']),
        ("\u0661", ['r="A\u0661"', 'r="B1"']), ("2", ['r="A1"', 'r="B2"', 'r="D2"', 'r="E2"']),
        ("1", ['r="A1"', 'r="A1"', 'r="B1"', 'r="A1"', 'r="C1"']),
        ("1", ['r="a1"', 'r="b1"', 'r="C1"']), ("11", ['r="A11"', 'r="B1"', 'r="B11"']),
        ("1", ['r="XFC1"', 'r="XFD1"', 'r="XFE1"', 'r="XFF1"']),
    ]
    big = {"remaining": 1 << 24, "total": 0, "dropped": 0}
    rows = [(number, [ref + value for ref in refs]) for number, refs in guesses]
    rows += [("1", wide_row), ("1", ['r="A1"/>', 'r="B1"/>'] + wide_row[2:5])]
    for text in ("a\tb", "a&#13;b", "a\nb"):
        rows.append(("1", [f'r="A1" t="str"><v>{text}</v></c>', wide_row[1]]))
    for number, cells in rows:
        # Twice each: the second row meets the names and the texts the first one left.
        cases.append(["sheetTally", [_b(_sheet([cells, cells], number)), [], [], dict(big)]])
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
    # J96-X (J96-R's M3): each break between two runs of one paragraph, where only the space it
    # renders keeps the words apart.
    f'<w:document xmlns:w="{_NS_W}"><w:body>'
    + "".join(
        f"<w:p><w:r><w:t>a</w:t>{brk}<w:t>b</w:t></w:r></w:p>"
        for brk in ("<w:cr/>", "<w:br/>", "<w:tab/>", "</w:r><w:r><w:cr/></w:r><w:r>")
    )
    + "</w:body></w:document>",
]
_TEXT_FILES = ["", "a", "a\n", "a\r\n", "a\r\nb\rc\n\n", "\n", "\r", "x\n\r\n", "😀\n\x85\u2028y"]
# J105-PT96: every text of up to five of these.
_TEXT_FILES += ["".join(t) for n in range(1, 6) for t in itertools.product("é\r\n", repeat=n)]


_M3_LABELS = [
    "UTF-8", "ISO-8859-1", "US-ASCII", "GB18030", "EUC-KR", "ks_c_5601-1987",
    "windows-949", "korean", "utf8", "u8", "utf_8", "utf-8-sig", "cp65001", "latin1", "koi8-r",
    "mac-roman", "cp1252", "iso-8859-15", "tis-620", "cp037", "cp864", "mac_arabic", "cp932",
    "cp936", "utf-32", "UTF-7", "utf16", "iso-2022-jp", "hz", "unicode_escape", "charmap",
    "base64", "idna", "punycode", "undefined", "mbcs", "x-cp1252", "unicode11utf8", "x-made-up",
]  # fmt: skip
_M3_EUC_KR = frozenset({"EUC-KR", "ks_c_5601-1987", "windows-949", "korean"})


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
    cases += [["pyNormalizeEncoding", [s]] for s in _LABELS]
    cases += [["pyCodecModule", [s]] for s in _LABELS]
    simple = ["utf-8", "latin-1", "cp1252", "ascii", "nonsense", "utf-8-sig"]
    cases += [["decodeCharset", [_b(t), label]] for t in _TEXTS for label in simple]
    # J98-X: G8 DC3-DC5 (ruled "Node (UTF-8)"): the text codecs the reader reads as UTF-8, on
    # bytes each codec would read otherwise or refuse (an escape, a lone surrogate's escape, a
    # truncated escape, punycode digits, a latin-1 byte).
    utf8_read = ["unicode_escape", "raw_unicode_escape", "charmap", "punycode"]
    escapes = [b"caf\\u00e9", b"\\ud800", b"\\x", b"abc-def", "caf\u00e9".encode() + b" \xe9"]
    cases += [["decodeCharset", [_b(t), label]] for t in _TEXTS + escapes for label in utf8_read]
    cases += [["crc32", [_b(b)]] for b in (b"", b"a", b"hello world", bytes(range(256)) * 9)]
    cases += [["decodeQuotedPrintable", [_b(b)]] for b in _QP]
    cases += [["a2bUu", [_b(b)]] for b in _UU]
    cases += [["decodeUu", [_b(b)]] for b in _UU_BODIES]
    cases += [["parseXml", [_b(b)]] for b in _XML]
    # J103-AY (J103-AR M3): a declared encoding answers alike under every kind of name: expat's own,
    # the DX5 routing (GB18030, EUC-KR), UTF-8's other names, a byte map expat accepts or refuses,
    # a multi-byte, stateful or transform codec, a WHATWG-only label and a name no codec knows.
    # A lone 0x81 under an EUC-KR label is the table residue (job E2, pinned in `--suite docread`).
    for label in _M3_LABELS:
        bodies = (b"abc", b"\xe9", b"\xc3\xa9", b"\xc7\xcf", b"\x81")
        for body in bodies[:4] if label in _M3_EUC_KR else bodies:
            data = b'<?xml version="1.0" encoding="' + label.encode() + b'"?><a>' + body + b"</a>"
            cases += [["parseXml", [_b(data)]]]
    # J98-X: G8 DX2 (ruled "Python": an iterative walk; Node must not overflow): each walk the
    # reader runs over a part, on a tree 30,000 elements deep.
    deep = "<x>" * 30000 + "</x>" * 30000
    cases += [
        ["paragraphRows", [_b(
            f'<w:document xmlns:w="{_NS_W}"><w:body><w:p><w:r><w:t>a</w:t></w:r>{deep}</w:p>'
            f"<w:p><w:r><w:t>b</w:t></w:r></w:p></w:body></w:document>".encode()
        )]],
        ["sharedStringTexts", [_b(f'<sst xmlns="{_NS_S}"><si><t>a</t>{deep}</si></sst>'.encode())]],
        ["sheetTally", [
            _b(_sheet([[f'r="A1" t="inlineStr"><is><t>a</t>{deep}</is></c>',
                        'r="B1"><v>2</v></c>']])),
            [], [], {"remaining": 1 << 24, "total": 0, "dropped": 0},
        ]],
    ]  # fmt: skip
    cases += [["unescape", [s]] for s in _HTML] + [["htmlRows", [s]] for s in _HTML]
    cases += [["mimeLeaves", [_b(b), _MIME_LIMITS]] for b in _MIME]
    cases += [["mimeLeaves", [_b(b), _TIGHT]] for b in _MIME]
    for name, most in _TIGHT.items():
        cases += [["mimeLeaves", [_b(b), {**_MIME_LIMITS, name: most}]] for b in _MIME]
    cases += [["countBytes", [_b(b), p]] for b in _MIME for p in ("\n", "--", "=", "aa", "\xe9")]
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
    # J103-A4 (U5): the KeyError's `str` quotes the sentence, whichever quote the name takes.
    for name in ("it's", "a\"b'c", "\u00e9\\x"):
        cases += [["zip", [_b(good), "read", name]], ["zip", [_b(good), "declaredSize", name]]]
    cases += [["zip", [_b(stored), "read", "s.txt"]], ["zip", [_b(b"not a zip"), "namelist"]]]
    # J98-2 (G8 DZ1-DZ3, ruled 2026-12-10): the local-header name check, the NUL cut and a name
    # flagged UTF-8 that is not, each on the `ZipReader` row's two halves.
    for data, calls in _j98_zips():
        cases += [["zip", [_b(data), *call]] for call in calls]
    cases += [["zip", [_b(good), "close"]]]
    return cases


def _renamed(data: bytes, old: bytes, new: bytes, count: int = -1) -> bytes:
    """`data` with `old` replaced by the same-length `new` (`count` times; 1: the local header)."""
    assert len(old) == len(new)
    return data.replace(old, new, count)


def _j98_zips() -> list[tuple[bytes, list[list]]]:
    """Zips for the J98-2 zip rulings and the calls asked of each."""
    base = _zip([("xl/a.xml", b"<a/>"), ("xl/media/a_b.png", b"png"), ("x/\u00e9.xml", b"<e/>")])
    local_differs = _renamed(base, b"xl/a.xml", b"xl/b.xml", 1)
    nul = _renamed(base, b"a_b.png", b"a\x00b.png")
    not_utf8 = _renamed(base, "\u00e9".encode(), b"\xff\xfe")
    local_not_utf8 = _renamed(base, "\u00e9".encode(), b"\xff\xfe", 1)
    every = [["namelist"], ["infolist"], ["has", "xl/media/a"], ["read", "xl/a.xml"]]
    return [
        (local_differs, [["namelist"], ["read", "xl/a.xml"], ["read", "x/\u00e9.xml"]]),
        (nul, every + [["read", "xl/media/a"], ["declaredSize", "xl/media/a"]]),
        (not_utf8, every),
        (local_not_utf8, [["namelist"], ["read", "x/\u00e9.xml"], ["read", "xl/a.xml"]]),
    ]


# Seam answers this probe found differing between the two halves, each kept per side by the seam
# (no Python answer moves without a ruling) and reported UNRULED. None since J103-A4 (J102-A U5):
# `pyInt` past 2**53 is exact on Node too (a bigint), Node refuses a reserved `<?XML?>` target in
# expat's words, and a missing zip member's message is the KeyError's quoted `str` on both
# (until then `_quoted_key_error` excused exactly that).
KNOWN: set[str] = set()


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
    """Red proof for the walks: a compiled one whose shared-string index is off is caught."""
    monkeypatch.setattr(G, "doc_py_int", lambda text, *_: 1)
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


def _bad_name_zip(path: Path, first: tuple[str, bytes]) -> Path:
    """A zip whose FIRST member's local header sets flag 0x800 (UTF-8 name) over a name whose last
    byte is 0xFF. The central directory is clean, so the archive opens and lists; reading that
    member makes `zipfile` raise `UnicodeDecodeError`, an error no `catch` of the reader holds
    (J96-R's finding 1: `zipKind` closed only inside its `catch`)."""
    import struct

    raw = bytearray(_zip([first], zipfile.ZIP_STORED))
    at = raw.find(b"PK\x03\x04")
    struct.pack_into("<H", raw, at + 6, struct.unpack_from("<H", raw, at + 6)[0] | 0x800)
    raw[at + 30 + struct.unpack_from("<H", raw, at + 26)[0] - 1] = 0xFF
    path.write_bytes(bytes(raw))
    return path


def _close_files(tmp_path: Path) -> list[Path]:
    good = _workbook(tmp_path / "good.xlsx", "worksheets/sheet1.xml")
    missing = _workbook(tmp_path / "missing.xlsx", "worksheets/nowhere.xml")
    plain = tmp_path / "plain.zip"
    plain.write_bytes(_zip([("a.txt", b"not a package")]))
    files = [good, missing, plain] + sorted(DATA.glob("*.docx")) + sorted(DATA.glob("*.xlsx"))
    files += [DATA / "encrypted-mimetype.odt"]
    # Reads that raise what no `catch` holds: the mimetype `sniff` reads, the document part
    # `extract_docx` reads, the workbook `extract_xlsx` reads.
    files += [
        _bad_name_zip(
            tmp_path / "u-mimetype.odt", ("mimetype", b"application/vnd.oasis.opendocument.text")
        ),
        _bad_name_zip(tmp_path / "u-doc.docx", ("word/document.xml", b"<d/>")),
        _bad_name_zip(tmp_path / "u-wb.xlsx", ("xl/workbook.xml", b"<w/>")),
    ]  # fmt: skip
    return files


_CALLS = ("extract", "sniff", "extract_xlsx", "extract_docx")


def _readers_left_open(
    tmp_path: Path, monkeypatch, files: list[Path] | None = None
) -> tuple[list, list, set]:
    """Every `ZipReader` the reader opens over a set of zips that read, refuse and raise, the
    readers still holding a file afterwards, and the exception classes the calls raised. The
    exceptions are KEPT (their tracebacks hold the frames), so a reader only the collector would
    have closed is still open here."""
    from bantamkit import docread

    opened: list = []
    real = A.DocZipReader.open

    def recording(path, *rest):
        reader = real(path, *rest)
        opened.append(reader)
        return reader

    monkeypatch.setattr(A.DocZipReader, "open", staticmethod(recording))
    held: list = []
    raised: set = set()
    for path in files if files is not None else _close_files(tmp_path):
        for name in _CALLS:
            try:
                held.append(getattr(docread, name)(path))
            except Exception as error:  # noqa: BLE001 - every class the reader lets out is held
                raised.add(type(error).__name__)
                held.append(error)
    return opened, [reader for reader in opened if reader._zf.fp is not None], raised


def test_the_reader_closes_every_zip_it_opens(tmp_path, monkeypatch):
    """J96-P: the hand-written reader opened every zip in a `with` block (`_zip_kind`,
    `extract_xlsx`, `extract_docx`); the generated one closes its `ZipReader` the same way
    (`ZipReader.close`), on a read, a refusal and a raise alike. J96-X: a raise that is not a
    `DocumentReadError` included (`UnicodeDecodeError` out of `zipfile`, which `zipKind`'s
    `catch` does not hold)."""
    opened, left, raised = _readers_left_open(tmp_path, monkeypatch)
    assert len(opened) > 40
    assert {"DocumentReadError", "UnicodeDecodeError"} <= raised
    assert left == []


# Every class a member read can raise past the reader's own `catch`es (they hold `_JsError`s,
# `OSError` and the classes the `ZipReader` row's `raises` names), and three it does hold, injected
# at the one call every read goes through.
_INJECTED = [
    UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte"),
    ValueError("injected"),
    EOFError("injected"),
    RuntimeError("injected"),
    MemoryError("injected"),
    RecursionError("injected"),
    KeyboardInterrupt(),
    OSError(5, "injected"),
    zipfile.BadZipFile("injected"),
]


@pytest.mark.parametrize("error", _INJECTED, ids=lambda e: type(e).__name__)
@pytest.mark.parametrize(
    "member", ["mimetype", "word/document.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"]
)
def test_a_read_that_raises_anything_closes_its_zip(tmp_path, monkeypatch, member, error):
    """J96-X: whatever a member read raises, at whichever read (`zipKind`'s mimetype, the
    document part, the workbook, a sheet), every reader `sniff` / `extract` / `extract_xlsx` /
    `extract_docx` opened is closed when the exception leaves, while the caller still holds it."""
    real = A._doc_zip_read

    def failing(zf, name):
        if name == member:
            raise error
        return real(zf, name)

    monkeypatch.setattr(A, "_doc_zip_read", failing)
    odt = tmp_path / "doc.odt"
    odt.write_bytes(
        _zip([("mimetype", b"application/vnd.oasis.opendocument.text"), ("content.xml", b"<c/>")])
    )
    docx = tmp_path / "doc.docx"
    docx.write_bytes(_zip([("word/document.xml", f'<w:document xmlns:w="{_NS_W}"/>'.encode())]))
    files = [odt, docx, _workbook(tmp_path / "book.xlsx", "worksheets/sheet1.xml")]
    held: list = []
    opened: list = []
    real_open = A.DocZipReader.open

    def recording(path, *rest):
        reader = real_open(path, *rest)
        opened.append(reader)
        return reader

    monkeypatch.setattr(A.DocZipReader, "open", staticmethod(recording))
    from bantamkit import docread

    hit = 0
    for path in files:
        for name in _CALLS:
            try:
                held.append(getattr(docread, name)(path))
            except BaseException as caught:  # noqa: BLE001 - KeyboardInterrupt is one of them
                hit += caught is error
                held.append(caught)
    # `zipKind`'s `catch` holds an `OSError` (a damaged zip, no raise); every other class leaves.
    # The classes the row declares are the reader's own refusal now, over the library's exception.
    declared = type(error) in (RuntimeError, zipfile.BadZipFile)
    if declared:
        assert not hit
        assert member == "mimetype" or any(
            isinstance(h, docread.DocumentReadError) and h.__context__ is error for h in held
        )
    else:
        assert hit or (member == "mimetype" and isinstance(error, OSError)), member
    assert [r for r in opened if r._zf.fp is not None] == []


def test_the_close_check_sees_a_reader_left_open(tmp_path, monkeypatch):
    """Red proof: with `close` a no-op the same calls leave readers open, so the green is real."""
    monkeypatch.setattr(A.DocZipReader, "close", lambda self, *_: None)
    _, left, _ = _readers_left_open(tmp_path, monkeypatch)
    assert left


_FD_PROBE = """
import gc, os, sys
from bantamkit import docread
gc.disable()
fds = "/proc/self/fd" if os.path.isdir("/proc/self/fd") else "/dev/fd"
count = lambda: len(os.listdir(fds))
if sys.argv[1] == "noop-close":
    from bantamkit._generated import _crabpot_adapters as A
    A.DocZipReader.close = lambda self, *_: None
before = count()
held = []
for _ in range(5):
    for p in sys.argv[2:]:
        for call in (docread.extract, docread.sniff, docread.extract_xlsx, docread.extract_docx):
            try:
                held.append(call(p))
            except Exception as error:
                held.append(error)
print(count() - before)
"""


def _fds_left(tmp_path: Path, mode: str) -> int:
    import os
    import sys

    if not (os.path.isdir("/proc/self/fd") or os.path.isdir("/dev/fd")):
        pytest.skip("no per-process fd directory on this host")
    files = [str(p) for p in _close_files(tmp_path)]
    got = subprocess.run(
        [sys.executable, "-c", _FD_PROBE, mode, *files],
        capture_output=True,
        encoding="utf-8",
        timeout=120,
    )
    assert got.returncode == 0, got.stderr[-3000:]
    return int(got.stdout.strip())


def test_no_file_descriptor_outlives_a_read(tmp_path):
    """J96-X, replacing a `-W error` check that could not fail (`ZipFile.__del__` closes its file
    without a `ResourceWarning`, so it stayed green with `close` a no-op): in a child with the
    collector off, every outcome KEPT (documents and exceptions alike), the process holds no more
    file descriptors after five rounds of reads than before them."""
    assert _fds_left(tmp_path, "real") == 0


def test_the_fd_count_sees_a_reader_left_open(tmp_path):
    """Red proof: the same child with `ZipReader.close` a no-op ends holding descriptors."""
    assert _fds_left(tmp_path, "noop-close") > 0


# ------------------------------------------------- the refusal's identity (J96-X, item 4)


def _patched_zip(path, member, *, method=None, flag=None, corrupt=False):
    """A one-member-plus-types zip whose `member` header is patched as asked."""
    import struct

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr(member, "<w:document>" + "x" * 400 + "</w:document>")
    data = bytearray(buf.getvalue())
    name = member.encode()
    headers = ((b"PK\x03\x04", 6, 8, 26, 30), (b"PK\x01\x02", 8, 10, 28, 46))
    for sig, flag_at, method_at, name_len_at, head in headers:
        at = data.find(sig)
        while at >= 0:
            length = struct.unpack_from("<H", data, at + name_len_at)[0]
            if bytes(data[at + head : at + head + length]) == name:
                if method is not None:
                    struct.pack_into("<H", data, at + method_at, method)
                if flag is not None:
                    struct.pack_into("<H", data, at + flag_at, flag)
                if corrupt and sig == b"PK\x03\x04":
                    extra = struct.unpack_from("<H", data, at + 28)[0]
                    start = at + 30 + length + extra
                    data[start : start + 8] = b"\xff" * 8
            at = data.find(sig, at + 1)
    path.write_bytes(bytes(data))
    return path


def _refusals(tmp_path):
    (tmp_path / "notzip.docx").write_bytes(b"PK\x03\x04 not a zip at all")
    with zipfile.ZipFile(tmp_path / "nodoc.docx", "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
    with zipfile.ZipFile(tmp_path / "badxml.docx", "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document")
    _patched_zip(tmp_path / "method.docx", "word/document.xml", method=99)
    _patched_zip(tmp_path / "encrypted.docx", "word/document.xml", flag=0x1)
    _patched_zip(tmp_path / "damaged.docx", "word/document.xml", corrupt=True)
    return {
        "notzip.docx": "zipfile.BadZipFile",
        "nodoc.docx": "builtins.KeyError",
        "badxml.docx": "xml.etree.ElementTree.ParseError",
        "method.docx": "builtins.NotImplementedError",
        "encrypted.docx": "builtins.RuntimeError",
        "damaged.docx": "zlib.error",
    }


@pytest.mark.parametrize(
    "name",
    ["notzip.docx", "nodoc.docx", "badxml.docx", "method.docx", "encrypted.docx", "damaged.docx"],
)
def test_a_refusal_is_raised_from_none_over_the_library_error(tmp_path, name):
    """As the hand-written `_open` / `_read` / `_parse` raised it: `from None`, inside the
    handler of the library's own exception, so `__suppress_context__` is True and
    `__context__` is that exception (`refusalFrom` / `missingMember`, `docseams.ts`)."""
    from bantamkit import docread

    expected = _refusals(tmp_path)[name]
    with pytest.raises(docread.DocumentReadError) as caught:
        docread.extract_docx(tmp_path / name)
    error = caught.value
    context = error.__context__
    assert error.__suppress_context__ is True
    assert error.__cause__ is None
    assert f"{type(context).__module__}.{type(context).__qualname__}" == expected


def test_the_refusal_class_is_named_as_bantamkit_docread(tmp_path):
    """`__module__`, a traceback's last line and a pickle say `bantamkit.docread`, as the
    hand-written class did; a pickled refusal comes back the same class, message and args."""
    import pickle
    import traceback

    from bantamkit import docread

    _refusals(tmp_path)
    assert docread.DocumentReadError.__module__ == "bantamkit.docread"
    with pytest.raises(docread.DocumentReadError) as caught:
        docread.extract(tmp_path / "nodoc.docx")
    error = caught.value
    last = traceback.format_exception_only(type(error), error)[-1]
    assert last == f"bantamkit.docread.DocumentReadError: {error}\n"
    assert repr(error) == f"DocumentReadError({str(error)!r})"
    back = pickle.loads(pickle.dumps(error))
    assert type(back) is docread.DocumentReadError
    assert (str(back), back.args) == (str(error), error.args)


# ------------------------------------- a hand-built Document the reader never builds (J96-X, 5)


def _hand_built():
    from bantamkit import docread

    intname = docread.Document(
        "xlsx",
        (docread.Part("zero", 0, ("z",)), docread.Part(0, 1, ("a",)), docread.Part(1, 2, ("b",))),
    )
    nonename = docread.Document(
        "xlsx", (docread.Part(None, 0, ("n",)), docread.Part("None", 1, ("s",)))
    )
    return intname, nonename


def _answer(doc, key):
    from bantamkit import docread

    try:
        found = doc.part(key)
    except docread.DocumentReadError as exc:
        return ("DocumentReadError", str(exc))
    return (found.name, found.index)


@pytest.mark.parametrize(
    ("which", "key", "expected"),
    [
        ("intname", 0, (0, 1)),
        ("intname", 1, (1, 2)),
        ("intname", 2, (1, 2)),
        ("intname", "1", (0, 1)),
        ("intname", True, (1, 2)),
        ("nonename", 0, (None, 0)),
        ("nonename", 1, ("None", 1)),
        ("nonename", "1", ("None", 1)),
        ("nonename", True, ("None", 1)),
    ],
)
def test_a_hand_built_document_answers_part_as_the_hand_written_reader(which, key, expected):
    """`Document.part` over parts named `None` or by an `int` (f32caa4a's answers, J96-R's
    `partnames.txt`): a name `==` the key wins, then an index."""
    intname, nonename = _hand_built()
    assert _answer(intname if which == "intname" else nonename, key) == expected


def test_page_asks_the_document_for_its_part_and_measures_rows_as_python_did():
    """`page(None)` fails on `doc.part` (`'part'`, not `'parts'`); a row that is not a `str`
    fails on `row.encode()` (`'encode'`, not `'isascii'`), as the hand-written `page` did."""
    from bantamkit import docread

    with pytest.raises(AttributeError, match="has no attribute 'part'"):
        docread.page(None)
    doc = docread.Document("text", (docread.Part("document", 0, (1, 2)),))
    with pytest.raises(AttributeError, match="has no attribute 'encode'"):
        docread.page(doc)

    class Own(docread.Document):
        def part(self, key):
            return self.parts[-1]

    own = Own("text", (docread.Part("a", 0, ("x",)), docread.Part("b", 1, ("y",))))
    assert docread.page(own, "a").rows == ("y",)


# ------------------------------------------------ a recording run is never a gate (J96-X, 7)


def test_a_run_that_records_pins_says_so_last_and_fails(tmp_path):
    """`BANTAMKIT_J96_RECORD` writes pins instead of comparing them, so every pinned case passes
    by construction: the run says `RECORD MODE ... NOT a gate` last and exits 3."""
    import os
    import sys

    root = Path(__file__).resolve().parents[2]
    env = {**os.environ, "BANTAMKIT_J96_RECORD": str(tmp_path / "pins.json"), "HOME": str(tmp_path)}
    got = subprocess.run(
        [
            NODE,
            str(root / "tools/conformance/run.mjs"),
            *("--suite", "version", "--python", sys.executable),
        ],
        capture_output=True,
        encoding="utf-8",
        env=env,
        cwd=root,
    )
    assert got.returncode == 3, got.stdout[-2000:] + got.stderr[-2000:]
    last = got.stdout.strip().splitlines()[-1]
    assert last.startswith("RECORD MODE (BANTAMKIT_J96_RECORD=") and "NOT a gate" in last


# ------------------------------------- the optional members' error set (J96-X, item 3)


@pytest.mark.parametrize(
    "error",
    [
        ET.ParseError("x"),
        KeyError("x"),
        OSError("x"),
        RuntimeError("x"),
        NotImplementedError("x"),
        zipfile.BadZipFile("x"),
        zlib.error("x"),
    ],
    ids=lambda e: type(e).__name__,
)
def test_an_optional_member_forgives_every_error_the_hand_written_reader_forgave(error):
    """`isUnreadableOptional`'s Python half is the hand-written `_UNREADABLE_OPTIONAL` tuple:
    `(ET.ParseError, KeyError, OSError, RuntimeError, zipfile.BadZipFile, zlib.error)`."""
    assert A.doc_is_unreadable_optional(error) is True
    assert A.doc_is_unreadable_optional(ValueError("x")) is False


def test_a_byte_map_expat_converts_keeps_its_chunked_literals() -> None:
    """J103-AY: the documents M3's first routing moved on both sides at once (252 of A4's calls):
    expat converts a byte map itself, so an `&` 1,024 bytes into a literal is refused as before."""
    from bantamkit._generated._crabpot_adapters import DocXmlParseError, doc_parse_xml

    for body in _CHUNK_KOI8:
        with pytest.raises(DocXmlParseError) as caught:
            doc_parse_xml(body)
        assert str(caught.value).startswith('undefined entity &d;"'), str(caught.value)


# ------------------------------------------------ the compiled helpers that were seams (#316 PT20)

_READER = REPO / "runtime-ts" / "dist" / "docread.js"

_NODE_HELPERS = r"""
import * as r from %s;
import * as s from %s;
const cases = JSON.parse(await new Promise((ok) => {
  let t = ''; process.stdin.on('data', (c) => (t += c)); process.stdin.on('end', () => ok(t));
}));
const out = cases.map(([name, args]) => {
  if (name === 'htmlHead') return r.htmlHead(args[0]);
  if (name === 'binaryControl') return r.binaryControl(args[0]);
  if (name === 'pyInt') { const n = s.pyInt(args[0]); return n === null ? null : String(n); }
  return r.decodeBody(args[0] === null ? null : Buffer.from(args[0], 'base64'), args[1]);
});
process.stdout.write(JSON.stringify(out));
"""


def _head_cases() -> list[str]:
    names = [
        "!doctype html", "!DOCTYPE\t\u3000HtMl", "!doctype\x1chtml", "!doctypehtml", "!doctype x",
        "html", "HEAD", "Body", "htm", "div", "",
    ]  # fmt: skip
    after = ["", ">", " ", "_", "a", "1", "-", "é", "\u00b2", "\u0300", "\U00020000", "\U0001f600"]
    cases = [f"x<{name}{tail}" for name in names for tail in after]
    wide = "\U0001f600"
    cases += [
        "<a><htmlx><p><body>", "<" + wide + "<" * 1100 + "<html>", wide * 2042 + "<html>",
        wide * 2043 + "<html>", "a" * 2043 + "<html>", "a" * 2044 + "<head>", "<<html",
    ]  # fmt: skip
    return cases


def test_the_compiled_helpers_answer_as_node_does():
    from bantamkit._generated import _crabpot_adapters as adapters
    from bantamkit._generated import docread as generated

    heads = _head_cases()
    texts = ["", "ab", "a\x00b", "\t\n\x0b\x0c\r\x1b", "é\U0001f600\x1f", "x\x0e"]
    bodies = [
        (b"caf\xc3\xa9", "utf-8"), (b"\xe9", "latin-1"), (b"\xff", None), (b"a", "nonsense"),
        (b"abc-def", "punycode"), (None, "utf-8"), (b"\x80", ""),
    ]  # fmt: skip
    ints = [
        "", "7", " +1_000 ", "-\u0661\u0662", "1__0", "_1", "1_", "+-1", "\u00b2", "\u3000 9\x85",
        "\x1c1", "\U0001d7ce\U0001d7d9", "9" * 30, " " * 50000 + "x" + " " * 50000,
    ]  # fmt: skip
    cases = [["htmlHead", [h]] for h in heads] + [["binaryControl", [t]] for t in texts]
    cases += [
        ["decodeBody", [None if b is None else base64.b64encode(b).decode(), c]] for b, c in bodies
    ]
    cases += [["pyInt", [t]] for t in ints]
    helpers = _NODE_HELPERS % (json.dumps(_READER.as_uri()), json.dumps(DIST.as_uri()))
    node = subprocess.run(
        [NODE, "--input-type=module", "-e", helpers],
        input=json.dumps(cases), capture_output=True, encoding="utf-8", check=True,
    )
    python = [generated.html_head(h) for h in heads]
    python += [None if (c := generated.binary_control(t)) is None else list(c) for t in texts]
    python += [generated.decode_body(b, c) for b, c in bodies]
    python += [None if (n := adapters.doc_py_int(t)) is None else str(n) for t in ints]
    assert json.loads(node.stdout) == python
    # The rule itself, not only agreement: a word character after a tag name is no HTML head.
    assert generated.html_head("<html>") and not generated.html_head("<htmlé")
    assert generated.html_head("<!doctype  htmlx") and not generated.html_head("<!doctypehtml")


def test_the_xml_name_classes_are_unicode_15s_over_every_code_point():
    """`XML_NAME` (`docseams.ts`) is built from `unicodetables.ts`: a name starts with `[:A-Za-z_]`
    or `L*` / `Nl`, and goes on with those, `[-.0-9]`, U+00B7, `Mn`, `Mc`, `Nd` or `Pc`."""
    script = r"""
    const { parseXml } = await import(process.argv[1]);
    const name = (s) => {
      try { return parseXml(Buffer.from(`<${s}/>`, 'utf8')).tag === s; } catch { return false; }
    };
    let start = ''; let rest = '';
    for (let cp = 128; cp < 0x110000; cp += 1) {
      if (cp >= 0xd800 && cp < 0xe000) continue;
      const ch = String.fromCodePoint(cp);
      start += name(ch) ? '1' : '0';
      rest += name('a' + ch) ? '1' : '0';
    }
    process.stdout.write(JSON.stringify([start, rest]));
    """
    command = [NODE, "--input-type=module", "-e", script, DIST.as_uri()]
    done = subprocess.run(command, capture_output=True, encoding="utf-8", check=True)
    start, rest = json.loads(done.stdout)
    if unicodedata.unidata_version != "15.0.0":
        pytest.skip("CPython 3.12's categories are the reference")
    scalars = [cp for cp in range(128, 0x110000) if not 0xD800 <= cp < 0xE000]
    categories = [unicodedata.category(chr(cp)) for cp in scalars]
    first = "".join("1" if c[0] == "L" or c == "Nl" else "0" for c in categories)
    then = "".join(
        "1" if c[0] == "L" or c in ("Nl", "Mn", "Mc", "Nd", "Pc") or cp == 0xB7 else "0"
        for cp, c in zip(scalars, categories, strict=True)
    )
    assert len(start) == len(first)
    for got, want in ((start, first), (rest, then)):
        assert [hex(scalars[i]) for i in range(len(want)) if got[i] != want[i]][:20] == []


def test_the_tag_lists_are_the_compiled_modules(monkeypatch):
    """Which tag ends a row, starts a field or hides its text is written once (`docread.ts`)."""
    from bantamkit import docread

    markup = "<p>a</p><q>b</q><x-cell>c<x-off>d</x-off>"
    assert docread.html_rows(markup) == ("a", "b c d")
    tags = {"block": ["q"], "field": ["x-cell"], "silent": ["x-off"]}
    monkeypatch.setattr(docread._g, "_HTML_TAGS", tags)
    assert docread.html_rows(markup) == ("a", "b", "c")


@pytest.mark.parametrize("key", [None, 1.0, b"a"])
def test_a_part_is_asked_for_by_a_name_or_a_number(key):
    with pytest.raises(TypeError, match="^expected a str or an int, got "):
        _hand_built()[0].part(key)


def test_page_takes_whole_numbers_and_says_so():
    from bantamkit import docread

    doc = docread.Document("text", (docread.Part("a", 0, ("abc", "d", "e")),))
    assert docread.page(doc, 0, True, True) == docread.page(doc, 0, 1, 1)
    assert type(docread.page(doc, 0, True, 1).offset) is int
    assert docread.page(doc, 0, 0, 10**25).rows == ("abc", "d", "e")
    assert docread.page(doc, 0, 10**25).rows == ()
    for wrong in ((0.0, 1), (0, "1"), (None, 1), (0, 1, 2.5)):
        with pytest.raises(TypeError, match="^expected an int, got "):
            docread.page(doc, 0, *wrong)


def test_a_part_is_found_by_its_place_when_another_holds_the_same():
    from bantamkit import docread

    twins = docread.Document("xlsx", tuple(docread.Part("S", 0, ("x",)) for _ in range(2)))
    assert twins.part(1) is twins.parts[1]
    assert twins.part("S") is twins.parts[0]


@pytest.mark.parametrize("tag", ["script", "style", "template", "noscript"])
def test_the_text_of_silent_markup_is_not_the_documents(tag):
    from bantamkit import docread

    assert docread.html_rows(f"<p>a<{tag}>b</{tag}>c</p>") == ("a c",)
