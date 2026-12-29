"""The host of the `bantamkit-mcp` command over `sys`.

**The command is generated, not hand-written (#316 J105-PT43).** The parser, the checks between
flags, which flag acts, every sentence and every exit code are
`bantamkit/_generated/servecommand.py`, compiled from `runtime-ts/src/servecommand.ts`; the usage,
help and error text are CPython 3.12 `argparse`'s on every Python (`_generated/pyargparse.py`). This
file answers what only the platform knows: the streams, the terminal, and what each flag runs.
`mcpserver.main` hands in the two things that need the server's module.
"""

from __future__ import annotations

import math
import os
import shutil
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

from bantamkit._generated import servecommand as _g
from bantamkit._mcp_identity import pack_file_count
from bantamkit._stdstreams import give_up, open_standard_streams
from bantamkit.assets import assets_root
from bantamkit.memory import Memory

__all__ = [
    "at_terminal",
    "build_memory",
    "err",
    "out",
    "run",
]


def out(text: str) -> None:
    """Write to stdout: UTF-8 and LF on every platform, whatever the text stream would do. A reader
    that closed the pipe wants no more of it: that is no failure of the command."""
    try:
        sys.stdout.buffer.write(text.encode("utf-8"))
        sys.stdout.buffer.flush()
    except BrokenPipeError:
        give_up(sys.stdout)


def err(text: str) -> None:
    """Write to stderr, the same way. A byte of the command line that is not UTF-8 is escaped, as
    `sys.stderr` escapes it: a refusal must not fail on the name it refuses."""
    try:
        sys.stderr.buffer.write(text.encode("utf-8", "backslashreplace"))
        sys.stderr.buffer.flush()
    except BrokenPipeError:
        give_up(sys.stderr)


def at_terminal() -> bool:
    """Whether stdin is a terminal. `sys.stdin` is `None` under a launcher with no console and
    `isatty()` raises `ValueError` on a closed stream: neither is a person, and neither may take the
    serving path down."""
    stream = sys.stdin
    if stream is None:
        return False
    try:
        return bool(stream.isatty())
    except ValueError:
        return False


def _read_line() -> str:
    # To the newline and no further: reading to EOF would wait for Ctrl-D.
    try:
        return sys.stdin.readline()
    except (OSError, ValueError):
        return ""  # a closed fd, or a stream the platform cannot read this way


# The adapter, the report and the status line are imported by the flag that runs them: hosts run
# these on every event and every redraw, and one must not pay for the others.
def _run_hook() -> None:
    """The hook. The adapter's own write raises `BrokenPipeError` when the host closed the pipe,
    which the command logs."""
    from bantamkit import hookadapter

    try:
        hookadapter.run_hook()
    except BrokenPipeError:
        give_up(sys.stdout)
        raise
    except RecursionError as error:
        # The compiled `catch` leaves it alone. An input of a thousand lists in each other; its
        # traceback says the same line a thousand times.
        _hook_failed(RecursionError(str(error)))


def _hook_failed(error: BaseException) -> None:
    from bantamkit import hookadapter

    hookadapter.log_hook_failure(error)


def _report(store: str | None, start: str | None) -> str:
    from bantamkit.mcpreport import build_report, resolve_event_log_path

    env = dict(os.environ)
    return build_report(env, resolve_event_log_path(env, store=store, start=start))


def _status(store: str | None, start: str | None) -> str:
    from bantamkit.statusline import status_line

    return status_line(dict(os.environ), store=store, start=start)


def _whole(value: float) -> int:
    # A number past 2**53 arrives as the double Node holds; the memory slices with it.
    return int(value) if math.isfinite(value) else sys.maxsize


def build_memory(options: dict[str, Any]) -> Memory:
    """The memory the options name; `memory_refusal` has already passed them."""
    k, index_budget = _whole(options["k"]), _whole(options["indexBudget"])
    if options["store"] is not None:
        return Memory(store=options["store"], k=k, index_budget=index_budget)
    from bantamkit.hooknative import native_memory_dir

    # The host's auto-memory as the read-only `[native]` layer (#199 J68-11): the MCP server
    # receives no `transcript_path`, so RULING Q1.2's first two branches only, and with
    # neither answering there is no such layer.
    return Memory.layered(
        start=options["start"],
        k=k,
        index_budget=index_budget,
        native=native_memory_dir(str(Path.home())),
    )


def run(
    argv: list[str],
    *,
    cannot_serve: Callable[[], str | None],
    update: Callable[[], int],
    serve: Callable[[dict[str, Any]], None],
) -> int:
    """Run one command line and return its exit code."""
    open_standard_streams()
    host = {
        "out": out,
        "err": err,
        "columns": lambda: shutil.get_terminal_size().columns,
        "atTerminal": at_terminal,
        "readLine": _read_line,
        "cannotServe": cannot_serve,
        "assetsRoot": lambda: str(assets_root()),
        "packFileCount": lambda root: pack_file_count(Path(root)),
        "runHook": _run_hook,
        "hookFailed": _hook_failed,
        "mcpReportText": _report,
        "statusLineText": _status,
        "runUpdate": update,
        "commandOptions": lambda: {},  # npm's alone: Python's installer asks nothing of the caller
        "serveClient": serve,
    }
    return int(_g.run_command(argv, host))
