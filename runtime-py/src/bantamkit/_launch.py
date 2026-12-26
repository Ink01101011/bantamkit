"""Where a process that a host starts takes its modules from. Imported first by `bantamkit`.

A host may still have `python -m bantamkit.mcpserver ...` on record, the form without `-P`. Python
puts the working directory first on the module path for `-m`; what a host starts takes no module
from there. Every other `python -m` keeps its path as Python made it.
"""

import sys

__all__ = ["HOSTED", "holds_the_folder", "named_by_m"]

#: What a host starts by `-m`.
HOSTED = ("bantamkit.mcpserver", "bantamkit.memory")


def named_by_m(argv: list[str]) -> str | None:
    """The module after the first `-m` (`-Bm` too) of an interpreter's command line."""
    for at, arg in enumerate(argv[1:], start=1):
        if arg.startswith("-") and not arg.startswith("--") and arg.endswith("m"):
            return argv[at + 1] if at + 1 < len(argv) else None
    return None


def holds_the_folder(argv: list[str], command: list[str], safe: bool) -> bool:
    """Whether the first entry of the module path is the working directory of what a host started.

    `argv[0]` is `-m` only while `runpy` looks for the module, which imports this package. `safe`:
    with `-P` the first entry is another one."""
    return argv[:1] == ["-m"] and not safe and named_by_m(command) in HOSTED


if holds_the_folder(sys.argv, sys.orig_argv, bool(sys.flags.safe_path)):
    del sys.path[0]
