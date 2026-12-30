"""Build-output contract: inputs and foreign files survive, stale copies are not tested."""
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import zipfile
from pathlib import Path
from subprocess import CalledProcessError
from types import SimpleNamespace

import pytest
from conftest import windows_cannot_construct

import bantamkit

REPO = Path(__file__).resolve().parents[2]
SCRIPT = "tools/crabpot/build-python.py"


def load(root: Path):
    spec = importlib.util.spec_from_file_location("build_python", root / SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


builder = load(REPO)


def compile_stub(args, **kwargs):
    generated = Path(args[-1])
    generated.mkdir(exist_ok=True)
    (generated / "example.py").write_text("# generated\n", encoding="utf-8")


def stubbed(root: Path, compile=compile_stub):
    module = load(root)
    module.subprocess = SimpleNamespace(run=compile)
    return module


def put(path: Path, text: str = "mine\n") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def checkout(root: Path) -> Path:
    """The smallest tree the build script builds, with its own copy of the script."""
    (root / SCRIPT).parent.mkdir(parents=True)
    shutil.copy(REPO / SCRIPT, root / SCRIPT)
    package = root / "tools/python-package/src/bantamkit"
    put(package / "__init__.py", '__version__ = "0.0.0"\n')
    put(package / "_generated/__init__.py", "")
    shutil.copy(REPO / "tools/python-package/hatch_build.py", root / "tools/python-package")
    put(root / "tests/python/test_example.py", "def test_example():\n    pass\n")
    put(root / "runtime-ts/package.json", json.dumps({"version": "1.2.3-beta.2"}))
    return root


@pytest.fixture
def tree(tmp_path):
    return checkout(tmp_path / "repo")


def snapshot(folder: Path) -> dict:
    return {p.relative_to(folder).as_posix(): p.read_bytes()
            for p in sorted(folder.rglob("*")) if p.is_file()}


def leftovers(root: Path) -> list[Path]:
    return list(root.glob(".runtime-py-build-*"))


@pytest.mark.parametrize(("npm", "pep"), [
    ("1.2.3", "1.2.3"), ("1.2.3-beta.2", "1.2.3b2"),
    ("1.2.3-alpha.1", "1.2.3a1"), ("1.2.3-rc.3", "1.2.3rc3"),
])
def test_version_mapping(npm, pep):
    assert builder.python_version(npm) == pep


def test_invalid_version_refused():
    with pytest.raises(ValueError):
        builder.python_version("1.2.3-unknown.4")


def test_package_promotion(tree):
    stubbed(tree).build()
    out = tree / "runtime-py"
    before = snapshot(out)

    def fail(args, **kwargs):
        raise CalledProcessError(1, args[0])

    put(tree / "tests/python/test_new.py")
    with pytest.raises(CalledProcessError):
        stubbed(tree, fail).build()
    assert snapshot(out) == before
    stubbed(tree).build()
    assert (out / "tests/test_new.py").exists()
    assert (out / "src/bantamkit/_generated/example.py").exists()
    assert "1.2.3b2" in (out / "src/bantamkit/__init__.py").read_text(encoding="utf-8")
    template = tree / "tools/python-package/src/bantamkit/__init__.py"
    assert "0.0.0" in template.read_text(encoding="utf-8")


@pytest.mark.parametrize("name", [
    ".venv/pyvenv.cfg", "notes.txt", "src/bantamkit/__init__.py", "tests/test_example.py",
    "src/build/mine.py", "src/bantamkit/mine.so", "src/bantamkit/_generated/unknown.abi3.so",
])
def test_a_rebuild_keeps_what_it_did_not_write(tree, name, capsys):
    stubbed(tree).build()
    mine = put(tree / "runtime-py" / name)
    before = snapshot(tree / "runtime-py")
    compiled = []
    build = stubbed(tree, lambda args, **kwargs: compiled.append(args))
    assert build.main([]) == 1
    said = capsys.readouterr().err
    assert f"runtime-py/{name}" in said and "--discard" in said
    assert not compiled and snapshot(tree / "runtime-py") == before
    assert stubbed(tree).main(["--discard"]) == 0
    assert not mine.exists() or mine.read_text(encoding="utf-8") != "mine\n"


def test_the_refusal_names_ten_paths_and_the_count(tree, capsys):
    stubbed(tree).build()
    for number in range(13):
        put(tree / f"runtime-py/extra{number:02}")
    assert stubbed(tree).main([]) == 1
    said = capsys.readouterr().err
    assert "13 path(s)" in said and "extra09" in said and "extra10" not in said


def test_a_folder_without_a_list_is_foreign_unless_it_holds_only_caches(tree, capsys):
    put(tree / "runtime-py/src/bantamkit/__pycache__/a.cpython-312.pyc")
    stubbed(tree).build()
    shutil.rmtree(tree / "runtime-py")
    put(tree / "runtime-py/src/bantamkit/_generated/old.py", "# tracked once\n")
    assert stubbed(tree).main([]) == 1
    said = capsys.readouterr().err
    assert "no list" in said and "_generated/old.py" in said


@windows_cannot_construct(because="a symlink needs a privilege there",
                          unmeasured="links inside runtime-py are not followed")
def test_a_link_is_foreign_and_is_not_followed(tree, tmp_path, capsys):
    stubbed(tree).build()
    outside = put(tmp_path / "outside/keep.txt")
    (tree / "runtime-py/linked").symlink_to(outside.parent, target_is_directory=True)
    assert stubbed(tree).main([]) == 1
    said = capsys.readouterr().err
    assert "runtime-py/linked" in said and "keep.txt" not in said
    assert stubbed(tree).main(["--discard"]) == 0
    assert outside.read_text(encoding="utf-8") == "mine\n"


def test_a_file_added_while_compiling_survives(tree):
    stubbed(tree).build()

    def meanwhile(args, **kwargs):
        compile_stub(args)
        put(tree / "runtime-py/notes.txt")

    assert stubbed(tree, meanwhile).main([]) == 1
    assert (tree / "runtime-py/notes.txt").exists() and not leftovers(tree)


def test_the_list_is_in_no_sdist_and_no_wheel(tree, tmp_path):
    from hatchling.builders.sdist import SdistBuilder
    from hatchling.builders.wheel import WheelBuilder

    shutil.rmtree(tree / "tools/python-package")
    shutil.copytree(REPO / "tools/python-package", tree / "tools/python-package",
                    ignore=shutil.ignore_patterns(*builder.COPY_IGNORE))
    put(tree / "assets/a.txt")
    stubbed(tree).build()
    assert (tree / "runtime-py" / builder.LIST).is_file()
    out = str(tmp_path / "dist")
    [sdist] = SdistBuilder(str(tree / "runtime-py")).build(directory=out, versions=["standard"])
    [wheel] = WheelBuilder(str(tree / "runtime-py")).build(directory=out, versions=["standard"])
    with tarfile.open(sdist) as archive:
        members = archive.getnames()
    with zipfile.ZipFile(wheel) as archive:
        members += archive.namelist()
    assert any(m.endswith("_generated/example.py") for m in members)
    assert not [m for m in members if "build-list" in m or "/tests/" in m]


BROKEN = {
    "list": "def f(s):\n def row(p):\n  return [g(s, lambda c: c + n) for n in p]\n return row",
    "set": "def f(s):\n def row(p):\n  return {g(s, lambda c: c + n) for n in p}\n return row",
    "dict": "def f(s):\n def row(p):\n  return {n: g(s, lambda c: c) for n in p}\n return row",
    "filter": "def f(s):\n def row(p):\n  return [n for n in p if g(s, lambda c: c)]\n return row",
    "in a lambda": "def f(s):\n\n return h(lambda i: any(g(s, lambda c: c + n) for n in i))",
    "method": "class K:\n def f(self):\n  return lambda p: [g(n, lambda c: c) for n in p]",
}
SOUND = {
    "one function deep": "def f(p):\n return [g(n, lambda c: c + n) for n in p]",
    "no lambda": "def f(s):\n def row(p):\n  return [n + s for n in p]\n return row",
    "plain generator in a lambda": "def f(s):\n return h(lambda i: any(n == i for n in s))",
    "loop": "def f(s):\n def row(p):\n  for n in p:\n   g(lambda c: c + n)\n return row",
    "lambda around it": "def f(s):\n def row(p):\n  return h(lambda _: None, p)\n return row",
}


def writes(name: str, text: str):
    def compile(args, **kwargs):
        compile_stub(args)
        put(Path(args[-1]) / name, text + "\n")
    return compile


@pytest.mark.parametrize("shape", BROKEN)
def test_a_shape_that_mypyc_breaks_stops_the_build(tree, shape, capsys):
    stubbed(tree).build()
    before = snapshot(tree / "runtime-py")
    assert stubbed(tree, writes("bad.py", BROKEN[shape])).main([]) == 1
    said = capsys.readouterr().err
    assert "_generated/bad.py:3" in said and "mypyc" in said
    assert snapshot(tree / "runtime-py") == before and not leftovers(tree)


@pytest.mark.parametrize("shape", SOUND)
def test_a_shape_that_mypyc_compiles_right_does_not(tree, shape):
    assert stubbed(tree, writes("good.py", SOUND[shape])).main([]) == 0


@pytest.mark.parametrize("name", ["_crabpot_adapters.py", "workflow/next.py"])
def test_a_module_that_is_not_compiled_may_hold_the_shape(tree, name):
    assert stubbed(tree, writes(name, BROKEN["list"])).main([]) == 0


def test_the_check_reads_the_modules_that_the_wheel_compiles():
    spec = importlib.util.spec_from_file_location(
        "hatch_build_for_shapes", REPO / "tools/python-package/hatch_build.py")
    hook = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(hook)
    assert builder.not_compiled(Path(hook.__file__)) == set(hook.NOT_COMPILED)


def test_rebuilds_over_its_own_build_need_no_flag(tree):
    """CI, the compiled gate and publish: caches and compiled extensions are build output."""
    stubbed(tree).build()
    out = tree / "runtime-py"
    for name in (
        "tests/__pycache__/t.pyc", ".pytest_cache/v", ".ruff_cache/x", ".mypy_cache/x",
        "src/bantamkit.egg-info/PKG-INFO", "dist/a.whl", "build/lib/a", "src/bantamkit/a.pyc",
        "src/bantamkit/_generated/example.cpython-312-darwin.so",
        "src/0123abcdef__mypyc.cpython-312-darwin.so", ".DS_Store", "src/.DS_Store",
    ):
        put(out / name)
    assert stubbed(tree).main([]) == 0
    assert not list(out.rglob("*.so"))


def run_pytest(root: Path, target: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "PYTHONPATH": str(Path(bantamkit.__file__).resolve().parents[1])}
    return subprocess.run(
        [sys.executable, "-m", "pytest", target, "-q", "-p", "no:cacheprovider"],
        cwd=root, env=env, capture_output=True, text=True, encoding="utf-8", check=False,
    )


@pytest.mark.parametrize(("name", "how"), [
    ("tests/python/test_example.py", "changed tests/test_example.py"),
    ("tools/python-package/src/bantamkit/__init__.py", "changed src/bantamkit/__init__.py"),
    ("tools/python-package/README.md", "missing README.md"),
    ("tests/python/test_more.py", "missing tests/test_more.py"),
    ("runtime-py/tests/test_more.py", "extra tests/test_more.py"),
    ("runtime-py/src/bantamkit/more.py", "extra src/bantamkit/more.py"),
    ("-tests/python/test_gone.py", "extra tests/test_gone.py"),
])
def test_pytest_refuses_a_stale_copy(tree, name, how):
    shutil.copy(REPO / "tests/python/conftest.py", tree / "tests/python/conftest.py")
    put(tree / "tests/python/test_gone.py", "def test_gone():\n    pass\n")
    stubbed(tree).build()
    put(tree / "runtime-py/src/bantamkit/_generated/example.cpython-312-darwin.so")
    put(tree / "runtime-py/src/0123abcdef__mypyc.cpython-312-darwin.so")
    fresh = run_pytest(tree, "runtime-py/tests")
    assert fresh.returncode == 0, fresh.stdout + fresh.stderr
    if name.startswith("-"):
        (tree / name[1:]).unlink()
    elif name.endswith("__init__.py"):
        put(tree / name, '__version__ = "0.0.0"\n# edited\n')
    else:
        put(tree / name, "def test_edited():\n    pass\n")
    after = run_pytest(tree, "runtime-py/tests")
    said = after.stdout + after.stderr
    assert after.returncode == 4 and how in said, said
    assert "python3 tools/crabpot/build-python.py" in said and "passed" not in said
    source = run_pytest(tree, "tests/python")
    assert source.returncode == 0, source.stdout + source.stderr


CHILD = """
import importlib.util, os, shutil, signal, sys, time
from pathlib import Path
from types import SimpleNamespace

root, mode = Path(sys.argv[1]), sys.argv[2]
spec = importlib.util.spec_from_file_location("b", root / "tools/crabpot/build-python.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)
count = 0

def step():
    global count
    count += 1
    if mode == str(count):
        os.kill(os.getpid(), signal.SIGKILL)

def around(function):
    def call(*args, **kwargs):
        step()
        result = function(*args, **kwargs)
        step()
        return result
    return call

def compile_stub(args, **kwargs):
    generated = Path(args[-1])
    generated.mkdir(exist_ok=True)
    (generated / "example.py").write_text("# generated\\n", encoding="utf-8")
    if mode == "wait":
        (root / "compiling").touch()
        while not (root / "go").exists():
            time.sleep(0.01)

if mode.isdigit():
    os.rename, shutil.copytree = around(os.rename), around(shutil.copytree)
    shutil.rmtree, build.write_list = around(shutil.rmtree), around(build.write_list)
    compile_stub = around(compile_stub)
build.subprocess = SimpleNamespace(run=compile_stub)
raise SystemExit(build.main([]))
"""
NEEDS_KILL = windows_cannot_construct(
    because="there is no SIGKILL and no flock there",
    unmeasured="a killed or a second build leaves runtime-py whole",
)


def child(root: Path, mode: str) -> subprocess.Popen:
    return subprocess.Popen(
        [sys.executable, "-c", CHILD, str(root), mode],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
    )


@NEEDS_KILL
def test_a_build_killed_at_any_step_is_repaired(tmp_path, capsys):
    states = []
    for number in range(1, 200):
        root = checkout(tmp_path / str(number))
        out = root / "runtime-py"
        stubbed(root).build()
        old = snapshot(out)
        put(root / "tests/python/test_example.py", "# new\n")
        process = child(root, str(number))
        process.communicate(timeout=60)
        if process.returncode == 0:
            break
        # platform-checked: `NEEDS_KILL` above is a skip on Windows, where there is no SIGKILL.
        assert process.returncode == -signal.SIGKILL
        if out.exists():
            now = snapshot(out)
            assert builder.foreign(out) == [] and now.keys() == old.keys()
            states.append("old" if now == old else "new")
        else:
            assert any((p / "previous").is_dir() for p in leftovers(root))
            states.append("moved")
        capsys.readouterr()
        assert stubbed(root).main([]) == 0
        assert ("Repaired" in capsys.readouterr().out) == (states[-1] == "moved")
        assert not leftovers(root)
        assert (out / "tests/test_example.py").read_text(encoding="utf-8") == "# new\n"
    else:
        pytest.fail("the build never ran to its end")
    assert {"old", "moved", "new"} <= set(states)


@NEEDS_KILL
def test_of_two_builds_at_once_one_wins(tree):
    stubbed(tree).build()
    first = child(tree, "wait")
    try:
        deadline = time.monotonic() + 30
        while not (tree / "compiling").exists():
            assert first.poll() is None and time.monotonic() < deadline
            time.sleep(0.01)
        second = child(tree, "run")
        _, said = second.communicate(timeout=60)
        assert second.returncode == 1 and "another build" in said
        (tree / "go").touch()
        _, said = first.communicate(timeout=60)
        assert first.returncode == 0, said
    finally:
        first.kill()
    assert builder.foreign(tree / "runtime-py") == [] and not leftovers(tree)


def test_the_documents_say_what_a_git_install_and_a_rebuild_do():
    changelog = (REPO / "CHANGELOG.md").read_text(encoding="utf-8")
    section = changelog.split("## [1.1.0]", 1)[1].split("## [1.0.0]", 1)[0]
    install = (REPO / "docs/install.md").read_text(encoding="utf-8")
    for text in (section, install):
        assert "(`#subdirectory=runtime-py`) works up to `v1.0.0` only" in " ".join(text.split())
    assert "build-python.py --discard" in (REPO / "docs/porting.md").read_text(encoding="utf-8")
