"""The Claude Code HOOK adapter, Python side: `bantamkit-mcp --hook`.

Generated since #316 G7 (J95-7B): the dispatch, every arm, is `bantamkit._generated.hookadapter`,
compiled by crabpot from `runtime-ts/src/hookadapter.ts` (the sync core: `hookInput`,
`dispatchHook`), whose header holds the contract (one JSON object in on stdin, AT MOST ONE JSON
object out, exit 0 ALWAYS, every decision one `~/.bantamkit/hooks/hook-log.jsonl` line). The
process steps the core cannot hold (stdout, the compaction and dream children, the stale-install
line's install and its detached probe) are handed in: `_PLATFORM` here (`hookchildren.HookPlatform`;
what is done with them is compiled from `hookchildren.ts` and `updatesignal.ts`).

This module is the hand-written async shell (owner ruling 2026-12-04, Q2), the twin of
`runtime-ts/src/hookshell.ts`: `run_hook` reads stdin whole, decodes it ONCE, parses it, loads the
skills line's module on SessionStart only (#206 Task 11) and calls the generated dispatch. It also
keeps the Python surface the tests and other modules import: the snake_case `HookRun` dataclass
(converted at the crossing), `_log`, `_ledger_path`, `_write_ledger`, `_turn_open`,
`_previous_prompt`, `_head_query`, `_fact_content_digest`, `_store_fingerprint`, the
constants, `_js_or` / `_js_str` (`hooknative` reads the payload with them), `_DREAM_CHILD`, the
names `hooknative` moved, and the seams tests patch (`secrets.token_hex` names the ledger temp;
`via_enabled` here gates the context build).

The hook-dispatch holds J95-7B kept (H1-H4: stdlib-json-first parse, the post-dispatch
`in MIRROR_TOOLS` check, the `mirrorRefusal` adapter row, the `hook_write_stdout` rebind) and the
touch summary's lone-surrogate wrappers are gone: the owner ruled them "as Node" on 2026-12-05
(`.shiftwork/briefs-job95/RULINGS.md`) and J95-F deleted them, so the generated dispatch answers.
No name another generated module answers is rebound to a hand-written shim any more: the
`touch.repo` (F1), `touch.bashturn` (F2-F4) and `hooknative` (S1-S4, `_real_dir`) holds went in
J95-F, so the dispatch reads the generated modules directly. The native mirror's PyYAML read
(`_mirror_frontmatter`, the #228 row) went in J103-B1 (owner ruling R5): the mirror reads a native
frontmatter with the generated codec alone (`parseFrontmatterCodec`), as Node does. The named
`!!set` hold J103-B1 kept on it went in J103-B5 (owner ruling Q4): a `!!set` value is refused by
the `!` indicator, as on Node.

`hooks` and `storage-tiers` compare the two runtimes.
"""

from __future__ import annotations

import os
import secrets
import signal
import subprocess
import sys
import time
from dataclasses import dataclass
from typing import Any

from crabpot_runtime import _JS_UNDEFINED

from ._generated import _crabpot_adapters as _adapters
from ._generated import gitsafe as _gitsafe
from ._generated import hookadapter as _generated
from ._generated import hookledger as _hookledger
from ._generated import repo as _repo
from ._generated._crabpot_adapters import _os_text
from .hooknative import (  # noqa: F401 - every moved name stays importable from here
    NATIVE_EXPORT_MAX,
    NATIVE_INDEX,
    NATIVE_INDEX_BYTES_MAX,
    NATIVE_NAME_RE,
    NATIVE_OVERRIDE_ENV,
    NATIVE_SECTION,
    NativeExport,
    NativeMemory,
    _native_fact_text,
    _real_dir,
    native_memory_dir,
)
from .storage import logsegment as _logsegment
from .touch.context import via_enabled  # noqa: F401 - the seam `_via_enabled` reads

__all__ = [
    "CHECKPOINT_LINE_MAX",
    "COMPACT_AT",
    "COMPACT_TO",
    "HEAD_CUT",
    "HEAD_SHORT",
    "HookRun",
    "MIRROR_TOOLS",
    "NATIVE_EXPORT_MAX",
    "NATIVE_INDEX",
    "NATIVE_INDEX_BYTES_MAX",
    "NATIVE_NAME_RE",
    "NATIVE_OVERRIDE_ENV",
    "NATIVE_SECTION",
    "NativeExport",
    "NativeMemory",
    "PRECOMPACT_FILES_MAX",
    "PRECOMPACT_STDOUT_MAX",
    "PROMPT_INJECT_MAX",
    "PROMPT_MIN_CHARS",
    "SESSION_INJECT_MAX",
    "STOP_NUDGE_MIN_TOOL_CALLS",
    "TAIL_BYTES",
    "log_hook_failure",
    "native_memory_dir",
    "run_hook",
]

# Budgets, in BYTES of injected context, and the other constants, as Python numbers.
SESSION_INJECT_MAX = int(_generated._SESSION_INJECT_MAX)
PROMPT_INJECT_MAX = int(_generated._PROMPT_INJECT_MAX)
PROMPT_MIN_CHARS = int(_generated._PROMPT_MIN_CHARS)
HEAD_SHORT = int(_generated.HEAD_SHORT)
HEAD_CUT = int(_generated.HEAD_CUT)
TAIL_BYTES = int(_generated.TAIL_BYTES)
STOP_NUDGE_MIN_TOOL_CALLS = int(_generated._STOP_NUDGE_MIN_TOOL_CALLS)
COMPACT_AT = float(_generated._COMPACT_AT)
COMPACT_TO = float(_generated._COMPACT_TO)
PRECOMPACT_STDOUT_MAX = int(_generated._PRECOMPACT_STDOUT_MAX)
PRECOMPACT_FILES_MAX = int(_generated._PRECOMPACT_FILES_MAX)
CHECKPOINT_LINE_MAX = int(_generated._CHECKPOINT_LINE_MAX)
_LEDGER_LOCK_WAIT_MS = int(_hookledger._LEDGER_LOCK_WAIT_MS)
_LEDGER_LOCK_STALE_MS = int(_hookledger._LEDGER_LOCK_STALE_MS)
_LEDGER_LOCK_POLL_MS = int(_hookledger._LEDGER_LOCK_POLL_MS)
MIRROR_TOOLS = frozenset(_generated._MIRROR_TOOLS)

#: The dream preview's child (`hookchildren.dreamChild` runs it): the consolidation runs where the
#: host's 10 s kill of the whole hook cannot take the session with it.
_DREAM_CHILD = (
    "import json,sys\n"
    "from bantamkit.memory.component import Memory\n"
    # DRY RUN, by the ruling of 2026-09-12 (J50-2A). `False` here is what archived the
    # user's profile facts; `True` is the J45 default and the only value this arm may pass.
    "o = Memory.layered(sys.argv[1]).dream_outcome(True)\n"
    "sys.stdout.write(json.dumps({'status': o.status, 'dryRun': o.dry_run,\n"
    "  'merged': o.merged, 'consumed': o.consumed, 'absolutised': o.absolutised,\n"
    "  'superseded': o.superseded, 'changes': o.result.changes if o.result else 0,\n"
    "  'indexBefore': o.index_before, 'indexAfter': o.index_after, 'budget': o.budget}))\n"
)

#: The stale-install probe (`updatesignal.ts` says when it starts): ask PyPI through pip as
#: `--update` does and write PyPI's entry of the record, or nothing. Silent. No cache is left in a
#: home its session has finished with, and no version is written that the reader would refuse.
_UPDATE_CHILD = (
    "import os\n"
    "os.environ['PIP_NO_CACHE_DIR'] = '1'\n"
    "try:\n"
    "    from bantamkit import selfupdate as s, updatecheck as u\n"
    "    from bantamkit._generated.hookchildren import bound_ms\n"
    "    if u.record_path().parent.is_dir():\n"
    "        ms = bound_ms(os.environ.get('BANTAMKIT_UPDATE_TIMEOUT_MS', ''), 10000)\n"
    "        latest = s.latest_from_index_payload(s.fetch_index(s.index_command(), ms / 1000))\n"
    "        record = {'checked_at': '2026-01-01', u.KEY: {'latest': latest}}\n"
    "        if u.decide('0', u.SOURCE_RECORD, record).state != u.STATE_UNREADABLE:\n"
    "            s.record_update(latest)\n"
    "except Exception:\n"
    "    pass\n"
)


@dataclass
class HookRun:
    """Everything one `--hook` process carries between its arms (the generated `HookRun`)."""

    home: str
    state: str
    log: str
    profile: str
    dream_state: str
    #: The scope whose entry pinned the store this process binds, for the log.
    store_scope: str | None = None


def _js_run(run: Any) -> Any:
    """A `HookRun` as the generated dispatch holds one (a plain object, camelCase keys)."""
    if not isinstance(run, HookRun):
        return run
    return {
        "home": run.home,
        "state": run.state,
        "log": run.log,
        "profile": run.profile,
        "dreamState": run.dream_state,
        "storeScope": run.store_scope,
        **_HOST,
    }


def _new_run() -> HookRun:
    r = _generated.new_run(_HOST)
    return HookRun(r["home"], r["state"], r["log"], r["profile"], r["dreamState"], r["storeScope"])


def _js_arg(value: Any) -> Any:
    return _JS_UNDEFINED if value is None else value


def _seams() -> None:
    # `logsegment.ROTATE_BYTES` is read when the hook log is appended to, as the hand-written
    # `_log` read it (a test moves it on the shim).
    _generated.ROTATE_BYTES = _logsegment.ROTATE_BYTES


def _log(run: Any, record: dict[str, Any]) -> None:
    """One `hook-log.jsonl` line through `storage.LogSegment` (#204, J69-4). Best-effort."""
    _seams()
    _generated._log(_js_run(run), record)


def _ledger_path(run: Any, session_id: Any) -> str:
    return str(_hookledger.ledger_path(_js_run(run), _js_arg(session_id)))


def _write_ledger(run: Any, session_id: Any, ledger: dict[str, Any]) -> None:
    _hookledger.write_ledger(_js_run(run), _js_arg(session_id), ledger)


def _turn_open(run: Any, payload: dict[str, Any]) -> None:
    _generated._turn_open(_js_run(run), payload)


def _previous_prompt(transcript: str, current: str) -> str:
    return str(_generated.previous_prompt(transcript, current))


def _head_query(prompt: str, transcript: str) -> str | None:
    return _generated.head_query(prompt, transcript)


def _fact_content_digest(data: bytes) -> str:
    return str(_generated._fact_content_digest(data))


def _store_fingerprint(roots: list[str]) -> str:
    return str(_generated._store_fingerprint(list(roots)))


def _js_number(value: float) -> str:
    """`String(n)` for a JS double: integral doubles print without a fraction."""
    if value != value or value in (float("inf"), float("-inf")):  # noqa: PLR0124 - NaN test
        return {float("inf"): "Infinity", float("-inf"): "-Infinity"}.get(value, "NaN")
    if float(value).is_integer() and abs(value) < 1e21:
        return str(int(value))
    return repr(float(value))


def _js_or(*values: Any) -> Any:
    """`a || b || c`: the first JS-truthy value, else the last (#297). JS falsy: undefined/null,
    false, 0, NaN and "" (an empty dict or list is truthy there)."""
    for v in values[:-1]:
        if v is None or v is False or v == "":
            continue
        if isinstance(v, int | float) and not isinstance(v, bool) and (v == 0 or v != v):
            continue
        return v
    return values[-1]


def _js_str(value: Any) -> str:
    """`${value}` for the scalars a hook payload can carry, `None` reading as `''`."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return _js_number(value)
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        # Array.prototype.toString: elements joined by ",", null and undefined as "".
        return ",".join("" if x is None else _js_str(x) for x in value)
    # Any other JSON value is an object, and `${obj}` is "[object Object]" (g1 F3, #297).
    return "[object Object]"


# ------------------------------------------------- the generated dispatch is handed these answers


def _session_line(home: Any) -> Any:
    # Imported here, not at the top: the other hook events never pay for the audit's modules.
    from . import skillreport

    return skillreport.session_line(home)


def _random_bytes(size: Any, *_: Any) -> bytes:
    # `secrets.token_hex` is the seam a test patches to plant a link at the temp's name.
    return bytes.fromhex(secrets.token_hex(int(size)))


def _mode(env: Any) -> Any:
    # `replynative.mode`'s crossing: an env value that is not valid UTF-8 (lone surrogates under
    # surrogateescape) reads as U+FFFD, one per byte, as Node decodes it (the shim's rule).
    from . import replynative

    picked: dict[str, Any] = {}
    for key in (replynative.NATIVE_ENV, replynative.LANG_ENV):
        value = env.get(key)
        if value is not None and value is not _JS_UNDEFINED:
            text = isinstance(value, str)
            picked[key] = replynative._LONE.sub("\ufffd", value) if text else value
    return _GENERATED_MODE(picked)


_GENERATED_MODE = _generated.mode


# ---------------------------------------------- the platform half (`hookchildren.HookPlatform`)


def _write_stdout(text: str, *_: Any) -> None:
    # Strict UTF-8 bytes, flushed: never `print` (CRLF on Windows, a console code page).
    sys.stdout.buffer.write(text.encode("utf-8"))
    sys.stdout.buffer.flush()


def _set_env(name: str, value: str, *_: Any) -> None:
    # As Node sets it: the text ends at a NUL, and a lone surrogate is U+FFFD.
    os.environ[name] = _os_text(value.partition("\0")[0])


def _decoded(raw: Any) -> str:
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    return "" if raw is None else str(raw)


def _run_child(argv: list[str], timeout_ms: float, *_: Any) -> dict[str, Any]:
    status = None
    sig = None
    timed_out = False
    stdout = stderr = ""
    try:
        done = subprocess.run(  # argv list, no shell, the program and its script are ours
            # An argv string as Node's spawn writes one: an unencodable lone surrogate is U+FFFD.
            [_os_text(a) for a in argv],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_ms / 1000.0,
            check=False,
            env=_gitsafe.program_env(),
        )
        status = done.returncode
        stdout, stderr = done.stdout or "", done.stderr or ""
        if status < 0:
            try:
                sig = signal.Signals(-status).name
            except ValueError:
                sig = None
    except subprocess.TimeoutExpired as e:
        timed_out = True
        stdout, stderr = _decoded(e.stdout), _decoded(e.stderr)
    except OSError as e:
        stderr = str(e) or e.__class__.__name__
    return {
        "status": status,
        "signal": sig,
        "stdout": stdout,
        "stderr": stderr,
        "timedOut": timed_out,
        "failure": "",
    }


def _update_install(home: Any, *_: Any) -> dict[str, str]:
    # The install that runs this hook. `__init__.py` is where its version is declared, so the line
    # names a file that carries the number it claims, in a checkout too.
    import bantamkit

    from . import updatecheck

    return {
        "version": bantamkit.__version__,
        "path": str(bantamkit.__file__),
        "command": updatecheck.update_command(),
    }


def _start_probe(argv: list[str], *_: Any) -> None:
    # Detached from the host's pipes and never waited for. Its cwd is the interpreter's folder and
    # not the session's, which may be anybody's repository.
    kwargs: dict[str, Any] = {}
    if os.name == "nt":
        # A hidden console, which pip inherits; DETACHED_PROCESS would have pip open a visible one.
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0
        )
    else:
        kwargs["start_new_session"] = True
    subprocess.Popen(  # argv list, no shell, the program and its script are ours
        argv,
        cwd=os.path.dirname(argv[0]) or None,
        env=_gitsafe.program_env(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
        **kwargs,
    )


_PLATFORM = {
    "writeStdout": _write_stdout,
    "setEnv": _set_env,
    "compactCommand": [sys.executable, "-P", "-m", "bantamkit.memory"],
    "dreamCommand": [sys.executable, "-P", "-c", _DREAM_CHILD],
    "runChild": _run_child,
    "update": {
        "install": _update_install,
        "probeKeys": ["pypi"],
        "probeCommand": lambda *_: [sys.executable, "-P", "-c", _UPDATE_CHILD],
        "startProbe": _start_probe,
    },
}


def _via_enabled() -> bool:
    # The seam: `via_enabled` assigned on this module (a test's `monkeypatch`) gates the build.
    return bool(globals()["via_enabled"]())


_generated.mode = _mode

#: The generated `HookHost`: what the arms call that this module answers itself.
_HOST = {
    "sessionLine": _session_line,
    "randomBytes": _random_bytes,
    "viaEnabled": _via_enabled,
    "platform": _PLATFORM,
}


# ---------------------------------------------------------------------- the shell


def _propose_line(home: Any) -> Any:
    # #206 Task 11: the skills line's module, imported on SessionStart only.
    from . import skillpropose

    return skillpropose.session_line(home)


def _no_line(home: Any) -> Any:
    return None


def _no_answer() -> str | None:
    return None


#: What a git that is out of time still gets, in ms: until its answer is asked for nobody read it.
_GIT_READ_MS = 500


def _start_git(call: Any) -> Any:
    """`startGit` of `hookshell.ts`: `git` of `touch/repo.ts`, started; what is returned waits for
    its answer, with the same limits. No thread: it would wait for the hook's own work."""
    end = time.monotonic() * 1000 + _repo.GIT_TIMEOUT_MS
    try:
        child = _adapters.spawn_piped([call["program"], *call["argv"]], call["cwd"], call["env"])
    except ValueError:  # a name no system call takes
        return _no_answer
    if isinstance(child, OSError):
        return _no_answer

    def answer() -> str | None:
        left = max(end - time.monotonic() * 1000, _GIT_READ_MS)
        done = _adapters.finish_capped(child, left, _repo.GIT_MAX_BUFFER)
        return done["stdout"].decode("utf-8", "replace") if done["status"] == 0 else None

    return answer


def run_hook(stdin: Any = None) -> None:
    """`bantamkit-mcp --hook`: ONE JSON object in, AT MOST ONE JSON object out.

    `mcpserver` wraps this in the same `except -> log -> 0` the Node CLI has. stdin is read whole
    and decoded ONCE (Q2, D3)."""
    _seams()
    answer: Any = _no_answer

    def start(repo: Any, *_: Any) -> None:
        nonlocal answer
        call = _repo.git_call(repo, _repo.WORK_STATUS)
        if call is not None:
            answer = _start_git(call)

    run = _generated.new_run({**_HOST, "startStatus": start})
    stream = sys.stdin.buffer if stdin is None else stdin
    raw = stream.read()
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    payload = _generated.hook_input(run, raw)
    if payload is None:
        return
    event = payload.get("hook_event_name")
    try:
        _generated.dispatch_hook(
            run, payload, _propose_line if event == "SessionStart" else _no_line
        )
    finally:
        end_turn = run.get("endTurn")
        if end_turn is not None:
            end_turn(answer())


def log_hook_failure(e: BaseException) -> None:
    """The `except` half of the contract, so `mcpserver` states it in one line."""
    import traceback

    _log(
        _new_run(),
        {"event": "error", "error": "".join(traceback.format_exception(e)).strip() or str(e)},
    )
