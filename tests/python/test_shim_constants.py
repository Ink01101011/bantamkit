"""A constant or a pattern a shim shows is the compiled module's: no shim types its text again."""

from __future__ import annotations

import ast
import importlib
import re
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[1] / "src" / "bantamkit"

PATTERNS = [
    ("hooknative", "NATIVE_NAME_RE", "hooknative", "NATIVE_NAME_RE"),
    ("memory.store", "_NOT_ONE_LINE", "store", "_NOT_ONE_LINE"),
    ("touch.log", "AGENT_ID", "log", "AGENT_ID"),
    ("touch.log", "USE_HEADER", "log", "USE_HEADER"),
    ("touch.refs", "REF_RE", "refs", "REF_RE"),
    ("touch.refs", "URL_RE", "refs", "URL_RE"),
]


@pytest.mark.parametrize(
    ("shim", "name", "module", "generated"), PATTERNS, ids=[p[1] for p in PATTERNS]
)
def test_a_pattern_is_the_one_the_compiled_module_runs(
    shim: str, name: str, module: str, generated: str
) -> None:
    pattern = getattr(importlib.import_module(f"bantamkit.{shim}"), name)
    compiled = getattr(importlib.import_module(f"bantamkit._generated.{module}"), generated)
    assert isinstance(pattern, re.Pattern)
    assert pattern is compiled.program.fast


SHIMS = [
    "docread",
    "hookadapter",
    "hooknative",
    "memory/store",
    "skillaudit",
    "skillhost",
    "touch/log",
    "touch/refs",
]


@pytest.mark.parametrize("shim", SHIMS)
def test_no_constant_is_typed_again(shim: str) -> None:
    """A public ALL_CAPS name of the shim is read off a module, not written as a literal."""
    tree = ast.parse((PACKAGE / f"{shim}.py").read_text(encoding="utf-8"))
    typed = set()
    for node in tree.body:
        if not isinstance(node, (ast.Assign, ast.AnnAssign)) or node.value is None:
            continue
        target = node.targets[0] if isinstance(node, ast.Assign) else node.target
        if not isinstance(target, ast.Name) or not re.fullmatch(r"[A-Z][A-Z0-9_]*", target.id):
            continue
        names = {n.id for n in ast.walk(node.value) if isinstance(n, ast.Name)}
        if not names - {"re", "int", "frozenset", "tuple"}:
            typed.add(target.id)
    assert typed == set()


def test_the_strips_cut_only_the_given_characters_and_only_the_ends_they_name() -> None:
    from bantamkit._generated import _crabpot_adapters as adapters

    text = " \t\u00a0 x \t\n\u00a0 \t"
    assert adapters.py_rstrip_chars(text, " \t") == " \t\u00a0 x \t\n\u00a0"
    assert adapters.py_strip_chars(text, " \t") == "\u00a0 x \t\n\u00a0"
