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

WHAT THIS WRITES IS WHAT IS RUNNING. The command recorded is this interpreter's own
`bantamkit-mcp` console script, by absolute path. Since J51-4, the Node side records its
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

## Generated (#316 G9, J97-4)

The installer is `runtime-ts/src/hostinstall.ts` compiled by ts2py (`_generated/hostinstall.py`);
this module is its shim. What the two runtimes share is generated: the hosts, the entry, the merge
and its refusals, the hook plan, ownership (`_is_ours` and the rest), the gate and every report
line. What each runtime answers from its own library or its own launcher is a seam of
`runtime-ts/src/hostinstallseams.ts`, and its Python half is the code below, kept as it was written
and read from this module at call time: the paths (`_home`, `host_config_path`,
`claude_settings_path`), the read (`_read_config`), the write (`_write_config` and its helpers), the
backup, the `claude` spawn, `this_command`, `hook_command` and `_own_hook_command`. D1-D5 and
D7-D15 of J97-1 and J97-4 answer as the owner ruled them on 2026-12-10 (J97-L; `docs/porting.md`,
"G9 as it stands").

Every name of the hand-written module is still here with its signature. A name a caller rebinds
here reaches the installer as it reached the hand-written one: the seams read this module, and
`_resync` hands the generated module every other rebound name (a constant, a class, or a bridge
that converts between Python's values and the tagged values the generated code holds; a
`[[rebound]]` row each). `runtime-py/tests/test_shim_rebinds_hostinstall.py` holds them to
82fc1f3c's answers.
"""

from __future__ import annotations

import json
import math
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
from array import array as _array
from collections.abc import Callable
from datetime import date
from itertools import accumulate as _accumulate
from pathlib import Path
from typing import Any as _Any

from . import stdlib312 as _stdlib312
from ._generated import hostinstall as _g
from ._generated._ts2py_runtime import _JsBigInt, _JsMap, _JsTypeError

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

# The four hosts, in the order they print in `--help`. `claude` first because it is the one
# with its own installer and therefore the one whose arm is different.
HOSTS = ("claude", "claude-desktop", "copilot", "cursor")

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

    Resolved from `Path.home()` and nothing else, which is what makes the tests possible:
    point `HOME` (and `USERPROFILE` on Windows) at a temporary directory and every path
    below moves with it, so no test can reach a real configuration file.

    `claude` has no entry here on purpose — its arm shells out to `claude mcp add` and never
    names a path, because naming one would be this module claiming to know a layout the host
    is free to change.
    """
    system = platform.system()
    if host == "claude-desktop":
        if system == "Darwin":
            base = _home() / "Library" / "Application Support" / "Claude"
            return base / "claude_desktop_config.json"
        if system == "Windows":
            appdata = os.environ.get("APPDATA")
            base = Path(appdata) if appdata else _home() / "AppData" / "Roaming"
            return base / "Claude" / "claude_desktop_config.json"
        return _home() / ".config" / "Claude" / "claude_desktop_config.json"
    if host == "copilot":
        if system == "Darwin":
            return _home() / "Library" / "Application Support" / "Code" / "User" / "mcp.json"
        if system == "Windows":
            appdata = os.environ.get("APPDATA")
            base = Path(appdata) if appdata else _home() / "AppData" / "Roaming"
            return base / "Code" / "User" / "mcp.json"
        return _home() / ".config" / "Code" / "User" / "mcp.json"
    if host == "cursor":
        return _home() / ".cursor" / "mcp.json"
    raise InstallError(f"no configuration file is written for {host}")


def config_key(host: str) -> str:
    """`servers` in VS Code, `mcpServers` everywhere else.

    This single word is the reason this command exists. It is not a stylistic difference:
    a correct entry under the wrong key is silently ignored, and the reader has no error to
    search for.
    """
    return _G_CONFIG_KEY(host)


def entry_for(host: str, command: str, args: list[str]) -> dict:
    """The server entry, in the shape the host expects.

    VS Code's documented example carries `type: "stdio"`; the other three do not use it. The
    field is written only where the host's own documentation shows it, because a key a host
    does not read is a key a reader has to wonder about.
    """
    return _G_ENTRY_FOR(host, command, list(args))


#: The characters both runtimes' own trims take for whitespace (Python's `str.strip()` and
#: JavaScript's `trim()` agree on these and only these): a file holding nothing else is empty.
_BOTH_SPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008"
    "\u2009\u200a\u2028\u2029\u202f\u205f\u3000"
)

#: The deepest a host file may nest (containers, the top-level object counted): one deeper is
#: refused on both runtimes (D12, ruled 2026-12-10). 988 is what CPython 3.12 read and wrote from
#: the command line at the default recursion limit before the ruling (`--install cursor` and the
#: hook flags, J97-L), so no file Python wrote then is refused now but a nesting inside the
#: bantamkit entry or under `hooks` for `--remove-hooks`, written to 992.
_DEPTH_LIMIT = 988


def _too_deep(path: object) -> InstallError:
    return InstallError(
        f"{path} is nested too deeply (more than {_DEPTH_LIMIT} levels), "
        "so this refuses to touch it"
    )


#: The bytes `_nested_deeper_than` reads: a quote and the four brackets (every other byte goes), the
#: four brackets, and each bracket's step (+1 opens, -1, as a signed byte, closes).
_NOT_SYNTAX = bytes(range(256)).translate(None, b'"[]{}')
_NOT_BRACKET = bytes(range(256)).translate(None, b"[]{}")
_STEP = bytes.maketrans(b"[{]}", b"\x01\x01\xff\xff")
#: A JSON string, from its quote to its closing quote or the end of the text.
_JSON_STRING = re.compile(r'"[^"\\]*(?:\\.[^"\\]*)*"?', re.DOTALL)


def _nested_deeper_than(text: str, limit: int) -> bool:
    """Whether the JSON text opens more than `limit` arrays and objects at once, strings skipped.
    Read off the text, so both runtimes answer it before either parser recurses.

    Each step is one C-level pass (J97-X, perf; the walk it replaced was a Python loop over every
    character, 28 ms for a 764 KB config): a text with an escaped quote loses its strings to one
    regex; the bytes are cut to the quotes and brackets; `""` is dropped (an empty string, or the
    end of one string and the start of the next: no bracket changes side), which leaves a quote
    only around a string holding a bracket; what is inside those goes; and the depth is the
    running sum of the bracket steps. Fuzzed against the character walk (J97-X)."""
    if '\\"' in text:
        text = _JSON_STRING.sub("", text)
    syntax = text.encode("utf-8", "surrogatepass").translate(None, _NOT_SYNTAX)
    if syntax.count(b"[") + syntax.count(b"{") <= limit:
        return False
    syntax = syntax.replace(b'""', b"")
    if b'"' in syntax:
        syntax = b"".join(syntax.split(b'"')[::2])
        if syntax.count(b"[") + syntax.count(b"{") <= limit:
            return False
    return max(_accumulate(_array("b", syntax.translate(_STEP, _NOT_BRACKET)))) > limit


def _read_config(path: Path) -> dict:
    """The file as an object, or a refusal that says why — never a partially-read file.

    A file that does not parse is NOT overwritten. It is somebody's configuration, the
    parse error names the byte, and replacing it would destroy the only copy of whatever
    they were in the middle of writing.

    As the owner ruled on 2026-12-10 (#316 G9, J97-L), one answer on both runtimes: a file whose
    presence cannot be told is refused as unreadable (D11; it raised `PermissionError`); the bytes
    are read as they are, so a bare CR is a line end only where JSON says it is (D7; the refusal's
    line and column point into the real file); bytes that are not UTF-8 are refused (D2, D3; a
    `UnicodeDecodeError` traceback); only what both runtimes call whitespace makes a file empty
    (`_BOTH_SPACE`: a U+FEFF alone is refused, D4, and U+001C-U+001F or U+0085 alone are no longer
    empty, D5); and a file nested deeper than `_DEPTH_LIMIT` is refused before it is parsed (D12;
    a `RecursionError` traceback).
    """
    try:
        present = _stdlib312.path_exists(path)
    except OSError as exc:
        raise InstallError(f"cannot read {path}: {exc}") from None
    if not present:
        return {}
    if not hasattr(path, "read_bytes"):
        # A path given as a `str` (not a `Path`): the hand-written read's own `AttributeError`,
        # which named `read_text` (J97-X, S7; the bytes read of D7 named `read_bytes`).
        path.read_text  # noqa: B018
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise InstallError(f"cannot read {path}: {exc}") from None
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise InstallError(f"{path} is not UTF-8, so this refuses to touch it") from None
    if not text.strip(_BOTH_SPACE):
        return {}
    if _nested_deeper_than(text, _DEPTH_LIMIT):
        raise _too_deep(path)
    try:
        # `_stdlib312.json_loads(text)`, two frames shorter. CPython 3.11's C parser counts the
        # caller's frames against the recursion limit, and the generated installer put two of
        # its own between the command line and this read (J97-X, S1: the limit is no longer
        # raised for the call), so this spells `json.loads` for a `str` -- its BOM refusal, then
        # the default decoder -- in place, and a file nested as deep reads on 3.11 as it did at
        # 2ea1bd8e. Errors are pinned to 3.12's text as `json_loads` pins them.
        if text.startswith("\ufeff"):
            raise json.JSONDecodeError("Unexpected UTF-8 BOM (decode using utf-8-sig)", text, 0)
        loaded = json._default_decoder.decode(text)
    except json.JSONDecodeError as raw_exc:
        exc = _stdlib312.pin_json_error(raw_exc)
        raise InstallError(
            f"{path} is not valid JSON, so this refuses to touch it: {exc.msg} "
            f"(line {exc.lineno}, column {exc.colno})"
        ) from None
    except RecursionError:
        raise _too_deep(path) from None
    if not isinstance(loaded, dict):
        raise InstallError(
            f"{path} holds {type(loaded).__name__}, not an object; refusing to touch it"
        )
    # A NUMBER JSON CANNOT CARRY IS REFUSED HERE, before anything is planned (#118). `1e400`
    # decodes to `inf` and `json.dumps` would write it back as the bare word `Infinity`, which
    # no JSON parser accepts -- the host then cannot read ANY of its servers, and the next run
    # of this very command refuses its own output. The literals `NaN`/`Infinity` that CPython's
    # decoder tolerates take the same door: they were never valid JSON either.
    try:
        found = _non_finite_in(loaded, ())
    except RecursionError:
        raise _too_deep(path) from None
    if found is not None:
        where, value = found
        raise InstallError(
            f"{path} has a number at {where} that JSON cannot carry ({json.dumps(value)}); "
            "refusing to touch it"
        )
    return loaded


def _non_finite_in(value: object, trail: tuple[object, ...]) -> tuple[str, float] | None:
    """The first non-finite float in `value`, with where it sits, or None. Depth-first, in
    document order, so both runtimes name the same number when a file holds two. Iterative
    (J97-L), so no depth a file is let through at can raise here."""
    work: list[tuple[object, tuple[object, ...]]] = [(value, trail)]
    while work:
        item, at = work.pop()
        if isinstance(item, float) and not math.isfinite(item):
            return _where(at), item
        if isinstance(item, dict):
            work.extend(reversed([(child, (*at, key)) for key, child in item.items()]))
        elif isinstance(item, list):
            work.extend(reversed([(child, (*at, index)) for index, child in enumerate(item)]))
    return None


def _where(trail: tuple[object, ...]) -> str:
    """`mcpServers.other.huge`, `servers.list[2]`: keys joined by `.`, indexes in brackets."""
    out = ""
    for segment in trail:
        if isinstance(segment, int):
            out += f"[{segment}]"
        else:
            out += f".{segment}" if out else segment
    return out or "the top level"


def _write_target(path: Path) -> Path:
    """Where the bytes land: the file ITSELF, through any symlink (#136).

    A dotfiles user keeps `~/.cursor/mcp.json` as a link into a repository. Writing a temp
    file beside the LINK and renaming it onto the link's name replaces the link with a
    detached regular file: the repository copy never gets the entry and the next sync reverts
    it without a word. `os.path.realpath` is non-strict, so a link whose target does not exist
    yet resolves to that target and the write creates it -- the link stays a link either way.
    """
    return Path(os.path.realpath(path))


def _write_config(path: Path, data: dict) -> None:
    """Write the whole object, atomically, leaving no half-file behind on a crash.

    Atomic ONTO THE REAL FILE: the temp file is made beside `_write_target(path)` and replaced
    onto it, so a symlinked config is written through rather than swapped for a regular file.
    """
    # A parent that cannot be made (a regular file where the directory goes) is refused, as a
    # write that fails is (D13, ruled 2026-12-10, J97-L; it raised `FileExistsError`).
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        target = _write_target(path)
        if target != path:
            target.parent.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise InstallError(f"cannot write {path}: {exc}") from None
    tmp = target.with_name(target.name + ".bantamkit-tmp")
    # The mode of the file being replaced, carried onto its replacement. A host config holds
    # API keys in per-server `env` blocks, and a user who chmod'ed theirs to 0600 had it come
    # back 0644 because a fresh temp file gets the process umask. Measured on both runtimes.
    mode = target.stat().st_mode & 0o7777 if _stdlib312.path_exists(target) else None
    try:
        payload = _dump_host_json(data, _detected_indent(target)) + "\n"
    except RecursionError:
        raise _too_deep(path) from None
    try:
        tmp.write_text(payload, encoding="utf-8")
        if mode is not None:
            os.chmod(tmp, mode)
        os.replace(tmp, target)
    except OSError as exc:
        tmp.unlink(missing_ok=True)
        raise InstallError(f"cannot write {path}: {exc}") from None


def _detected_indent(path: Path) -> str:
    """The indent unit the file already uses: a tab, or N spaces; two for a new file (#118).

    The unit is read off the FIRST line that starts with whitespace and has something after
    it. A JSON string cannot hold a raw newline, so every line start is structural and that
    line is a depth-one member. A file with no such line (absent, empty, all on one line)
    gets two spaces, which is what this writer always used. `runtime-ts`'s `detectedIndent`
    applies the same rule to the same text.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return "  "
    for line in text.split("\n"):
        if line[:1] not in (" ", "\t") or not line.strip(" \t\r"):
            continue
        if line[0] == "\t":
            return "\t"
        return " " * (len(line) - len(line.lstrip(" ")))
    return "  "


# A lone surrogate is all `ensure_ascii=False` leaves unencodable: `"\ud800"` in the host file
# decodes to one, and UTF-8 cannot carry it. It goes back out as the escape it came in as.
_LONE_SURROGATE = re.compile("[\ud800-\udfff]")


def _dump_host_json(data: dict, indent: str) -> str:
    """The host file's text: the user's indent unit, non-ASCII as literal UTF-8 (#118).

    `ensure_ascii=False` escapes only `"`, `\\` and C0 controls; everything else, DEL and
    U+2028 included, is written as itself, so `"ไทย 🎉"` stays `"ไทย 🎉"` rather than coming
    back as `\\u0e44...`. `runtime-ts` reaches the same bytes from `dumpJson`'s ASCII output
    (`hostJsonText`), and `tools/conformance/suites/install.mjs` compares the two.
    """
    try:
        text = json.dumps(data, indent=indent, ensure_ascii=False)
    except RecursionError:
        # `json.dumps` with an indent recurses in Python, a frame a level below the caller's
        # own, so a file the read let through (`_DEPTH_LIMIT`) met the recursion limit on the
        # way out from the command line. The same text, spelled without recursion (J97-X, S1:
        # nothing in this module raises the process-wide recursion limit any more).
        text = _dumps_flat(data, indent)
    return _LONE_SURROGATE.sub(lambda m: f"\\u{ord(m.group()):04x}", text)


def _dumps_flat(data: object, indent: str) -> str:
    """`json.dumps(data, indent=indent, ensure_ascii=False)`, walked with a stack of its own.

    The pure-Python encoder's rules in its order (`json.encoder._make_iterencode` with the
    separators `(",", ": ")` an indent implies): a string, `None`, `True`, `False`, an `int`
    (`int.__repr__`), a `float` (`NaN`, `Infinity`, `-Infinity`, else `float.__repr__`), a list or
    tuple, a dict (a key a `str`, or a `float`, `bool`, `None` or `int` spelled as the encoder
    spells it, else `TypeError`), anything else `TypeError`; a container met again inside itself
    is `ValueError("Circular reference detected")`. Asked only where `json.dumps` met the
    recursion limit, so a shallower file's text is `json.dumps`' own; the two are compared in
    `test_hostinstall.py`."""
    encode = json.encoder.encode_basestring
    out: list[str] = []
    on_path: set[int] = set()
    # ("value", v, level): write v; ("next", iterator, level, is_dict, first): the container's
    # next item, or its close; ("close", id): the container is off the path.
    stack: list[tuple] = [("value", data, 0)]
    while stack:
        item = stack.pop()
        kind = item[0]
        if kind == "close":
            on_path.discard(item[1])
            continue
        if kind == "next":
            _, it, level, is_dict, first = item
            for entry in it:
                lead = ("" if first else ",") + "\n" + indent * (level + 1)
                if is_dict:
                    key, value = entry
                    out.append(lead + encode(_flat_key(key)) + ": ")
                else:
                    value = entry
                    out.append(lead)
                stack.append(("next", it, level, is_dict, False))
                stack.append(("value", value, level + 1))
                break
            else:
                out.append("\n" + indent * level + ("}" if is_dict else "]"))
            continue
        _, value, level = item
        if isinstance(value, str):
            out.append(encode(value))
        elif value is None:
            out.append("null")
        elif value is True:
            out.append("true")
        elif value is False:
            out.append("false")
        elif isinstance(value, int):
            out.append(int.__repr__(value))
        elif isinstance(value, float):
            out.append(_flat_float(value))
        elif isinstance(value, (list, tuple, dict)):
            is_dict = isinstance(value, dict)
            if not value:
                out.append("{}" if is_dict else "[]")
                continue
            marker = id(value)
            if marker in on_path:
                raise ValueError("Circular reference detected")
            on_path.add(marker)
            out.append("{" if is_dict else "[")
            stack.append(("close", marker))
            stack.append(("next", iter(value.items() if is_dict else value), level, is_dict, True))
        else:
            raise TypeError(f"Object of type {value.__class__.__name__} is not JSON serializable")
    return "".join(out)


def _flat_float(value: float) -> str:
    if value != value:
        return "NaN"
    if value == math.inf:
        return "Infinity"
    if value == -math.inf:
        return "-Infinity"
    return float.__repr__(value)


def _flat_key(key: object) -> str:
    if isinstance(key, str):
        return key
    if isinstance(key, float):
        return _flat_float(key)
    if key is True:
        return "true"
    if key is False:
        return "false"
    if key is None:
        return "null"
    if isinstance(key, int):
        return int.__repr__(key)
    raise TypeError(f"keys must be str, int, float, bool or None, not {key.__class__.__name__}")


def _backup_target(path: Path) -> Path:
    """The name the next backup of `path` gets: the first one that is not taken.

    `<name>.backup-<date>` when nothing holds that name, then `<name>.backup-<date>.1`,
    `.2`, ... on the same day. The plan lines print this same name before the write, so
    what the plan says and what the write does are one computation.
    """
    stamp = date.today().isoformat()
    candidate = path.with_name(f"{path.name}.backup-{stamp}")
    n = 0
    while os.path.lexists(candidate):
        n += 1
        candidate = path.with_name(f"{path.name}.backup-{stamp}.{n}")
    return candidate


def _backup(path: Path) -> Path | None:
    """Copy the file aside before changing it. Returns the copy, or None if there was none.

    Dated, so a person looking at their own config directory a week later can tell when it
    happened -- and NEVER OVERWRITTEN (#138). Until job65 a second run on the same day wrote
    the same `<name>.backup-<date>` on purpose, "rather than growing a pile nobody prunes";
    the README's undo promise is that the backup restores the file as it was BEFORE bantamkit
    touched it, and the second run was overwriting exactly that copy with the first run's
    output. A pile of dated copies is the price of an undo that works; the counter suffix is
    the price of keeping the documented name for the first one.

    `shutil.copy2` follows a symlink on the source, so the copy holds the REAL file's bytes
    and sits beside the path the report names.
    """
    if not _stdlib312.path_exists(path):
        return None
    backup = _backup_target(path)
    try:
        shutil.copy2(path, backup)
    except OSError as exc:
        raise InstallError(f"cannot back up {path}: {exc}") from None
    return backup


def _install_via_claude_cli(command: str, args: list[str]) -> list[str]:
    """`claude mcp add`, because `~/.claude.json` is the host's file and not an MCP file."""
    binary = shutil.which("claude")
    if binary is None:
        raise InstallError(
            "the `claude` command is not on PATH, so this cannot register with Claude Code. "
            "Install Claude Code, or add the entry by hand — `docs/install.md` gives the shape."
        )
    argv = [binary, "mcp", "add", ENTRY, "-s", "user", "--", command, *args]
    try:
        # `encoding` named rather than `text=True` alone: `text=True` decodes with the
        # LOCALE encoding, so on a Windows console at cp874 or cp932 this would mangle
        # whatever `claude mcp add` wrote — and the only time its output is read is when
        # something already went wrong. The encoding gate names this class; it caught this
        # line rather than a reviewer.
        done = subprocess.run(
            argv, capture_output=True, text=True, encoding="utf-8", errors="replace"
        )
    except OSError as exc:
        raise InstallError(f"could not run {binary}: {exc}") from None
    if done.returncode != 0:
        detail = (done.stderr or done.stdout or "").strip()
        raise InstallError(
            f"`claude mcp add` failed (exit {done.returncode})"
            + (f"\n{detail}" if detail else "")
        )
    return argv


def install(host: str, command: str, args: list[str], force: bool = False) -> str:
    """Register this server with `host`. Returns the report to print; raises `InstallError`.

    The three file-writing hosts share one path: read, compare, back up, merge, write. The
    comparison is against the entry this run WOULD write, so a second run with the same
    command is a no-op that says so rather than a rewrite that looks like work.
    """
    try:
        return _G_INSTALL(host, command, args, force)
    except _JsTypeError as exc:
        # J103-A2 (F8): the generated `install`'s refusal of a command that is not a string or
        # args that are not a list, raised here as CPython's own `TypeError` (the class Node's
        # caller sees), the sentence unchanged.
        if str(exc) == _g.ARGS_REFUSAL:
            raise TypeError(str(exc)) from None
        raise


def this_command() -> tuple[str, list[str]]:
    """What a host should run to get THIS server.

    `sys.argv[0]` is the console script the operator actually invoked, resolved absolute so
    the entry does not depend on the host's PATH or working directory. Falling back to
    `python -m bantamkit.mcpserver` matters for `python -m` invocations, where `argv[0]` is
    the module path and naming it would write an entry that only works from one directory.
    """
    argv0 = Path(sys.argv[0]) if sys.argv and sys.argv[0] else None
    if (
        argv0 is not None
        and argv0.name.startswith("bantamkit-mcp")
        and _stdlib312.path_exists(argv0)
    ):
        return str(_stdlib312.path_resolve(argv0)), []
    if sys.prefix != sys.base_prefix:
        # A virtual environment's interpreter is a link to the base one, and the LINK is what
        # finds the environment (`pyvenv.cfg` beside it): resolved, it named the base
        # interpreter, which cannot import bantamkit, and the host's server failed to start
        # (J97-L, the owner: a bug, fixed before 1.0.0). The link is written as it is reached.
        return os.path.abspath(sys.executable), ["-m", "bantamkit.mcpserver"]
    return str(_stdlib312.path_resolve(Path(sys.executable))), ["-m", "bantamkit.mcpserver"]


#: What `_base_can_import` runs in the base interpreter: whether `bantamkit` is FOUND on the path
#: that interpreter starts with (its own and the user's site-packages; `-E` drops `PYTHONPATH`
#: and the other `PYTHON*` variables, which a host does not pass). `find_spec` of a top-level name
#: reads no module of it and runs none; the working directory (`''`, first on a `-c` path) is
#: dropped, so where `--install` runs from cannot answer. Exit 0: found; 3: not found.
_BASE_IMPORT_PROBE = (
    "import importlib.util, sys; del sys.path[0]; "
    "sys.exit(0 if importlib.util.find_spec('bantamkit') is not None else 3)"
)

#: Seconds the probe may take before it counts as no answer (the child is killed).
_BASE_PROBE_TIMEOUT = 5


def _base_can_import(base: str) -> bool | None:
    """Whether the interpreter `base` can import bantamkit: `True`, `False`, or `None` when the
    probe gave no answer (it could not start, timed out, or exited otherwise). #316 J103-AX
    (J103-AR M1): one bounded run, `-E -B`, nothing read from stdin and nothing printed."""
    try:
        done = subprocess.run(
            [base, "-E", "-B", "-c", _BASE_IMPORT_PROBE],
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

    #316 J103-A5. Until J97-L `this_command()` resolved a virtual environment's interpreter to the
    base interpreter it links to (`str(Path(sys.executable).resolve())`, since #88), which cannot
    import bantamkit. An entry with that command and this run's args is ours and stale, so
    `install` replaces it without `--force` and says so (a hook entry it wrote is claimed already:
    its command names `bantamkit` and ends in ` --hook`, `_is_legacy_ours`). Empty outside a
    virtual environment, when the console script is what runs (its command never changed), and
    when the two spellings are one string. An observation: any failure is no older command.

    ONLY THE STALE ENTRY (#316 J103-AX, J103-AR M1). The same bytes are what THIS release writes
    from that base interpreter when it can import bantamkit itself (`pip install --user`, run
    outside the venv: `this_command()`'s last branch), and what a person may write by hand. That
    entry works, so it is not an older release's: when the base interpreter can import bantamkit
    (`_base_can_import`, one bounded probe, run only when a differing entry is there) or the probe
    gives no answer, there is no older command and the entry refuses without `--force` as any
    other does.
    """
    try:
        argv0 = Path(sys.argv[0]) if sys.argv and sys.argv[0] else None
        if (
            argv0 is not None
            and argv0.name.startswith("bantamkit-mcp")
            and _stdlib312.path_exists(argv0)
        ):
            return []
        if sys.prefix == sys.base_prefix:
            return []
        base = str(_stdlib312.path_resolve(Path(sys.executable)))
        if base == os.path.abspath(sys.executable):
            return []
        if _base_can_import(base) is not False:
            return []
        return [(base, ["-m", "bantamkit.mcpserver"])]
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
# one off `sys.stdin.isatty()` — the same signal `_typed_bare_at_a_terminal` uses and for the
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
HOOK_EVENTS: tuple[tuple[str, str | None], ...] = (
    ("SessionStart", "startup|resume|clear|compact"),
    ("PreToolUse", "Read"),
    ("PostToolUse", None),
    ("UserPromptSubmit", None),
    ("PreCompact", None),
    ("PostCompact", None),
    ("Stop", None),
)

# The per-entry `timeout`, in seconds, carried from `tools/hooks/install.mjs`.
HOOK_TIMEOUT = 10

_EVENT_NAMES = " ".join(event for event, _ in HOOK_EVENTS)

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
    return _G_CONSENT_UNAVAILABLE(flag, verb)


def claude_settings_path() -> Path:
    """The only file these two flags touch: `~/.claude/settings.json`, user scope.

    RULING Q3.8 — hooks are a Claude Code concept, `--install-hooks` takes no host argument,
    and the other three hosts in `HOSTS` get nothing. Resolved from `_home()` and nothing
    else, so pointing `Path.home()` at a scratch directory moves it, which is what makes the
    tests possible — the same property `host_config_path` has and for the same reason.
    """
    return _home() / ".claude" / "settings.json"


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
    return _G_HOOK_ENTRY(matcher, command)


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
    return bool(_G_IS_LEGACY_OURS(_tag(hook, {})))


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
    return bool(_G_IS_EXACTLY_OURS(_tag(hook, {}), own))


def _own_hook_command() -> str | None:
    """The command this install writes, for `--remove-hooks`' ownership test; `None` on failure.

    Removal still does not need to know what a host should launch. It reads this only to
    recognise an entry the host has stripped (`_is_exactly_ours`), and a failure here must
    never stand between an operator and the ability to undo, so it is `None` and the removal
    goes on with the entry-local tests alone.
    """
    try:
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
    return bool(_G_IS_OURS(_tag(entry, {}), own))


def _is_our_hook(hook: object, own: str | None = None) -> bool:
    """ONE inner hook object: ours by marker, by a legacy spelling, or by its exact command."""
    return bool(_G_IS_OUR_HOOK(_tag(hook, {}), own))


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
    trimmed, removed = _G_WITHOUT_OURS(_tag(entry, memo), own)
    return (None if trimmed is None else _untag(trimmed, memo)), removed


def _read_hooks(path: Path, data: dict) -> dict[str, list]:
    """The `hooks` object, validated. Refuses by name rather than crashing on somebody's file."""
    memo: dict[int, _Any] = {}
    return _untag_table(_G_READ_HOOKS(_given(path), _tag(data, memo)), memo)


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
    planned = _G_PLANNED_HOOKS(_tag_table(current, memo), command, remove, own)
    return _untag_table(planned["hooks"], memo), planned["touched"], planned["removed"]


def _hook_plan(path: Path, command: str) -> str:
    """RULING Q3.4's plan, printed before any question and before any write.

    THE `backup :` LINE IS OMITTED WHEN THERE IS NO FILE TO BACK UP, which is `--install`'s
    own report discipline (`_backup` returns None and the line does not print). The ruled
    template shows the line because the ordinary case has a file; printing a backup path for a
    file that does not exist would be the plan stating something the write will not do.
    """
    return _G_HOOK_PLAN(str(path), command)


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
    return _G_REMOVAL_PLAN(str(path), list(events), entries)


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
    return _untag(_G_WITHOUT_MARKERS(_tag_table(table, memo)), memo)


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
    the same detected indent and literal non-ASCII through `_dump_host_json` (#118) — so the
    bytes this leaves and the bytes `--install` leaves are produced by one function (RULING Q3.5).
    """
    return _G_INSTALL_HOOKS({"ask": ask, "yes": yes, "tell": tell})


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
    return _G_REMOVE_HOOKS({"ask": ask, "yes": yes, "tell": tell})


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
    return _G_HAS_BANTAMKIT_HOOKS(_given(path))


# --------------------------------------------------------------------------- the shim's machinery

# The four ownership tests answer `bool(...)` of the generated one: the hand-written ones answered a
# `bool`, and the compiled `_is_legacy_ours` (mypyc 2.4.1) answers `1` / `0` for the `or` chain that
# ends in `command.endswith(" --hook")` (J97-4's compiled sweep; the pure build answers a `bool`).
#: The generated functions this module calls, held so that a caller's rebinding of the same name
#: (which `_resync` hands to the generated module) never calls back into itself.
_G_CONFIG_KEY = _g.config_key
_G_ENTRY_FOR = _g.entry_for
_G_INSTALL = _g.install
_G_CONSENT_UNAVAILABLE = _g._consent_unavailable
_G_HOOK_ENTRY = _g._hook_entry
_G_IS_LEGACY_OURS = _g._is_legacy_ours
_G_IS_EXACTLY_OURS = _g._is_exactly_ours
_G_IS_OURS = _g._is_ours
_G_IS_OUR_HOOK = _g._is_our_hook
_G_WITHOUT_OURS = _g._without_ours
_G_READ_HOOKS = _g._read_hooks
_G_PLANNED_HOOKS = _g._planned_hooks
_G_HOOK_PLAN = _g._hook_plan
_G_REMOVAL_PLAN = _g._removal_plan
_G_WITHOUT_MARKERS = _g._without_markers
_G_INSTALL_HOOKS = _g.install_hooks
_G_REMOVE_HOOKS = _g.remove_hooks
_G_HAS_BANTAMKIT_HOOKS = _g.has_bantamkit_hooks


class _Given(str):
    """A path handed to `has_bantamkit_hooks` / `_read_hooks`, as the generated module reads it (its
    text) with the object the caller passed (`given`): the seams hand `given` to `_read_config`
    unchanged, as the hand-written functions did, where a plain `str` (the generated tiers' path)
    is made a `Path`, as the retired adapter row made it."""

    given: _Any


def _given(path: _Any) -> _Given:
    held = _Given(path if isinstance(path, str) else str(path))
    held.given = path
    return held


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
        elif tag == "held":
            # A member of a host file the read seam held as read (J97-P): a copy, as the tagged
            # value it stands for was untagged into one.
            out = _untag(_tag(item["v"], {}), {})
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


# --------------------------------------------------------------------------- rebinding

# A name a caller rebinds here reaches the generated module as it reached the hand-written one:
# `_resync` hands it each constant and class, and for a rebound function a bridge that calls this
# module's name with the values the hand-written call site passed.


def _bridge_config_key(host: _Any) -> _Any:
    return _module.config_key(host)


def _bridge_entry_for(host: _Any, command: _Any, args: _Any) -> _Any:
    return _module.entry_for(host, command, args)


def _bridge_consent_unavailable(flag: _Any, verb: _Any) -> _Any:
    return _module._consent_unavailable(flag, verb)


def _bridge_hook_entry(matcher: _Any, command: _Any) -> _Any:
    return _module._hook_entry(matcher, command)


def _bridge_is_legacy_ours(hook: _Any) -> _Any:
    return _module._is_legacy_ours(_untag(hook, {}))


def _bridge_is_exactly_ours(hook: _Any, own: _Any) -> _Any:
    return _module._is_exactly_ours(_untag(hook, {}), own)


def _bridge_is_our_hook(hook: _Any, own: _Any = None) -> _Any:
    return _module._is_our_hook(_untag(hook, {}), own)


def _bridge_is_ours(entry: _Any, own: _Any = None) -> _Any:
    return _module._is_ours(_untag(entry, {}), own)


def _bridge_without_ours(entry: _Any, own: _Any = None) -> _Any:
    memo: dict[int, _Any] = {}
    trimmed, removed = _module._without_ours(_untag(entry, memo), own)
    return [None if trimmed is None else _tag(trimmed, memo), removed]


def _path_of(path: _Any) -> _Any:
    """The path a hand-written call site passed: the caller's own object behind a `_Given`, else
    the `Path` the hand-written module held (`claude_settings_path()`, the tiers' `Path(p)`)."""
    return path.given if type(path) is _Given else Path(path)


def _bridge_read_hooks(path: _Any, data: _Any) -> _Any:
    memo: dict[int, _Any] = {}
    document = _untag(data, memo)
    table = _module._read_hooks(_path_of(path), document)
    # The hand-written installer handed `_read_hooks` the document it then wrote, so what a
    # rebound one changed in it reached the file (885af931; restored by J97-L): the document it
    # was handed, as it left it, is the one the generated code goes on with.
    if type(document) is dict and type(data) is dict and data.get("t") == "dict":
        fresh = _tag(document, {})["v"]
        data["v"]._entries = fresh._entries
        data["v"]._keys = fresh._keys
    return _tag_table(table, memo)


def _bridge_planned_hooks(current: _Any, command: _Any, remove: _Any, own: _Any = None) -> _Any:
    memo: dict[int, _Any] = {}
    hooks, touched, removed = _module._planned_hooks(
        _untag_table(current, memo), command, remove=remove, own=own
    )
    return {"hooks": _tag_table(hooks, memo), "touched": touched, "removed": removed}


def _bridge_hook_plan(path: _Any, command: _Any) -> _Any:
    return _module._hook_plan(Path(path), command)


def _bridge_removal_plan(path: _Any, events: _Any, entries: _Any) -> _Any:
    return _module._removal_plan(Path(path), events, entries)


def _bridge_without_markers(table: _Any) -> _Any:
    return _tag(_module._without_markers(_untag_table(table, {})), {})


def _bridge_refusal(message: _Any) -> _Any:
    return _module.InstallError(message)


def _bridge_declined(message: _Any) -> _Any:
    return _module.HookDeclined(message)


def _bridge_unavailable(message: _Any) -> _Any:
    return _module.HookConsentUnavailable(message)


def _bridge_has_bantamkit_hooks(path: _Any) -> _Any:
    return bool(_module.has_bantamkit_hooks(Path(path)))


#: Constants and classes the generated module holds this module's value of.
_SYNCED = (
    "ENTRY",
    "InstallError",
    "HOOK_TIMEOUT",
    "_EVENT_NAMES",
    "HookConsentUnavailable",
    "HookDeclined",
    "HOOK_MARKER_KEY",
    "HOOK_MARKER_VALUE",
)

#: Tuples here the generated module holds as lists (what it iterates and searches).
_LISTED = ("HOSTS", "HOOK_EVENTS")

#: `(name here, generated name, bridge)`: while `name` is not this module's own, the generated
#: module calls `bridge` by the generated name.
_BRIDGED = (
    ("config_key", "config_key", _bridge_config_key),
    ("entry_for", "entry_for", _bridge_entry_for),
    ("_consent_unavailable", "_consent_unavailable", _bridge_consent_unavailable),
    ("_hook_entry", "_hook_entry", _bridge_hook_entry),
    ("_is_legacy_ours", "_is_legacy_ours", _bridge_is_legacy_ours),
    ("_is_exactly_ours", "_is_exactly_ours", _bridge_is_exactly_ours),
    ("_is_our_hook", "_is_our_hook", _bridge_is_our_hook),
    ("_is_ours", "_is_ours", _bridge_is_ours),
    ("_without_ours", "_without_ours", _bridge_without_ours),
    ("_read_hooks", "_read_hooks", _bridge_read_hooks),
    ("_planned_hooks", "_planned_hooks", _bridge_planned_hooks),
    ("_hook_plan", "_hook_plan", _bridge_hook_plan),
    ("_removal_plan", "_removal_plan", _bridge_removal_plan),
    ("_without_markers", "_without_markers", _bridge_without_markers),
    # A rebound refusal class is built through its builder (a compiled module builds a class it
    # defines without reading the name).
    ("InstallError", "_refusal", _bridge_refusal),
    ("HookDeclined", "_declined", _bridge_declined),
    ("HookConsentUnavailable", "_unavailable", _bridge_unavailable),
)

_module = sys.modules[__name__]
_ORIGINAL = {
    name: globals()[name]
    for name in (*_SYNCED, *_LISTED, *(n for n, _, _ in _BRIDGED), "has_bantamkit_hooks")
}


# (`_entry_for_listed`, the generated `entry_for` behind `list(args)` so that `install` with args
# that are no iterable raised CPython's `'NoneType' object is not iterable`, is retired: J103-A2's
# `ARGS_REFUSAL` refuses them in the generated `install` first, one sentence on both runtimes.)
_GENERATED = {target: getattr(_g, target) for _, target, _ in _BRIDGED}
_GENERATED_VALUES = {
    "HOSTS": _g.HOSTS,
    "HOOK_EVENTS": _g.HOOK_EVENTS,
    **{name: getattr(_g, name) for name in _SYNCED},
}
#: Whether the generated tiers module was handed a rebound `has_bantamkit_hooks` (`_resync`).
_TIERS_BRIDGED = False


def _listed(name: str, value: _Any) -> _Any:
    """A rebound `HOSTS` / `HOOK_EVENTS` as the generated module reads one; as given where it is not
    a sequence of the shape the hand-written loop unpacked (which then fails where that one did)."""
    try:
        if name == "HOOK_EVENTS":
            return [list(pair) if isinstance(pair, (tuple, list)) else pair for pair in value]
        return list(value)
    except TypeError:
        return value


def _resync() -> None:
    """Hand the generated module every name above a caller may have set here; a name set back to
    its original hands back the generated one. Run whenever a name of this module is set or
    deleted (`_Shim`)."""
    global _TIERS_BRIDGED
    names = vars(_module)
    original = _ORIGINAL
    for name in _SYNCED:
        value = names.get(name, original[name])
        want = _GENERATED_VALUES[name] if value is original[name] else value
        if getattr(_g, name) is not want:
            setattr(_g, name, want)
    for name in _LISTED:
        value = names.get(name, original[name])
        want = _GENERATED_VALUES[name] if value is original[name] else _listed(name, value)
        if getattr(_g, name) is not want:
            setattr(_g, name, want)
    for name, target, bridge in _BRIDGED:
        rebound = names.get(name, original[name]) is not original[name]
        want = bridge if rebound else _GENERATED[target]
        if getattr(_g, target) is not want:
            setattr(_g, target, want)
    probe = names.get("has_bantamkit_hooks", original["has_bantamkit_hooks"])
    if probe is not original["has_bantamkit_hooks"] or _TIERS_BRIDGED:
        from ._generated import tiers as _tiers

        rebound = probe is not original["has_bantamkit_hooks"]
        _tiers.has_bantamkit_hooks = (
            _bridge_has_bantamkit_hooks if rebound else _G_HAS_BANTAMKIT_HOOKS
        )
        _TIERS_BRIDGED = rebound


class _Shim(type(sys)):  # type: ignore[misc]
    """This module's own class: setting or deleting any of its names (`setattr`,
    `monkeypatch.setattr`, `delattr`) hands the generated module the names again (`_resync`). A
    write into `vars()` / `globals()` from outside bypasses it, and is not a rebinding this module
    supports."""

    def __setattr__(self, name: str, value: _Any) -> None:
        super().__setattr__(name, value)
        if name in _WATCHED:
            _resync()

    def __delattr__(self, name: str) -> None:
        super().__delattr__(name)
        if name in _WATCHED:
            _resync()


#: `_read_config` as written here. The read seam (`hi_read_config` in the adapters) hands the
#: generated module only the one member of a host file it reads as tagged values, and holds the
#: others as `json.loads` read them, when the reader is this function; a rebound `_read_config`
#: has its whole answer tagged, as before (J97-P).
_READ_CONFIG = _read_config

#: The names whose rebinding `_resync` hands on.
_WATCHED = frozenset(_ORIGINAL)
sys.modules[__name__].__class__ = _Shim
