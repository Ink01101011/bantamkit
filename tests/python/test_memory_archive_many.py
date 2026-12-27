"""`merge --apply` and `candidates --apply` archive their facts under one lock with one rebuild of
`index.md`, the merge's save included. The Node half, which also compares every case with archiving
the facts one at a time, is `runtime-ts/test/store-archive-many.test.mjs`.

The writes are seen from outside, by audit events, so the file runs on the compiled build too."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path

import pytest

from bantamkit.memory import MemoryStore
from bantamkit.memory.__main__ import main as memory_main

DONE = "metadata:\n  status: done\n"
MERGE = ["--name", "merged-one", "--type", "project", "--description", "copper kettle descaling",
         "--body", "the merged body", "--apply"]


class Watch:
    """The renames onto `index.md` and out of `facts/`, while `root` is set."""

    def __init__(self) -> None:
        self.root: str | None = None
        self.index_writes = 0
        self.at_index: Callable[[], None] | None = None
        self.moving: tuple[str, Callable[[], object]] | None = None
        self.stuck: str | None = None

    def hook(self, event: str, args: tuple) -> None:
        if self.root is None or event not in ("os.rename", "os.link"):
            return
        if self.moving is not None and os.fsdecode(args[1]).endswith(self.moving[0]):
            (_, act), self.moving = self.moving, None
            act()
        if self.stuck is not None and os.fsdecode(args[0]).endswith(self.stuck):
            raise OSError(5, "stuck", self.stuck)
        if os.fsdecode(args[1]) == os.path.join(self.root, "index.md"):
            self.index_writes += 1
            if self.at_index is not None:
                self.at_index()


WATCH = Watch()
sys.addaudithook(WATCH.hook)


@pytest.fixture
def watch():
    WATCH.__init__()
    yield WATCH
    WATCH.root = None


def fact(name: str, description: str, more: str = "") -> str:
    return (
        f"---\nname: {name}\ndescription: {description}\ntype: project\ncreated: '2026-01-01'\n"
        f"last_recalled: null\nlinks: []\n{more}---\n\nbody of {name}\n"
    )


def done_names(n: int) -> list[str]:
    return [f"d-{i:02}" for i in range(n)]


def bed(tmp_path: Path, done: int) -> Path:
    """A store of `done` finished facts and two that stay."""
    root = tmp_path / "store"
    (root / "facts").mkdir(parents=True)
    (root / "archive").mkdir()
    for i, name in enumerate(done_names(done)):
        text = fact(name, f"walnut q{i}a q{i}b q{i}c", DONE)
        (root / "facts" / f"{name}.md").write_text(text, encoding="utf-8")
    for name, description in (("keep-one", "zebra crossing"), ("keep-two", "quartz mining")):
        text = fact(name, description)
        (root / "facts" / f"{name}.md").write_text(text, encoding="utf-8")
    MemoryStore(root).index().refresh("fast")
    return root


def names_in(folder: Path) -> list[str]:
    return sorted(p.stem for p in folder.iterdir())


@pytest.mark.parametrize("n", [2, 3, 10])
def test_the_index_is_rebuilt_once_for_the_list(tmp_path, capsys, watch, n):
    root = bed(tmp_path, n)
    watch.root = str(root)
    assert memory_main(["candidates", "--apply", "--store", str(root)]) == 0
    assert watch.index_writes == 1
    assert f"\narchived {n} — index now " in capsys.readouterr().out
    assert names_in(root / "archive") == done_names(n)
    assert names_in(root / "facts") == ["keep-one", "keep-two"]
    assert (root / "index.md").read_text(encoding="utf-8") == MemoryStore(root).index_text()


def test_merge_rebuilds_once_for_the_save_and_the_list(tmp_path, watch):
    root = bed(tmp_path, 5)
    watch.root = str(root)
    argv = ["merge", "--names", *done_names(5), *MERGE, "--store", str(root)]
    assert memory_main(argv) == 0
    assert watch.index_writes == 1
    assert names_in(root / "archive") == done_names(5)
    assert names_in(root / "facts") == ["keep-one", "keep-two", "merged-one"]
    assert (root / "index.md").read_text(encoding="utf-8") == MemoryStore(root).index_text()


@pytest.mark.parametrize("at", [0, 2, 4])
def test_a_taken_archive_name_stops_the_list_there(tmp_path, capsys, at):
    root = bed(tmp_path, 5)
    taken = root / "archive" / f"d-0{at}.md"
    taken.write_text(fact(f"d-0{at}", "an older copy"), encoding="utf-8")
    assert memory_main(["candidates", "--apply", "--store", str(root)]) == 1
    assert capsys.readouterr().err == (
        f"candidates failed at 'd-0{at}': fact 'd-0{at}' is already archived; "
        f"refusing to overwrite it; {at} already archived\n"
    )
    assert "an older copy" in taken.read_text(encoding="utf-8")
    assert names_in(root / "archive") == done_names(at + 1)
    assert names_in(root / "facts") == [*done_names(5)[at:], "keep-one", "keep-two"]


@pytest.mark.parametrize("at", ["d-00", "d-01"])
@pytest.mark.parametrize("command", ["candidates", "merge"])
def test_a_copy_that_comes_to_archive_during_the_list_is_kept(tmp_path, capsys, watch, command, at):
    argv = {
        "candidates": ["candidates", "--apply"],
        "merge": ["merge", "--names", *done_names(4), *MERGE],
    }[command]
    root = bed(tmp_path, 4)
    copy = root / "archive" / "d-02.md"
    # Before the move of `at`: the check of the whole list is over, this move is not made yet.
    watch.root, watch.moving = str(root), (f"{at}.md", lambda: copy.write_bytes(b"an older copy"))
    assert memory_main([*argv, "--store", str(root)]) == 1
    assert "fact 'd-02' is already archived; refusing to overwrite it" in capsys.readouterr().err
    assert copy.read_bytes() == b"an older copy"
    assert names_in(root / "archive") == done_names(3)
    new = ["merged-one"] if command == "merge" else []
    assert names_in(root / "facts") == ["d-02", "d-03", "keep-one", "keep-two", *new]
    assert (root / "index.md").read_text(encoding="utf-8") == MemoryStore(root).index_text()


def test_a_fact_that_cannot_be_put_back_stays_and_the_others_go_back(tmp_path, capsys, watch):
    root = bed(tmp_path, 3)
    (root / "index.md").unlink(missing_ok=True)
    (root / "index.md").mkdir()
    watch.root, watch.stuck = str(root), os.path.join("archive", "d-00.md")
    assert memory_main(["candidates", "--apply", "--store", str(root)]) == 1
    assert "stuck" in capsys.readouterr().err
    assert names_in(root / "archive") == ["d-00"]
    assert names_in(root / "facts") == ["d-01", "d-02", "keep-one", "keep-two"]


# platform-checked: the `skipif` leaves out root, whom no mode stops, and Windows.
@pytest.mark.skipif(getattr(os, "getuid", lambda: 0)() == 0, reason="modes stop nobody here")
def test_a_facts_folder_that_gives_no_name_up_is_left_as_it_was(tmp_path, capsys):
    root = bed(tmp_path, 3)
    (root / "facts").chmod(0o555)
    try:
        assert memory_main(["candidates", "--apply", "--store", str(root)]) == 1
    finally:
        (root / "facts").chmod(0o755)
    assert "Permission denied" in capsys.readouterr().err
    assert names_in(root / "archive") == []
    assert names_in(root / "facts") == [*done_names(3), "keep-one", "keep-two"]


def test_an_index_that_cannot_be_written_puts_every_fact_back(tmp_path, capsys):
    root = bed(tmp_path, 3)
    (root / "index.md").unlink(missing_ok=True)
    (root / "index.md").mkdir()
    before = {p.name: p.read_bytes() for p in (root / "facts").iterdir()}
    assert memory_main(["candidates", "--apply", "--store", str(root)]) == 1
    assert "index.md" in capsys.readouterr().err
    assert {p.name: p.read_bytes() for p in (root / "facts").iterdir()} == before
    assert names_in(root / "archive") == []


# platform-checked: only the test below runs this, and its `skipif` leaves out Windows.
KILLED = """
import os, signal, sys
from bantamkit.memory.__main__ import main
root, after, argv = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
moved = 0
def hook(event, args):
    global moved
    if event not in ("os.rename", "os.link"):
        return
    source, target = os.fsdecode(args[0]), os.fsdecode(args[1])
    if os.path.dirname(source) == os.path.join(root, "facts") and "archive" in target:
        moved += 1
    if moved == after + 1 or target == os.path.join(root, "index.md"):
        os.kill(os.getpid(), signal.SIGKILL)
sys.addaudithook(hook)
main([*argv, "--store", root])
"""


# platform-checked: the `skipif` leaves out Windows, which has neither SIGKILL nor `/bin/sh`.
@pytest.mark.skipif(sys.platform == "win32", reason="no SIGKILL")
@pytest.mark.parametrize("after", [0, 3, 6])
@pytest.mark.parametrize(
    ("argv", "new"),
    [
        (["candidates", "--apply"], []),
        (["merge", "--names", *done_names(6), *MERGE], ["merged-one"]),
    ],
)
def test_a_killed_process_loses_no_fact_and_doubles_none(tmp_path, argv, new, after):
    root = bed(tmp_path, 6)
    before = MemoryStore(root).index_text()
    (root / "index.md").write_text(before, encoding="utf-8")
    # At most 20 seconds of CPU, should the process outlive its kill.
    limited = ["/bin/sh", "-c", 'ulimit -t 20; exec "$0" "$@"', sys.executable, "-c", KILLED]
    command = [*limited, str(root), str(after), *argv]
    killed = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    assert killed.returncode == -9, killed.stderr
    assert names_in(root / "archive") == done_names(after)
    assert names_in(root / "facts") == [*done_names(6)[after:], "keep-one", "keep-two", *new]
    assert (root / "index.md").read_text(encoding="utf-8") == before

    (root / "store.lock").unlink()  # the dead process's lock goes stale after ten seconds
    store = MemoryStore(root)
    assert store.save("project", "next-one", "harbour tide tables", "b").status == "saved"
    assert (root / "index.md").read_text(encoding="utf-8") == store.index_text()
    assert len(store.recall("walnut", 20, stamp=False)) == 6 - after


SAVER = """
import os, sys, time
from bantamkit.memory import MemoryStore
root, ready = sys.argv[1:]
store = MemoryStore(root)
until = time.time() + 10  # a list without a lock must not leave this process behind
while time.time() < until and not os.path.exists(os.path.join(root, "store.lock")):
    time.sleep(0.002)
open(ready, "w").close()
sys.exit(store.save("project", "other-one", "harbour tide tables", "b").status != "saved")
"""


def test_a_save_of_another_process_waits_for_the_list(tmp_path, watch):
    root = bed(tmp_path, 6)
    ready = tmp_path / "ready"
    started, early = [], []

    def hold() -> None:
        watch.at_index = None
        for _ in range(5000):
            if ready.exists():
                break
            time.sleep(0.002)
        time.sleep(0.2)
        started.append(ready.exists())
        early.append((root / "facts" / "other-one.md").exists())

    watch.root, watch.at_index = str(root), hold
    saver = subprocess.Popen([sys.executable, "-c", SAVER, str(root), str(ready)])
    try:
        assert memory_main(["candidates", "--apply", "--store", str(root)]) == 0
        assert saver.wait(timeout=30) == 0
    finally:
        saver.kill()
        saver.wait()
    assert (started, early) == ([True], [False])
    assert names_in(root / "facts") == ["keep-one", "keep-two", "other-one"]
    assert names_in(root / "archive") == done_names(6)
    assert (root / "index.md").read_text(encoding="utf-8") == MemoryStore(root).index_text()
