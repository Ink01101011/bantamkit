"""The host's own auto-memory directory (RULING Q1.2), A's export into it, and the realpath the
hook compares directories with.

Generated since #316 G7 (J95-6): the body is `bantamkit._generated.hooknative`, compiled by
`tools/ts2py` from `runtime-ts/src/hooknative.ts`, whose header holds the rules. The TypeScript
module was split out of `hookadapter.ts` so that the capability tiers (`storage/tiers.ts`) no
longer import the hook dispatcher; the generated tiers import the generated resolver directly.
This module is the Python surface the hand-written `hookadapter` (and anything that imported
these names from it) uses: `NativeMemory` and `NativeExport` stay the dataclasses they were (the
generated functions answer plain objects, converted at the crossing), the constants are Python
ints and strings, `_resolve_native_memory` keeps its `(run, payload)` signature. Where the
generated code would move a Python answer to Node's without a ruling, the hand-written answer is
kept here (the J95-6 sweep, pinned UNRULED in `g7_j95b`): the resolver, `_real_dir` for a path
that does not resolve, and the fact text of a description holding a lone surrogate.

Owner ruling 2026-12-04, Q1, the `realDir` half (docs/python-1.0.0-migration.md): `_real_dir`
answers the directory as the disk spells it (the native realpath, realpath(3), the adapter
`touch.repo` already reads), not the spelling given, so `HOME` spelled in another case, or NFC
where the disk holds NFD, names the profile store the disk names.

`hooks`, `storage-tiers` and `wire` compare the two runtimes.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit._generated import hooknative as _generated

NATIVE_INDEX: str = _generated.NATIVE_INDEX
NATIVE_OVERRIDE_ENV: str = _generated.NATIVE_OVERRIDE_ENV
NATIVE_SECTION: str = _generated.NATIVE_SECTION
NATIVE_EXPORT_MAX = int(_generated.NATIVE_EXPORT_MAX)
NATIVE_INDEX_BYTES_MAX = int(_generated.NATIVE_INDEX_BYTES_MAX)
#: A fact name A is willing to join into a path (`\Z`, not `$`: JavaScript's `$` outside `m`
#: anchors at the very end; the generated module compiles the same pattern).
NATIVE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*\Z")
_SURROGATE = re.compile("[\ud800-\udfff]")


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


def _unspellable(path: str) -> bool:
    if "\0" in path:
        return True
    try:
        os.fsencode(path)
    except UnicodeEncodeError:
        return True
    return False


def _real_dir(p: str | Path) -> str:
    """The directory `p` names, as the DISK names it (Q1): the native realpath.

    A path the native realpath cannot resolve keeps the hand-written answer (J95-6 sweep,
    UNRULED): `os.path.realpath` (not strict) still follows the links it finds, so a dangling
    link answers its target and a missing name below a link answers the link's directory,
    where Node falls back to `path.resolve` and keeps the link's own spelling. So does a path
    holding a NUL or a lone surrogate the OS cannot encode (`os.path.realpath` raised
    ValueError / UnicodeEncodeError out of the call; Node answers the path). No caller hands
    one over (`HOME`, a resolved store root). `g7_j95b` pins both per side (`storage-tiers`)."""
    text = os.fspath(p)
    if not isinstance(text, str) or _unspellable(text):
        return os.path.realpath(text)
    try:
        os.stat(text)
    except OSError:
        return os.path.realpath(text)
    return str(_generated.real_dir(text))


def _readable_file(p: str) -> bool:
    """`p` is a regular file this process can read. Not "exists": a directory is not an index."""
    return bool(_generated.readable_file(p))


def _resolve_native_memory(run: Any, payload: dict[str, Any]) -> NativeMemory:
    """RULING Q1.2 -- the four branches, first one that ANSWERS wins (`resolveNativeMemory`).

    KEPT HAND-WRITTEN (J95-6 sweep, UNRULED): the generated resolver answers Node's on inputs
    the hand-written one reads differently, and no ruling moves Python there: an override or a
    configured directory edged with a character `str.strip` and JS `trim` disagree on (U+0085,
    U+001C-U+001F strip here and not in JS; U+FEFF trims in JS and not here), and a
    `settings.json` CPython's `json` reads and `JSON.parse` refuses (`NaN`, `Infinity`).
    `g7_j95b` pins each per side beside an agreeing neighbour (`storage-tiers`).
    """
    tried: list[str] = []

    override = str(os.environ.get(NATIVE_OVERRIDE_ENV) or "").strip()
    if override:
        return NativeMemory(dir=override, branch="env", tried=tried)
    tried.append("env")

    try:
        with open(os.path.join(run.home, ".claude", "settings.json"), encoding="utf-8") as fh:
            settings = json.load(fh)
        configured = settings.get("autoMemoryDirectory") if isinstance(settings, dict) else None
        if isinstance(configured, str) and configured.strip():
            directory = configured.strip()
            if _readable_file(os.path.join(directory, NATIVE_INDEX)):
                return NativeMemory(dir=directory, branch="settings", tried=tried)
    except (OSError, ValueError, UnicodeDecodeError):
        pass  # absent, unreadable, not JSON, not an object -- all "no answer", never an error
    tried.append("settings")

    raw = payload.get("transcript_path")
    transcript = ""
    if raw is not None:
        # The payload's JS reading (`||`, then `${}`) lives with the dispatcher; only a hook
        # carries `transcript_path`, so the dispatcher is loaded whenever this runs.
        from .hookadapter import _js_or, _js_str

        transcript = _js_str(_js_or(raw, "")).strip()
    if transcript:
        directory = os.path.join(os.path.dirname(transcript), "memory")
        if _readable_file(os.path.join(directory, NATIVE_INDEX)):
            return NativeMemory(dir=directory, branch="transcript", tried=tried)
    tried.append("transcript")

    return NativeMemory(dir=None, branch="unknown", tried=tried)


@dataclass
class _Home:
    home: str


def native_memory_dir(home: str) -> str | None:
    """RULING Q1.2 for a caller with no hook payload: branches 1 and 2 only (#204, J69-7).

    The capability tiers ask this from the MCP server, which never receives `transcript_path`,
    so branch 3 has nothing to read. Never raises; `None` is "no host data". The generated
    tiers call this one (`storage/tiers.py` rebinds `_g.native_memory_dir`), so the status
    line keeps the hand-written answer too."""
    return _resolve_native_memory(_Home(home), {}).dir


def _collapse_whitespace(text: Any) -> str:
    """Whitespace collapsed to single spaces, then trimmed the way `trim()` trims. `str()` first,
    as the hand-written helper spelled a YAML scalar (`True`, `1.0`), not as `String()` does."""
    return str(_generated.collapse_whitespace(str(text)))


def _native_fact_text(name: str, type_: str, description: str) -> str:
    """One exported file, in the host's own auto-memory shape.

    A description holding a lone surrogate keeps the hand-written spelling (J95-6 sweep,
    UNRULED): `json.dumps(ensure_ascii=False)` writes the surrogate raw, the generated
    `JSON.stringify` escapes it (`\\udc80`). The export never hands one over (the fact codec
    decodes UTF-8 with replacement); a direct call can."""
    if not (isinstance(description, str) and _SURROGATE.search(description)):
        return str(_generated.native_fact_text(name, type_, description))
    return "\n".join(
        [
            "---",
            f"name: {name}",
            f"description: {json.dumps(description, ensure_ascii=False)}",
            "metadata:",
            "  node_type: memory",
            f"  type: {type_}",
            "  source: bantamkit",
            "---",
            "",
            "Exported from bantamkit's project memory store. The body of this fact is not "
            "here: call",
            f"`mcp__bantamkit__memory_recall` with the name `{name}` to read it.",
            "",
            "Written once, only because the name was absent from this directory. bantamkit "
            "never",
            "rewrites and never deletes an entry here, so whatever the host does to this file "
            "stands.",
            "",
        ]
    )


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
