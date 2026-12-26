"""L8 (J105-PT72): a document's XML declaration reads the same on every expat build.

CPython 3.11 and 3.12 on Ubuntu refuse `version="2.0"`, `""` and `"1"` ("XML declaration not
well-formed"); macOS builds and Node read them, and the ruling is to read them (G8 DX7). The stub
below refuses as the runner does, on `ElementTree.fromstring`, the one call that parses a
document's XML, so this runs the same on every platform.
"""

import re
import xml.etree.ElementTree as ET
import zipfile

import pytest

from bantamkit import docread

VERSIONS = ["2.0", "", "1", "1.0", "1.1"]
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P = "http://schemas.openxmlformats.org/package/2006/relationships"


@pytest.fixture
def parsed(monkeypatch):
    """Install the runner's parser; answers the versions it was handed."""
    real = ET.fromstring
    seen = []

    def strict(document, *args, **kwargs):
        text = document
        if isinstance(text, bytes):
            head = text[:2]
            if head in (b"\xff\xfe", b"\xfe\xff"):
                text = text.decode("utf-16")
            elif head in (b"<\x00", b"\x00<"):
                text = text.decode("utf-16-le" if head == b"<\x00" else "utf-16-be")
            else:
                text = text.decode("latin-1")
        declared = re.match(
            "(?:\ufeff|\xef\xbb\xbf)?<\\?xml\\s+version\\s*=\\s*([\"'])(.*?)\\1", text
        )
        if declared:
            seen.append(declared[2])
            if not re.fullmatch(r"1\.[0-9]+", declared[2]):
                raise ET.ParseError("XML declaration not well-formed: line 1, column 0")
        return real(document, *args, **kwargs)

    monkeypatch.setattr(ET, "fromstring", strict)
    return seen


def _docx(path, member):
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", member)
    return path


def _word(version, encoding=None, word="café"):
    declared = "" if encoding is None else f' encoding="{encoding}"'
    return (
        f'<?xml version="{version}"{declared}?><w:document xmlns:w="{W}"><w:body><w:p><w:r>'
        f"<w:t>{word}</w:t></w:r></w:p></w:body></w:document>"
    )


def _rows(document):
    return [row for part in document.parts for row in part.rows]


ENCODINGS = {
    "utf-8": lambda v: _word(v).encode("utf-8"),
    "utf-8 declared": lambda v: _word(v, "UTF-8").encode("utf-8"),
    "utf-8 bom": lambda v: _word(v).encode("utf-8-sig"),
    "utf-16 bom": lambda v: _word(v, "UTF-16").encode("utf-16"),
    "utf-16be bare": lambda v: _word(v).encode("utf-16-be"),
    "iso-8859-1": lambda v: _word(v, "ISO-8859-1").encode("latin-1"),
    "decoded before expat": lambda v: _word(v, "windows-1252").encode("cp1252"),
}


def test_the_stub_refuses_as_the_runner_does(parsed):
    with pytest.raises(ET.ParseError):
        ET.fromstring(b'<?xml version="2.0"?><a/>')


@pytest.mark.parametrize("encoding", ENCODINGS)
@pytest.mark.parametrize("version", VERSIONS)
def test_docx_reads_every_declared_version(tmp_path, parsed, version, encoding):
    document = docread.extract(_docx(tmp_path / "a.docx", ENCODINGS[encoding](version)))
    assert _rows(document) == _rows(
        docread.extract(_docx(tmp_path / "b.docx", ENCODINGS[encoding]("1.0")))
    )
    assert "café" in str(_rows(document))
    assert parsed


@pytest.mark.parametrize("version", VERSIONS)
def test_every_xlsx_member_reads_every_declared_version(tmp_path, parsed, version):
    declared = f'<?xml version="{version}"?>'
    sheet = '<sheet name="one" sheetId="1" r:id="r1"/>'
    cell = '<c r="A1" t="s"><v>0</v></c>'
    relation = '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>'
    members = {
        "xl/workbook.xml": (
            f'<workbook xmlns="{S}" xmlns:r="{R}"><sheets>{sheet}</sheets></workbook>'
        ),
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{P}">{relation}</Relationships>',
        "xl/sharedStrings.xml": f'<sst xmlns="{S}"><si><t>shared</t></si></sst>',
        "xl/styles.xml": f'<styleSheet xmlns="{S}"/>',
        "xl/worksheets/sheet1.xml": (
            f'<worksheet xmlns="{S}"><sheetData><row r="1">{cell}</row></sheetData></worksheet>'
        ),
    }
    path = tmp_path / "a.xlsx"
    with zipfile.ZipFile(path, "w") as archive:
        for name, body in members.items():
            archive.writestr(name, declared + body)
    assert "shared" in str(_rows(docread.extract(path)))
    assert len(parsed) >= 4


@pytest.mark.parametrize(
    "declaration",
    [
        '<?xml version="2 0"?>',
        '<?xml version="2.0?>',
        '<?xml version="2.0"encoding="UTF-8"?>',
        '<?xml version="2.0" bogus="1"?>',
    ],
)
def test_a_malformed_declaration_is_still_refused(tmp_path, parsed, declaration):
    body = declaration + _word("1.0").split("?>", 1)[1]
    with pytest.raises(docread.DocumentReadError):
        docread.extract(_docx(tmp_path / "a.docx", body.encode("utf-8")))


def test_a_declaration_longer_than_a_kilobyte_is_rewritten_too(tmp_path, parsed):
    """J105-PT106: the version is found whatever stands between it and `<?xml`."""
    member = _word("2.0").replace("<?xml ", "<?xml" + " " * 1030, 1)
    assert docread.extract(_docx(tmp_path / "long.docx", member)).parts[0].rows == ("café",)
    assert parsed == ["1.0"]
