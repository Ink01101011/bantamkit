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
from collections.abc import Iterator
from re import _constants as _sre
from re import _parser as _sre_parse

import jsonschema
from jsonschema.exceptions import _WrappedReferencingError
from referencing.exceptions import NoSuchAnchor, PointerToNowhere

from bantamkit.client import Message
from bantamkit.textutil import truncate

from . import stdlib312 as _stdlib312
from ._generated import contractdoc as _contractdoc
from ._generated import contractrender as _contractrender
from ._generated._ts2py_adapters import PyUnicodeDecodeError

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
# `render_evidence` stays here until job G's `Message` type (J103-G2).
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


def _unfenced(text: str) -> str:
    """The text `extract_json` searches: stripped, and the first fenced block's body if any."""
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.DOTALL)
    if fence:
        text = fence.group(1).strip()
    return text


def extract_json(text: str) -> dict | list:
    text = _unfenced(text)
    start_brace = text.find("{")
    start_bracket = text.find("[")
    if start_brace == -1 and start_bracket == -1:
        raise ValueError("no JSON object found in output")
    elif start_brace == -1:
        start = start_bracket
    elif start_bracket == -1:
        start = start_brace
    else:
        start = min(start_brace, start_bracket)
    obj, _ = _stdlib312.json_raw_decode(json.JSONDecoder(), text[start:])
    return obj


_REF_KEYWORDS = ("$ref", "$dynamicRef", "$recursiveRef")
# The keywords whose value holds subschemas, in ANY dialect — the walk the pre-scan takes.
# `runtime-ts/src/pyjsonschema.ts` (`subschemas`) is the same walk in the same order, which
# is what makes the two refusal sentences name the same place.
_WALK_SUBSCHEMA = frozenset(
    {
        "additionalItems",
        "additionalProperties",
        "contains",
        "else",
        "if",
        "items",
        "not",
        "propertyNames",
        "then",
        "unevaluatedItems",
        "unevaluatedProperties",
    }
)
_WALK_MAP = frozenset(
    {"$defs", "definitions", "dependencies", "dependentSchemas", "patternProperties", "properties"}
)
_WALK_LIST = frozenset({"allOf", "anyOf", "oneOf", "prefixItems"})


def _subschemas(schema: object, path: str = "") -> Iterator[tuple[str, dict]]:
    """Every subschema of `schema`, root first, in document order, with its path.

    Structural, not blind: a PROPERTY named `$ref` is not a reference, and this walk never
    mistakes it for one.
    """
    if not isinstance(schema, dict):
        return
    yield path, schema
    for k, v in schema.items():
        at = k if path == "" else f"{path}/{k}"
        if k == "items" and isinstance(v, list):
            for i, x in enumerate(v):
                yield from _subschemas(x, f"{at}/{i}")
        elif k in _WALK_SUBSCHEMA:
            yield from _subschemas(v, at)
        elif k in _WALK_MAP and isinstance(v, dict):
            for n, x in v.items():
                yield from _subschemas(x, f"{at}/{n}")
        elif k in _WALK_LIST and isinstance(v, list):
            for i, x in enumerate(v):
                yield from _subschemas(x, f"{at}/{i}")


def _draft3_sentence(uri: str) -> str:
    return (
        f"the schema's $schema {json.dumps(uri)} names draft 3, which this validator does not "
        "support (draft-04, draft-06, draft-07, 2019-09 and 2020-12 are)"
    )


def _names_draft3(uri: object) -> bool:
    if not isinstance(uri, str):
        return False
    found = jsonschema.validators.validator_for({"$schema": uri}, default=None)
    return found is jsonschema.Draft3Validator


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

    A pattern `re` refuses is NOT this function's: it is left to `check_schema`, which raises
    where it always raised. `runtime-ts/src/pyjsonschema.ts` (`translatePyPattern`) parses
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


def _clip(text: str, limit: int = 200) -> str:
    """At most `limit` codepoints of `text`, then `…(N more)` (#153)."""
    if len(text) <= limit:
        return text
    return f"{text[:limit]}…({len(text) - limit} more)"


def _unsupported_pattern_sentence(pattern: str) -> str:
    return (
        f"the pattern {_clip(repr(pattern))} is not supported: this validator refuses inline "
        "flags, look-behind, backreferences, atomic groups, possessive quantifiers, "
        "conditional groups and \\N{...} escapes"
    )


PATTERN_BUDGET_MS = 500


def _pattern_budget_sentence(pattern: str) -> str:
    return (
        f"the pattern {_clip(repr(pattern))} did not finish within the {PATTERN_BUDGET_MS} ms "
        "this validator allows a document's patterns; rewrite it so it cannot backtrack "
        "catastrophically, as (a+)+$ does"
    )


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
        remaining = PATTERN_BUDGET_MS / 1000 - clock[0]
        if remaining <= 0:
            raise _PatternRefusal(_pattern_budget_sentence(pattern))
        started = time.monotonic()
        try:
            found = _PATTERN_CHILD.search(pattern, string, remaining)
        finally:
            clock[0] += time.monotonic() - started
        if found is None:
            raise _PatternRefusal(_pattern_budget_sentence(pattern))
        return found


for _module in ("jsonschema._keywords", "jsonschema._utils", "jsonschema._legacy_keywords"):
    importlib.import_module(_module).re = _BoundedRe()  # type: ignore[attr-defined]


def _unsupported_schema(schema: dict) -> str | None:
    """The one sentence BOTH runtimes answer for a schema the validator will not resolve.

    `jsonschema` resolves a `$ref` against a base URI and a registry; the Node port resolves
    it inside the one resource a caller schema is (`pyjsonschema.ts`, module header). So
    that the two never disagree, the reference narrows itself to the same rule BEFORE
    `jsonschema.validate` runs, eagerly and in document order: draft 3 anywhere, a reference
    that is not fragment-only, an embedded `$id` (`id` under draft 4) beside any reference.
    Each is answered as `{valid: false, feedback}` rather than raised — a model handed the
    sentence can act on it (#125). A pointer to nowhere or an unknown anchor is found
    lazily, from the `referencing` exceptions, in `schema_error`.
    """
    # `validator_for` on a non-string `$schema` raises (AttributeError) — both runtimes raise.
    cls = jsonschema.validators.validator_for(schema)
    if cls is jsonschema.Draft3Validator:
        return _draft3_sentence(schema["$schema"])
    id_key = "id" if cls is jsonschema.Draft4Validator else "$id"
    refs: list[tuple[str, str]] = []
    ids: list[str] = []
    for path, sub in _subschemas(schema):
        if path != "":
            if _names_draft3(sub.get("$schema")):
                return _draft3_sentence(sub["$schema"])
            if isinstance(sub.get(id_key), str):
                ids.append(path)
        for k in _REF_KEYWORDS:
            v = sub.get(k)
            if isinstance(v, str):
                refs.append((k, v))
    for k, v in refs:
        # `$recursiveRef`'s value is never read by the reference, so it is never judged.
        if k != "$recursiveRef" and v != "" and not v.startswith("#"):
            return (
                f"the reference {json.dumps(v)} cannot be resolved: only references into this "
                'schema ("#", "#/..." and "#name") are supported'
            )
    if refs and ids:
        return (
            f'the schema declares "{id_key}" at {ids[0]}; references are only resolved in a '
            "schema with a single resource"
        )
    # #131: every `pattern` and `patternProperties` key, in document order.
    for _path, sub in _subschemas(schema):
        candidates = []
        if isinstance(sub.get("pattern"), str):
            candidates.append(sub["pattern"])
        if isinstance(sub.get("patternProperties"), dict):
            candidates.extend(sub["patternProperties"])
        for candidate in candidates:
            if isinstance(candidate, str) and _pattern_unsupported(candidate):
                return _unsupported_pattern_sentence(candidate)
    return None


def schema_error(output: str, schema: dict) -> str | None:
    """Return a pointed validation error for `output`, or None if it satisfies `schema`.

    A schema the validator will not resolve (see `_unsupported_schema`) returns its one
    sentence here too, so `validate_json` answers it instead of raising.
    """
    try:
        # #152: a whole-text JSON document of any type first — `"x"`, `1.0` and `null` are
        # JSON texts — and only then the object/array search `extract_json` does.
        data = _stdlib312.json_loads(_unfenced(output))
    except ValueError:
        try:
            data = extract_json(output)
        except ValueError as e:
            return parse_error_message(e)
    if isinstance(schema, dict):
        refusal = _unsupported_schema(schema)
        if refusal is not None:
            return refusal
    token = _PATTERN_CLOCK.set([0.0])
    try:
        jsonschema.validate(data, schema)
    except _PatternRefusal as e:
        return str(e)
    except jsonschema.ValidationError as e:
        where = "/".join(str(p) for p in e.absolute_path) or "root"
        return validation_error_message(_clip(where), _clip_detail(e.message, e.instance))
    except _WrappedReferencingError as e:
        wrapped = e._wrapped
        if isinstance(wrapped, PointerToNowhere):
            ref = json.dumps("#" + wrapped.ref)
            return f"the reference {ref} points at nothing in this schema"
        if isinstance(wrapped, NoSuchAnchor):
            anchor = json.dumps("#" + wrapped.anchor)
            return f"the reference {anchor} names no anchor in this schema"
        raise
    finally:
        _PATTERN_CLOCK.reset(token)
    return None


def _clip_detail(message: str, instance: object) -> str:
    """#153: the offending value quoted at most 200 codepoints, the sentence at most 1000.

    Every `repr` of the instance in the message is clipped first, so a `maxLength` failure on a
    1 MiB string still says `is too long`; the whole sentence is then capped, which bounds the
    values a message quotes that are PARTS of the instance (an unexpected property's name).
    """
    quoted = repr(instance)
    if len(quoted) > 200:
        message = message.replace(quoted, _clip(quoted))
    return _clip(message, 1000)


def render_evidence(messages: list[Message], budget: int = 4096) -> str:
    """Tool call/observation pairs from a run's transcript, as critic-readable lines."""
    contract = load_contract()
    lines = []
    consumed: set[int] = set()
    for position, message in enumerate(messages):
        for tc in message.tool_calls:
            observation = contract["evidence_no_observation"]
            for later in range(position + 1, len(messages)):
                candidate = messages[later]
                if (
                    later not in consumed
                    and candidate.role == "tool"
                    and candidate.tool_call_id == tc.id
                ):
                    observation = candidate.content
                    consumed.add(later)
                    break
            lines.append(
                contract["evidence_line"].format(
                    name=tc.name,
                    arguments=json.dumps(tc.arguments),
                    observation=observation,
                )
            )
    if not lines:
        return contract["evidence_empty"]
    return truncate("\n".join(lines), budget)
