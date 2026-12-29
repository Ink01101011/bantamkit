#!/usr/bin/env python3
"""Refuse a release whose dependencies carry a published security advisory (#317).

    check-advisories.py WHEEL FIND_LINKS

npm: `npm audit --omit=dev` over runtime-ts's lock file. PyPI: pip resolves WHEEL[mcp] as a fresh
install would (nothing is installed; FIND_LINKS holds the pinned crabpot-runtime), and PyPI's
per-version answer lists the advisories of each package found. An advisory that limits.toml
[advisories] accepts is printed and passes.

Exit status: 0 when there is none, 1 with each one named, 2 when a registry gave no answer: no
answer is not a clean one. npm and pip take their registry from their own configuration; the
address of PyPI's JSON answer is BANTAMKIT_PYPI_JSON (default https://pypi.org/pypi).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tomllib
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUNTIME_TS = HERE.parents[1] / "runtime-ts"


def fail(message: str) -> None:
    print(f"check-advisories: {message}", file=sys.stderr)
    raise SystemExit(2)


def npm_advisories() -> list[tuple[str, str]]:
    """(id, what it says) of each advisory; the id is the GHSA name its address ends with."""
    npm = shutil.which("npm") or fail("npm is not on PATH")
    # `offline` in the environment or an .npmrc makes npm report no advisory instead of failing.
    done = subprocess.run(
        [npm, "audit", "--omit=dev", "--json", "--offline=false"], cwd=RUNTIME_TS, capture_output=True, text=True,
        encoding="utf-8", check=False,
    )
    try:
        entries = json.loads(done.stdout)["vulnerabilities"].values()
    except (ValueError, KeyError):
        fail(f"npm audit gave no answer: {(done.stderr or done.stdout).strip()[-500:]}")
    # `via` holds the advisory itself, or the name of the package that brings it in.
    found = {
        via["url"].rsplit("/", 1)[-1]: f"npm {via['name']} {via['range']}: {via['title']}"
        for entry in entries for via in entry["via"] if isinstance(via, dict)
    }
    return sorted(found.items())


def resolved(wheel: str, find_links: str) -> list[tuple[str, str]]:
    done = subprocess.run(
        [sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
         "--dry-run", "--ignore-installed", "--find-links", find_links, "--report", "-",
         f"{wheel}[mcp]"],
        capture_output=True, text=True, encoding="utf-8", check=False,
    )
    if done.returncode != 0:
        fail(f"pip could not resolve {wheel}[mcp]: {done.stderr.strip()[-500:]}")
    installs = json.loads(done.stdout)["install"]
    found = [(i["metadata"]["name"], i["metadata"]["version"]) for i in installs]
    return sorted((name, version) for name, version in found if name != "bantamkit")


def pypi_advisories(packages: list[tuple[str, str]]) -> list[tuple[str, str]]:
    base = os.environ.get("BANTAMKIT_PYPI_JSON", "https://pypi.org/pypi")
    found = []
    for name, version in packages:
        try:
            with urllib.request.urlopen(f"{base}/{name}/{version}/json", timeout=30) as answer:
                listed = json.load(answer)["vulnerabilities"]
        except (OSError, ValueError, KeyError) as error:
            fail(f"PyPI gave no answer for {name} {version}: {error}")
        found += [
            (v["id"], f"PyPI {name} {version}: {v.get('summary') or v.get('details', '')[:200]}")
            for v in listed if not v.get("withdrawn")
        ]
    return found


def main(argv: list[str]) -> int:
    if len(argv) != 2 or not Path(argv[0]).is_file():
        print("usage: check-advisories.py WHEEL FIND_LINKS", file=sys.stderr)
        return 2
    limits = tomllib.loads((HERE / "limits.toml").read_text(encoding="utf-8"))
    accepted = limits["advisories"]["accepted"]
    packages = resolved(*argv)
    red = False
    for ident, text in [*npm_advisories(), *pypi_advisories(packages)]:
        red = red or ident not in accepted
        print(f"  {'accepted' if ident in accepted else 'FAIL'} {ident} {text}")
    if not red:
        print(f"check-advisories: OK -- npm's lock file and {len(packages)} PyPI packages")
    return int(red)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
