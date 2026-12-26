"""The Python edge of the MCP argument check.

The table and the rules are `runtime-ts/src/mcp/pyargs.ts`, compiled to `bantamkit/_generated/`.
This module turns a call's Python values into tagged ones (`1.0` apart from `1`).
"""

from __future__ import annotations

import re
from typing import Any

from crabpot_runtime import _JsError
from pydantic_core import ValidationError

from ._generated import pyargs
from ._generated._crabpot_adapters import _tagged

__all__ = ["bind"]


def bind(name: str, arguments: dict[str, Any]) -> Any:
    """The arguments of one call, checked and tagged, as `_mcp_runner.answer` takes them: every
    parameter under its name on the wire, an absent one null. They stay tagged because the handler
    reads them so. A refusal is a `ValueError` whose text is the sentence the client reads after
    `Error executing tool <name>: `.

    An old Shiftwork name takes any arguments and binds none. A name no tool has is a `KeyError`.
    """
    model = pyargs.ARG_MODELS.get(name)
    if model is None:
        # Here, not at the top: it loads every workflow tool, and only an old name needs it.
        from .workflowtools import RENAMED_TOOLS

        if name in RENAMED_TOOLS:
            return _tagged({})["v"]
        raise KeyError(name)
    try:
        return pyargs.validate_arguments(model, _tagged(arguments))
    except pyargs.PyValidationFailure as refusal:
        raise ValueError(refusal.message) from _fields_only(refusal.message)
    except _JsError as refusal:
        raise ValueError(refusal.message) from None


def _fields_only(sentence: str) -> ValidationError:
    """The refused fields as pydantic's own error, without what the caller sent. The SDK logs the
    text of a failed call to stderr, but for this class it logs the names of the fields."""
    fields = re.findall(r"^(\S.*)\n  .*\[type=", sentence, re.MULTILINE)
    return ValidationError.from_exception_data(
        "arguments", [{"type": "missing", "loc": (field,), "input": None} for field in fields]
    )
