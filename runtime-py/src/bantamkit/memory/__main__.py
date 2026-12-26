"""The operator's half of the lifecycle position: the `bantamkit-memory` command.

**Generated, not hand-written (#316 J105-PT29).** The parser of the ten subcommands, the command
bodies and the exit codes are `bantamkit/_generated/command.py`, compiled from
`runtime-ts/src/memory/command.ts`; the usage, help and error text are CPython 3.12 `argparse`'s
on every Python (`_generated/pyargparse.py`, from `runtime-ts/src/pyargparse.ts`). This file is
the host over `sys`.

The command is `bantamkit-memory`, the console script `pyproject.toml` declares beside
`bantamkit-mcp`; `python -m bantamkit.memory` runs it too and prints the same prog.

Exit codes: 0 success, 1 an operational failure the operator must act on (over budget, malformed
or unreadable store, refused restore), 2 usage error. `main` raises `SystemExit` where `argparse`
did: help, a usage error, an empty `--store`.
"""

from __future__ import annotations

import shutil
import sys
from typing import TextIO

from crabpot_runtime import _JsObject

from bantamkit._generated import command as _g
from bantamkit._stdstreams import give_up, open_standard_streams

__all__ = ["main"]

#: The command's own name, `PROG` in `command.ts`. `tests/test_status_surface.py` holds the
#: `index-budget-low` remedy in `mcpserver.py` to it.
_PROG = _g.PROG


def _lf_utf8(stream: object) -> None:
    """Make one of this process's text streams write LF and UTF-8 on every platform.

    `sys.stdout` and `sys.stderr` are text streams opened with `newline=None`, which
    translates every `\n` to `os.linesep` on the way out: a no-op on macOS and Linux, and
    CRLF on Windows. Their encoding is the locale's, which on Windows is a code page, not
    UTF-8. So the same command run on the same store printed different BYTES on Windows than
    it did here, and the port -- whose `process.stdout.write` emits LF and UTF-8 everywhere
    -- was byte-identical to this CLI on one operating system and not on the other.

    `bantamkit-mcp`'s host (`_mcp_command.py`) solves its own half of this by writing through
    `sys.stdout.buffer`, and that is the established idiom in this repository. It CANNOT be the
    idiom here, and the reason is measured rather than assumed: on Windows' defaults, reproduced
    on macOS with `TextIOWrapper(..., encoding="cp1252", newline="\r\n")`, `-h` emits 16 CRLFs and
    `status --nope` emits 3 -- and every one of them is written by `argparse`, into
    `sys.stdout`/`sys.stderr` by name, from a frame no call site in this module owns. A sweep
    of the `print()` calls below would have fixed the 6 CRLFs of `status` and left the 16 of
    `-h`. The stream is the thing that translates, so the stream is the thing to fix.

    Guarded on `reconfigure` rather than on a type, because `sys.stdout` is not always a
    `TextIOWrapper`: `pytest`'s capture, a `StringIO` and a closed-stdout `pythonw` all reach
    this line, and a stream that cannot be reconfigured is one that was never doing platform
    translation in the first place.
    """
    reconfigure = getattr(stream, "reconfigure", None)
    if reconfigure is not None:
        reconfigure(encoding="utf-8", newline="\n")


def _write(stream: TextIO, text: str) -> None:
    """Write and flush: a reader that closed the pipe wants no more of it, which is no failure."""
    try:
        stream.write(text)
        stream.flush()
    except BrokenPipeError:
        give_up(stream)


class _Host(_JsObject):
    """`CommandHost` over `sys`, the streams looked up at each write. A `_JsObject`, so that the
    generated code reads it as a value of its own."""

    _js_own = frozenset({"out", "err", "columns", "stop"})
    _js_own_methods = _js_own

    def out(self, text: str) -> None:
        _write(sys.stdout, text)

    def err(self, text: str) -> None:
        _write(sys.stderr, text)

    def columns(self) -> int:
        return shutil.get_terminal_size().columns

    def stop(self, code: int) -> int:
        raise SystemExit(code)


def main(argv: list[str] | None = None) -> int:
    """Run one subcommand and return its exit code."""
    open_standard_streams()
    # BEFORE the parser, because help and every usage error are written during the parse.
    _lf_utf8(sys.stdout)
    _lf_utf8(sys.stderr)
    return int(_g.run_command(sys.argv[1:] if argv is None else list(argv), _Host()))


if __name__ == "__main__":
    raise SystemExit(main())
