"""The Python answers the `hostinstall` shim and its seams hold (#316 G9, J97-4).

`runtime-ts/src/hostinstall.ts` is generated; where the TypeScript's own spelling would answer
differently from the hand-written module (82fc1f3c), a seam (`runtime-ts/src/hostinstallseams.ts`,
`hostfileseams.ts`) or the shim keeps Python's answer. Each case below names what Node
answers instead; none is reachable from the command line, which passes neither odd arguments nor
an unknown host. The owner's rulings of 2026-12-10 (J97-L) moved D12, D15 and the
unknown host's quoting to one answer on both runtimes; the tests below hold the ruled answers.
"""

from __future__ import annotations

import json
import os
import random
import shutil
import sys
import threading
from pathlib import Path

import pytest

from bantamkit import hostinstall as M
from bantamkit._generated import jsondepth


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("APPDATA", raising=False)
    return tmp_path


def test_a_command_or_args_of_the_wrong_type_raise_one_sentence(home: Path) -> None:
    """J103-A2 (F8): a command that is not a string or args that are not a list raise `TypeError`
    with `ARGS_REFUSAL` on both runtimes (`--suite install`, the `install(...)` direct calls),
    after the host check and before anything is read or written. It was each runtime's own until
    then (`'NoneType' object is not iterable` from `list(args)` here, `args is not iterable` on
    Node; ruled different 2026-12-10, superseded by the 2026-12-11 definition), and a string or a
    tuple of args installed here."""
    for command, args in (("/b", None), (None, []), ("/b", "ab"), ("/b", ("a",)), ("/b", {"a": 1})):
        with pytest.raises(TypeError) as raised:
            M.install("cursor", command, args)  # type: ignore[arg-type]
        assert type(raised.value) is TypeError
        assert str(raised.value) == "install takes the command as a string and its args as a list"
    assert not (home / ".cursor").exists()
    with pytest.raises(M.InstallError):
        M.install("nope", None, None)  # type: ignore[arg-type]
    assert M.entry_for("copilot", "c", ("a",)) == {"type": "stdio", "command": "c", "args": ["a"]}


@pytest.mark.parametrize(
    ("args", "line"),
    [
        (["\x1c"], "  command: /b \x1c"),
        (["x\x85"], "  command: /b x\x85"),
        (["﻿"], "  command: /b"),
        (["x \u3000"], "  command: /b x"),
    ],
)
def test_the_command_line_is_trimmed_at_javascripts_whitespace(
    home: Path, args: list[str], line: str
) -> None:
    """D15, ruled as Node 2026-12-10 (J97-L): the line's end is trimmed of what JavaScript's `\\s`
    matches, so U+001C-U+001F and U+0085 stay and U+FEFF goes (`str.rstrip` until then)."""
    assert M.install("cursor", "/b", args).split("\n")[3] == line


@pytest.mark.parametrize(
    ("host", "named"),
    [("it's", "'it's'"), ("\x00", "'\x00'"), ("ไทย", "'ไทย'")],
)
def test_an_unknown_host_is_quoted_as_given(home: Path, host: str, named: str) -> None:
    """Ruled as Node 2026-12-10 (J97-L): the name between single quotes as given (`'it's'`, a raw
    NUL); `repr(host)` until then (`"it's"`, `'\\x00'`)."""
    with pytest.raises(M.InstallError) as raised:
        M.install(host, "/b", [])
    assert str(raised.value).startswith(f"unknown host {named}; choose one of: ")


@pytest.mark.parametrize(
    "host",
    [("a",), b"cursor", {"a"}, 1j, None, ["cursor"], 5],
    ids=["tuple", "bytes", "set", "complex", "None", "list", "int"],
)
def test_an_unknown_host_that_is_not_a_string_is_spelled_by_repr(home: Path, host: object) -> None:
    """J97-X (S7): the ruling quotes a string as given; any other host is spelled as 2ea1bd8e
    spelled it, `repr` (`('a',)`, `b'cursor'`, `None`, `['cursor']`), where the generated
    `String()` raised a ts2py `TypeError` for a tuple, bytes, set or complex and wrote `'null'` or
    `'cursor'` for `None` or `['cursor']`."""
    with pytest.raises(M.InstallError) as raised:
        M.install(host, "/b", [])  # type: ignore[arg-type]
    assert str(raised.value) == (
        f"unknown host {host!r}; choose one of: claude, claude-desktop, copilot, cursor"
    )


@pytest.mark.parametrize("host", [("a",), None, 5], ids=["tuple", "None", "int"])
def test_the_config_path_of_a_host_that_is_not_a_string_is_refused(
    home: Path, host: object
) -> None:
    """J105-PT87: 0.40.1's class and sentence, the host by its `str` (`None`, not `null`); the
    generated `String()` raised a crabpot `TypeError` for the tuple."""
    with pytest.raises(M.InstallError) as raised:
        M.host_config_path(host)  # type: ignore[arg-type]
    assert str(raised.value) == f"no configuration file is written for {host}"


@pytest.mark.parametrize("host", ["cursor", "claude"])
def test_an_arg_that_is_not_a_string_is_refused_before_anything_is_written(
    home: Path, host: str
) -> None:
    """J105-PT87: 0.40.1's `TypeError`, which `" ".join(args)` raised once the file was written."""
    with pytest.raises(TypeError) as raised:
        M.install(host, "/b", ["a", 1])  # type: ignore[list-item]
    assert str(raised.value) == "sequence item 1: expected str instance, int found"
    assert list(home.iterdir()) == []


def test_a_str_path_reaches_the_read_as_given(home: Path) -> None:
    """The hand-written `has_bantamkit_hooks(str)` handed the `str` to `_read_config`, which needs a
    `Path` (`AttributeError` for a file that exists); the generated tiers' `str` is a `Path`, as the
    retired adapter row made it."""
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True)
    settings.write_text("{}", encoding="utf-8")
    with pytest.raises(AttributeError, match="'str' object has no attribute 'read_text'"):
        M.has_bantamkit_hooks(str(settings))  # type: ignore[arg-type]
    from bantamkit.storage import tiers

    assert tiers.hook_tier(str(home), str(home)) is False


def _nested(n: int) -> str:
    """A host file `n` levels deep, its top-level object counted."""
    return '{"x": ' + "[" * (n - 1) + "]" * (n - 1) + "}"


def _install(n: int) -> str:
    path = M.host_config_path("cursor")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(_nested(n), encoding="utf-8")
    return M.install("cursor", "/b", [], force=True)


def test_a_file_nested_past_the_limit_is_refused_and_nothing_raises(home: Path) -> None:
    """D12, ruled 2026-12-10 (J97-L): one refusal on both runtimes for a file nested more than 988
    levels, the depth CPython 3.12 read and wrote from the command line before the ruling; until
    then a `RecursionError` traceback (Python, from ~990) or a `RangeError` (Node, from ~1550).

    J97-X (S1): the call no longer raises the recursion limit, so on CPython 3.11, whose C parser
    counts the caller's frames, a file this deep under a deep caller (pytest's) is refused with
    the same sentence; 3.12 and later read it at any caller depth and write it without recursing
    (`hostfile.ts`)."""
    if sys.version_info >= (3, 12):
        assert _install(988).startswith("installed bantamkit into cursor")
    else:
        with pytest.raises(M.InstallError, match="is nested too deeply"):
            _install(988)
    for n in (989, 5_000, 100_000):
        with pytest.raises(M.InstallError) as raised:
            _install(n)
        assert str(raised.value) == (
            f"{M.host_config_path('cursor')} is nested too deeply (more than 988 levels), "
            "so this refuses to touch it"
        )
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True)
    deep = '{"hooks": {"Stop": [' + "[" * 5_000 + "]" * 5_000 + "]}}"
    settings.write_text(deep, encoding="utf-8")
    with pytest.raises(M.InstallError, match="is nested too deeply"):
        M.install_hooks(yes=True)
    with pytest.raises(M.InstallError, match="is nested too deeply"):
        M.remove_hooks(yes=True)
    assert M.has_bantamkit_hooks(settings) is False


def _deep(n: int, call):
    """`call()` with `n` frames of this test's own below it."""
    return call() if n == 0 else _deep(n - 1, call)


def test_no_call_moves_the_recursion_limit(home: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """J97-X (S1): `_headroom` raised the process-wide recursion limit for every install and hook
    flag, and `_hi_level` raised it again around each read, write and comparison; two calls
    overlapping in two threads left a raised limit behind (2084 after a 1000 start, J97-R), and
    CPython 3.11 died of SIGBUS in a 512 KiB thread where it had raised `RecursionError`. Seen from
    inside the write, from three threads at once (one host each), and after."""
    limit = sys.getrecursionlimit()
    seen: list[int] = []
    hosts = ("claude-desktop", "copilot", "cursor")
    gate = threading.Barrier(len(hosts))
    real = M._write_config

    def write(path, data):
        seen.append(sys.getrecursionlimit())
        real(path, data)

    monkeypatch.setattr(M, "_write_config", write)
    for host in hosts:
        path = M.host_config_path(host)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(_nested(900), encoding="utf-8")
    failed: list[BaseException] = []

    def one(host: str) -> None:
        try:
            gate.wait()
            for _ in range(3):
                M.install(host, "/b", [], force=True)
        except BaseException as exc:  # noqa: BLE001 - reported below
            failed.append(exc)

    threads = [threading.Thread(target=one, args=(host,)) for host in hosts]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert failed == []
    M.install_hooks(yes=True, tell=lambda line: None)
    M.remove_hooks(yes=True, tell=lambda line: None)
    M.has_bantamkit_hooks(M.claude_settings_path())
    assert seen and set(seen) == {limit}
    assert sys.getrecursionlimit() == limit


def test_a_deep_caller_gets_the_file_written_or_the_refusal(home: Path) -> None:
    """J97-X (S1, a driver decision the owner may revisit): with no limit raised for the call, a
    caller deep in its own stack meets the parsers' limits sooner. The answer is the bytes a
    shallow caller writes, or the "nested too deeply" refusal (CPython 3.11, whose C parser counts
    the caller's frames), never a `RecursionError`."""
    written = None
    if sys.version_info >= (3, 12):
        _install(988)
        written = M.host_config_path("cursor").read_bytes()
    for depth in (300, 800):
        try:
            answer = _deep(depth, lambda: _install(988))
        except M.InstallError as refused:
            assert sys.version_info < (3, 12)
            assert "is nested too deeply (more than 988 levels)" in str(refused)
        else:
            assert answer.startswith("installed bantamkit into cursor")
            assert M.host_config_path("cursor").read_bytes() == written


def _written(path: Path, data: object, unit: str) -> bytes:
    """The bytes `_write_config` leaves for `data` over a file indented by `unit`."""
    path.write_text("{\n" + unit + '"x": 1\n}\n', encoding="utf-8")
    M._write_config(path, data)  # type: ignore[arg-type]
    return path.read_bytes()


def test_the_file_written_is_json_dumps(tmp_path: Path) -> None:
    """The one writer (`hostfile.ts`, compiled; J105-PT16) spells what `json.dumps(data,
    indent=<unit>, ensure_ascii=False)` spells, a lone surrogate as its escape: every scalar and
    container JSON has, three units, 1,500 seeded documents, and a file 988 levels deep, where
    `json.dumps` with an indent meets the recursion limit."""
    rnd = random.Random(97)
    leaves = [
        None, True, False, 0, -7, 10**30, 1.0, 1.5, -0.0, 1e300, 5e-324, "", "ไทย 🎉", "\ud800x",
        "x\udc00", 'q"\\\n\r\x1f\x7f\x85\u2028', "a, b: [c]", [], {},
    ]
    keys = ["k", "", "9", "10", "a\nb", "ไทย", "\udfff", "__proto__", "constructor"]

    def value(level: int):
        roll = rnd.random()
        if level > 5 or roll < 0.4:
            return rnd.choice(leaves)
        if roll < 0.7:
            return [value(level + 1) for _ in range(rnd.randint(0, 3))]
        return {rnd.choice(keys): value(level + 1) for _ in range(rnd.randint(0, 3))}

    path = tmp_path / "host.json"
    for _ in range(1500):
        data = {rnd.choice(keys): value(1) for _ in range(rnd.randint(0, 4))}
        unit = rnd.choice(["  ", "\t", "    "])
        text = json.dumps(data, indent=unit, ensure_ascii=False) + "\n"
        want = "".join(f"\\u{ord(c):04x}" if "\ud800" <= c <= "\udfff" else c for c in text)
        assert _written(path, data, unit) == want.encode("utf-8")
    if sys.version_info >= (3, 12):  # 3.11's C encoder counts the caller's frames
        deep: list = []
        for _ in range(986):  # 987 lists, so the file is 988 levels deep
            deep = [deep]
        opened = "".join("\n" + "  " * level + "[" for level in range(2, 987))
        closed = "".join("\n" + "  " * level + "]" for level in range(986, 0, -1))
        inner = "\n" + "  " * 987 + "[]"
        want = '{\n  "x": [' + opened + inner + closed + "\n}\n"
        assert _written(path, {"x": deep}, "  ") == want.encode("utf-8")


def test_a_write_json_cannot_hold_is_refused_and_the_file_kept(tmp_path: Path) -> None:
    """What reaches `_write_config` from a Python caller and is no JSON raises `json.dumps`' own
    error."""
    path = tmp_path / "host.json"
    path.write_text("{}", encoding="utf-8")
    loop: list = []
    loop.append(loop)
    for odd in ({"a": {1, 2}}, {"a": b"x"}, {(1,): 1}, {"x": loop}):
        with pytest.raises((TypeError, ValueError)):
            M._write_config(path, odd)
        assert path.read_text(encoding="utf-8") == "{}"
    assert [p.name for p in tmp_path.iterdir()] == ["host.json"]


@pytest.mark.parametrize(
    ("number", "shown"),
    [
        ("1e400", "Infinity"), ("-1E+999", "-Infinity"), ("1.0e400", "Infinity"), ("NaN", "NaN"),
        ("Infinity", "Infinity"), ("-Infinity", "-Infinity"), ("9" * 309 + ".0", "Infinity"),
        ("-" + "9" * 400 + ".5", "-Infinity"),
    ],
    ids=["e", "E+", "fraction-e", "NaN", "Infinity", "minus", "309-digits", "400-digits"],
)
def test_every_spelling_of_a_number_json_cannot_carry_is_found(
    home: Path, number: str, shown: str
) -> None:
    """The premise of `MAY_NOT_BE_FINITE` (`hostfile.ts`): a text it does not match holds no such
    number, so the values are not walked. The first in document order is named."""
    path = _seed('{"a": [1, {"b": ' + number + '}], "c": NaN}')
    with pytest.raises(M.InstallError) as raised:
        M.install("cursor", "/b", [])
    assert str(raised.value) == (
        f"{path} has a number at a[1].b that JSON cannot carry ({shown}); refusing to touch it"
    )
    assert _backups(path) == []


def test_the_constants_are_the_generated_ones() -> None:
    """J105-PT16: `HOSTS`, `HOOK_EVENTS`, `HOOK_TIMEOUT` and `_EVENT_NAMES` were typed here a second
    time; they are read off the compiled module, in the shapes they had."""
    from bantamkit._generated import hostinstall as generated

    assert M.HOSTS == ("claude", "claude-desktop", "copilot", "cursor")
    assert M.HOSTS == tuple(generated.HOSTS)
    assert type(M.HOOK_EVENTS) is tuple and all(type(pair) is tuple for pair in M.HOOK_EVENTS)
    assert [list(pair) for pair in M.HOOK_EVENTS] == generated.HOOK_EVENTS
    assert type(M.HOOK_TIMEOUT) is int and M.HOOK_TIMEOUT == generated.HOOK_TIMEOUT == 10
    assert M._EVENT_NAMES == " ".join(event for event, _ in M.HOOK_EVENTS)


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


# What nothing in the installer reads goes back as it was read.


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


# The owner's rulings of 2026-12-10 that moved the Python package's answers (#316 G9, J97-L).


def _seed(text: str | bytes) -> Path:
    path = M.host_config_path("cursor")
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(text, bytes):
        path.write_bytes(text)
    else:
        path.write_bytes(text.encode("utf-8"))
    return path


def _backups(path: Path) -> list[str]:
    return sorted(p.name for p in path.parent.iterdir() if ".backup-" in p.name)


def test_a_null_server_table_is_refused_as_node_refuses_it(home: Path) -> None:
    """D1, as Node: `{"mcpServers": null}` is a value that is not an object (it was taken for no
    table: installed, backup taken)."""
    path = _seed('{"mcpServers": null}')
    with pytest.raises(M.InstallError) as raised:
        M.install("cursor", "/b", [])
    assert str(raised.value) == (
        f"{path} has a 'mcpServers' that is not an object; refusing to touch it"
    )
    assert path.read_text(encoding="utf-8") == '{"mcpServers": null}' and _backups(path) == []


@pytest.mark.parametrize(
    "raw",
    [
        b'{"mcpServers": {"o": {"command": "caf\xe9"}}}\n',
        b"\xff\xfe" + '{"mcpServers": {}}'.encode("utf-16-le"),
        b'{"a": "\xed\xa0\x80"}',
    ],
)
def test_a_file_that_is_not_utf8_is_refused(home: Path, raw: bytes) -> None:
    """D2 / D3: one sentence on both runtimes (a `UnicodeDecodeError` traceback here; Node wrote
    U+FFFD over the bytes, or for UTF-16 refused it as JSON)."""
    path = _seed(raw)
    with pytest.raises(M.InstallError) as raised:
        M.install("cursor", "/b", [])
    assert str(raised.value) == f"{path} is not UTF-8, so this refuses to touch it"
    assert path.read_bytes() == raw and _backups(path) == []
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_bytes(raw)
    for flag in (M.install_hooks, M.remove_hooks):
        with pytest.raises(M.InstallError, match="is not UTF-8, so this refuses to touch it"):
            flag(yes=True)


@pytest.mark.parametrize("only", ["\x1c", "\x1f", "\x85", "﻿"])
def test_only_the_whitespace_both_runtimes_trim_makes_a_file_empty(home: Path, only: str) -> None:
    """D4 (a BOM alone, refused here already) and D5, as Node: U+001C-U+001F and U+0085 are not
    JSON whitespace, so a file of them is refused, not taken for empty and overwritten."""
    path = _seed(only)
    with pytest.raises(M.InstallError, match="is not valid JSON, so this refuses to touch it"):
        M.install("cursor", "/b", [])
    assert path.read_text(encoding="utf-8") == only and _backups(path) == []


def test_a_bare_cr_is_no_line_end_in_the_refusal(home: Path) -> None:
    """D7, as Node: the bytes are read as they are (`read_text` turned CR into LF and named
    line 3)."""
    path = _seed('{\r"mcpServers": {\r,}\r}')
    with pytest.raises(M.InstallError) as raised:
        M.install("cursor", "/b", [])
    assert str(raised.value).endswith("(line 1, column 19)")
    assert str(raised.value).startswith(f"{path} is not valid JSON")


def test_a_users_null_hook_entry_is_kept(home: Path) -> None:
    """D9, as Node: `--install-hooks` keeps every foreign entry of an event list, `null` too."""
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True)
    settings.write_text('{"hooks": {"PreToolUse": [1, "x", null]}}', encoding="utf-8")
    M.install_hooks(yes=True)
    written = json.loads(settings.read_text(encoding="utf-8"))
    assert written["hooks"]["PreToolUse"][:3] == [1, "x", None]


def test_an_unsearchable_directory_and_a_parent_that_is_a_file_are_refused(home: Path) -> None:
    """D11 ("cannot read") and D13 ("cannot write"), each with the OS's own text (D14); both raised
    out of the installer before (`PermissionError`, `FileExistsError`)."""
    if os.name != "posix" or os.geteuid() == 0:
        pytest.skip("needs a POSIX user a mode-000 directory stops")
    path = _seed('{"mcpServers": {}}')
    path.parent.chmod(0)
    try:
        with pytest.raises(M.InstallError) as raised:
            M.install("cursor", "/b", [])
    finally:
        path.parent.chmod(0o755)
    assert str(raised.value).startswith(f"cannot read {path}: [Errno 13] Permission denied")
    for child in path.parent.iterdir():
        child.unlink()
    path.parent.rmdir()
    path.parent.write_text("a file", encoding="utf-8")
    with pytest.raises(M.InstallError) as raised:
        M.install("cursor", "/b", [])
    assert str(raised.value).startswith(f"cannot write {path}: [Errno 17] File exists")


@pytest.mark.parametrize(
    ("value", "where", "error"),
    [
        ({1}, "top", "Object of type set is not JSON serializable"),
        ({1}, "inside", "Object of type set is not JSON serializable"),
        (b"ab", "top", "Object of type bytes is not JSON serializable"),
        ((1, 2), "top", None),
        ({1}, "member", "has a 'mcpServers' that is not an object"),
    ],
)
def test_a_rebound_read_config_answer_is_written_as_the_hand_written_installer_wrote_it(
    home: Path, monkeypatch: pytest.MonkeyPatch, value: object, where: str, error: str | None
) -> None:
    """Restored by J97-L (885af931's answers): what a rebound `_read_config` answers reaches
    `json.dumps` as it is, so a `set` or `bytes` raises its `TypeError` (it raised `'set' object is
    not subscriptable` since 57ed4824) and a `tuple` is written as a list."""

    def reading(path: Path) -> dict:
        data: dict = {"mcpServers": {"o": {"command": "x"}}}
        if where == "top":
            data["v"] = value
        elif where == "member":
            data["mcpServers"] = value
        else:
            data["mcpServers"]["o"]["env"] = value
        return data

    monkeypatch.setattr(M, "_read_config", reading)
    path = _seed("{}")
    if error is None:
        M.install("cursor", "/b", [])
        assert json.loads(path.read_text(encoding="utf-8"))["v"] == [1, 2]
        return
    with pytest.raises((TypeError, M.InstallError), match=error):
        M.install("cursor", "/b", [])


def test_this_command_from_a_venv_names_the_venv_interpreter(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """J97-L (the owner: a bug, fixed before 1.0.0): `python -m bantamkit.mcpserver --install` run
    from a virtual environment named the BASE interpreter (the link resolved), which cannot import
    bantamkit. The link is what finds the environment; outside one the answer is as it was."""
    import sys

    base = tmp_path / "base" / "python3"
    base.parent.mkdir()
    base.write_text("", encoding="utf-8")
    link = tmp_path / "venv" / "bin" / "python"
    link.parent.mkdir(parents=True)
    link.symlink_to(base)
    monkeypatch.setattr(sys, "argv", ["-m"])
    monkeypatch.setattr(sys, "executable", str(link))
    monkeypatch.setattr(sys, "prefix", str(tmp_path / "venv"))
    monkeypatch.setattr(sys, "base_prefix", str(tmp_path / "base"))
    assert M.this_command() == (os.path.abspath(link), ["-P", "-m", "bantamkit.mcpserver"])
    monkeypatch.setattr(sys, "prefix", str(tmp_path / "base"))
    assert M.this_command() == (str(base.resolve()), ["-P", "-m", "bantamkit.mcpserver"])


def _fake_venv(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> tuple[Path, Path]:
    """A venv interpreter that is a link to a base one, as `this_command` reads it (J97-L). The
    base is an empty file, so the import probe is answered here: it cannot import bantamkit (the
    stale case); a test that wants the other answers sets `_base_can_import` itself."""
    base = tmp_path / "base" / "python3"
    base.parent.mkdir()
    base.write_text("", encoding="utf-8")
    link = tmp_path / "venv" / "bin" / "python"
    link.parent.mkdir(parents=True)
    link.symlink_to(base)
    monkeypatch.setattr(sys, "argv", ["-m"])
    monkeypatch.setattr(sys, "executable", str(link))
    monkeypatch.setattr(sys, "prefix", str(tmp_path / "venv"))
    monkeypatch.setattr(sys, "base_prefix", str(tmp_path / "base"))
    monkeypatch.setattr(M, "_base_can_import", lambda _base: False)
    return base, link


def test_the_older_command_from_a_venv_is_the_base_interpreter(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """What `this_command` wrote from a venv until J97-L, after every form this launcher had:
    without a flag, with `-P`, and the console script."""
    base, link = _fake_venv(monkeypatch, tmp_path)
    args = ["-m", "bantamkit.mcpserver"]
    script = Path(os.path.abspath(link)).with_name(
        "bantamkit-mcp.exe" if os.name == "nt" else "bantamkit-mcp"
    )

    def forms(python: Path) -> list[tuple[str, list[str]]]:
        found = str(script.resolve())
        return [(str(python), args), (str(python), ["-P", *args]), (found, [])]

    stale = (str(base.resolve()), args)
    assert M._older_commands() == [*forms(link), stale]
    monkeypatch.setattr(sys, "prefix", str(tmp_path / "base"))
    assert M._older_commands() == forms(base.resolve())
    monkeypatch.setattr(sys, "prefix", str(tmp_path / "venv"))
    script.write_text("", encoding="utf-8")
    monkeypatch.setattr(sys, "argv", [str(script)])
    assert M._older_commands() == [*forms(link), stale]
    # J103-AX (J103-AR M1): a base interpreter that can import bantamkit wrote a working entry,
    # and a probe with no answer is no older command either.
    monkeypatch.setattr(sys, "argv", ["-m"])
    for answer in (True, None):
        monkeypatch.setattr(M, "_base_can_import", lambda _base, answer=answer: answer)
        assert M._older_commands() == forms(link)


@pytest.mark.parametrize("host", ["cursor", "copilot", "claude-desktop"])
def test_an_entry_an_older_release_wrote_from_this_venv_is_replaced(
    home: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, host: str
) -> None:
    """#316 J103-A5: the entry names the base interpreter, or this one without `-P`, so it is ours
    and stale: replaced without `--force`, with one line saying so. Any other command, or
    the base interpreter with other args, is refused as before."""
    base, link = _fake_venv(monkeypatch, tmp_path)
    old = ["-m", "bantamkit.mcpserver"]
    args = ["-P", *old]
    path = M.host_config_path(host)
    key = M.config_key(host)
    path.parent.mkdir(parents=True, exist_ok=True)
    older = M.entry_for(host, str(base.resolve()), old)
    path.write_text(json.dumps({key: {"bantamkit": older}}), encoding="utf-8")
    report = M.install(host, os.path.abspath(link), args)
    assert (
        "  upgrade: replaced the entry an older bantamkit wrote here, which ran "
        f"{base.resolve()} -m bantamkit.mcpserver"
    ) in report.splitlines()
    assert json.loads(path.read_text(encoding="utf-8"))[key]["bantamkit"] == M.entry_for(
        host, os.path.abspath(link), args
    )
    # J103-AX (J103-AR m5): `--force` only lifts the refusal; over the stale entry the report still
    # says what was replaced, in the same line (docs/install.md).
    path.write_text(json.dumps({key: {"bantamkit": older}}), encoding="utf-8")
    forced = M.install(host, os.path.abspath(link), args, True)
    assert (
        "  upgrade: replaced the entry an older bantamkit wrote here, which ran "
        f"{base.resolve()} -m bantamkit.mcpserver"
    ) in forced.splitlines()
    own = M.entry_for(host, os.path.abspath(link), old)
    path.write_text(json.dumps({key: {"bantamkit": own}}), encoding="utf-8")
    replaced = M.install(host, os.path.abspath(link), args)
    assert f"which ran {link} -m bantamkit.mcpserver" in replaced
    stale = str(base.resolve())
    others = (M.entry_for(host, "/usr/bin/python3", args), M.entry_for(host, stale, []))
    for other in others:
        path.write_text(json.dumps({key: {"bantamkit": other}}), encoding="utf-8")
        with pytest.raises(M.InstallError, match="different settings"):
            M.install(host, os.path.abspath(link), args)
    # J103-AX (J103-AR M1): the same bytes, when the base interpreter can import bantamkit, are the
    # entry this release writes from it (or a person wrote): refused as any other entry is.
    monkeypatch.setattr(M, "_base_can_import", lambda _base: True)
    seeded = json.dumps({key: {"bantamkit": older}})
    path.write_text(seeded, encoding="utf-8")
    with pytest.raises(M.InstallError, match="different settings"):
        M.install(host, os.path.abspath(link), args)
    assert path.read_text(encoding="utf-8") == seeded


@pytest.mark.skipif(sys.platform == "win32", reason="the stub is a sh script")
def test_the_claude_arm_replaces_an_entry_without_the_flag(
    home: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """`claude mcp add` refuses a name it holds: an older release's own entry is removed and added
    again; any other stays, with the CLI's own refusal. The CLI runs in the user's home."""
    _base, link = _fake_venv(monkeypatch, tmp_path)
    stubs = tmp_path / "stubs"
    stubs.mkdir()
    log, held = tmp_path / "log", tmp_path / "held"
    stub = stubs / "claude"
    stub.write_text(
        f"""#!/bin/sh
echo "$PWD $*" >> '{log}'
if [ "$2" = remove ]; then rm '{held}'; exit 0; fi
if [ -f '{held}' ]; then echo "already exists" >&2; exit 1; fi
""",
        encoding="utf-8",
    )
    stub.chmod(0o755)
    monkeypatch.setenv("PATH", f"{stubs}:/usr/bin:/bin")
    command, args = M.this_command()
    entry = {"type": "stdio", "command": command, "args": args[1:], "env": {}}
    own = home / ".claude.json"

    own.write_text(json.dumps({"mcpServers": {"bantamkit": entry}}), encoding="utf-8")
    held.write_text("", encoding="utf-8")
    report = M.install("claude", command, args).splitlines()
    add = f"mcp add bantamkit -s user -- {link} -P -m bantamkit.mcpserver"
    drop = "mcp remove bantamkit -s user"
    assert report == [
        "installed bantamkit into claude",
        f"  ran    : claude {drop}",
        f"  ran    : claude {add}",
        "  upgrade: replaced the entry an older bantamkit wrote here, which ran "
        f"{link} -m bantamkit.mcpserver",
    ]
    ran = [line.split(" ", 1) for line in log.read_text(encoding="utf-8").splitlines()]
    assert [what for _, what in ran] == [add, drop, add]
    assert {Path(where).resolve() for where, _ in ran} == {home.resolve()}

    held.write_text("", encoding="utf-8")
    for other in ({**entry, "env": {"A": "1"}}, {**entry, "args": ["x"]}, None):
        own.write_text(json.dumps({"mcpServers": {"bantamkit": other}}), encoding="utf-8")
        with pytest.raises(M.InstallError, match="already exists"):
            M.install("claude", command, args)
    assert held.exists()


def _user_site(base: str, home: Path) -> Path:
    """The user site-packages `base` reads under `home` (asked of `base` itself, `-E`)."""
    import subprocess

    done = subprocess.run(
        [base, "-E", "-c", "import site; print(site.getusersitepackages())"],
        env={"HOME": str(home), "USERPROFILE": str(home), "PATH": "/usr/bin:/bin"},
        check=True, capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    site = Path(done.stdout.strip())
    assert site.is_relative_to(home), site
    return site


def _has_its_own(base: str, home: Path) -> bool:
    """Whether `base` has bantamkit installed, asked of its site-packages and not of the product."""
    import subprocess

    said = subprocess.run(
        [base, "-E", "-P", "-B", "-c", "import bantamkit"],
        cwd=home,
        env={"HOME": str(home), "USERPROFILE": str(home)},
        capture_output=True,
        timeout=60,
    )
    return said.returncode == 0


def test_the_base_probe_answers_from_the_interpreters_own_path(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """#316 J103-AX (J103-AR M1): `_base_can_import` runs the real base interpreter once, bounded,
    under a scratch HOME. Not found: `False`, even with `PYTHONPATH` naming this package's source
    and the working directory holding a `bantamkit` (a host passes neither). Found in the user's
    site-packages under that HOME (an empty package: `find_spec` reads none of it): `True`. No
    interpreter, or one that exits otherwise: `None`."""
    base = getattr(sys, "_base_executable", sys.executable)
    home = tmp_path / "home"
    home.mkdir()
    cwd = tmp_path / "cwd"
    (cwd / "bantamkit").mkdir(parents=True)
    (cwd / "bantamkit" / "__init__.py").write_text("", encoding="utf-8")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setenv("PYTHONPATH", str(Path(M.__file__).resolve().parent.parent))
    monkeypatch.chdir(cwd)
    # An interpreter bantamkit is installed into (a container's, say) finds it on its own path.
    assert M._base_can_import(base) is _has_its_own(base, home)
    package = _user_site(base, home) / "bantamkit"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text("", encoding="utf-8")
    assert M._base_can_import(base) is True
    assert M._base_can_import(str(tmp_path / "no-such-python")) is None
    false = shutil.which("false")
    if false is not None:
        assert M._base_can_import(false) is None


def test_a_real_venv_migrates_the_entry_its_base_interpreter_wrote(tmp_path: Path) -> None:
    """#316 J103-A5, end to end: a real scratch venv (no pip; this test's own site-packages through
    a `.pth`), a scratch HOME, `python -m bantamkit.mcpserver --install cursor`. The entry 5dd8f340
    wrote from that venv (the resolved base interpreter, J97-L's defect) is replaced with no
    `--force`; an entry naming any other interpreter is still refused, and the file kept."""
    import subprocess
    import sysconfig

    venv = tmp_path / "venv"
    subprocess.run(
        [getattr(sys, "_base_executable", sys.executable), "-m", "venv", "--without-pip", venv],
        check=True,
        timeout=120,
    )
    python = venv / "bin" / "python"
    site = subprocess.run(
        [str(python), "-c", "import sysconfig; print(sysconfig.get_paths()['purelib'])"],
        check=True, capture_output=True, text=True, encoding="utf-8", timeout=60,
    ).stdout.strip()
    Path(site, "zz-deps.pth").write_text(sysconfig.get_paths()["purelib"] + "\n", encoding="utf-8")
    src = str(Path(M.__file__).resolve().parent.parent)
    real = os.path.realpath(python)
    assert real != str(python)
    # J103-AX (J103-AR M1): the third run's base interpreter can import bantamkit (a user-site
    # package under that run's HOME), so the entry it names works and is refused as any other.
    # One that has it installed is refused in the first run as well.
    bare = tmp_path / "bare"
    bare.mkdir()
    first = 1 if _has_its_own(real, bare) else 0
    runs = ((real, first, False), ("/usr/bin/python3", 1, False), (real, 1, True))
    for at, (command, want, user_site) in enumerate(runs):
        home = tmp_path / f"home-{at}"
        (home / ".cursor").mkdir(parents=True)
        if user_site:
            package = _user_site(real, home) / "bantamkit"
            package.mkdir(parents=True)
            (package / "__init__.py").write_text("", encoding="utf-8")
        cfg = home / ".cursor" / "mcp.json"
        older = {"command": command, "args": ["-m", "bantamkit.mcpserver"]}
        seeded = json.dumps({"mcpServers": {"bantamkit": older}})
        cfg.write_text(seeded, encoding="utf-8")
        env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "USERPROFILE": str(home)}
        env["PYTHONPATH"] = src
        done = subprocess.run(
            [str(python), "-B", "-m", "bantamkit.mcpserver", "--install", "cursor"],
            cwd=home, env=env, capture_output=True, text=True, encoding="utf-8", timeout=120,
        )
        assert done.returncode == want, done.stderr
        if want == 0:
            line = f"  upgrade: replaced the entry an older bantamkit wrote here, which ran {real}"
            line += " -m bantamkit.mcpserver"
            assert line in done.stdout.splitlines()
            entry = json.loads(cfg.read_text(encoding="utf-8"))["mcpServers"]["bantamkit"]
            assert entry == {"command": str(python), "args": ["-P", "-m", "bantamkit.mcpserver"]}
        else:
            assert "different settings" in done.stderr
            assert cfg.read_text(encoding="utf-8") == seeded


def _walk_deeper_than(text: str, limit: int) -> bool:
    """The character walk `_nested_deeper_than` was until J97-X: the reference it is held to."""
    depth = 0
    in_string = escaped = False
    for char in text:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "[{":
            depth += 1
            if depth > limit:
                return True
        elif char in "]}":
            depth -= 1
    return False


def test_the_depth_scan_and_limit_are_the_compiled_jsondepth_ones() -> None:
    """#316 J103-AY: one source for the host-file prescan on both runtimes, `jsondepth.ts`'s
    `nestedDeeperThan` and `HOST_FILE_DEPTH`; `hostfile.ts` imports the two (J105-PT16)."""
    from bantamkit._generated import hostfile

    assert hostfile.nested_deeper_than is jsondepth.nested_deeper_than
    assert hostfile.HOST_FILE_DEPTH == jsondepth.HOST_FILE_DEPTH == 988


def test_the_depth_scan_answers_what_the_character_walk_answered() -> None:
    """J97-X (perf): the C-level scan (one regex for a text with an escaped quote, then byte
    translations and a running sum) answers every text as the character walk did: 20,000 seeded
    texts over the characters that matter (quotes, backslashes, brackets, a NUL, a lone
    surrogate, astral and CJK text) at five limits, and nestings around 988 inside and beside
    strings that hold brackets and escapes."""
    rnd = random.Random(97)
    alphabet = ['[', ']', '{', '}', '"', "\\", "a", " ", "\n", ",", ":", "é", "\x00", "\ud800",
                "\U0001f600", "字"]
    for _ in range(20_000):
        text = "".join(rnd.choice(alphabet) for _ in range(rnd.choice([0, 1, 2, 5, 10, 30, 80])))
        for limit in (0, 1, 2, 3, 5):
            want = _walk_deeper_than(text, limit)
            assert jsondepth.nested_deeper_than(text, limit) is want, (text, limit)
    for depth in (986, 987, 988, 989, 990):
        body = "[" * depth + "]" * depth
        for text in (body, '{"x": ' + body + "}", '{"k\\"[": ' + body + ', "s": "[[[\\\\"}',
                     '{"a": "]]]]", "b": ' + body + "}"):
            for limit in (987, 988, 989):
                assert jsondepth.nested_deeper_than(text, limit) is _walk_deeper_than(text, limit)
