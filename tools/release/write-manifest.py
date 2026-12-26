#!/usr/bin/env python3
"""The record of a release: every artifact's name, bytes and sha256, the commit and the pins (#317).

    write-manifest.py OUT ARTIFACT...

publish.sh writes it beside the artifacts in phase 3, with --dry-run too, so what a registry
serves later can be held against it. Two runs over the same files write the same bytes: no time,
no machine, no path.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def _git(*args: str) -> str:
    done = subprocess.run(
        ["git", "-C", str(REPO), *args], capture_output=True, text=True, encoding="utf-8",
        check=True,
    )
    return done.stdout.strip()


def _file(path: Path) -> dict:
    data = path.read_bytes()
    return {
        "name": path.name,
        "registry": "npm" if path.suffix == ".tgz" else "pypi",
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def manifest(artifacts: list[Path]) -> dict:
    pin = json.loads((REPO / "tools/crabpot/pin.json").read_text(encoding="utf-8"))
    package = json.loads((REPO / "runtime-ts/package.json").read_text(encoding="utf-8"))
    init = (REPO / "runtime-py/src/bantamkit/__init__.py").read_text(encoding="utf-8")
    return {
        "version": re.search(r'^__version__ = "([^"]+)"', init, re.MULTILINE).group(1),
        "npm_version": package["version"],
        "commit": _git("rev-parse", "HEAD"),
        # True only for a run by hand: publish.sh refuses a tree with changes in phase 0.
        "uncommitted_changes": bool(_git("status", "--porcelain", "--untracked-files=no")),
        "pins": {"crabpot": pin, "npm": package["dependencies"]},
        "files": sorted(map(_file, artifacts), key=lambda f: f["name"]),
    }


def main(argv: list[str]) -> int:
    paths = [Path(a) for a in argv]
    if len(paths) < 2 or not all(p.is_file() for p in paths[1:]):
        print("usage: write-manifest.py OUT ARTIFACT... (existing files)", file=sys.stderr)
        return 2
    made = manifest(paths[1:])
    paths[0].write_text(json.dumps(made, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"write-manifest: {len(made['files'])} files of commit {made['commit']} in {paths[0]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
