"""Layer 2 — the model contract: every string the model reads, every parse of what it writes."""

from __future__ import annotations

import builtins
import contextvars
import functools
import importlib
import json
import queue
import re
import subprocess
import sys
import threading
import time
import types
from re import _constants as _sre
from re import _parser as _sre_parse

import jsonschema
import referencing
import referencing.jsonschema
from referencing.exceptions import PointerToNowhere, Unresolvable

from bantamkit.client import Message

from . import stdlib312 as _stdlib312
from ._generated import contract as _contract
from ._generated import contractdoc as _contractdoc
from ._generated import contractrender as _contractrender
from ._generated import schemacheck as _schemacheck
from ._generated._crabpot_adapters import (
    PyBuiltinValueError,
    PyJsonSchemaRefusal,
    PyJsonSchemaUnsupported,
    PyUnicodeDecodeError,
    _tagged,
)

__all__ = [
    "ContractParseError",
    "PATTERN_BUDGET_MS",
    "PyJsonSchemaUnsupported",
    "REQUIRED_KEYS",
    "bantamkit_read_unknown_part",
    "critique_feedback",
    "document_error",
    "document_manifest",
    "document_offset_past_end",
    "document_page",
    "document_paste",
    "document_unknown",
    "extract_json",
    "json_answer_retry",
    "load_contract",
    "loop_note",
    "loop_warn",
    "parse_error_message",
    "render_evidence",
    "schema_error",
    "schema_instruction",
    "schema_retry_feedback",
    "tool_argument_types",
    "tool_arguments",
    "tool_failed",
    "validation_error_message",
]

# J103-D4 (#316 G11): the contract asset is read by the pack's YAML subset reader, compiled from
# `runtime-ts/src/contractdoc.ts` (`_generated/contractdoc.py`), as Node reads it; `yaml.safe_load`
# is no longer on this path. A contract outside the subset raises `ContractParseError` naming the
# line (docs/porting.md, J103-D4, has the subset in one table).

#: The keys every contract must hold, in the order `missing key(s): ...` lists them.
REQUIRED_KEYS = tuple(_contractdoc.REQUIRED_KEYS)

#: A `BantamError`: a pack YAML document outside the subset `load_contract` reads (npm's
#: `ContractParseError`, the same class on both runtimes).
ContractParseError = _contractdoc.ContractParseError


def load_contract(name: str = "default") -> dict:
    """The contract asset `contracts/<name>.yaml`, every key to its string, read on every call.

    Raises `AssetNotFound` for a missing file, `UnicodeDecodeError` for one that is not UTF-8,
    `ContractParseError` for one outside the subset, and `BantamError` naming the missing keys.
    """
    try:
        return dict(_contractdoc.load_contract(name))
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


def _decoded(render):
    """A renderer compiled from `contractrender.ts`, with `load_contract`'s one Python face: a
    contract that is not UTF-8 raises CPython's `UnicodeDecodeError` (the compiled loader raises the
    `PyUnicodeDecodeError` that carries it)."""

    @functools.wraps(render)
    def call(*args, **kwargs):
        try:
            return render(*args, **kwargs)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None

    return call


# J103-D5 (#316 G11): every sentence built from a contract template is rendered by the module
# compiled from `runtime-ts/src/contractrender.ts` (`_generated/contractrender.py`), as Node renders
# it: a template holds `{name}` fields and `{{` / `}}` only (anything else is one `BantamError`
# naming the template, C6), a field is `str()` of its value (C7), a record is read with `[]`,
# `.get`, `int()` and `", ".join` as CPython's builtins (C8; `contractseams.ts`), and a contract
# without the key a renderer reads raises `BantamError: contract missing key: <key>`.
schema_instruction = _decoded(_contractrender.schema_instruction)
schema_retry_feedback = _decoded(_contractrender.schema_retry_feedback)
critique_feedback = _decoded(_contractrender.critique_feedback)
json_answer_retry = _decoded(_contractrender.json_answer_retry)
loop_note = _decoded(_contractrender.loop_note)
loop_warn = _decoded(_contractrender.loop_warn)
parse_error_message = _decoded(_contractrender.parse_error_message)
validation_error_message = _decoded(_contractrender.validation_error_message)
document_manifest = _decoded(_contractrender.document_manifest)
document_page = _decoded(_contractrender.document_page)
document_unknown = _decoded(_contractrender.document_unknown)
document_offset_past_end = _decoded(_contractrender.document_offset_past_end)
bantamkit_read_unknown_part = _decoded(_contractrender.bantamkit_read_unknown_part)
document_error = _decoded(_contractrender.document_error)
document_paste = _decoded(_contractrender.document_paste)
tool_failed = _decoded(_contractrender.tool_failed)
tool_arguments = _decoded(_contractrender.tool_arguments)
tool_argument_types = _decoded(_contractrender.tool_argument_types)
# One omission's line (`test_docread` renders an unknown subject through it).
_omission_line = _decoded(_contractrender._omission_line)


# J103-D6 (#316 G11): `extract_json` and `schema_error` are compiled from
# `runtime-ts/src/contract.ts` (`_generated/contract.py`), and the caller-schema half they run (the
# dialect, the one-resource and pattern pre-scans, the schema check, every sentence) from
# `runtime-ts/src/schemacheck.ts`
# (`_generated/schemacheck.py`), as Node runs them. What stays here is what each runtime holds for
# itself (FORCED): the `jsonschema` engine (`_schema_failure`), `re` (`_re_pattern_error`,
# `_pattern_unsupported`) and the child interpreter that bounds a pattern's search.


# J103-D7: one decoder for every `extract_json` (`raw_decode` keeps no state between calls).
_DECODER = json.JSONDecoder()


def extract_json(text: str) -> dict | list:
    """The first JSON value in a model's output: a fenced block's body if there is one, else the
    text from its first `{` or `[`. Raises `ValueError` (`json.JSONDecodeError` for a malformed
    value)."""
    # J103-D7: the compiled `extract_json_source` finds the text (`contract.ts`'s `extractJson`
    # less its last step), and CPython's `raw_decode` decodes it here, the `rawDecode` row's Python
    # half: the value it builds, its `JSONDecodeError` and its `ValueError`, never tagged and
    # untagged again.
    try:
        source = _contract.extract_json_source(text)
    except PyBuiltinValueError as error:
        raise ValueError(str(error)) from None
    return _stdlib312.json_raw_decode(_DECODER, source)[0]


def schema_error(output: str, schema: dict) -> str | None:
    """Return a pointed validation error for `output`, or None if it satisfies `schema`.

    A schema the validator will not resolve (draft 3, a reference outside the one resource, a
    pattern outside the shared dialect or past its budget) returns its one sentence, so
    `validate_json` answers it instead of raising. A schema that is not one raises
    `PyJsonSchemaUnsupported` naming the keyword and the shape (F18: `jsonschema.SchemaError` with
    the metaschema's wording until J103-D6), as Node raises it.
    """
    try:
        return _contract.schema_error(output, _tagged(schema))
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


# The shape names the Node port gives a JSON value (`PyValue.t`).
_KIND = {bool: "bool", int: "int", float: "float", type(None): "null", list: "list", dict: "dict"}


class _OneSchema:
    """The resolver `jsonschema` asks for every reference (`Validator._resolver`): it knows the
    caller's one schema and nothing else, so no address in a schema is ever opened, whatever
    keyword it stands under. An address is refused with Node's sentence, and an `$id` below the
    root, which only a keyword of no dialect can still hide, moves no base."""

    def __init__(self, schema: object, draft: int) -> None:
        resource = _SPECIFICATIONS[draft].create_resource(schema)
        self._registry = referencing.Registry().with_resource("", resource)
        self._crawled = False
        self._found: dict[str, types.SimpleNamespace] = {}

    def lookup(self, ref: object) -> types.SimpleNamespace:
        if not isinstance(ref, str):
            # Draft 4's metaschema has no `$ref`, so the schema check lets `{"$ref": 3}` through.
            kind = _KIND.get(type(ref), type(ref).__name__)
            raise PyJsonSchemaUnsupported(_schemacheck.ref_not_string_sentence("$ref", kind))
        if ref and not ref.startswith("#"):
            raise PyJsonSchemaRefusal(_schemacheck.ref_outside_sentence(ref))
        if ref in self._found:
            return self._found[ref]
        if ref and not ref.startswith("#/") and not self._crawled:
            # Every anchor at once: a registry that is not crawled is searched for each.
            self._registry, self._crawled = self._registry.crawl(), True
        try:
            found = self._registry.resolver().lookup(ref or "#")
        except PointerToNowhere as e:
            sentence = _schemacheck.pointer_to_nowhere_sentence(e.ref)
            raise PyJsonSchemaRefusal(sentence) from None
        except Unresolvable:
            raise PyJsonSchemaRefusal(_schemacheck.no_such_anchor_sentence(ref[1:])) from None
        self._found[ref] = types.SimpleNamespace(contents=found.contents, resolver=self)
        return self._found[ref]

    def in_subresource(self, _subresource: object) -> _OneSchema:
        return self

    def dynamic_scope(self) -> tuple:
        return ()


_SPECIFICATIONS = {
    4: referencing.jsonschema.DRAFT4,
    6: referencing.jsonschema.DRAFT6,
    7: referencing.jsonschema.DRAFT7,
    2019: referencing.jsonschema.DRAFT201909,
    2020: referencing.jsonschema.DRAFT202012,
}
_VALIDATORS = {
    4: jsonschema.Draft4Validator,
    6: jsonschema.Draft6Validator,
    7: jsonschema.Draft7Validator,
    2019: jsonschema.Draft201909Validator,
    2020: jsonschema.Draft202012Validator,
}


def _schema_failure(instance: object, schema: object, draft: int) -> tuple | None:
    """The engine (`schemaFailure`'s Python half): `jsonschema.validate` after the compiled schema
    check, under the dialect `schemacheck.dialect_of` chose. J103-DX (the driver's row 3):
    `jsonschema`'s `check_schema` no longer runs here. Since F4 (ii) the compiled check refuses
    every shape the metaschema types, and over J103-D6's 11,657-schema corpus the metaschema
    refused none of the 3,937 the compiled check passed; it was 0.084 of validate-small's 0.115 ms.
    What it could still have refused is a `format` a checker installed in the environment asserts
    (`uri` with `rfc3987`), which Node never checks. `(path, message, instance)` of the error
    `best_match` chooses, or None; a pattern past the budget, a pointer to nowhere or an unknown
    anchor is `PyJsonSchemaRefusal` with `schemacheck`'s sentence, and so is a check that spends
    more than `schemacheck.MAX_VISITS` (`_Run`)."""
    cls = _VALIDATORS[draft]
    token = _RUN.set(_Run())
    try:
        validator = cls(schema, _resolver=_OneSchema(schema, draft))
        error = jsonschema.exceptions.best_match(validator.iter_errors(instance))
    except _PatternRefusal as e:
        raise PyJsonSchemaRefusal(str(e)) from None
    except RecursionError:
        # J103-DX (F4 (iv)): a `$ref` cycle (`{"$ref": "#"}`) or a schema past the interpreter's
        # recursion limit is answered with Node's sentence (`RangeError` there), not raised.
        raise PyJsonSchemaRefusal(_schemacheck.ref_cycle_sentence()) from None
    finally:
        _RUN.reset(token)
    if error is None:
        return None
    return list(error.absolute_path), error.message, error.instance


def _re_pattern_error(pattern: str) -> str | None:
    """`pyRePatternError`'s Python half: the message `re.compile` refuses `pattern` with
    (`re.error.msg`), or None. `OverflowError` and `ValueError` are `PyJsonSchemaUnsupported`
    `<class>: <message>`, as the port raises them."""
    try:
        re.compile(pattern)
    except re.error as e:
        return e.msg
    except (OverflowError, ValueError) as e:
        raise PyJsonSchemaUnsupported(f"{type(e).__name__}: {e}") from None
    return None


# ---- `pattern`: the dialect both runtimes share, and its clock (#131, #132) ----------------

# The opcodes `re` parses that the Node port cannot translate faithfully: look-behind
# (fixed-width here, any width in JS), backreferences (a JS backreference to a group that did
# not take part matches the empty string; here it fails), atomic groups, possessive
# quantifiers and conditional groups. Inline flags and `\N{...}` are found below.
_UNSUPPORTED_OPS = frozenset(
    {_sre.ATOMIC_GROUP, _sre.POSSESSIVE_REPEAT, _sre.GROUPREF, _sre.GROUPREF_EXISTS}
)


def _names_a_character(pattern: str) -> bool:
    """`\\N{...}` anywhere: it parses to a plain LITERAL, so the tree cannot show it."""
    i = 0
    while i < len(pattern):
        if pattern[i] == "\\":
            if pattern[i + 1 : i + 2] == "N":
                return True
            i += 2
        else:
            i += 1
    return False


def _tree_unsupported(items: object) -> bool:
    for op, av in items:  # type: ignore[attr-defined]
        if op in _UNSUPPORTED_OPS:
            return True
        if op in (_sre.ASSERT, _sre.ASSERT_NOT):
            direction, sub = av
            if direction < 0 or _tree_unsupported(sub):
                return True
        elif op is _sre.SUBPATTERN:
            _group, add_flags, del_flags, sub = av
            if add_flags or del_flags or _tree_unsupported(sub):
                return True
        elif op in (_sre.MAX_REPEAT, _sre.MIN_REPEAT):
            if _tree_unsupported(av[2]):
                return True
        elif op is _sre.BRANCH:
            if any(_tree_unsupported(sub) for sub in av[1]):
                return True
    return False


def _pattern_unsupported(pattern: str) -> bool:
    """True when `re` parses `pattern` and it uses a construct outside the shared dialect.

    A pattern `re` refuses is NOT this function's: it is left to the compiled schema check
    (`schemacheck`'s `checkPattern`, `_re_pattern_error` here). `runtime-ts/src/pyjsonschema.ts`
    (`translatePyPattern`) parses
    with `re._parser`'s own grammar and marks the same constructs, which is what makes the
    refusal one sentence on both runtimes rather than two verdicts.
    """
    # `\\N{...}` first, whatever else the pattern holds: the port has no Unicode name table,
    # so it cannot tell a defined name from an undefined one, and neither side tries to.
    if _names_a_character(pattern):
        return True
    try:
        parsed = _sre_parse.parse(pattern)
    except (re.error, OverflowError, ValueError, RecursionError):
        return False
    # `(?u)` is the default for a str pattern; any other global flag is refused.
    if parsed.state.flags & ~re.UNICODE:
        return True
    return _tree_unsupported(parsed.data)


#: The milliseconds a document's patterns may spend, in total (#132; `schemacheck`'s constant).
PATTERN_BUDGET_MS = _schemacheck.PATTERN_BUDGET_MS


class _PatternRefusal(Exception):
    """Raised out of `jsonschema` mid-validation; `schema_error` answers its sentence."""


# The search runs in a child interpreter because `re` holds the GIL for the whole of a
# search: a catastrophic pattern in a worker thread still stops the event loop that answers
# `ping` (measured: 0 ticks of the main thread during a 372 ms search). A child can be killed;
# a running `re.search` cannot be interrupted from another thread on any platform.
#
# J90-P8F: the search is CPython 3.12's on every interpreter. The parent sends `alt`, the pattern
# with each `\\B` made a never-match when the string is empty (3.14 lets `\\B` match there,
# gh-124130; `stdlib312.re_search`), and the child compiles the pattern AS GIVEN first, so a bad
# one raises what it always raised. `re.error` is reported as `error` on every interpreter: 3.13
# renamed the class `PatternError`, which `builtins` does not have.
# It says when it is ready, so that its start is charged to nobody. The alarm ends a search whose
# server is gone: the server waits `PATTERN_BUDGET_MS` at most, and stops the child itself.
_CHILD_SOURCE = """
import json, re, signal, sys
alarm = getattr(signal, "alarm", lambda seconds: None)
print("ready", flush=True)
for line in sys.stdin.buffer:
    pattern, text, alt = json.loads(line)
    alarm(5)
    try:
        re.compile(pattern)
        out = "1" if re.search(alt or pattern, text) else "0"
    except Exception as e:
        out = json.dumps(["error" if isinstance(e, re.error) else type(e).__name__, str(e)])
    alarm(0)
    sys.stdout.write(out + "\\n")
    sys.stdout.flush()
"""


class _PatternChild:
    """One long-lived `python -I -S` that answers `re.search`, restarted after a timeout."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[bytes] | None = None
        self._lines: queue.Queue[bytes | None] = queue.Queue()

    def _start(self) -> subprocess.Popen[bytes]:
        proc = subprocess.Popen(
            [sys.executable, "-I", "-S", "-c", _CHILD_SOURCE],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        lines: queue.Queue[bytes | None] = queue.Queue()

        def pump() -> None:
            assert proc.stdout is not None
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)

        threading.Thread(target=pump, daemon=True).start()
        self._proc, self._lines = proc, lines
        return proc

    def _stop(self) -> None:
        proc, self._proc = self._proc, None
        if proc is not None:
            proc.kill()
            proc.wait()

    def search(self, pattern: str, text: str, run: _Run) -> bool | None:
        """The search's truth, or None when it ran past what `run` has left of the budget (the
        child is killed). Only the search is charged: not the wait for another caller's, which
        holds the lock, nor the start of a fresh child."""
        with self._lock:
            proc = self._proc if self._proc is not None and self._proc.poll() is None else None
            if proc is None:
                self._stop()
                proc = self._start()
                if self._lines.get() is None:
                    self._stop()
                    raise RuntimeError("the pattern child did not start")
            assert proc.stdin is not None
            alt = (
                _stdlib312.without_nonboundary(pattern)
                if text == "" and "\\B" in pattern
                else None
            )
            started = time.monotonic()
            proc.stdin.write(json.dumps([pattern, text, alt]).encode("ascii") + b"\n")
            proc.stdin.flush()
            try:
                line = self._lines.get(timeout=PATTERN_BUDGET_MS / 1000 - run.searched)
            except queue.Empty:
                self._stop()
                return None
            finally:
                run.searched += time.monotonic() - started
            if line is None:
                self._stop()
                raise RuntimeError("the pattern child exited without answering")
            answer = line.decode("ascii").strip()
            if answer in ("0", "1"):
                return answer == "1"
            kind, message = _stdlib312.json_loads(answer)
            raise (re.error if kind == "error" else getattr(builtins, kind, RuntimeError))(message)


_PATTERN_CHILD = _PatternChild()


class _Run:
    """One check: the seconds its patterns took, what it has left to spend, and the price of each
    place of its schema (kept with the place, so that no other can take its `id`)."""

    __slots__ = ("left", "prices", "searched")

    def __init__(self) -> None:
        self.searched = 0.0
        self.left: int = _schemacheck.MAX_VISITS * _schemacheck.VISIT
        self.prices: dict[int, tuple[int, object]] = {}

    def spend(self, price: int) -> None:
        self.left -= price
        if self.left < 0:
            self.refuse()

    def refuse(self) -> None:
        """The same reference twice on end against one value is a circle (`inCircle` in
        `pyjsonschema.ts`). A reference is a waiting frame of the library's keyword."""
        seen: list[tuple[object, object]] = []
        at, frame = None, sys._getframe()
        while frame is not None:
            code = frame.f_code
            if code in _REFERENCES:
                instance = frame.f_locals["instance"]
                if seen and instance is not at:
                    break
                recursive = code is _legacy.recursiveRef.__code__  # its value is never read
                each = code, None if recursive else frame.f_locals[code.co_varnames[1]]
                if each in seen:
                    raise PyJsonSchemaRefusal(_schemacheck.ref_cycle_sentence())
                seen.append(each)
                at = instance
            frame = frame.f_back  # type: ignore[assignment]
        raise PyJsonSchemaRefusal(_schemacheck.too_many_visits_sentence())

    def visit(self, schema: object) -> None:
        """One place of the schema is read against one value (`visit` in `pyjsonschema.ts`)."""
        held = self.prices.get(id(schema))
        if held is None:
            held = self.prices[id(schema)] = _price(schema), schema
        self.left -= held[0]
        if self.left < 0:
            self.refuse()


_RUN: contextvars.ContextVar[_Run | None] = contextvars.ContextVar("_RUN", default=None)


class _BoundedRe:
    """`jsonschema`'s `re`, with `search` charged to the running validation.

    Outside `schema_error` (no run) it is `re` itself. Installed on the three `jsonschema`
    modules that call `re.search` on a schema's pattern, so every keyword that searches —
    `pattern`, `patternProperties`, `additionalProperties`, `unevaluatedProperties` — is
    bounded without re-implementing any of them.
    """

    def __getattr__(self, name: str) -> object:
        return getattr(re, name)

    def search(self, pattern: object, string: object, flags: int = 0) -> object:
        run = _RUN.get()
        if run is None or flags or not isinstance(pattern, str) or not isinstance(string, str):
            return _stdlib312.re_search(pattern, string, flags)
        # J103-DX (F4 (iii)): a `patternProperties` key `re` refuses reaches the search only under
        # draft 4 (its metaschema asserts no `format: regex` there); it is the schema check's
        # sentence, as Node's `compilePyPattern` raises it, not a raw `re.error`.
        message = _re_pattern_error(pattern)
        if message is not None:
            sentence = _schemacheck.pattern_not_regex_sentence(pattern, message)
            raise PyJsonSchemaUnsupported(sentence)
        spent = run.searched >= PATTERN_BUDGET_MS / 1000
        found = None if spent else _PATTERN_CHILD.search(pattern, string, run)
        if found is None:
            raise _PatternRefusal(_schemacheck.pattern_budget_sentence(pattern))
        return found


def _value_key(value: object) -> object:
    """`schemacheck.value_key` over the values `json` builds: equal for what JSON calls equal."""
    if isinstance(value, bool):
        return bool, value
    if isinstance(value, list):
        return list, tuple(map(_value_key, value))
    if isinstance(value, dict):
        return dict, frozenset((name, _value_key(each)) for name, each in value.items())
    return "NaN" if value != value else (type(value) is str, value)


def _uniq(container: list) -> bool:
    """`uniqueItems` in one pass, where `jsonschema` compares objects pair by pair."""
    run = _RUN.get()
    if run is not None:
        _spend_on_twins(run, container)
    kinds = set(map(type, container))
    if kinds <= {int, str, type(None)}:
        return len(set(container)) == len(container)
    return len(set(map(_value_key, container))) == len(container)


# ---- what a check may cost: `pyjsonschema.ts` spends the same at the same places ------------

_VISIT = _schemacheck.VISIT
_VISIT_BOOL = _schemacheck.VISIT_BOOL
_LOOK = _schemacheck.LOOK
_UNIQUE = _schemacheck.UNIQUE
_COMPARED = _schemacheck.COMPARED
_READ = _schemacheck.READ
_ERROR = _schemacheck.ERROR
_ERROR_CHARACTER = _schemacheck.ERROR_CHARACTER
_ERROR_PASSED = _schemacheck.ERROR_PASSED


def _price_of_value(value: object) -> int:
    price = _schemacheck.COMPARE
    if isinstance(value, str):
        price += len(value) // _COMPARED
    elif isinstance(value, list):
        price += sum(map(_price_of_value, value))
    elif isinstance(value, dict):
        price += sum(len(name) // _COMPARED for name in value)
        price += sum(map(_price_of_value, value.values()))
    return price


def _price_of_names(value: object) -> int:
    if not isinstance(value, list):
        return 0
    texts = sum(len(each) // _COMPARED for each in value if isinstance(each, str))
    return _LOOK * len(value) + texts


def _price(schema: object) -> int:
    """The price of reading one place of the schema, whatever the value: `priceOf` on Node."""
    if not isinstance(schema, dict):
        return _VISIT_BOOL
    price = _VISIT + _LOOK * len(schema)
    for keyword, value in schema.items():
        if keyword in ("const", "enum"):
            price += _price_of_value(value)
        elif keyword in ("required", "type"):
            price += _price_of_names(value)
        elif keyword == "$schema" and isinstance(value, str):
            price += _READ * len(value)
        elif keyword in _NAMED and isinstance(value, dict):
            price += _price_of_names(list(value)) + sum(map(_price_of_names, value.values()))
    return price


_NAMED = frozenset(
    ("properties", "patternProperties", "dependentRequired", "dependentSchemas", "dependencies")
)


#: A whole number past this is long.
_LONG = 1 << 64


def _spend_on_twins(run: _Run, value: object) -> None:
    price = _UNIQUE
    if isinstance(value, str):
        price += len(value)
    elif type(value) is int:
        price += (value.bit_length() + 3) // 4 if abs(value) > _LONG else 0
    elif isinstance(value, list):
        for each in value:
            if type(each) is str:
                price += _UNIQUE + len(each)
            elif type(each) is int and -_LONG <= each <= _LONG:
                price += _UNIQUE
            else:
                _spend_on_twins(run, each)
    elif isinstance(value, dict):
        price += sum(map(len, value))
        for each in value.values():
            _spend_on_twins(run, each)
    run.spend(price)


def _counting(cls: type) -> None:
    """Have `cls` spend for each place it reads: `descend` reads one, and `iter_errors` the root or
    one that `is_valid` asks about. Outside `schema_error` (no run) they are what they were."""
    descend_, iter_errors_ = cls.descend, cls.iter_errors  # type: ignore[attr-defined]

    def descend(self, instance, schema, path=None, schema_path=None, resolver=None):  # type: ignore[no-untyped-def]
        run = _RUN.get()
        if run is not None:
            run.visit(schema)
        return descend_(self, instance, schema, path, schema_path, resolver)

    def iter_errors(self, instance, *args):  # type: ignore[no-untyped-def]
        run = _RUN.get()
        if run is not None:
            run.visit(self.schema)
        return iter_errors_(self, instance, *args)

    cls.descend, cls.iter_errors = descend, iter_errors  # type: ignore[attr-defined]


def _counting_errors(cls: type) -> None:
    """An error costs its sentence, and each place that it passes (`_set`) on its way out."""
    init_, set_ = cls.__init__, cls._set  # type: ignore[attr-defined, misc]

    def __init__(self, message, *args, **kwargs):  # type: ignore[no-untyped-def]
        run = _RUN.get()
        if run is not None:
            run.spend(_ERROR + _ERROR_CHARACTER * len(message))
        init_(self, message, *args, **kwargs)

    def _set(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        run = _RUN.get()
        if run is not None:
            run.spend(_ERROR_PASSED)
        set_(self, *args, **kwargs)

    cls.__init__, cls._set = __init__, _set  # type: ignore[attr-defined, misc]


def _counting_walk(walk):  # type: ignore[no-untyped-def]
    """`find_evaluated_…_by_schema`, which reads the schema once more. What it finds is a set, for
    its caller asks after each part of the value."""

    def counted(validator, instance, schema):  # type: ignore[no-untyped-def]
        run = _RUN.get()
        if run is not None:
            run.spend(_LOOK * len(instance) + _VISIT_BOOL)
            if isinstance(schema, dict):
                run.visit(schema)
        return set(walk(validator, instance, schema))

    return counted


def _extras(instance: dict, schema: dict) -> list:
    """`find_additional_properties`, sorted: the library makes a set of it, whose order is another
    one in each process, and with it the first error."""
    run = _RUN.get()
    if run is not None:
        run.spend(_LOOK * len(instance) + _READ * sum(map(len, instance)))
    return sorted(_find_extras(instance, schema))


_keywords, _legacy, _utils = (
    importlib.import_module(f"jsonschema.{name}")
    for name in ("_keywords", "_legacy_keywords", "_utils")
)
_REFERENCES = frozenset(
    each.__code__ for each in (_keywords.ref, _keywords.dynamicRef, _legacy.recursiveRef)
)
_find_extras = _utils.find_additional_properties
_keywords.find_additional_properties = _extras  # type: ignore[attr-defined]
_keywords.set = dict.fromkeys  # type: ignore[attr-defined]
_keywords.uniq = _uniq  # type: ignore[attr-defined]
for _name in ("find_evaluated_item_indexes_by_schema", "find_evaluated_property_keys_by_schema"):
    _walk = _counting_walk(getattr(_utils, _name))
    setattr(_utils, _name, _walk)
    setattr(_keywords, _name, _walk)
    setattr(_legacy, _name, _counting_walk(getattr(_legacy, _name)))
for _module in (_keywords, _utils, _legacy):
    _module.re = _BoundedRe()  # type: ignore[attr-defined]
for _cls in (jsonschema.Draft3Validator, *_VALIDATORS.values()):
    _counting(_cls)
_counting_errors(jsonschema.exceptions._Error)


def render_evidence(messages: list[Message], budget: int = 4096) -> str:
    """Tool call/observation pairs from a run's transcript, as critic-readable lines."""
    records = [
        {
            "role": message.role,
            "content": message.content,
            "tool_call_id": message.tool_call_id,
            "tool_calls": [
                {"id": tc.id, "name": tc.name, "arguments": tc.arguments}
                for tc in message.tool_calls
            ],
        }
        for message in messages
    ]
    return _render_evidence(records, budget)


_render_evidence = _decoded(_contractrender.render_evidence)
