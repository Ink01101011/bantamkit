"""The host's own auto-memory directory (RULING Q1.2), A's export into it, and the realpath the
hook compares directories with.

Generated since #316 G7 (J95-6): the body is `bantamkit._generated.hooknative`, compiled by
crabpot from `runtime-ts/src/hooknative.ts`, whose header holds the rules. The TypeScript
module was split out of `hookadapter.ts` so that the capability tiers (`storage/tiers.ts`) no
longer import the hook dispatcher; the generated tiers import the generated resolver directly. This
module is the Python surface the `hookadapter` shim re-exports (for anything that imported these
names from it) and the tests use: `NativeMemory` and `NativeExport` stay the dataclasses they were
(the generated functions answer plain objects, converted at the crossing), the constants are Python
ints and strings, `_resolve_native_memory` keeps its `(run, payload)` signature. The hand-written
answers J95-6 kept here (the resolver, `_real_dir` for a path that does not resolve, the fact text
of a description holding a lone surrogate) went in J95-F: the owner ruled S1-S5 "as Node" on
2026-12-05.

Owner ruling 2026-12-04, Q1, the `realDir` half (docs/python-1.0.0-migration.md): `_real_dir`
answers the directory as the disk spells it (the native realpath, realpath(3), the adapter
`touch.repo` already reads), not the spelling given, so `HOME` spelled in another case, or NFC
where the disk holds NFD, names the profile store the disk names.

`hooks`, `storage-tiers` and `wire` compare the two runtimes.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit._generated import hooknative as _generated

__all__ = [
    "NATIVE_EXPORT_MAX",
    "NATIVE_INDEX",
    "NATIVE_INDEX_BYTES_MAX",
    "NATIVE_NAME_RE",
    "NATIVE_OVERRIDE_ENV",
    "NATIVE_SECTION",
    "NativeExport",
    "NativeMemory",
    "native_memory_dir",
]

NATIVE_INDEX: str = _generated.NATIVE_INDEX
NATIVE_OVERRIDE_ENV: str = _generated.NATIVE_OVERRIDE_ENV
NATIVE_SECTION: str = _generated.NATIVE_SECTION
NATIVE_EXPORT_MAX = int(_generated.NATIVE_EXPORT_MAX)
NATIVE_INDEX_BYTES_MAX = int(_generated.NATIVE_INDEX_BYTES_MAX)
#: A fact name A is willing to join into a path: the compiled module's own pattern.
NATIVE_NAME_RE: re.Pattern[str] = _generated.NATIVE_NAME_RE.program.fast


@dataclass
class NativeMemory:
    """The host's own auto-memory directory, and which branch named it."""

    #: The directory, or `None` when no branch answered.
    dir: str | None
    branch: str
    #: The branches tried and REJECTED, in order -- the one line RULING Q1.3 asks for.
    tried: list[str] = field(default_factory=list)


@dataclass
class NativeExport:
    """What one export run did, in numbers the operator can rerun the arm against."""

    #: Names for which SOMETHING was written this run.
    exported: int = 0
    files: int = 0
    index_lines: int = 0
    bytes: int = 0
    index_bytes: int = 0
    skipped: list[str] = field(default_factory=list)
    #: Fact files that could not be read as a fact, left out of the export (#119).
    unparsed: list[dict[str, str]] = field(default_factory=list)
    #: Whether the host's index was there to append to. A never creates it.
    index: str = "absent"
    error: str | None = None


def _real_dir(p: str | Path) -> str:
    """The directory `p` names, as the DISK names it (Q1): the native realpath, and where that
    fails `path.resolve` (lexical), as Node answers. Owner ruling 2026-12-05 (S1, S2, landed in
    J95-F): a dangling link answers the link (not its target), and a path holding a NUL answers
    the path (the realpath adapter refuses a NUL with Node's TypeError before any system call, and
    `path.resolve` makes none), where the hand-written `os.path.realpath` followed the link and
    raised ValueError."""
    return str(_generated.real_dir(os.fspath(p)))


def _readable_file(p: str) -> bool:
    """`p` is a regular file this process can read. Not "exists": a directory is not an index."""
    return bool(_generated.readable_file(p))


def _resolve_native_memory(run: Any, payload: dict[str, Any]) -> NativeMemory:
    """RULING Q1.2 -- the four branches, first one that ANSWERS wins (`resolveNativeMemory`).

    The generated resolver's answer. Owner ruling 2026-12-05 (S3, S4, landed in J95-F): an override
    or a configured directory is trimmed as JS `trim` trims (U+FEFF trimmed; U+0085 and
    U+001C-U+001F kept), and a `settings.json` holding `NaN` / `Infinity` is no settings answer
    (`JSON.parse` refuses it), where the hand-written resolver used `str.strip` and CPython's
    `json`."""
    raw = payload.get("transcript_path", _generated._JS_UNDEFINED)
    r = _generated.resolve_native_memory(run.home, raw)
    return NativeMemory(dir=r["dir"], branch=str(r["branch"]), tried=list(r["tried"]))


@dataclass
class _Home:
    home: str


def native_memory_dir(home: str) -> str | None:
    """RULING Q1.2 for a caller with no hook payload: branches 1 and 2 only (#204, J69-7).

    The capability tiers ask this from the MCP server, which never receives `transcript_path`,
    so branch 3 has nothing to read. Never raises; `None` is "no host data". The generated
    resolver's answer (S3, S4 ruled as Node, J95-F)."""
    return _generated.native_memory_dir(home)


def _collapse_whitespace(text: Any) -> str:
    """Whitespace collapsed to single spaces, then trimmed the way `trim()` trims. `str()` first,
    as the hand-written helper spelled a YAML scalar (`True`, `1.0`), not as `String()` does."""
    return str(_generated.collapse_whitespace(str(text)))


def _native_fact_text(name: str, type_: str, description: str) -> str:
    """One exported file, in the host's own auto-memory shape. A description holding a lone
    surrogate is escaped as `JSON.stringify` escapes it (`\\udc80`; owner ruling 2026-12-05, S5,
    landed in J95-F: the hand-written `json.dumps(ensure_ascii=False)` wrote it raw)."""
    return str(_generated.native_fact_text(name, type_, description))


def _native_index_line(name: str, description: str) -> str:
    """One index line, in the host's own index shape. The em dash is a raw U+2014."""
    return str(_generated._native_index_line(name, description))


def _export_to_native(directory: str, store: str) -> NativeExport:
    """A -- the export, one way and non-destructive (RULING Q1.5): `exportToNative`."""
    r = _generated.export_to_native(directory, store)
    error = r.get("error", _generated._JS_UNDEFINED)
    return NativeExport(
        exported=int(r["exported"]),
        files=int(r["files"]),
        index_lines=int(r["indexLines"]),
        bytes=int(r["bytes"]),
        index_bytes=int(r["indexBytes"]),
        skipped=list(r["skipped"]),
        unparsed=[{"file": s["file"], "reason": s["reason"]} for s in r["unparsed"]],
        index=str(r["index"]),
        error=None if error is _generated._JS_UNDEFINED else str(error),
    )
