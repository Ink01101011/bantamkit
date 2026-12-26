"""Documents that are a little broken: the text Python's own libraries read in them, on both
packages. `runtime-ts/test/document-broken.test.mjs` holds the same inputs and the same answers.
"""

from __future__ import annotations

import base64
import zipfile

import pytest
from test_docread import WORD_NS

from bantamkit.docread import DocumentReadError, extract, extract_mhtml

LONG = "a long line of text that is more than forty"
LONG64 = base64.b64encode(LONG.encode()).decode()


def b64(body, value="base64"):
    return f"MIME-Version: 1.0\nContent-Transfer-Encoding: {value}\n\n{body}"


MAILS = {
    "other characters inside": (b64("aGVs*bG8g\nd29y bGQ=\n"), [["hello world"]]),
    "no padding": (b64("aGVsbG8gd29ybGQ"), [["hello world"]]),
    "text after the padding": (b64("aGVsbG8gd29ybGQ=\n--\nThis list\n"), [["hello world"]]),
    "a word, not base64": (b64("hello"), [["hello"]]),
    "cut one character into a group": (b64(f"{LONG64[:57]}\n"), [[LONG[:42]]]),
    "a pad inside a group": (
        b64("aGVsbG=8gd29ybGQ="),
        [["hello world"]],
    ),
    "a pad inside a group of a whole length": (b64("aGVsbG=8gd29ybGQ"), [["hello world"]]),
    "cut after forty characters": (
        b64(LONG64[:41]),
        [[LONG[:30]]],
    ),
    "a short run stays as it is": (
        b64(LONG64[:37]),
        [[LONG64[:37]]],
    ),
    "one other character in a long body": (
        b64(f"*{LONG64[:48]}"),
        [[LONG[:36]]],
    ),
    "a part that is a From line": (
        "MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n"
        "--b\nFrom you\n\nhello\n--b--\n",
        [["hello"]],
    ),
    "a From line and a header before a message inside": (
        "MIME-Version: 1.0\nContent-Type: message/rfc822\nFrom me\n\nFrom you\nX: y\n\nhello\n",
        [["hello"]],
    ),
    "a comment after the encoding": (b64("aGVsbG8=", "BASE64 (made by hand)"), [["hello"]]),
    "a semicolon after the encoding": (b64("aGVsbG8=", "base64;"), [["hello"]]),
    "an encoding in quotes is none": (b64("aGVsbG8=", '"base64"'), [["aGVsbG8="]]),
    "a From line ends the headers": (
        "MIME-Version: 1.0\nFrom me to you\n\nhello\n",
        [["From me to you", "hello"]],
    ),
    "a From line between headers": (
        "MIME-Version: 1.0\nFrom me\nX: y\n\nhello\n",
        [["hello"]],
    ),
    "a From line of two lines ends the headers": (
        "MIME-Version: 1.0\nFrom me\n to you\n\nhello\n",
        [["hello"]],
    ),
    "a From line opens the message": ("From me\nMIME-Version: 1.0\n\nhello\n", [["hello"]]),
    "a From line before a message inside": (
        "MIME-Version: 1.0\nContent-Type: message/rfc822\nFrom me\n\nFrom you\n\nhello\n",
        [["From you", "hello"]],
    ),
    "a delivery status": (
        "MIME-Version: 1.0\nContent-Type: message/delivery-status\n\n"
        "Reporting-MTA: dns; a\n\nnot a header\n\nStatus: 5.0.0\n",
        [["not a header"]],
    ),
}


@pytest.mark.parametrize("name", MAILS)
def test_a_broken_mail_reads_as_the_email_package_reads_it(tmp_path, name):
    mail, rows = MAILS[name]
    path = tmp_path / "mail.mht"
    path.write_bytes(mail.encode())
    assert [list(part.rows) for part in extract_mhtml(path).parts] == rows


def word(path, label, body, attrs=""):
    """A Word document whose one part holds `body` in a declared encoding."""
    head = f'<?xml version="1.0" encoding="{label}"?><w:document {WORD_NS}{attrs}><w:p><w:t>'
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", head.encode() + body + b"</w:t></w:p></w:document>")
    return path


ENCODED = {
    "euc-kr 8c63b9e6a2e6": "\ub620\ubc29\u20ac",
    "ks_c_5601-1987 c7cf": "\ud558",
    "euc-jp ada1adeaf9a1a1c1": "\u2460\u3231\u7e8a\u301c",
    "gb2312 80d6d0a6d9": "\u20ac\u4e2d\ue78d",
    "big5 8740a4a4c6a1": "\u43f0\u4e2d\u30fe",
    "big5-hkscs a145f9fea1c3": "\u2022\uffed\uffe3",
    "big5-hkscs a3e1c6cf": "\u20ac\u306b",
    "shift_jis 93fa87407f": "\u65e5\u2460\u007f",
    "windows-874 a18581": "\u0e01\u2026\u0081",
}


@pytest.mark.parametrize("name", ENCODED)
def test_an_office_part_in_an_east_asian_encoding(tmp_path, name):
    label, body = name.split()
    doc = extract(word(tmp_path / "word.docx", label, bytes.fromhex(body)))
    assert [row for part in doc.parts for row in part.rows] == [ENCODED[name]]


@pytest.mark.parametrize(
    "name",
    [
        "euc-kr 80",
        "euc-jp a9a1",
        "euc-jp 8040",
        "gbk ff",
        "big5 a4ff",
        "shift_jis fd",
        "windows-874 db",
    ],
)
def test_bytes_that_are_no_character_refuse_the_part(tmp_path, name):
    label, body = name.split()
    with pytest.raises(DocumentReadError, match="is not well-formed XML"):
        extract(word(tmp_path / "word.docx", label, bytes.fromhex(body)))


@pytest.mark.parametrize(
    "attrs",
    [
        'p=""',
        'xml="u"',
        'xmlns="u"',
        'p="http://www.w3.org/2000/xmlns/"',
        'p="u" xmlns:p="v"',
        'p="u" p:a:b="1"',
        'p="u"a="1"',
        'p="u}v"',
        'p="http://www.w3.org/XML/1998/namespace"',
        'p="u" :a="1"',
        'p="u" p:1="1"',
    ],
)
def test_a_namespace_that_means_nothing_refuses_the_part(tmp_path, attrs):
    with pytest.raises(DocumentReadError, match="is not well-formed XML"):
        extract(word(tmp_path / "word.docx", "utf-8", b"a", f" xmlns:{attrs}"))


@pytest.mark.parametrize(
    "markup",
    [
        b'<x xmlns="u"><:a/></x>',
        b'<x xmlns="u" :a="1"/>',
        b"<q:a:b/>",
        b"<q:a></r:a>",
        b"<?a:b c?>",
        b"<?a+b?>",
    ],
)
def test_markup_with_a_wrong_name_refuses_the_part(tmp_path, markup):
    with pytest.raises(DocumentReadError, match="is not well-formed XML"):
        extract(word(tmp_path / "word.docx", "utf-8", markup, ' xmlns:q="u" xmlns:r="u"'))


@pytest.mark.parametrize("label", ["euc-jp", "gbk", "big5", "big5-hkscs", "shift_jis", "euc-kr"])
def test_a_part_that_ends_in_half_a_character_is_refused(tmp_path, label):
    part = f'<?xml version="1.0" encoding="{label}"?><w:document {WORD_NS}/>'
    path = tmp_path / "word.docx"
    for code in range(0x80, 0x100):
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("word/document.xml", part.encode() + bytes([code]))
        with pytest.raises(DocumentReadError, match="is not well-formed XML"):
            extract(path)


def test_an_instruction_in_the_document_type_begins_with_a_name(tmp_path):
    def read(inside):
        body = f"<!DOCTYPE d [{inside}]><w:document {WORD_NS}><w:p><w:t>a</w:t></w:p></w:document>"
        path = tmp_path / "word.docx"
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("word/document.xml", body)
        return [row for part in extract(path).parts for row in part.rows]

    assert read("<?a b?>") == ["a"]
    for inside in ("<? b?>", "<?a:b c?>", "<?a+b?>", "<?1?>"):
        with pytest.raises(DocumentReadError, match="is not well-formed XML"):
            read(inside)
