"""The adapter of `path.resolve` on Windows against Node's `path.win32.resolve`, on any platform."""

import json
import os
import shutil
import subprocess

import pytest


class _J93rfWindowsOs:
    """The adapter module's `_os` as Windows answers it: `name` "nt", a working directory, and an
    environment looked up without regard to case (Windows' and `process.env`'s)."""

    name = "nt"

    def __init__(self, cwd, env):
        self._cwd = cwd
        self.environ = env

    def getcwd(self):
        return self._cwd

    def __getattr__(self, name):
        return getattr(os, name)


def _j93rf_on_windows(monkeypatch, cwd, env):
    from bantamkit._generated import _crabpot_adapters as adapters

    def getenv(name):
        return next((v for k, v in env.items() if k.upper() == name.upper()), None)

    monkeypatch.setattr(adapters, "_os", _J93rfWindowsOs(cwd, env))
    monkeypatch.setattr(adapters, "_win32_getenv", getenv)
    return adapters


def test_win32_resolve_answers_the_shapes_j93r_found_refused(monkeypatch):
    """J93-RF (owner ruling 2026-11-29 on J93-R F2): at eeca0f0b `path_resolve` on Windows refused
    each of these with `path.resolve on win32 of a path not drive-absolute is outside the subset`;
    each is what Node v26.13.0's `path.win32.resolve` printed for the same working directory and
    `=D:` variable (`process.cwd` and `process.env` replaced)."""
    # platform-checked: these backslashes are Windows path TEXT handed to the win32 port through
    # the faked `_os` seam, never a file opened on this host, so every platform runs it alike.
    rows = [
        (
            "C:\\x",
            {},
            ["\\\\wsl.localhost\\Ubuntu\\home\\u\\repo\\.shiftwork\\cp.json"],
            "\\\\wsl.localhost\\Ubuntu\\home\\u\\repo\\.shiftwork\\cp.json",
        ),
        (
            "\\\\wsl.localhost\\Ubuntu\\home\\u\\repo",
            {},
            [".shiftwork\\cp.json"],
            "\\\\wsl.localhost\\Ubuntu\\home\\u\\repo\\.shiftwork\\cp.json",
        ),
        ("D:\\work", {}, ["\\repo\\cp.json"], "D:\\repo\\cp.json"),
        ("C:\\x", {"=D:": "D:\\dcwd"}, ["D:rel\\cp.json"], "D:\\dcwd\\rel\\cp.json"),
        ("C:\\x", {}, ["D:rel\\cp.json"], "D:\\rel\\cp.json"),
        ("C:\\x", {"=D:": "E:\\other"}, ["D:rel\\cp.json"], "D:\\rel\\cp.json"),
        ("C:\\x", {}, ["\\\\?\\C:\\a\\..\\b\\"], "\\\\?\\C:\\b"),
        ("C:\\x", {}, ["\\\\.\\PHYSICALDRIVE0"], "\\\\.\\PHYSICALDRIVE0"),
        ("C:\\x", {}, ["c:\\Repo\\", "..", "b\\"], "c:\\b"),
    ]
    for cwd, env, args, expected in rows:
        adapters = _j93rf_on_windows(monkeypatch, cwd, env)
        assert adapters.path_resolve(*args) == expected, (cwd, env, args)


def _j93rf_win32_corpus(count, seed):
    # platform-checked: these backslashes are Windows path TEXT handed to the win32 port through
    # the faked `_os` seam, never a file opened on this host, so every platform runs it alike.
    import random

    cwds = [
        "C:\\Users\\u\\repo",
        "c:\\x",
        "C:\\",
        "D:\\",
        "\\\\wsl.localhost\\Ubuntu\\home\\u\\repo",
        "\\\\server\\share",
        "\\\\server\\share\\",
        "\\\\?\\C:\\long\\dir",
        "\\\\.\\pipe",
        "Z:\\deep\\a\\b",
    ]
    envs = [
        {},
        {"=D:": "D:\\dcwd\\x"},
        {"=D:": "E:\\other"},
        {"=d:": "d:\\lower"},
        {"=D:": "D:/fwd/x"},
        {"=D:": "\U0001f600\\x"},
        {"=D:": "\U0001f600:\\x"},
        {"=D:": ""},
        {"=C:": "C:\\cdrive\\cwd", "=E:": "e:\\E"},
        {"=D:": "\\\\srv\\shr\\x"},
        {"=D:": "Dz\\x"},
    ]
    roots = [
        "",
        "",
        "",
        "\\",
        "/",
        "C:",
        "c:",
        "D:",
        "d:",
        "E:",
        "Z:",
        "C:\\",
        "D:/",
        "d:\\\\",
        "\\\\srv\\shr",
        "\\\\srv\\shr\\",
        "//srv/shr/",
        "\\\\srv",
        "\\\\srv\\",
        "\\\\?\\",
        "\\\\.\\",
        "\\\\?\\C:\\",
        "\\\\.\\PHYSICALDRIVE0",
        "\\\\wsl.localhost\\Ubuntu",
        "///x",
        "\\\\\\srv\\shr",
        "\\/srv/shr",
        "//?/",
        "//./",
        "\\\\?\\UNC\\srv\\shr\\",
        "1:",
        "\U0001f600:",
        ":",
        "\\\\srv\\\\shr",
    ]
    segments = [
        "a",
        ".",
        "..",
        "",
        "b.c",
        "\U0001f600",
        "...",
        "x y",
        "A",
        "rel",
        ".shiftwork",
        "cp.json",
        "\u00e9",
    ]
    separators = ["\\", "/", "\\\\", "/\\", "\\/"]
    rnd = random.Random(seed)

    def one():
        out = root = rnd.choice(roots)
        for i, part in enumerate(rnd.choice(segments) for _ in range(rnd.randrange(5))):
            out += (rnd.choice(separators) if i or (root and root[-1] not in "\\/:") else "") + part
        return out + (rnd.choice(separators) if rnd.random() < 0.2 else "")

    fixed = [
        ["\\\\wsl.localhost\\Ubuntu\\home\\u\\repo\\.shiftwork\\cp.json"],
        [".shiftwork\\cp.json"],
        ["\\repo\\cp.json"],
        ["D:rel\\cp.json"],
        ["C:\\repo\\"],
        [""],
        ["."],
        [],
        ["d:"],
        ["c:..\\..\\a"],
        ["\\\\?\\C:\\a\\..\\b"],
        ["\\\\.\\PHYSICALDRIVE0"],
    ]
    cases = [{"cwd": c, "env": e, "args": a} for a in fixed for c in cwds for e in envs]
    for _ in range(count):
        n = rnd.choice([0, 1, 1, 1, 2, 2, 3])
        cases.append(
            {"cwd": rnd.choice(cwds), "env": rnd.choice(envs), "args": [one() for _ in range(n)]}
        )
    return cases


def test_win32_resolve_answers_as_node_over_a_generated_corpus(tmp_path, monkeypatch):
    """J93-RF: the adapter's `_win32_resolve` against Node's `path.win32.resolve`, run for real on
    one seeded corpus: separators of both kinds and doubled, `.` / `..`, UNC roots with and without
    a share, `\\\\?\\` and `\\\\.\\` device roots, drive-relative paths with and without a matching
    `=X:` variable (and one whose value starts with an astral character, read in UTF-16 units),
    trailing separators, drive letters of both cases, zero to three arguments. Node's
    `process.cwd` and `process.env` (case-insensitive, as on Windows) are replaced per case; the
    adapter sees the same through its `_os` seam. 0 differences. Skipped where there is no
    `node`."""
    # platform-checked: these backslashes are Windows path TEXT handed to the win32 port through
    # the faked `_os` seam, never a file opened on this host, so every platform runs it alike.
    node = shutil.which("node")
    if node is None:  # pragma: no cover - environment-dependent
        pytest.skip("node is not on PATH")
    cases = _j93rf_win32_corpus(6000, 93016)
    corpus = tmp_path / "cases.json"
    corpus.write_text(json.dumps(cases), encoding="utf-8")
    script = tmp_path / "resolve.cjs"
    script.write_text(
        "const path = require('path');\n"
        "const cases = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8'));\n"
        "const out = [];\n"
        "for (const c of cases) {\n"
        "  process.cwd = () => c.cwd;\n"
        "  const env = c.env;\n"
        "  process.env = new Proxy({}, { get: (_, k) => typeof k !== 'string' ? undefined :\n"
        "    env[Object.keys(env).find((key) => key.toUpperCase() === k.toUpperCase())] });\n"
        "  out.push(path.win32.resolve(...c.args));\n"
        "}\n"
        "process.stdout.write(JSON.stringify(out));\n",
        encoding="utf-8",
    )
    expected = json.loads(
        subprocess.run(  # noqa: S603
            [node, str(script), str(corpus)], capture_output=True, encoding="utf-8", check=True
        ).stdout
    )
    got = []
    for case in cases:
        adapters = _j93rf_on_windows(monkeypatch, case["cwd"], case["env"])
        got.append(adapters.path_resolve(*case["args"]))
    differences = [(c, e, g) for c, e, g in zip(cases, expected, got, strict=True) if e != g]
    assert len(cases) > 7000
    assert differences == []
