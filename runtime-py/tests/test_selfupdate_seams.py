"""The `selfupdate` seams hold Python's answers under the generated decision (#316 G9, J97-5).

`update` hands the index's answer to `_generated/selfupdatecore.py`, compiled from
`runtime-ts/src/selfupdatecore.ts`; each primitive that answers differently per runtime is an
adapter row of `runtime-ts/src/selfupdateseams.ts` whose Python half is the hand-written code. These
pin the answers the generated code would otherwise have given as JavaScript does.
"""

from __future__ import annotations

import json
import sys

import pytest

from bantamkit import selfupdate as U
from bantamkit import updatecheck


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
    J97-L), and so is U+FEFF (U3 as Python)."""
    assert U.latest_from_index_payload(_report("\x850.36.0\x85")) == "\x850.36.0\x85"
    assert U.latest_from_index_payload(_report("\x1c0.36.0")) == "\x1c0.36.0"
    assert U.latest_from_index_payload(_report("\ufeff0.36.0")) == "\ufeff0.36.0"
    assert U.latest_from_index_payload(_report(" \u3000\u20280.36.0\t\xa0")) == "0.36.0"
    assert _update(output=" \x85 ").split("\n")[3] == "\x85"
    assert _update(output=" \u2028 ").split("\n")[3] == U.NO_OUTPUT
    assert _update(output="\ufeff").split("\n")[3] == "\ufeff"


def test_the_index_answer_is_read_at_pips_path_with_pythons_json(home):
    """The JSON path is pip's report (divergent by construction); NaN is JSON to CPython."""
    assert U.latest_from_index_payload('{"install":[{"metadata":{"version":"1"}}],"x":NaN}') == "1"
    with pytest.raises(U.UpdateRefused, match="carries no version string"):
        U.latest_from_index_payload(json.dumps({"version": "0.36.0"}))


def test_the_installer_answer_is_unpacked_and_its_code_tested_by_python(home):
    """`code, output = installer(command)` and `code != 0`, as the hand-written `update`."""
    with pytest.raises(ValueError):
        U.update("0.35.1", U.Origin("registry", ""), fetch=lambda c, t: _report("0.36.0"),
                 installer=lambda command: (0, "x", "y"), installed_version=lambda: "0.36.0")
    header = U.COMPARISON.format(program=U.PROGRAM, installed="0.35.1", latest="0.36.0")
    assert _update(code=False).startswith(header)
    with pytest.raises(U.UpdateRefused, match="exited True"):
        _update(code=True)


def test_a_refusal_is_the_hand_written_class(home):
    with pytest.raises(U.UpdateRefused) as caught:
        _update(shape="checkout")
    assert type(caught.value) is U.UpdateRefused
    assert caught.value.args == (str(caught.value),)
    assert "with git pull." in str(caught.value)


def test_the_recursion_limit_is_never_moved(home, monkeypatch):
    """J97-X (S1): nothing on `update`'s path sets the process-wide recursion limit. `_su_level`
    raised it for the record and the parse, and two calls overlapping in two threads left the
    raised limit behind (1003 after a 1000 start, J97-R). Seen from inside both seams."""
    limit = sys.getrecursionlimit()
    seen: list[int] = []
    real_record, real = U.record_update, U._stdlib312

    def record(latest, now=None):
        seen.append(sys.getrecursionlimit())
        return real_record(latest, now)

    class Spy:
        def __getattr__(self, name):
            return getattr(real, name)

        @staticmethod
        def json_loads(text):
            seen.append(sys.getrecursionlimit())
            return real.json_loads(text)

    monkeypatch.setattr(U, "record_update", record)
    monkeypatch.setattr(U, "_stdlib312", Spy())
    _update(installed="0.36.0")
    assert seen == [limit, limit]
    assert sys.getrecursionlimit() == limit


def test_an_index_answer_the_parser_cannot_nest_is_not_json(home, monkeypatch):
    """J97-X (S1, a driver decision the owner may revisit): a `RecursionError` out of the index
    parse is the NOT_JSON refusal, never a traceback. It was a traceback past the interpreter's
    limit (3.11 from ~992 levels, 3.12 from 9,998, the compiled build from 9,995), and between
    989 and 991 levels on 3.11 an answer read at the hand-written depth (`_su_level`)."""
    real = U._stdlib312

    class Deep:
        def __getattr__(self, name):
            return getattr(real, name)

        @staticmethod
        def json_loads(text):
            raise RecursionError("maximum recursion depth exceeded while decoding a JSON array")

    monkeypatch.setattr(U, "_stdlib312", Deep())
    with pytest.raises(U.UpdateRefused, match="not JSON") as caught:
        _update()
    assert caught.value.__cause__ is None
    with pytest.raises(U.UpdateRefused, match="not JSON"):
        U.latest_from_index_payload("[]")


def test_a_record_the_encoder_cannot_nest_is_left_as_it_was(home, monkeypatch):
    """J97-X (S1, a driver decision the owner may revisit): a `RecursionError` out of the
    record's `json.dumps` writes nothing, as an unwritable record writes nothing; the update
    itself answers. It was a traceback, and on 3.12 a record nested 992-993 levels (993
    compiled) was written at the hand-written depth (`_su_level`)."""
    path = home / ".bantamkit" / "update-check.json"
    body = '{"npm": {"latest": "0.41.0", "checked_at": "2026-12-01"}}\n'
    path.write_text(body, encoding="utf-8")
    real = U.json.dumps

    def dumps(value, **kwargs):
        if kwargs.get("indent") == 2:
            raise RecursionError("maximum recursion depth exceeded")
        return real(value, **kwargs)

    monkeypatch.setattr(U.json, "dumps", dumps)
    assert U.record_update("0.42.0", now="2026-12-11T00:00:00Z") is False
    assert path.read_text(encoding="utf-8") == body
    assert isinstance(_update(installed="0.36.0"), str)
    assert path.read_text(encoding="utf-8") == body


def test_an_index_answer_nested_past_the_one_limit_is_not_json(home):
    """U7 / D16 (#316 J103-A3): an index answer nested more than `PARSE_JSON_DEPTH` (512) levels is
    the NOT_JSON refusal before the parser sees it, on every interpreter and both builds; Node
    answers the same. Until J103-A3 the depth an answer was refused at was the interpreter's own
    (3.11 about 992, 3.12/3.13 about 9,995-9,997, 3.14 none) and Node's (about 1,562 cold)."""
    from bantamkit._generated._ts2py_adapters import PARSE_JSON_DEPTH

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
