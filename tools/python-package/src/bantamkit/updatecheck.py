"""The update record on disk, and the five-state line `bantamkit_status` prints from it.

NOTHING HERE REACHES THE NETWORK, AND THAT IS THE WHOLE DESIGN. `selfupdate.py:29-31` keeps
AS-7's third reason alive after the flag itself was granted: the network lives "only on this
flag's own path, never on `bantamkit_status`, never at startup". Measured 2026-09-19 on this
machine, one registry GET costs 0.14-0.46 s on a good network and 10.0 s
(`selfupdate.DEFAULT_TIMEOUT_SECONDS`) on a captive one, against a 0.09 s cold stdio boot —
1.5x to 100x the entire server start, once per session per registered endpoint. So this
module opens ONE file and asks nobody anything. A writer outside both runtimes (the hook,
and `--update` out of the answer it already fetched) puts the number there; this module only
reads it.

WHAT THIS IS NOT. A newer version existing is NOT a degraded condition — ruled 2026-09-19 on
top of `mcpserver.py:906`'s "a footer on every result is noise". The server is serving
correctly; what is true is that a newer one exists. So nothing here is a `Condition`, nothing
here flips `Degraded`, and nothing here appears in `degraded_notice`.

NO TTL LIVES IN THIS READER. The comparison is between the version that is RUNNING and the
version the record last saw, so a stale record cannot manufacture a false "you are stale": if
the operator updated since, running >= recorded and the line goes quiet by itself. Freshness
is the writer's problem alone, which is what keeps every state here observed rather than
inferred, with no timer anywhere in a runtime.

## The record

    <homedir>/.bantamkit/update-check.json

    {"checked_at": "2026-09-19T21:04:11Z",
     "npm":  {"package": "bantamkit-mcp", "latest": "0.36.0",
              "checked_at": "2026-09-20T09:12:00Z"},
     "pypi": {"distribution": "bantamkit", "latest": "0.36.0"}}

Both registries, because they are two registries. THIS runtime reads `pypi.latest`; the Node
runtime reads `npm.latest`. That split is the `docs/porting.md` divergence row — the same
genuinely-different-object as `--update`'s URL row, not a new kind of one.

## TWO STAMPS, AND WHICH ONE DATES WHICH NUMBER (J62-13, 2026-09-21)

An ENTRY may carry a `checked_at` of its own: when THAT registry last answered. The
record's own `checked_at` is when a writer last refreshed the record AS A WHOLE, and it is
the fallback for an entry that carries no stamp — which is exactly right, because such an
entry was last written by a whole-record write.

THE SECOND STAMP EXISTS BECAUSE THE FIRST ONE WAS BEING USED TO DATE A NUMBER NOBODY HAD
ASKED FOR. Two of the three writers fill ONE key: `selfupdate.record_update` only ever holds
the version `--update` itself fetched, and `tools/hooks/update-probe.mjs` fills one key when
one registry answers and the other does not. Both stamped the record's `checked_at` anyway,
so the OTHER runtime's reader dated its own stale number by a check that never touched its
registry. Measured 2026-09-20 on this branch, one file, two readers, after a Node `--update`
took npm from 0.30.0 to 0.36.0 and left `pypi` at 0.30.0 from three weeks earlier:

    the reference (reads pypi):  update: bantamkit-mcp 0.30.0 is current as of 2026-09-20.
    the port      (reads npm):   update: bantamkit-mcp 0.30.0 is running; the package index
                                 has 0.36.0 — run `bantamkit-mcp --update`, …

`2026-09-20` is the day NPM was asked. PyPI was asked on the 1st. The date is in the sentence
so the operator can judge how old the claim is (see below), which is the one job it cannot do
while it names another registry's check.

`_checked_date` therefore SELECTS one stamp — the entry's when the entry carries one, the
record's otherwise — and then applies the single rule below to whatever it selected. One
selection and one rule, not two rules: a per-key stamp that is present and unparseable makes
the record unreadable exactly as a top-level one does.

A record written before this change carries no entry stamps at all, so every one of them
falls back and this module answers it byte for byte as it did — which is what keeps the
whole existing conformance table green rather than migrated.

THE PATH RESOLVES AGAINST `Path.home()` AND NOTHING ELSE. A `.bantamkit` directory relative
to a cwd is a MEMORY STORE, and creating one by accident is a defect class this repo has
already paid for (J54-3, `hostinstall.ts:362`). Nothing in this module writes, creates, or
mkdirs anything — not the file, not the directory — so a missing record is a state with its
own sentence rather than an error or a reason to write.

## THE SENTENCES ARE THE PRODUCT

The five below are named constants and are copied into `runtime-ts` BYTE FOR BYTE, the way
J46-30 copied `selfupdate`'s. Like those, they name the COMMAND `PROGRAM` — `bantamkit-mcp`,
the one word that is true on npm and on PyPI both — and never a package name, because the
PyPI distribution is `bantamkit` and the npm package is `bantamkit-mcp` and a sentence naming
either one could not be identical on both sides.

`{date}` is the `YYYY-MM-DD` PREFIX of the stamp that dates THIS KEY's number (see *Two
stamps* above), never a locale rendering: a rendered date would make the two runtimes
disagree on a machine set to another locale, and the `current` state names a date because the
record may be months old and "current" without one would be a claim the record cannot
support.

"then reconnect the host" is not politeness. It is measured reason 1 in `selfupdate.py:13-20`
— a running server keeps serving the code it loaded at startup — and an update line that did
not say so would be the confusion AS-7 predicted.

## What counts as unreadable

EVERY shape this reader cannot act on, and it NEVER raises for any of them: bytes that are
not UTF-8, text that is not JSON, JSON that is not an object, no key for this runtime, a
`latest` that is absent or is not a version, and a missing or unparseable SELECTED
`checked_at` — the entry's when it has one, the record's otherwise. A
leading UTF-8 BOM is NOT one of them — see `load_record`: both runtimes accept it, which is
what `tools/conformance/suites/updatecheck.mjs`'s BOM arms prove and why it is not a
`docs/porting.md` divergence row. The
`checked_at` rule is unconditional rather than applied only to the `current` sentence: a
record that cannot say when it was written is not a record, and one rule is one thing for the
port to reproduce instead of two.

Both checks are deliberately SHAPE checks and not parsers — a `YYYY-MM-DD` prefix, and a
dotted version whose first component is digits — because a `datetime` parse and a PEP 440
parse are each a second, larger thing for `runtime-ts` to reproduce exactly, in service of
strings neither writer here can produce. Same reasoning as the version key's
(`runtime-ts/src/versionseams.ts`, `selfupdate._version_key` until J97-2).

Version ordering is `compare_versions`, imported rather than reimplemented (since J97-2 from
`_generated.versioncmp`, which `selfupdate` re-exports). There is no second comparator in this
codebase and this module does not add one.

Layer 5 (Composition): this module reads a file off the operator's home directory and exists
to be called from `mcpserver.bantamkit_status`. It imports no `mcp` and reaches no network.

## Generated (#316 G9, J97-2)

The reader is `runtime-ts/src/updatecheck.ts` compiled by crabpot (`_generated/updatecheck.py`,
over `_generated/versioncmp.py` and `_generated/versionseams.py`); this module is its shim. The
read, the JSON parse and the update command are the seams of `runtime-ts/src/updateseams.ts`,
each an adapter row with a Python half; the strip, the sentence filling and the version order are
compiled. U1-U4 and V1-V4 of J97-1 are as the owner ruled
them on 2026-12-10 (J97-L; `docs/porting.md`, "G9 as it stands").

What stays here: the public names and their signatures, `UpdateStatus`, the path
(`_home() / RECORD_DIR / RECORD_NAME`, a `Path`, never Node's normalising join) and the command
(`update_command`). Since #316 J105-PT19 (ruling R3) assigning a name of this module does not
reach the compiled decision.

The import cycle is gone: the hand-written module imported `PROGRAM` and `compare_versions` from
`selfupdate`, which imported this module inside `record_update`; this shim imports nothing from
`selfupdate`.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path
from typing import Any

from crabpot_runtime import _JS_UNDEFINED

import bantamkit.stdlib312 as _stdlib312  # noqa: F401  (a name of the hand-written module)
from bantamkit._generated import updatecheck as _g
from bantamkit._generated.shellwords import quote_words as _quote_words
from bantamkit._generated.versioncmp import compare_versions  # noqa: F401 - public re-export

__all__ = [
    "PROGRAM",
    "KEY",
    "RECORD_DIR",
    "RECORD_NAME",
    "UPDATE_NEVER",
    "UPDATE_AVAILABLE",
    "UPDATE_CURRENT",
    "UPDATE_AHEAD",
    "UPDATE_UNREADABLE",
    "STATE_NEVER",
    "STATE_AVAILABLE",
    "STATE_CURRENT",
    "STATE_AHEAD",
    "STATE_UNREADABLE",
    "STATES",
    "SOURCE_ABSENT",
    "SOURCE_UNREADABLE",
    "SOURCE_RECORD",
    "UpdateStatus",
    "record_path",
    "load_record",
    "read_record",
    "decide",
    "update_status",
    "update_line",
    "update_command",
]

#: The command the operator types, on both runtimes (equal to `selfupdate.PROGRAM`, pinned).
PROGRAM: str = _g.PROGRAM

#: The key of the record THIS runtime reads. Divergent by construction: `runtime-ts` reads
#: `npm`. Registered as a `docs/porting.md` divergence row by J57-5 (the seam
#: `updateseams.RECORD_KEY` since J97-2).
KEY: str = _g.KEY

#: The two path components, spelled once (`runtime-ts/src/updatecheck.ts`).
RECORD_DIR: str = _g.RECORD_DIR
RECORD_NAME: str = _g.RECORD_NAME

# --- the sentences (their comments are in `runtime-ts/src/updatecheck.ts`) ----------------

UPDATE_NEVER: str = _g.UPDATE_NEVER
UPDATE_AVAILABLE: str = _g.UPDATE_AVAILABLE
UPDATE_CURRENT: str = _g.UPDATE_CURRENT
UPDATE_AHEAD: str = _g.UPDATE_AHEAD
UPDATE_UNREADABLE: str = _g.UPDATE_UNREADABLE

# --- the states and what the loader found ---------------------------------------------------

STATE_NEVER: str = _g.STATE_NEVER
STATE_AVAILABLE: str = _g.STATE_AVAILABLE
STATE_CURRENT: str = _g.STATE_CURRENT
STATE_AHEAD: str = _g.STATE_AHEAD
STATE_UNREADABLE: str = _g.STATE_UNREADABLE
STATES = tuple(_g.STATES)

SOURCE_ABSENT: str = _g.SOURCE_ABSENT
SOURCE_UNREADABLE: str = _g.SOURCE_UNREADABLE
SOURCE_RECORD: str = _g.SOURCE_RECORD

@dataclass(frozen=True)
class UpdateStatus:
    """Which of the five states, and the one line that says so.

    Both halves are returned because the conformance gate needs the STATE (the bit that must
    not differ between runtimes) while `bantamkit_status` needs the LINE (the bit an operator
    reads). Deriving either from the other would be a second decision somewhere.
    """

    state: str
    line: str


def _home() -> Path:
    """`Path.home()`, behind a name so a test can point it somewhere nobody lives.

    The same seam `hostinstall._home` is, for the same reason: every path in this module is
    derived from this one call, so redirecting it is total.
    """
    return Path.home()


def record_path() -> Path:
    """`<homedir>/.bantamkit/update-check.json`. Never relative to a cwd — see the docstring.

    Returns a path whether or not anything is at it. Nothing here creates either component.
    Joined with `Path`, as it always was: the generated `recordPath` joins with Node's
    `path.join`, which normalises a `..` the operator's HOME may hold.
    """
    return _home() / RECORD_DIR / RECORD_NAME


def load_record(path: Path | None = None) -> tuple[str, dict[str, Any] | None]:
    """`(SOURCE_*, record)`. Opens one file, creates nothing, and never raises.

    The generated `loadRecord` over the `readRecordText` / `parseRecordText` seams, whose Python
    halves are this function's old body (`Path.read_text(encoding='utf-8-sig')`,
    `stdlib312.json_loads`): `ENOENT` and `ENOTDIR` are ABSENT, every other `OSError` and
    undecodable bytes or bad JSON UNREADABLE, a leading BOM accepted; its doc comment, and
    `updateseams.ts`'s, carry the argument and the J62-16 amendment. A record holding `NaN` or
    `Infinity` (U1), or nested deeper than 9,997 levels or past the interpreter's limit (U4), is
    UNREADABLE (ruled 2026-12-10, J97-L; the last raised `RecursionError` before).
    """
    target = record_path() if path is None else Path(path)
    found = _g.load_record(target)
    return (found["source"], found["record"])


def read_record(path: Path | None = None) -> dict[str, Any] | None:
    """The parsed record, or `None` when there is not one. Creates nothing, never raises.

    `None` deliberately does NOT say which of absent-or-unreadable it was — a caller that
    needs the difference calls `load_record`, which is the one this module's own decision
    uses. This is the convenience surface for a caller that only wants the object.
    """
    return load_record(path)[1]


def update_command() -> str:
    """The command `UPDATE_AVAILABLE` tells the operator to run: THIS interpreter, absolute.

    job66/#171. `sys.executable`, double-quoted, then the arguments the installer records
    (`-E -P -m bantamkit.mcpserver`, without `-E` where `PYTHONPATH` is what finds this package)
    and `--update` -- the interpreter that is running this server, so the command needs no PATH (a
    host launched from a GUI gets `/usr/bin:/bin`) and runs the same install that answered. The
    quotes hold a home directory with a space in it. The port fills in `process.execPath`
    and its own `cli.js` instead. The generated decision asks this function (the
    `updateCommand` seam), so rebinding it here reaches the sentence.
    """
    flags = "-P" if _on_pythonpath() else "-E -P"
    return f"{_quote_words([sys.executable])} {flags} -m bantamkit.mcpserver --update"


def _on_pythonpath() -> bool:
    """Whether this process may have found bantamkit, or a package it needs, through the
    environment that `-E` leaves out. Read from the environment and from where each package is or
    would be loaded from: none is imported and no process is started, since a hook asks at every
    session start."""
    if os.environ.get("PYTHONHOME"):
        return True
    named = os.environ.get("PYTHONPATH", "").split(os.pathsep)
    entries = {os.path.realpath(entry) for entry in named if entry}
    needs = ("bantamkit", "crabpot_runtime", "mcp", "httpx", "jsonschema", "yaml")
    found = (_file_of(name) for name in needs)
    return any(os.path.realpath(os.path.join(f, "..", "..")) in entries for f in found if f)


def _file_of(name: str) -> str | None:
    module = sys.modules.get(name)
    if module is not None:
        return getattr(module, "__file__", None)
    try:
        spec = find_spec(name)
    except (ImportError, ValueError):
        return None
    return None if spec is None else spec.origin


#: An entry the generated code reads as JS reads a JSON value; anything else is handed over as
#: "no entry", which is what the hand-written `isinstance(entry, dict)` made of it.
_JSON_VALUE = (dict, list, str, int, float)

#: The key a borrowed view of the record holds its entry under (`_entry_view`).
_VIEW = "entry"


def _entry_view(record: dict[Any, Any], key: Any) -> dict[str, Any]:
    """The two things the decision reads of `record`, as the hand-written module read them:
    `record.get(key)` (any hashable key; an entry that is not a dict is no entry) and
    `record.get("checked_at")`. Used for a key that is not a `str` and for an entry no JSON text
    can hold (a tuple, an object), which the generated code would read as JS reads an object."""
    entry = record.get(key)
    view = entry if isinstance(entry, dict) else None
    return {_VIEW: view, "checked_at": record.get("checked_at")}


def decide(
    installed: str,
    source: str,
    record: dict[str, Any] | None,
    key: str = KEY,
    command: str | None = None,
) -> UpdateStatus:
    """The five-state decision, pure: no filesystem, no clock, no network, no TTL.

    Split from the reading so the conformance harness and the tests can construct a state
    directly and so the only thing that touches a disk is `load_record`. The generated `decide`;
    a `record` that is not a dict is no record, as the hand-written `isinstance` made it.
    """
    if not isinstance(record, dict):
        record = None
    elif source == SOURCE_RECORD:
        if type(key) is not str:
            record, key = _entry_view(record, key), _VIEW
        else:
            entry = record.get(key)
            if entry is not None and not isinstance(entry, _JSON_VALUE):
                record, key = _entry_view(record, key), _VIEW
    # `format`, as `str.format` rendered a command that is no `str`; the compiled fill would
    # render it as JS does (`1.0` as `1`).
    command = _JS_UNDEFINED if command is None else format(command)
    found = _g.decide(installed, source, record, key, command)
    return UpdateStatus(found["state"], found["line"])


def update_status(
    installed: str,
    key: str = KEY,
    path: Path | None = None,
    command: str | None = None,
) -> UpdateStatus:
    """Read the record and decide. The whole reader, in one call, for `bantamkit_status`."""
    source, record = load_record(path)
    return decide(installed, source, record, key, command)


def update_line(
    installed: str,
    key: str = KEY,
    path: Path | None = None,
    command: str | None = None,
) -> str:
    """Exactly one of the five sentences. Always a line: there is no silent state here."""
    return update_status(installed, key, path, command).line

