#!/usr/bin/env python3
"""Build the disposable Python package from canonical TS and native package inputs.

Run from any directory after provisioning the pinned Crabpot inputs. Nothing in
runtime-py is a source of truth. A failed compile never replaces the last build.

The build lists what it wrote, with content hashes, in `tests/.build-list.json` (no artifact
takes `tests/`). A rebuild replaces runtime-py only when all in it is listed and unchanged, or
is a cache or a compiled extension; anything else is exit 1 with the paths, unless `--discard`.
A build that was killed is repaired by the next one.
"""
from __future__ import annotations

import argparse
import ast
import contextlib
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LIST = "tests/.build-list.json"
COPY_IGNORE = ("__pycache__", "*.pyc", ".pytest_cache", ".ruff_cache")
# Folders that tools leave behind: anywhere, and only directly in runtime-py.
CACHES = ("__pycache__", ".pytest_cache", ".ruff_cache", ".mypy_cache", "*.egg-info")
TOP_CACHES = ("dist", "build")
# What a mypyc build of runtime-py unpacks into src/ (tools/release/compiled_gate.py).
MODULE_EXTENSION = re.compile(r"(src/bantamkit/_generated/\w+)\.[\w.-]+\.(?:so|pyd)")
GROUP_EXTENSION = re.compile(r"src/[0-9a-f]+__mypyc\.[\w.-]+\.(?:so|pyd)")


class Refused(Exception):
    """The build stops before it changes anything."""


def not_compiled(hook: Path) -> set[str]:
    """The keys of `NOT_COMPILED` in hatch_build.py, read from its text: it needs hatchling to load."""
    for node in ast.parse(hook.read_text(encoding="utf-8")).body:
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Dict) and any(
                isinstance(name, ast.Name) and name.id == "NOT_COMPILED" for name in node.targets):
            return {ast.literal_eval(key) for key in node.value.keys}
    raise ValueError(f"{hook} has no dict NOT_COMPILED")


def broken_by_mypyc(tree: ast.AST) -> list[int]:
    """The lines of comprehensions that hold a lambda, two or more functions deep.

    mypyc 2.4.1 compiles one into code that raises when it runs. A lambda counts as a function.
    """
    functions = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
    comprehensions = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
    found = []
    todo = [(tree, 0)]
    while todo:
        node, depth = todo.pop()
        if isinstance(node, comprehensions) and depth >= 2 and any(
                isinstance(inner, ast.Lambda) for inner in ast.walk(node)):
            found.append(node.lineno)
        depth += isinstance(node, functions)
        todo += [(child, depth) for child in ast.iter_child_nodes(node)]
    return sorted(set(found))


def refuse_broken_by_mypyc(package: Path) -> None:
    """Stop on a generated module that is right as Python and wrong in the compiled wheel."""
    skipped = not_compiled(package / "hatch_build.py")
    found = []
    # The files hatch_build.py's `compile_set` takes: folders are not compiled.
    for path in sorted((package / "src/bantamkit/_generated").glob("*.py")):
        if path.stem not in skipped:
            lines = broken_by_mypyc(ast.parse(path.read_text(encoding="utf-8")))
            found += [f"\n  _generated/{path.name}:{line}" for line in lines]
    if found:
        raise Refused(
            "mypyc 2.4.1 breaks a list, set, dict or generator expression that holds a lambda "
            "inside a nested function: it raises in the compiled wheel only." + "".join(found)
            + "\nIn the TypeScript, take the `?.` or the inner arrow function out of the callback "
            "(look the value up before it), or write a loop. runtime-py/ was not touched."
        )


def python_version(version: str) -> str:
    match = re.fullmatch(r"(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?", version)
    if match is None:
        raise ValueError(f"unsupported npm version: {version}")
    base, stage, number = match.groups()
    return base if stage is None else base + {"alpha": "a", "beta": "b", "rc": "rc"}[stage] + number


def walk(folder: Path, prefix: str = ""):
    """`(relative path, entry)` of every file and link outside caches. No link is followed."""
    with os.scandir(folder) as entries:
        for entry in sorted(entries, key=lambda e: e.name):
            name = prefix + entry.name
            if not entry.is_dir(follow_symlinks=False):
                yield name, entry
                continue
            patterns = CACHES if prefix else CACHES + TOP_CACHES
            if not any(fnmatch.fnmatchcase(entry.name, pattern) for pattern in patterns):
                yield from walk(Path(entry.path), name + "/")


def digest(path: str | Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def read_list(folder: Path) -> dict[str, str] | None:
    """What the build that made `folder` wrote there, or None when it does not say."""
    path = folder / LIST
    if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
        return None
    try:
        files = json.loads(path.read_text(encoding="utf-8"))["files"]
    except (ValueError, KeyError, TypeError):
        return None
    return files if isinstance(files, dict) else None


def write_list(folder: Path) -> None:
    files = {name: digest(entry.path) for name, entry in walk(folder)}
    (folder / LIST).write_text(json.dumps({"files": files}, indent=0) + "\n", encoding="utf-8")


def foreign(folder: Path) -> list[str]:
    """The paths in `folder` that a rebuild would destroy and no build can make again."""
    listed = read_list(folder)
    found = []
    for name, entry in walk(folder):
        if entry.is_file(follow_symlinks=False):
            if (name.endswith(".pyc") or entry.name == ".DS_Store"  # a Finder window is no work
                    or (name == LIST and listed is not None)):
                continue
            if listed is not None:
                module = MODULE_EXTENSION.fullmatch(name)
                if GROUP_EXTENSION.fullmatch(name) or (module and f"{module[1]}.py" in listed):
                    continue
                if name in listed and listed[name] == digest(entry.path):
                    continue
        found.append(name)
    return found


def refuse_foreign(target: Path) -> None:
    if not target.exists() or not (found := foreign(target)):
        return
    why = "" if read_list(target) is not None else (
        " It has no list of what a build wrote: an older build, or a checkout that tracked "
        "runtime-py/, left it."
    )
    shown = "".join(f"\n  runtime-py/{name}" for name in found[:10])
    raise Refused(
        f"runtime-py/ holds {len(found)} path(s) that were added or changed after the build; "
        f"nothing was touched.{why}{shown}"
        + (f"\n  ... first 10 of {len(found)}" if len(found) > 10 else "")
        + "\nMove away what you want to keep, or run again with --discard to delete it."
    )


def stale() -> list[str]:
    """How runtime-py's tests and package templates differ from the tracked inputs."""
    target = ROOT / "runtime-py"
    version = python_version(
        json.loads((ROOT / "runtime-ts/package.json").read_text(encoding="utf-8"))["version"],
    )
    expected = {}
    for source, prefix in (("tools/python-package", ""), ("tests/python", "tests/")):
        for folder, folders, names in os.walk(ROOT / source):
            folders[:] = [f for f in folders if not any(
                fnmatch.fnmatch(f, pattern) for pattern in COPY_IGNORE)]
            for name in names:
                if name == ".DS_Store" or any(fnmatch.fnmatch(name, p) for p in COPY_IGNORE):
                    continue
                path = Path(folder, name)
                expected[prefix + path.relative_to(ROOT / source).as_posix()] = path
    found = []
    for name, source in expected.items():
        built = target / name
        if not built.is_file():
            found.append(f"missing {name}")
            continue
        content = source.read_bytes()
        if name == "src/bantamkit/__init__.py":
            content = re.sub(rb'(?m)^__version__ = "[^"]*"',
                             f'__version__ = "{version}"'.encode(), content)
        if built.read_bytes() != content:
            found.append(f"changed {name}")
    listed = read_list(target) or {}
    for name, _ in walk(target):
        if name in expected or name == LIST or name.startswith("src/bantamkit/_generated/"):
            continue
        if name.endswith((".pyc", ".DS_Store")):
            continue
        # A test, a file whose input is gone, or a new module: not an environment or extension.
        if name.startswith("tests/") or name in listed or (
                name.startswith("src/") and name.endswith(".py")):
            found.append(f"extra {name}")
    return sorted(found)


@contextlib.contextmanager
def only_build():
    """One build of this checkout at a time; the lock ends with its process, however it ends."""
    try:
        import fcntl
    except ImportError:  # no flock on this platform
        yield
        return
    handle = os.open(ROOT, os.O_RDONLY)
    try:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("another build of runtime-py/ is running; nothing was touched") from None
        yield
    finally:
        os.close(handle)


def repair(target: Path) -> None:
    """Put back the folder an interrupted build had moved away, and remove what it left."""
    leftovers = [p for p in ROOT.glob(".runtime-py-build-*") if p.is_dir() and not p.is_symlink()]
    if not os.path.lexists(target):
        moved = [p / "previous" for p in leftovers if (p / "previous").is_dir()]
        if moved:
            max(moved, key=lambda p: p.parent.stat().st_mtime_ns).rename(target)
            print("Repaired: put back runtime-py/, which an interrupted build had moved away")
    for leftover in leftovers:
        shutil.rmtree(leftover, ignore_errors=True)
        print(f"Removed {leftover.name}, left by an interrupted build")


def build(discard: bool = False) -> None:
    target = ROOT / "runtime-py"
    if target.is_symlink() or (target.exists() and not target.is_dir()):
        raise ValueError(f"refusing to replace {target}: expected a real directory")
    with only_build():
        repair(target)
        if not discard:
            refuse_foreign(target)
        ignore = shutil.ignore_patterns(*COPY_IGNORE)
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
            refuse_broken_by_mypyc(stage)
            write_list(stage)
            # Promote only after every compiler call and pin check succeeds, and only over a
            # folder that gained nothing while they ran.
            backup = Path(work) / "previous"
            if not discard:
                refuse_foreign(target)
            try:
                if target.exists():
                    target.rename(backup)
                stage.rename(target)
            except BaseException:
                if backup.exists() and not target.exists():
                    backup.rename(target)
                raise
            if backup.exists():
                # No longer the folder to put back, should the removal be interrupted.
                backup.rename(Path(work) / "replaced")
    print(f"Built {target} (Python {version})")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build runtime-py/ from the tracked inputs.")
    parser.add_argument("--discard", action="store_true",
                        help="delete what was added or changed in runtime-py/")
    args = parser.parse_args(argv)
    try:
        build(discard=args.discard)
    except Refused as refusal:
        print(f"build-python: {refusal}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
