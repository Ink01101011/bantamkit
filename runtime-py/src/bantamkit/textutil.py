"""Byte-budget truncation shared by the core loop and contract rendering.

#316 J105-PT33: compiled from `runtime-ts/src/textutil.ts` by crabpot (`_generated/textutil.py`),
which has the documentation of both functions. This module keeps the public names and the tuple.
"""

from __future__ import annotations

from ._generated import textutil as _textutil

__all__ = ["truncate", "truncate_counted"]


def truncate_counted(text: str, budget: int) -> tuple[str, int]:
    """`truncate`, plus the number of bytes it dropped. Zero when nothing was cut."""
    kept, dropped = _textutil.truncate_counted(text, budget)
    return kept, dropped


truncate = _textutil.truncate
