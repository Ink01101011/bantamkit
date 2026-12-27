"""The Python modules over the generated ones hold when the generated ones are compiled with mypyc.

Two things work over the pure build and not over the compiled one (`docs/porting.md`, *The generated
Python compiled with mypyc*): a name or a doc written on a method of a generated class, and a getter
of a generated class read on an instance of a Python subclass. The behaviour is checked on the build
that runs, and the sources are read for both patterns, so a new one is found on the pure build too.
"""

from __future__ import annotations

import ast
import importlib
import inspect
import pkgutil
from pathlib import Path

import pytest

import bantamkit
from bantamkit import _generated, criticreplay, skilldraft

PACKAGE = Path(bantamkit.__file__).parent
GENERATED = Path(_generated.__path__[0])
#: What describes a function or a class, and a compiled method refuses to have written.
DESCRIBES = {"__annotations__", "__doc__", "__module__", "__name__", "__qualname__"}


def test_replay_keeps_its_name_its_doc_and_its_refusal():
    replay = criticreplay.GuardedReplay.replay
    assert (replay.__name__, replay.__qualname__) == ("replay", "GuardedReplay.replayOn")
    assert replay.__module__ == "bantamkit._generated.criticrun"
    assert replay.__doc__.startswith("Replay this unit as often as the bar does, taint stamped.")
    assert str(inspect.signature(replay)) == "(self, client)"
    unit = criticreplay.GuardedReplay(None, None, None, None, 0)
    with pytest.raises(TypeError) as caught:
        unit.replay()
    missing = "missing 1 required positional argument: 'client'"
    assert str(caught.value) == f"GuardedReplay.replayOn() {missing}"


def test_compiled_code_replays_through_the_replay_in_place(monkeypatch):
    unit = criticreplay.GuardedReplay(None, None, None, None, 0)
    monkeypatch.setattr(criticreplay.GuardedReplay, "replay", lambda self, client: [self, client])
    assert unit.replayOn("client") == [unit, "client"]


def test_an_endpoint_drafter_has_its_label_and_so_has_a_subclass():
    class Mine(skilldraft.EndpointDrafter):
        pass

    for made in (skilldraft.EndpointDrafter, Mine):
        drafter = made("http://127.0.0.1:1/v1", "small")
        assert drafter.label == "endpoint small"
        drafter.model = "other"
        assert drafter.label == "endpoint other"


def test_an_unset_endpoint_drafter_has_the_label_of_an_empty_model(monkeypatch):
    monkeypatch.delenv(skilldraft.LLM_URL_ENV, raising=False)
    monkeypatch.delenv(skilldraft.LLM_MODEL_ENV, raising=False)
    assert skilldraft.EndpointDrafter().label == "endpoint "


def test_the_default_chain_labels_the_configured_endpoint(monkeypatch):
    monkeypatch.setenv(skilldraft.LLM_URL_ENV, "http://127.0.0.1:1/v1")
    monkeypatch.setenv(skilldraft.LLM_MODEL_ENV, "small")
    labels = [d.label for d in skilldraft.default_chain(lambda system, user: "")]
    assert labels == ["sampling", "endpoint small", "host agent"]


def _typed_methods() -> dict[type, set[str]]:
    """Each generated class with the methods whose `self` mypy types: the ones that name what they
    return. Compiled, such a method takes an instance of that very class."""
    found = {}
    for path in sorted(GENERATED.glob("*.py")):
        if path.stem in ("__init__", "_crabpot_adapters"):  # not compiled
            continue
        module = importlib.import_module(f"{_generated.__name__}.{path.stem}")
        for node in ast.parse(path.read_text(encoding="utf-8")).body:
            if isinstance(node, ast.ClassDef):
                members = [n for n in node.body if isinstance(n, ast.FunctionDef)]
                found[getattr(module, node.name)] = {n.name for n in members if n.returns}
    return found


def _python_modules() -> list[str]:
    names = [m.name for m in pkgutil.walk_packages(bantamkit.__path__, "bantamkit.")]
    return [n for n in names if "._generated" not in n and not n.endswith("__main__")]


def test_a_python_subclass_answers_every_typed_getter_itself():
    for name in _python_modules():
        importlib.import_module(name)
    typed = _typed_methods()
    assert typed[skilldraft._g.EndpointDrafter] == {"label"}  # the reading finds them

    def below(cls):
        for sub in type.__subclasses__(cls):
            yield sub
            yield from below(sub)

    left = set()
    for base, members in typed.items():
        for sub in set(below(base)) - set(typed):
            if not sub.__module__.startswith("bantamkit."):
                continue  # a class of another test
            own = sub.__mro__[: sub.__mro__.index(base)]
            left |= {
                f"{sub.__module__}.{sub.__name__}.{member}"
                for member in members
                if not any(member in vars(c) for c in own)
            }
    assert not left, f"a compiled getter refuses these: {sorted(left)}"


def test_no_adapter_writes_a_name_or_a_doc_on_a_method():
    left = []
    for path in sorted(PACKAGE.rglob("*.py")):
        if GENERATED in path.parents:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            for target in node.targets if isinstance(node, ast.Assign) else ():
                if (
                    isinstance(target, ast.Attribute)
                    and target.attr in DESCRIBES
                    and isinstance(target.value, ast.Attribute)
                ):
                    left.append(f"{path.relative_to(PACKAGE)}:{node.lineno} {ast.unparse(target)}")
    assert not left, f"a compiled method takes no attribute: {left}"
