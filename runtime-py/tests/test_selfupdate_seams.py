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


def _frames_to(code) -> int:
    frame, count = sys._getframe(1), 0
    while frame is not None and frame.f_code is not code:
        count, frame = count + 1, frame.f_back
    return count


def test_the_record_and_the_parse_run_at_the_hand_written_depth(home, monkeypatch):
    """The hand-written `update` called `record_update` itself, and `latest_from_index_payload`
    called `json_loads` itself; the frames the generated decision put between are given back to
    the recursion limit for those calls (`_su_level`), so a record or an answer nested near the
    limit stops at the depth it stopped at (991 levels written at dfa1f2b3 on 3.12.13, 989
    without)."""
    limit = sys.getrecursionlimit()
    seen: dict[str, int] = {}
    update_code = U.update.__code__

    def record(latest, now=None):
        seen["record"] = _frames_to(update_code) - (sys.getrecursionlimit() - limit)
        return True

    real = U._stdlib312

    class Spy:
        @staticmethod
        def json_loads(text):
            seen.setdefault("parse", _frames_to(update_code) - (sys.getrecursionlimit() - limit))
            return real.json_loads(text)

    monkeypatch.setattr(U, "record_update", record)
    monkeypatch.setattr(U, "_stdlib312", Spy)
    _update(installed="0.36.0")
    assert seen == {"record": 1, "parse": 2}
    assert sys.getrecursionlimit() == limit


@pytest.mark.skipif(sys.version_info < (3, 12), reason="CPython 3.12's C recursion budget")
def test_an_index_answer_nested_near_the_c_limit_is_still_refused(home):
    """UNRULED (J97-5, reported): CPython 3.12 parses JSON against a fixed C recursion budget, and
    the compiled build's native frames spend 2-3 of it, so an index answer nested 9995-9997 deep is
    refused on the pure build and a `RecursionError` on the compiled one (as `updatecheck`'s record
    at 9996-9997 since J97-2). Pinned: 9000 levels (under pytest's own frames) are refused on
    both builds."""
    nested = "[" * 9000 + "]" * 9000
    with pytest.raises(U.UpdateRefused, match="not with a version"):
        U.latest_from_index_payload(nested)
    with pytest.raises(U.UpdateRefused, match="not with a version"):
        U.update("0.35.1", U.Origin("registry", ""), fetch=lambda c, t: nested)
