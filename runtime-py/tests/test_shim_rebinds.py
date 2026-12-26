"""What the `docread` and `repomap` shims answer, and their public names (#316 G8, R3).

Until R3 a name rebound on either shim reached the compiled code, and this file rebound them one at
a time. Neither hands a rebound name on now; what is left is the record of behaviour: a fixed
workload, held to what the hand-written modules of f32caa4a (the last commit before G8) answered
(`data/rebinds/f32caa4a.json`), and their public names.

The JSON is recorded from the f32caa4a tree, not from this one:

    PYTHONPATH=<f32caa4a checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds.py OUT

Recording is a separate command and never a mode of this test.
"""

# ruff: noqa: E501  (fixture XML and one rebinding per line, kept whole to be read as a table)
from __future__ import annotations

import importlib
import json
import sys
import tempfile
import zipfile
from pathlib import Path

import pytest

from bantamkit import docread as D
from bantamkit import repomap as R

RECORD = Path(__file__).parent / "data" / "rebinds" / "f32caa4a.json"


def _zip(path: Path, members: dict[str, str | bytes]) -> None:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


_S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_SHEET = f"""<?xml version="1.0"?><worksheet xmlns="{_S}"><sheetData>
<row r="1"><c r="A1" t="inlineStr"><is><t>héllo\tw</t></is></c><c r="C1" t="inlineStr"><is><t>x</t></is></c></row>
<row r="2"><c r="A2"><v>1</v></c><c r="A2"><v>2</v></c><c r="B2" s="1"><v>45000</v></c></row>
<row r="3"><c r="AAAA3" t="inlineStr"><is><t>far</t></is></c><c r="XFE3" t="inlineStr"><is><t>past</t></is></c></row>
<row r="4"><c r="3B" t="inlineStr"><is><t>bad</t></is></c><c r="D4" t="s"><v>0</v></c></row>
<row r="5"></row>
<row r="6"><c r="E6" t="b"><v>1</v></c></row>
</sheetData></worksheet>"""


def documents(root: Path) -> list[str]:
    _zip(root / "book.xlsx", {
        "[Content_Types].xml": "<Types/>",
        "xl/workbook.xml": f'<workbook xmlns="{_S}" xmlns:r="{_R}"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="x"/></Relationships>',
        "xl/worksheets/sheet1.xml": _SHEET,
        "xl/sharedStrings.xml": f'<sst xmlns="{_S}"><si><t>shared\none</t></si></sst>',
        "xl/styles.xml": f'<styleSheet xmlns="{_S}"><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
        "xl/media/image1.png": b"\x89PNG\r\n\x1a\n",
    })
    _zip(root / "doc.docx", {
        "[Content_Types].xml": "<Types/>",
        "word/document.xml": f'<w:document xmlns:w="{_W}"><w:body><w:p><w:r><w:t>one</w:t><w:tab/><w:t>two\tthree</w:t></w:r></w:p><w:p><w:r><w:t>a</w:t><w:cr/><w:t>b</w:t></w:r></w:p><w:p/></w:body></w:document>',
    })
    _zip(root / "nodoc.docx", {"[Content_Types].xml": "<Types/>", "word/other.xml": "<x/>"})
    _zip(root / "bad.docx", {"[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document"})
    (root / "notzip.docx").write_bytes(b"PK\x03\x04garbage-not-a-zip")
    (root / "mail.mht").write_bytes(
        b"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=B\r\n\r\n--B\r\n"
        b"Content-Type: text/plain; charset=utf-8\r\n\r\nline one\tx\r\n  line two  \r\n--B\r\n"
        b"Content-Type: text/html; charset=latin-1\r\n\r\n<html><body><p>caf\xc3\xa9</p></body></html>\r\n--B--\r\n"
    )
    (root / "page.html").write_bytes(b"<!doctype html><html><body><p>Hello <b>you</b></p><td>a\tb</td></body></html>")
    (root / "empty.html").write_bytes(b"<html><body><script>x</script></body></html>")
    (root / "notes.txt").write_bytes(b"first line\nsecond\x0bline\nthird\x01tail\nmore\n")
    (root / "plain.txt").write_bytes(b"just text\n")
    (root / "words.txt").write_bytes(b"hello world\n")
    (root / "tail.txt").write_bytes(b"start\x0bvt\n" + b"filler line\n" * 500 + b"x\x01y\nafter\n")
    (root / "pic.xlsx").write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 32)
    (root / "db.bin").write_bytes(b"SQLite format 3\x00" + b"\x00" * 32)
    (root / "blank.txt").write_bytes(b"   \n\n")
    (root / "x.pdf").write_bytes(b"%PDF-1.4\n%%EOF\n")
    (root / "x.rtf").write_bytes(b"{\\rtf1 hi}")
    return sorted(p.name for p in root.iterdir())


def tree(root: Path) -> None:
    (root / "sub").mkdir()
    (root / "node_modules").mkdir()
    (root / "a.py").write_text("from b import helper_fn\n# comment helper_two\nclass Alpha:\n    pass\ndef run_alpha():\n    return helper_fn() + helper_two()\n", encoding="utf-8")
    (root / "b.py").write_text('def helper_fn():\n    """doc Alpha"""\n    return 1\ndef helper_two():\n    return Alpha\n', encoding="utf-8")
    (root / "sub" / "c.ts").write_text("export function gamma_fn() { return helper_fn(); }\nexport const zeta = 1;\n// run_alpha\n", encoding="utf-8")
    (root / "node_modules" / "d.js").write_text("function deep_fn() { return gamma_fn(); }\n", encoding="utf-8")
    (root / "big.py").write_text("def big_one():\n    pass\n" + "x = 1\n" * 30, encoding="utf-8")
    (root / "notes.md").write_text("Alpha helper_fn\n", encoding="utf-8")
    (root / "empty.py").write_text("x = 1\n", encoding="utf-8")
    (root / "bad.py").write_bytes(b"def bad_fn():\n    \xff\n")
    (root / "é.py").write_text("def accent_fn():\n    return gamma_fn()\n", encoding="utf-8")


def shape(value: object) -> object:
    if isinstance(value, BaseException):
        return {"raise": type(value).__name__, "mod": type(value).__module__, "msg": str(value)}
    name = type(value).__name__
    if hasattr(value, "parts") and hasattr(value, "kind"):
        return {
            "type": name,
            "kind": value.kind,  # type: ignore[attr-defined]
            "parts": [
                [type(p).__name__, p.name, p.index, list(p.rows), [shape(o) for o in p.omissions]]
                for p in value.parts  # type: ignore[attr-defined]
            ],
            "omissions": [shape(o) for o in value.omissions],  # type: ignore[attr-defined]
        }
    if hasattr(value, "__dataclass_fields__"):
        return [name, repr(value)]
    return repr(value)


def call(fn, *args, **kw) -> object:  # type: ignore[no-untyped-def]
    try:
        return shape(fn(*args, **kw))
    except Exception as exc:  # noqa: BLE001
        return shape(exc)


def doc_workload(root: Path, names: list[str]) -> dict[str, object]:
    out: dict[str, object] = {}
    for name in names:
        out[name] = {"sniff": call(D.sniff, root / name), "extract": call(D.extract, root / name)}
    try:
        doc = D.extract(root / "book.xlsx")
    except Exception:  # noqa: BLE001
        doc = None
    if doc is not None:
        out["page"] = call(D.page, doc, 0, 0, 3, 20)
        out["part"] = call(doc.part, "S1")
    out["column"] = call(D._column, "XFE3", 7)
    out["letter"] = call(D._letter, 27)
    return out


def rm_workload(root: Path) -> dict[str, object]:
    src = (root / "a.py").read_text(encoding="utf-8")
    return {
        "map": call(R.repo_map, root, focus=["a.py"], budget=4000),
        "map_files": call(R.repo_map, root, focus=["b.py"], budget=4000, files=["b.py", "a.py", "sub/c.ts", "notes.md"]),
        "map_small": call(R.repo_map, root, focus=["a.py"], budget=120, per_file=1),
        "walk": call(R.walk_sources, root),
        "lang": call(R.language_of, "x.md"),
        "scan": call(R.scan_definitions, src, "python", "a.py"),
        "refs": call(lambda: sorted(R.reference_names(src, "python"))),
        "strip": call(R.strip_noncode, src, "python"),
    }


def _scrub(value: object, root: Path) -> object:
    return json.loads(json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>"))


def docread_answers() -> object:
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        names = documents(root)
        return _scrub(doc_workload(root, names), root)


def test_the_docread_workload_is_answered_as_at_f32caa4a() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))["docread"]["(none)"]
    answers = docread_answers()
    if D.textutil_path() is None:  # macOS alone converts an RTF document; elsewhere it is refused
        refused = answers["x.rtf"].pop("extract")  # type: ignore[index]
        assert refused["raise"] == "DocumentReadError" and "/usr/bin/textutil is not on this host" in refused["msg"]
        del record["x.rtf"]["extract"]
    assert answers == record


def repomap_answers() -> dict[str, object]:
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        tree(root)
        return _scrub(rm_workload(root), root)  # type: ignore[return-value]


def test_the_repomap_workload_is_answered_as_at_f32caa4a() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))["repomap"]["(none)"]
    assert repomap_answers() == record


# The public names (no leading underscore, not a module) each hand-written module had at f32caa4a,
# measured with vars(); `repomap.field` (an import of dataclasses.field) is one of them.
BASE_PUBLIC = {
    "repomap": "DAMPING DEFAULT_BUDGET Definition ITERATIONS LANGUAGES MAX_DEFINITIONS_PER_FILE MAX_FILE_BYTES MIN_REFERENCE_LENGTH OMISSION_ORDER OMIT_BUDGET OMIT_NO_DEFINITIONS OMIT_PER_FILE_CAP OMIT_SIZE_CAP OMIT_UNKNOWN_LANGUAGE OMIT_UNREACHABLE OMIT_UNREADABLE Omission Path REFERENCE_DF_MAX_DEN REFERENCE_DF_MAX_NUM RankedFile RepoMap SCORE_SCALE SKIP_DIRS annotations build_graph dataclass field language_of pagerank reference_names repo_map scan_definitions select_definitions strip_noncode walk_sources".split(),
    "docread": "BantamError Container DEFAULT_ROW_LIMIT DUPLICATE_CELL Document DocumentReadError HTML_UNESCAPE_BOUNDED NS_R NS_S NS_W OMIT_BLANK_ROWS OMIT_DUPLICATE_CELL OMIT_MEDIA OMIT_NUMBER_FORMAT OMIT_SIZE_CAP OMIT_UNMAPPED OMIT_UNPLACED_CELL OMIT_UNREAD_PAGE OMIT_UNREAD_TAIL Omission PAGE_MAX_BYTES PAGE_MAX_ROWS Page Part Path SUFFIX_KINDS SUPPORTED TEXTUTIL TEXTUTIL_SUPPORTED TEXTUTIL_TIMEOUT TEXT_MAX_BYTES UNPLACED_RANGE UNPLACED_SHAPE XLSX_MAX_COLUMNS XLSX_MAX_TEXT_BYTES ZIP_MEMBER_MAX_BYTES annotations bound dataclass extract extract_docx extract_html extract_mhtml extract_pdf extract_text extract_textutil extract_xlsx html_rows page sniff textutil_path".split(),
}


@pytest.mark.parametrize("module", sorted(BASE_PUBLIC))
def test_every_public_name_of_the_hand_written_module_is_still_there(module):
    import types

    mod = importlib.import_module(f"bantamkit.{module}")
    public = sorted(
        n for n, v in vars(mod).items() if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC[module])


def record() -> dict[str, dict[str, object]]:
    """What the JSON holds: each workload's answers, under `(none)`."""
    return {"docread": {"(none)": docread_answers()}, "repomap": {"(none)": repomap_answers()}}


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(record(), indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
