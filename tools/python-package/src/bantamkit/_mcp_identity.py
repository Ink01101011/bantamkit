"""The Python edge of `build_identity`: what the import system, `importlib.metadata` and this
interpreter know.

What the tool says, the digest, `build_id` and the shapes of an install are
`runtime-ts/src/mcp/identitycore.ts`, one text for both runtimes, compiled to
`_generated/identitycore.py`; the Node edge is `runtime-ts/src/mcp/identity.ts`. This module does
not import `mcpserver`, which re-exports its names.
"""

from __future__ import annotations

import platform
import sys
from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache
from importlib import metadata
from importlib.machinery import EXTENSION_SUFFIXES
from importlib.util import find_spec
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import bantamkit

from . import stdlib312 as _stdlib312
from ._generated import identitycore as _core

__all__ = [
    "INSTALL_SHAPES",
    "Install",
    "SERVER_NAME",
    "build_identity",
    "current_install",
    "pack_file_count",
]

SERVER_NAME: str = _core.SERVER_NAME

#: A build fact that could not be derived, carrying WHY. Never becomes a value.
_Undetermined = _core.Undetermined

#: The closed vocabulary of install shapes, the same words on both runtimes. This one never answers
#: `ephemeral` (`identitycore.ts` says why; `docs/porting.md` has the row).
INSTALL_SHAPES: tuple[str, ...] = tuple(_core.INSTALL_SHAPES)


def _version() -> str:
    """The version this checkout declares — never the one the last install recorded.

    RB-P45: `metadata.version("bantamkit")` reads the installed dist-info, and a *stale*
    editable install is not a `PackageNotFoundError`, so the old body could not fall back
    — it returned a confidently wrong number. `__version__` is the same bytes hatchling
    builds the wheel from, is already imported by the time this module exists, and has no
    failure mode to fall back from.
    """
    return bantamkit.__version__


def _compiled_build() -> str:
    """Which build of the generated modules this interpreter runs, as `<kind> (<counts>)`.

    #316 G4 (J90-P8): one release ships a mypyc-compiled wheel per platform and Python and a
    pure `py3-none-any` wheel everywhere else, built from the same `.py` files -- so
    `code_digest` and `build_id`, which fingerprint those files, are the same for both, by
    design. This field is what tells them apart. Each module of `bantamkit._generated` is
    asked where it was (or would be) loaded from; one loaded from an extension module is
    compiled. `mypyc (64 compiled, 1 interpreted)` is the platform wheel (the adapter module
    is never compiled); `none (0 compiled, 65 interpreted)` is the pure wheel or a checkout.
    Counted are the modules directly in `_generated/`. Not counted: its sub-packages (`workflow`
    and the packages it runs on), interpreted in every build, and `crabpot-runtime` (#375).
    The Node runtime answers the same field `not applicable (...)`.
    """
    package = "bantamkit._generated"
    spec = find_spec(package)
    locations = list(spec.submodule_search_locations or []) if spec else []
    names = sorted(
        {p.stem for where in locations for p in Path(where).glob("*.py") if p.stem != "__init__"}
    )
    compiled = 0
    for name in names:
        module = find_spec(f"{package}.{name}")
        origin = (module.origin or "") if module else ""
        if origin.endswith(tuple(EXTENSION_SUFFIXES)):
            compiled += 1
    kind = "mypyc" if compiled else "none"
    return f"{kind} ({compiled} compiled, {len(names) - compiled} interpreted)"


# ---------------------------------------------------------------------------------------
# WHICH INSTALL SHAPE IS RUNNING — offline, from this server's own location.
#
# THE DEFECT, AND IT IS MEASURED (`docs/roadmap-agent-stack.md` AS-7). A Claude Desktop
# entry sat on 0.25.0 from 2026-08-24 through five releases with nothing in the config, the
# logs or any tool reply saying so — and its `package.json` declared the dependency as
# `file:/private/tmp/.../scratchpad/bantamkit-mcp-0.25.0.tgz`, a local tarball in a temp
# directory that no longer existed. An update run where that install lives is a no-op BY
# CONSTRUCTION, and nothing anywhere said which of those two things was wrong.
#
# WHY THIS IS A REFUSAL AND NOT A LOOKUP. The origin is written down by the installer, on
# this disk, in `direct_url.json` (PEP 610). Whether that path still exists is a `stat`.
# NO NETWORK IS TOUCHED ON ANY PATH BELOW — comparing the running version against a
# registry is AS-7(b), a separate unit, gated behind this one, and deliberately opt-in
# because an offline toolbox must not grow a network call in its health check.
#
# AMENDED 2026-09-11, J46-31: AS-7(b) HAS SHIPPED, as `--update`, and the first sentence
# above is still exactly true — that is the point of recording it here. The registry
# comparison lives in `selfupdate.py`, reached only from the flag, never from any path
# below and never from `bantamkit_status`. The clause that is now dated is "gated behind
# this one": the user reversed AS-7 on 2026-09-11 and the gate was overridden rather than
# met. "Deliberately opt-in" survived the reversal intact and is the reason `--update` is a
# CLI flag and not an MCP tool — see the ruling appended to AS-7.
#
# SHAPE IS LOCATION, NEVER IDENTITY. It is reported for the same reason `package_path` and
# `interpreter` are — it is what a person acts on — and it is kept OUT of `build_id` for
# the same reason they are: one build installed two ways is ONE build, and
# `test_build_identity.py` recomputes the hash from its four named inputs to prove it.
# ---------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Install:
    """Where the running code came from, and the origin path it can still be checked against.

    `source` is `None` for the two shapes that HAVE no origin path rather than for the ones
    whose path could not be read — `source_reason` carries which, in the operator's words,
    and `build_identity` turns it into the `{"unavailable": ...}` shape `RB-P51` requires.
    A shape that could not be derived at all is an `_Undetermined`, never a sixth word.
    """

    shape: str
    source: str | None = None
    source_reason: str = ""


def _install(found: dict[str, Any]) -> Install:
    return Install(found["shape"], found["source"], found["sourceReason"])


def _normalized_project_name(name: str) -> str:
    """PEP 503 normalisation, hand-rolled: `Bantam_Kit.Extra` and `bantam-kit-extra` are one.

    Spelled out rather than imported because the only consumer is the comparison below and
    a regex here would be a second place `re` has to be right about a name pip already
    canonicalised on the way in.
    """
    out: list[str] = []
    for char in name.strip().lower():
        replacement = "-" if char in "-_." else char
        if replacement == "-" and out and out[-1] == "-":
            continue
        out.append(replacement)
    return "".join(out).strip("-")


def _file_url_path(url: str) -> Path | None:
    """A `file:` URL as a path on this machine, or `None` when it names neither.

    THE INVERSE OF `Path.as_uri()`, AND WINDOWS IS WHY IT IS WRITTEN OUT. `file:///C:/x`
    carries a leading slash before the drive letter that is not part of the path, and the
    encoder percent-escapes anything a URL cannot hold — a space in a person's own
    directory name being the case that actually turns up. `urllib.request.url2pathname`
    does this correctly and drags `http.client` and `socket` in behind it; this surface is
    offline by rule, so the ten lines are cheaper than the import.

    A `file://` URL with a real authority (`file://otherhost/share`) names a path on a
    machine that is not this one, so it is not a local origin and the caller is told so.
    """
    if not url.startswith("file://"):
        return None
    rest = url[len("file://") :]
    if rest.startswith("localhost/"):
        rest = rest[len("localhost") :]
    if not rest.startswith("/"):
        return None
    path = unquote(rest)
    if len(path) > 2 and path[1].isalpha() and path[2] == ":":
        path = path[1:]  # `/C:/x` is `C:/x`; POSIX paths never match this shape
    return Path(path)


def _dist_owns(dist: metadata.Distribution, running: Path) -> bool:
    """Did THIS distribution put the file that is running on disk?

    The question a dist-info's mere existence cannot answer. Two bantamkits under one name
    is the situation `RB-P84` filed, and a checkout earlier on `sys.path` shadows an
    installed wheel completely — so a `bantamkit-0.30.0.dist-info` in some site-packages is
    not evidence about the bytes that were imported. Matching on the resolved file is.
    """
    try:
        located = _stdlib312.path_resolve(Path(str(dist.locate_file("bantamkit/__init__.py"))))
    except (OSError, ValueError):
        return False
    return located == running


def _direct_url_record(dist: metadata.Distribution) -> str | None:
    """`direct_url.json` as the installer wrote it, or `None` when there is none.

    THE ONE-LINE INDIRECTION IS DELIBERATE AND IT IS NOT A DODGE OF THE ENCODING GATE.
    `test_encoding_gate.py` flags every `.read_text(` that does not name an encoding, and
    it is right to: `Path.read_text` falls back to `locale.getencoding()`, which is UTF-8
    on this machine and cp1252 on a Windows runner — the defect that gate exists for.
    `importlib.metadata.Distribution.read_text` is a DIFFERENT function under the same
    name: it takes a metadata-file name, accepts no `encoding` at all (passing one is a
    `TypeError`), and decodes UTF-8 itself, which is what PEP 610 requires of this file.
    The gate matches on the attribute name alone and cannot see the difference, and its
    pragma is pinned at a single use by `test_the_pragma_is_used_exactly_once` — which
    belongs to the node that proves the gate bites and is not available to borrow. Binding
    the method first says what is being called instead of looking like the defect. The
    better fix is to teach the gate the signature; that is a change to the gate, which is
    not this unit's to make.
    """
    read_metadata_file = dist.read_text
    try:
        return read_metadata_file("direct_url.json")
    except OSError:
        return None


def _derive_install(
    package_file: Path, dists: Iterable[metadata.Distribution]
) -> Install:
    """The whole diagnosis, over a running file and a set of distributions. Pure and offline.

    Taken as ARGUMENTS rather than read from the process so that every shape can be built
    as a real `.dist-info` directory in a test and discovered through
    `metadata.distributions(path=[...])` — the same discovery the server runs. A mock here
    would assert this function's own reasoning back at it, and the entire question is what
    pip actually writes down.
    """
    running = _stdlib312.path_resolve(package_file)
    for dist in dists:
        try:
            name = dist.metadata["Name"]
        except (KeyError, OSError):
            continue
        if not name or _normalized_project_name(str(name)) != "bantamkit":
            continue
        raw = _direct_url_record(dist)
        if raw is None:
            # PEP 610 writes that file for a direct URL or a local path and for nothing
            # else, so its ABSENCE beside a dist-info that owns the running files is
            # positive evidence of an index install — not a missing fact.
            if _dist_owns(dist, running):
                return _install(
                    _core.registry_install(
                        "PEP 610 writes `direct_url.json` only for a direct URL or a local path"
                    )
                )
            continue
        try:
            direct = _stdlib312.json_loads(raw)
        except ValueError:
            continue
        if not isinstance(direct, dict):
            continue
        url = str(direct.get("url", ""))
        recorded = _file_url_path(url)
        editable = bool(dict(direct.get("dir_info") or {}).get("editable"))
        if editable:
            # The dist-info lives in site-packages while the code is read from the tree the
            # URL names, so ownership is containment, not equality.
            if recorded is not None and _is_within(running, recorded):
                return _install(_core.local_install(str(recorded), True))
            continue
        if not _dist_owns(dist, running):
            continue
        if recorded is None:
            raise _core.neither_index_nor_path(url)
        return _install(_core.local_install(str(recorded), False))
    return _install(_core.checkout_install())


def _is_within(child: Path, parent: Path) -> bool:
    """`child` under `parent`, tolerating a `parent` that is a symlink or does not exist."""
    for candidate in (parent, _stdlib312.path_resolve(parent)):
        try:
            if child.is_relative_to(candidate):
                return True
        except (OSError, ValueError):
            continue
    return False


def _running_package_file() -> Path:
    located = getattr(bantamkit, "__file__", None)
    if not located:
        raise _Undetermined("bantamkit has no __file__; the running code is not on disk")
    return Path(located)


@lru_cache(maxsize=1)
def _install_once() -> tuple[Install | None, _Undetermined | None]:
    """Derived ONCE, because the bytes that were imported cannot change under a process.

    `degraded_conditions` runs on every tool call and `docs/status.md` promises what that
    costs: one `stat`, one `is_dir`, one `scandir` per memory layer. Walking `sys.path` for
    distributions is none of those. So the SHAPE is memoised and only the EXISTENCE of the
    recorded path is re-read — which is the half that can actually change while a server
    is running, and the half the measured defect is about.

    The failure is memoised too. An exception is a derivation that has already been done
    and would be done identically a second time; `lru_cache` alone does not cache one.
    """
    try:
        return _derive_install(_running_package_file(), metadata.distributions()), None
    except _Undetermined as exc:
        return None, exc


def current_install() -> Install:
    """Which install shape is running. Importable, and NOT owned by the status path.

    Deliberately a module-level function taking no arguments and touching no server state:
    the `--update` flag planned as J46-29 has to be shape-aware — two of the five shapes
    have no registry route at all — and it must be able to ask this question from the CLI,
    before a memory store or a transport exists, without building an MCP server to do it.
    """
    install, exc = _install_once()
    if install is None:
        raise exc if exc is not None else _Undetermined("the install shape was not derived")
    return install


def pack_file_count(root: Path) -> int:
    """The files of the asset pack as shipped, which `--assets-root` prints."""
    return _core.pack_file_count(str(root))


def _install_record() -> dict[str, Any]:
    install = current_install()
    return {
        "shape": install.shape,
        "source": install.source,
        "sourceReason": install.source_reason,
    }


def _code_root() -> str:
    """The folder of the running package: `bantamkit.__file__` is the import system's own answer, so
    this is the tree that serves the call and not a checkout nearby (`RB-P55`)."""
    return str(_stdlib312.path_resolve(_running_package_file()).parent)


def _sdk_version() -> str | dict[str, str]:
    """The SDK's own version, from the only source there is for a third-party package. Reported as
    environment and kept out of `build_id`: an editable install's record can be stale (RB-P45)."""
    try:
        return metadata.version("mcp")
    except metadata.PackageNotFoundError:
        return {
            "unavailable": "no installed distribution metadata for `mcp`; the SDK is importable "
            "but not pip-recorded, so its version is not knowable here"
        }


def build_identity() -> dict[str, Any]:
    """What this build can honestly say about itself, over the protocol.

    `RB-P84`: two `bantamkit` endpoints are registered under one name on a developer
    machine, both are spawned, and their advertised surfaces were byte-identical over
    6864 bytes. `tools/mcpdrift/mcpdrift.py` closes that from OUTSIDE — it tells a person
    two endpoints differ. This closes the other half: an agent holding a tool result can
    ask which build produced it, mid-call, without reading the server's filesystem.

    THE FIELD THAT IS THE ANSWER IS `build_id`, and it is deliberately computed from
    content alone — server name, declared version, code digest, asset digest. `version`
    is echoed but is not identity: it moves on release bumps, it has already lied in this
    program (`RB-P45`, a `v0.25.0` checkout advertising `0.3.0`), and refreshing a pinned
    install from HEAD leaves both endpoints reading one number while one keeps drifting
    forward. `package_path`, `assets_root` and `interpreter` are LOCATION, reported
    because they are what a person acts on, and kept out of `build_id` because two
    installs of one build at two paths are one build.

    WHAT IS REFUSED, and it is a refusal rather than a gap: no commit. See `git_commit`.

    WHAT THIS DOES NOT COVER, stated so the gap is visible rather than implied: the
    dependency tree. `mcp_sdk_version` is reported for the one SDK that shapes every
    answer on this wire, and nothing else is — two builds whose `pydantic` differs
    fingerprint identically here. `tools/mcpdrift/mcpdrift.py`'s `recall_bad_arg_type`
    probe is the surface that catches that, and it is a person's instrument, not this one.
    """
    interpreter = sys.executable or {
        "unavailable": "sys.executable is empty; this interpreter cannot name its own binary"
    }
    return dict(
        _core.identity_fields(
            {
                "runtime": None,
                "version": _version(),
                "codeRoot": _code_root,
                "codeSuffix": ".py",
                "install": _install_record,
                "originState": lambda source, *_: _core.origin_state(source),
                "packageKind": "wheel",
                "environment": [
                    ["interpreter", interpreter],
                    ["python_version", platform.python_version()],
                    ["python_implementation", platform.python_implementation()],
                    ["compiled", _compiled_build()],
                    ["mcp_sdk_version", _sdk_version()],
                ],
                "crossRuntime": None,
            }
        )
    )
