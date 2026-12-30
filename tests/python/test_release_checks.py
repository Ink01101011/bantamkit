"""The release's checks on built artifacts and their record (#317): each is red on a planted fault.

`test_packaging.py` runs `check-artifact.py` on a really built sdist and wheel; here the faults.
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import shutil
import subprocess
import tarfile
import threading
import warnings
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from conftest import checkout_only

REPO = Path(__file__).resolve().parents[2]
RELEASE = REPO / "tools" / "release"

pytestmark = checkout_only(because="tools/release exists only in a checkout")


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), RELEASE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


CHECK = _load("check-artifact") if RELEASE.is_dir() else None

# Assembled here, so this file holds no text that looks like a secret.
FAKE_NPM_TOKEN = b"npm_" + b"a1" * 18
FAKE_KEY = b"-----BEGIN RSA " + b"PRIVATE KEY-----"
HOME = b"/Users/" + b"somebody/project/x.py"


@pytest.mark.parametrize(
    ("kind", "member", "data", "says"),
    [
        ("npm", "dist/index.js.map", b"{}", "never shipped"),
        ("npm", "dist/index.test.js", b"", "never shipped"),
        ("npm", "dist/removed.js", b"", "git tracks no runtime-ts/src/removed.ts"),
        ("npm", "scripts/run-tests.mjs", b"", "no place for it"),
        ("npm", ".env", b"", "never shipped"),
        ("npm", "dist/index.js", b"x\n" + FAKE_NPM_TOKEN, "an npm token on line 2"),
        ("npm", "dist/index.js", HOME, "local path"),
        ("wheel", "bantamkit/tests/test_store.py", b"", "never shipped"),
        ("wheel", "bantamkit/scratch.py", b"", "git tracks no"),
        ("wheel", "bantamkit/agent.py", b"", "not the bytes of"),
        ("wheel", "bantamkit/assets/.env.local", b"", "never shipped"),
        ("wheel", "bantamkit/_generated/store.cpython-312-darwin.so", b"", "no place for it"),
        ("wheel", "tools/release/publish.sh", b"", "no place for it"),
        ("platform-wheel", "bantamkit/_generated/gone.cpython-312-darwin.so", b"", "git tracks no"),
        ("platform-wheel", "0a1b__mypyc.cpython-312-darwin.so", b"\0" + HOME, "local path"),
        ("sdist", "tests/test_store.py", b"", "never shipped"),
        ("sdist", "PKG-INFO", FAKE_KEY, "a private key on line 1"),
    ],
)
def test_a_planted_file_is_named(kind, member, data, says):
    tracked = CHECK.tracked_files()
    if kind != "npm":
        tracked |= CHECK.python_template_sources(tracked)
    problems = CHECK.content_problems(kind, {member: data}, tracked)
    assert any(p.startswith(f"{member}: ") and says in p for p in problems), problems


def test_a_secret_is_never_printed():
    problems = CHECK.content_problems("npm", {"dist/index.js": FAKE_NPM_TOKEN}, set())
    assert FAKE_NPM_TOKEN.decode() not in "\n".join(problems)


ALLOWED = {"npm": ["a"], "pypi": ["b"], "pypi-mcp": ["mcp"]}


def test_a_dependency_or_an_install_script_nobody_decided_on_is_red():
    fine = {"dependencies": {"a": "1"}, "scripts": {"build": "tsc"}}
    more = {"dependencies": {"a": "1", "z": "1"}, "scripts": {"postinstall": "node x"}}
    found = [
        CHECK.dependency_problems("npm", {"package.json": json.dumps(p).encode()}, ALLOWED)
        for p in (fine, more)
    ]
    assert found[0] == []
    assert len(found[1]) == 2
    metadata = b"Name: x\nRequires-Dist: b>=1\nRequires-Dist: mcp<3; extra == 'mcp'\n"
    assert CHECK.dependency_problems("sdist", {"PKG-INFO": metadata + b"\n"}, ALLOWED) == []
    more = metadata + b"Requires-Dist: c; python_version < '3.12'\n\n"
    [problem] = CHECK.dependency_problems("sdist", {"PKG-INFO": more}, ALLOWED)
    assert "['b', 'c']" in problem


def test_one_byte_over_a_limit_is_red():
    limits = {"npm": {"packed": 10, "unpacked": 20}}
    assert CHECK.size_problems("npm", 10, 20, limits) == []
    assert len(CHECK.size_problems("npm", 11, 21, limits)) == 2


def test_the_command_refuses_an_artifact_with_a_planted_file(tmp_path):
    """End to end over a real archive: exit 1 and the file's name; without it, only what is
    missing from so small a tarball would be left to say, which is nothing."""
    tarball = tmp_path / "bantamkit-mcp-0.0.0.tgz"
    for planted in ([], [".env"]):
        with tarfile.open(tarball, "w:gz") as tf:
            tf.add(REPO / "runtime-ts" / "package.json", "package/package.json")
            for name in planted:
                tf.add(REPO / "LICENSE", f"package/{name}")
        assert CHECK.main([str(tarball)]) == len(planted)


def test_the_manifest_records_bytes_hash_commit_and_pins(tmp_path):
    tarball, wheel = tmp_path / "x-1.tgz", tmp_path / "x-1-py3-none-any.whl"
    tarball.write_bytes(b"tar")
    with zipfile.ZipFile(wheel, "w"):
        pass
    out = tmp_path / "manifest.json"
    module = _load("write-manifest")
    written = []
    for order in ([tarball, wheel], [wheel, tarball]):
        assert module.main([str(out), *map(str, order)]) == 0
        written.append(out.read_bytes())
    assert written[0] == written[1]
    made = json.loads(written[0])
    head = subprocess.run(
        ["git", "-C", str(REPO), "rev-parse", "HEAD"],
        capture_output=True,
        encoding="utf-8",
        check=True,
    )
    assert made["commit"] == head.stdout.strip()
    assert made["pins"]["crabpot"]["rev"] and made["pins"]["npm"]
    assert {f["name"]: (f["registry"], f["bytes"], f["sha256"]) for f in made["files"]} == {
        tarball.name: ("npm", 3, hashlib.sha256(b"tar").hexdigest()),
        wheel.name: ("pypi", 22, hashlib.sha256(wheel.read_bytes()).hexdigest()),
    }
    assert str(tmp_path) not in out.read_text(encoding="utf-8")


SDK = "@modelcontextprotocol/sdk"


class _Registry(BaseHTTPRequestHandler):
    """npm's bulk advisory endpoint and PyPI's per-version JSON, on this machine only."""

    advisory = None  # what both say about SDK and `idna`

    def _answer(self, body) -> None:
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        one = {"id": 1, "url": f"https://example.test/{self.advisory}", "title": "planted",
               "severity": "low", "vulnerable_versions": "*"}
        self._answer({SDK: [one]} if self.advisory else {})

    def do_GET(self):
        if self.path == "/idna/3.0/json":
            listed = [{"id": "PYSEC-1", "summary": "planted", "withdrawn": None}]
            gone = [{"id": "PYSEC-0", "summary": "taken back", "withdrawn": "2026-01-01"}]
            self._answer({"vulnerabilities": gone + (listed if self.advisory else [])})
        elif self.path == f"/{SDK.replace('/', '%2f')}":  # npm asks which versions could repair it
            package = json.loads((REPO / "runtime-ts/package.json").read_text(encoding="utf-8"))
            pinned = package["dependencies"][SDK]
            one = {"name": SDK, "version": pinned}
            self._answer({"name": SDK, "versions": {pinned: one}})
        else:
            self._answer({"message": "Not Found"})

    def log_message(self, *args):
        pass


@pytest.fixture
def registry(monkeypatch, tmp_path):
    server = HTTPServer(("127.0.0.1", 0), _Registry)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setenv("npm_config_registry", url)
    monkeypatch.setenv("npm_config_cache", str(tmp_path / "npm-cache"))
    monkeypatch.setenv("BANTAMKIT_PYPI_JSON", url)
    yield monkeypatch
    server.shutdown()
    server.server_close()


def test_a_pypi_advisory_is_named_a_withdrawn_one_is_not_and_no_answer_stops(registry):
    module = _load("check-advisories")
    assert module.pypi_advisories([("idna", "3.0")]) == []
    registry.setattr(_Registry, "advisory", "GHSA-planted")
    assert module.pypi_advisories([("idna", "3.0")]) == [("PYSEC-1", "PyPI idna 3.0: planted")]
    with pytest.raises(SystemExit) as stopped:
        module.pypi_advisories([("absent", "1")])
    assert stopped.value.code == 2


@pytest.mark.skipif(shutil.which("npm") is None, reason="npm is not on PATH")
def test_an_npm_advisory_is_named_and_no_answer_stops(registry):
    module = _load("check-advisories")
    assert module.npm_advisories() == []
    registry.setattr(_Registry, "advisory", "GHSA-planted")
    assert module.npm_advisories() == [("GHSA-planted", f"npm {SDK} *: planted")]
    registry.setenv("npm_config_offline", "true")  # npm then reports nothing, and exits 0
    assert module.npm_advisories() == [("GHSA-planted", f"npm {SDK} *: planted")]
    registry.setenv("npm_config_registry", "http://127.0.0.1:1")
    registry.setenv("npm_config_fetch_retries", "0")
    with pytest.raises(SystemExit) as stopped:
        module.npm_advisories()
    assert stopped.value.code == 2


def test_an_accepted_advisory_passes_and_another_does_not(monkeypatch, tmp_path, capsys):
    module = _load("check-advisories")
    wheel = tmp_path / "w.whl"
    wheel.write_bytes(b"")
    (tmp_path / "limits.toml").write_text('[advisories]\naccepted = ["A"]\n', encoding="utf-8")
    monkeypatch.setattr(module, "HERE", tmp_path)
    monkeypatch.setattr(module, "resolved", lambda *_: [])
    monkeypatch.setattr(module, "pypi_advisories", lambda _: [])
    for ident, code in (("A", 0), ("B", 1)):
        monkeypatch.setattr(module, "npm_advisories", lambda ident=ident: [(ident, "text")])
        assert module.main([str(wheel), "x"]) == code
    assert "accepted A" in capsys.readouterr().out


def _tar(path: Path, *members: tuple[str, bytes, dict]) -> Path:
    with tarfile.open(path, "w:gz") as tar:
        for name, data, more in members:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            for key, value in more.items():
                setattr(info, key, value)
            tar.addfile(info, io.BytesIO(data))
    return path


LINK = {"type": tarfile.SYMTYPE, "linkname": "/etc/hosts"}
HARD = {"type": tarfile.LNKTYPE, "linkname": "package/a.js"}


@pytest.mark.parametrize(
    ("members", "says"),
    [
        ([("package/.env", b"", LINK)], "no regular file"),
        ([("package/a.js", b"1", {}), ("package/b.js", b"", HARD)], "no regular file"),
        ([("package/a.js", b"1", {}), ("package/a.js", b"2", {})], "twice"),
        ([("package/a.js", b"1", {"mode": 0o4755})], "mode 4755"),
        ([("package/a.js", b"1", {"mode": 0o666})], "mode 0666"),
    ],
    ids=["link", "hard-link", "twice", "set-id", "writable"],
)
def test_a_tarball_member_that_is_no_plain_file_of_ours_is_refused(tmp_path, capsys, members, says):
    archive = _tar(tmp_path / "bantamkit-mcp-1.tgz", *members)
    with pytest.raises(SystemExit) as stopped:
        _load("check-asset-pack")._read_members(archive)
    assert stopped.value.code == 2
    assert says in capsys.readouterr().err


def test_a_wheel_member_that_is_a_link_or_comes_twice_is_refused(tmp_path):
    pack = _load("check-asset-pack")
    link = zipfile.ZipInfo("bantamkit/x.py")
    link.external_attr = 0o120777 << 16
    for n, second in enumerate((link, "bantamkit/a.py", None)):
        wheel = tmp_path / f"w{n}.whl"
        with zipfile.ZipFile(wheel, "w") as zf:
            zf.writestr("bantamkit/a.py", "1")
            if second is not None:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    zf.writestr(second, "2")
        if second is None:
            assert pack._read_members(wheel) == {"bantamkit/a.py": b"1"}
        else:
            with pytest.raises(SystemExit):
                pack._read_members(wheel)
