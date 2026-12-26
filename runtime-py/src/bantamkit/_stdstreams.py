"""The standard streams of a command whose caller closed them, or stops reading them.

A process started with stdin, stdout or stderr closed has `None` for that stream in Python, and the
next file it opens takes the free descriptor. Node opens the null device in the place of each at
start, so `bantamkit-mcp --hook <&-` reads an empty input there; the commands of this package do the
same.
"""

from __future__ import annotations

import os
import sys
from typing import Any, TextIO

__all__ = ["give_up", "open_standard_streams"]


def open_standard_streams() -> None:
    """Give each standard stream that was closed at the start the null device."""
    for fd, name in enumerate(("stdin", "stdout", "stderr")):
        if getattr(sys, name) is None:
            setattr(sys, name, _null_stream(fd))


def _null_stream(fd: int) -> TextIO:
    mode, null = ("r" if fd == 0 else "w"), os.open(os.devnull, os.O_RDWR)
    if null != fd:
        try:
            os.fstat(fd)
        except OSError:  # still free: a child inherits it by its number
            os.dup2(null, fd)
            os.close(null)
            null = fd
    if null == fd:
        os.set_inheritable(fd, True)
    return open(null, mode, encoding="utf-8", closefd=False)


def give_up(stream: Any) -> None:
    """Point `stream`'s descriptor at the null device: its reader closed the pipe. The bytes of the
    write that failed stay in the buffer, the interpreter flushes it again on its way out, and THAT
    failure is exit 120. This is what the Python documentation says to do for SIGPIPE."""
    null = os.open(os.devnull, os.O_WRONLY)
    os.dup2(null, stream.fileno())
    os.close(null)
