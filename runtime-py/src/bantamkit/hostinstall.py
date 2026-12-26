"""Wire this server into an MCP host's configuration — `--install <host>`.

WHAT THIS IS FOR. Publishing to npm and PyPI made bantamkit installable; it did not make
it REACHABLE. Every host needs a JSON entry in a different file under a different key, and
the key is not even the same word everywhere: VS Code says `servers`, the other three say
`mcpServers`. That difference is the one that costs people an afternoon, so this writes the
entry instead of documenting it.

FOUR HOSTS, AND ONE OF THEM IS NOT WRITTEN BY US. Claude Code's configuration is
`~/.claude.json`, which is not an MCP file: it carries project history and other state
belonging to the host. `claude mcp add` does the same job safely and was measured writing
exactly the entry documented here, so `--install claude` RUNS it. The other three files
exist to hold server entries and nothing else, so they are edited directly. That is not a
convenience — a file the host owns and rewrites is a file we should not be merging into by
hand.

WHAT THIS WRITES IS WHAT IS RUNNING. The command recorded is this interpreter, by
absolute path, with `-E -P -m bantamkit.mcpserver`. Since J51-4, the Node side records its
own absolute command the same way -- `<absolute node> <absolute dist/cli.js>` of the kept
install under `~/.bantamkit/mcp` -- for the same reason: the thing installed should be the
thing that answers, and neither side should send a host looking for the other's runtime.
The two outputs therefore DIFFER by construction (different interpreter, different path)
and that difference is ruled in `docs/porting.md`.

WHY IT NEVER PROMPTS. An overwrite is exactly the moment a program wants to ask, and asking
requires a terminal. Measured repeatedly on this machine: Claude Code's `!` channel has no
TTY, and neither does CI, so a prompt there is not a question — it is an `EOFError` or a
silent hang. So the refusal is the answer: an entry that differs is reported with both
values and a `--force` to re-run with, and the behaviour is identical whether or not anyone
is watching.

Layer 5 (Composition): this module reads and writes host files and shells out. Nothing in
the runtime imports it; `mcpserver.py` calls it from the flag and returns before a store or
a transport exists, the same shape `--assets-root` uses.

## Generated (#316 G9, J97-4; J105-PT16)

The installer is `runtime-ts/src/hostinstall.ts` and the host file's own rules (where it is, the
read, the write, the backup) are `runtime-ts/src/hostfile.ts`, both compiled by crabpot
(`_generated/hostinstall.py`, `_generated/hostfile.py`); this module is their shim. Written here is
what only Python answers: what a host should launch (`this_command`, `hook_command`,
`_own_hook_command`, `_older_commands`) and the conversion of plain Python values to the tagged ones
the generated code holds. A test may replace `_home`, `_read_config`, `_write_config`,
`_base_can_import` and `this_command`; the generated code asks these names at call time.

Assigning any other name (`hostinstall.ENTRY = x`) changes what a read here answers and nothing the
installer does (#316 ruling R3, 1.0.0).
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
    """The file `--install <host>` would write, on THIS platform.

    Resolved from `_home()` (and `APPDATA` on Windows) and nothing else, which is what makes
    the tests possible: point `HOME` (and `USERPROFILE` on Windows) at a temporary directory and
    every path below moves with it, so no test can reach a real configuration file.

    `claude` has no entry here on purpose — its arm shells out to `claude mcp add` and never
    names a path, because naming one would be this module claiming to know a layout the host
    is free to change.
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

    `<python> -E -P -m bantamkit.mcpserver`, by the interpreter's absolute path, so the entry
    depends on neither the host's PATH nor the folder it is started in, and no module comes from
    that folder, whatever `PYTHONPATH` holds. The console script cannot say so: its interpreter
    reads `PYTHONPATH` before a line of this package runs. Where that form does not start this
    bantamkit (it is on `PYTHONPATH` only) the answer is `_plain_command()`, and the report says
    why.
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


#: What `_base_can_import` runs in the base interpreter: whether `bantamkit` is FOUND on the path
#: that interpreter starts with (its own and the user's site-packages; `-E` drops `PYTHONPATH`
#: and the other `PYTHON*` variables, which a host does not pass; `-P` leaves the working directory
#: out, so where `--install` runs from cannot answer). `find_spec` of a top-level name reads no
#: module of it and runs none. Exit 0: found; 3: not found.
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

    This interpreter without a flag, with `-P` alone, and the console script, which stood in the
    entries of the 0.x releases. `install` leaves out the one it is about to write.

    #316 J103-A5. Until J97-L `this_command()` resolved a virtual environment's interpreter to the
    base interpreter it links to (`str(Path(sys.executable).resolve())`, since #88), which cannot
    import bantamkit. An entry with that command and those args is ours and stale, so
    `install` replaces it without `--force` and says so (a hook entry it wrote is claimed already:
    its command names `bantamkit` and ends in ` --hook`, `_is_legacy_ours`). An observation: any
    failure is no older command.

    ONLY THE STALE ENTRY (#316 J103-AX, J103-AR M1). The same bytes are what THIS release writes
    from that base interpreter when it can import bantamkit itself (`pip install --user`, run
    outside the venv: `this_command()`'s last branch), and what a person may write by hand. That
    entry works, so it is not an older release's: when the base interpreter can import bantamkit
    (`_base_can_import`, one bounded probe, run only when a differing entry is there) or the probe
    gives no answer, there is no older command and the entry refuses without `--force` as any
    other does.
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
# `--install-hooks` / `--remove-hooks` — the SEVEN hook entries in `~/.claude/settings.json`
# ==============================================================================================
#
# THIS IS THE ONE SURFACE IN THIS PROGRAM THAT ASKS BEFORE IT WRITES, AND THAT IS A RULING,
# not a style. `--install` writes a file that exists to hold server entries; this writes the
# user's own settings file and registers a command that runs on EVERY tool call. The stronger
# write gets the stronger gate (S1 RULING Q3.3), which is why the module docstring's "why it
# never prompts" paragraph is true of `--install` and deliberately NOT of these two flags.
#
# BOTH FLAGS TAKE IT. RULING Q3.7 used to exempt `--remove-hooks` on the reasoning that taking
# back out what bantamkit put in is not a write to somebody else's configuration. THE USER
# OVERTURNED THAT ON 2026-09-20, and the reason is on disk: earlier the same day an unsandboxed
# probe let the abbreviation `--remove` resolve to the newly-added `--remove-hooks`, and it ran
# against the operator's REAL `~/.claude/settings.json` with no terminal, no `--yes` and exit 0
# -- 256 lines / 9031 bytes / 12 hook-event keys / 18 matcher blocks became 188 / 6980 / 10 /
# 11, with `PreCompact` and `PostCompact` gone. The file it rewrites is the same file either
# way, so the gate is the same gate either way: an operator who has learned one of these two
# flags must not be surprised by the other.
#
# `tools/hooks/install.mjs` is the ANTI-PATTERN this replaces, not the template. It writes the
# same seven entries unconditionally: no plan, no question, no backup. Everything below is the
# same data with a gate and `--install`'s existing write discipline around it.
#
# THE THREE-STATE GATE LIVES HERE AND THE TERMINAL DOES NOT. `ask` is a seam: a callable when
# there is a terminal to ask at, `None` when there is none. `mcpserver.py` supplies the real
# one off `sys.stdin.isatty()` — the same signal that tells a bare run at a terminal, and for the
# same reason. Keeping the seam here is what makes the two REFUSING states testable without a
# pty, and a refusal nothing can test is a refusal nobody has seen work.
#
#   ask is a callable        -> print the plan, ask, and honour the answer
#   yes is True              -> print the plan and proceed; `--yes` is written-down consent
#   ask is None and no --yes -> HookConsentUnavailable. Nothing is printed, nothing is written.
#
# WHAT IS NOT WRITTEN HERE, EVER: `BANTAMKIT_DREAM_TIMEOUT_MS`. It is a TEST seam, and a seam
# that reaches a user's settings file stops being one.

# The seven events, their matchers, and the ORDER RULING Q3.4 prints them in.
#
# The data is `tools/hooks/install.mjs:22-32`; the order is the ruled `events :` line, which is
# not that file's order. Both runtimes iterate this list, so it also decides the key order of a
# freshly written `hooks` object and therefore the bytes on disk.
#
# `PostToolUse` IS MATCHER-LESS AND MUST STAY THAT WAY. Its arm logs a usage event for EVERY
# tool call and runs the `memory_save` half only when the tool was that one. A second, narrower
# entry beside it would fire the save half twice.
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
    """THE REFUSAL, FOR BOTH FLAGS, FROM ONE TEMPLATE.

    Written as a function rather than twice as a literal so the two flags CANNOT grow two
    different consent stories by drift: the only thing either one may vary is its own name and
    the verb for what it is about to do to the file. The `--install-hooks` string this produces
    is byte-identical to the one that shipped before `--remove-hooks` joined it.
    """
    return _g._consent_unavailable(flag, verb)


def claude_settings_path() -> Path:
    """The only file these two flags touch: `~/.claude/settings.json`, user scope.

    RULING Q3.8 — hooks are a Claude Code concept, `--install-hooks` takes no host argument,
    and the other three hosts in `HOSTS` get nothing. Resolved from `_home()` and nothing
    else, so pointing `Path.home()` at a scratch directory moves it, which is what makes the
    tests possible — the same property `host_config_path` has and for the same reason.
    """
    return Path(_g.claude_settings_path())


def hook_command(command: str, args: list[str]) -> str:
    """The one command all seven entries run. The event arrives on stdin, never in argv.

    `shlex.join` rather than `" ".join`: a home directory or an interpreter path with a space
    in it is the normal case on Windows and not an edge one, and the port's `shlexJoin` is a
    transcription of `shlex.quote`'s own rule, so the two runtimes quote identically.
    """
    return shlex.join([command, *args, "--hook"])


# THE OWNERSHIP MARKER, AND IT IS THE WHOLE OF THE ANSWER TO "is this entry ours".
#
# WRITTEN ON THE INNER HOOK OBJECT, not on the entry, and that placement is MEASURED rather
# than assumed (J62-22, Claude Code 2.1.278, extracted from the binary at the `edit_hook`
# implementation). The host parses a hook with a non-strict zod union and then, on a `/hooks`
# edit, puts back every key the parse dropped:
#
#     function R(e,o){let t=o,a={};
#       if(h(e)){let n=gSe().safeParse(e);
#         if(n.success){for(let i of Object.keys(e))if(!(i in n.data)&&!A.has(i))a[i]=e[i]; ...}}
#       let r={...a,...t}; ...}                // A = {"__proto__","constructor","prototype"}
#
# That loop is unknown-key preservation written on purpose, and the deny-list it consults holds
# only the three prototype-pollution names. The surrounding entry is preserved too, but only
# incidentally (`(d??[]).map((f)=>...?{...f,hooks:[...f.hooks]}:f)` -- a raw spread), so the key
# goes where the host has code that means to keep it.
#
# AND THE HOOK STILL FIRES WITH IT THERE. Measured live, not reasoned from the schema: two
# sandboxed HOMEs, identical settings but for this key, `claude -p` pointed at a dead localhost
# so the session starts and the model call cannot leave the machine -- SessionStart and
# UserPromptSubmit fired twice on BOTH sides. The control matters: the same probe run through
# `claude mcp list` fires nothing on either side, and would have "passed" vacuously.
#
# PRESENCE IS THE TEST AND THE VALUE IS NEVER READ. A future release may want to write a
# different value here; if the value were part of the test, that release would orphan every
# entry the previous one wrote -- which is the exact bug this marker exists to end.
HOOK_MARKER_KEY = _g.HOOK_MARKER_KEY
# What we write today. Informational only -- HOOK_MARKER_KEY's PRESENCE decides ownership.
HOOK_MARKER_VALUE = _g.HOOK_MARKER_VALUE


def _hook_entry(matcher: str | None, command: str) -> dict:
    """One entry, in the shape Claude Code reads. `matcher` first, and only where there is one."""
    return _g._hook_entry(matcher, command)


def _is_legacy_ours(hook: dict) -> bool:
    """The two command spellings bantamkit ever wrote, for entries that predate the marker.

    1. `tools/hooks/install.mjs` wrote `node <abs>/tools/hooks/bantamkit-hook.mjs`, and its own
       ownership test was the literal `bantamkit-hook`. That token is in the FILENAME, so it is
       there whatever the checkout is called -- this arm is path-independent and stays exact.
    2. This module, before the marker, wrote `<interpreter> <entry point> --hook`. Recognising
       it needs the command to name bantamkit, which is the defect itself: on an install path
       that does not carry the word, such an entry says nothing about who wrote it and NO
       entry-local test can claim it. `--install-hooks` never shipped (it is new in 0.35.4), so
       that population is bounded to this repository's own development checkouts;
       `docs/hooks.md` says so and says to delete those by hand.

    BOTH ARMS ARE NARROWER THAN THE TEST THEY REPLACE, ON PURPOSE. The old one asked whether
    the entry's JSON happened to contain `bantamkit` anywhere, so a matcher, a `statusMessage`
    or a third-party script with the word in its filename was claimed as ours and deleted.
    """
    return bool(_g._is_legacy_ours(_tag(hook, {})))


def _is_exactly_ours(hook: dict, own: str | None) -> bool:
    """A marker-less entry whose command is, to the byte, the one THIS install writes (0.40.1).

    THE MARKER IS NOT ENOUGH ANY MORE, because the host removes it. Measured on Claude Code
    2.1.327 with a schema-valid `settings.json` in a scratch `CLAUDE_CONFIG_DIR`: one `claude
    plugin marketplace add` rewrote the `hooks` object from its parsed form, and every key the
    host's schema does not name was gone from both the block and the hook object. What came
    back was `type`, `command`, `if`, `shell`, `timeout`, `statusMessage`, `once` and `async`.
    No key of ours survives there, so on an install path that never says `bantamkit` a stripped
    entry named nobody: `--install-hooks` added seven beside it and `--remove-hooks` reported
    none, which is J62-22 reached through the host.

    THE COMMAND IS THE ONE FIELD THE HOST MUST KEEP VERBATIM, so it is what this arm reads.
    Equality, not a substring: `own` is `hook_command(*this_command())`, the string this
    process would write, and an entry is claimed only when its command is that string. Another
    tool's `--hook` is not claimed, and neither is an entry a different install of ours wrote.

    `own` IS `None` WHEN THE CALLER HAS NO COMMAND TO COMPARE, and then this arm claims nothing:
    `_is_ours(entry)` with one argument answers exactly as it did before 0.40.1.

    WHAT IT CANNOT RESCUE: a stripped entry at a neutral path whose install has since MOVED.
    Nothing in such an entry names us and its command is no longer ours. `docs/hooks.md` says so.
    """
    return bool(_g._is_exactly_ours(_tag(hook, {}), own))


def _own_hook_command() -> str | None:
    """The command this install writes, for `--remove-hooks`' ownership test; `None` on failure.

    Removal still does not need to know what a host should launch. It reads this only to
    recognise an entry the host has stripped (`_is_exactly_ours`), and a failure here must
    never stand between an operator and the ability to undo, so it is `None` and the removal
    goes on with the entry-local tests alone. Nothing is started to answer it: where no install
    has tried the interpreter, the answer is the form with `-E`.
    """
    try:
        python = _interpreter()
        if this_command is _THIS_COMMAND and python not in _ALONE:
            return hook_command(python, list(_ALONE_ARGS))
        return hook_command(*this_command())
    except Exception:  # noqa: BLE001 - an observation; see the docstring
        return None


def _is_ours(entry: object, own: str | None = None) -> bool:
    """RULING Q3.6's idempotence rule, RE-DECIDED ON THE ENTRY ALONE (J62-22).

    It used to read `"bantamkit" in json.dumps(entry, sort_keys=True)` -- does this entry's
    JSON happen to contain the product's name. On this machine every checkout is called
    `bantamkit*`, so the entry's own command carried the word and the test looked correct.
    MEASURED from an install tree whose path does not: three `--install-hooks --yes` left
    TWENTY-ONE entries instead of seven, and `--remove-hooks --yes` then answered `no bantamkit
    hooks are installed` on BOTH runtimes -- hook entries in a user's settings that neither
    runtime could ever take back out, growing by seven on every reinstall. An npm install under
    another name, a Docker image that copies `dist/` to `/app/dist/`, and any vendored build all
    reach it.

    Ownership is now a property of the ENTRY and of nothing else: our marker, or one of the two
    shapes we wrote before the marker existed. Where any binary lives is not consulted.

    AMENDED 0.40.1: one arm does consult it. With `own` given, an entry whose command equals it
    exactly is ours too (`_is_exactly_ours`), because the host removes the marker.
    """
    return bool(_g._is_ours(_tag(entry, {}), own))


def _is_our_hook(hook: object, own: str | None = None) -> bool:
    """ONE inner hook object: ours by marker, by a legacy spelling, or by its exact command."""
    return bool(_g._is_our_hook(_tag(hook, {}), own))


def _without_ours(entry: object, own: str | None = None) -> tuple[object | None, int]:
    """`entry` with bantamkit's own command objects taken out, and how many came out.

    THE UNIT OF OWNERSHIP IS THE COMMAND OBJECT, NOT THE MATCHER BLOCK (#129). `_is_ours`
    answers "does this block hold one of ours", and dropping the whole block on that answer
    deleted a user's `notify-send` that shared the block with ours -- after a plan that had
    just promised their hooks were left byte for byte. So: a block that is not ours comes
    back untouched (same object, nothing removed); a block that holds ours loses ONLY those
    objects and keeps every other key it had; and a block left with no hooks at all is
    `None`, because `{"matcher": ..., "hooks": []}` is an artefact nobody wrote.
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
    """The `hooks` object this run wants, built from whatever is there now, the events that
    change, and how many of OUR command objects came out.

    ONE PASS OVER THE SEVEN EVENTS AND NOTHING ELSE: every event keeps its non-bantamkit
    hooks in their existing order and their existing blocks, ours is appended after them,
    and an event left with none loses its key rather than holding an empty list —
    `install.mjs`'s rule, kept because a settings file full of empty arrays is a worse
    artefact than one with nothing in it. A block is dropped only when taking ours out of it
    leaves it empty (`_without_ours`).

    Events outside the seven are not read, not reordered and not removed.

    `own` is this install's command for `_is_exactly_ours`, or `None` to leave that arm off.
    """
    memo: dict[int, _Any] = {}
    planned = _g._planned_hooks(_tag_table(current, memo), command, remove, own)
    return _untag_table(planned["hooks"], memo), planned["touched"], planned["removed"]


def _hook_plan(path: Path, command: str) -> str:
    """RULING Q3.4's plan, printed before any question and before any write.

    THE `backup :` LINE IS OMITTED WHEN THERE IS NO FILE TO BACK UP, which is `--install`'s
    own report discipline (`_backup` returns None and the line does not print). The ruled
    template shows the line because the ordinary case has a file; printing a backup path for a
    file that does not exist would be the plan stating something the write will not do.
    """
    return _g._hook_plan(str(path), command)


def _removal_plan(path: Path, events: list[str], entries: int) -> str:
    """The same plan for the other direction: what is about to come OUT, and out of what.

    FOUR LINES, NOT FIVE. There is no `command:` line because `remove_hooks` never resolves
    one -- see its own note -- and printing one would be the plan naming something the write
    will not touch. The `backup :` line is UNCONDITIONAL here, where `_hook_plan`'s is
    guarded: the gate is only reached when at least one entry is actually coming out, and an
    entry cannot be in a file that does not exist.

    `events :` NAMES ONLY THE EVENTS THAT LOSE SOMETHING, not all seven, which is the honest
    answer to "what will this do to my file" when only some of ours are there. The count on
    the first line is entries, not events, for the same reason.
    """
    return _g._removal_plan(str(path), list(events), entries)


def _without_markers(table: dict[str, list]) -> dict[str, list]:
    """`table` as the idempotence test reads it: every hook object WITHOUT the ownership marker.

    THE HOST TAKES THE MARKER OFF, so its absence cannot be a reason to rewrite (0.40.1). The
    note on `HOOK_MARKER_KEY` measured `/hooks` edits on Claude Code 2.1.278, which put unknown
    keys back. A settings write that is not a `/hooks` edit does not. MEASURED on 2.1.327 in a
    scratch `CLAUDE_CONFIG_DIR` holding one marked hook: `claude plugin marketplace add <dir>`
    re-serialised `settings.json` and the hook came back as `{type, command, timeout}`, the
    marker gone. Comparing the marker made every such file "not matching": `--install-hooks`
    then asked for consent to write back seven entries that differed from the file's by this
    key alone, and with no terminal that is exit 2 on an install that is correct -- the same
    exit a stale command gets, so a caller could not tell the two apart.

    THE COMMAND, THE TIMEOUT, THE MATCHER AND THE ORDER ARE STILL COMPARED. Only the key whose
    value is never read is left out, on both sides, so a stale path still fails to match.

    THIS DOES NOT MAKE A MARKER-LESS ENTRY OURS. Whose it is stays `_is_our_hook`'s question,
    and an entry with no marker is claimed only through `_is_legacy_ours`.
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

    THE ORDER IS THE PROPERTY, and it is `install`'s order for `install`'s reason:

      1. resolve the command — anything that can fail there fails before the settings file
         has been opened at all;
      2. read and validate the settings file — a file that does not parse is reported, never
         overwritten;
      3. ALREADY-INSTALLED-AND-MATCHING RETURNS HERE, before the gate. There is no write to
         consent to, so a second `--install-hooks` is a no-op at exit 0 whether or not
         anybody is at a terminal, which is what makes it safe in a setup script. "Matching"
         is read without the ownership marker, which the host removes (`_without_markers`,
         0.40.1);
      4. print the plan, then the gate;
      5. dated backup, then one atomic write.

    The write itself is `_write_config` — the same temp-file replace, the same carried mode,
    the same detected indent and literal non-ASCII (`hostfile.ts`, #118) — so the
    bytes this leaves and the bytes `--install` leaves are produced by one function (RULING Q3.5).
    """
    return _g.install_hooks({"ask": ask, "yes": yes, "tell": tell})


def remove_hooks(
    *,
    ask: Callable[[], bool] | None = None,
    yes: bool = False,
    tell: Callable[[str], None] | None = None,
) -> str:
    """`--remove-hooks`: take out what bantamkit wrote, and nothing else -- AFTER asking.

    THE GATE IS `install_hooks`' GATE, deliberately identical: a TTY answer, or `--yes`, or a
    refusal at exit 2 with nothing written. RULING Q3.7 exempted this flag; the user overturned
    that on 2026-09-20 after this exact flag, unsandboxed and unasked, rewrote the operator's
    real settings file. Two flags that rewrite one file do not get two consent stories.

    THE ORDER IS `install_hooks`' ORDER, minus the step it does not have:

      1. read and validate the settings file -- a file that does not parse is reported, never
         overwritten;
      2. NOTHING-TO-REMOVE RETURNS HERE, BEFORE THE GATE, which is the mirror of install's
         already-installed no-op and matters for the same reason: there is no write to consent
         to, so a second `--remove-hooks` stays exit 0 with no terminal and no `--yes`, and a
         teardown script that runs it twice does not suddenly start refusing;
      3. print the plan, then the gate;
      4. dated backup, then one atomic write.

    AMENDED 0.40.1: `this_command` IS now called, through `_own_hook_command`, and only to
    recognise an entry the host stripped the marker from; a failure there is `None`, never a
    refusal. The paragraph below is otherwise as it was written.

    `this_command` IS STILL NOT CALLED. Removal does not need to know what a host should
    launch, and calling it would put command resolution between an operator and the ability to
    undo. That is also why the plan this prints has no `command:` line.
    """
    return _g.remove_hooks({"ask": ask, "yes": yes, "tell": tell})


def has_bantamkit_hooks(path: Path) -> bool:
    """Whether the settings file at `path` carries one of bantamkit's own hooks (#204, S2).

    Read exactly as `install_hooks` reads it -- `_read_config`, `_read_hooks`, ownership by
    `_is_ours` -- but as an OBSERVATION: the capability tiers ask it, and a file this module
    would refuse to touch (not JSON, not an object, a `hooks` of the wrong shape, unreadable,
    not UTF-8) answers False rather than raising. A missing tier is silent, never an error.

    AMENDED 0.40.1: an entry the host stripped the marker from is seen here too, by the same
    exact-command arm the two flags use (`_is_exactly_ours`). The command compared is this
    process's own, so the answer is about THIS install; when it cannot be worked out the arm
    is off and the answer is the entry-local one.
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
    (`{"t": "dict", "v": <_JsMap>}`, an `int` a `_JsBigInt`, ...). A value no JSON text holds is
    `{"t": "opaque"}`, which no generated test takes for a dict, a list or a string, as the
    hand-written `isinstance` tests did not. `memo` remembers each tagged object's original, so
    what the generated code hands back unchanged is the caller's own object again (`_untag`).
    Iterative, and a value met twice (a cycle included) is tagged once."""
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
