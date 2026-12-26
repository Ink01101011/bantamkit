"""One line for a host's status bar, rendered from what a finished session left on disk.

WHAT THIS IS AND WHY IT IS NOT A SIXTH HOST. `bantamkit_status` and its prompt
(`docs/status.md`) are surfaces a host renders ON DEMAND: the model calls a tool, or a
person invokes a slash command. This one is rendered WITHOUT ANYONE ASKING, on the
host's own redraw path. That is the whole point of it, and it exists in **Claude Code
only** -- `statusLine` is a key in `~/.claude/settings.json` and has no analogue in
Claude Desktop, in Copilot CLI, or in either VS Code extension. It does not generalise
and nothing here should be written as though it will.

THREE PROPERTIES, EACH THE OPPOSITE OF A DEFECT ALREADY MEASURED IN THIS PRODUCT.

* **It never starts a server.** Nothing in this module opens a transport, builds a
  `Memory`, or imports `mcpserver`. It reads at most one file. A status bar that spawned
  an MCP server per redraw would cost more than everything it reports on.
* **It never fails loudly.** No traceback, no stderr, no empty line. `status_line` is
  total: every path returns a string, and the outermost `except Exception` turns a
  surprise into the UNKNOWN state. Job39 measured the alternative twice -- the packaged
  `bin` dies with a raw Node stack trace, and the default memory store resolves against
  `cwd` so a GUI host launched at `/` kills the server -- and both of those are what a
  redraw path must not reproduce. **Unknown is a state to render, not an error to raise.**
* **It reads what is already true.** No clock, no probe, no heartbeat, no timer.

WHY THE EVENT LOG AND NOT `--mcp-report`. Two sources were defensible and a third would
have been an invention. `--mcp-report` (`docs/mcpreport.md`) reads the event log too,
but it reaches it through the HOST's log first. Measured on this machine 2026-08-24, 25
runs each: bare `node -e 0` p50 **18.1 ms**, `--statusline` p50 **69.4 ms**,
`--mcp-report` p50 **88.6 ms** over 22 slug directories, 112 files and 1674 records.

The 19 ms is the smaller half of the reason. The larger half is that **source A is
unbounded and bantamkit does not own it**: the host writes it, never rotates it, and it
was 1533 records when `docs/eventlog.md` was written and 1674 five days later. A redraw
path may not have its cost set by a file another program grows. Source B is bounded by
its own rotation rule at 1 MiB, and this reader bounds it again at `TAIL_BYTES`.

The third reason is shape. `--mcp-report` prints forty lines; a status bar takes one, so
an adapter over it would have to PARSE the report -- a third representation of a state
that already has two. `bantamkit-mcp --statusline` renders the one line directly.

WHAT THE LINE CAN AND CANNOT SAY. The four conditions in `docs/status.md` are computed
by a RUNNING server, and one of them (`event-log-unwritable`) is process state that no
outside reader can see at all. This module does not recompute them and does not pretend
to. What it has is the event log's own closed `outcome` vocabulary, and three of those
values name a failure of the server's own state rather than a property of the caller's
input -- see `ADVERSE`. A window that contains one of them is DEGRADED.

METADATA ONLY, THE SAME RULE THE LOG ITSELF IS UNDER, AND HERE IT IS STRUCTURAL. The
parser below keeps exactly two strings per record: a `tool` that matched
`^[a-z0-9_]{1,64}$` and an `outcome` that is a member of `OUTCOMES`. `detail` is never
read, `ts` is never read, `v` is never read. There is no field on the parsed record that
could hold borrowed text, so no code path can print one -- the same guard
`mcpreport.py` uses against the host's log, applied here to bantamkit's own, because the
log is a file on disk that anything can append to.

THE CROSS-RUNTIME CONTRACT IS `docs/statusline.md`. Since #316 G7 (J95-2) this module is a
shim: the line is computed by `bantamkit/_generated/statusline.py`, compiled from
`runtime-ts/src/statusline.ts` by crabpot, so a change to the rendering is a change to the
TypeScript and a regeneration (`docs/porting.md`, *Generated modules*). The shim keeps the Python
names: `Reading` a frozen dataclass, `parse` a list of tuples, `read_tail` bytes of a `Path`.
`tools/conformance/suites/statusline.mjs` still compares the two runtimes as processes.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from crabpot_runtime import _JS_UNDEFINED

from bantamkit._generated import statusline as _g

__all__ = [
    "ABSENT",
    "ACTIVE",
    "ADVERSE",
    "DEGRADED",
    "ELLIPSIS",
    "EMPTY",
    "OFF",
    "OUTCOMES",
    "Reading",
    "SEP",
    "SURPRISE",
    "TAIL_BYTES",
    "UNKNOWN",
    "UNREADABLE",
    "WIDTH",
    "WINDOW",
    "columns",
    "parse",
    "probe",
    "read_tail",
    "render",
    "status_line",
    "summarise",
]

#: How many of the log's most recent records the line describes (`statusline.ts`, `WINDOW`).
WINDOW: int = _g.WINDOW

#: The most bytes read off the end of the log, ever. The rotated generation `<path>.1` is NOT
#: read at all.
TAIL_BYTES: int = _g.TAIL_BYTES

#: Every `outcome` `docs/eventlog.md` defines, and nothing else is renderable.
OUTCOMES: frozenset[str] = frozenset(_g.OUTCOMES._items)

#: The three outcomes that mean BANTAMKIT is in trouble, rather than the caller's input.
ADVERSE: tuple[str, ...] = tuple(_g.ADVERSE)

#: The host's log validates tool names with exactly this, and so does `mcpreport.py`.
_TOOL = _g._TOOL

#: U+1F7E2 / U+1F7E0 are the same two `docs/status.md` pins; U+26AA is this file's.
ACTIVE: str = _g.ACTIVE
DEGRADED: str = _g.DEGRADED
UNKNOWN: str = _g.UNKNOWN

#: The separator. One space, U+00B7, one space.
SEP: str = _g.SEP

#: The widest the line may be, in terminal columns (#189).
WIDTH: int = _g.WIDTH

#: U+2026, one column: the mark a shortened tool name ends in.
ELLIPSIS: str = _g.ELLIPSIS

#: The three state emoji: East-Asian Wide, two columns each. Every other character is one.
_WIDE = frozenset(_g._WIDE._items)

#: Every reason the UNKNOWN state can carry. A closed set, like `OUTCOMES`.
OFF: str = _g.OFF
ABSENT: str = _g.ABSENT
UNREADABLE: str = _g.UNREADABLE
EMPTY: str = _g.EMPTY
SURPRISE: str = _g.SURPRISE


def columns(line: str) -> int:
    """Terminal columns of a rendered line: the three state emoji count two, every other
    code point one (`statusline.ts`, `columns`)."""
    return int(_g.columns(line))


@dataclass(frozen=True)
class Reading:
    """What one look at the log found. Integers and closed-vocabulary tokens only."""

    state: str
    """`active`, `degraded` or `unknown`."""

    events: int = 0
    """Records in the window. `0` in every unknown state."""

    problems: int = 0
    """Records in the window whose outcome is in `ADVERSE`."""

    tool: str = ""
    """The tool of the record the line names, validated against `_TOOL`."""

    outcome: str = ""
    """That record's outcome, a member of `OUTCOMES`."""

    reason: str = ""
    """Why the state is unknown. Empty otherwise."""


def _reading(got: dict) -> Reading:
    return Reading(
        state=got["state"],
        events=int(got["events"]),
        problems=int(got["problems"]),
        tool=got["tool"],
        outcome=got["outcome"],
        reason=got["reason"],
    )


def read_tail(path: Path | str) -> bytes:
    """The last `TAIL_BYTES` of `path`, with a partial leading line discarded: the bytes the
    size `fstat` reported when the file was opened (`statusline.ts`, `readTail`).

    Raises `OSError` -- the caller turns that into a rendered state.
    """
    return bytes(_g.read_tail(os.fspath(path)))


def parse(data: bytes) -> list[tuple[str, str]]:
    """`(tool, outcome)` for every line that is a record this module is willing to render.

    THIS IS THE LEAK GUARD AND IT IS STRUCTURAL, NOT A FILTER (`statusline.ts`, `parse`).
    """
    return [(tool, outcome) for tool, outcome in _g.parse(data)]


def summarise(pairs: list[tuple[str, str]]) -> Reading:
    """The window's state: degraded if it holds an `ADVERSE` outcome, else active."""
    return _reading(_g.summarise([[tool, outcome] for tool, outcome in pairs]))


def probe(env: dict[str, str], store: str | None = None, start: str | None = None) -> Reading:
    """Resolve the log the same way the server would, read it, and summarise it."""
    return _reading(_g.probe(env, store, start))


def render(reading: Reading) -> str:
    """The one line, without its newline. Never empty, never multi-line."""
    return str(
        _g.render(
            {
                "state": reading.state,
                "events": reading.events,
                "problems": reading.problems,
                "tool": reading.tool,
                "outcome": reading.outcome,
                "reason": reading.reason,
            }
        )
    )


def status_line(
    env: dict[str, str],
    store: str | None = None,
    start: str | None = None,
    look: Callable[..., Any] | None = None,
) -> str:
    """The total entry point: a string for every input, including inputs that are wrong.

    The generated `statusLine` catches what a JS `catch` catches in the generated code (a JS
    error, an `OSError`); anything else Python raises inside it (an adapter's refusal, a
    recursion limit) is caught here instead, as Node's bare `catch` catches any throw and as
    the hand-written module's `except Exception` did. This runs on somebody's redraw path with
    no operator watching; the failure it must not have is a traceback where a status bar
    should be.

    `look` replaces the generated `probe` (a test's one that throws).
    """
    try:
        seam = _JS_UNDEFINED if look is None else look
        return str(_g.status_line(env, store, start, seam))
    except Exception:  # noqa: BLE001 - see the docstring
        return f"{UNKNOWN}{SEP}{SURPRISE}"
