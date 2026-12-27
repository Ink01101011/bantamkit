"""The library's names, each imported from its module when it is first asked for.

A hook, the server and a script that wants one name load what they use and nothing else.
"""

# ruff: noqa: I001 - the first import settles the module path, before any other module is looked for
from bantamkit import _launch  # noqa: F401
import _imp
import os as _os
import sys as _sys
import typing as _typing
from importlib import import_module as _import_module

# every module needs the runtime of the compiled ones: an install that lost it says so here
from bantamkit import _generated  # noqa: F401

# compiled with mypyc, each generated module is an extension beside its `.py`
if _os.path.exists(f"{_generated.__path__[0]}/errors{_imp.extension_suffixes()[0]}"):
    from bantamkit import _compiled  # noqa: F401

if _typing.TYPE_CHECKING:
    from bantamkit.agent import Agent, AgentResult, MaxTurnsExceeded, ToolDef
    from bantamkit.client import (
        APIError,
        BantamError,
        Message,
        ModelClient,
        OpenAICompatible,
        Response,
        Tool,
        ToolCall,
        TransportError,
        Usage,
    )
    from bantamkit.critique import (
        CritiqueExhausted,
        CritiqueGate,
        GroundedCritiqueGate,
        Rubric,
        load_rubric,
        render_evidence,
    )
    from bantamkit.evalrun import CONFIGS, format_report, run_suite
    from bantamkit.filegraph import FileAccessGraph
    from bantamkit.loopguard import LoopGuard
    from bantamkit.memory import Memory, MemoryStore
    from bantamkit.structured import StructuredOutputError, extract_json, structured

__all__ = [
    "APIError",
    "Agent",
    "AgentResult",
    "BantamError",
    "CONFIGS",
    "CritiqueExhausted",
    "CritiqueGate",
    "FileAccessGraph",
    "GroundedCritiqueGate",
    "LoopGuard",
    "MaxTurnsExceeded",
    "Memory",
    "MemoryStore",
    "Message",
    "ModelClient",
    "OpenAICompatible",
    "Response",
    "Rubric",
    "StructuredOutputError",
    "Tool",
    "ToolCall",
    "ToolDef",
    "TransportError",
    "Usage",
    "extract_json",
    "format_report",
    "load_rubric",
    "render_evidence",
    "run_suite",
    "structured",
]

#: The module that holds each name of `__all__`.
_HOLDS = {
    "agent": "Agent AgentResult MaxTurnsExceeded ToolDef",
    "client": (
        "APIError BantamError Message ModelClient OpenAICompatible Response Tool ToolCall "
        "TransportError Usage"
    ),
    "critique": (
        "CritiqueExhausted CritiqueGate GroundedCritiqueGate Rubric load_rubric render_evidence"
    ),
    "evalrun": "CONFIGS format_report run_suite",
    "filegraph": "FileAccessGraph",
    "loopguard": "LoopGuard",
    "memory": "Memory MemoryStore",
    "structured": "StructuredOutputError extract_json structured",
}
_HOLDER = {name: module for module, names in _HOLDS.items() for name in names.split()}

#: The modules that `import bantamkit` alone also gives, as `bantamkit.docread` and the like.
_MODULES = frozenset(
    "agent assets budget client contract critique docmanifest docread evalrun filegraph loopguard "
    "memory pdfread profile replynative skillfile skillinstall skillmine stdlib312 storage "
    "textutil touch".split()
)


def __getattr__(name: str) -> _typing.Any:
    if name in _HOLDER:
        value = getattr(_import_module(f"bantamkit.{_HOLDER[name]}"), name)
        globals()[name] = value
        return value
    if name in _MODULES:
        return _import_module(f"bantamkit.{name}")
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def __dir__() -> list[str]:
    return sorted({*globals(), *__all__, *_MODULES})


class _Package(type(_sys)):  # type: ignore[misc]
    """The package, where `structured` is the function also after its module of the same name is
    loaded: the import system binds a module it loaded to its name here."""

    def __setattr__(self, name: str, value: _typing.Any) -> None:
        if name == "structured" and isinstance(value, type(_sys)):
            value = value.structured
        super().__setattr__(name, value)


_sys.modules[__name__].__class__ = _Package

# RB-P45. The one place this checkout declares its version. `pyproject.toml` names this
# file as its dynamic version source, so the wheel's metadata and the string the MCP
# server advertises are the same committed bytes, and neither is a function of when
# someone last ran `pip`.
__version__ = "1.0.0"
