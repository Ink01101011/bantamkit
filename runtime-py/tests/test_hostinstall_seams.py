"""The Python answers the `hostinstall` shim and its seams hold (#316 G9, J97-4).

`runtime-ts/src/hostinstall.ts` is generated; where the TypeScript's own spelling would answer
differently from the hand-written module (82fc1f3c), a seam of `runtime-ts/src/hostinstallseams.ts`
or the shim keeps Python's answer. Each case below names what Node answers instead; none is
reachable from the command line, which passes neither odd arguments nor an unknown host, except the
depth band, which `--install cursor` reaches (`docs/porting.md`, *G9 as it stands*, J97-4).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bantamkit import hostinstall as M


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("APPDATA", raising=False)
    return tmp_path


def test_args_that_are_no_iterable_raise_cpythons_sentence(home: Path) -> None:
    """`list(args)`, as the hand-written `entry_for` began (the spread says `Value after * must be
    an iterable, not NoneType`); Node answers `args is not iterable`."""
    with pytest.raises(TypeError) as raised:
        M.install("cursor", "/b", None)  # type: ignore[arg-type]
    assert str(raised.value) == "'NoneType' object is not iterable"
    assert M.entry_for("copilot", "c", ("a",)) == {"type": "stdio", "command": "c", "args": ["a"]}


@pytest.mark.parametrize(
    ("args", "line"),
    [
        (["\x1c"], "  command: /b"),
        (["x\x85"], "  command: /b x"),
        (["﻿"], "  command: /b ﻿"),
    ],
)
def test_the_command_line_is_rstripped_by_python(home: Path, args: list[str], line: str) -> None:
    """`str.rstrip`, not JS `\\s` (D15): Node keeps U+001C-U+001F and U+0085 and strips U+FEFF."""
    assert M.install("cursor", "/b", args).split("\n")[3] == line


@pytest.mark.parametrize(
    ("host", "named"),
    [("it's", '"it\'s"'), ("\x00", "'\\x00'"), ("ไทย", "'ไทย'")],
)
def test_an_unknown_host_is_named_by_repr(home: Path, host: str, named: str) -> None:
    """`repr(host)`; Node quotes it as given (`'it's'`, a raw NUL)."""
    with pytest.raises(M.InstallError) as raised:
        M.install(host, "/b", [])
    assert str(raised.value).startswith(f"unknown host {named}; choose one of: ")


def test_a_str_path_reaches_the_read_as_given(home: Path) -> None:
    """The hand-written `has_bantamkit_hooks(str)` handed the `str` to `_read_config`, which needs a
    `Path` (`AttributeError` for a file that exists); the generated tiers' `str` is a `Path`, as the
    retired adapter row made it."""
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True)
    settings.write_text("{}", encoding="utf-8")
    with pytest.raises(AttributeError):
        M.has_bantamkit_hooks(str(settings))  # type: ignore[arg-type]
    from bantamkit.storage import tiers

    assert tiers.hook_tier(str(home), str(home)) is False


def _nested(n: int) -> str:
    return '{"x": ' + "[" * n + "]" * n + "}"


def _writes_directly(path: Path, n: int) -> bool:
    """Whether the hand-written write of what `install` writes for a file nested `n` deep fits the
    stack, called one frame below this one, as `install` calls it."""
    data = json.loads(_nested(n))
    data["mcpServers"] = {"bantamkit": {"command": "/b", "args": []}}
    try:
        M._write_config(path, data)
    except RecursionError:
        return False
    return True


def _installs(n: int) -> bool:
    path = M.host_config_path("cursor")
    path.write_text(_nested(n), encoding="utf-8")
    try:
        M.install("cursor", "/b", [], force=True)
    except RecursionError:
        return False
    return True


def test_a_deep_file_is_written_at_the_hand_written_depth(home: Path) -> None:
    """The generated `install` and the seam are frames the hand-written `install` did not have; the
    seam gives them back to the recursion limit for the write (`_hi_level`), so a file nested to the
    depth the hand-written write reached is written and one level deeper is not (before: two levels
    sooner, a `RecursionError` traceback from `--install cursor` where 82fc1f3c wrote)."""
    path = M.host_config_path("cursor")
    path.parent.mkdir(parents=True)
    scratch = home / "direct.json"
    deepest = next(n for n in range(1100, 0, -1) if _writes_directly(scratch, n))
    assert _installs(deepest)
    assert not _installs(deepest + 1)


@pytest.mark.parametrize(
    "command",
    ["node /x/bantamkit/dist/cli.js --hook", "x bantamkit", "bantamkit-hook", "other --hook"],
)
def test_the_ownership_tests_answer_a_bool(command: str) -> None:
    """The hand-written tests answered `bool`; the compiled `_is_legacy_ours` answers `1` / `0`
    for its `or` chain, so the shim answers `bool(...)` of it (on both builds)."""
    hook = {"type": "command", "command": command}
    for answer in (
        M._is_legacy_ours(hook),
        M._is_exactly_ours(hook, command),
        M._is_our_hook(hook),
        M._is_ours({"hooks": [hook]}),
    ):
        assert type(answer) is bool


# J97-P: the read seam tags only the member of a host file the generated module reads (`hooks`, or
# the server key and its entry) and holds every other value as `json.loads` read it.


def test_the_members_nothing_reads_are_written_back_as_read(home: Path) -> None:
    """Integers past 2^53, `1.0`, `-0.0`, non-ASCII text and key order, outside the member read and
    beside the entry inside it, come back as `json.dumps` writes what `json.loads` read."""
    text = (
        '{\n  "z": 12345678901234567890,\n  "a": [1.0, -0.0, "\\u0e44"],\n  "mcpServers": {\n'
        '    "other": {"n": 99999999999999999999},\n    "bantamkit": {"command": "old"}\n  },\n'
        '  "hooks": {"Stop": []}\n}\n'
    )
    for path in (home / ".cursor" / "mcp.json", home / ".claude" / "settings.json"):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    M.install("cursor", "/b", [], force=True)
    M.install_hooks(yes=True, tell=lambda _: None)
    cursor = json.loads((home / ".cursor" / "mcp.json").read_text(encoding="utf-8"))
    hooks = json.loads((home / ".claude" / "settings.json").read_text(encoding="utf-8"))
    for written in (cursor, hooks):
        assert list(written) == ["z", "a", "mcpServers", "hooks"]
        assert written["z"] == 12345678901234567890
        assert repr(written["a"]) == "[1.0, -0.0, 'ไ']"
    assert cursor["mcpServers"]["other"] == {"n": 99999999999999999999}
    assert list(cursor["mcpServers"]) == ["other", "bantamkit"]
