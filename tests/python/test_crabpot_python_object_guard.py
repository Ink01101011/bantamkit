"""J103-U1 (#316): a hand-written Python object that reaches compiled code is refused, loudly.

The shipped runtime (`crabpot_runtime`, pure here and mypyc-compiled under the
compiled gate) answered `undefined` for any attribute of a Python object outside the subset. A shim
converts at the crossing instead (SUBSET.md *Values*); the runtime refuses what slips through, and
every value the last branch of `_js_get` is meant for still answers `undefined`.
"""

from __future__ import annotations

import dataclasses
import re

import crabpot_runtime as rt
import pytest


@dataclasses.dataclass
class Message:
    role: str
    tool_calls: list


class Plain:
    kind = "c"

    def __init__(self) -> None:
        self.x = 1

    @property
    def p(self) -> int:
        return 2

    def method(self) -> int:
        return 3


@pytest.mark.parametrize("obj", [Message("user", []), Plain()], ids=["dataclass", "plain"])
@pytest.mark.parametrize("key", ["role", "tool_calls", "kind", "x", "p"])
def test_crabpot_a_python_object_read_is_refused(obj: object, key: str) -> None:
    name = type(obj).__name__
    with pytest.raises(TypeError) as caught:
        rt._js_get(obj, key)
    assert str(caught.value) == (
        f"crabpot: reading '{key}' of a {name} (a Python object that is not a value of the subset)"
        " is outside the subset"
    )
    # A generated `catch` does not take it: it is a subset refusal, not something JS throws.
    with pytest.raises(TypeError):
        rt._js_catch(caught.value)
    with pytest.raises(TypeError, match=r"^crabpot: 'role' in a "):
        rt._js_in("role", obj)


LEAVES = [
    5,
    1.5,
    True,
    rt._JsBigInt(5),
    rt._js_regexp_fresh(rt._js_regexp_program_literal("x", "")),
    rt._js_regexp_fresh(rt._js_regexp_program_literal("x", "g")),
    rt._JsMap(),
    rt._JsSet(),
    rt._JS_OBJECT_PROTOTYPE,
    len,
    lambda: 1,
    Plain,
    Plain().method,
]


@pytest.mark.parametrize("value", LEAVES, ids=lambda v: type(v).__name__)
def test_crabpot_an_allow_listed_value_still_reads_undefined(value: object) -> None:
    assert rt._js_get(value, "role") is rt._JS_UNDEFINED


def test_crabpot_a_python_pattern_is_no_regex_of_the_subset() -> None:
    # A regex value is `_JsRegExp` (in `LEAVES`); a `re.Pattern` that crosses unconverted is a
    # Python object like any other, so it is refused and not read as `undefined`.
    with pytest.raises(TypeError, match=r"^crabpot: reading 'role' of a Pattern "):
        rt._js_get(re.compile("x"), "role")


def test_crabpot_in_over_a_primitive_keeps_js_type_error() -> None:
    with pytest.raises(rt._JsTypeError, match="Cannot use 'in' operator"):
        rt._js_in("role", 5)
    with pytest.raises(rt._JsTypeError, match="Cannot use 'in' operator"):
        rt._js_in("role", "text")
