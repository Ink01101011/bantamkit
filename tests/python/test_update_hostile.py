"""The update check and `--update` against an index, a record or a path that means harm (PT-F)."""

import io
import json
import os
import shlex
import subprocess
import sys
import tarfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest

from bantamkit import selfupdate, updatecheck
from bantamkit.client import BantamError, Message, OpenAICompatible

REGISTRY = selfupdate.Origin("registry", "x")
POSIX = pytest.mark.skipif(sys.platform == "win32", reason="POSIX only")


def _report(version: str) -> str:
    return json.dumps({"install": [{"metadata": {"version": version}}]})


def _refused(version="1.1.0", installer=None, installed=None, fetch=None) -> str:
    with pytest.raises(selfupdate.UpdateRefused) as caught:
        selfupdate.update(
            "1.0.0", REGISTRY,
            fetch=fetch or (lambda *_: _report(version)),
            installer=installer or (lambda _: pytest.fail("an installer ran")),
            installed_version=lambda: installed,
        )
    return str(caught.value)


@pytest.mark.parametrize(
    "bad",
    ["other @ http://127.0.0.1/x", "file:/tmp/x", "9.9.9\n1", "9.9.9\x1b[2J", "9." + "9" * 63],
)
def test_what_is_no_version_is_refused_before_an_installer_runs(bad):
    assert _refused(bad) == (
        "the package index answered, but not with a version for bantamkit-mcp: the response "
        "carries no version string; nothing was changed."
    )


@pytest.mark.parametrize("good", ["1.1.0", "1.1.0rc1", "1.1.0.post1", "1.1.0+local.1", "2"])
def test_the_versions_an_index_serves_pass(good):
    assert selfupdate.latest_from_index_payload(_report(good)) == good


def test_the_words_of_another_program_are_shown_without_control_characters_and_cut():
    def fetch(*_):
        raise OSError("no\x1b]0;x\x07 answer " + "y" * 5000)

    reason = _refused(fetch=fetch)
    assert reason.startswith("the package index could not be reached: no ]0;x  answer yyy")
    assert len(reason) < 2300
    words = _refused(installer=lambda _: (1, "a\x1b[2Jb"), installed="1.0.0")
    assert words.endswith("the command printed:\na [2Jb")
    words = _refused(installer=lambda _: (1, "z" * 200_000 + "\nERROR: last"), installed="1.0.0")
    assert "the command printed:\n[truncated]\nzzz" in words and words.endswith("z\nERROR: last")
    assert len(words) < 66_000


def test_an_installer_stopped_half_way_is_not_nothing_was_changed():
    def stopped(_):
        return 127, "stopped"

    same = _refused(installer=stopped, installed="1.0.0").splitlines()[1]
    assert same == "bantamkit-mcp 1.0.0 is still installed; nothing was changed."
    for found, named in ((None, "no readable version"), ("1.1.0", "1.1.0")):
        assert _refused(installer=stopped, installed=found).splitlines()[1] == (
            f"bantamkit-mcp now reports {named}, not 1.0.0: the update was stopped half way. "
            "Run the command above to repair it."
        )


@POSIX
def test_a_record_that_is_a_pipe_or_too_large_is_unreadable_and_nobody_waits(tmp_path, monkeypatch):
    (tmp_path / ".bantamkit").mkdir()
    record = tmp_path / ".bantamkit" / "update-check.json"
    os.mkfifo(record)
    code = (
        "from bantamkit import selfupdate as s, updatecheck as u\n"
        "print(u.load_record(u.record_path())[0], s.record_update('1.1.0'))"
    )
    done = subprocess.run(
        [sys.executable, "-P", "-c", code], env={**os.environ, "HOME": str(tmp_path)},
        capture_output=True, encoding="utf-8", timeout=30, check=False,
    )
    assert (done.returncode, done.stdout) == (0, "unreadable False\n"), done.stderr
    record.unlink()
    large = record
    monkeypatch.setattr(updatecheck, "_home", lambda: tmp_path)
    entry = {"pypi": {"latest": "9.9.9", "checked_at": "2026-12-01"}}
    for pad, source in ((1024 * 1024, "unreadable"), (1000, "record")):
        large.write_text(json.dumps(entry | {"pad": "x" * pad}), encoding="utf-8")
        assert updatecheck.load_record(large)[0] == source
    large.write_text(json.dumps(entry | {"pad": "x" * 1024 * 1024}), encoding="utf-8")
    assert selfupdate.record_update("1.1.0"), "a check replaces it"
    assert list(json.loads(large.read_text(encoding="utf-8"))) == ["pypi"]


@POSIX
def test_a_shell_reads_the_path_of_the_update_command_and_no_more(monkeypatch):
    for path in ("/x/$(exit 7)y", "/x/`exit 7`", '/x/a"b', "/x/!!"):
        monkeypatch.setattr(sys, "executable", path)
        assert shlex.split(updatecheck.update_command())[0] == path
        shown = updatecheck.update_command().split(" -E ")[0].split(" -P ")[0]
        done = subprocess.run(
            ["/bin/sh", "-c", f"printf %s {shown}"],
            capture_output=True, encoding="utf-8", check=False,
        )
        assert (done.returncode, done.stdout) == (0, path)


def _sdist(mark: Path) -> bytes:
    files = {
        "pyproject.toml": '[build-system]\nrequires=[]\nbuild-backend="be"\nbackend-path=["."]\n',
        "PKG-INFO": "Metadata-Version: 2.1\nName: bantamkit\nVersion: 9.9.9\n",
        "be.py": f"open({str(mark)!r}, 'w').close()\n",
    }
    raw = io.BytesIO()
    with tarfile.open(None, "w:gz", raw) as tar:
        for name, text in files.items():
            info = tarfile.TarInfo(f"bantamkit-9.9.9/{name}")
            info.size = len(text)
            tar.addfile(info, io.BytesIO(text.encode()))
    return raw.getvalue()


def test_asking_the_index_runs_no_code_of_the_index(monkeypatch, tmp_path):
    """An index with an sdist alone: pip would build it to read its version."""
    mark = tmp_path / "RAN"
    name = "bantamkit-9.9.9.tar.gz"
    page = f'<a href="/{name}">{name}</a>'.encode()
    answers = {"/simple/bantamkit/": page, f"/{name}": _sdist(mark)}

    class Index(BaseHTTPRequestHandler):
        def do_GET(self):
            body = answers.get(self.path)
            self.send_response(200 if body else 404)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Length", str(len(body or b"")))
            self.end_headers()
            self.wfile.write(body or b"")

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Index)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("PIP_INDEX_URL", f"http://127.0.0.1:{server.server_port}/simple/")
    monkeypatch.setenv("PIP_CONFIG_FILE", os.devnull)
    monkeypatch.setenv("PIP_NO_CACHE_DIR", "1")
    monkeypatch.delenv("PIP_FIND_LINKS", raising=False)
    try:
        with pytest.raises(OSError, match="No matching distribution found for bantamkit"):
            selfupdate.fetch_index(selfupdate.index_command(), timeout=60)
    finally:
        server.shutdown()
        server.server_close()
    assert not mark.exists()


def test_an_answer_with_a_number_of_more_than_4300_digits_is_refused_by_name():
    def chat(text: str):
        transport = httpx.MockTransport(lambda _: httpx.Response(200, text=text))
        client = OpenAICompatible("http://127.0.0.1:1/v1", "m", transport=transport)
        return client.chat([Message("user", "hi")])

    def body(content: str, count: str) -> str:
        message = f'{{"message":{{"content":"{content}"}}}}'
        return f'{{"choices":[{message}],"usage":{{"prompt_tokens":{count}}}}}'

    with pytest.raises(BantamError) as caught:
        chat(body("x", "9" * 4301))
    assert str(caught.value) == (
        "chat response holds a number of more than 4300 digits, so this refuses to read it"
    )
    assert len(chat(body("3" * 15_000_000, "7")).message.content) == 15_000_000
