"""Deterministic ledger of file reads: which paths, via which tool, and whether they changed.

#316 J105-PT55: every decision (what is recorded, when a repeat collapses, what the model reads, the
counters, the saved form) is `runtime-ts/src/filegraph.ts`, compiled by crabpot
(`_generated/filegraph.py`), which also documents it. This module is its Python surface: the
dataclasses and the signatures.
"""

from __future__ import annotations

from pathlib import Path

from bantamkit.agent import Agent
from bantamkit.assets import load_skill, load_tool  # noqa: F401 (0.40 had them here)
from bantamkit.client import _wire_type

from ._generated import filegraph as _g

__all__ = ["FileAccessGraph", "FileRead", "ReadAccounting"]


class _FileRead:
    """What the ledger holds of one path."""

    path: str
    tool: str
    digest: str
    count: int = 1
    changed: bool = False


class _ReadAccounting:
    """Per-run counters for the read ledger; filegraph.ts says what each one counts.

    `recorded_reader_calls` and `query_bytes` are derived from them.
    """

    reader_calls: int = 0
    unrecorded_reader_calls: int = 0
    repeat_reader_calls: int = 0
    collapsed_calls: int = 0
    collapsed_bytes: int = 0
    annotate_marker_bytes: int = 0
    query_setup_bytes: int = 0
    query_render_bytes: int = 0


FileRead = _wire_type(_g.FileRead, _FileRead)
ReadAccounting = _wire_type(_g.ReadAccounting, _ReadAccounting)
FileRead.__module__ = ReadAccounting.__module__ = __name__


class FileAccessGraph(_g.FileAccessGraph):
    """Records every declared file-read tool call; annotates repeats, collapses unchanged repeats
    to a short marker (verify-on-repeat), and exposes the map as a `file_graph` tool.

    `readers` maps a tool's name to the name of its path argument. Attach with `Agent.use(...)`.
    """

    def __init__(
        self,
        readers: dict[str, str] | None = None,
        annotate: bool = True,
        cache: bool = True,
        query: bool = True,
    ):
        super().__init__(readers, annotate, cache, query)

    def setup(self, agent: Agent) -> None:
        """Wrap `agent`'s readers, now and as they are registered; add `file_graph`."""
        super().setup(agent)

    def render(self) -> str:
        """The map as the `file_graph` tool answers it."""
        return super().render()

    def save(self, path: str | Path) -> None:
        super().save(path)

    def load(self, path: str | Path) -> None:
        """Restore a saved ledger. Precondition: only resume a ledger together with the
        transcript it was built against: restored entries collapse repeat reads to markers,
        which a model that never saw the original content cannot act on."""
        super().load(path)
