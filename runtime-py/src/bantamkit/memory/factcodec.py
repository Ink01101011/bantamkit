"""The fact-file codec runtime-py reads and writes through: the GENERATED one, alone (R5, #316).

`bantamkit._generated.factfile` and `bantamkit._generated.pyyaml` are compiled by `tools/ts2py`
from `runtime-ts/src/memory/factfile.ts` and `pyyaml.ts`, the codec the Node server uses, so
both runtimes read and write a fact file through ONE source. This module is the seam between
that code and the Python API (`Fact` of Python values, `load_frontmatter`).

THE CODEC ALONE (owner ruling R5, 2026-12-11; J103-B1). From #315 (2026-11-15) to 0.40.x a
frontmatter the codec refused was read by PyYAML instead, and a fact the codec could not write was
written by `yaml.safe_dump`. Both fallbacks are gone: Python reads, refuses and writes exactly as
the generated codec does, which is what Node does. A file only PyYAML read (an anchor, a tag, a
flow mapping, a nested or multi-line flow sequence, a non-text key, `<<`) is refused by name with
the codec's `FactParseError` sentence (`malformed fact file <name>: ...` in the store), and a
value the codec cannot write (a collection that appears twice, an array-index key in a nested
mapping, a set, a tuple, bytes) is refused with its `YamlEmitError` sentence. The one exception
is the named `!!set` HOLD below, which the owner has not ruled yet (Q4).

THE ADAPTER IS NOT A SECOND CODEC. The generated code holds a `PyScalar` (`pyyaml.ts`) where
Python holds an `int`, `bool`, `float`, `date` or `datetime`; the store, the index and every reply
are written against Python's values, so `_native` turns each one into the Python value it stands
for and `_scalar` turns a Python value back. The keys stay the codec's: a key YAML would resolve
to a non-string (`yes:`, `null:`) is its text, as on Node.
"""

from __future__ import annotations

import math
import re
from datetime import date, datetime
from typing import TYPE_CHECKING, Any

from bantamkit import stdlib312 as _stdlib312
from bantamkit._generated import factfile as _gen
from bantamkit._generated import pyyaml as _genyaml

if TYPE_CHECKING:
    from .store import Fact

# The frontmatter keys a fact owns; every other key rides in `Fact.extra` (`store.OWNED_KEYS`).
_OWNED = frozenset(_gen.OWNED_KEYS)


class _Unheld(Exception):
    """A value the generated codec's shape cannot hold the way Python holds it."""


# ------------------------------------------------------------------------------------ read


def load_frontmatter(text: str) -> Any:
    """The frontmatter `text` as Python values: the generated codec's read, converted.

    A refusal is the codec's `FactParseError` (a `_JsError`, Node's sentence). An EMPTY answer
    (`''`, a comment-only text) is `None`, as `yaml.safe_load` answered it, because `None` is
    what the store's `frontmatter is not a mapping` sentence is about. The `!!set` hold (below)
    is the one document this does not read with the codec.
    """
    from .store import well_formed_frontmatter

    held = _READ.get(text)
    if held is not None:
        return _fresh(held)
    try:
        meta = _gen.parse_frontmatter(text)
    except Exception:  # noqa: BLE001 -- a JS throw lowers to several types; any is a refusal
        if set_hold(text):
            return _set_hold_load(text)
        raise
    if not meta:
        return None
    # The store's own normalisation as well as the codec's (#212): idempotent, and it is the one
    # every other reader of a frontmatter in this package applies.
    value = well_formed_frontmatter(text, _native_mapping(meta))
    _remember(text, value)
    return _fresh(value)


# J86-5: THE READ CACHE. The generated read costs ~7x libyaml's (docs/roadmap-1.0.0.md, #315), and
# one process reads the same unchanged file many times: a SessionStart hook parses 316 frontmatters
# for ~190 files, and the MCP server re-reads every fact on every save. The answer is a function of
# the frontmatter TEXT alone, so it is keyed by the text itself -- not by path and mtime, which a
# same-size edit inside one mtime tick would fool -- and a hit is the answer a fresh parse gives.
# Every hit is a fresh copy of the lists and dicts (scalars are immutable), so no caller can change
# what the next one reads. Only the generated codec's answers are kept; a held `!!set` read is read
# again each time. Bounded: emptied when full, and a long text is never kept. Full is EITHER bound
# (J86-R finding 5a): 4096 entries, or 4 MiB of key text as `sys.getsizeof` counts it.
_READ: dict[str, Any] = {}
_READ_ENTRIES = 4096
_READ_LONGEST = 1 << 15
_READ_BYTES = 4 << 20
_READ_SIZE = 0  # `sys.getsizeof` of every key in `_READ`, summed


def _remember(text: str, value: Any) -> None:
    import sys

    global _READ_SIZE
    if len(text) > _READ_LONGEST:
        return
    size = sys.getsizeof(text)
    if len(_READ) >= _READ_ENTRIES or _READ_SIZE + size > _READ_BYTES:
        _READ.clear()
        _READ_SIZE = 0
    _READ[text] = _fresh(value)
    _READ_SIZE += size


def _fresh(value: Any) -> Any:
    """`value` with every list and dict rebuilt; the scalars the codec yields are immutable."""
    if isinstance(value, dict):
        return {k: _fresh(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_fresh(v) for v in value]
    return value


def safe_load(text: str) -> Any:
    """`yaml.safe_load(text)`, a timestamp's `datetime` range sentence in CPython 3.12's spelling.

    NOT a fact-file read (those are the codec's): the agent library's own YAML (`divergence`) and
    the `!!set` hold call it. PyYAML builds `date`/`datetime`/`timezone` from a plain timestamp,
    and the `ValueError` a bad one raises is CPython's own text, which 3.14 rewrote (gh-109798),
    so it is re-spelled here as 3.12 spells it (`stdlib312`). PyYAML is imported here, on call.
    """
    import yaml

    try:
        return yaml.safe_load(text)
    except ValueError as e:
        pinned = _stdlib312.pin_datetime_error(e)
        if pinned is e:
            raise
        raise pinned from None


def _native_mapping(meta: dict) -> dict:
    return {key: _native(value) for key, value in meta.items()}


def _native(value: Any) -> Any:
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, list):
        return [_native(v) for v in value]
    if isinstance(value, dict):
        return _native_mapping(value)
    if isinstance(value, _genyaml.PyScalar):
        kind, text = value.pyType, value.text
        if kind == "bool":
            native: Any = text == "True"
        elif kind == "int":
            native = int(text)
        elif kind == "float":
            native = float(text)
        elif kind == "datetime.date":
            native = date.fromisoformat(text)
        elif kind == "datetime.datetime":
            native = datetime.fromisoformat(text)
        else:
            raise _Unheld(f"no Python value for a generated {kind}")
        if type(native).__name__ != kind.rpartition(".")[2] or str(native) != text:
            raise _Unheld(f"{kind} {text!r} does not convert back exactly")
        return native
    raise _Unheld(f"no Python value for a generated {type(value).__name__}")


# ---------------------------------------------------------------------- the `!!set` HOLD (Q4)
#
# BLOCKED-ON-OWNER (PLAN.md Q4, RULINGS-2026-12-11 R6; J103-B1 keeps it, J103-B5 removes it).
# A hand-edited `!!set` value: 0.40.x and every release since #315 read it with PyYAML (a Python
# `set`), Node refuses the file by the `!` indicator. The owner has not chosen which answer, and
# dropping the PyYAML fallback alone would choose Node's. So a document the codec refuses ONLY
# because of `!!set` values keeps today's Python answer (PyYAML's read): every `!!set` value is
# replaced with a plain scalar and the codec reads the result -- if it still refuses, some other
# construct is out of the language and the codec's own refusal stands (R5). Only these two
# spellings are held: `key: !!set {a, b}` / `- !!set {...}` on one line (no nested brackets), and
# `key: !!set` followed by indented `? item` lines. Any other `!!set` takes the R5 path.

_SET_FLOW = re.compile(r"^(.*?(?::|-)[ \t]+)!!set[ \t]+\{[^{}\[\]\n]*\}[ \t]*$", re.MULTILINE)
_SET_BLOCK = re.compile(r"^(.*?:)[ \t]+!!set[ \t]*\n(?:[ \t]+\?[^\n]*(?:\n|\Z))+", re.MULTILINE)


def set_hold(text: str) -> bool:
    """True when the codec refuses `text` only for its `!!set` values (THE HOLD, Q4)."""
    if "!!set" not in text:
        return False
    plain = _SET_BLOCK.sub(lambda m: f"{m.group(1)} x\n", text)
    plain = _SET_FLOW.sub(lambda m: f"{m.group(1)}x", plain)
    if "!!set" in plain:
        return False
    try:
        _gen.parse_frontmatter(plain)
    except Exception:  # noqa: BLE001 -- another construct the codec refuses: not held
        return False
    return True


def _set_hold_load(text: str) -> Any:
    """THE HOLD's read: `yaml.safe_load`, as 0.40.x read a fact file (libyaml when present; a
    refusal in the pure loader's words), normalised as the store normalises a frontmatter."""
    import yaml

    from .store import well_formed_frontmatter

    loader = getattr(yaml, "CSafeLoader", None)
    if loader is not None:
        try:
            return well_formed_frontmatter(text, yaml.load(text, Loader=loader))  # noqa: S506 -- SAFE
        except Exception:  # noqa: BLE001 -- the pure loader decides what a refusal says
            pass
    return well_formed_frontmatter(text, safe_load(text))


# ----------------------------------------------------------------------------------- write


def fact_text(fact: Fact) -> str:
    """The bytes `_write_fact` writes for `fact`: the generated `format_fact` of its values.

    A value the codec cannot write is refused with the codec's `YamlEmitError` sentence, as on
    Node: a collection that appears twice (one held object for every appearance, so the codec's
    own check sees it), an array-index key in a nested mapping, and any value that is not a
    `str`, `None`, a `list`, a `dict` or one of the five scalars PyYAML's `SafeRepresenter`
    writes plain (a `set`, a `tuple`, `bytes`, an object), which reaches the codec as it is.
    """
    memo: dict[int, Any] = {}
    held = {
        "name": _scalar(fact.name, memo),
        "description": _scalar(fact.description, memo),
        "type": _scalar(fact.type, memo),
        "created": _scalar(fact.created, memo),
        "last_recalled": _scalar(fact.last_recalled, memo),
        "links": _scalar(fact.links, memo),
        "keywords": _scalar(fact.keywords, memo),
        "outcome": _scalar(fact.outcome, memo),
        "status": _scalar(fact.status, memo),
        "extra": [[k, _scalar(v, memo)] for k, v in fact.extra.items() if k not in _OWNED],
        "body": fact.body,
    }
    return _gen.format_fact(held)


def _scalar(value: Any, memo: dict[int, Any]) -> Any:
    """`value` as the generated codec holds it. `memo` maps each collection (and date object)
    met so far to its held value, so one met twice is ONE held object, as it was one object."""
    if value is None or type(value) is str:
        return value
    key = id(value)
    if key in memo:
        return memo[key]
    if type(value) is list:
        out: Any = []
        memo[key] = out
        out.extend(_scalar(v, memo) for v in value)
        return out
    if type(value) is dict:
        out = {}
        memo[key] = out
        for k, v in value.items():
            out[k] = _scalar(v, memo)
        return out
    if type(value) in (bool, int, float, date, datetime):
        spelling = _plain_spelling(value)
        held = _genyaml.construct_plain(spelling)
        if not isinstance(held, _genyaml.PyScalar) or held.yaml != spelling:
            # Not reached for any value of these five types measured (J103-B1 sweep); were it
            # reached, the value goes to the codec as it is, and the codec refuses it.
            return value
        memo[key] = held
        return held
    return value


def _plain_spelling(value: Any) -> str:
    """`SafeRepresenter`'s scalar for a bool, int, float, date or datetime (PyYAML 6.0.3)."""
    kind = type(value)
    if kind is bool:
        return "true" if value else "false"
    if kind is int:
        return str(value)
    if kind is float:
        if math.isnan(value):
            return ".nan"
        if math.isinf(value):
            return ".inf" if value > 0 else "-.inf"
        text = repr(value).lower()
        return text.replace("e", ".0e", 1) if "." not in text and "e" in text else text
    if kind is datetime:
        return value.isoformat(" ")
    if kind is date:
        return value.isoformat()
    raise _Unheld(f"cannot hold a {kind.__name__}")


# ------------------------------------------------------------- the generated store's seam (J89-4b)
#
# #316 G3 U2: `memory/store` is generated from `store.ts`, which reads a frontmatter with
# `parseFrontmatter` and writes a fact with `formatFact`. In Python both reach the store through the
# two functions below (the `parse_frontmatter` / `format_fact` adapters), so the generated store
# reads exactly what `load_frontmatter` reads and writes exactly the bytes `fact_text` writes. The
# store holds the codec's shape (`PyScalar`, plain lists and dicts); a value that shape cannot hold
# the way Python holds it is carried OPAQUELY (`_Opaque`): a set, bytes, a tuple, a collection met
# twice, a dict with a non-text key, and a list or dict where the store interpolates the value as
# text (`name` on a write only, a read one is refused since J103-B3; `description`, `type`, the
# stamps, the lifecycle fields, a `links` item, a `metadata` value), so `str()` of it is still
# Python's. An opaque value prints, compares (never
# equal, `<` a TypeError naming its type) and tests truthy as Python's value does, and the write
# hands the original object back to `fact_text`, which writes it as the codec does or refuses it.
# A `Fact` a caller builds is the only source of such a value now, and the held `!!set` read.

_TEXT_FIELDS = frozenset(
    {"name", "description", "type", "created", "last_recalled", "outcome", "status"}
)


class _Opaque(_genyaml.PyScalar):
    """A value the codec's shape cannot hold, carried for the write (`native`)."""

    def __init__(self, native: Any) -> None:
        object.__setattr__(self, "_bk_native", native)
        super().__init__(
            "tag:bantamkit:opaque",
            type(native).__name__,
            str(native),
            None,
            bool(native),
            {"kind": "opaque"},
        )


def _shared_ids(value: Any) -> set[int]:
    """Ids of the collections (and date objects) met more than once under `value`."""
    seen: set[int] = set()
    twice: set[int] = set()
    stack = [value]
    while stack:
        v = stack.pop()
        if isinstance(v, (list, dict, date)):
            if id(v) in seen:
                twice.add(id(v))
                continue
            seen.add(id(v))
            if isinstance(v, list):
                stack.extend(v)
            elif isinstance(v, dict):
                stack.extend(v.keys())
                stack.extend(v.values())
    return twice


def _held(value: Any, shared: set[int], text: bool = False) -> Any:
    """`value` in the codec's shape, or `_Unheld`. `text`: a list or dict here is opaque."""
    if value is None or type(value) is str:
        return value
    kind = type(value)
    if kind is list or kind is dict:
        if text or id(value) in shared:
            raise _Unheld("a collection where text is read, or met twice")
        if kind is list:
            return [_held(v, shared) for v in value]
        if not all(type(k) is str for k in value):
            raise _Unheld("a non-text key")
        return {k: _held(v, shared) for k, v in value.items()}
    if kind in (bool, int, float, date, datetime):
        if kind in (date, datetime) and id(value) in shared:
            raise _Unheld("a date object met twice")
        spelling = _plain_spelling(value)
        held = _genyaml.construct_plain(spelling)
        if not isinstance(held, _genyaml.PyScalar) or held.yaml != spelling:
            raise _Unheld(f"{spelling!r} does not re-emit as PyYAML writes it")
        back = _native(held)
        if type(back) is not kind or str(back) != str(value):
            raise _Unheld(f"{spelling!r} does not read back as the same value")
        return held
    raise _Unheld(f"cannot hold a {kind.__name__}")


def _held_or_opaque(value: Any, shared: set[int], text: bool = False) -> Any:
    try:
        return _held(value, shared, text)
    except _Unheld:
        return _Opaque(value)


def held_meta(meta: dict, read: bool = True) -> dict:
    """A frontmatter, or a fact's fields, in the codec's shape (see above). A key that is not text
    is left out: the store reads its keys by name and carries text keys only (`extraOf`).

    `read`: the frontmatter `load_frontmatter` built, so `links` is a NEW list of its items (the
    reference reads it as `list(meta["links"])`, which never aliases another value). Otherwise these
    are a `Fact`'s own fields on their way to a write, and a `links` list another value shares is
    carried opaque, so the write still sees one list twice (`fact_text`).

    J103-B3 (J102-A F5): a `name` READ as a list or a mapping is handed to the store as the list or
    mapping, as Node's codec hands it, and `readFact` refuses the file (`name is not a scalar`).
    It used to be carried opaque here, so Python read the fact and printed `['a', 'b']`."""
    shared = _shared_ids(meta)
    out: dict = {}
    for key, value in meta.items():
        if type(key) is not str:
            continue
        if key == "links" and type(value) is list and (read or id(value) not in shared):
            out[key] = [_held_or_opaque(v, shared, text=True) for v in value]
        elif key == "metadata" and type(value) is dict and id(value) not in shared and all(
            type(k) is str for k in value
        ):
            out[key] = {k: _held_or_opaque(v, shared, text=True) for k, v in value.items()}
        else:
            text = key in _TEXT_FIELDS and not (read and key == "name")
            out[key] = _held_or_opaque(value, shared, text=text)
    return out


def held_values(values: list) -> list:
    """Several values in the codec's shape, a collection two of them share opaque; a list or dict
    is opaque too (each is a value the store reads as text: a name)."""
    shared = _shared_ids(values)
    return [_held_or_opaque(v, shared, text=True) for v in values]


def native_value(value: Any) -> Any:
    """The Python value the codec's `value` stands for (an opaque value's original object)."""
    if value is None or type(value) is str:
        return value
    if isinstance(value, _Opaque):
        return value._bk_native
    if isinstance(value, list):
        return [native_value(v) for v in value]
    if isinstance(value, dict):
        return {k: native_value(v) for k, v in value.items()}
    return _native(value)


def held_frontmatter(text: str) -> Any:
    """THE `parseFrontmatter` ADAPTER: `load_frontmatter(text)` in the codec's shape. A refusal is
    the codec's own `FactParseError` (the held `!!set` read's PyYAML refusal a JS Error carrying
    its `str(e)`, as 0.40.x's `_read_fact` printed it); an answer that is not a mapping is
    `frontmatter is not a mapping`, the store's own sentence."""
    from bantamkit._generated._ts2py_runtime import _JsError

    try:
        meta = load_frontmatter(text)
    except _JsError:
        raise
    except Exception as e:  # noqa: BLE001 -- the held read's PyYAML refusal (YAMLError, ValueError)
        raise _JsError(str(e)) from None
    if not isinstance(meta, dict):
        raise _JsError("frontmatter is not a mapping")
    return held_meta(meta)


def held_fact_text(fact: Any) -> str:
    """THE `formatFact` ADAPTER: `fact_text` of the fact the generated store holds (`fact` is a
    dict in the codec's shape), so the bytes are the ones `fact_text` writes for the same values."""
    from types import SimpleNamespace

    from bantamkit._generated._ts2py_runtime import _JS_UNDEFINED

    def get(key: str, default: Any = None) -> Any:
        value = fact.get(key, default)
        return default if value is _JS_UNDEFINED else value

    extra = get("extra") or []
    return fact_text(
        SimpleNamespace(
            name=native_value(get("name")),
            description=native_value(get("description")),
            type=native_value(get("type")),
            body=get("body", ""),
            links=native_value(get("links", [])),
            last_recalled=native_value(get("last_recalled")),
            created=native_value(get("created")),
            outcome=native_value(get("outcome")),
            status=native_value(get("status")),
            keywords=list(get("keywords") or []),
            extra={k: native_value(v) for k, v in extra},
        )
    )
