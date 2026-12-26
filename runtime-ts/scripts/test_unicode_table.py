"""Tests for `unicode-table.py` and the table it writes, over every scalar value.

Run directly, as `test_charsets_table.py` is (its docstring says why it is in neither suite):

    PYTHONPATH=runtime-py/src .venv/bin/python -m pytest runtime-ts/scripts/test_unicode_table.py -q

On CPython 3.12 (UCD 15.0) the file is what the generator writes, and the compiled predicates and
the built Node ones answer as `str.isalpha()`, `str.isalnum()` and `unicodedata.decimal()` do for
all 1,112,064 scalar values. On another CPython the generator refuses, and the compiled answers
are still Node's. The adapters' patterns are held to the table's classes on 3.12, where CPython's
own `\\w` and `\\d` are the reference for them.
"""

import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import pytest

RUNTIME_TS = Path(__file__).resolve().parents[1]
GENERATOR = RUNTIME_TS / "scripts" / "unicode-table.py"
UCD_15 = unicodedata.unidata_version == "15.0.0"
SCALARS = [*range(0xD800), *range(0xE000, 0x110000)]

tables = pytest.importorskip("bantamkit._generated.unicodetables")
adapters = pytest.importorskip("bantamkit._generated._crabpot_adapters")

NODE = """
const t = await import(process.argv[1]);
const out = [];
for (let cp = 0; cp < 0x110000; cp += 1) {
  if (cp >= 0xd800 && cp < 0xe000) continue;
  out.push((t.isLetter(cp) ? 1 : 0) + (t.isAlnum(cp) ? 2 : 0) + 4 * (t.decimalValue(cp) + 1));
}
console.log(JSON.stringify(out));
"""


def _generate():
    command = [sys.executable, str(GENERATOR)]
    return subprocess.run(command, capture_output=True, text=True, encoding="utf-8", check=False)


def _packed(letter, alnum, decimal):
    return [letter(cp) + 2 * alnum(cp) + 4 * (decimal(cp) + 1) for cp in SCALARS]


def test_the_file_is_what_the_generator_writes_or_the_generator_refuses():
    done = _generate()
    if UCD_15:
        ours = done.stdout.splitlines()
        theirs = (RUNTIME_TS / "src" / "unicodetables.ts").read_text(encoding="utf-8").splitlines()
        assert [x for x in ours if not x.startswith("// Database")] == [
            x for x in theirs if not x.startswith("// Database")
        ]
    else:
        assert done.returncode != 0 and "the table is UCD 15.0.0" in done.stderr


def test_every_scalar_value_is_the_same_on_node_python_and_cpython():
    python = _packed(tables.is_letter, tables.is_alnum, tables.decimal_value)
    built = (RUNTIME_TS / "dist" / "unicodetables.js").as_uri()
    node = subprocess.run(
        ["node", "--input-type=module", "-e", NODE, built], capture_output=True, encoding="utf-8", check=True
    )
    assert len(python) == 1_112_064
    assert python == json.loads(node.stdout)
    if UCD_15:
        assert python == _packed(
            lambda cp: chr(cp).isalpha(),
            lambda cp: chr(cp).isalnum(),
            lambda cp: unicodedata.decimal(chr(cp), -1),
        )


def test_the_text_predicates_read_the_code_point_at_the_edge():
    for text, starts, ends, some in [
        ("", False, False, False),
        ("a-", True, False, True),
        ("-a", False, True, True),
        ("\U00020000-", True, False, True),
        ("-\U00020000", False, True, True),
        ("a\U0001f414", True, False, True),
        ("\ud840", False, False, False),
        ("a\udc00", True, False, True),
        ("\u1c89", False, False, False),
        ("\u00b2", False, False, True),
    ]:
        got = (tables.starts_with_letter(text), tables.ends_with_letter(text), tables.has_alnum(text))
        assert got == (starts, ends, some), ascii(text)
    # Every pair of these, lone surrogates included, as `str.isalpha()` / `isalnum()` answer it.
    pool = ["a", "Z", "1", " ", "'", "ก", "่", "ª", "Ⅰ", "〇", "ǅ", "\U00020000", "\U0001f600", "\ud840", "\udc00"]
    for text in [a + b for a in pool for b in pool if (a, b) != ("\ud840", "\udc00")]:
        assert tables.starts_with_letter(text) is text[0].isalpha(), ascii(text)
        assert tables.ends_with_letter(text) is text[-1].isalpha(), ascii(text)
        assert tables.has_alnum(text) is any(c.isalnum() for c in text), ascii(text)


@pytest.mark.skipif(not UCD_15, reason="CPython 3.12's own classes are the reference")
def test_the_patterns_built_from_the_table_match_as_cpython_312_does(monkeypatch):
    text = "".join(map(chr, SCALARS))
    for digits, own in ((True, r"\d"), (False, r"\w")):
        assert re.findall(adapters._ucd15_class(digits), text) == re.findall(own, text)

    # Both sides of every edge of every table, before and after each kind of token.
    edges = {n + d for t in (tables.LETTERS, tables.NUMBERS, tables.DIGITS) for n in t for d in (-1, 0, 1)}
    marks = [chr(cp) for cp in sorted(edges) if cp not in range(0xD800, 0xE000)] + ["\u0345"]
    bodies = ["\n".join(f"{c}today{c} {c} days ago done{c} {c} weeks ago" for c in marks)]
    bodies += ["x\u0345 today (\u0662\u0660\u0662\u0666-\u0660\u0661-\u0660\u0661)"]

    def answers():
        return [
            (
                adapters.py_relative_scan(body),
                adapters.py_unresolved_terms(body.replace("days", "months")),
                [adapters.py_search_word("done|shipped", line) for line in body.split("\n")],
            )
            for body in bodies
        ]

    native = answers()
    monkeypatch.setattr(adapters, "_UCD_15", False)
    assert answers() == native
    assert native[-1][0]["matches"][0]["stamped"] is True
