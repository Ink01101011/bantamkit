"""publish.sh and our own npm packages: what it says to each answer of the registry.

The functions are read out of the script and asked of a registry on this machine; no test asks npm.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from conftest import checkout_only

REPO = Path(__file__).resolve().parents[2]
PUBLISH_SH = REPO / "tools" / "release" / "publish.sh"

pytestmark = [
    checkout_only(because="tools/release exists only in a checkout"),
    pytest.mark.skipif(sys.platform == "win32", reason="publish.sh runs on macOS"),
]

TARBALL = b"the bytes of a made-up package"
OURS = "sha512-" + base64.b64encode(hashlib.sha512(TARBALL).digest()).decode()
THEIRS = "sha512-" + base64.b64encode(hashlib.sha512(b"another").digest()).decode()

# Takes the named functions out of the script (file 1) and calls the rest of the words.
_CALL = """
for name in own_on_npm check_own_on_npm own_stand_in; do
  body="$(awk -v s="$name() {" 'index($0, s) == 1 {on=1} on {print} on && /^}/ {exit}' "$1")"
  [ -n "$body" ] || { echo "no $name in $1"; exit 9; }
  eval "$body"
done
shift
OWN_OPEN=""
ok() { echo "ok: $*"; }; note() { echo "note: $*"; }; problem() { echo "problem: $*"; }
"$@"
echo "open: $OWN_OPEN"
"""


class _Npm(BaseHTTPRequestHandler):
    answers: dict[str, tuple[int, bytes]] = {}

    def do_GET(self):
        code, body = self.answers.get(self.path, (404, b'"Not Found"'))
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture()
def npm(monkeypatch):
    server = HTTPServer(("127.0.0.1", 0), _Npm)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(_Npm, "answers", {})
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


def _served(integrity: str) -> tuple[int, bytes]:
    return 200, json.dumps({"dist": {"integrity": integrity}}).encode()


def _files(folder: Path, version: str = "0.1.0", integrity: str | None = OURS) -> list[str]:
    ours = {"rev": "-"} | ({"npm_integrity": integrity} if integrity else {})
    pin, package = folder / "pin.json", folder / "package.json"
    pins = {"packages": {"ours": ours, "not-a-dependency": {}}}
    pin.write_text(json.dumps(pins), encoding="utf-8")
    needs = {"dependencies": {"ours": version, "a-stranger": "^1.0.0"}}
    package.write_text(json.dumps(needs), encoding="utf-8")
    return [str(pin), str(package)]


def _check(folder: Path, registry: str, dry_run: int = 0, **pinned) -> str:
    call = ["check_own_on_npm", sys.executable, *_files(folder, **pinned), registry]
    done = subprocess.run(
        ["bash", "-c", _CALL, "bash", str(PUBLISH_SH), *call], capture_output=True, text=True,
        encoding="utf-8", check=False, env={**os.environ, "DRY_RUN": str(dry_run)},
    )
    assert done.returncode == 0, done.stdout + done.stderr
    return done.stdout


@pytest.mark.parametrize("dry_run", [0, 1])
def test_the_pinned_package_passes(npm, tmp_path, dry_run):
    _Npm.answers["/ours/0.1.0"] = _served(OURS)
    said = _check(tmp_path, npm, dry_run)
    assert said == "ok: ours@0.1.0 on npm is the pinned package\nopen: \n"


@pytest.mark.parametrize("dry_run", [0, 1])
def test_other_bytes_under_the_name_stop_both(npm, tmp_path, dry_run):
    _Npm.answers["/ours/0.1.0"] = _served(THEIRS)
    said = _check(tmp_path, npm, dry_run)
    assert said.startswith("problem: ours@0.1.0 on npm is NOT the package")
    assert said.endswith("\nopen: \n")
    assert THEIRS in said and OURS in said and "Do not publish" in said


def test_not_published_yet_stops_a_release_and_is_open_in_a_dry_run(npm, tmp_path):
    said = _check(tmp_path, npm)
    assert said.startswith("problem: ours@0.1.0 is not on npm. Publish it first") and OURS in said
    said = _check(tmp_path, npm, dry_run=1)
    assert said.startswith("note: OPEN: ours@0.1.0 is not on npm. Publish it first")
    assert said.endswith("open: ours@0.1.0\n")


@pytest.mark.parametrize("dry_run", [0, 1])
@pytest.mark.parametrize(
    "answer",
    [
        (500, b"{}"), (200, b"<html>"), (200, b"[]"), (200, b'{"dist":{}}'),
        (302, _served(OURS)[1]), None,
    ],
    ids=["500", "no-json", "a-list", "no-integrity", "a-redirect", "nobody-listens"],
)
def test_no_answer_is_neither_right_nor_open(npm, tmp_path, answer, dry_run):
    if answer:
        _Npm.answers["/ours/0.1.0"] = answer
    said = _check(tmp_path, npm if answer else "http://127.0.0.1:1", dry_run)
    assert said.startswith("problem: ours@0.1.0: http://127.0.0.1:") and said.endswith("\nopen: \n")
    assert "gave no usable answer" in said and "Rerun when the registry answers" in said


@pytest.mark.parametrize(
    ("pinned", "says"),
    [({"integrity": None}, "no npm_integrity"), ({"version": "^0.1.0"}, "one exact version")],
)
def test_a_package_without_a_pin_is_not_passed_over(npm, tmp_path, pinned, says):
    _Npm.answers["/ours/0.1.0"] = _served(OURS)
    said = _check(tmp_path, npm, dry_run=1, **pinned)
    assert said.startswith("problem: ") and says in said


def test_a_check_that_breaks_is_a_problem(npm, tmp_path):
    (tmp_path / "pin.json").write_text("{", encoding="utf-8")
    call = ["check_own_on_npm", sys.executable, str(tmp_path / "pin.json"), "-", npm]
    done = subprocess.run(
        ["bash", "-c", _CALL, "bash", str(PUBLISH_SH), *call], capture_output=True, text=True,
        encoding="utf-8", check=False, env={**os.environ, "DRY_RUN": "1"},
    )
    said = "problem: our own packages on npm could not be checked"
    assert done.stdout.startswith(said), done.stdout + done.stderr


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not on PATH")
def test_the_stand_in_serves_the_pinned_tarball_and_no_other(tmp_path):
    pin, _ = _files(tmp_path)
    tarball = tmp_path / "ours.tgz"
    asked = ["own_stand_in", "ours@0.1.0", pin, str(tarball)]
    call = ["bash", "-c", _CALL, "bash", str(PUBLISH_SH), *asked]
    tarball.write_bytes(b"another")
    done = subprocess.run(
        call, capture_output=True, text=True, encoding="utf-8", check=False, timeout=30,
    )
    assert (done.returncode, done.stdout) == (1, "") and THEIRS in done.stderr
    tarball.write_bytes(TARBALL)
    with subprocess.Popen(call, stdout=subprocess.PIPE, text=True, encoding="utf-8") as server:
        try:
            url = server.stdout.readline().strip()
            with urllib.request.urlopen(f"{url}/ours", timeout=10) as got:
                dist = json.load(got)["versions"]["0.1.0"]["dist"]
            with urllib.request.urlopen(dist["tarball"], timeout=10) as got:
                assert (dist["integrity"], got.read()) == (OURS, TARBALL)
        finally:
            server.kill()


def test_phase_0_asks_npm_itself_before_it_refuses():
    script = PUBLISH_SH.read_text(encoding="utf-8")
    preflight = script[script.index('phase "phase 0/7') : script.index('phase "phase 1/7')]
    call = (
        'check_own_on_npm "$VENV_PY" "$REPO/tools/crabpot/pin.json" '
        '"$REPO/runtime-ts/package.json" https://registry.npmjs.org\n'
    )
    assert call in preflight[: preflight.index('if [ "$PROBLEM_COUNT" -gt 0 ]')]


def test_pin_json_has_an_integrity_for_each_of_ours():
    pin = json.loads((REPO / "tools/crabpot/pin.json").read_text(encoding="utf-8"))["packages"]
    package = json.loads((REPO / "runtime-ts/package.json").read_text(encoding="utf-8"))
    ours = pin.keys() & package["dependencies"].keys()
    assert ours == {"ex-workflow", "octopick"}
    assert all(pin[name]["npm_integrity"].startswith("sha512-") for name in ours)
