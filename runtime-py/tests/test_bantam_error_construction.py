"""#316 J103-U4: `BantamError` is generated (`runtime-ts/src/errors.ts`), constructed as CPython
constructs an exception (owner ruling 2026-12-12, design B).

`bantamkit.client.BantamError` is the compiled `errors` module's class. Every class of the family,
hand-written or generated, keeps CPython's `args`, `str()`, `repr()`, pickling, `issubclass` and
`except` for every argument shape a Python caller may pass; compiled code reads JS's `message` and
`name` (the constructing class's name) on every one of them. Migration row 631.
"""

from __future__ import annotations

import importlib
import pickle

import pytest

from bantamkit._generated import _ts2py_runtime as R
from bantamkit._generated import errors as generated_errors
from bantamkit._generated import store as generated_store

# `import bantamkit.structured as structured` would bind the package's `structured` function.
(agent, assets, client, contract, critique, criticreplay, docread, evalrun, memory, pricing,
 skillaudit, structured, tokenledger) = (
    importlib.import_module(f"bantamkit.{name}")
    for name in ("agent", "assets", "client", "contract", "critique", "criticreplay", "docread",
                 "evalrun", "memory", "pricing", "skillaudit", "structured", "tokenledger")
)

B = client.BantamError

# Classes whose constructor takes a message (or any arguments), as `Exception` does.
PLAIN = [
    B, client.TransportError, assets.AssetNotFound, evalrun.EvalConfigError,
    criticreplay.PerturbationError, evalrun.DocumentSetupError, evalrun.UnaskedAnswerError,
    evalrun.UncheckedAnswerError, contract.ContractParseError, docread.DocumentReadError,
    pricing.PriceTableError, skillaudit.SkillAuditError, tokenledger.TokenLedgerError,
    memory.MemoryBudgetExceeded, generated_store.MemoryValidationError,
]
# Classes with an `__init__` of their own (one message; two arguments are their own shape).
OWN_INIT = [agent.MaxTurnsExceeded, structured.StructuredOutputError, critique.CritiqueExhausted]
SHAPES = [("boom",), (), (None,), (5,), ("a", "b"), ("café ไทย",), ("",)]


def test_the_public_base_is_the_generated_class_with_its_docstring():
    assert B is generated_errors.BantamError
    assert B.__doc__ == "Base for all bantamkit errors."
    assert B.__name__ == B.__qualname__ == "BantamError"
    assert issubclass(B, Exception)


@pytest.mark.parametrize("cls", PLAIN, ids=lambda c: c.__name__)
@pytest.mark.parametrize("args", SHAPES, ids=repr)
def test_construction_is_cpythons_for_every_shape(cls, args):
    e = cls(*args)
    reference = Exception(*args)
    assert e.args == reference.args
    assert str(e) == str(reference)
    assert repr(e) == cls.__name__ + repr(reference)[len("Exception"):]
    back = pickle.loads(pickle.dumps(e))
    assert type(back) is cls
    assert (back.args, str(back), repr(back)) == (e.args, str(e), repr(e))
    with pytest.raises(B) as caught:
        raise e
    assert caught.value is e


@pytest.mark.parametrize("cls", OWN_INIT, ids=lambda c: c.__name__)
@pytest.mark.parametrize("args", [a for a in SHAPES if len(a) == 1], ids=repr)
def test_own_init_classes_keep_their_message(cls, args):
    e = cls(*args)
    assert e.args == args and str(e) == str(args[0])
    back = pickle.loads(pickle.dumps(e))
    assert type(back) is cls and back.args == e.args


def test_api_error_keeps_its_fields():
    e = client.APIError(404, "a" * 300)
    assert e.status_code == 404 and e.body == "a" * 200
    assert e.args == (f"API error 404: {'a' * 200!r}",)
    # Unchanged since v0.40: `APIError` takes two arguments and keeps one in `args`, so unpickling
    # calls it with one (CPython's `BaseException.__reduce__`). Not this unit's row.
    with pytest.raises(TypeError, match="missing 1 required positional argument: 'body'"):
        pickle.loads(pickle.dumps(e))


@pytest.mark.parametrize("cls", PLAIN + OWN_INIT, ids=lambda c: c.__name__)
def test_compiled_code_reads_the_js_face(cls):
    e = cls("boom")
    assert R._js_get(e, "message") == "boom" == e.message
    assert R._js_get(e, "name") == cls.__name__ == e.name
    assert R._js_str(e) == f"{cls.__name__}: boom"
    assert R._js_instanceof(e, B)
    assert R._js_catch(e) is e


def test_the_js_message_of_a_value_js_cannot_hold_is_its_str():
    messages = [client.Message(role="user", content="x")]
    assert B(messages).message == str(messages)
    assert B(None).message == "null" and str(B(None)) == "None"
    assert B().message == "" and B().args == ()


# J103-UX (review F2): a Python subclass's own `name` / `message` (set before
# `super().__init__`, a class attribute, a property) stay its own, as on v0.40's `Exception` base;
# an attribute it does not define carries the JS face. Each row: (`name`, `message`) as v0.40.1
# answered where the subclass defines it ("-": the attribute is not there).
def _user_subclasses():
    class NameBefore(B):
        def __init__(self, m):
            self.name = "own"
            super().__init__(m)

    class NameAttr(B):
        name = "own"

    class NameProp(B):
        @property
        def name(self):
            return "own"

    class MsgBefore(B):
        def __init__(self, m):
            self.message = "own"
            super().__init__(m)

    class MsgAttr(B):
        message = "own"

    class MsgProp(B):
        @property
        def message(self):
            return "own"

    class MsgPropSet(B):
        @property
        def message(self):
            return "own:" + self._m

        @message.setter
        def message(self, v):
            self._m = v

    return [
        (NameBefore, "own", "m"), (NameAttr, "own", "m"), (NameProp, "own", "m"),
        (MsgBefore, "MsgBefore", "own"), (MsgAttr, "MsgAttr", "own"), (MsgProp, "MsgProp", "own"),
        (MsgPropSet, "MsgPropSet", "-"),
    ]


@pytest.mark.parametrize(
    ("cls", "name", "message"), _user_subclasses(), ids=lambda v: getattr(v, "__name__", None)
)
def test_a_python_subclass_keeps_its_own_name_and_message(cls, name, message):
    e = cls("m")
    assert getattr(e, "name", "-") == name
    assert getattr(e, "message", "-") == message
    assert (str(e), e.args) == ("m", ("m",))
    assert R._js_catch(e) is e and isinstance(e, B)
