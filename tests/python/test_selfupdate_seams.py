"""`selfupdate` keeps Python's answers under the generated walk (#316 G9, J97-5, J105-PT26).

`update` runs `_generated/selfupdatecore.py`, compiled from `runtime-ts/src/selfupdatecore.ts`.
These pin the answers the generated code would otherwise have given as JavaScript does, and the
edge's own: the exceptions, the JSON path, the unpacking, the record's bytes and mode.
"""

from __future__ import annotations

import json
import shlex
import sys

import pytest

from bantamkit import selfupdate as U
from bantamkit import stdlib312, updatecheck
from bantamkit._generated.shellwords import shlex_join

#: The function itself, so that `_run` may put a stub in its place more than once.
UPDATE = U.update


def _report(version: object) -> str:
    return json.dumps({"install": [{"metadata": {"version": version}}]})


@pytest.fixture
def home(tmp_path, monkeypatch):
    (tmp_path / ".bantamkit").mkdir()
    monkeypatch.setattr(updatecheck, "_home", lambda: tmp_path)
    return tmp_path


def _update(installed="0.35.1", shape="registry", output="done", code=0, found="0.36.0", body=None):
    return U.update(
        installed,
        U.Origin(shape, "/tree"),
        fetch=lambda command, timeout: _report("0.36.0") if body is None else body,
        installer=lambda command: (code, output),
        installed_version=lambda: found,
    )


def test_the_version_and_the_installer_words_are_stripped_of_the_shared_whitespace(home):
    """U2 / U3 of J97-1, ruled 2026-12-10 (J97-L): only the whitespace both `str.strip()` and JS
    `trim()` strip. U+0085 and U+001C-001F are kept (U2 as Node; `str.strip()` took them until
    J97-L), and so is U+FEFF (U3 as Python). A version that keeps one is no version, and a control
    character in the installer's words is shown as a space."""
    for kept in ("\x850.36.0\x85", "\x1c0.36.0", "\ufeff0.36.0"):
        with pytest.raises(U.UpdateRefused, match="carries no version string"):
            U.latest_from_index_payload(_report(kept))
    assert U.latest_from_index_payload(_report(" \u3000\u20280.36.0\t\xa0")) == "0.36.0"
    assert _update(output=" \x85 ").split("\n")[3] == " "
    assert _update(output=" \u2028 ").split("\n")[3] == U.NO_OUTPUT
    assert _update(output="\ufeff").split("\n")[3] == "\ufeff"


def test_the_index_answer_is_read_at_pips_path_with_pythons_json(home):
    """The JSON path is pip's report (divergent by construction); NaN is JSON to CPython."""
    assert U.latest_from_index_payload('{"install":[{"metadata":{"version":"1"}}],"x":NaN}') == "1"
    with pytest.raises(U.UpdateRefused, match="carries no version string"):
        U.latest_from_index_payload(json.dumps({"version": "0.36.0"}))


def test_the_installer_answer_is_unpacked_and_its_code_is_an_integer(home):
    """`code, output = installer(command)`, two items; `False` is exit 0, `True` exit 1."""
    with pytest.raises(ValueError):
        U.update("0.35.1", U.Origin("registry", ""), fetch=lambda c, t: _report("0.36.0"),
                 installer=lambda command: (0, "x", "y"), installed_version=lambda: "0.36.0")
    header = U.COMPARISON.format(program=U.PROGRAM, installed="0.35.1", latest="0.36.0")
    assert _update(code=False).startswith(header)
    with pytest.raises(U.UpdateRefused, match="exited 1:"):
        _update(code=True)


def test_a_refusal_is_the_public_class_and_carries_its_sentence_alone(home):
    with pytest.raises(U.UpdateRefused) as caught:
        _update(shape="checkout")
    assert type(caught.value) is U.UpdateRefused
    assert caught.value.args == (str(caught.value),)
    assert caught.value.__cause__ is None
    assert "with git pull." in str(caught.value)


@pytest.mark.parametrize("error", [ValueError("v"), RuntimeError("r"), KeyboardInterrupt()])
def test_a_fetch_that_fails_with_anything_but_an_oserror_is_not_called_unreachable(home, error):
    """`TimeoutError` and `OSError` are `fetch`'s contract. Anything else is a bug in it and is
    raised as it is, with nothing recorded."""

    def fetch(command, timeout):
        raise error

    with pytest.raises(type(error)) as caught:
        U.update("0.35.1", U.Origin("registry", ""), fetch=fetch)
    assert caught.value is error
    assert list((home / ".bantamkit").iterdir()) == []


def test_the_recursion_limit_is_never_moved(home, monkeypatch):
    """J97-X (S1): nothing on `update`'s path sets the process-wide recursion limit. Two calls
    overlapping in two threads once left a raised limit behind. Seen from inside the two parses."""
    limit = sys.getrecursionlimit()
    seen: list[int] = []
    real = stdlib312.json_loads

    def json_loads(text, **kwargs):
        seen.append(sys.getrecursionlimit())
        return real(text, **kwargs)

    (home / ".bantamkit" / "update-check.json").write_text("{}", encoding="utf-8")
    monkeypatch.setattr(stdlib312, "json_loads", json_loads)
    _update(installed="0.36.0")
    assert seen == [limit, limit]
    assert sys.getrecursionlimit() == limit


def test_an_index_answer_the_parser_cannot_nest_is_not_json(home, monkeypatch):
    """J97-X (S1, a driver decision the owner may revisit): a `RecursionError` out of the index
    parse is the NOT_JSON refusal, never a traceback."""

    def deep(text, **kwargs):
        raise RecursionError("maximum recursion depth exceeded while decoding a JSON array")

    monkeypatch.setattr(stdlib312, "json_loads", deep)
    with pytest.raises(U.UpdateRefused, match="not JSON") as caught:
        _update()
    assert caught.value.__cause__ is None
    with pytest.raises(U.UpdateRefused, match="not JSON"):
        U.latest_from_index_payload("[]")


def test_a_record_nested_to_the_limit_is_merged(home):
    """The deepest record the reader takes (512 levels) is written back whole: the encoder needs no
    more of the stack than the reader's limit leaves it."""
    path = home / ".bantamkit" / "update-check.json"
    nested = "[" * 511 + "]" * 511
    path.write_text(f'{{"npm": {nested}}}', encoding="utf-8")
    assert U.record_update("0.42.0", now="2026-12-11T00:00:00Z") is True
    written = json.loads(path.read_text(encoding="utf-8"))
    assert written["npm"] == json.loads(nested)
    assert written["pypi"]["latest"] == "0.42.0"


def test_a_record_holding_a_lone_surrogate_is_merged(home):
    """The writer escapes it as `JSON.stringify` does. Until J105-PT26 the write raised
    `UnicodeEncodeError` out of `--update` and left its temp file behind."""
    path = home / ".bantamkit" / "update-check.json"
    path.write_text('{"npm": {"latest": "\\ud800"}}', encoding="utf-8")
    assert U.record_update("0.42.0", now="2026-12-11T00:00:00Z") is True
    assert '"latest": "\\ud800"' in path.read_text(encoding="utf-8")
    assert [p.name for p in path.parent.iterdir()] == ["update-check.json"]


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX modes")
def test_a_directory_that_cannot_be_written_leaves_the_record_as_it_was(home):
    path = home / ".bantamkit" / "update-check.json"
    path.write_text("{}", encoding="utf-8")
    path.parent.chmod(0o500)
    try:
        assert U.record_update("0.42.0") is False
        assert "updated bantamkit-mcp" in _update()
    finally:
        path.parent.chmod(0o700)
    assert path.read_text(encoding="utf-8") == "{}"
    assert [p.name for p in path.parent.iterdir()] == ["update-check.json"]


def _run(monkeypatch, install, **kwargs):
    """`run_update` over a stub index and installer: the exit code and the two streams."""
    out: list[str] = []
    err: list[str] = []

    def update(installed, origin):
        return UPDATE(installed, origin, fetch=lambda c, t: _report("0.36.0"),
                      installer=lambda c: (kwargs.get("code", 0), "w"),
                      installed_version=lambda: "0.36.0")

    monkeypatch.setattr(U, "update", update)
    code = U.run_update(out.append, err.append, "0.35.1", lambda: "/pkg", install)
    return code, "".join(out), "".join(err)


def test_run_update_writes_one_stream_and_answers_the_exit_code(home, monkeypatch):
    """What `mcpserver._run_update` does by hand: stdout and 0 for an update that ran, else
    `error: <sentence>` on stderr and 1."""
    code, out, err = _run(monkeypatch, lambda: ("registry", None))
    assert (code, err) == (0, "")
    assert out.endswith("until the host reconnects.\n")
    code, out, err = _run(monkeypatch, lambda: ("registry", None), code=7)
    assert (code, out) == (1, "")
    assert err.startswith("error: the update command exited 7: ")


def test_run_update_names_the_package_root_for_a_shape_without_an_origin(home, monkeypatch):
    for origin in (None, ""):
        code, out, err = _run(monkeypatch, lambda o=origin: ("checkout", o))
        assert (code, out) == (1, "")
        assert "out of a source tree at /pkg that" in err
    assert "tree at /src:" in _run(monkeypatch, lambda: ("linked", "/src"))[2]


def test_run_update_quotes_why_a_shape_could_not_be_derived(home, monkeypatch):
    code, out, err = _run(monkeypatch, lambda: "its origin is a git {url}")
    assert (code, out) == (1, "")
    assert err == f"error: {U.SHAPE_UNKNOWN.format(reason='its origin is a git {url}')}\n"


def test_the_printed_command_is_quoted_as_shlex_join_quotes_it():
    """`shellwords.ts` is the rule of both runtimes; `shlex.join` is what it must equal."""
    letters = ["a", "_", "-", "/", "=", " ", "'", '"', "$", "\n", "\\", "\u0e01", "\u212a"]
    words = ["", *letters, *(a + b for a in letters for b in letters)]
    for word in words:
        assert shlex_join([word]) == shlex.join([word]), repr(word)
    assert shlex_join(words) == shlex.join(words)
    assert shlex_join([]) == ""


def test_an_index_answer_nested_past_the_one_limit_is_not_json(home):
    """U7 / D16 (#316 J103-A3): an index answer nested more than `PARSE_JSON_DEPTH` (512) levels is
    the NOT_JSON refusal before the parser sees it, on every interpreter and both builds; Node
    answers the same. Until J103-A3 the depth an answer was refused at was the interpreter's own
    (3.11 about 992, 3.12/3.13 about 9,995-9,997, 3.14 none) and Node's (about 1,562 cold)."""
    from bantamkit._generated.jsondepth import PARSE_JSON_DEPTH

    assert PARSE_JSON_DEPTH == 512
    for depth in (513, 9000, 100_000):
        nested = "[" * depth + "]" * depth
        with pytest.raises(U.UpdateRefused, match="the response is not JSON"):
            U.latest_from_index_payload(nested)
        with pytest.raises(U.UpdateRefused, match="the response is not JSON"):
            U.update("0.35.1", U.Origin("registry", ""), fetch=lambda c, t, n=nested: n)
    # 512 levels are parsed: a list is not an index answer, but it is JSON.
    nested = "[" * 512 + "]" * 512
    with pytest.raises(U.UpdateRefused) as caught:
        U.latest_from_index_payload(nested)
    assert "not JSON" not in str(caught.value)


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX modes and umask")
@pytest.mark.parametrize(
    ("umask", "mode"), [(0o022, 0o600), (0o077, 0o600), (0o000, 0o600), (0o277, 0o400)]
)
def test_the_record_is_written_0600_less_the_umask(home, umask, mode):
    """The record's mode, pinned (J97-X): `mkstemp`'s 0600, which the process umask still masks
    (an owner bit it clears is cleared: 0400 under 0277), as Node's `writeFileSync(..., {mode:
    0o600})` answers since J97-L (`test/selfupdate.test.mjs`)."""
    import os

    path = home / ".bantamkit" / "update-check.json"
    path.write_text('{"pypi": {"latest": "0.1.0"}}', encoding="utf-8")
    path.chmod(0o644)
    before = os.umask(umask)
    try:
        assert U.record_update("1.2.3", "2026-12-11") is True
    finally:
        os.umask(before)
    assert path.stat().st_mode & 0o777 == mode
