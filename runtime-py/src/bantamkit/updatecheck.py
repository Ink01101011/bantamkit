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

The reader is `runtime-ts/src/updatecheck.ts` compiled by ts2py (`_generated/updatecheck.py`,
over `_generated/versioncmp.py`); this module is its shim. The read, the JSON parse, the strip,
the `str.format` and the update command are the seams of `runtime-ts/src/updateseams.ts` (the
version key and part order those of `versionseams.ts`), each an adapter row whose Python half is
the code this module and `selfupdate` held. U1-U4 and V1-V4 of J97-1 are as the owner ruled
them on 2026-12-10 (J97-L; `docs/porting.md`, "G9 as it stands").

What stays here: the public names and their signatures, `UpdateStatus`, the path
(`_home() / RECORD_DIR / RECORD_NAME`, a `Path`, never Node's normalising join), the command
(`update_command`), and the call-time reads the hand-written module made. Every module-level
name a function of the hand-written module read at call time still reaches the decision when a
caller rebinds it here: `_sync` hands the generated module each constant, and each rebound
function or pattern through a bridge (a `[[rebound]]` row each, so the compiled module reads
it). `runtime-py/tests/test_shim_rebinds_updatecheck.py` holds them to e2aabb5f's answers.

The import cycle is gone: the hand-written module imported `PROGRAM` and `compare_versions` from
`selfupdate`, which imported this module inside `record_update`; this shim imports nothing from
`selfupdate`.
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import bantamkit.stdlib312 as _stdlib312  # noqa: F401  (a name of the hand-written module)
from bantamkit._generated import updatecheck as _g
from bantamkit._generated._ts2py_runtime import _JS_UNDEFINED
from bantamkit._generated.versioncmp import compare_versions

# J97-X (S2): the generated module's names as first imported, kept on it. `_resync` sets a name a
# caller rebinds here on the generated module (a constant, or a bridge back into this module), and
# `importlib.reload` re-runs this file against it: every capture below (`_G_*`, the constants, the
# originals `_resync` compares with) must read the generated names, not what a rebinding left there,
# or a reload calls its own bridge (`RecursionError`) and keeps the rebound values. So they are put
# back first, and a reload answers as a fresh import.
for _name, _value in vars(_g).setdefault(
    "__bantamkit_generated__", {k: v for k, v in vars(_g).items() if not k.startswith("__")}
).items():
    if vars(_g).get(_name) is not _value:
        setattr(_g, _name, _value)
del _name, _value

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

#: The two shapes, as the hand-written module spelled them. The generated module checks its own
#: (`VERSION`, `DATE_PREFIX` in the TypeScript, the same classes); these are read only when a
#: caller rebinds one here, through the `_version_shaped` / `_date_prefix` bridges below.
_VERSION = re.compile(r"^[0-9]+(?:\.[0-9A-Za-z_+-]+)*$")
_DATE_PREFIX = re.compile(r"^([0-9]{4}-[0-9]{2}-[0-9]{2})")

#: The generated module's own entry and stamp readers (the hand-written `_latest_in` and
#: `_checked_date`), here so that a caller may rebind them as before.
_latest_in = _g._latest_in
_checked_date = _g._checked_date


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
    _sync()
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

    job66/#171. `sys.executable`, double-quoted, then `-m bantamkit.mcpserver --update` --
    the interpreter that is running this server, so the command needs no PATH (a host
    launched from a GUI gets `/usr/bin:/bin`) and runs the same install that answered. The
    quotes hold a home directory with a space in it. The port fills in `process.execPath`
    and its own `cli.js` instead. The generated decision asks this function (the
    `updateCommand` seam), so rebinding it here reaches the sentence.
    """
    return f'"{sys.executable}" -m bantamkit.mcpserver --update'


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
    _sync()
    if not isinstance(record, dict):
        record = None
    elif source == SOURCE_RECORD and _latest_in is _LATEST_IN and _checked_date is _CHECKED_DATE:
        if type(key) is not str:
            record, key = _entry_view(record, key), _VIEW
        else:
            entry = record.get(key)
            if entry is not None and not isinstance(entry, _JSON_VALUE):
                record, key = _entry_view(record, key), _VIEW
    found = _g.decide(installed, source, record, key, _JS_UNDEFINED if command is None else command)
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


# --- what a caller may rebind (J97-2) -----------------------------------------------------
#
# Every module-level name of the hand-written module that one of its functions read at call
# time reaches the generated module as it reached the hand-written one: `_sync` hands it each
# constant and, for a function or pattern a caller has rebound here, a bridge the generated
# code calls by that name (a `[[rebound]]` row each, so the compiled module reads it too). The
# names this module reads itself (`_home`, `RECORD_DIR`, `RECORD_NAME`, `record_path`,
# `load_record`, `decide`, `update_status`, `update_command`, `UpdateStatus`) need no bridge.


def _version_shaped_bridge(text: str) -> bool:
    """`_latest_in`'s shape check, asked of a `_VERSION` a caller rebound here."""
    return bool(_VERSION.match(text))


def _date_prefix_bridge(text: str) -> str | None:
    """`_checked_date`'s prefix, asked of a `_DATE_PREFIX` a caller rebound here."""
    found = _DATE_PREFIX.match(text)
    return found.group(1) if found else None


def _compare_versions_bridge(installed: str, latest: str) -> int:
    """A `compare_versions` a caller rebound here, asked as the hand-written `decide` asked it:
    `order < 0`, then `order == 0`, by Python's rules (so `False` is current and `None` raises
    `TypeError`), handed to the generated decision as the -1, 0 or 1 it compares by JS's."""
    order = compare_versions(installed, latest)
    if order < 0:
        return -1
    return 0 if order == 0 else 1


#: Constants the generated module holds this module's value of.
_SYNCED = (
    "PROGRAM",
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
    "SOURCE_ABSENT",
    "SOURCE_UNREADABLE",
    "SOURCE_RECORD",
)

#: `(name here, generated name, bridge)`: while `name` is not this module's own, the generated
#: module calls `bridge` by its name (`None`: the caller's function itself).
_BRIDGED = (
    ("_latest_in", "_latest_in", None),
    ("_checked_date", "_checked_date", None),
    ("compare_versions", "compare_versions", _compare_versions_bridge),
    ("_VERSION", "_version_shaped", _version_shaped_bridge),
    ("_DATE_PREFIX", "_date_prefix", _date_prefix_bridge),
)

_LATEST_IN = _latest_in
_CHECKED_DATE = _checked_date
_ORIGINAL = {name: globals()[name] for name in (*_SYNCED, *(n for n, _, _ in _BRIDGED))}
_GENERATED = {target: getattr(_g, target) for _, target, _ in _BRIDGED}


def _sync() -> None:
    """Hand the generated module every name above a caller may have set here, when one was.

    Asked on every call into the generated module, so it costs one global read until a name of
    this module is set or deleted (`_Shim` marks it); then `_resync` runs once."""
    if _DIRTY:
        _resync()


def _resync() -> None:
    """Hand the generated module every name above a caller may have set here."""
    global _DIRTY
    _DIRTY = False
    names = globals()
    original = _ORIGINAL
    for name in _SYNCED:
        value = names[name]
        if getattr(_g, name) is not value:
            setattr(_g, name, value)
    for name, target, bridge in _BRIDGED:
        value = names[name]
        if value is original[name]:
            want = _GENERATED[target]
        else:
            want = value if bridge is None else bridge
        if getattr(_g, target) is not want:
            setattr(_g, target, want)


class _Shim(type(sys)):  # type: ignore[misc]
    """This module's own class: setting or deleting any of its names (`setattr`,
    `monkeypatch.setattr`, `delattr`) marks it for `_sync`, which then hands the generated module
    the names again; a name set back to its original hands back the generated one. A write into
    `vars()` / `globals()` from outside bypasses it, and is not a rebinding this module supports."""

    def __setattr__(self, name: str, value: Any) -> None:
        super().__setattr__(name, value)
        self.__dict__["_DIRTY"] = True

    def __delattr__(self, name: str) -> None:
        super().__delattr__(name)
        self.__dict__["_DIRTY"] = True


#: Whether a name was set since the generated module was last handed them (`_Shim`).
_DIRTY = True
sys.modules[__name__].__class__ = _Shim
