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
from re import _constants as _sre
from re import _parser as _sre_parse

import jsonschema
from jsonschema import _keywords as _jsonschema_keywords
from jsonschema.exceptions import _WrappedReferencingError
from referencing.exceptions import NoSuchAnchor, PointerToNowhere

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


def _draft4_ref(validator, ref, instance, schema):  # type: ignore[no-untyped-def]
    """Draft 4's `$ref`, with the one refusal the Node port raises for a reference that is not a
    string (`schemacheck.ref_not_string_sentence`). Draft 4's metaschema has no `$ref`, so the
    schema check lets `{"$ref": 3}` through and the lookup meets it lazily: `referencing` raised
    `AttributeError: 'int' object has no attribute 'startswith'` until J103-DX (F4 (iii))."""
    if not isinstance(ref, str):
        kind = _KIND.get(type(ref), type(ref).__name__)
        raise PyJsonSchemaUnsupported(_schemacheck.ref_not_string_sentence("$ref", kind))
    return _jsonschema_keywords.ref(validator, ref, instance, schema)


_VALIDATORS = {
    4: jsonschema.validators.extend(jsonschema.Draft4Validator, {"$ref": _draft4_ref}),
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
    anchor is `PyJsonSchemaRefusal` with `schemacheck`'s sentence."""
    cls = _VALIDATORS[draft]
    token = _PATTERN_CLOCK.set([0.0])
    try:
        error = jsonschema.exceptions.best_match(cls(schema).iter_errors(instance))
    except _PatternRefusal as e:
        raise PyJsonSchemaRefusal(str(e)) from None
    except RecursionError:
        # J103-DX (F4 (iv)): a `$ref` cycle (`{"$ref": "#"}`) or a schema past the interpreter's
        # recursion limit is answered with Node's sentence (`RangeError` there), not raised.
        raise PyJsonSchemaRefusal(_schemacheck.ref_cycle_sentence()) from None
    except _WrappedReferencingError as e:
        wrapped = e._wrapped
        if isinstance(wrapped, PointerToNowhere):
            sentence = _schemacheck.pointer_to_nowhere_sentence(wrapped.ref)
            raise PyJsonSchemaRefusal(sentence) from None
        if isinstance(wrapped, NoSuchAnchor):
            sentence = _schemacheck.no_such_anchor_sentence(wrapped.anchor)
            raise PyJsonSchemaRefusal(sentence) from None
        raise
    finally:
        _PATTERN_CLOCK.reset(token)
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
_CHILD_SOURCE = """
import json, re, sys
for line in sys.stdin.buffer:
    pattern, text, alt = json.loads(line)
    try:
        re.compile(pattern)
        out = "1" if re.search(alt or pattern, text) else "0"
    except Exception as e:
        out = json.dumps(["error" if isinstance(e, re.error) else type(e).__name__, str(e)])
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

    def search(self, pattern: str, text: str, timeout: float) -> bool | None:
        """The search's truth, or None when it ran past `timeout` seconds (the child is killed)."""
        with self._lock:
            proc = self._proc if self._proc is not None and self._proc.poll() is None else None
            if proc is None:
                self._stop()
                proc = self._start()
            assert proc.stdin is not None
            alt = (
                _stdlib312.without_nonboundary(pattern)
                if text == "" and "\\B" in pattern
                else None
            )
            proc.stdin.write(json.dumps([pattern, text, alt]).encode("ascii") + b"\n")
            proc.stdin.flush()
            try:
                line = self._lines.get(timeout=timeout)
            except queue.Empty:
                self._stop()
                return None
            if line is None:
                self._stop()
                raise RuntimeError("the pattern child exited without answering")
            answer = line.decode("ascii").strip()
            if answer in ("0", "1"):
                return answer == "1"
            kind, message = _stdlib312.json_loads(answer)
            raise (re.error if kind == "error" else getattr(builtins, kind, RuntimeError))(message)


_PATTERN_CHILD = _PatternChild()
_PATTERN_CLOCK: contextvars.ContextVar[list[float] | None] = contextvars.ContextVar(
    "_PATTERN_CLOCK", default=None
)


class _BoundedRe:
    """`jsonschema`'s `re`, with `search` charged to the running validation's clock.

    Outside `schema_error` (no clock) it is `re` itself. Installed on the three `jsonschema`
    modules that call `re.search` on a schema's pattern, so every keyword that searches —
    `pattern`, `patternProperties`, `additionalProperties`, `unevaluatedProperties` — is
    bounded without re-implementing any of them.
    """

    def __getattr__(self, name: str) -> object:
        return getattr(re, name)

    def search(self, pattern: object, string: object, flags: int = 0) -> object:
        clock = _PATTERN_CLOCK.get()
        if clock is None or flags or not isinstance(pattern, str) or not isinstance(string, str):
            return _stdlib312.re_search(pattern, string, flags)
        # J103-DX (F4 (iii)): a `patternProperties` key `re` refuses reaches the search only under
        # draft 4 (its metaschema asserts no `format: regex` there); it is the schema check's
        # sentence, as Node's `compilePyPattern` raises it, not a raw `re.error`.
        message = _re_pattern_error(pattern)
        if message is not None:
            sentence = _schemacheck.pattern_not_regex_sentence(pattern, message)
            raise PyJsonSchemaUnsupported(sentence)
        remaining = PATTERN_BUDGET_MS / 1000 - clock[0]
        if remaining <= 0:
            raise _PatternRefusal(_schemacheck.pattern_budget_sentence(pattern))
        started = time.monotonic()
        try:
            found = _PATTERN_CHILD.search(pattern, string, remaining)
        finally:
            clock[0] += time.monotonic() - started
        if found is None:
            raise _PatternRefusal(_schemacheck.pattern_budget_sentence(pattern))
        return found


for _module in ("jsonschema._keywords", "jsonschema._utils", "jsonschema._legacy_keywords"):
    importlib.import_module(_module).re = _BoundedRe()  # type: ignore[attr-defined]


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
