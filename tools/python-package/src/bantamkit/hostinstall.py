"""Wire this server into an MCP host's configuration (`--install <host>`).

Every host wants a JSON entry in a different file under a different key (VS Code says `servers`,
the others `mcpServers`), so this writes the entry instead of documenting it.

Claude Code's configuration is `~/.claude.json`, which also holds the host's own state, so
`--install claude` runs `claude mcp add`. The other three files hold only server entries and are
edited directly.

The command recorded is what is running: this interpreter by absolute path, with
`-E -P -m bantamkit.mcpserver`. The Node side records its own absolute command in the same way,
so the two outputs differ by construction (ruled in `docs/porting.md`).

`--install` never prompts: a host's command channel and CI have no TTY. An entry that differs is
reported with both values and a `--force` to re-run with.

Layer 5 (Composition): this module reads and writes host files and shells out. Nothing in the
runtime imports it; `mcpserver.py` calls it from the flag and returns before a store or a
transport exists, the same shape `--assets-root` uses.

## Generated

The installer is `runtime-ts/src/hostinstall.ts` and the host file's own rules (where it is, the
read, the write, the backup) are `runtime-ts/src/hostfile.ts`, both compiled by crabpot
(`_generated/hostinstall.py`, `_generated/hostfile.py`); this module is their shim. Written here is
what only Python answers: what a host should launch (`this_command`, `hook_command`,
`_own_hook_command`, `_older_commands`) and the conversion of plain Python values to the tagged ones
the generated code holds. A test may replace `_home`, `_read_config`, `_write_config`,
`_base_can_import` and `this_command`; the generated code asks these names at call time.

Assigning any other name (`hostinstall.ENTRY = x`) changes what a read here answers and nothing the
installer does.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shlex
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any as _Any

from crabpot_runtime import _JsBigInt, _JsMap, _JsTypeError

from . import stdlib312 as _stdlib312
from ._generated import gitsafe as _gitsafe
from ._generated import hostfile as _file
from ._generated import hostinstall as _g

__all__ = [
    "ENTRY",
    "HOOK_EVENTS",
    "HOOK_MARKER_KEY",
    "HOOK_MARKER_VALUE",
    "HOOK_TIMEOUT",
    "HOSTS",
    "HookConsentUnavailable",
    "HookDeclined",
    "InstallError",
    "claude_settings_path",
    "config_key",
    "entry_for",
    "has_bantamkit_hooks",
    "hook_command",
    "host_config_path",
    "install",
    "install_hooks",
    "remove_hooks",
    "this_command",
]

#: This package's own `__init__.py`.
_PACKAGE = Path(__file__).with_name("__init__.py")

# The four hosts, in the order they print in `--help`. `claude` first because it is the one
# with its own installer and therefore the one whose arm is different.
HOSTS: tuple[str, ...] = tuple(_g.HOSTS)

# The entry name written into every host. One word, so a person reading their own config
# can see where it came from, and so a second run can find what the first one wrote.
ENTRY = _g.ENTRY

# The generated refusal classes, named as this module's: the hand-written classes were
# `bantamkit.hostinstall.InstallError` and the two hook refusals, and that is what a traceback's
# last line, a pickle and `__module__` still say.
InstallError = _g.InstallError
InstallError.__module__ = __name__
InstallError.__doc__ = (
    "A refusal, carrying the sentence the operator should read. Never a traceback."
)


def _home() -> Path:
    return Path.home()


def host_config_path(host: str) -> Path:
    """The file `--install <host>` would write, on this platform.

    Resolved from `_home()` (and `APPDATA` on Windows) only, so a test that moves `HOME` cannot
    reach a real configuration file. `claude` has no entry: its arm shells out to `claude mcp
    add`, and the host is free to change its layout.
    """
    if not isinstance(host, str):
        raise InstallError(f"no configuration file is written for {host}")
    return Path(_g.host_config_path(host))


def config_key(host: str) -> str:
    """`servers` in VS Code, `mcpServers` everywhere else.

    This single word is the reason this command exists. It is not a stylistic difference:
    a correct entry under the wrong key is silently ignored, and the reader has no error to
    search for.
    """
    return _g.config_key(host)


def entry_for(host: str, command: str, args: list[str]) -> dict:
    """The server entry, in the shape the host expects.

    VS Code's documented example carries `type: "stdio"`; the other three do not use it. The
    field is written only where the host's own documentation shows it, because a key a host
    does not read is a key a reader has to wonder about.
    """
    return _g.entry_for(host, command, list(args))


def _asks_for_a_path(path: _Any) -> None:
    """A path given as a `str` whose file is there: the hand-written read's own `AttributeError`,
    which named `read_text` (J97-X, S7)."""
    if not hasattr(path, "read_bytes") and _stdlib312.path_exists(path):
        path.read_text  # noqa: B018


def _read_config(path: Path) -> dict:
    """The file as an object, or a refusal that says why -- never a partially-read file.

    `hostfile.ts`'s `readHostFile`, its answer as plain Python values. A test may replace this name;
    the installer calls the generated read itself while it has not (`replacedRead`)."""
    try:
        _asks_for_a_path(path)
    except OSError:
        pass  # the read refuses it in its own words
    return _untag(_file.read_host_file(str(path)), {})


def _write_config(path: Path, data: dict) -> None:
    """Write the whole object, atomically, leaving no half-file behind on a crash.

    `hostfile.ts`'s `writeHostFile`. A test may replace this name (`replacedWrite`). `json.dumps`
    first: it refuses what JSON cannot hold in its own words, and writes a tuple as a list."""
    try:
        plain = json.loads(json.dumps(data))
    except RecursionError:
        raise _file._too_deep(str(path)) from None
    _file.write_host_file(str(path), _tag(plain, {}))


#: The two as written here: while a name still is one of these, nothing replaced it.
_READ_CONFIG = _read_config
_WRITE_CONFIG = _write_config


def install(host: str, command: str, args: list[str], force: bool = False) -> str:
    """Register this server with `host`. Returns the report to print; raises `InstallError`.

    The three file-writing hosts share one path: read, compare, back up, merge, write. The
    comparison is against the entry this run WOULD write, so a second run with the same
    command is a no-op that says so rather than a rewrite that looks like work.
    """
    if not isinstance(host, str):
        raise _g._unknown_host(repr(host))
    if host in HOSTS and isinstance(command, str) and isinstance(args, list):
        # `" ".join(args)`'s own refusal of an item that is no string; it came after the write
        # until #316 J105-PT87.
        for at, arg in enumerate(args):
            if not isinstance(arg, str):
                found = type(arg).__name__
                raise TypeError(f"sequence item {at}: expected str instance, {found} found")
    try:
        return _g.install(host, command, args, force)
    except _JsTypeError as exc:
        # J103-A2 (F8): the generated `install`'s refusal of a command that is not a string or
        # args that are not a list, raised here as CPython's own `TypeError` (the class Node's
        # caller sees), the sentence unchanged.
        if str(exc) == _g.ARGS_REFUSAL:
            raise TypeError(str(exc)) from None
        raise


#: How a host starts this server: `-P` leaves the working directory out of the module path, `-E`
#: leaves `PYTHONPATH` out, which may name it too. The other two are the forms of earlier releases.
_ALONE_ARGS = ("-E", "-P", "-m", "bantamkit.mcpserver")
_MODULE_ARGS = ("-P", "-m", "bantamkit.mcpserver")
_OLDER_ARGS = ("-m", "bantamkit.mcpserver")

_SCRIPT = "bantamkit-mcp"

_NOTE = (
    "without PYTHONPATH this Python does not start this bantamkit, "
    "so the command has no -E and still reads PYTHONPATH"
)

#: Exit 0: the interpreter that runs this starts the bantamkit whose `__init__.py` is `argv[1]`,
#: with the packages it needs (it loads each only when it is used), and finds the modules named
#: after it.
_ALONE_PROBE = """
import importlib.util, os, sys
import bantamkit, bantamkit.mcpserver, httpx, jsonschema
same = os.path.realpath(bantamkit.__file__) == os.path.realpath(sys.argv[1])
found = all(importlib.util.find_spec(name) is not None for name in sys.argv[2:])
sys.exit(0 if same and found else 3)
"""

#: Seconds; past it there is no answer, and the form without `-E` is recorded.
_ALONE_TIMEOUT = 30

_ALONE: dict[str, bool] = {}


def _starts_alone(python: str) -> bool:
    """Whether `python -E -P` starts this very bantamkit: tried once per interpreter."""
    if python not in _ALONE:
        needs = ["mcp"] if importlib.util.find_spec("mcp") is not None else []
        command = [python, "-E", "-P", "-B", "-c", _ALONE_PROBE, str(_PACKAGE), *needs]
        try:
            done = subprocess.run(
                command,
                cwd=_gitsafe.elsewhere(),
                env=_gitsafe.program_env(),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=_ALONE_TIMEOUT,
                check=False,
            )
            _ALONE[python] = done.returncode == 0
        except (OSError, ValueError, subprocess.SubprocessError):
            _ALONE[python] = False
    return _ALONE[python]


def _interpreter() -> str:
    """This interpreter, absolute. A virtual environment's is a link to the base one, and the LINK
    is what finds the environment (`pyvenv.cfg` beside it): it is written as it is reached."""
    if sys.prefix != sys.base_prefix:
        return os.path.abspath(sys.executable)
    return str(_stdlib312.path_resolve(Path(sys.executable)))


def _console_script() -> str | None:
    """The console script this process was started by, absolute, or `None`."""
    argv0 = Path(sys.argv[0]) if sys.argv and sys.argv[0] else None
    if argv0 is None or not argv0.name.startswith(_SCRIPT) or not _stdlib312.path_exists(argv0):
        return None
    return str(_stdlib312.path_resolve(argv0))


def _plain_command() -> tuple[str, list[str]]:
    """The command without `-E`: the console script that runs, else the interpreter with `-P`."""
    script = _console_script()
    return (_interpreter(), list(_MODULE_ARGS)) if script is None else (script, [])


def this_command() -> tuple[str, list[str]]:
    """What a host should run to get THIS server.

    `<python> -E -P -m bantamkit.mcpserver` by absolute path, so the entry depends on neither the
    host's PATH nor its folder, and no module comes from that folder whatever `PYTHONPATH` holds
    (the console script cannot promise that). Where this form does not start this bantamkit (it
    is on `PYTHONPATH` only) the answer is `_plain_command()`, and the report says why.
    """
    python = _interpreter()
    if _starts_alone(python):
        return python, list(_ALONE_ARGS)
    return _plain_command()


#: As written here: while the name still is this one, nothing replaced it.
_THIS_COMMAND = this_command


def _command_note(command: str, args: list[str]) -> str | None:
    """The report's line for a command without `-E`, `None` for any other."""
    return _NOTE if (command, args) == _plain_command() else None


#: What `_base_can_import` runs in the base interpreter: is `bantamkit` found on the path it
#: starts with? `-E` drops the `PYTHON*` variables a host does not pass, `-P` keeps the working
#: directory out, and `find_spec` of a top-level name runs no module code. Exit 0 found, 3 not.
_BASE_IMPORT_PROBE = (
    "import importlib.util, sys; "
    "sys.exit(0 if importlib.util.find_spec('bantamkit') is not None else 3)"
)

#: Seconds the probe may take before it counts as no answer (the child is killed).
_BASE_PROBE_TIMEOUT = 5


def _base_can_import(base: str) -> bool | None:
    """Whether the interpreter `base` can import bantamkit: `True`, `False`, or `None` when the
    probe gave no answer (it could not start, timed out, or exited otherwise). #316 J103-AX
    (J103-AR M1): one bounded run, `-E -P -B`, nothing read from stdin and nothing printed."""
    try:
        done = subprocess.run(
            [base, "-E", "-P", "-B", "-c", _BASE_IMPORT_PROBE],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=_BASE_PROBE_TIMEOUT,
            check=False,
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return {0: True, 3: False}.get(done.returncode)


def _older_commands() -> list[tuple[str, list[str]]]:
    """The commands an older release of this package wrote for the launcher running now.

    This interpreter without a flag, with `-P` alone, and the console script (0.x releases).
    `install` leaves out the one it is about to write. A failure is no older command.

    Releases also wrote the base interpreter a virtual environment links to, which cannot import
    bantamkit; such an entry is stale and `install` replaces it without `--force`. The same bytes
    are a working entry when the base interpreter CAN import bantamkit (`pip install --user`), or
    when a person wrote it: then, or when the probe (`_base_can_import`, run only when a
    differing entry is there) gives no answer, it is refused like any other differing entry.
    """
    try:
        python = _interpreter()
        beside = Path(os.path.abspath(sys.executable)).parent / _SCRIPT
        if os.name == "nt":
            beside = beside.with_suffix(".exe")
        script = _console_script() or str(_stdlib312.path_resolve(beside))
        older = [(python, list(_OLDER_ARGS)), (python, list(_MODULE_ARGS)), (script, [])]
        if sys.prefix == sys.base_prefix:
            return older
        base = str(_stdlib312.path_resolve(Path(sys.executable)))
        if base != os.path.abspath(sys.executable) and _base_can_import(base) is False:
            older.append((base, list(_OLDER_ARGS)))
        return older
    except Exception:  # noqa: BLE001 - an observation; see the docstring
        return []


# ==============================================================================================
# `--install-hooks` / `--remove-hooks`: the seven hook entries in `~/.claude/settings.json`
# ==============================================================================================
#
# These two flags ASK before they write, unlike `--install`: they rewrite the user's own settings
# file and register a command that runs on every tool call. Removal takes the same gate as
# install: it rewrites the same file, and an unasked run of it has destroyed real entries.
#
# The terminal is not looked at here. `ask` is a callable when there is one to ask at and `None`
# when there is none (`mcpserver.py` decides from `sys.stdin.isatty()`), so that the refusals are
# testable without a pty:
#
#   ask is a callable        -> print the plan, ask, and honour the answer
#   yes is True              -> print the plan and proceed; `--yes` is written-down consent
#   ask is None and no --yes -> HookConsentUnavailable. Nothing is printed, nothing is written.
#
# `BANTAMKIT_DREAM_TIMEOUT_MS` is a test seam and is never written into a settings file.

# The seven events, their matchers, and their order, which both runtimes iterate, so it decides
# the bytes of a freshly written `hooks` object. `PostToolUse` must stay matcher-less: it logs
# every tool call and runs the `memory_save` half for that tool, so a second, narrower entry
# would run that half twice.
HOOK_EVENTS: tuple[tuple[str, str | None], ...] = tuple(
    (event, matcher) for event, matcher in _g.HOOK_EVENTS
)

# The per-entry `timeout`, in seconds, carried from `tools/hooks/install.mjs`.
HOOK_TIMEOUT: int = _g.HOOK_TIMEOUT

_EVENT_NAMES: str = _g._EVENT_NAMES

HookConsentUnavailable = _g.HookConsentUnavailable
HookConsentUnavailable.__module__ = __name__
HookConsentUnavailable.__doc__ = (
    "There is no terminal to ask at and `--yes` was not given. Exit 2, nothing written."
)

HookDeclined = _g.HookDeclined
HookDeclined.__module__ = __name__
HookDeclined.__doc__ = "The person was asked and did not say yes. Exit 1, and nothing was written."


def _consent_unavailable(flag: str, verb: str) -> HookConsentUnavailable:
    """The refusal for both flags, from one template, so that the two cannot drift apart."""
    return _g._consent_unavailable(flag, verb)


def claude_settings_path() -> Path:
    """The only file the two hook flags touch: `~/.claude/settings.json`, user scope.

    Hooks are a Claude Code concept, so there is no host argument. Resolved from `_home()` only.
    """
    return Path(_g.claude_settings_path())


def hook_command(command: str, args: list[str]) -> str:
    """The one command all seven entries run. The event arrives on stdin, never in argv.

    `shlex.join` rather than `" ".join`: a home directory or an interpreter path with a space
    in it is the normal case on Windows and not an edge one, and the port's `shlexJoin` is a
    transcription of `shlex.quote`'s own rule, so the two runtimes quote identically.
    """
    return shlex.join([command, *args, "--hook"])


# THE OWNERSHIP MARKER: what says an entry is ours. It is written on the inner hook object,
# where Claude Code keeps unknown keys through a `/hooks` edit, and the hook still fires with it
# there. Presence is the test and the value is never read, so that a later release may write
# another value without orphaning the entries an earlier one wrote.
HOOK_MARKER_KEY = _g.HOOK_MARKER_KEY
# What we write today. Informational only -- HOOK_MARKER_KEY's PRESENCE decides ownership.
HOOK_MARKER_VALUE = _g.HOOK_MARKER_VALUE


def _hook_entry(matcher: str | None, command: str) -> dict:
    """One entry, in the shape Claude Code reads. `matcher` first, and only where there is one."""
    return _g._hook_entry(matcher, command)


def _is_legacy_ours(hook: dict) -> bool:
    """The two command spellings bantamkit wrote for entries that predate the marker.

    1. `tools/hooks/install.mjs`: `node <abs>/tools/hooks/bantamkit-hook.mjs`. The token is in the
       filename, so it is there whatever the checkout is called.
    2. This module: `<interpreter> <entry point> --hook`, recognised only when the command names
       bantamkit; from another install path nothing can claim it (`docs/hooks.md` says to delete
       those by hand).

    Narrow on purpose: an entry that merely mentions `bantamkit` in a matcher, a `statusMessage`
    or a script's filename is not ours.
    """
    return bool(_g._is_legacy_ours(_tag(hook, {})))


def _is_exactly_ours(hook: dict, own: str | None) -> bool:
    """A marker-less entry whose command is, to the byte, the one THIS install writes.

    Claude Code can rewrite `settings.json` from its parsed form (a `claude plugin marketplace
    add` does), which drops the marker. The command is the field it keeps verbatim. Equality, not
    a substring: another tool's `--hook`, or another install's entry, is not claimed.

    `own` is `None` when the caller has no command to compare, and then nothing is claimed. A
    stripped entry whose install has since moved cannot be recognised (`docs/hooks.md`).
    """
    return bool(_g._is_exactly_ours(_tag(hook, {}), own))


def _own_hook_command() -> str | None:
    """The command this install writes, for `--remove-hooks`' ownership test; `None` on failure.

    A failure must never stand between an operator and the ability to undo. Nothing is started
    to answer it: where no install has tried the interpreter, the answer is the form with `-E`.
    """
    try:
        python = _interpreter()
        if this_command is _THIS_COMMAND and python not in _ALONE:
            return hook_command(python, list(_ALONE_ARGS))
        return hook_command(*this_command())
    except Exception:  # noqa: BLE001 - an observation; see the docstring
        return None


def _is_ours(entry: object, own: str | None = None) -> bool:
    """Whether an entry is ours: the marker, one of the two marker-less shapes, or, with `own`
    given, a command equal to it (`_is_exactly_ours`).

    Ownership is a property of the entry. Whether its JSON happens to contain the product's name
    is no test: an install path without the word would then grow by seven entries on every
    reinstall, and none of them could be removed.
    """
    return bool(_g._is_ours(_tag(entry, {}), own))


def _is_our_hook(hook: object, own: str | None = None) -> bool:
    """ONE inner hook object: ours by marker, by a legacy spelling, or by its exact command."""
    return bool(_g._is_our_hook(_tag(hook, {}), own))


def _without_ours(entry: object, own: str | None = None) -> tuple[object | None, int]:
    """`entry` with bantamkit's own command objects taken out, and how many came out.

    The unit of ownership is the command object, not the matcher block: a user's command may
    share a block with ours. A block that is not ours comes back untouched (same object); a
    block left with no hooks is `None`.
    """
    memo: dict[int, _Any] = {}
    trimmed, removed = _g._without_ours(_tag(entry, memo), own)
    return (None if trimmed is None else _untag(trimmed, memo)), removed


def _read_hooks(path: Path, data: dict) -> dict[str, list]:
    """The `hooks` object, validated. Refuses by name rather than crashing on somebody's file."""
    memo: dict[int, _Any] = {}
    return _untag_table(_g._read_hooks(str(path), _tag(data, memo)), memo)


def _planned_hooks(
    current: dict[str, list], command: str, remove: bool, own: str | None = None
) -> tuple[dict[str, list], list[str], int]:
    """The `hooks` object this run wants, the events that change, and how many of our command
    objects came out.

    Over the seven events only: each keeps its other hooks in their order and blocks, ours is
    appended after them, and an event left empty loses its key. Other events are not touched.

    `own` is this install's command for `_is_exactly_ours`, or `None` to leave that arm off.
    """
    memo: dict[int, _Any] = {}
    planned = _g._planned_hooks(_tag_table(current, memo), command, remove, own)
    return _untag_table(planned["hooks"], memo), planned["touched"], planned["removed"]


def _hook_plan(path: Path, command: str) -> str:
    """The plan, printed before any question and any write. No `backup :` line when there is no
    file to back up.
    """
    return _g._hook_plan(str(path), command)


def _removal_plan(path: Path, events: list[str], entries: int) -> str:
    """The plan for removal: what is about to come out, and of what.

    No `command:` line, because `remove_hooks` resolves none. `backup :` is always there, since
    an entry can only come out of a file that exists. `events :` names only the events that lose
    something, and the count is of entries.
    """
    return _g._removal_plan(str(path), list(events), entries)


def _without_markers(table: dict[str, list]) -> dict[str, list]:
    """`table` as the idempotence test reads it: every hook object without the ownership marker.

    The host can remove the marker (`_is_exactly_ours`), so its absence is no reason to rewrite:
    a correct install would otherwise ask for consent again, and exit 2 with no terminal.
    Command, timeout, matcher and order are still compared. Whose an entry is stays
    `_is_our_hook`'s question.
    """
    memo: dict[int, _Any] = {}
    return _untag(_g._without_markers(_tag_table(table, memo)), memo)


def install_hooks(
    *,
    ask: Callable[[], bool] | None = None,
    yes: bool = False,
    tell: Callable[[str], None] | None = None,
) -> str:
    """`--install-hooks`: the seven entries, in ONE write, AFTER asking.

    The order matters:

      1. resolve the command, so that a failure there happens before the file is opened;
      2. read and validate the settings file; one that does not parse is reported, never
         overwritten;
      3. already installed and matching returns here, before the gate, so a second run is exit 0
         with or without a terminal (matching ignores the marker, `_without_markers`);
      4. print the plan, then the gate;
      5. dated backup, then one atomic write by `_write_config`, the writer `--install` uses.
    """
    return _g.install_hooks({"ask": ask, "yes": yes, "tell": tell})


def remove_hooks(
    *,
    ask: Callable[[], bool] | None = None,
    yes: bool = False,
    tell: Callable[[str], None] | None = None,
) -> str:
    """`--remove-hooks`: take out what bantamkit wrote, and nothing else, AFTER asking.

    The same gate as `install_hooks` (a TTY answer, `--yes`, or a refusal at exit 2), in the
    same order:

      1. read and validate the settings file; one that does not parse is never overwritten;
      2. nothing to remove returns here, before the gate, so a teardown script may run twice;
      3. print the plan, then the gate;
      4. dated backup, then one atomic write.

    `this_command` is asked (through `_own_hook_command`) only to recognise an entry the host
    stripped the marker from; a failure there is `None`, never a refusal.
    """
    return _g.remove_hooks({"ask": ask, "yes": yes, "tell": tell})


def has_bantamkit_hooks(path: Path) -> bool:
    """Whether the settings file at `path` carries one of bantamkit's own hooks.

    Read and matched as `install_hooks` does, but as an observation for the capability tiers: a
    file this module would refuse to touch answers False rather than raising.
    """
    try:
        _asks_for_a_path(path)
    except OSError:
        return False
    return _g.has_bantamkit_hooks(str(path))


# --------------------------------------------------------------------------- the shim's machinery

# The four ownership tests answer `bool(...)` of the generated one: the hand-written ones answered a
# `bool`, and the compiled `_is_legacy_ours` (mypyc 2.4.1) answers `1` / `0` for the `or` chain that
# ends in `command.endswith(" --hook")` (J97-4's compiled sweep; the pure build answers a `bool`).


_NULL = "null"


def _tag(value: _Any, memo: dict[int, _Any]) -> _Any:
    """`value` as the generated module holds a value of a host file: pyjson's tagged `PyValue`
    (an `int` a `_JsBigInt`). A value no JSON text holds is `{"t": "opaque"}`. `memo` remembers
    each original, so that `_untag` gives the caller's own object back. Iterative, and a value met
    twice (a cycle included) is tagged once."""
    seen: dict[int, _Any] = {}
    root: list[_Any] = [None]
    work: list[tuple[_Any, _Any, _Any]] = [(value, root, 0)]
    while work:
        item, into, at = work.pop()
        known = seen.get(id(item))
        if known is not None:
            into[at] = known
            continue
        if item is None:
            out: dict[str, _Any] = {"t": _NULL}
        elif isinstance(item, bool):
            out = {"t": "bool", "v": item}
        elif isinstance(item, int):
            out = {"t": "int", "v": _JsBigInt(int(item))}
        elif isinstance(item, float):
            out = {"t": "float", "v": item}
        elif isinstance(item, str):
            out = {"t": "str", "v": item}
        elif isinstance(item, dict):
            held = _JsMap()
            entries = dict.fromkeys(item)
            held._entries = entries
            out = {"t": "dict", "v": held}
            work.extend((child, entries, key) for key, child in item.items())
        elif isinstance(item, list):
            items: list[_Any] = [None] * len(item)
            out = {"t": "list", "v": items}
            work.extend((child, items, index) for index, child in enumerate(item))
        else:
            out = {"t": "opaque", "v": item}
        seen[id(item)] = out
        memo[id(out)] = (out, item)
        into[at] = out
    return root[0]


def _untag(value: _Any, memo: dict[int, _Any]) -> _Any:
    """The Python value of a tagged one: the caller's own object where `memo` has it (the generated
    code handed it back unchanged), else a new `dict` / `list` as the hand-written code built."""
    if value is None:
        return None
    root: list[_Any] = [None]
    work: list[tuple[_Any, _Any, _Any]] = [(value, root, 0)]
    seen: dict[int, _Any] = {}
    while work:
        item, into, at = work.pop()
        held = memo.get(id(item))
        if held is not None and held[0] is item:
            into[at] = held[1]
            continue
        known = seen.get(id(item))
        if known is not None:
            into[at] = known
            continue
        tag = item["t"]
        if tag == _NULL:
            out: _Any = None
        elif tag == "int":
            out = item["v"].value
        elif tag == "dict":
            pairs = list(item["v"])
            out = dict.fromkeys(key for key, _ in pairs)
            work.extend((child, out, key) for key, child in pairs)
        elif tag == "list":
            out = [None] * len(item["v"])
            work.extend((child, out, index) for index, child in enumerate(item["v"]))
        else:
            out = item["v"]
        seen[id(item)] = out
        into[at] = out
    return root[0]


def _tag_table(table: _Any, memo: dict[int, _Any]) -> _Any:
    """A `hooks` table (event -> its entries) as the generated module holds one: a `_JsMap` of
    lists of tagged entries; each list remembered as the caller's own (`_untag_table`)."""
    held = _JsMap()
    entries: dict[_Any, _Any] = {}
    for event, listed in table.items():
        tagged = [_tag(entry, memo) for entry in listed]
        memo[id(tagged)] = (tagged, listed)
        entries[event] = tagged
    held._entries = entries
    return held


def _untag_table(table: _Any, memo: dict[int, _Any]) -> dict[str, list]:
    """The `dict` of lists a generated `hooks` table stands for (`_tag_table`'s inverse)."""
    out: dict[str, list] = {}
    for event, listed in table:
        held = memo.get(id(listed))
        if held is not None and held[0] is listed:
            out[event] = held[1]
        else:
            out[event] = [_untag(entry, memo) for entry in listed]
    return out
