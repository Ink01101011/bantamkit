"""The register of the memory writer's environment levers, and the `ast` scan that keeps it honest.

MOVED here from `bantamkit/memory/divergence.py` by #316 (J103-K1, J102-C row 27): these functions
inspect THIS package's own Python source, which has no meaning on Node, and their only users are
`test_memory_divergence.py` and `test_memory_store_tripwire.py`. The logic is moved, not rewritten;
`divergence.py` is a shim over `_generated/divergence.py` since, and is still the one module left
out of the scan (with its generated body).

THE FAILURE THIS EXISTS FOR, measured by MS4 on the merged tree and reproduced 2026-08-23: with
`BANTAMKIT_MEMORY_DIR` live, the writer saved a fact into the pinned store, `bantamkit_store_root()`
returned `<repo>/.bantamkit/memory`, and the real-pair tripwire reported `clean=True`. A gate that
goes green by reading the wrong file is worse than no gate.

THE FIX IS DELEGATION, NOT IMITATION. `bantamkit_store_root()` asks the writer's own resolver where
it would write and takes its answer whenever that answer came from a pin. THE REGISTER BELOW IS THE
SECOND LINE, for the lever that has not been invented yet: the population of `BANTAMKIT_*` names the
writer's modules wire to anything is registered here, and two nodes in `test_memory_divergence.py`
hold it shut from opposite sides:

  * every name the writer wires must appear in this register -- so a branch that adds one turns
    the suite red ON ARRIVAL;
  * every name IN this register must MEASURABLY move `bantamkit_store_root()` -- so the register
    cannot be silenced by editing it.

The one name in it today is imported, never retyped.
"""

from __future__ import annotations

import ast
import os
import re
from pathlib import Path

import bantamkit.memory as _memory_package
from bantamkit import stdlib312 as _stdlib312
from bantamkit.memory.divergence import bantamkit_store_root
from bantamkit.memory.layers import MEMORY_DIR_ENV

ACCOUNTED_WRITER_ENV: frozenset[str] = frozenset({MEMORY_DIR_ENV})

# NAMES RULED OUT AS STORE LEVERS (#316 G6, J94-6), each with the reason it cannot move the store
# the writer resolves. The scan reads every `BANTAMKIT_*` name a module of this package (or the
# generated body behind a shim) spells in code. This is not a silencer: a name in it must
# MEASURABLY move neither `bantamkit_store_root()` nor the writer's own `resolve_project_store()`,
# must still be one the scan finds, and must not also be registered above
# (`test_memory_divergence.py`, the third node).
NOT_STORE_LEVERS: dict[str, str] = {
    "BANTAMKIT_SKILL_TRIGGERS": (
        "the #301 switch for firing a skill on a trigger phrase "
        "(`memory/skills.triggers_enabled`): it decides whether a recall appends one `[skill]` "
        "line, and nothing resolves a store through it"
    ),
}

_ENV_NAME_RE = re.compile(r"BANTAMKIT_[A-Z0-9_]+")
_GENERATED_IMPORT_RE = re.compile(r"^from bantamkit\._generated import (\w+) as ", re.MULTILINE)

# The instrument's own module: `NATIVE_ROOT_ENV` is ITS knob, not the writer's, and registering it
# against itself would prove nothing. Its generated body is left out with it (it is reached only
# through this shim's import line).
_INSTRUMENT = "divergence.py"


def writer_source_files() -> list[Path]:
    """Every module in `bantamkit.memory` that could be part of the writer's store resolution.

    Globbed rather than listed, so a module added tomorrow is scanned without anybody remembering
    to add it. The instrument is excluded (`_INSTRUMENT`).
    """
    package = _stdlib312.path_resolve(Path(_memory_package.__file__)).parent
    shims = sorted(p for p in package.glob("*.py") if p.name != _INSTRUMENT)
    # #316 (J89-5b): a module that is a SHIM over a generated one (`from bantamkit._generated
    # import layers as _g`) resolves through that generated body, so the body is scanned too.
    generated = package.parent / "_generated"
    bodies = {
        generated / f"{stem}.py"
        for p in shims
        for stem in _GENERATED_IMPORT_RE.findall(p.read_text(encoding="utf-8"))
    }
    return shims + sorted(b for b in bodies if _stdlib312.path_is_file(b))


def env_names_in_source(source: str) -> frozenset[str]:
    """Every `BANTAMKIT_*` env name a module NAMES IN CODE. Docstrings do not count.

    Parsed, not grepped: a text scan hands the merger names that appear in prose only.
    """
    tree = ast.parse(source)
    prose = {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
    }
    # A generated module's `__all__` lists its NAMES (`"BANTAMKIT_GITIGNORE_TEXT"` in
    # `_generated/store.py`), which are not environment variables either (J89-5b).
    prose |= {
        constant
        for node in ast.walk(tree)
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets)
        for constant in ast.walk(node.value)
        if isinstance(constant, ast.Constant)
    }
    return frozenset(
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and node not in prose
        and isinstance(node.value, str)
        and _ENV_NAME_RE.fullmatch(node.value)
    )


def writer_store_env_names() -> frozenset[str]:
    """The population: every env name the writer's modules wire to anything, right now."""
    names: set[str] = set()
    for path in writer_source_files():
        names |= env_names_in_source(path.read_text(encoding="utf-8"))
    return frozenset(names)


def unaccounted_writer_env() -> frozenset[str]:
    """Names the writer honours that the resolver has not been taught. Must stay empty."""
    return writer_store_env_names() - ACCOUNTED_WRITER_ENV - frozenset(NOT_STORE_LEVERS)


def resolver_honours_env(name: str, target: str | Path) -> bool:
    """Does `bantamkit_store_root()` actually bind to `target` when `name` names it?

    RUN, not read. The variable is set and restored around the single call, including the case
    where it was not set before.
    """
    target = Path(target)
    previous = os.environ.get(name)
    os.environ[name] = str(target)
    try:
        return _stdlib312.path_resolve(bantamkit_store_root()) == _stdlib312.path_resolve(target)
    finally:
        if previous is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = previous
