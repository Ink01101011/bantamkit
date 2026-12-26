"""Locate and load the language-agnostic asset pack.

J103-D3 (#316 G11): compiled from `runtime-ts/src/assets.ts` by crabpot
(`_generated/assets.py`); where the installed package keeps its pack is the seam
`runtime-ts/src/assetsseams.ts`, whose Python half is in `_generated/_crabpot_adapters.py`. This
module keeps the public names and their Python types: `assets_root()` is a `pathlib.Path` (a
string on Node: JS has no path type, the string values are equal), a JSON asset is the value
`json.loads` builds (an int past 2**53 an `int`, which the TypeScript holds as a BigInt),
`load_tool` a `bantamkit.client.Tool`, and a file that is not UTF-8 or not JSON raises the
`UnicodeDecodeError` / `json.JSONDecodeError` CPython raised for it.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Any

from crabpot_runtime import _JsBigInt

from ._generated import assets as _assets
from ._generated._crabpot_adapters import PyJSONDecodeError, PyUnicodeDecodeError

if TYPE_CHECKING:
    from bantamkit.client import Tool

__all__ = [
    "AssetNotFound",
    "assets_root",
    "load_lang",
    "load_schema",
    "load_skill",
    "load_tool",
    "load_tool_asset",
]

#: A `BantamError`; raised for a missing pack, a missing asset and a name that is not bare.
AssetNotFound = _assets.AssetNotFound


@contextmanager
def _cpython_errors() -> Iterator[None]:
    # The decode and parse failures as the CPython classes the generated module's adapters caught.
    try:
        yield
    except (PyUnicodeDecodeError, PyJSONDecodeError) as error:
        raise error.python_error from None


def _python(value: Any) -> Any:
    # The decoded document with each BigInt an `int` again. Iterative: `json.loads` reads deeper
    # than a recursive walk could follow.
    if type(value) is _JsBigInt:
        return value.value
    work = [value]
    while work:
        item = work.pop()
        if type(item) is dict:
            for key, held in item.items():
                if type(held) is _JsBigInt:
                    item[key] = held.value
                elif type(held) is dict or type(held) is list:
                    work.append(held)
        elif type(item) is list:
            for at, held in enumerate(item):
                if type(held) is _JsBigInt:
                    item[at] = held.value
                elif type(held) is dict or type(held) is list:
                    work.append(held)
    return value


def assets_root() -> Path:
    return Path(_assets.assets_root())


def load_tool_asset(name: str) -> dict:
    """Return one tool asset VERBATIM — every key, including the ones no surface uses.

    `load_tool` below narrows the same file to the three fields a model is shown. This
    returns the whole manifest entry, because a server has to read `surfaces` (may I
    register this at all?) and `output_schema` (what do I advertise as the return shape?)
    and neither belongs on the agent-facing `Tool`.
    """
    with _cpython_errors():
        return _python(_assets.load_tool_asset(name))


def load_tool(name: str) -> Tool:
    """The agent-facing view of a tool asset: name, description, input schema.

    The three keys are named EXPLICITLY rather than splatted. `assets/tools/` is shared by
    two tool surfaces and carries fields that only the MCP one consumes; a loader that
    passed the dict through would add them to every tool definition an eval-run model is
    shown, changing the agent surface every time the manifest grows.
    """
    from bantamkit.client import Tool  # the pack is read without the wire types

    with _cpython_errors():
        data = _python(_assets.load_tool(name))
    return Tool(name=data["name"], description=data["description"], parameters=data["parameters"])


def load_schema(name: str) -> dict:
    """Return a JSON Schema asset (parsed) — e.g. the shift-work checkpoint contract."""
    with _cpython_errors():
        return _python(_assets.load_schema(name))


def load_skill(name: str) -> str:
    with _cpython_errors():
        return _assets.load_skill(name)


def load_lang(name: str) -> str:
    """A reply-native directive (`assets/langs/<name>.md`, #292), trailing newline stripped."""
    with _cpython_errors():
        return _assets.load_lang(name)
