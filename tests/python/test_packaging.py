"""RB-P85. The asset pack is asserted in the BUILT ARTIFACT, never in the source tree.

`docs/install.md` documents `bantamkit/assets/` inside the installed package as a
resolution step for `assets_root()`, so the pack is part of what this project
publishes. Before RB-P85 the wheel target force-included the literal path `../assets`,
which is outside the sdist root, and the two halves of a build disagreed:

  * `build_sdist` SUCCEEDED and dropped the pack silently — the published tarball's
    only `assets` entry was `src/bantamkit/assets.py`, the module that reads the pack;
  * `build_wheel` from that unpacked sdist then died on `Forced include not found`.

Only a wheel built in place from a full checkout ever worked — which is exactly what CI
(`pip install -e`) and the documented `git+https` install do, so nothing ever saw it.

That is why every assertion here reads a real `.tar.gz` or `.whl`. Asserting that
`<repo>/assets/` exists on disk would have passed on the day the defect was introduced
and every day after; it is not a bar, it is a restatement of the checkout.

The property, both halves:

  * an artifact this project publishes contains the asset pack, and
  * a build that CANNOT include the pack fails, rather than succeeding short.

Both are exercised below, the second by building a tree with the pack removed. The two
symptoms above are kept as two separate nodes, each failing on its own assertion rather
than through a shared fixture, so a regression says which half broke.

Cost and opt-in: none, these nodes run unconditionally — a node that never runs is
decoration. The builds are in-process `hatchling` calls in a subprocess: no network, no
pip, no build isolation, and the module lands in about a second. The one thing that
could make them skip silently is `hatchling` being absent, since pip installs a build
backend into an isolated env and never into the target env; so `hatchling` is declared
in the `dev` extra CI installs (`pip install -e "runtime-py[dev,mcp]"`) and imported
here without a guard. A missing backend is a loud error, not a quiet skip.
"""

from __future__ import annotations

import configparser
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path

import hatchling  # noqa: F401  # loud if the backend is missing; see module docstring
import pytest
from conftest import checkout_only

PROJECT = Path(__file__).resolve().parents[1]  # runtime-py/
REPO = PROJECT.parent
SOURCE_PACK = REPO / "assets"

# Where the pack must land inside each artifact. Kept as literals rather than imported
# from hatch_build.py: this file is the independent statement of the contract, and a
# hook that renamed its own destination must redden here, not agree with itself.
WHEEL_PACK_PREFIX = "bantamkit/assets/"
SDIST_VENDOR_DIR = "_assets"


@dataclass
class Build:
    returncode: int
    stderr: str
    artifact: Path | None


def _build(cwd: Path, target: str, outdir: Path) -> Build:
    """Drive the PEP 517 backend in `cwd`. Never raises: failure is data, not an error.

    A build failure is one of the two symptoms under test, so it has to reach an
    assertion in a named node rather than blow up a fixture.
    """
    outdir.mkdir(parents=True, exist_ok=True)
    code = f"import hatchling.build as b; print(b.build_{target}({str(outdir)!r}))"
    # The DEFAULT build, always: an inherited BANTAMKIT_MYPYC=1 would turn every wheel here
    # into a compiled one (#316 G4), which is the release pipeline's to build, not this bar's.
    env = {k: v for k, v in os.environ.items() if k != "BANTAMKIT_MYPYC"}
    proc = subprocess.run(
        [sys.executable, "-c", code], cwd=cwd, capture_output=True, text=True, check=False,
        encoding="utf-8", env=env,
    )
    if proc.returncode != 0:
        return Build(proc.returncode, proc.stderr, None)
    return Build(0, proc.stderr, outdir / proc.stdout.strip().splitlines()[-1])


def _source_pack_files() -> set[str]:
    return {
        p.relative_to(SOURCE_PACK).as_posix() for p in SOURCE_PACK.rglob("*") if p.is_file()
    }


def _missing(shipped: set[str], expected: set[str]) -> str:
    gap = sorted(expected - shipped)
    return f"{len(gap)} of {len(expected)} asset files missing, e.g. {gap[:3]}"


@pytest.fixture(scope="module")
def sdist(tmp_path_factory):
    """An sdist built from the checkout, plus its member list and unpacked root."""
    out = tmp_path_factory.mktemp("rbp85")
    built = _build(PROJECT, "sdist", out / "sdist")
    assert built.returncode == 0, f"build_sdist failed:\n{built.stderr}"
    extracted = out / "unpacked"
    with tarfile.open(built.artifact) as tf:
        names = tf.getnames()
        tf.extractall(extracted, filter="data")
    root = extracted / sorted(names)[0].split("/")[0]
    return {"names": names, "root": root, "out": out}


@pytest.fixture(scope="module")
def wheel_from_sdist(sdist):
    """A wheel built from the UNPACKED SDIST, which is the path the defect broke.

    Deliberately not built from the checkout: a checkout-built wheel is the one path
    RB-P85 never touched, so building one proves nothing. The sdist is what a publish
    uploads and what a consumer builds from.
    """
    return _build(sdist["root"], "wheel", sdist["out"] / "wheel")


def test_source_pack_is_not_empty():
    """Guards every comparison below from passing vacuously on an empty expected set."""
    assert _source_pack_files(), f"no asset pack in the checkout at {SOURCE_PACK}"


def test_sdist_carries_the_whole_asset_pack(sdist):
    """Symptom one: the sdist BUILT, and shipped none of the pack."""
    prefix = f"{sdist['root'].name}/{SDIST_VENDOR_DIR}/"
    shipped = {n[len(prefix) :] for n in sdist["names"] if n.startswith(prefix)}
    expected = _source_pack_files()
    assert shipped >= expected, f"sdist is short of the asset pack: {_missing(shipped, expected)}"


def test_checkout_only_skips_do_not_fire_in_a_checkout():
    """J90-P8F: `checkout_only` skips only from an installed wheel. Where the package imported is
    this tree's own `runtime-py/src/bantamkit` (a real directory, not a link into an install),
    the condition must be False, or the 11 marked nodes would be deleted tests in disguise."""
    from conftest import RUNS_FROM_AN_INSTALL

    import bantamkit

    src = Path(__file__).resolve().parents[1] / "src" / "bantamkit"
    imported = Path(bantamkit.__file__).resolve().parent
    if not src.is_symlink() and imported == src.resolve():
        assert RUNS_FROM_AN_INSTALL is False
    else:
        assert RUNS_FROM_AN_INSTALL is any(imported.parent.glob("bantamkit-*.dist-info"))


_CHECKOUT_ONLY = checkout_only(
    because=(
        "this node builds an sdist and a wheel from the checkout, which an installed package "
        "(assets inside it) cannot be built from"
    ),
)


@_CHECKOUT_ONLY
def test_wheel_builds_from_the_unpacked_sdist(wheel_from_sdist):
    """Symptom two: `build_wheel` from the unpacked sdist could not run at all."""
    assert wheel_from_sdist.returncode == 0, (
        "build_wheel from the unpacked sdist failed:\n"
        + "\n".join(wheel_from_sdist.stderr.strip().splitlines()[-3:])
    )


@_CHECKOUT_ONLY
def test_wheel_from_sdist_carries_the_whole_asset_pack(wheel_from_sdist):
    """The path asserted is what `assets_root()` looks for at `__file__.parent/assets`,
    i.e. what `docs/install.md` promises as resolution step 2."""
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        names = zf.namelist()
    shipped = {n[len(WHEEL_PACK_PREFIX) :] for n in names if n.startswith(WHEEL_PACK_PREFIX)}
    expected = _source_pack_files()
    assert shipped >= expected, f"wheel is short of the asset pack: {_missing(shipped, expected)}"
    # `bantamkit/assets/` sits beside `bantamkit/assets.py` by design: a regular module
    # wins over a namespace-package portion in CPython's FileFinder, so
    # `import bantamkit.assets` still resolves to the module. Pinned because losing the
    # module while keeping the directory leaves `load_tool` unimportable with the pack
    # sitting right there.
    assert "bantamkit/assets.py" in names


# U9. The licence declaration, asserted where it is READ rather than where it is
# written. `runtime-ts/package.json` declared `"license": "MIT"` against a LICENSE file
# that did not exist and a `pyproject.toml` that declared nothing; the repository root
# now carries the text and `pyproject.toml` carries the SPDX expression. Asserting the
# line in `pyproject.toml` would restate the checkout — the same mistake the module
# docstring above is about. So both nodes read a real artifact's metadata, which is the
# only place a consumer or an index ever looks. See the comment on `license` in
# `runtime-py/pyproject.toml` for why the spelling is the expression and not the old
# free-text table, and why there is no `license-files`.
LICENSE_FIELD = "License-Expression: MIT"


@_CHECKOUT_ONLY
def test_the_wheel_metadata_declares_the_licence(wheel_from_sdist):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        name = next(n for n in zf.namelist() if n.endswith(".dist-info/METADATA"))
        metadata = zf.read(name).decode("utf-8")
    assert LICENSE_FIELD in metadata.splitlines(), (
        "the wheel's METADATA does not declare the licence; its License lines are "
        f"{[ln for ln in metadata.splitlines() if ln.startswith('License')]}"
    )


def test_the_sdist_metadata_declares_the_licence(sdist):
    """The sdist half. An index reads PKG-INFO, not the wheel, when only an sdist is up."""
    pkg_info = (sdist["root"] / "PKG-INFO").read_text(encoding="utf-8")
    assert LICENSE_FIELD in pkg_info.splitlines(), (
        "the sdist's PKG-INFO does not declare the licence; its License lines are "
        f"{[ln for ln in pkg_info.splitlines() if ln.startswith('License')]}"
    )


# J98-X: the two modules copied from CPython 3.12.13 travel with the PSF licence text, named in
# the metadata (`License-File:`) and present where an installer puts it (`dist-info/licenses/`).
NOTICE = "THIRD_PARTY_NOTICES.txt"
VENDORED = ("bantamkit/_argparse312.py", "bantamkit/_htmlparser312.py")


def _says_psf(text: str) -> None:
    assert "PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2" in text
    for name in VENDORED:
        assert name in text, name


@_CHECKOUT_ONLY
def test_the_wheel_carries_the_psf_licence_for_the_vendored_cpython_files(wheel_from_sdist):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        names = zf.namelist()
        meta = next(n for n in names if n.endswith(".dist-info/METADATA"))
        assert f"License-File: {NOTICE}" in zf.read(meta).decode("utf-8").splitlines()
        notice = next(n for n in names if n.endswith(f".dist-info/licenses/{NOTICE}"))
        _says_psf(zf.read(notice).decode("utf-8"))
        for name in VENDORED:
            assert name in names, name


def test_the_sdist_carries_the_psf_licence_for_the_vendored_cpython_files(sdist):
    pkg_info = (sdist["root"] / "PKG-INFO").read_text(encoding="utf-8")
    assert f"License-File: {NOTICE}" in pkg_info.splitlines()
    _says_psf((sdist["root"] / NOTICE).read_text(encoding="utf-8"))


# #375: the sub-folders of `_generated/` that are compiled from other packages travel with those
# packages' licence texts. `workflow/` is compiled from bantamkit's own `runtime-ts/src/workflow`.
_OWN_FOLDERS = {"workflow"}


def _foreign_packages(names: list[str], prefix: str) -> set[str]:
    rest = [n[len(prefix) :] for n in names if n.startswith(prefix)]
    return {n.split("/")[0] for n in rest if "/" in n} - _OWN_FOLDERS - {"__pycache__"}


def _without_its_licence(packages: set[str], notice: str) -> list[str]:
    """The packages whose section of `notice` lacks the pinned commit or the MIT text."""
    pinned = json.loads((REPO / "tools" / "crabpot" / "pin.json").read_text(encoding="utf-8"))
    sections = {}
    for section in notice.split("\n" + "-" * 92 + "\n"):
        sections[section.strip().split("\n")[0]] = section
    missing = []
    for name in sorted(packages):
        section = sections.get(f"bantamkit/_generated/{name}/", "")
        rev = pinned["packages"].get(name.replace("_", "-"), {}).get("rev")
        wanted = (rev, "Permission is hereby granted", 'THE SOFTWARE IS PROVIDED "AS IS"')
        if rev is None or not all(part in section for part in wanted):
            missing.append(name)
    return missing


@_CHECKOUT_ONLY
def test_the_wheel_carries_the_licence_of_each_compiled_package(wheel_from_sdist):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        names = zf.namelist()
        notice = next(n for n in names if n.endswith(f".dist-info/licenses/{NOTICE}"))
        packages = _foreign_packages(names, "bantamkit/_generated/")
        assert packages, "no compiled package in the wheel: the check would pass on nothing"
        assert _without_its_licence(packages, zf.read(notice).decode("utf-8")) == []


def test_the_sdist_carries_the_licence_of_each_compiled_package(sdist):
    prefix = f"{sdist['root'].name}/src/bantamkit/_generated/"
    packages = _foreign_packages(sdist["names"], prefix)
    assert packages
    notice = (sdist["root"] / NOTICE).read_text(encoding="utf-8")
    assert _without_its_licence(packages, notice) == []


@_CHECKOUT_ONLY
def test_the_sdist_and_the_wheel_pass_the_release_check(sdist, wheel_from_sdist):
    """#317: `check-artifact.py`, which `publish.sh` runs on what it uploads, on every test run:
    each member has its place and its tracked source, no secret, no local path, the declared
    dependencies, and a size within `tools/release/limits.toml`."""
    [tarball] = (sdist["out"] / "sdist").glob("*.tar.gz")
    script = PROJECT.parent / "tools" / "release" / "check-artifact.py"
    done = subprocess.run(
        [sys.executable, str(script), str(tarball), str(wheel_from_sdist.artifact)],
        capture_output=True, text=True, encoding="utf-8", check=False,
    )
    assert done.returncode == 0, f"{done.stdout}{done.stderr}"


def test_a_compiled_package_without_its_licence_text_is_named():
    notice = (PROJECT / NOTICE).read_text(encoding="utf-8")
    assert _without_its_licence({"exsorted", "left_pad"}, notice) == ["left_pad"]
    head = "bantamkit/_generated/exsorted/"
    before, _, after = notice.partition(head)
    emptied = before + head + "\n" + "-" * 92 + "\n" + after
    assert _without_its_licence({"exsorted", "ex_flow"}, emptied) == ["exsorted"]


def test_a_build_without_the_pack_fails_rather_than_shipping_short(tmp_path):
    """The other half of the property, and the half the old mechanism got wrong.

    Its whole failure mode was succeeding quietly. A tree where the pack cannot be
    located must produce no artifact at all.
    """
    stripped = tmp_path / "runtime-py"
    (stripped / "src" / "bantamkit").mkdir(parents=True)
    # README.md is here because `pyproject.toml` declares it as the long description:
    # without it the build fails on the MISSING README and never reaches the pack, so
    # the assertions below would pass on a build that failed for the wrong reason. The
    # pack must be the only thing this tree is short of.
    for name in ("pyproject.toml", "hatch_build.py", "README.md"):
        (stripped / name).write_bytes((PROJECT / name).read_bytes())
    (stripped / "src" / "bantamkit" / "__init__.py").write_bytes(
        (PROJECT / "src" / "bantamkit" / "__init__.py").read_bytes()
    )
    # Neither `_assets/` beside pyproject.toml nor `../assets` above it.
    assert not (stripped / SDIST_VENDOR_DIR).exists()
    assert not (tmp_path / "assets").exists()

    built = _build(stripped, "sdist", tmp_path / "out")
    assert built.returncode != 0, "a build with no asset pack must fail, not succeed short"
    assert "asset pack not found" in built.stderr
    assert not list((tmp_path / "out").glob("*.tar.gz")), "failed build left an artifact"


# #316 G4 (J90-P8). The compile switch in hatch_build.py. The compiled build itself is built,
# installed and run by tools/release/build-wheels.sh and smoke-wheel.sh (it needs mypy and
# 40 s per interpreter); what is pinned here is that the DEFAULT stays the pure wheel and
# that a mistyped switch is a refusal, not a quiet pure build.


def _hatch_build_module():
    spec = importlib.util.spec_from_file_location("_bk_hatch_build", PROJECT / "hatch_build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@_CHECKOUT_ONLY
def test_the_default_wheel_is_the_pure_wheel(wheel_from_sdist):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    assert wheel_from_sdist.artifact.name.endswith("-py3-none-any.whl")
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        name = next(n for n in zf.namelist() if n.endswith(".dist-info/WHEEL"))
        wheel = zf.read(name).decode("utf-8").splitlines()
    assert "Root-Is-Purelib: true" in wheel
    assert "Tag: py3-none-any" in wheel


@pytest.mark.parametrize(
    ("value", "compiles"), [(None, False), ("", False), ("0", False), ("1", True)]
)
def test_the_compile_switch_reads_one_and_only_one_value(monkeypatch, value, compiles):
    hb = _hatch_build_module()
    if value is None:
        monkeypatch.delenv("BANTAMKIT_MYPYC", raising=False)
    else:
        monkeypatch.setenv("BANTAMKIT_MYPYC", value)
    assert hb.compile_enabled() is compiles


@pytest.mark.parametrize("value", ["true", "yes", "2", " 1"])
def test_a_mistyped_compile_switch_is_refused(monkeypatch, value):
    hb = _hatch_build_module()
    monkeypatch.setenv("BANTAMKIT_MYPYC", value)
    with pytest.raises(ValueError, match="BANTAMKIT_MYPYC must be 1"):
        hb.compile_enabled()


def _flat_modules_of_the_compile_list() -> set[str]:
    """The modules `tools/crabpot/modules.json` has crabpot write directly into `_generated/`."""
    listed = json.loads((REPO / "tools" / "crabpot" / "modules.json").read_text(encoding="utf-8"))
    return {
        Path(source).stem.replace("-", "_").lower()
        for call in listed["calls"]
        if "packages" not in call
        for source in call["sources"]
    }


def test_the_compile_set_is_every_flat_module_of_the_compile_list():
    hb = _hatch_build_module()
    paths = hb.compile_set(PROJECT / "src")
    stems = _flat_modules_of_the_compile_list()
    assert paths == sorted(f"bantamkit/_generated/{s}.py" for s in stems)
    assert not [s for s in stems if "runtime" in s], "the runtime is a package, never a file here"


def test_the_table_of_what_is_not_compiled_names_every_sub_folder():
    hb = _hatch_build_module()
    generated = PROJECT / "src" / "bantamkit" / "_generated"
    folders = {f"{p.name}/" for p in generated.iterdir() if p.is_dir() and p.name != "__pycache__"}
    assert {name for name in hb.NOT_COMPILED if name.endswith("/")} == folders
    assert all(hb.NOT_COMPILED.values()), "every row says why"
    # The compiled gate is copied out of the checkout to run, so it keeps the module names itself.
    spec = importlib.util.spec_from_file_location(
        "_bk_compiled_gate", REPO / "tools" / "release" / "compiled_gate.py"
    )
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    assert set(gate.NOT_COMPILED) == {n for n in hb.NOT_COMPILED if not n.endswith("/")}


def _pinned_requirement() -> str:
    """`crabpot-runtime==X`, from the pin: the version is written in no test."""
    pin = json.loads((REPO / "tools" / "crabpot" / "pin.json").read_text(encoding="utf-8"))
    return f"crabpot-runtime=={pin['version']}"


@pytest.mark.parametrize(("value", "compiles"), [("0", False), ("1", True)])
def test_only_the_compiled_build_requires_the_runtime(monkeypatch, value, compiles):
    """mypy must see the runtime's classes while it compiles; the pure build never loads them."""
    hb = _hatch_build_module()
    monkeypatch.setenv("BANTAMKIT_MYPYC", value)
    hook = object.__new__(hb.AssetPackBuildHook)
    monkeypatch.setattr(hb.AssetPackBuildHook, "target_name", "wheel")
    monkeypatch.setattr(hb.AssetPackBuildHook, "root", str(PROJECT))
    assert (_pinned_requirement() in hook.dependencies()) is compiles
    assert bool(hook.dependencies()) is compiles


# F-HP2-1: mypy that cannot see the runtime compiles every class without its base and says
# nothing. A stand-in for mypy gives each verdict, so no compiler is needed here.
@pytest.mark.parametrize(
    ("installed", "mypy_exit", "refused"),
    [(None, 0, False), ("0.0.1", 0, True), (None, 1, True)],
    ids=["seen", "another-version", "hidden-from-mypy"],
)
def test_the_compile_is_refused_unless_mypy_sees_the_pinned_runtime(
    tmp_path, monkeypatch, installed, mypy_exit, refused
):
    hb = _hatch_build_module()
    requirement = _pinned_requirement()
    pinned = requirement.partition("==")[2]
    monkeypatch.setattr(hb, "installed_version", lambda name: installed or pinned)
    asked = tmp_path / "asked.json"
    (tmp_path / "mypy.py").write_text(
        "import json, pathlib, sys\n"
        "ini = pathlib.Path(sys.argv[sys.argv.index('--config-file') + 1])\n"
        "said = [sys.argv[-1], ini.read_text(encoding='utf-8')]\n"
        f"pathlib.Path({str(asked)!r}).write_text(json.dumps(said), encoding='utf-8')\n"
        f"print('import-not-found'); sys.exit({mypy_exit})\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    if refused:
        with pytest.raises(RuntimeError, match=f"refusing to compile.*{requirement}"):
            hb.require_runtime(requirement)
    else:
        hb.require_runtime(requirement)
    question, ini = json.loads(asked.read_text(encoding="utf-8"))
    assert question.startswith("from crabpot_runtime import _JsObject\nclass ")
    config = configparser.ConfigParser()
    config.read_string(ini)
    # The compile runs with the same text, so a missing runtime is an error there too.
    assert config["mypy"]["ignore_missing_imports"] == "True"
    # And so is a runtime whose classes are `Any`, which a stub can make of them (J105-S2D m2).
    assert config["mypy"]["disallow_subclassing_any"] == "True"
    assert config["mypy-crabpot_runtime.*"]["ignore_missing_imports"] == "False"


def test_the_compile_starts_only_after_the_runtime_check(monkeypatch):
    hb = _hatch_build_module()
    monkeypatch.setenv("BANTAMKIT_MYPYC", "1")
    monkeypatch.setattr(hb.AssetPackBuildHook, "target_name", "wheel")
    monkeypatch.setattr(hb.AssetPackBuildHook, "root", str(PROJECT))

    def refuse(requirement):
        raise RuntimeError(f"no {requirement}")

    monkeypatch.setattr(hb, "require_runtime", refuse)
    monkeypatch.setattr(hb, "compile_into", lambda *_: pytest.fail("compiled without the runtime"))
    hook = object.__new__(hb.AssetPackBuildHook)
    with pytest.raises(RuntimeError, match=_pinned_requirement()):
        hook.initialize("standard", {"force_include": {}})


# #375, item 3 of J105-S2A: what both artifacts say and hold about crabpot.
def _holds_the_generated_modules(names: list[str], prefix: str) -> None:
    generated = PROJECT / "src" / "bantamkit" / "_generated"
    expected = {
        p.relative_to(generated).as_posix()
        for p in generated.rglob("*")
        if p.suffix in (".py", ".json") and "__pycache__" not in p.parts
    }
    sidecars = [n for n in expected if n.endswith(".crabpot-src.json")]
    assert sidecars
    assert not [n for n in sidecars if n.replace(".crabpot-src.json", ".py") not in expected]
    shipped = {n[len(prefix) :] for n in names if n.startswith(prefix)} - {""}
    assert shipped == expected
    # The compiler, its host crate and the runtime are other projects' files.
    foreign = [
        n for n in names
        if n.endswith((".rs", "Cargo.toml", "Cargo.lock", "crabpot.toml"))
        or {"crabpot", "crabpot-bantamkit", "crabpot_runtime", "ts2py"} & set(n.split("/"))
    ]
    assert not foreign, foreign[:5]


def _requires_the_pinned_runtime(metadata: str) -> None:
    found = [ln for ln in metadata.splitlines() if ln.startswith("Requires-Dist: crabpot")]
    assert found == [f"Requires-Dist: {_pinned_requirement()}"]


@_CHECKOUT_ONLY
def test_the_wheel_holds_the_sidecars_and_requires_the_runtime(wheel_from_sdist):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    with zipfile.ZipFile(wheel_from_sdist.artifact) as zf:
        names = zf.namelist()
        meta = next(n for n in names if n.endswith(".dist-info/METADATA"))
        _requires_the_pinned_runtime(zf.read(meta).decode("utf-8"))
    _holds_the_generated_modules(names, "bantamkit/_generated/")


def test_the_sdist_holds_the_sidecars_and_requires_the_runtime(sdist):
    _requires_the_pinned_runtime((sdist["root"] / "PKG-INFO").read_text(encoding="utf-8"))
    prefix = f"{sdist['root'].name}/src/bantamkit/_generated/"
    _holds_the_generated_modules(sdist["names"], prefix)


_IMPORT_ALL = """
import importlib, sys, zipfile
wheel, root = sys.argv[1:3]
with zipfile.ZipFile(wheel) as zf:
    zf.extractall(root)
    names = [n[:-3] for n in zf.namelist() if n.startswith("bantamkit/") and n.endswith(".py")]
names = [n.replace("/", ".").removesuffix(".__init__") for n in names if "/assets/" not in n]
names = sorted(n for n in names if not n.endswith(".__main__"))
sys.path.insert(0, root)
failed = []
for name in names:
    try:
        module = importlib.import_module(name)
    except Exception as error:
        failed.append(f"{name}: {type(error).__name__}: {error}")
    else:
        if not module.__file__.startswith(root):
            failed.append(f"{name}: loaded from {module.__file__}")
print(len(names), sum(n.count(".") > 2 for n in names))
print("\\n".join(failed))
"""


@_CHECKOUT_ONLY
def test_every_module_of_the_wheel_imports(wheel_from_sdist, tmp_path):
    """From the unpacked wheel alone: a generated sub-package the wheel is short of fails here."""
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    root = str((tmp_path / "site").resolve())
    done = subprocess.run(
        [sys.executable, "-c", _IMPORT_ALL, str(wheel_from_sdist.artifact), root],
        cwd=tmp_path, capture_output=True, text=True, encoding="utf-8", check=False,
        env={k: v for k, v in os.environ.items() if k != "PYTHONPATH"},
    )
    assert done.returncode == 0, done.stderr
    counts, *failed = done.stdout.strip().splitlines()
    assert failed == []
    assert int(counts.split()[1]) > 0, "no module of a sub-package was imported"


# The installed sidecars carry no function text: `name` and `length` of a compiled function are all
# that is read from them.
_FUNCTION_FACES = """
import json, pathlib, sys, zipfile
wheel, root = sys.argv[1:3]
with zipfile.ZipFile(wheel) as zf:
    zf.extractall(root)
sys.path.insert(0, root)
from crabpot_runtime import _js_get, _js_str
from bantamkit._generated import profile
sidecars = list(pathlib.Path(root, "bantamkit", "_generated").rglob("*.crabpot-src.json"))
read = [json.loads(p.read_text(encoding="utf-8")) for p in sidecars]
texts = [f["text"] for sidecar in read for f in sidecar["functions"]]
function = profile.profile_default
try:
    _js_str(function)
    said = "answered"
except TypeError as error:
    said = str(error)
print(json.dumps({
    "loaded": profile.__file__.startswith(root),
    "sidecars": len(sidecars),
    "functions": len(texts),
    "texts": sum(text is not None for text in texts),
    "name": _js_get(function, "name"),
    "length": _js_get(function, "length"),
    "string": said,
}))
"""


@_CHECKOUT_ONLY
def test_the_installed_sidecars_answer_name_and_length_and_hold_no_text(wheel_from_sdist, tmp_path):
    assert wheel_from_sdist.artifact is not None, "no wheel was built"
    root = str((tmp_path / "site").resolve())
    done = subprocess.run(
        [sys.executable, "-c", _FUNCTION_FACES, str(wheel_from_sdist.artifact), root],
        cwd=tmp_path, capture_output=True, text=True, encoding="utf-8", check=False,
        env={k: v for k, v in os.environ.items() if k != "PYTHONPATH"},
    )
    assert done.returncode == 0, done.stderr
    found = json.loads(done.stdout)
    assert found["loaded"]
    assert found["sidecars"] and found["functions"]
    assert found["texts"] == 0
    assert (found["name"], found["length"]) == ("profileDefault", 2)
    assert found["string"].startswith("crabpot: String() of a function")


# J105-S2D M1: the release needs the pinned runtime on PyPI before it uploads anything. The check
# is read out of publish.sh and run against an index in a folder; no test asks PyPI.
PUBLISH_SH = REPO / "tools" / "release" / "publish.sh"
PIN = {"version": "7.8.9", "runtime_sha256": "a" * 64, "wheel_sha256": "b" * 64}


def _runtime_index(folder: Path, version: str, runtime_sha256: str) -> Path:
    """A one-wheel index of a stand-in `crabpot-runtime`; returns the folder of the wheel."""
    page = folder / "simple" / "crabpot-runtime"
    page.mkdir(parents=True)
    info = f"crabpot_runtime-{version}.dist-info"
    wheel = page / f"crabpot_runtime-{version}-py3-none-any.whl"
    with zipfile.ZipFile(wheel, "w") as zf:
        zf.writestr("crabpot_runtime/__init__.py", f'RUNTIME_SHA256 = "{runtime_sha256}"\n')
        meta = f"Metadata-Version: 2.1\nName: crabpot-runtime\nVersion: {version}\n"
        zf.writestr(f"{info}/METADATA", meta)
        zf.writestr(f"{info}/WHEEL", "Wheel-Version: 1.0\nTag: py3-none-any\n")
        zf.writestr(f"{info}/RECORD", "")
    (page / "index.html").write_text(f'<a href="{wheel.name}">{wheel.name}</a>', encoding="utf-8")
    return page


def _runtime_on_index(
    tmp_path: Path, index: Path, wheel_sha256: str | None = None, **env: str
) -> subprocess.CompletedProcess[str]:
    pin = tmp_path / "pin.json"
    served = [hashlib.sha256(w.read_bytes()).hexdigest() for w in index.rglob("*.whl")]
    wheel = {"wheel_sha256": wheel_sha256 or (served or ["-"])[0]}
    pin.write_text(json.dumps(PIN | wheel), encoding="utf-8")
    program = (
        'body="$(awk \'/^runtime_on_index\\(\\)/ {on=1} on {print} on && /^}/ {exit}\' "$1")"; '
        '[ -n "$body" ] || { echo "no runtime_on_index in $1"; exit 3; }; eval "$body"; shift; '
        'runtime_on_index "$@"'
    )
    asked = [sys.executable, str(pin), index.as_uri(), str(tmp_path / "got")]
    return subprocess.run(
        ["bash", "-c", program, "bash", str(PUBLISH_SH), *asked],
        capture_output=True, text=True, encoding="utf-8", check=False, env={**os.environ, **env},
    )


_NEEDS_BASH = pytest.mark.skipif(sys.platform == "win32", reason="publish.sh runs on macOS")


@_NEEDS_BASH
@pytest.mark.parametrize(
    ("version", "runtime_sha256", "code", "says"),
    [
        ("7.8.9", "a" * 64, 0, "crabpot-runtime==7.8.9"),
        ("7.8.8", "a" * 64, 1, "cannot be downloaded"),
        ("7.8.9", "c" * 64, 1, "c" * 64),
    ],
    ids=["the-pinned-one", "another-version", "another-runtime"],
)
def test_the_release_asks_the_index_for_the_pinned_runtime(
    tmp_path, version, runtime_sha256, code, says
):
    _runtime_index(tmp_path, version, runtime_sha256)
    done = _runtime_on_index(tmp_path, tmp_path / "simple")
    assert (done.returncode, says in done.stdout) == (code, True), done.stdout + done.stderr


@_NEEDS_BASH
def test_a_wheel_of_other_bytes_with_the_right_line_in_it_is_refused(tmp_path):
    _runtime_index(tmp_path, "7.8.9", "a" * 64)
    done = _runtime_on_index(tmp_path, tmp_path / "simple", wheel_sha256="b" * 64)
    assert (done.returncode, "b" * 64 in done.stdout) == (1, True), done.stdout + done.stderr


@_NEEDS_BASH
def test_the_wheelhouse_does_not_answer_for_the_index(tmp_path):
    """CLAUDE.md has the operator set PIP_FIND_LINKS, and a pip.conf can name the wheelhouse too."""
    wheelhouse = _runtime_index(tmp_path / "wheelhouse", "7.8.9", "a" * 64)
    (tmp_path / "simple").mkdir()
    conf = tmp_path / "pip.conf"
    conf.write_text(f"[global]\nfind-links = {wheelhouse}\n", encoding="utf-8")
    local = {"PIP_FIND_LINKS": str(wheelhouse), "PIP_CONFIG_FILE": str(conf)}
    done = _runtime_on_index(tmp_path, tmp_path / "simple", **local)
    assert done.returncode == 1, done.stdout
    assert "cannot be downloaded" in done.stdout


def test_the_release_checks_the_runtime_on_pypi_in_phase_0():
    script = PUBLISH_SH.read_text(encoding="utf-8")
    preflight = script[script.index('phase "phase 0/7') : script.index('phase "phase 1/7')]
    call = 'runtime_on_index "$VENV_PY" "$REPO/tools/crabpot/pin.json" https://pypi.org/simple/ '
    refusal = 'if [ "$PROBLEM_COUNT" -gt 0 ]'
    assert call in preflight[: preflight.index(refusal)]


def test_an_install_without_the_runtime_says_what_to_install(tmp_path):
    """J105-S2D m5. A finder that hides the runtime stands in for an install that lost it."""
    program = (
        "import sys\n"
        "class Hide:\n"
        "    def find_spec(self, name, path=None, target=None):\n"
        "        if name == 'crabpot_runtime':\n"
        "            raise ModuleNotFoundError(f'No module named {name!r}', name=name)\n"
        "sys.meta_path.insert(0, Hide())\n"
        "try:\n"
        "    import bantamkit\n"
        "except ModuleNotFoundError as error:\n"
        "    print(error.name, error)\n"
    )
    done = subprocess.run(
        [sys.executable, "-c", program], cwd=tmp_path, capture_output=True, text=True,
        encoding="utf-8", check=False,
    )
    assert done.stdout.startswith("crabpot_runtime No module named 'crabpot_runtime'"), done.stderr
    assert f'pip install "{_pinned_requirement()}"' in done.stdout
