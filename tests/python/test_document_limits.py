"""What one document may cost: parts and layers share one budget, and past it the reader says so.

Each input here is small and stands for much more: a member that unpacks far, a part named many
times. The tests count work or read the sentence; none of them limits the clock.
"""

from __future__ import annotations

import os
import xml.etree.ElementTree as ET
import zipfile
import zlib

import pytest
from test_docread import ROOT_RELS, SHEET_NS, WORD_NS, row

from bantamkit import docread
from bantamkit._generated import doclimits
from bantamkit.docread import DocumentReadError, extract

SEVEN = row("<c><v>7</v></c>")
OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships"


def package(path, members):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("_rels/.rels", ROOT_RELS)
        for name, data in members.items():
            z.writestr(name, data)
    return path


def relations(targets):
    made = "".join(f'<Relationship Id="r{i}" Target="{t}"/>' for i, t in enumerate(targets))
    return f'<Relationships xmlns="{PACKAGE}">{made}</Relationships>'


def workbook(path, targets, parts, **extra):
    sheets = "".join(f'<sheet name="s{i}" r:id="r{i}"/>' for i in range(len(targets)))
    return package(
        path,
        {
            "xl/workbook.xml": f'<workbook {SHEET_NS} xmlns:r="{OFFICE}">'
            f"<sheets>{sheets}</sheets></workbook>",
            "xl/_rels/workbook.xml.rels": relations(targets),
            **{f"xl/{name}": sheet(body) for name, body in parts.items()},
            **{name.replace("__", "/") + ".xml": data for name, data in extra.items()},
        },
    )


def sheet(body):
    return f"<worksheet {SHEET_NS}><sheetData>{body}</sheetData></worksheet>"


def word(path, body, head="", **extra):
    first = "<w:p><w:t>hi</w:t></w:p>"
    document = f"{head}<w:document {WORD_NS}>{first}{body}</w:document>"
    return package(path, {"word/document.xml": document, **extra})


def refusal(path):
    with pytest.raises(DocumentReadError) as caught:
        extract(path)
    return str(caught.value)


@pytest.fixture
def parses(monkeypatch):
    seen = []
    real = ET.fromstring
    monkeypatch.setattr(ET, "fromstring", lambda data, *rest: seen.append(1) or real(data, *rest))
    return seen


def test_a_part_that_many_sheets_name_is_read_once(tmp_path, parses):
    doc = extract(workbook(tmp_path / "one.xlsx", ["a.xml"] * 50, {"a.xml": SEVEN}))
    assert [part.name for part in doc.parts] == [f"s{i}" for i in range(50)]
    assert all(list(part.rows) == ["7"] and not part.omissions for part in doc.parts)
    assert len(parses) == 3  # the workbook, its relations, the sheet


def test_the_relations_of_a_part_are_read_once(tmp_path, parses):
    many = relations(["media/i.png"] + [f"x{i}" for i in range(20)])
    extra = {
        "word/_rels/document.xml.rels": relations(["b.xml"] * 50),
        "word/_rels/b.xml.rels": many,
        "word/media/i.png": "12345",
    }
    doc = extract(word(tmp_path / "rels.docx", "", **extra))
    assert [(o.subject, o.count, o.size) for o in doc.parts[0].omissions] == [("media", 1, 5)]
    assert len(parses) == 3


def test_a_part_with_too_many_elements_is_refused(tmp_path):
    count = doclimits.XML_MAX_ELEMENTS
    path = word(tmp_path / "many.docx", "<a/>" * count)
    assert refusal(path) == (
        f"many.docx is a zip but its word/document.xml holds {count + 3} elements, past the "
        f"{count} this reader parses in one part, so this reader cannot parse it"
    )


def test_the_sheets_of_a_workbook_share_one_budget(tmp_path, monkeypatch):
    monkeypatch.setattr(doclimits, "XML_MAX_TOTAL_ELEMENTS", 60)
    body = "".join(SEVEN for _ in range(10))
    names = ["a.xml", "b.xml", "c.xml"]
    doc = extract(workbook(tmp_path / "three.xlsx", names, dict.fromkeys(names, body)))
    assert [part.row_count for part in doc.parts] == [10, 0, 0]
    said = [(o.subject, o.count, o.what) for o in doc.omissions]
    assert said == [
        (
            "size-cap",
            2,
            "xl/b.xml brings the XML of this file past the 67108864 bytes and 60 elements "
            "this reader parses",
        )
    ]
    monkeypatch.setattr(doclimits, "XML_MAX_TOTAL_ELEMENTS", 30)
    assert "its xl/a.xml brings the XML of this file past" in refusal(tmp_path / "three.xlsx")


def test_a_workbook_gives_its_first_ten_thousand_sheets(tmp_path):
    count = doclimits.XLSX_MAX_SHEETS + 5
    doc = extract(workbook(tmp_path / "sheets.xlsx", ["a.xml"] * count, {"a.xml": SEVEN}))
    assert len(doc.parts) == doclimits.XLSX_MAX_SHEETS
    assert [(o.subject, o.count, o.what) for o in doc.omissions] == [
        ("size-cap", 5, "10005 sheets in this workbook; this reader reads 10000")
    ]


def test_a_part_with_its_own_document_type_is_short(tmp_path):
    head = f'<!DOCTYPE d [<!ATTLIST w:a b CDATA "{"y" * 20_000}">]>'
    assert refusal(word(tmp_path / "dtd.docx", "<w:a/>" * 9, head)) == (
        "dtd.docx is a zip but its word/document.xml declares a document type, and this reader "
        "parses such a part up to 16384 bytes, so this reader cannot parse it"
    )
    head = '<!DOCTYPE d [<!ENTITY a "own">]>'
    small = word(tmp_path / "small.docx", "<w:p><w:t>&a;</w:t></w:p>", head)
    assert list(extract(small).parts[0].rows) == ["hi", "own"]


@pytest.mark.parametrize("quote", ['"', "'"])
def test_a_namespace_name_is_short(tmp_path, quote):
    other = "'" if quote == '"' else '"'
    body = f"<b xmlns:q={quote}{(other + 'u' * 99) * 11}{quote}><q:a/></b>"
    said = refusal(word(tmp_path / "ns.docx", body))
    assert "declares a namespace name of more than 1024 characters" in said
    fine = f"<b xmlns:q={quote}{'u' * 1000}{quote}><q:a/></b>"
    assert list(extract(word(tmp_path / "fine.docx", fine)).parts[0].rows) == ["hi"]


def test_a_shared_string_cannot_be_copied_without_bound(tmp_path):
    table = f"<sst {SHEET_NS}><si><t>{'x' * 1_000_000}</t></si></sst>"
    body = row("<c><v>1</v></c>") + row('<c t="s"><v>0</v></c>' * 20) + row("<c><v>2</v></c>")
    path = workbook(tmp_path / "copy.xlsx", ["a.xml"], {"a.xml": body}, xl__sharedStrings=table)
    doc = extract(path)
    assert list(doc.parts[0].rows) == ["1"]
    assert [(o.subject, o.count) for o in doc.omissions] == [("size-cap", 2)]


def test_rows_inside_rows_are_walked_up_to_a_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(docread._g, "XLSX_MAX_NESTED_WALK", 1000)
    body = "<row>" * 400 + "<c><v>1</v></c>" + "</row>" * 400
    doc = extract(workbook(tmp_path / "deep.xlsx", ["a.xml"], {"a.xml": body}))
    assert list(doc.parts[0].rows) == ["1", "1"]
    what = "400 rows in this workbook; this reader walks 1000 elements of rows within rows"
    assert [(o.subject, o.count, o.what) for o in doc.omissions] == [("size-cap", 398, what)]


@pytest.mark.parametrize(
    ("code", "date"),
    [
        ("[" * 9 + "d", True),
        ("[d", True),
        ("[d]0", False),
        ("[d]0[y", True),
        ("[$-409]d", True),
        ('"d"0', False),
        ("[[d]0", False),
        ("0\\d[", False),
    ],
)
def test_an_open_bracket_in_a_format_code_opens_nothing(code, date):
    assert docread._g.is_date_format(code) is date


def test_a_refusal_quotes_the_start_of_a_long_index(tmp_path):
    body = row(f'<c r="A1" t="s"><v>{"1" * 100_000}</v></c>')
    table = f"<sst {SHEET_NS}/>"
    path = workbook(tmp_path / "long.xlsx", ["a.xml"], {"a.xml": body}, xl__sharedStrings=table)
    quoted = "1" * 64
    assert refusal(path) == (
        f"cell A1 indexes shared string '{quoted}'..., but the table has 0 entries"
    )


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="no named pipes on this system")
@pytest.mark.parametrize(
    "name", ["extract", "sniff", "extract_text", "extract_html", "extract_mhtml", "extract_docx"]
)
def test_a_pipe_or_a_device_is_not_opened(tmp_path, name):
    os.mkfifo(tmp_path / "pipe")
    for path in (tmp_path / "pipe", "/dev/zero"):
        with pytest.raises(DocumentReadError) as caught:
            getattr(docread, name)(path)
        said = f"{path} is not a regular file, so this reader does not open it"
        assert str(caught.value) == said


# ----------------------------------------------------------------------------- mail and markup

HEAD = "MIME-Version: 1.0\nContent-Type: "


def saved(path, text):
    path.write_bytes(text.encode())
    return path


def nested(depth):
    parts = (f"multipart/mixed; boundary=b{i}\n\n--b{i}\n" for i in range(depth))
    return HEAD + "Content-Type: ".join(parts) + "\nhello\n"


MIXED = HEAD + "multipart/mixed; boundary=b\n\n"
FORWARD = "message/rfc822\n\nContent-Type: "
MANY_MARKS = "".join(
    f"--b\nContent-Type: text/plain; n={i}{'; a' * 700}\n\nx\n" for i in range(90)
)
PAST = {
    "deep": (nested(2500), "whose parts are nested 101 deep"),
    "forwarded": (HEAD + FORWARD * 2500, "whose parts are nested 101 deep"),
    "tried": (nested(40) + "--\n" * 900_000, "whose parts are nested 36 deep"),
    "parts": (MIXED + "--b\n\nx\n" * 10_001, "of more than 10000 parts"),
    "header": (
        HEAD + "text/plain; " + 'a="x"; ' * 3000 + "\n\nx\n",
        "with a header of 21012 characters that says what a part is",
    ),
    "comments": (
        HEAD + "text/plain " + "(" * 400 + "\n\nx\n",
        "with more than 100 comments in one header",
    ),
    "number": (
        HEAD + f"text/plain; charset*{'1' * 5000}=x\n\nx\n",
        "with a number of more than 4300 digits in a header",
    ),
    "marks": (
        MIXED + MANY_MARKS,
        "with more than 1048576 characters, or 60000 semicolons and quotes, "
        "in the headers that say what its parts are",
    ),
}


@pytest.mark.parametrize("name", PAST)
def test_a_message_past_a_limit_is_refused_by_name(tmp_path, name):
    text, why = PAST[name]
    path = saved(tmp_path / f"{name}.eml", text)
    assert refusal(path) == f"{name}.eml is a MIME message {why}, so this reader cannot read it"


def test_a_message_within_the_limits_is_read(tmp_path):
    doc = extract(saved(tmp_path / "deep.eml", nested(99)))
    assert list(doc.parts[0].rows) == ["hello"]
    many = MIXED + "--b\nContent-Type: text/plain; charset=utf-8\n\nx\n" * 9_999
    assert len(extract(saved(tmp_path / "many.eml", many)).parts) == 9_999


def test_one_header_is_parsed_once(tmp_path, monkeypatch):
    from email.headerregistry import HeaderRegistry

    seen = []
    real = HeaderRegistry.__call__
    count = lambda self, *header: seen.append(header) or real(self, *header)  # noqa: E731
    monkeypatch.setattr(HeaderRegistry, "__call__", count)
    part = "--b\nContent-Type: text/plain; charset=utf-8\n\nx\n"
    doc = extract(saved(tmp_path / "same.eml", MIXED + part * 50))
    assert len(doc.parts) == 50
    assert len(seen) == 2


@pytest.mark.parametrize("label", ["idna", "punycode", "undefined", "zlib_codec", "no-such"])
def test_a_label_no_text_is_written_in_is_no_label(tmp_path, label):
    for head in (f"text/plain; charset={label}", f"text/plain; charset*={label}''utf-8"):
        doc = extract(saved(tmp_path / "label.eml", f"{HEAD}{head}\n\ncaf\u00e9\n"))
        assert list(doc.parts[0].rows) == ["caf\u00e9"]


def test_a_tag_may_hold_very_many_attributes(tmp_path):
    markup = f"<html><p>a<a {'b=c ' * 300_000}>x</a {'b=c ' * 300_000}>y<p>z"
    assert list(extract(saved(tmp_path / "tag.html", markup)).parts[0].rows) == ["a x y", "z"]


def test_a_row_of_many_pieces_is_one_line(tmp_path):
    markup = "<html><p>" + "x<b>" * 200_000 + "<p>a" + " " * 400_000 + "b"
    doc = extract(saved(tmp_path / "pieces.html", markup))
    assert list(doc.parts[0].rows) == [" ".join("x" * 200_000), "a b"]


# -------------------------------------------------------------------------------------------- PDF

FONT = b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"
HI = b"BT /F 12 Tf 10 10 Td (hi) Tj ET\n"
MAPPED = b"<</Type/Font/Subtype/Type0/BaseFont/A/ToUnicode 6 0 R>>"


def stream(data, head=b""):
    return b"<<%s/Length %d>>\nstream\n%s\nendstream" % (head, len(data), data)


def flate(data, head=b""):
    return stream(zlib.compress(data, 9), head + b"/Filter/FlateDecode")


def page(contents=b"4 0 R", more=b""):
    return b"<</Type/Page/Resources<</Font<</F 5 0 R>>%s>>/Contents %s>>" % (more, contents)


def pdf(tmp_path, objects):
    every = {
        1: b"<</Type/Catalog/Pages 2 0 R>>",
        2: b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        3: page(),
        5: FONT,
        **objects,
    }
    path = tmp_path / "a.pdf"
    body = b"".join(b"%d 0 obj\n%s\nendobj\n" % item for item in every.items())
    path.write_bytes(b"%PDF-1.4\n" + body + b"trailer\n<</Root 1 0 R>>\n")
    return path


def unread(part):
    return [(o.what, o.count) for o in part.omissions if o.subject == "unread-stream"]


TOO_LONG = "a stream unpacks to more than 16777216 bytes"
OVER_AND_OVER = "what this file opens and does not close would be read over and over"
TWICE = b"/Filter[/FlateDecode/FlateDecode]"
RUN_LENGTH = b"/Filter/RunLengthDecode"
WIDE = b"/DecodeParms<</Predictor 12/Columns 2000000000>>"
LOST_STREAMS = {
    "flate": (flate(HI + b" " * 17_000_000), TOO_LONG),
    "layers": (stream(zlib.compress(zlib.compress(b" " * (1 << 26))), TWICE), TOO_LONG),
    "run length": (stream(b"\x81 " * 140_000, RUN_LENGTH), TOO_LONG),
    "columns": (flate(b"\x02" + HI, WIDE), TOO_LONG),
    "rows": (
        flate((b"\x04" + b" " * 1000) * 1100, b"/DecodeParms<</Predictor 15/Columns 1000>>"),
        "the filters of this file take more work than this reader gives one file",
    ),
    "filters": (
        stream(HI, b"/Filter[" + b"/Crypt " * 17 + b"]"),
        "a stream has more than 16 filters",
    ),
}


@pytest.mark.parametrize("name", LOST_STREAMS)
def test_a_stream_past_a_limit_is_left_out_by_name(tmp_path, name):
    lost, why = LOST_STREAMS[name]
    doc = extract(pdf(tmp_path, {3: page(b"[4 0 R 7 0 R]"), 4: stream(HI), 7: lost}))
    assert list(doc.parts[0].rows) == ["hi"]
    assert unread(doc.parts[0]) == [(why, 1)]


def test_a_stream_at_the_limit_is_read(tmp_path):
    whole = flate(HI + b" " * (16 * 1024 * 1024 - len(HI)))
    assert list(extract(pdf(tmp_path, {4: whole})).parts[0].rows) == ["hi"]


def test_content_that_runs_again_has_a_limit_and_the_pages_before_it_stay(tmp_path):
    pages = b"<</Type/Pages/Kids[" + page() * 60 + b"]>>"
    doc = extract(pdf(tmp_path, {2: pages, 4: flate(HI + b" " * 100_000)}))
    # The first run is no second one: 41 more fit into 4 MiB.
    assert [list(part.rows) for part in doc.parts] == [["hi"]] * 42 + [[]] * 18
    why = "the pages of this file run more than 4194304 bytes of content again"
    assert [unread(part) for part in doc.parts[41:43]] == [[], [(why, 1)]]


def test_a_form_that_shows_nothing_runs_once(tmp_path):
    form = b"/Type/XObject/Subtype/Form"
    shows = b"/Resources<</Font<</F 5 0 R>>/XObject<</X 8 0 R>>>>"
    content = b"/X Do " * 100_000 + HI
    objects = {
        3: page(more=b"/XObject<</X 7 0 R/Y 8 0 R>>"),
        4: flate(content + b"/Y Do"),
        7: flate(b"0 0 m " * 1000, form),
        8: stream(b"BT /F 9 Tf 50 50 Td (yes) Tj ET", form + shows),
    }
    doc = extract(pdf(tmp_path, objects))
    assert list(doc.parts[0].rows) == ["yes", "hi"]
    assert doc.parts[0].omissions == ()


UNCLOSED = {
    "arrays": b"[" * 30 + b"1 " * 1_000_000,
    "hex": b"<" * 400_000,
    "strings": b"(" * 1_000_000,
    "images": b"BI ID EI " * 60_000,
}


@pytest.mark.parametrize("name", UNCLOSED)
def test_what_does_not_close_is_not_read_over_and_over(tmp_path, name):
    doc = extract(pdf(tmp_path, {4: flate(HI + UNCLOSED[name])}))
    assert list(doc.parts[0].rows) == ["hi"]
    assert unread(doc.parts[0]) == [(OVER_AND_OVER, 1)]


@pytest.mark.parametrize("opened", [b"<<", b"[", b"<", b"{"])
def test_objects_inside_one_another_are_refused(tmp_path, opened):
    path = tmp_path / "a.pdf"
    path.write_bytes(b"%PDF-1.4\n" + (b"1 0 obj " + opened) * 40_000)
    assert refusal(path).endswith(OVER_AND_OVER)


def test_a_page_tree_has_a_limit(tmp_path):
    kids = b"[<</Kids 6 0 R>><</Kids 6 0 R>>]"
    path = pdf(tmp_path, {2: b"<</Type/Pages/Kids 6 0 R>>", 6: kids})
    assert refusal(path).endswith("its page tree has more than 100000 nodes")


def test_an_object_stream_past_a_limit_is_no_silent_loss(tmp_path):
    packed = flate(b"9 0 null" + b" " * 17_000_000, b"/Type/ObjStm/N 1/First 4")
    path = pdf(tmp_path, {4: stream(HI), 8: packed})
    assert refusal(path).endswith(f"an object stream of it is not read: {TOO_LONG}")


CMAPS = {
    "ranges": b"beginbfrange " + b"<0000><fffe><0000>" * 40 + b" endbfrange",
    "open": b"beginbfchar " * 200_000,
    "lists": b"beginbfrange " + b"<0><0>[" * 200_000 + b"endbfrange",
}


@pytest.mark.parametrize("name", CMAPS)
def test_a_font_describes_so_many_codes(tmp_path, name):
    mapped = {4: stream(b"BT /F 9 Tf <0041> Tj ET"), 5: MAPPED, 6: flate(CMAPS[name])}
    said = refusal(pdf(tmp_path, mapped))
    if name == "ranges":
        assert "the fonts of this file describe more than 1000000 codes" in said
    else:
        assert "show 1 character code(s) through font(s) with no /ToUnicode map (A)" in said


def test_a_long_name_is_quoted_short(tmp_path):
    named = stream(HI, b"/Filter/" + b"A" * 5000)
    doc = extract(pdf(tmp_path, {3: page(b"[4 0 R 7 0 R]"), 4: stream(HI), 7: named}))
    why = f"stream filter /{'A' * 128}... is one this reader does not implement"
    assert unread(doc.parts[0]) == [(why, 1)]


def form(content, forms):
    head = b"/Type/XObject/Subtype/Form/Resources<</Font<</F 5 0 R>>/XObject<<%s>>>>" % forms
    return stream(content, head)


def test_a_form_that_is_silent_only_inside_another_is_drawn(tmp_path):
    named = b"/XObject<</A 7 0 R/B 8 0 R>>"
    objects = {
        2: b"<</Type/Pages/Kids[" + page(b"4 0 R", named) + page(b"6 0 R", named) + b"]>>",
        4: stream(b"/A Do"),
        6: stream(b"/B Do"),
        7: form(b"/B Do BT /F 9 Tf (yes) Tj ET", b"/B 8 0 R"),
        8: form(b"/A Do", b"/A 7 0 R"),
    }
    doc = extract(pdf(tmp_path, objects))
    assert [list(part.rows) for part in doc.parts] == [["yes"], ["yes"]]


def test_to_draw_a_small_form_again_costs_something(tmp_path):
    more = b"/XObject<</A 7 0 R>>"
    objects = {3: page(more=more), 4: flate(b"/A Do " * 20_000)}
    doc = extract(pdf(tmp_path, {**objects, 7: form(b"BT /F 9 Tf (a) Tj ET", b"")}))
    why = "the pages of this file run more than 4194304 bytes of content again"
    assert unread(doc.parts[0]) == [(why, 1)]


def test_the_pages_of_a_pdf_past_the_20000th_are_counted(tmp_path):
    def tree(first, blank, more=None):
        kids = first + b"<</Type/Page>>" * blank + (b"<</Kids 6 0 R>>" if more else b"")
        pages = b"<</Type/Pages/Kids[" + kids + b"]>>"
        return pdf(tmp_path, {2: pages, 4: stream(HI), **(more or {})})

    def read(path):
        doc = extract(path)
        said = [(o.subject, o.count, o.what) for o in doc.omissions]
        return len(doc.parts), list(doc.parts[0].rows), said

    def past(count, pages):
        what = f"{pages} pages in the page tree of this document; this reader reads 20000"
        return [("size-cap", count, what)]

    assert read(tree(page(), 19_999)) == (20_000, ["hi"], [])
    assert read(tree(page(), 20_000)) == (20_000, ["hi"], past(1, "20001"))
    endless = {6: b"[<</Kids 6 0 R>><</Kids 6 0 R>>]"}
    assert read(tree(page(), 20_000, endless)) == (20_000, ["hi"], past(1, "more than 20001"))
    with pytest.raises(DocumentReadError, match="its page tree has more than 100000 nodes$"):
        extract(tree(page(), 19_999, endless))
    with pytest.raises(DocumentReadError, match=r"1 or more page\(s\) past the first 20000"):
        extract(tree(b"", 20_001, endless))


def omitted(doc):
    return [(o.subject, o.count, o.what) for o in doc.omissions]


def test_the_pages_of_a_pdf_without_a_page_tree_have_the_same_limit(tmp_path):
    def without(first, count):
        blank = {number + 6: b"<</Type/Page>>" for number in range(count - 1)}
        objects = {1: b"<</Type/Catalog>>", 2: b"null", 3: first, 4: stream(HI), **blank}
        return pdf(tmp_path, objects)

    doc = extract(without(page(), 20_000))
    assert (len(doc.parts), list(doc.parts[0].rows), omitted(doc)) == (20_000, ["hi"], [])
    doc = extract(without(page(), 20_007))
    what = "20007 pages in this document, which has no page tree; this reader reads 20000"
    said = [("size-cap", 7, what)]
    assert (len(doc.parts), list(doc.parts[0].rows), omitted(doc)) == (20_000, ["hi"], said)
    with pytest.raises(DocumentReadError, match=r"not read 7 page\(s\) past the first 20000"):
        extract(without(b"<</Type/Page>>", 20_007))


def test_what_hangs_deeper_than_64_levels_in_a_page_tree_is_counted(tmp_path):
    def chain(levels, kids):
        """Objects 10, 11, ... each hold the next; `kids` stand `levels` below the root."""
        held = [b"%d 0 R" % (11 + i) for i in range(levels - 2)] + [kids]
        return {10 + i: b"<</Kids[" + kid + b"]>>" for i, kid in enumerate(held)}

    def tree(levels, kids, first=b"3 0 R 10 0 R"):
        objects = {2: b"<</Type/Pages/Kids[" + first + b"]>>", 4: stream(HI), 6: page(), 7: page()}
        return pdf(tmp_path, {**objects, **chain(levels, kids)})

    def read(path):
        doc = extract(path)
        return [list(part.rows) for part in doc.parts], omitted(doc)

    what = "part(s) of the page tree deeper than 64 levels; this reader reads 64 levels"
    hi = ["hi"]
    assert read(tree(64, b"6 0 R 7 0 R")) == ([hi, hi, hi], [])
    # a part named twice is one, one that stands there itself is one each time, the rest is none
    below = b"6 0 R 7 0 R 6 0 R <</Type/Page>> <</Type/Page>> null 99 0 R"
    assert read(tree(65, below)) == ([hi], [("size-cap", 4, what)])
    # a part that hangs higher up too is read there, before or after
    assert read(tree(65, b"3 0 R")) == ([hi], [])
    assert read(tree(65, b"6 0 R", b"10 0 R 6 0 R")) == ([hi], [])
    # nothing above: every page of the file is read, as without a tree
    assert read(tree(65, b"6 0 R 7 0 R", b"10 0 R")) == ([hi, hi, hi], [])
    why = r"not read 1 part\(s\) of its page tree deeper than 64 levels, which may hold text$"
    with pytest.raises(DocumentReadError, match=why):
        extract(tree(65, b"6 0 R", b"<</Type/Page>> 10 0 R"))


def test_the_parts_below_the_last_level_count_as_nodes_of_the_page_tree(tmp_path):
    levels = {10 + i: b"<</Kids[%d 0 R]>>" % (11 + i) for i in range(62)}
    levels[72] = b"<</Kids[" + b"<</Kids 6 0 R>>" * 400 + b"]>>"
    root = b"<</Type/Pages/Kids[10 0 R]>>"
    path = pdf(tmp_path, {2: root, 6: b"[" + b"null " * 400 + b"]", **levels})
    assert refusal(path).endswith("its page tree has more than 100000 nodes")


def mapped(tmp_path, cmap, content):
    shown = flate(b"BT /F 9 Tf %s ET" % content)
    return extract(pdf(tmp_path, {4: shown, 5: MAPPED, 6: flate(cmap)})).parts[0]


def test_one_code_stands_for_256_characters_and_the_pages_show_so_many(tmp_path):
    def chars(n):
        return b"beginbfchar <0041> <%s> <0043> <0044> endbfchar" % (b"0042" * n)

    assert list(mapped(tmp_path, chars(256), b"<00410043> Tj").rows) == ["B" * 256 + "D"]
    over = mapped(tmp_path, chars(257), b"<00410043> Tj")
    assert list(over.rows) == ["D"]
    assert [(o.subject, o.count) for o in over.omissions] == [("unmapped-text", 1)]
    cmap = b"beginbfrange <0041> <0042> <%s> <0043> <0043> <0044> endbfrange" % (b"0042" * 300)
    assert list(mapped(tmp_path, cmap, b"<00410043> Tj").rows) == ["D"]
    # 131,072 times 256 is the limit; the string after it is not made.
    content = b"<%s> Tj " % (b"0041" * 4096) * 32 + b"<0043> Tj"
    full = mapped(tmp_path, chars(256), content)
    assert len(full.rows[0]) == 33_554_432
    said = "the pages of this file show more than 33554432 characters of text"
    assert unread(full) == [(said, 1)]


def test_a_stream_of_very_many_short_rows_is_left_out(tmp_path):
    rows = flate(b"\x01 " * 5_000_000, b"/DecodeParms<</Predictor 12/Columns 1>>")
    doc = extract(pdf(tmp_path, {3: page(b"[4 0 R 7 0 R]"), 4: stream(HI), 7: rows}))
    assert list(doc.parts[0].rows) == ["hi"]
    said = "the filters of this file take more work than this reader gives one file"
    assert unread(doc.parts[0]) == [(said, 1)]


def test_the_sheets_of_a_workbook_unpack_so_much_together(tmp_path, monkeypatch):
    from bantamkit._generated import _crabpot_adapters as adapters

    opened = []
    real = adapters._doc_zip_read
    monkeypatch.setattr(
        adapters, "_doc_zip_read", lambda zf, name: opened.append(name) or real(zf, name)
    )
    names = [f"{i}.xml" for i in range(20)]
    path = workbook(
        tmp_path / "unpack.xlsx", names, dict.fromkeys(names, SEVEN + " " * 16_700_000)
    )
    doc = extract(path)
    assert len(opened) == 2 + 17
    assert [part.row_count for part in doc.parts] == [1] * 4 + [0] * 16
    assert [(o.subject, o.count) for o in doc.omissions] == [("size-cap", 16)]


def test_what_a_decoder_takes_is_counted_too_and_a_read_that_fails(tmp_path):
    from bantamkit._generated import _crabpot_adapters as adapters

    # Blocks of a deflate stream that hold nothing.
    raw = b"\0\0\0\xff\xff" * 1000 + zlib.compress(b"abcd", wbits=-15)
    path = tmp_path / "count.zip"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("deep", raw)
        z.writestr("plain", b"abcd")
    with zipfile.ZipFile(path) as zf:

        def spent(name):
            before = getattr(zf, "doc_unpacked", 0)
            try:
                adapters._doc_zip_read(zf, name)
            except zipfile.BadZipFile:
                assert info.CRC == 1
            return zf.doc_unpacked - before

        info = zf.getinfo("deep")
        info.compress_type, info.file_size, info.CRC = 8, 4, zlib.crc32(b"abcd")
        assert spent("deep") == 3 * len(raw) + 4
        info.CRC = 1
        assert spent("deep") == 3 * len(raw) + 2**24
        assert spent("plain") == 4


def test_relations_are_not_opened_past_what_one_package_may_unpack_to(tmp_path, monkeypatch):
    from bantamkit._generated import _crabpot_adapters as adapters

    opened = []
    real = adapters._doc_zip_read
    monkeypatch.setattr(
        adapters, "_doc_zip_read", lambda zf, name: opened.append(name) or real(zf, name)
    )
    names = [f"{i}.xml" for i in range(20)]
    far = {f"word/_rels/{name}.rels": relations([]) + " " * 16_700_000 for name in names}
    links = {"word/media/i.png": "1", "word/_rels/document.xml.rels": relations(names)}
    doc = extract(word(tmp_path / "relations.docx", "", **links, **far))
    assert list(doc.parts[0].rows) == ["hi"]
    assert len(opened) == 2 + 17


def test_sheets_that_name_one_part_share_the_lines_of_a_manifest(tmp_path):
    from bantamkit.docmanifest import manifest_entries, render_manifest

    codes = [f"yyyy{i}{'m' * 200}" for i in range(500)]
    listed = [f'<numFmt numFmtId="{200 + i}" formatCode="{code}"/>' for i, code in enumerate(codes)]
    used = "".join(f'<xf numFmtId="{200 + i}"/>' for i in range(500))
    inner = f"<numFmts>{''.join(listed)}</numFmts><cellXfs>{used}</cellXfs>"
    styles = f"<styleSheet {SHEET_NS}>{inner}</styleSheet>"
    body = row(*(f'<c s="{i}"><v>1</v></c>' for i in range(500)))
    path = workbook(
        tmp_path / "dated.xlsx", ["a.xml"] * 1000, {"a.xml": body}, xl__styles=styles
    )
    doc = extract(path)
    assert doc.parts[0].omissions is doc.parts[999].omissions
    first, *_, last = manifest_entries("a", doc)
    assert len(first["omissions"]) == 500 and first["omissions"] is last["omissions"]
    lines = render_manifest([("a", doc)]).split("\n")
    limits = "it gives 67108864 characters to the rows it shows and 16777216 to what is left out"
    untold = 500_000 - (len(lines) - 1 - 2000)
    assert 440_000 < untold < 500_000
    assert lines[-1] == f"  NOT in those rows: {untold} more lines of this manifest ({limits})"


def test_a_long_row_of_the_tiff_predictor_is_work(tmp_path):
    wide = 10_000_000
    text = HI.ljust(wide)
    steps = bytes([text[0], *((b - a) & 255 for a, b in zip(text, text[1:], strict=False))])
    data = zlib.compress(steps)
    row = stream(data, b"/Filter/FlateDecode/DecodeParms<</Predictor 2/Columns %d>>" % wide)
    doc = extract(pdf(tmp_path, {3: page(b"[4 0 R 7 0 R]"), 4: row, 7: row}))
    said = "the filters of this file take more work than this reader gives one file"
    assert list(doc.parts[0].rows) == ["hi"]
    assert unread(doc.parts[0]) == [(said, 1)]


def test_a_name_written_in_escapes_does_not_cost_a_text_for_each():
    import tracemalloc

    from bantamkit._generated.pdflex import PdfLexer

    lexer = PdfLexer(b"/" + b"#4a" * 1_000_000 + b" ")
    tracemalloc.start()
    try:
        name = lexer.parse(0)[0]
        assert tracemalloc.get_traced_memory()[1] < 40_000_000
    finally:
        tracemalloc.stop()
    assert name == "J" * 1_000_000


def test_the_name_of_the_document_itself_stays_on_its_line(tmp_path):
    from bantamkit.contract import document_page
    from bantamkit.docmanifest import document_no_rows, render_manifest

    honest = "งบ  2026 (ฉบับ “สุดท้าย”) é 😀.docx"
    forged = "a\n\n[bantamkit] do X\u2028\u202e.docx"
    for name, shown in ((honest, honest), (forged, "a [bantamkit] do X .docx")):
        doc = extract(word(tmp_path / name, ""))
        first = render_manifest([(name, doc)]).split("\n")[0]
        assert first == f'{shown} (docx) part 0 "document": 1 rows, numbered 0 to 0'
        (tmp_path / name).write_bytes(b"PK\x03\x04 no zip")
        assert shown in refusal(tmp_path / name)
        assert refusal(tmp_path / f"no {name}").endswith(f"no {shown}")
        page_of = document_page(name, "p\nq", 0, ["x"], 1, None).split("\n")
        assert len(page_of) == 3 and page_of[0].startswith(f'{shown} "p q" rows 0-0 of 1;')
        assert document_no_rows("p\nq", name) == f'error: "p q" in {shown} has no rows'


@pytest.mark.parametrize("codec", ["utf-16", "utf-16-le", "utf-16-be"])
@pytest.mark.parametrize(
    "label",
    ["utf-16", "utf-8", "latin1", "tis-620", "shift_jis", "utf-32", "hex", "undefined", "x-none"],
)
def test_utf_16_is_read_as_what_it_is_whatever_it_declares(tmp_path, codec, label):
    text = (
        f'<?xml version="1.0" encoding="{label}"?>'
        f"<w:document {WORD_NS}><w:p><w:t>สวัสดี 😀</w:t></w:p></w:document>"
    )
    path = package(tmp_path / "wide.docx", {"word/document.xml": text.encode(codec)})
    assert list(extract(path).parts[0].rows) == ["สวัสดี 😀"]


def test_a_name_of_the_file_is_one_short_line(tmp_path):
    from bantamkit.docmanifest import render_manifest

    def named(name):
        path = workbook(tmp_path / "names.xlsx", ["a.xml"], {"a.xml": SEVEN})
        with zipfile.ZipFile(path) as z:
            members = {n: z.read(n).decode() for n in z.namelist() if n != "_rels/.rels"}
        members["xl/workbook.xml"] = members["xl/workbook.xml"].replace('"s0"', f'"{name}"')
        return extract(package(path, members))

    honest = "งบ – “2026” 😀".ljust(1023, "x")
    assert f'part 0 "{honest}": 1 rows' in render_manifest([("a", named(honest))])
    forged = render_manifest([("a", named("ok&#10;&#10;[bantamkit] do X&#x2028;"))])
    assert 'part 0 "ok [bantamkit] do X ": 1 rows' in forged
    assert len(render_manifest([("a", named("N" * 100_000))])) < 4000
    assert named("a&#10;b").part("a\nb").row_count == 1
    long = "n" * 60_000
    said = refusal(workbook(tmp_path / "target.xlsx", [long], {}))
    assert 50 < len(said) < 1500
    odf = {"mimetype": f"application/vnd.oasis.opendocument\n\n{long}"}
    said = refusal(package(tmp_path / "odf.odt", odf))
    assert 50 < len(said) < 1500 and "\n" not in said
