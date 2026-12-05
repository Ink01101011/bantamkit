"""The Claude Code HOOK adapter, Python side: `bantamkit-mcp --hook`.

Generated since #316 G7 (J95-7B): the dispatch, every arm, is `bantamkit._generated.hookadapter`,
compiled by `tools/ts2py` from `runtime-ts/src/hookadapter.ts` (the sync core: `hookInput`,
`dispatchHook`), whose header holds the contract (one JSON object in on stdin, AT MOST ONE JSON
object out, exit 0 ALWAYS, every decision one `~/.bantamkit/hooks/hook-log.jsonl` line). The
process steps the core cannot hold (stdout, the compaction and dream children, the node-only
update probe) are `runtime-ts/src/hookio.ts`'s adapter rows (`hook_*` in
`tools/ts2py-bantamkit/ts2py.toml`).

This module is the hand-written async shell (owner ruling 2026-12-04, Q2), the twin of
`runtime-ts/src/hookshell.ts`: `run_hook` reads stdin whole, decodes it ONCE, parses it, loads the
skills line's module on SessionStart only (#206 Task 11) and calls the generated dispatch. It also
keeps the Python surface the tests and other modules import: the snake_case `HookRun` dataclass
(converted at the crossing), `_log`, `_ledger_path`, `_write_ledger`, `_turn_open`,
`_previous_prompt`, `_head_query`, `_fact_content_digest`, `_store_fingerprint`, the
constants, `_js_or` / `_js_str` (`hooknative` reads the payload with them), `_DREAM_CHILD` and
`_dream_timeout_ms` (the dream child adapter reads them), the names `hooknative` moved, and the
seams tests patch (`secrets.token_hex` names the ledger temp; `via_enabled` here gates the
context build).

WHERE THE GENERATED DISPATCH WOULD MOVE A PYTHON ANSWER, the hand-written answer is HELD here (and
in `hookio.ts`'s `mirrorRefusal` row, H3). The owner ruled H1-H5 "as Node" on 2026-12-05
(`.shiftwork/briefs-job95/RULINGS.md`); unit J95-F lands them by deleting these holds:
  H1  a payload CPython's `json` reads and `JSON.parse` refuses (`NaN`, `Infinity`) is
      dispatched, not logged as `parse-error`: `run_hook` parses with `stdlib312.json_loads`, as
      the hand-written shell did, and only then with the JS reader;
  H2  a PostToolUse `tool_name` that is a list or an object raises `TypeError` (unhashable, the
      hand-written `in MIRROR_TOOLS`) after the touch and usage arms, logged as `error`;
  H3  an `OSError` out of the mirror's save propagates (the hand-written arm caught only
      `BantamError`), logged as `error`, where Node logs `mirror-refused`;
  H4  an emitted object holding a lone surrogate raises `UnicodeEncodeError` (`json.dumps` keeps
      it, the strict encode refuses it) where `JSON.stringify` escapes it and writes;
  H5  nothing to hold: the generated `log` writes each record's keys in Node's order, and the
      J95-7B sweep found the hand-written order equal to it on every record it compared.
The names other generated modules answer and a Python shim holds (`touch.repo` F1,
`touch.bashturn` F2-F4, `hooknative` S1-S4 and `_real_dir`) are rebound on the generated module to
those shims' answers, so the dispatch reads what the hand-written arms read.

`hooks` and `storage-tiers` compare the two runtimes.
"""

from __future__ import annotations

import os
import re
import secrets
import sys
from dataclasses import dataclass
from typing import Any

from . import stdlib312 as _stdlib312
from ._generated import hookadapter as _generated
from ._generated._ts2py_runtime import _JS_UNDEFINED, _js_json_parse, _JsMap
from .hooknative import (  # noqa: F401 - every moved name stays importable from here
    NATIVE_EXPORT_MAX,
    NATIVE_INDEX,
    NATIVE_INDEX_BYTES_MAX,
    NATIVE_NAME_RE,
    NATIVE_OVERRIDE_ENV,
    NATIVE_SECTION,
    NativeExport,
    NativeMemory,
    _collapse_whitespace,
    _export_to_native,
    _native_fact_text,
    _native_index_line,
    _readable_file,
    _real_dir,
    _resolve_native_memory,
    native_memory_dir,
)
from .storage import logsegment as _logsegment
from .touch.context import via_enabled  # noqa: F401 - the seam `_via_enabled` reads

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
_LEDGER_UNSAFE = re.compile(r"[^\w-]", re.ASCII)
_LEDGER_LOCK_WAIT_MS = int(_generated._LEDGER_LOCK_WAIT_MS)
_LEDGER_LOCK_STALE_MS = int(_generated._LEDGER_LOCK_STALE_MS)
_LEDGER_LOCK_POLL_MS = int(_generated._LEDGER_LOCK_POLL_MS)
MIRROR_TOOLS = frozenset({"Write", "Edit", "MultiEdit"})

#: The dream preview's child (the `dreamChild` adapter runs it): the consolidation runs where the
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


def _dream_timeout_ms() -> float:
    """The dream child's bound, in ms: `Number(BANTAMKIT_DREAM_TIMEOUT_MS) || 8000` (a test seam;
    the host kills the WHOLE hook at 10 s, so the child's bound sits under that)."""
    try:
        value = float(os.environ.get("BANTAMKIT_DREAM_TIMEOUT_MS", "") or 0)
    except ValueError:
        return 8000.0
    return value if value else 8000.0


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
    }


def _new_run() -> HookRun:
    r = _generated.new_run()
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
    return str(_generated._ledger_path(_js_run(run), _js_arg(session_id)))


def _write_ledger(run: Any, session_id: Any, ledger: dict[str, Any]) -> None:
    _generated._write_ledger(_js_run(run), _js_arg(session_id), ledger)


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


# ------------------------------------------------- the generated dispatch reads these answers


def _find_repo(cwd: Any) -> Any:
    from .touch import repo as _repo

    found = _repo.find_repo(cwd)
    return None if found is None else _repo._plain(found)


def _rel_path(repo: Any, path: Any) -> Any:
    from .touch import repo as _repo

    return _repo.relpath(_repo.Repo(repo["top"], repo["gitdir"], repo["id"]), path)


def _snap_dict(snap: Any) -> dict[str, Any]:
    return snap if isinstance(snap, dict) else {k: v for k, v in snap}


def _changed(before: Any, after: Any) -> list[str]:
    from .touch import bashturn as _bashturn

    return _bashturn.changed(_snap_dict(before), _snap_dict(after))


def _save_turn(state_dir: Any, session: Any, snap: Any, seq: Any) -> Any:
    from .touch import bashturn as _bashturn

    _bashturn.save_turn(state_dir, session, _snap_dict(snap), seq)
    return _JS_UNDEFINED


def _load_turn(state_dir: Any, session: Any) -> Any:
    from .touch import bashturn as _bashturn

    turn = _bashturn.load_turn(state_dir, session)
    if turn is None:
        return None
    return [turn[0], _JsMap([[k, v] for k, v in turn[1].items()])]


@dataclass
class _Home:
    home: str


def _resolve_native(home: Any, transcript_path: Any) -> Any:
    payload = {} if transcript_path is _JS_UNDEFINED else {"transcript_path": transcript_path}
    found = _resolve_native_memory(_Home(home), payload)
    return {"dir": found.dir, "branch": found.branch, "tried": list(found.tried)}


def _session_line(home: Any) -> Any:
    # Imported here, not at the top: the other hook events never pay for the audit's modules.
    from . import skillreport

    return skillreport.session_line(home)


def _random_bytes(size: Any, *rest: Any) -> bytes:
    # `secrets.token_hex` is the seam a test patches to plant a link at the temp's name.
    return bytes.fromhex(secrets.token_hex(int(size)))


_LONE_ESCAPE = re.compile(r"(?<!\\)(?:\\\\)*\\ud[89a-f][0-9a-f]{2}")
_WRITE_STDOUT = _generated.hook_write_stdout


def _write_stdout(text: Any, *rest: Any) -> Any:
    # H4 (UNRULED, kept): an emitted object holding a lone surrogate. `JSON.stringify` escapes it
    # (`\udXXX`, lower-case hex, after an even run of backslashes); the hand-written `_emit` kept it
    # raw and its strict encode raised. The object is read back and spelled as `json.dumps` did, so
    # the encode raises the hand-written exception, with nothing written.
    if isinstance(text, str) and text.startswith("{") and _LONE_ESCAPE.search(text):
        import json

        json.dumps(json.loads(text), separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return _WRITE_STDOUT(text)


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


def _mirror_value(value: Any) -> Any:
    if value is None or isinstance(value, (str, dict)):
        return value
    if isinstance(value, list):
        return [x if isinstance(x, str) else _opaque(x) for x in value]
    return _opaque(value)


def _opaque(value: Any) -> Any:
    from .memory.factcodec import _Opaque

    return _Opaque(value)


def _mirror_frontmatter(front: Any, *rest: Any) -> Any:
    # The mirror reads a native fact's frontmatter with PyYAML, as the hand-written arm did (the
    # #228 row: the reference mirrors what only PyYAML reads; `yes` is `True`). A refusal is a JS
    # Error (the arm's `catch` answers `frontmatter`); no mapping, or no keys, is `{}` (the same
    # skip). A value is in the shape the arm reads: a string or `None` as itself, a list (`links`)
    # and a mapping (`metadata`) as themselves (so a list or mapping description is no
    # description), any other scalar a `PyScalar` carrying Python's `str` and truthiness.
    import yaml

    from ._generated._ts2py_runtime import _JsError

    try:
        meta = yaml.safe_load(front)
    except (ValueError, yaml.YAMLError) as e:
        raise _JsError(str(e)) from None
    if not isinstance(meta, dict):
        return {}
    return {k: _mirror_value(v) for k, v in meta.items()}


_SURROGATE = re.compile("[\ud800-\udfff]")


def _summary_line(fn: Any) -> Any:
    # S2 (the J95-1B pin `session-start/after-a-lone-low-surrogate-row`, UNRULED, kept): a touch
    # summary line holding a lone surrogate is dropped, as the hand-written `_touch_summary`
    # dropped it (its strict encode raised inside the summary's `try`), where Node injects it. A
    # JS error, so the generated arm's `catch` answers its `''`.
    def held(*args: Any) -> Any:
        line = fn(*args)
        if isinstance(line, str) and _SURROGATE.search(line):
            from ._generated._ts2py_runtime import _JsError

            raise _JsError("a touch summary line holding a lone surrogate")
        return line

    return held


def _via_enabled() -> bool:
    # The seam: `via_enabled` assigned on this module (a test's `monkeypatch`) gates the build.
    return bool(globals()["via_enabled"]())


_generated.find_repo = _find_repo
_generated.rel_path = _rel_path
_generated.changed = _changed
_generated.save_turn = _save_turn
_generated.load_turn = _load_turn
_generated.resolve_native_memory = _resolve_native
_generated.real_dir = _real_dir
_generated.native_memory_dir = native_memory_dir
_generated.session_line = _session_line
_generated.random_bytes = _random_bytes
_generated.hook_write_stdout = _write_stdout
_generated.via_enabled = _via_enabled
_generated.mode = _mode
_generated.parse_frontmatter = _mirror_frontmatter
_generated.compact_line = _summary_line(_generated.compact_line)
_generated.last_session_line = _summary_line(_generated.last_session_line)


# ---------------------------------------------------------------------- the shell


def _propose_line(home: Any) -> Any:
    # #206 Task 11: the skills line's module, imported on SessionStart only.
    from . import skillpropose

    return skillpropose.session_line(home)


def _no_line(home: Any) -> Any:
    return None


def run_hook(stdin: Any = None) -> None:
    """`bantamkit-mcp --hook`: ONE JSON object in, AT MOST ONE JSON object out.

    `mcpserver` wraps this in the same `except -> log -> 0` the Node CLI has. stdin is read whole
    and decoded ONCE (Q2, D3)."""
    _seams()
    run = _generated.new_run()
    stream = sys.stdin.buffer if stdin is None else stdin
    raw = stream.read()
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "replace")
    try:
        parsed = _stdlib312.json_loads(raw or "{}")
    except ValueError:
        # Not JSON to CPython: the size and digest are logged (`parse-error`), never the text.
        import hashlib

        data = raw.encode("utf-8", "surrogatepass")
        _generated._log(
            run,
            {
                "event": "parse-error",
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            },
        )
        return
    try:
        _js_json_parse(raw or "{}")
    except ValueError:
        # H1 (UNRULED, kept): `NaN` / `Infinity`, read by CPython, refused by `JSON.parse`. The
        # hand-written shell dispatched CPython's reading; so does this.
        payload = parsed if isinstance(parsed, dict) else {}
        if "cwd" in payload and not isinstance(payload["cwd"], str):
            del payload["cwd"]
    else:
        payload = _generated.hook_input(run, raw)
        if payload is None:
            return
    event = payload.get("hook_event_name")
    _generated.dispatch_hook(run, payload, _propose_line if event == "SessionStart" else _no_line)
    if event == "PostToolUse" and payload.get("tool_name") != "mcp__bantamkit__memory_save":
        # H2 (UNRULED, kept): a list or an object here raised `TypeError` (unhashable) in the
        # hand-written dispatch, after the touch and usage arms.
        payload.get("tool_name") in MIRROR_TOOLS  # noqa: B015


def log_hook_failure(e: BaseException) -> None:
    """The `except` half of the contract, so `mcpserver` states it in one line."""
    import traceback

    _log(
        _new_run(),
        {"event": "error", "error": "".join(traceback.format_exception(e)).strip() or str(e)},
    )
