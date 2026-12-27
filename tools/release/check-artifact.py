#!/usr/bin/env python3
"""What is INSIDE each built artifact, and how big it is (#317).

    check-artifact.py ARTIFACT...      a .tgz (npm), .tar.gz (sdist) or .whl, as built

check-asset-pack.py holds the asset pack to the checkout byte for byte; this asks about the rest:

  1. Every member has a place in the closed list below, and the file it is made from is tracked
     by git or verified against freshly compiled Python output. So a scratch file, a source map, a `.env`, a test, a tool of this repository or a
     module whose source is gone (tsc never deletes old output) has no way in.
  2. A member that is a copy of a tracked file has its bytes.
  3. No member holds a secret or the path of somebody's home or temporary directory.
  4. The direct dependencies are those limits.toml names; the npm package runs no install script.
  5. The packed and unpacked bytes are within limits.toml.

Exit status: 0 when all of it holds, 1 with every problem named, 2 on a usage error.
A secret is reported by its kind and line, never printed.
"""

from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
import tomllib
from email.parser import BytesParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]

_spec = importlib.util.spec_from_file_location("check_asset_pack", HERE / "check-asset-pack.py")
_pack = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_pack)
read_members = _pack._read_members

EXT = r"\.[\w.-]+\.(?:so|pyd)"
PY = "runtime-py/src/bantamkit"
DIST_INFO = r"bantamkit-[^/]+\.dist-info"
COPY, MADE = "copy", "made"  # the tracked file's own bytes; built from it

# THE CLOSED LIST. (member pattern, the tracked file it comes from, copy or made). The first match
# decides; a source of None is a file the build tool writes. Members are named without the
# `package/` or `bantamkit-<version>/` folder that a tarball puts around them.
PLACES = {
    "npm": [
        (r"dist/(.+)\.(?:d\.ts|js)", r"runtime-ts/src/\1.ts", MADE),
        (r"assets/(.+)", r"assets/\1", COPY),
        (r"(package\.json|README\.md)", r"runtime-ts/\1", COPY),
        (r"LICENSE", r"LICENSE", COPY),
    ],
    "sdist": [
        (r"src/bantamkit/(.+\.(?:py|json))", rf"{PY}/\1", COPY),
        (r"_assets/(.+)", r"assets/\1", COPY),
        (r"((?:pyproject\.toml|hatch_build\.py|README\.md|THIRD_PARTY_NOTICES\.txt))",
         r"runtime-py/\1", COPY),
        (r"\.gitignore", r".gitignore", COPY),  # hatchling adds it, for builds from the sdist
        (r"PKG-INFO", None, MADE),
    ],
    "wheel": [
        (r"bantamkit/assets/(.+)", r"assets/\1", COPY),
        (r"bantamkit/(.+\.(?:py|json))", rf"{PY}/\1", COPY),
        (rf"{DIST_INFO}/licenses/(THIRD_PARTY_NOTICES\.txt)", r"runtime-py/\1", COPY),
        (rf"{DIST_INFO}/(?:METADATA|WHEEL|RECORD|entry_points\.txt)", None, MADE),
    ],
}
PLACES["platform-wheel"] = [
    (rf"bantamkit/_generated/(\w+){EXT}", rf"{PY}/_generated/\1.py", MADE),
    (rf"[0-9a-f]+__mypyc{EXT}", None, MADE),
    *PLACES["wheel"],
]

# Never shipped, tracked or not. The asset pack may hold tests: an eval's fixture repository has
# some, and they are data there.
UNWANTED = re.compile(
    r"(^|/)(\.env[^/]*|\.npmrc|\.pypirc|\.netrc|[^/]+\.(map|pem|key|p12))$", re.IGNORECASE
)
TEST = re.compile(r"(^|/)(tests?|__tests?__)/|(^|/)(test_[^/]+|[^/]+_test|conftest)\.py$|\.test\.")
ASSET = re.compile(r"^(?:bantamkit/|_)?assets/")

SECRETS = {
    "a private key": rb"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "an AWS key id": rb"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b",
    "a GitHub token": rb"\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40})",
    "an npm token": rb"\bnpm_[A-Za-z0-9]{36}\b|_authToken\s*=\s*[^\s$]",
    "a PyPI token": rb"\bpypi-AgEI[A-Za-z0-9_-]{20}",
    "an Anthropic or OpenAI key": rb"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24}",
    "a Google key": rb"\bAIza[0-9A-Za-z_-]{35}",
    "a Slack token": rb"\bxox[abprs]-[0-9A-Za-z-]{10}",
}
# A name of one letter or `you` is an example in a text, not somebody's folder.
LOCAL_PATH = re.compile(
    rb"(?:/Users/|/home/|\b[A-Za-z]:[\\/]+Users[\\/]+)(?!you[\\/])[A-Za-z][\w-]+[\\/]"
    rb"|/private/tmp/[A-Za-z][\w-]+/|/var/folders/\w\w/"
)


def kind_of(archive: Path) -> str:
    name = archive.name
    if name.endswith(".tgz"):
        return "npm"
    if name.endswith(".tar.gz"):
        return "sdist"
    if name.endswith(".whl"):
        return "wheel" if name.endswith("-none-any.whl") else "platform-wheel"
    print(f"check-artifact: not an artifact of this project: {archive}", file=sys.stderr)
    raise SystemExit(2)


def tracked_files() -> set[str]:
    done = subprocess.run(
        ["git", "-C", str(REPO), "ls-files", "-z"], capture_output=True, check=True
    )
    return set(done.stdout.decode("utf-8").split("\0")) - {""}


def python_template_sources(tracked: set[str]) -> set[str]:
    """Admit only copies of tracked Python package templates."""
    template = "tools/python-package/"
    output = REPO / "runtime-py"
    build_spec = importlib.util.spec_from_file_location(
        "build_python", REPO / "tools/crabpot/build-python.py",
    )
    builder = importlib.util.module_from_spec(build_spec)
    build_spec.loader.exec_module(builder)
    version = builder.python_version(
        json.loads((REPO / "runtime-ts/package.json").read_text(encoding="utf-8"))["version"],
    )
    admitted = set()
    for source in tracked:
        if not source.startswith(template):
            continue
        relative = source.removeprefix(template)
        expected = (REPO / source).read_bytes()
        if relative == "src/bantamkit/__init__.py":
            expected = re.sub(
                rb'^__version__ = "[^"]*"$', f'__version__ = "{version}"'.encode(),
                expected, flags=re.MULTILINE,
            )
        built = output / relative
        if not built.is_file() or built.read_bytes() != expected:
            raise ValueError(f"Python package template differs from build: {relative}")
        admitted.add(f"runtime-py/{relative}")
    return admitted


def python_build_sources(tracked: set[str]) -> set[str]:
    """Admit generated files only after a complete freshness comparison."""
    # The pinned compiler compares the complete generated tree, including extras.
    # Do this once per artifact invocation, never trust a stray ignored Python file.
    subprocess.run(
        [sys.executable, str(REPO / "tools/crabpot/regen.py"), "--check"],
        cwd=REPO, check=True,
    )
    admitted = python_template_sources(tracked)
    output = REPO / "runtime-py"
    generated = output / "src/bantamkit/_generated"
    admitted.update(
        path.relative_to(REPO).as_posix() for path in generated.rglob("*")
        if path.is_file() and path.suffix in {".py", ".json"}
        and path.relative_to(generated).as_posix() != "__init__.py"
    )
    return admitted


def place(kind: str, member: str) -> tuple[str | None, str] | None:
    for pattern, source, how in PLACES[kind]:
        found = re.fullmatch(pattern, member)
        if found:
            return (found.expand(source) if source else None), how
    return None


def content_problems(kind: str, members: dict[str, bytes], tracked: set[str]) -> list[str]:
    problems = []
    for member, data in sorted(members.items()):
        where = place(kind, member)
        source = where[0] if where else None
        if UNWANTED.search(member) or (TEST.search(member) and not ASSET.match(member)):
            problems.append(f"{member}: a file of this kind is never shipped")
        elif where is None:
            problems.append(f"{member}: no place for it in the closed list (PLACES)")
        elif source and source not in tracked:
            problems.append(f"{member}: git tracks no {source}, so nothing says what it is")
        elif source and where[1] == COPY and data != (REPO / source).read_bytes():
            problems.append(f"{member}: not the bytes of {source}")
        lines = data.split(b"\n")
        for what, pattern in SECRETS.items():
            hits = [n for n, line in enumerate(lines, 1) if re.search(pattern, line)]
            if hits:
                problems.append(f"{member}: {what} on line {hits[0]}")
        paths = [n for n, line in enumerate(lines, 1) if LOCAL_PATH.search(line)]
        if paths:
            problems.append(f"{member}: {len(paths)} line(s) with a local path {paths[:5]}")
    return problems


def _requirement_name(requirement: str) -> str:
    return re.match(r"[\w.-]+", requirement).group().lower().replace("_", "-")


def dependency_problems(kind: str, members: dict[str, bytes], allowed: dict) -> list[str]:
    if kind == "npm":
        package = json.loads(members["package.json"])
        fields = ("dependencies", "optionalDependencies", "peerDependencies")
        got = {name for field in fields for name in package.get(field, {})}
        hooks = {"preinstall", "install", "postinstall"} & set(package.get("scripts", {}))
        problems = [f"package.json: runs `{hook}` on the user's machine" for hook in sorted(hooks)]
        return problems + _compare("npm", got, allowed["npm"])
    [metadata] = [m for m in members if m == "PKG-INFO" or m.endswith(".dist-info/METADATA")]
    requires = BytesParser().parsebytes(members[metadata]).get_all("Requires-Dist") or []
    plain = {_requirement_name(r) for r in requires if "extra ==" not in r}
    mcp = {_requirement_name(r) for r in requires if re.search(r"extra == ['\"]mcp['\"]", r)}
    return _compare("pypi", plain, allowed["pypi"]) + _compare(
        "pypi-mcp", mcp, allowed["pypi-mcp"]
    )


def _compare(label: str, got: set[str], allowed: list[str]) -> list[str]:
    if got == set(allowed):
        return []
    return [f"dependencies: {sorted(got)}, limits.toml [dependencies] {label} says {allowed}"]


def size_problems(kind: str, packed: int, unpacked: int, sizes: dict) -> list[str]:
    limit = sizes.get(kind)
    if limit is None:
        print(f"  note: limits.toml has no [size.{kind}]")
        return []
    got = {"packed": packed, "unpacked": unpacked}
    return [
        f"size: {got[key]} bytes {key}, limits.toml [size.{kind}] allows {limit[key]}"
        for key in got
        if got[key] > limit[key]
    ]


def check(archive: Path, tracked: set[str], limits: dict) -> list[str]:
    kind = kind_of(archive)
    members = read_members(archive)
    if kind in ("npm", "sdist"):
        root = "package" if kind == "npm" else archive.name.removesuffix(".tar.gz")
        outside = [m for m in members if not m.startswith(f"{root}/")]
        if outside:
            return [f"{m}: outside {root}/" for m in outside]
        members = {m.removeprefix(f"{root}/"): data for m, data in members.items()}
    packed, unpacked = archive.stat().st_size, sum(map(len, members.values()))
    print(f"check-artifact: {archive.name}: {len(members)} files, {packed} bytes packed, "
          f"{unpacked} unpacked")
    return [
        *content_problems(kind, members, tracked),
        *dependency_problems(kind, members, limits["dependencies"]),
        *size_problems(kind, packed, unpacked, limits["size"]),
    ]


def main(argv: list[str]) -> int:
    archives = [Path(a) for a in argv]
    if not archives or not all(a.is_file() for a in archives):
        print("usage: check-artifact.py ARTIFACT... (existing files)", file=sys.stderr)
        return 2
    limits = tomllib.loads((HERE / "limits.toml").read_text(encoding="utf-8"))
    tracked = tracked_files()
    if any(kind_of(archive) != "npm" for archive in archives):
        try:
            tracked |= python_build_sources(tracked)
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            print(f"  FAIL Python build provenance: {error}", file=sys.stderr)
            return 1
    failed = False
    for archive in archives:
        problems = check(archive, tracked, limits)
        failed = failed or bool(problems)
        for problem in problems:
            print(f"  FAIL {problem}", file=sys.stderr)
        if not problems:
            print("  OK")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
