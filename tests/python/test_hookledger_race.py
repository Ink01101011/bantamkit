"""The session ledger when whole Python hook processes run at once, and when one of them is
killed (`kill -9`) in the middle of a write. `runtime-ts/test/hookledger-race.test.mjs` is the
same for Node.

A kill is made by the hook itself: its process replaces one function and sends itself SIGKILL
when it reaches the named point. A test also asserts that the point was reached.

`BANTAMKIT_TEST_TREE` runs the hooks of another tree. One session is also shared with the Node
hooks, where the checkout has them built.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

import pytest

import bantamkit

pytestmark = pytest.mark.skipif(
    sys.platform == "win32", reason="SIGKILL; this matrix is not run on Windows"
)

TREE = os.environ.get("BANTAMKIT_TEST_TREE")
SRC = (
    Path(TREE).resolve() / "runtime-py" / "src"
    if TREE
    else Path(bantamkit.__file__).resolve().parents[1]
)
PYTHON = [sys.executable, "-m", "bantamkit.mcpserver", "--hook"]
CLI = (
    (Path(TREE).resolve() if TREE else Path(__file__).resolve().parents[2])
    / "runtime-ts"
    / "dist"
    / "cli.js"
)
NODE = [shutil.which("node") or "node", str(CLI), "--hook"]

SID = "s1"
AT = "2026-11-01T00:00:00.000Z"
SAVE = {
    "hook_event_name": "PostToolUse",
    "tool_name": "mcp__bantamkit__memory_save",
    "tool_input": {"name": "z"},
    "tool_response": {},
}
POST_COMPACT = {"hook_event_name": "PostCompact"}

# platform-checked: the module is skipped on Windows.
KILL = """
import os, re, secrets, signal
point = os.environ["KILL_AT"]
late = re.compile(r"\\.\\d+\\.[0-9a-f]{8}\\.late\\.json$")


def wrap(module, name, when):
    real = getattr(module, name)

    def fn(*args, **kw):
        if when(*[str(a) for a in args]):
            os.kill(os.getpid(), signal.SIGKILL)
        return real(*args, **kw)

    setattr(module, name, fn)


renames = {
    "rename": lambda _, to: to.endswith("ledger-s1.json"),
    "flag": lambda _, to: to.endswith("ledger-s1.late.json"),
    "late": lambda _, to: bool(late.search(to)),
}
unlinks = {"folded": lambda p: bool(late.search(p)), "tidy": lambda p: p.endswith("ledger-s1.json")}
if point == "locked":
    wrap(os, "open", lambda p, *_: p.endswith(".tmp"))
for name in ("replace", "rename"):
    if point in renames:
        wrap(os, name, renames[point])
for name in ("unlink", "remove"):
    if point in unlinks:
        wrap(os, name, unlinks[point])
from bantamkit import hookadapter

hookadapter.run_hook()
"""


class Bed:
    """A scratch HOME with a project of three facts, a host memory folder and a transcript."""

    def __init__(self, root: Path) -> None:
        self.home = root / "home"
        self.cwd = root / "cwd"
        self.native = root / "host" / "memory"
        self.transcript = str(root / "host" / "s.jsonl")
        self.hooks = self.home / ".bantamkit" / "hooks"
        self.ledger = self.hooks / f"ledger-{SID}.json"
        facts = self.cwd / ".bantamkit" / "memory" / "facts"
        for folder in (self.hooks, self.native, facts):
            folder.mkdir(parents=True)
        for name, words in (
            ("alpha", "apple river"),
            ("beta", "apple quartz"),
            ("gamma", "apple lantern"),
        ):
            self.write(
                facts / f"{name}.md",
                f"---\nname: {name}\ndescription: {words} widget\ntype: project\n"
                "created: '2026-10-13'\n"
                "last_recalled: null\nlinks: []\n---\n\nbody\n",
            )
        self.write(self.native / "MEMORY.md", "# Memory index\n")
        self.write(
            self.native / "lesson.md",
            "---\nname: lesson\ndescription: a lesson of its own\n"
            "metadata:\n  type: feedback\n---\n\nThe lesson.\n",
        )
        self.write(Path(self.transcript), '{"type":"tool_use"}\n' * 25)

    @staticmethod
    def write(path: Path, text: str) -> None:
        path.write_text(text, encoding="utf-8")

    def key(self, name: str) -> str:
        return f"{self.transcript}|{self.cwd / name}||"

    def keys(self, prefix: str, n: int) -> list[str]:
        return [self.key(f"{prefix}{i}") for i in range(n)]

    def read(self, name: str) -> dict:
        file = self.cwd / name
        if not file.exists():
            self.write(file, f"{name}\n")
        return {
            "hook_event_name": "PreToolUse",
            "tool_name": "Read",
            "tool_input": {"file_path": str(file)},
        }

    def reads(self, prefix: str, n: int) -> list[dict]:
        return [self.read(f"{prefix}{i}") for i in range(n)]

    def seed(self, n: int, **more: object) -> list[str]:
        """A ledger of `n` records of files nobody reads again, plus `more`."""
        reads = {
            self.key(f"old{i}"): {
                "sig": "1.0|1",
                "at": AT,
                "count": 1,
                "refused": False,
                "transcript": self.transcript,
                "file": str(self.cwd / f"old{i}"),
            }
            for i in range(n)
        }
        self.write(self.ledger, json.dumps({"reads": reads, **more}))
        return list(reads)

    def start(self, event: dict, command: list[str] = PYTHON, **env: str) -> subprocess.Popen:
        process = subprocess.Popen(
            command,
            cwd=self.cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            env={
                **os.environ,
                "HOME": str(self.home),
                "USERPROFILE": str(self.home),
                "PYTHONPATH": str(SRC),
                "PYTHONDONTWRITEBYTECODE": "1",
                **env,
            },
        )
        process.stdin.write(
            json.dumps(
                {
                    "cwd": str(self.cwd),
                    "session_id": SID,
                    "transcript_path": self.transcript,
                    **event,
                }
            )
        )
        process.stdin.close()
        process.stdin = None
        return process

    @staticmethod
    def end(process: subprocess.Popen) -> str:
        out, err = process.communicate(timeout=60)
        assert (process.returncode, err) == (0, ""), err
        return out

    def hook(self, event: dict, command: list[str] = PYTHON) -> str:
        return self.end(self.start(event, command))

    def all(self, events: list[dict], command: list[str] = PYTHON) -> list[str]:
        return [self.end(p) for p in [self.start(e, command) for e in events]]

    def killed(self, event: dict, point: str) -> None:
        process = self.start(event, [sys.executable, "-c", KILL], KILL_AT=point)
        out, err = process.communicate(timeout=60)
        assert process.returncode == -signal.SIGKILL, (
            f"{point} was not reached: {process.returncode} {err}"
        )
        assert out == "", "it died before it answered"

    def names(self, end: str) -> list[str]:
        return sorted(
            p.name
            for p in self.hooks.iterdir()
            if p.name.startswith("ledger-") and p.name.endswith(end)
        )

    def settle(self) -> dict:
        """The ledger once one more Read has folded whatever is left. Nothing failed on the way."""
        self.hook(self.read("settle"))
        assert self.names(".late.json") in ([], [f"ledger-{SID}.late.json"])
        log = self.hooks / "hook-log.jsonl"
        if log.exists():
            assert '"event": "error"' not in log.read_text(encoding="utf-8")
        return json.loads(self.ledger.read_text(encoding="utf-8"))

    def recovered(self, older: list[str]) -> dict:
        """After a kill: a session start takes the temps away, and nothing older is missing."""
        for name in self.names(".tmp"):
            age(self.hooks / name)
        self.hook({"hook_event_name": "SessionStart", "source": "startup"})
        assert self.names(".tmp") == []
        ledger = self.settle()
        assert missing(ledger, older) == []
        return ledger


def age(path: Path) -> None:
    old = time.time() - 60
    os.utime(path, (old, old))


def denied(out: str) -> bool:
    return '"deny"' in out


def missing(ledger: dict, keys: list[str]) -> list[str]:
    return [k for k in keys if k not in ledger["reads"]]


def together(*calls) -> None:
    """Runs the cases side by side, each on a bed of its own: a late file costs 2 s of waiting."""
    with ThreadPoolExecutor(len(calls)) as pool:
        for done in [pool.submit(call) for call in calls]:
            done.result()


def mirror(bed):
    return {
        "hook_event_name": "PostToolUse",
        "tool_name": "Write",
        "tool_input": {"file_path": str(bed.native / "lesson.md"), "content": "x"},
    }


WRITERS = {
    "mirror": (mirror, lambda ledger, bed: ledger.get("saved") == 1),
    "recall": (
        lambda bed: {
            "hook_event_name": "UserPromptSubmit",
            "prompt": "apple widget river quartz lantern",
        },
        lambda ledger, bed: len(ledger.get("injected", {}).get(bed.transcript, {})) == 3,
    ),
    "stop": (
        lambda bed: {"hook_event_name": "Stop"},
        lambda ledger, bed: ledger.get("stopNudged") is True,
    ),
    "clear": (
        lambda bed: {"hook_event_name": "SessionStart", "source": "clear"},
        lambda ledger, bed: "sentinel" not in ledger.get("injected", {}).get(bed.transcript, {}),
    ),
}


def writer_beside_reads(root, writer):
    """The writer's change and every Read's record are there afterwards."""
    event, holds = WRITERS[writer]
    bed = Bed(root)
    older = bed.seed(
        55, **({"injected": {bed.transcript: {"sentinel": AT}}} if writer == "clear" else {})
    )
    bed.all([event(bed), *bed.reads("n", 8)])
    ledger = bed.settle()
    assert missing(ledger, [*older, *bed.keys("n", 8)]) == []
    assert holds(ledger, bed), ledger


def reset_beside_reads(root, reset):
    """No older record is left after a reset; every record made after it is."""
    bed = Bed(root)
    older = bed.seed(55)
    beside = [bed.start(e) for e in bed.reads("n", 8)]
    bed.hook(reset)
    later = [bed.start(e) for e in bed.reads("later", 4)]
    for process in [*beside, *later]:
        bed.end(process)
    ledger = bed.settle()
    assert [k for k in older if k in ledger["reads"]] == []
    assert missing(ledger, bed.keys("later", 4)) == []


def killed_in_a_late_file(root, point):
    bed = Bed(root)
    older = bed.seed(5)
    lock = Path(f"{bed.ledger}.lock")
    bed.write(lock, "")  # another process's: the victim waits its 2 s, then writes a late file
    bed.killed(bed.read("victim"), point)
    assert len(bed.names(".tmp")) == 1
    lock.unlink()
    bed.recovered(older)


def reads_and_saves_at_once(root, size):
    """Ten of each: no record and no count is lost."""
    bed = Bed(root)
    older = bed.seed(size)
    outs = bed.all([*bed.reads("n", 10), *[SAVE] * 10])
    assert not any(map(denied, outs[:10]))
    ledger = bed.settle()
    assert missing(ledger, [*older, *bed.keys("n", 10)]) == []
    assert ledger.get("saved") == 10


def killed_lock_holder(root, point):
    """Nothing is lost to a dead holder's lock, and its temp goes."""
    bed = Bed(root)
    older = bed.seed(55, saved=2)
    bed.killed(bed.read("victim"), point)
    lock = Path(f"{bed.ledger}.lock")
    assert lock.exists(), "the lock stays behind"
    assert len(bed.names(".tmp")) == (1 if point == "rename" else 0)
    age(lock)
    bed.all([*bed.reads("n", 5), *[SAVE] * 5])
    assert bed.recovered([*older, *bed.keys("n", 5)])["saved"] == 7


def test_processes_side_by_side_bursts_writers_resets_and_kills(tmp_path):
    compact = {"hook_event_name": "SessionStart", "source": "compact"}
    together(
        *(partial(reads_and_saves_at_once, tmp_path / str(n), n) for n in (1, 55)),
        *(partial(killed_lock_holder, tmp_path / p, p) for p in ("locked", "rename")),
        *(partial(writer_beside_reads, tmp_path / w, w) for w in WRITERS),
        partial(reset_beside_reads, tmp_path / "compact", compact),
        partial(reset_beside_reads, tmp_path / "post", POST_COMPACT),
        partial(killed_in_a_late_file, tmp_path / "at-flag", "flag"),
        partial(killed_in_a_late_file, tmp_path / "at-late", "late"),
    )


def test_killed_between_the_ledger_and_the_delete_of_a_late_file(tmp_path):
    bed = Bed(tmp_path)
    older = bed.seed(5)
    bed.write(
        bed.hooks / f"ledger-{SID}.1.00000001.late.json",
        json.dumps({"epoch": "", "n": 1, "op": "saved"}),
    )
    bed.write(bed.hooks / f"ledger-{SID}.late.json", "{}")
    bed.killed(bed.read("victim"), "folded")
    age(Path(f"{bed.ledger}.lock"))
    assert bed.recovered([*older, bed.key("victim")])["saved"] == 1


def test_a_compaction_killed_while_it_tidies_stays_a_compaction(tmp_path):
    bed = Bed(tmp_path)
    bed.hook(bed.read("a"))
    bed.killed(POST_COMPACT, "tidy")
    age(Path(f"{bed.ledger}.lock"))
    assert not denied(bed.hook(bed.read("a")))
    assert bed.settle()["reads"][bed.key("a")]["count"] == 1


@pytest.mark.skipif(
    not (CLI.exists() and shutil.which("node")), reason="the Node hooks are not built"
)
def test_a_node_hook_and_a_python_hook_in_one_session(tmp_path):
    bed = Bed(tmp_path)
    older = bed.seed(55)
    mine, theirs = bed.reads("p", 5), bed.reads("n", 5)
    running = [bed.start(e) for e in [*mine, SAVE, SAVE, SAVE]] + [
        bed.start(e, NODE) for e in [*theirs, SAVE, SAVE, SAVE]
    ]
    for process in running:
        bed.end(process)
    ledger = bed.settle()
    assert missing(ledger, [*older, *bed.keys("p", 5), *bed.keys("n", 5)]) == []
    assert ledger["saved"] == 6
    assert denied(bed.hook(mine[0], NODE)), "Node refuses what Python recorded"
    assert denied(bed.hook(theirs[0])), "Python refuses what Node recorded"
