"""J103-U1 (#316): every class that names a builtin as its home pickles as that builtin.

An adapter class that gives a CPython builtin exception JS's Error face (`PyKeyError`,
`_PyResolveValueError`, ...) sets `__module__ = "builtins"` and a builtin `__qualname__` and
`__name__` (J103-UX) so a traceback and `repr()` read as CPython's own class. `pickle` finds a
class by those two names, so the default reduction is refused (`it's not the same object as
builtins.ValueError`) unless the class reduces to the builtin it stands for. This test enumerates
them instead of listing them, so the next such class cannot ship unpicklable; it runs pure and
under the compiled gate.
"""

from __future__ import annotations

import builtins
import importlib
import os
import pickle
import pkgutil
import sys
from collections import Counter

import crabpot_runtime
import pytest

import bantamkit


def _subclasses(root: type) -> set[type]:
    seen: set[type] = set()
    stack = [root]
    while stack:
        for sub in stack.pop().__subclasses__():
            if sub not in seen:
                seen.add(sub)
                stack.append(sub)
    return seen


# bantamkit and the runtime its generated modules import: both are "ours" to the sweep below
# (the runtime was a module of bantamkit, and every JS error class inherits its functions).
_OURS = ("bantamkit", "crabpot_runtime")
_HOMES = tuple(
    os.path.dirname(os.path.abspath(package.__file__)) + os.sep
    for package in (bantamkit, crabpot_runtime)
)


def _foreign(cls: type) -> bool:
    """Whether `cls` is provably neither bantamkit's nor the runtime's: a function of it or of a
    class in its MRO was defined in a file outside both packages, as pytest's `Failed` inherits
    `OutcomeException`'s (a class with no such function, or a compiled one, is kept)."""
    for klass in cls.__mro__:
        for value in vars(klass).values():
            code = getattr(getattr(value, "__func__", value), "__code__", None)
            if code is not None and not os.path.abspath(code.co_filename).startswith(_HOMES):
                return True
    return False


def _builtin_faced() -> list[type]:
    # Load every bantamkit module (the adapters and the runtime are imported by the generated
    # modules), then take each class a bantamkit module holds, and each subclass of the runtime's
    # JS Error, whose `__module__` says `builtins` but which is not the builtin of that name.
    # (pytest's own outcome classes also say `builtins`; they are not bantamkit's, so the
    # candidates are drawn from bantamkit's namespaces, not from every loaded class.)
    from crabpot_runtime import _JsError

    candidates = _subclasses(_JsError)
    for info in pkgutil.walk_packages(bantamkit.__path__, "bantamkit."):
        try:
            module = importlib.import_module(info.name)
        except ImportError:
            # An optional extra (`mcp`) that is not installed: its classes cannot ship either.
            continue
        candidates |= {value for value in vars(module).values() if isinstance(value, type)}
    # J103-UX (review F6): an exception class no module holds by name (made in a factory, kept only
    # in a dict) is still a live subclass of `BaseException`; every one that is not provably
    # foreign (held by name in a module outside bantamkit and the runtime, as pytest's
    # `Interrupted` is, or with a function defined outside their files) is checked.
    held_elsewhere = set()
    for name, module in list(sys.modules.items()):
        if name.partition(".")[0] in _OURS or module is None:
            continue
        try:
            held_elsewhere |= {v for v in vars(module).values() if isinstance(v, type)}
        except TypeError:
            continue
    candidates |= {
        cls
        for cls in _subclasses(BaseException)
        if cls not in held_elsewhere and not _foreign(cls)
    }
    found = {
        cls
        for cls in candidates
        if cls.__module__ == "builtins" and getattr(builtins, cls.__qualname__, None) is not cls
    }
    return sorted(found, key=lambda cls: (cls.__qualname__, cls.__name__))


FACED = _builtin_faced()


def test_the_adapters_builtin_faced_classes_are_found() -> None:
    # The five measured at job U's base (J103-U-AUDIT.md section 7, gap 3); more may join. Each
    # names its builtin in `__name__` too (J103-UX), so they are counted by that name: two
    # `ValueError`s (`PyBuiltinValueError` and `_PyResolveValueError`).
    names = Counter(cls.__qualname__ for cls in FACED)
    assert Counter(["RuntimeError", "ValueError", "ValueError", "KeyError", "TypeError"]) <= names


def test_the_runtimes_error_classes_are_not_taken_for_foreign() -> None:
    # The premise of the sweep over `BaseException`: a class built on the runtime's JS Error
    # inherits functions from the runtime's files, and that alone must not exclude it.
    made = type("Made", (crabpot_runtime._JsTypeError,), {})
    assert not _foreign(crabpot_runtime._JsTypeError)
    assert not _foreign(made)
    assert _foreign(pytest.fail.Exception)


@pytest.mark.parametrize("cls", FACED, ids=lambda cls: f"{cls.__name__}:{cls.__qualname__}")
def test_a_builtin_faced_class_pickles_as_the_builtin(cls: type) -> None:
    error = cls("m")
    back = pickle.loads(pickle.dumps(error))
    assert type(back) is getattr(builtins, cls.__qualname__)
    assert back.args == error.args
    assert str(back) == str(error)
    # J103-UX (review row b): `repr()` reads `__name__`, which every such class sets beside
    # `__qualname__`, so its own `repr()` reads the builtin's (`RuntimeError('m')`).
    assert repr(back) == repr(error) == f"{cls.__qualname__}('m')"
    assert cls.__name__ == cls.__qualname__
