#!/usr/bin/env python3
"""Build the disposable Python package from canonical TS and native package inputs.

Run from any directory after provisioning the pinned Crabpot inputs. Nothing in
runtime-py is a source of truth. A failed compile never replaces the last build.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def python_version(version: str) -> str:
    match = re.fullmatch(r"(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?", version)
    if match is None:
        raise ValueError(f"unsupported npm version: {version}")
    base, stage, number = match.groups()
    return base if stage is None else base + {"alpha": "a", "beta": "b", "rc": "rc"}[stage] + number


def build() -> None:
    target = ROOT / "runtime-py"
    if target.is_symlink() or (target.exists() and not target.is_dir()):
        raise ValueError(f"refusing to replace {target}: expected a real directory")
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc", ".pytest_cache", ".ruff_cache")
    with tempfile.TemporaryDirectory(prefix=".runtime-py-build-", dir=ROOT) as work:
        stage = Path(work) / "package"
        shutil.copytree(ROOT / "tools/python-package", stage, ignore=ignore)
        shutil.copytree(ROOT / "tests/python", stage / "tests", ignore=ignore)
        npm = json.loads((ROOT / "runtime-ts/package.json").read_text(encoding="utf-8"))
        version = python_version(npm["version"])
        init = stage / "src/bantamkit/__init__.py"
        content, count = re.subn(r'^__version__ = "[^"]*"$', f'__version__ = "{version}"',
                                 init.read_text(encoding="utf-8"), flags=re.MULTILINE)
        if count != 1:
            raise ValueError("Python package template must declare exactly one version")
        init.write_text(content, encoding="utf-8")
        subprocess.run([sys.executable, str(ROOT / "tools/crabpot/regen.py"), "--out",
                        str(stage / "src/bantamkit/_generated")], cwd=ROOT, check=True)
        # Promote only after every compiler call and pin check succeeds.
        backup = Path(work) / "previous"
        if target.exists():
            target.rename(backup)
        try:
            stage.rename(target)
        except OSError:
            if backup.exists():
                backup.rename(target)
            raise
    print(f"Built {target} (Python {version})")


if __name__ == "__main__":
    build()
