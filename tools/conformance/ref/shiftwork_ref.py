"""Reference side of the shift-work conformance suite.

Same stance as the other four: this IMPORTS `bantamkit.shiftwork` and lets the real
`json`, the real `jsonschema` and the real `pathlib` answer, rather than restating what
they do. The drift alarm is the differential itself.

The ONE thing the harness does to the reference is pin its clock. `shiftwork._timestamp`
reads `time.time()`, and a differential that could not fix that would be comparing two
different seconds. The module's own `import time` is rebound to a shim on the module
OBJECT — a harness-side monkeypatch, in this process only. `runtime-py` is not modified.

Every string that must survive byte-exactly travels as base64 — file CONTENTS especially,
since the whole property under test is what bytes land on disk.

    {"op": "dumps", "cases": [{"text": b64_json_text, "indent": int|null, "sort": bool}]}
        -> {"results": [b64 | {"error": {...}}]}

    {"op": "timestamp", "values": [float]}
        -> {"stamps": [str]}

    {"op": "os_replace", "cases": [{"src": str, "dst": str, "create": bool}]}
        -> {"results": [b64_of_str_OSError]}

    {"op": "session", "cases": [{"name": str, "dir": str, "file": str,
                                 "checkpoint": b64|null, "calls": [...]}]}
        -> {"results": [{"steps": [{"result": b64_json_text,
                                    "checkpoint": b64|null, "log": b64|null,
                                    "tmp_left": bool}]}]}

A call is one of

    {"fn": "clock_in", "unit_id": str|null}
    {"fn": "status"}
    {"fn": "clock_out", "unit": str, "status": str, "now": float,
     "handoff_patch": b64_json_text|null, "history_entry": b64_json_text|null,
     "accounting": b64_json_text|null, "chmod": int|null}
    {"fn": "chmod", "path": str, "mode": int}          # set up a write failure
    {"fn": "mkdir", "path": str}                       # plant a directory in the way
    {"fn": "plant", "path": str, "content": b64}       # plant a FILE (job65: a sibling, a lock)
    {"fn": "symlink", "link": str, "target": str}      # job65/#137: a link beside the file
    {"fn": "probe", "path": str}                       # job65: what is at a path now — its
        # `result` is {"kind": "symlink"|"file"|"dir"|"absent", "bytes": b64|null}, so a
        # per-side case can pin a sibling's bytes or a link staying a link.

Since job65 (#116) `tmp_left` is a LISTING, not one `.exists()`: the temp name is per writer
(`<checkpoint>.<pid>.<random>.tmp`) and cannot be predicted, so the step reports whether ANY
`*.tmp` or `*.lock` entry is in the directory after the call.

    {"op": "j93", "cases": [{"name": str, "dir": str, "files": {relpath: b64}, "target": str|null,
                             "calls": [...]}]}
        -> {"results": [{"name": str, "steps": [{"r": {"value": str|null} | {"raised", "msg"},
                                                  "files": {relpath: b64 | "->target"}}]}]}

`j93` (#316 G5 prep, J93-1) is the session op that does NOT stop at a raise: every call answers its
`json.dumps` text or the exception it raised (`{"raised": <class>, "msg": <str(e)>}`), and every step
snapshots the whole directory. Its calls are the session ones plus `write` / `mkdir` / `symlink`
/ `utime` (set a lock's age) and `draft` (`shiftwork.draft(**args)`), and `clock_in` / `clock_out`
take their `now` from the call, so the pinned clock is the same for the staleness test as for the
stamp. It is the only op that can see a divergence in WHAT IS RAISED, which `session` cannot.

A session case may also carry `"assets": <dir>`, which sets `BANTAMKIT_ASSETS` for that
case's calls and puts the environment back afterwards. Both runtimes honour that override
(`bantamkit/assets.py` and `runtime-ts/src/assets.ts`, same precedence), and it is the ONLY
way to reach the AS-2 empty-allowed-list branch: with the shipped schema, `minItems: 1`
refuses `roles: {implementer: []}` during the read and the model check is never called. The
suite points it at a pack whose checkpoint schema has lost that one keyword, which is the
shape the ruling is about — the schema is a SHARED asset, so a differential cannot see it
move, and a check whose safety rests on it fails open the day it does.

`handoff_patch`, `history_entry` and `accounting` travel as JSON TEXT and each side runs
its OWN decoder over the same bytes, so `{"tokens": 5.0}` stays a float on both sides.
That is the exact route; the lossy one (a value already through an SDK's `JSON.parse`) is
carried as a ruled case in the suite and never reaches here.
"""

from __future__ import annotations

import base64
import errno
import json
import os
import re
import socket
import stat
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import shiftwork
from bantamkit._generated import _ts2py_adapters as _adapters


def b64(text: str) -> str:
    return base64.b64encode(text.encode("utf-8", "surrogatepass")).decode("ascii")


def b64b(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(text: str) -> str:
    return base64.b64decode(text.encode("ascii")).decode("utf-8", "surrogatepass")


def caught(exc: BaseException) -> dict:
    return {"error": {"type": type(exc).__name__, "message": b64(str(exc))}}


class _FrozenTime:
    """`time`, with `time()` pinned. Everything else is the real module."""

    def __init__(self) -> None:
        self.now = 0.0

    def time(self) -> float:
        return self.now

    def __getattr__(self, name: str):
        return getattr(time, name)


CLOCK = _FrozenTime()
shiftwork.time = CLOCK  # harness-side only; runtime-py on disk is untouched


def leftovers(root: Path) -> bool:
    """Any `*.tmp` / `*.lock` entry in the directory — the Node runner asks the same."""
    try:
        return any(p.name.endswith((".tmp", ".lock")) for p in root.iterdir())
    except OSError:
        return False


def read_bytes(path: Path) -> str | None:
    try:
        return b64b(path.read_bytes())
    except OSError:
        return None


def _snapshot(root: Path) -> dict[str, str]:
    """Every file and symlink under `root`, by relative path: bytes as base64, a link as `->target`."""
    out: dict[str, str] = {}
    if not os.access(root, os.R_OK | os.X_OK):
        return out
    for p in sorted(root.rglob("*")):
        rel = str(p.relative_to(root))
        if p.is_symlink():
            out[rel] = "->" + os.readlink(p)
        elif p.is_file():
            try:
                out[rel] = b64b(p.read_bytes())
            except OSError:
                out[rel] = b64("<unreadable>")
    return out


def _j93_arg(text: str | None):
    return None if text is None else json.loads(unb64(text))


# ---- J101-1 (#351): the lock a spec plants, and the OS calls a spec traces or fails (the Node
# runner's `lockText`, `masked` and `fault`, call for call).

_TEMP = re.compile(r"\.\d+\.[0-9a-f]{8}\.tmp$")
_SAVED = {"fsync": os.fsync, "replace": os.replace, "rename": os.rename, "write": os.write}
# J101-X (#351): every fsync the generated code makes goes through the adapters' `_uv_fsync`
# (libuv's: F_FULLFSYNC on darwin), so the trace swaps it, as Node's swaps `fs.fsyncSync`.
# A tree before J101-X has no `_uv_fsync`: its syncs are `os.fsync`, which the trace swaps instead.
_SAVED_SYNC = getattr(_adapters, "_uv_fsync", None)
try:
    import fcntl as _fcntl

    _SAVED_FCNTL = _fcntl.fcntl
except ImportError:  # Windows: no fcntl, and `_uv_fsync` never asks for it there
    _fcntl = None
    _SAVED_FCNTL = None
_TRACE: list[str] | None = None
#: the bytes `rob-lock-after-acquire` puts in a lock: another writer's, on another host
_ROBBER = b"1\nrobber.invalid\nfedcba9876543210\n"


def _dead_pid() -> int:
    child = subprocess.Popen([sys.executable, "-c", "0"])
    child.wait()
    return child.pid


def _lock_text(call: dict, subs: dict[str, str]) -> bytes:
    if call.get("raw") is not None:
        return base64.b64decode(call["raw"])
    pid = call["pid"]
    if pid == "dead":
        pid = _dead_pid()
        subs[str(pid)] = "<dead>"
    elif pid == "live":
        pid = os.getpid()
        subs[str(pid)] = "<live>"
    if call["host"] == "none":
        return f"{pid}\n".encode()
    host = socket.gethostname() if call["host"] == "here" else "host-that-is-not-this-one.invalid"
    if call["host"] == "here":
        subs[host] = "<host>"
    return f"{pid}\n{host}\n0123456789abcdef\n".encode()


def _masked(files: dict[str, str], subs: dict[str, str]) -> dict[str, str]:
    if not subs:
        return files
    out = {}
    for name, content in files.items():
        if not name.endswith((".lock", ".steal")) or content.startswith("->"):
            out[name] = content
            continue
        lines = base64.b64decode(content).decode("utf-8").split("\n")
        out[name] = b64b("\n".join(subs.get(line, line) for line in lines).encode("utf-8"))
    return out


def _name_of_inode(root: Path, ino: int) -> str | None:
    if os.lstat(root).st_ino == ino:
        return "."
    for p in sorted(root.rglob("*")):
        try:
            if os.lstat(p).st_ino == ino:
                return str(p.relative_to(root))
        except OSError:
            continue
    return None


def _templess(name: str | None) -> str:
    return "(outside)" if name is None else _TEMP.sub(".<pid>.<random>.tmp", name)


def _fault(kind: str, root: Path):
    global _TRACE
    if kind == "off":
        os.fsync, os.replace, os.rename, os.write = (_SAVED[k] for k in ("fsync", "replace", "rename", "write"))
        if _SAVED_SYNC is not None:
            _adapters._uv_fsync = _SAVED_SYNC
        if _fcntl is not None:
            _fcntl.fcntl = _SAVED_FCNTL
        trace, _TRACE = _TRACE, None
        return trace
    if kind == "trace":
        _TRACE = []
        trace = _TRACE
        real = Path(os.path.realpath(root))

        def inside(p) -> str:
            p = os.fspath(p)
            for r in (str(root), str(real)):
                if p.startswith(r + os.sep):
                    return _templess(os.path.relpath(p, r))
            return "(outside)"

        def fsync(fd):
            trace.append(f"fsync {_templess(_name_of_inode(root, os.fstat(fd).st_ino))}")
            return (_SAVED_SYNC or _SAVED["fsync"])(fd)

        def replace(a, b, **kw):
            trace.append(f"rename {inside(a)} -> {inside(b)}")
            return _SAVED["replace"](a, b, **kw)

        def rename(a, b, **kw):
            trace.append(f"rename {inside(a)} -> {inside(b)}")
            return _SAVED["rename"](a, b, **kw)

        if _SAVED_SYNC is not None:
            _adapters._uv_fsync = fsync
        else:
            os.fsync = fsync
        os.replace, os.rename = replace, rename
    elif kind == "trace-sync-kind":
        # J101-X (#351 item 2 of J101-R): which call each fsync is, as the OS receives it: the
        # fcntl commands (F_FULLFSYNC, F_BARRIERFSYNC) and plain fsync(2)
        _TRACE = []
        trace = _TRACE

        def named(fd) -> str:
            return _templess(_name_of_inode(root, os.fstat(fd).st_ino))

        def fcntl_(fd, cmd, *rest):
            if _fcntl is not None and cmd == getattr(_fcntl, "F_FULLFSYNC", None):
                trace.append(f"F_FULLFSYNC {named(fd)}")
            elif cmd == 85:
                trace.append(f"F_BARRIERFSYNC {named(fd)}")
            return _SAVED_FCNTL(fd, cmd, *rest)

        def fsync_(fd):
            trace.append(f"fsync {named(fd)}")
            return _SAVED["fsync"](fd)

        if _fcntl is not None:
            _fcntl.fcntl = fcntl_
        os.fsync = fsync_
    elif kind == "rob-lock-after-acquire":

        def write(fd, data):
            n = _SAVED["write"](fd, data)
            st = os.fstat(fd)
            name = _name_of_inode(root, st.st_ino) if stat.S_ISREG(st.st_mode) else None
            if name is not None and name.endswith(".lock"):
                (root / name).write_bytes(_ROBBER)
            return n

        os.write = write
    elif kind == "rob-and-sweep-before-rename":
        # J101-X: the holder's lock is taken and its temp swept between its fence and its rename

        def replace(a, b, **kw):
            if _TEMP.search(os.fspath(a)) and not _TEMP.search(os.fspath(b)):
                Path(os.fspath(b) + ".lock").write_bytes(_ROBBER)
                os.unlink(a)
            return _SAVED["replace"](a, b, **kw)

        os.replace = replace
    elif kind == "lock-write-enospc":

        def write(fd, data):
            st = os.fstat(fd)
            name = _name_of_inode(root, st.st_ino) if stat.S_ISREG(st.st_mode) else None
            if name is not None and name.endswith(".lock"):
                raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
            return _SAVED["write"](fd, data)

        os.write = write
    else:  # pragma: no cover - a typo in the suite, not a difference
        raise SystemExit(f"unknown fault {kind!r}")
    return None


def j93_case(case: dict) -> list[dict]:
    """One `j93` case: set up, then run each call, catching whatever it raises (see the module docstring)."""
    root = Path(case["dir"])
    root.mkdir(parents=True, exist_ok=True)
    for rel, content in (case.get("files") or {}).items():
        try:
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(base64.b64decode(content))
        except OSError:
            pass
    target = case["target"] if case.get("target") is not None else str(root / "checkpoint.json")
    steps = []
    home = os.getcwd()
    subs: dict[str, str] = {}
    if case.get("cwd"):
        Path(case["cwd"]).mkdir(parents=True, exist_ok=True)
        os.chdir(case["cwd"])
    try:
        _j93_calls(case, root, target, steps, subs)
    finally:
        _fault("off", root)
        os.chdir(home)
    return steps


def _j93_calls(case: dict, root: Path, target: str, steps: list[dict], subs: dict[str, str]) -> None:
    for call in case["calls"]:
        fn = call["fn"]
        try:
            value = None
            if fn == "clock_in":
                CLOCK.now = call.get("now", 0)
                value = shiftwork.clock_in(target, call.get("unit_id"))
            elif fn == "status":
                value = shiftwork.status(target)
            elif fn == "plan":
                value = shiftwork.plan_batches(target)
            elif fn == "clock_out":
                CLOCK.now = call.get("now", 0)
                # `lock_wait_ms` (J101-1): the wait the wrapper reads from LOCK_WAIT_MS at each call
                waited = shiftwork.LOCK_WAIT_MS
                if "lock_wait_ms" in call:
                    shiftwork.LOCK_WAIT_MS = call["lock_wait_ms"]
                try:
                    value = shiftwork.clock_out(
                        target,
                        call["unit"],
                        call["status"],
                        _j93_arg(call.get("handoff_patch")),
                        _j93_arg(call.get("history_entry")),
                        _j93_arg(call.get("accounting")),
                        _j93_arg(call.get("follow_ups")),
                        _j93_arg(call.get("agreements")),
                        _j93_arg(call.get("conclusion")),
                        _j93_arg(call.get("agent_id")),
                    )
                finally:
                    shiftwork.LOCK_WAIT_MS = waited
            elif fn == "draft":
                CLOCK.now = call.get("now", 0)
                value = shiftwork.draft(**_j93_arg(call["args"]))
            elif fn == "write":
                p = root / call["path"]
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(base64.b64decode(call["content"]))
            elif fn == "mkdir":
                (root / call["path"]).mkdir(parents=True, exist_ok=True)
            elif fn == "symlink":
                os.symlink(call["to"], root / call["link"])
            elif fn == "utime":
                # `ago` (J101-1): seconds before the real clock, for a lock judged by its real age
                t = time.time() - call["ago"] if "ago" in call else call["t"]
                os.utime(root / call["path"], (t, t))
            elif fn == "lock":
                (root / call["path"]).write_bytes(_lock_text(call, subs))
            elif fn == "fault":
                value = _fault(call["kind"], root)
            else:  # pragma: no cover - a typo in the suite, not a difference
                raise SystemExit(f"unknown j93 fn {fn!r}")
            answer = {"value": None if value is None else json.dumps(value)}
        except BaseException as e:  # noqa: BLE001 - what is raised IS the measurement
            answer = {"raised": type(e).__name__, "msg": str(e)}
        steps.append({"r": answer, "files": _masked(_snapshot(root), subs)})


def main() -> None:
    # stdin is a byte protocol: decode it as utf-8, not through the ANSI code page.
    # See the note in tools/conformance/ref/codec_ref.py.
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    op = payload["op"]

    if op == "dumps":
        results = []
        for case in payload["cases"]:
            try:
                value = json.loads(unb64(case["text"]))
                results.append(
                    b64(json.dumps(value, indent=case.get("indent"), sort_keys=case.get("sort", False))),
                )
            except BaseException as e:  # noqa: BLE001 - the escape IS the measurement
                results.append(caught(e))
        json.dump({"results": results}, sys.stdout)
        return

    if op == "os_replace":
        # `pyReplace` is shiftwork's only two-filename syscall, and `OSError.__str__`
        # prints BOTH when `filename2` is set. Nothing in the session corpus can reach it
        # (a rename whose target directory is gone cannot be staged through clock_out), so
        # the sentence is measured directly rather than left to a defensive branch nobody
        # ever ran.
        results = []
        for case in payload["cases"]:
            src = Path(case["src"])
            if case.get("create", True):
                src.parent.mkdir(parents=True, exist_ok=True)
                src.write_text("x", encoding="utf-8")
            try:
                os.replace(str(src), case["dst"])
            except OSError as e:
                results.append(b64(str(e)))
            else:
                results.append(b64("(no error)"))
        json.dump({"results": results}, sys.stdout)
        return

    if op == "timestamp":
        json.dump({"stamps": [shiftwork._timestamp(v) for v in payload["values"]]}, sys.stdout)
        return

    if op == "session":
        results = []
        for case in payload["cases"]:
            root = Path(case["dir"])
            root.mkdir(parents=True, exist_ok=True)
            path = root / case["file"] if case["file"] else root
            if case.get("checkpoint") is not None:
                path.write_bytes(base64.b64decode(case["checkpoint"]))
            target = case.get("target", str(path))
            previous_assets = os.environ.get("BANTAMKIT_ASSETS")
            if case.get("assets"):
                os.environ["BANTAMKIT_ASSETS"] = case["assets"]
            steps = []
            for call in case["calls"]:
                fn = call["fn"]
                if fn == "chmod":
                    os.chmod(root / call["path"] if call["path"] else root, call["mode"])
                    steps.append({"result": b64("null"), "checkpoint": None, "log": None, "tmp_left": False})
                    continue
                if fn == "mkdir":
                    (root / call["path"]).mkdir(parents=True, exist_ok=True)
                    steps.append({"result": b64("null"), "checkpoint": None, "log": None, "tmp_left": False})
                    continue
                if fn == "plant":
                    (root / call["path"]).write_bytes(base64.b64decode(call["content"]))
                    steps.append({"result": b64("null"), "checkpoint": None, "log": None, "tmp_left": False})
                    continue
                if fn == "symlink":
                    os.symlink(root / call["target"], root / call["link"])
                    steps.append({"result": b64("null"), "checkpoint": None, "log": None, "tmp_left": False})
                    continue
                if fn == "probe":
                    at = root / call["path"]
                    if at.is_symlink():
                        kind = "symlink"
                    elif at.is_dir():
                        kind = "dir"
                    elif at.is_file():
                        kind = "file"
                    else:
                        kind = "absent"
                    found = {"kind": kind, "bytes": read_bytes(at) if kind in ("symlink", "file") else None}
                    steps.append({"result": b64(json.dumps(found)), "checkpoint": None, "log": None, "tmp_left": False})
                    continue
                if fn == "clock_in":
                    answer = shiftwork.clock_in(target, call.get("unit_id"))
                elif fn == "status":
                    answer = shiftwork.status(target)
                elif fn == "plan":  # #265: the ranking is read off the batch view
                    answer = shiftwork.plan_batches(target)
                elif fn == "clock_out":
                    CLOCK.now = call["now"]
                    answer = shiftwork.clock_out(
                        target,
                        call["unit"],
                        call["status"],
                        None if call.get("handoff_patch") is None else json.loads(unb64(call["handoff_patch"])),
                        None if call.get("history_entry") is None else json.loads(unb64(call["history_entry"])),
                        None if call.get("accounting") is None else json.loads(unb64(call["accounting"])),
                        None if call.get("follow_ups") is None else json.loads(unb64(call["follow_ups"])),
                        None if call.get("agreements") is None else json.loads(unb64(call["agreements"])),
                        None if call.get("conclusion") is None else json.loads(unb64(call["conclusion"])),
                        None if call.get("agent_id") is None else json.loads(unb64(call["agent_id"])),
                    )
                else:  # pragma: no cover - a typo in the suite, not a difference
                    raise SystemExit(f"unknown fn {fn!r}")
                steps.append(
                    {
                        # NOT sort_keys: the key ORDER of the returned dict is part of what
                        # the model reads, and a sorted comparison would hide a reordering.
                        "result": b64(json.dumps(answer)),
                        "checkpoint": read_bytes(path),
                        "log": read_bytes(Path(str(path) + ".log.jsonl")),
                        "tmp_left": leftovers(root),
                    },
                )
            if case.get("assets"):
                if previous_assets is None:
                    del os.environ["BANTAMKIT_ASSETS"]
                else:
                    os.environ["BANTAMKIT_ASSETS"] = previous_assets
            results.append({"steps": steps})
        json.dump({"results": results}, sys.stdout)
        return

    if op == "j93":
        results = []
        for case in payload["cases"]:
            results.append({"name": case["name"], "steps": j93_case(case)})
        # J93-RF: the interpreter a per-interpreter pin is chosen by (`perInterpreter`).
        json.dump({"results": results, "python": list(sys.version_info[:2])}, sys.stdout)
        return

    raise SystemExit(f"unknown op {op!r}")


if __name__ == "__main__":
    main()
