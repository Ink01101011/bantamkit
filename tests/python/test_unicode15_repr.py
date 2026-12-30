"""The `repr()` of a compiled sentence prints the characters CPython 3.12 prints (Unicode 15.0) on
every interpreter, as the npm package does (`runtime-ts/test/unicode15.test.mjs`)."""

import hashlib

import pytest

from bantamkit._generated import _crabpot_adapters as adapters


@pytest.fixture(params=["own", "table"])
def by_table(request, monkeypatch):
    """This interpreter's own answer where it is 15.0, and the table's whatever it is."""
    if request.param == "table":
        monkeypatch.setattr(adapters, "_UCD_15", False)


def test_every_character_is_printed_or_escaped_as_on_3_12(by_table):
    # The count and the sha256 of the code points CPython 3.12.13 calls printable. Planes 4 to 13
    # hold no character, 15 and 16 private ones: their first and last code points stand for them.
    asked = [*range(0x40000), 0x40000, 0xDFFFF, *range(0xE0000, 0xF0002), 0x10FFFD, 0x10FFFF]
    printed = [
        cp
        for cp in asked
        if not 0xD800 <= cp < 0xE000 and (cp == 0x5C or adapters.py_repr(chr(cp))[1:-1] == chr(cp))
    ]
    assert (len(printed), hashlib.sha256(",".join(map(str, printed)).encode()).hexdigest()) == (
        148998,
        "10b5f46bedb61a928deb0a2c72a82666908bbc58a8346a78201cf7f45c5fb747",
    )


def test_what_a_repr_holds_beside_them_stays(by_table):
    # U+1C89 is Unicode 16's, U+11F00 is 15.0's and unknown to CPython 3.11.
    text = "\\u1c89 \u1c89\U00011f00\ud800\u200b'é"
    said = "\"\\\\u1c89 \\u1c89\U00011f00\\ud800\\u200b'é\""
    assert adapters.py_repr(text) == said
    for listed in (adapters.ev_repr, lambda v: adapters.cl_wire_repr({"value": v})):
        assert listed({text: [b"\\u1c89\xe9", 1.5]}) == "{" + said + ": [b'\\\\u1c89\\xe9', 1.5]}"
