"""J105-PT76 (owner ruling Q2, 2026-12-12): one line ending. LF on every platform.

A text-mode write with `newline=None` writes CRLF on Windows. No Windows runs here, so the writers
are held by the source (`newline=` named on every text write, the second half of
`test_encoding_gate.py`'s `encoding=`), and the two commands are run over streams that translate as
Windows' do.
"""

from __future__ import annotations

import ast
import io
import sys
from pathlib import Path

import pytest

from bantamkit import criticreplay, evalrun

REPO_ROOT = Path(__file__).resolve().parents[2]
PACKAGE = REPO_ROOT / "runtime-py" / "src" / "bantamkit"
# `_generated/` is compiled from TypeScript (its writers are the adapters'); the `*312` files are
# CPython's own code.
SOURCES = sorted(
    p for p in PACKAGE.rglob("*.py") if "_generated" not in p.parts and not p.stem.endswith("312")
) + [REPO_ROOT / "tools" / "crabpot-bantamkit" / "adapters.py"]


def _text_write_without_newline(call: ast.Call) -> bool:
    func = call.func
    if isinstance(func, ast.Attribute):
        name, mode_at = func.attr, 0 if func.attr == "open" else 1
    elif isinstance(func, ast.Name):
        name, mode_at = func.id, 1
    else:
        return False
    if any(kw.arg == "newline" for kw in call.keywords):
        return False
    if name == "write_text":
        return True
    if name not in ("open", "fdopen"):
        return False
    mode = next((kw.value for kw in call.keywords if kw.arg == "mode"), None)
    if mode is None and len(call.args) > mode_at:
        mode = call.args[mode_at]
    if not (isinstance(mode, ast.Constant) and isinstance(mode.value, str)):
        return False  # no mode is a read; a computed one (`os.open` flags) is not judged
    return "b" not in mode.value and any(c in mode.value for c in "wax+")


def _offenders(source: str) -> list[int]:
    return sorted(
        node.lineno
        for node in ast.walk(ast.parse(source))
        if isinstance(node, ast.Call) and _text_write_without_newline(node)
    )


def test_the_detector_sees_each_shape():
    bad = "p.write_text(t)\np.open('a')\nopen(p, 'w')\nos.fdopen(fd, mode='x')\n"
    good = (
        "p.write_text(t, newline='\\n')\np.open('ab')\nopen(p)\np.open()\n"
        "os.fdopen(fd, 'w', newline='\\n')\nos.open(p, flags)\np.write_bytes(b)\n"
    )
    assert _offenders(bad) == [1, 2, 3, 4]
    assert _offenders(good) == []


def test_every_text_write_names_its_line_ending():
    found = [
        f"{p.relative_to(REPO_ROOT)}:{line}"
        for p in SOURCES
        for line in _offenders(p.read_text(encoding="utf-8"))
    ]
    assert found == []


@pytest.mark.parametrize("command", [evalrun, criticreplay], ids=["evalrun", "criticreplay"])
@pytest.mark.parametrize("argv", [["--help"], ["--no-such-option"]], ids=["help", "usage"])
def test_a_command_writes_lf_where_the_platform_would_write_crlf(monkeypatch, command, argv):
    streams = {}
    for name in ("stdout", "stderr"):
        raw = io.BytesIO()
        streams[name] = raw
        monkeypatch.setattr(sys, name, io.TextIOWrapper(raw, encoding="utf-8", newline="\r\n"))
    with pytest.raises(SystemExit):
        command.main(argv)
    sys.stdout.flush()
    sys.stderr.flush()
    written = streams["stdout"].getvalue() + streams["stderr"].getvalue()
    assert b"\n" in written
    assert b"\r" not in written


def test_the_atomic_writer_holds_no_translation():
    """The compiled writer of a fact and of `index.md` asked the path separator: no arm is left."""
    source = (PACKAGE / "_generated" / "atomicwrite.py").read_text(encoding="utf-8")
    assert "\\r\\n" not in source
