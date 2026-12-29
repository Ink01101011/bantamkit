"""What stands under a file's name in a project is no file: a pipe, a folder, a socket, a link to a
device. Nothing waits for it (`regularfile.ts`). Every program here runs under a time
limit. The Node half is `runtime-ts/test/regularfile.test.mjs`, and `renameretry.test.mjs` for the
renames at the end."""

from __future__ import annotations

import errno
import json
import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from bantamkit._generated import _crabpot_adapters as adapters

SRC = str(Path(adapters.__file__).parents[2])
KINDS = ("pipe", "folder", "socket", "device")
posix = pytest.mark.skipif(os.name == "nt", reason="no pipe and no device under a file name there")
each_kind = pytest.mark.parametrize("kind", KINDS)


def _plant(path: Path, kind: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.unlink(missing_ok=True)
    if kind == "pipe":
        os.mkfifo(path)
    elif kind == "folder":
        path.mkdir()
    elif kind == "device":
        path.symlink_to("/dev/null")
    else:
        # A socket's name has room for about 100 bytes: it is bound from its folder.
        back = os.getcwd()
        os.chdir(path.parent)
        try:
            with socket.socket(socket.AF_UNIX) as one:
                one.bind(path.name)
        finally:
            os.chdir(back)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    root = Path(os.path.realpath(tmp_path)) / "repo"
    facts = root / ".bantamkit" / "memory" / "facts"
    facts.mkdir(parents=True)
    (root / ".git").mkdir()
    (root / ".git" / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
    (facts / "one.md").write_text(
        "---\nname: one\ndescription: the one fact\ntype: project\n"
        'created: "2026-01-01"\n---\none body\n',
        encoding="utf-8",
    )
    return root


def _child(repo: Path, args: list[str], text: str = "") -> str:
    home = str(repo.parent)
    env = {
        **os.environ,
        "HOME": home,
        "USERPROFILE": home,
        "PYTHONPATH": SRC,
        "BANTAMKIT_UPDATE_CHECK": "off",
        "BANTAMKIT_RETENTION": "off",
        "BANTAMKIT_SKILL_AUDIT": "off",
    }
    done = subprocess.run(
        [sys.executable, "-P", *args],
        cwd=repo,
        env=env,
        input=text,
        capture_output=True,
        encoding="utf-8",
        timeout=20,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout


def _in_child(repo: Path, module: str, expression: str):
    """`expression` over the names `m` of a generated module, in a process of its own."""
    code = f"import json, bantamkit._generated.{module} as m; print(json.dumps({expression}))"
    return json.loads(_child(repo, ["-c", code]))


def _hook(repo: Path, event: str, **more: str) -> str:
    payload = {"hook_event_name": event, "session_id": "s", "cwd": str(repo), **more}
    return _child(repo, ["-m", "bantamkit.mcpserver", "--hook"], json.dumps(payload))


def _tools(repo: Path, *calls: tuple[str, dict]) -> list[str]:
    hello = {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "1"},
    }
    messages = [
        {"id": 1, "method": "initialize", "params": hello},
        {"method": "notifications/initialized"},
        *(
            {"id": i, "method": "tools/call", "params": {"name": name, "arguments": arguments}}
            for i, (name, arguments) in enumerate(calls, 2)
        ),
    ]
    text = "".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in messages)
    lines = [json.loads(x) for x in _child(repo, ["-m", "bantamkit.mcpserver"], text).splitlines()]
    answers = {m["id"]: m for m in lines if m.get("id", 1) > 1}
    return [answers[i]["result"]["content"][0]["text"] for i in range(2, len(calls) + 2)]


@posix
@each_kind
def test_each_reader_refuses_it_and_reads_a_file_and_a_link_to_one(repo, kind):
    path = repo / "x"
    path.write_bytes(b"a\r\nb")
    (repo / "l").symlink_to("x")
    for name in (str(path), str(repo / "l")):
        assert adapters.read_regular(name) == b"a\r\nb"
        assert adapters.read_regular_text(name) == "a\nb"
    _plant(path, kind)
    readers = [adapters.read_regular, adapters.read_regular_text, adapters.open_regular]
    said = f"[Errno 22] Not a regular file: '{path}'"
    if kind == "folder":
        said = f"[Errno 21] Is a directory: '{path}'"
        readers.pop()
    for read in readers:
        with pytest.raises(OSError) as refused:
            read(str(path))
        assert str(refused.value) == said


@posix
@each_kind
def test_a_hook_answers_with_it_as_mcp_json_and_as_a_fact(repo, kind):
    assert "the one fact" in _hook(repo, "SessionStart", source="startup")
    _plant(repo / ".mcp.json", kind)
    assert "the one fact" in _hook(repo, "SessionStart", source="startup")
    _plant(repo / ".bantamkit" / "memory" / "facts" / "two.md", kind)
    assert "the one fact" in _hook(repo, "SessionStart", source="startup")
    _hook(repo, "Stop")


@posix
@each_kind
def test_as_commondir_or_head_of_git_it_reads_as_none(repo, kind):
    git = repo / ".git"
    show = f"m.head_print({{'top': {str(repo)!r}, 'gitdir': {str(git)!r}, 'id': 'x'}})"
    without = _in_child(repo, "repo", show)
    _plant(git / "commondir", kind)
    assert _in_child(repo, "repo", show) == without
    assert _in_child(repo, "skillminecore", f"m.repo_key({str(repo)!r})") == str(git)
    _plant(git / "HEAD", kind)
    assert isinstance(_in_child(repo, "repo", show), str)


@posix
@each_kind
def test_as_a_skill_a_transcript_or_a_source_file_it_is_left_out(repo, kind):
    _plant(repo / "skills" / "x" / "SKILL.md", kind)
    _plant(repo / "t.jsonl", kind)
    _plant(repo / "b.py", kind)
    (repo / "a.py").write_text("def a():\n    pass\n", encoding="utf-8")
    answers = _tools(
        repo,
        ("skill_audit", {"root": str(repo / "skills")}),
        ("token_ledger", {"root": str(repo)}),
    )
    if kind != "folder":
        assert "unreadable-file" in answers[0]
        assert "undecodable-file" in answers[1]
    code = f"from bantamkit.repomap import repo_map; print(repr(repo_map({str(repo)!r})))"
    shown = _child(repo, ["-c", code])
    assert "a.py" in shown
    assert "b.py" not in shown


@posix
@each_kind
def test_as_an_archive_or_an_old_checkpoint_it_is_refused(repo, kind):
    old = repo / ".shiftwork" / "checkpoint-a.json"
    old.parent.mkdir()
    units = [{"id": "u", "status": "done"}]
    old.write_text(json.dumps({"job": {"id": "a"}, "plan": {"units": units}}), encoding="utf-8")
    _plant(repo / ".shiftwork" / "archive" / "a.json.gz", kind)
    code = (
        "import json, os; os.environ['BANTAMKIT_RETENTION'] = 'on';"
        "from bantamkit.storage.retention import run_retention as r;"
        f"print(json.dumps(r({str(repo.parent)!r}, [{str(repo)!r}], '2027-06-01T00:00:00.000Z')))"
    )
    refused = json.loads(_child(repo, ["-c", code]))["refused"]
    assert [r["reason"] for r in refused] == ["archive exists and differs"]
    _plant(old, kind)
    [answer] = _tools(repo, ("workflow_draft", {"repo": str(repo), "from": str(old)}))
    number = "[Errno 21]" if kind == "folder" else "[Errno 22] Not a regular file"
    assert f"could not be read: {number}" in answer


@posix
@each_kind
def test_a_line_is_not_appended_to_it(repo, kind):
    log = repo / "log.jsonl"
    _plant(log, kind)
    shown = f"[m.LogSegment({str(log)!r}).read(), m.LogSegment({str(log)!r}).append({{}}, True)]"
    assert _in_child(repo, "logsegment", shown) == [[], False]


class _Renames:
    """`os.replace` that fails with each of `codes` in turn (the last for good), `None` for none."""

    def __init__(self, monkeypatch, platform: str, *codes: int | None):
        self.calls, self.waits, self.codes = 0, [], codes
        monkeypatch.setattr(adapters._os, "replace", self)
        monkeypatch.setattr(adapters._time, "sleep", self.waits.append)
        monkeypatch.setattr(adapters._os, "name", platform)

    def __call__(self, _old, _new):
        code = self.codes[min(self.calls, len(self.codes) - 1)]
        self.calls += 1
        if code is not None:
            raise OSError(code, os.strerror(code))


@pytest.mark.parametrize("code", [errno.EPERM, errno.EACCES, errno.EBUSY])
@pytest.mark.parametrize("rename", ["_replace", "rename_sync"])
def test_a_rename_windows_refuses_is_tried_again(monkeypatch, code, rename):
    with monkeypatch.context() as patch:
        seen = _Renames(patch, "nt", code, code, None)
        getattr(adapters, rename)("a", "b")
    assert (seen.calls, seen.waits) == (3, list(adapters._RENAME_WAITS[:2]))


def test_a_target_that_stays_open_is_the_refusal_itself_after_a_second(monkeypatch):
    with monkeypatch.context() as patch:
        seen = _Renames(patch, "nt", errno.EACCES)
        with pytest.raises(PermissionError):
            adapters._replace("a", "b")
    assert seen.calls == len(adapters._RENAME_WAITS) + 1
    assert seen.waits == list(adapters._RENAME_WAITS) == sorted(set(seen.waits))
    assert sum(seen.waits) == pytest.approx(1)


@pytest.mark.parametrize(
    ("platform", "code"),
    [("nt", errno.ENOENT), ("nt", errno.EXDEV), ("posix", errno.EPERM), ("posix", errno.EBUSY)],
)
def test_no_other_error_is_tried_again_and_elsewhere_none(monkeypatch, platform, code):
    with monkeypatch.context() as patch:
        seen = _Renames(patch, platform, code)
        with pytest.raises(OSError):
            adapters._replace("a", "b")
    assert (seen.calls, seen.waits) == (1, [])


@posix
def test_a_file_larger_than_its_reader_takes_is_refused_unread(tmp_path):
    """Sparse files, so they cost no room; a reader without the limit would fill the memory."""
    path = tmp_path / "x"
    for size, refusing in ((64_000_001, ["read_small"]), (256_000_001, ["read_transcript"])):
        with open(path, "wb") as file:
            file.truncate(size)
        for name in refusing:
            with pytest.raises(OSError, match="File too large") as caught:
                getattr(adapters, name)(str(path))
            assert caught.value.errno == errno.EFBIG
    path.write_text("a\r\nb", encoding="utf-8")
    assert adapters.read_regular_text(str(path), 4) == "a\nb"
    assert adapters.read_small(str(path)) == b"a\r\nb" == adapters.read_transcript(str(path))
    with pytest.raises(OSError, match="File too large"):
        adapters.read_regular_text(str(path), 3)
