"""One process of hooks.contention.mjs, in Python."""

import importlib
import json
import subprocess
import sys
import time

from bantamkit import hookadapter
from bantamkit._generated import hookadapter as generated
from bantamkit._generated import lock

READS = 20
job = json.loads(sys.argv[1])
bed = job["bed"]
unlocked = 0
take = lock.acquire_lock


def acquire(path, *args):
    global unlocked
    held = take(path, *args)
    if not held and "ledger-" in path:
        unlocked += 1
    return held


lock.acquire_lock = acquire
# The ledger of its own module takes changes; an older tree's is rewritten by the caller.
try:
    ledger_module = importlib.import_module("bantamkit._generated.hookledger")
    ledger_module.acquire_lock = acquire
except ModuleNotFoundError:
    ledger_module = None


def offset(proc, i):
    return 1_000_000 + proc * 1000 + i


def read_event(at):
    return {
        "hook_event_name": "PreToolUse", "tool_name": "Read", "session_id": bed["session"],
        "transcript_path": bed["transcript"], "cwd": bed["project"],
        "tool_input": {"file_path": bed["files"][0], "offset": at},
    }


def out(value):
    sys.stdout.write(f"@@{json.dumps(value)}\n")
    sys.stdout.flush()


def new_run():
    return hookadapter._js_run(hookadapter._new_run())


if job.get("hold"):
    ms = 0.0
    key = f"{bed['transcript']}|{bed['files'][0]}|{offset(0, 0)}|"
    record = {
        "sig": "x", "at": "2026-11-01T00:00:00.000Z", "count": 1, "refused": False,
        "transcript": bed["transcript"], "file": bed["files"][0],
    }

    def meanwhile():
        """The second writer, run while this one decides, that is, while it holds the lock."""
        global ms
        t0 = time.perf_counter()
        got = subprocess.run(
            job["hook"], input=json.dumps(read_event(offset(1, 0))), check=False,
            capture_output=True, encoding="utf-8", cwd=bed["project"],
        )
        ms = (time.perf_counter() - t0) * 1000
        if got.returncode or got.stdout:
            raise RuntimeError(f"hook: {got.returncode} {got.stdout} {got.stderr}")

    def change(ledger, *_):
        meanwhile()
        return {"op": "read", "key": key, **record}

    def rewrite(ledger, *_):
        meanwhile()
        ledger["reads"][key] = record
        return True

    if ledger_module:
        ledger_module.update_ledger(new_run(), bed["session"], change, key)
    else:
        (getattr(generated, "_update_ledger", None) or generated.update_ledger)(
            new_run(), bed["session"], rewrite
        )
    out({"ms": ms})
else:
    out("ready")
    sys.stdin.readline()
    times = []
    for i in range(READS):
        t0 = time.perf_counter()
        generated.dispatch_hook(new_run(), read_event(offset(job["proc"], i)), lambda *_: None)
        times.append((time.perf_counter() - t0) * 1000)
    out({"times": times, "unlocked": unlocked})
