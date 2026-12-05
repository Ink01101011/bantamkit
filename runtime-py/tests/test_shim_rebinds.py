"""A name rebound on the `docread` / `repomap` shims reaches the read as it reached the
hand-written modules (#316 G8, J96-X).

Every module-level name of the hand-written `bantamkit/docread.py` and `bantamkit/repomap.py`
(f32caa4a, the last commit before G8) that one of their functions read at call time, and that
the shims still define, is rebound here one at a time, and a fixed workload is read under it.
The answers are held to what f32caa4a answered under the same rebinding
(`data/rebinds/f32caa4a.json`: the workload's answers, and for each name only the entries the
rebinding changed there).
A name the generated reader no longer read (the shim copied a constant once, or the generated
code called its own function) fails here, as 35 docread and 22 repomap rebindings did at 72839ee7.

The JSON is recorded from the f32caa4a tree, not from this one:

    PYTHONPATH=<f32caa4a checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds.py OUT

and the record is checked by hand against the rebinding before it is committed. Recording is a
separate command and never a mode of this test.
"""

# ruff: noqa: E501  (fixture XML and one rebinding per line, kept whole to be read as a table)
from __future__ import annotations

import importlib
import json
import re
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


def _wrap(mod, name, fn):  # type: ignore[no-untyped-def]
    original = getattr(mod, name)
    return lambda *a, **k: fn(original, *a, **k)


def _raise(message: str):  # type: ignore[no-untyped-def]
    def raises(*_: object, **__: object) -> object:
        raise RuntimeError(message)

    return raises


def _setter(mod, name, make):  # type: ignore[no-untyped-def]
    return lambda: setattr(mod, name, make())


def _louder(mod, name):  # type: ignore[no-untyped-def]
    return _setter(mod, name, lambda: getattr(mod, name).upper() + "!")


_DOC_OMITS = (
    "OMIT_MEDIA", "OMIT_BLANK_ROWS", "OMIT_NUMBER_FORMAT", "OMIT_UNREAD_PAGE", "OMIT_UNMAPPED",
    "OMIT_UNREAD_TAIL", "OMIT_SIZE_CAP", "OMIT_UNPLACED_CELL", "OMIT_DUPLICATE_CELL",
)

DOC_REBINDS = {
    "NS_S": _setter(D, "NS_S", lambda: "{urn:none}"),
    "NS_W": _setter(D, "NS_W", lambda: "{urn:none}"),
    "NS_R": _setter(D, "NS_R", lambda: "{urn:none}"),
    "SUPPORTED": _setter(D, "SUPPORTED", lambda: ("text", "html", "zzz")),
    "TEXTUTIL_SUPPORTED": _setter(D, "TEXTUTIL_SUPPORTED", lambda: ("doc", "rtf", "qq")),
    "TEXTUTIL": _setter(D, "TEXTUTIL", lambda: "/nonexistent/textutil"),
    "TEXT_MAX_BYTES": _setter(D, "TEXT_MAX_BYTES", lambda: 20),
    "XLSX_MAX_TEXT_BYTES": _setter(D, "XLSX_MAX_TEXT_BYTES", lambda: 5),
    "ZIP_MEMBER_MAX_BYTES": _setter(D, "ZIP_MEMBER_MAX_BYTES", lambda: 100),
    "_HEAD_BYTES": _setter(D, "_HEAD_BYTES", lambda: 4),
    "XLSX_MAX_COLUMNS": _setter(D, "XLSX_MAX_COLUMNS", lambda: 2),
    "UNPLACED_SHAPE": _setter(D, "UNPLACED_SHAPE", lambda: "SHAPE!"),
    "UNPLACED_RANGE": _setter(D, "UNPLACED_RANGE", lambda: "RANGE!"),
    "DUPLICATE_CELL": _setter(D, "DUPLICATE_CELL", lambda: "DUP!"),
    **{name: _louder(D, name) for name in _DOC_OMITS},
    "OMIT_SIZE_CAP+TEXT_MAX_BYTES": lambda: (
        setattr(D, "OMIT_SIZE_CAP", "CAP!"),
        setattr(D, "TEXT_MAX_BYTES", 20),
    ),
    "SUFFIX_KINDS(rebind)": _setter(D, "SUFFIX_KINDS", lambda: {**D.SUFFIX_KINDS, "txt": "pdf", "xlsx": "png"}),
    "SUFFIX_KINDS(mutate)": lambda: D.SUFFIX_KINDS.update({"txt": "pdf", "xlsx": "png"}),
    "_WHAT(rebind)": _setter(D, "_WHAT", lambda: {**D._WHAT, "sqlite": "A DATABASE"}),
    "_WHAT(mutate)": lambda: D._WHAT.update({"sqlite": "A DATABASE"}),
    "DocumentReadError": _setter(D, "DocumentReadError", lambda: type("XDocumentReadError", (D.DocumentReadError,), {"__module__": "rebinds"})),
    "sniff": _setter(D, "sniff", lambda: _wrap(D, "sniff", lambda o, p: D.Container("html", "forced html", o(p).named) if str(p).endswith("plain.txt") else o(p))),
    "_refuse": _setter(D, "_refuse", lambda: _wrap(D, "_refuse", lambda o, p, c, r: o(p, c, "REMEDY:" + r))),
    "_nonempty": _setter(D, "_nonempty", lambda: _wrap(D, "_nonempty", lambda o, d, p, w: o(d, p, "WHY:" + w))),
    "_plain_rows": _setter(D, "_plain_rows", lambda: _wrap(D, "_plain_rows", lambda o, t: tuple(r.upper() for r in o(t)))),
    "_clean": _setter(D, "_clean", lambda: lambda t: t.replace("\t", "<T>").replace("\n", "<N>").replace("\r", "<R>")),
    "_column": _setter(D, "_column", lambda: lambda ref, fallback: (fallback + 1, "")),
    "_letter": _setter(D, "_letter", lambda: lambda index: f"col{index}"),
    "_decoded_body": _setter(D, "_decoded_body", lambda: lambda part: "BODY " + part.get_content_type()),
    "html_rows": _setter(D, "html_rows", lambda: lambda markup: ("HTML", str(len(markup)))),
    "_HTML_HEAD": _setter(D, "_HTML_HEAD", lambda: re.compile("NEVER-MATCHES")),
    "_is_binary_control": _setter(D, "_is_binary_control", lambda: lambda ch: ch == "o"),
    "_TEXT_CONTROLS": _setter(D, "_TEXT_CONTROLS", lambda: frozenset({0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x1B, 0x01})),
    "_BINARY_CONTROL": _setter(D, "_BINARY_CONTROL", lambda: re.compile("[\x0b]")),
    "Container": _setter(D, "Container", lambda: type("XContainer", (D.Container,), {"__module__": "rebinds"})),
    "Document": _setter(D, "Document", lambda: type("XDocument", (D.Document,), {"__module__": "rebinds"})),
    "Part": _setter(D, "Part", lambda: type("XPart", (D.Part,), {"__module__": "rebinds"})),
    "Omission": _setter(D, "Omission", lambda: type("XOmission", (D.Omission,), {"__module__": "rebinds"})),
    "Page": _setter(D, "Page", lambda: type("XPage", (D.Page,), {"__module__": "rebinds"})),
    "_EXTRACTORS(entry)": lambda: D._EXTRACTORS.__setitem__("html", D._EXTRACTORS["text"]),
    "_EXTRACTORS(rebind)": _setter(D, "_EXTRACTORS", lambda: {k: v for k, v in D._EXTRACTORS.items() if k != "docx"}),
    "extract_pdf": _setter(D, "extract_pdf", lambda: _raise("pdf rebound")),
    "extract_textutil": _setter(D, "extract_textutil", lambda: _raise("textutil rebound")),
    "_cap_charrefs": _setter(D, "_cap_charrefs", lambda: lambda text: text + " CAPPED"),
}

_RM_OMITS = (
    "OMIT_UNKNOWN_LANGUAGE", "OMIT_UNREADABLE", "OMIT_SIZE_CAP", "OMIT_NO_DEFINITIONS",
    "OMIT_UNREACHABLE", "OMIT_PER_FILE_CAP", "OMIT_BUDGET",
)

RM_REBINDS = {
    "MAX_FILE_BYTES": _setter(R, "MAX_FILE_BYTES", lambda: 100),
    "MIN_REFERENCE_LENGTH": _setter(R, "MIN_REFERENCE_LENGTH", lambda: 9),
    "REFERENCE_DF_MAX_NUM+DEN": lambda: (
        setattr(R, "REFERENCE_DF_MAX_NUM", 0),
        setattr(R, "REFERENCE_DF_MAX_DEN", 1),
    ),
    "SCORE_SCALE": _setter(R, "SCORE_SCALE", lambda: 10),
    "SKIP_DIRS": _setter(R, "SKIP_DIRS", lambda: ("sub",)),
    "LANGUAGES(rebind)": _setter(R, "LANGUAGES", lambda: {**R.LANGUAGES, ".md": "python"}),
    "LANGUAGES(mutate)": lambda: R.LANGUAGES.update({".md": "python"}),
    **{name: _louder(R, name) for name in _RM_OMITS},
    "OMIT_SIZE_CAP+MAX_FILE_BYTES": lambda: (
        setattr(R, "OMIT_SIZE_CAP", "CAP!"),
        setattr(R, "MAX_FILE_BYTES", 100),
    ),
    "OMISSION_ORDER": _setter(R, "OMISSION_ORDER", lambda: tuple(reversed(R.OMISSION_ORDER))),
    "Definition": _setter(R, "Definition", lambda: type("XDefinition", (R.Definition,), {"__module__": "rebinds"})),
    "Omission": _setter(R, "Omission", lambda: type("XOmission", (R.Omission,), {"__module__": "rebinds"})),
    "RankedFile": _setter(R, "RankedFile", lambda: type("XRankedFile", (R.RankedFile,), {"__module__": "rebinds"})),
    "RepoMap": _setter(R, "RepoMap", lambda: type("XRepoMap", (R.RepoMap,), {"__module__": "rebinds"})),
    "_by_code_point": _setter(R, "_by_code_point", lambda: lambda v: tuple(-ord(c) for c in v)),
    "language_of": _setter(R, "language_of", lambda: _wrap(R, "language_of", lambda o, p: "python" if p.endswith(".md") else o(p))),
    "strip_noncode": _setter(R, "strip_noncode", lambda: lambda t, lang: t.replace("\r\n", "\n").split("\n")),
    "scan_definitions": _setter(R, "scan_definitions", lambda: _wrap(R, "scan_definitions", lambda o, t, lang, p="": o(t, lang, p)[1:])),
    "reference_names": _setter(R, "reference_names", lambda: _wrap(R, "reference_names", lambda o, t, lang: o(t, lang) | {"accent_fn"})),
    "walk_sources": _setter(R, "walk_sources", lambda: _wrap(R, "walk_sources", lambda o, r: [p for p in o(r) if not p.startswith("sub")])),
    "build_graph": _setter(R, "build_graph", lambda: _wrap(R, "build_graph", lambda o, d, r: {**o(d, r), "big.py": {"a.py": 5}})),
    "pagerank": _setter(R, "pagerank", lambda: lambda n, e, p, d=0.2, i=30: [1.0 / (k + 1) for k in range(len(n))]),
    "select_definitions": _setter(R, "select_definitions", lambda: lambda d, r, limit: tuple(d)[:1]),
}


class _Restored:
    """Every global of `module`, and the dicts named, as they were on entry."""

    def __init__(self, module, dicts: tuple[str, ...]) -> None:  # type: ignore[no-untyped-def]
        self.module = module
        self.dicts = dicts

    def __enter__(self) -> None:
        self.names = dict(vars(self.module))
        self.held = {name: dict(getattr(self.module, name)) for name in self.dicts}

    def __exit__(self, *_: object) -> None:
        for name in list(vars(self.module)):
            if name not in self.names:
                delattr(self.module, name)
        for name, value in self.names.items():
            if vars(self.module).get(name) is not value:
                setattr(self.module, name, value)
        for name, saved in self.held.items():
            held = getattr(self.module, name)
            held.clear()
            held.update(saved)


def _scrub(value: object, root: Path) -> object:
    return json.loads(json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>"))


def answers(kind: str) -> dict[str, dict[str, object]]:
    """Each rebinding's workload answers, and `(none)` and `(restored)`'s."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        if kind == "docread":
            names = documents(root)
            module, rebinds, dicts = D, DOC_REBINDS, ("SUFFIX_KINDS", "_WHAT")
            workload = lambda: doc_workload(root, names)  # noqa: E731
            if hasattr(D, "_EXTRACTORS"):
                dicts += ("_EXTRACTORS",)
        else:
            tree(root)
            module, rebinds, dicts = R, RM_REBINDS, ("LANGUAGES",)
            workload = lambda: rm_workload(root)  # noqa: E731
        out = {"(none)": _scrub(workload(), root)}
        for name, rebind in rebinds.items():
            with _Restored(module, dicts):
                try:
                    rebind()
                except Exception as exc:  # noqa: BLE001
                    out[name] = {"(rebind)": shape(exc)}
                    continue
                out[name] = _scrub(workload(), root)
        out["(restored)"] = _scrub(workload(), root)
        return out


def _changed(record: dict[str, dict[str, object]], name: str) -> dict[str, object]:
    plain = record["(none)"]
    return {key: value for key, value in record[name].items() if plain.get(key) != value}


def _check(kind: str) -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))[kind]
    got = answers(kind)
    assert got["(restored)"] == got["(none)"], "a rebinding outlived its restore"
    wrong = {}
    for name in record:
        if name == "(none)":
            continue
        want = record[name]
        have = {key: got[name].get(key) for key in want}
        if have != want:
            wrong[name] = sorted(key for key in want if have[key] != want[key])
    assert not wrong, f"rebinding no longer reaches the read as at f32caa4a: {wrong}"


def test_every_docread_rebinding_reaches_the_read_as_at_f32caa4a() -> None:
    _check("docread")


def test_every_repomap_rebinding_reaches_the_read_as_at_f32caa4a() -> None:
    _check("repomap")


def test_the_record_holds_a_change_for_each_reaching_name() -> None:
    """What the record proves: each name below changed f32caa4a's answers (so this file would
    see it ignored), and each name it lists as inert there changes nothing here either."""
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    inert = {
        kind: sorted(name for name in record[kind] if name != "(none)" and not record[kind][name])
        for kind in record
    }
    # The names whose rebinding changed nothing at f32caa4a: `NS_R`, `OMIT_UNMAPPED` and
    # `OMIT_UNREAD_PAGE` this workload has no reader for (a sheet's `r:id` resolves by position,
    # no pdf page is read), `OMIT_SIZE_CAP` alone (no read here meets a ceiling; the pair with
    # the ceiling is a case of its own), and `extract_pdf`, which `_EXTRACTORS` held as bound
    # at import, so a rebinding never reached `extract` there and must not here.
    assert inert == {
        "docread": ["NS_R", "OMIT_SIZE_CAP", "OMIT_UNMAPPED", "OMIT_UNREAD_PAGE", "extract_pdf"],
        "repomap": ["OMIT_BUDGET", "OMIT_NO_DEFINITIONS", "OMIT_SIZE_CAP"],
    }
    for kind in record:
        got = answers(kind)
        for name in inert[kind]:
            assert got[name] == got["(none)"], (kind, name)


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
    """What the JSON holds: `(none)`'s answers whole, and for each rebinding only the entries it
    changed (an empty dict: it changed none)."""
    out = {}
    for kind in ("docread", "repomap"):
        got = answers(kind)
        out[kind] = {"(none)": got["(none)"]}
        for name in got:
            if name not in ("(none)", "(restored)"):
                out[kind][name] = _changed(got, name)
    return out


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(record(), indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
