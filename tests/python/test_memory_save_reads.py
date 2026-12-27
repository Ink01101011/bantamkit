"""A save lists `facts/` three times and parses each file once: what a pass reads is kept until the
save ends, and used again while the file's stat has not moved. The Node half, which also compares
every case with a store that keeps nothing, is `runtime-ts/test/store-save-reads.test.mjs`.

The passes are seen from outside, by audit events, so the file runs on the compiled build too."""

from __future__ import annotations

import os
import subprocess
import sys
from collections import Counter
from collections.abc import Callable
from pathlib import Path

import pytest

from bantamkit._generated import store as generated
from bantamkit._generated._crabpot_adapters import lstat_stamp
from bantamkit.memory import MemoryStore
from bantamkit.memory.store import MemoryBudgetExceeded

LONG_AGO = 1_767_312_000
NESTED = "priority: high\nowners:\n  lead: ann\n  since: 2026-03-04\ntags:\n- one\n- 2\n"
NEW = ("project", "fresh-one", "walnut table varnish", "the body")


class Watch:
    """What the process opens and lists under `facts`, while it is set."""

    def __init__(self) -> None:
        self.facts: str | None = None
        self.opened: Counter[str] = Counter()
        self.passes = 0
        self.each: Callable[[int], None] | None = None

    def hook(self, event: str, args: tuple) -> None:
        if self.facts is None or event not in ("open", "os.listdir", "os.scandir"):
            return
        path = os.fsdecode(args[0]) if isinstance(args[0], (str, bytes, os.PathLike)) else ""
        if event == "open":
            if os.path.dirname(path) == self.facts and path.endswith(".md"):
                self.opened[os.path.basename(path)] += 1
        elif path == self.facts:
            self.passes += 1
            if self.each is not None:
                facts, self.facts = self.facts, None
                try:
                    self.each(self.passes)
                finally:
                    self.facts = facts


WATCH = Watch()
sys.addaudithook(WATCH.hook)


@pytest.fixture
def watch():
    WATCH.__init__()
    yield WATCH
    WATCH.facts = None


def fact(name: str, description: str, more: str = "") -> str:
    return (
        f"---\nname: {name}\ndescription: {description}\ntype: project\ncreated: '2026-01-01'\n"
        f"last_recalled: null\nlinks: []\n{more}---\n\nbody\n"
    )


def put(root: Path, file: str, text: str) -> None:
    p = root / "facts" / file
    p.write_bytes(text.encode())
    os.utime(p, (LONG_AGO, LONG_AGO))


@pytest.fixture
def root(tmp_path: Path) -> Path:
    root = tmp_path / "store"
    (root / "facts").mkdir(parents=True)
    put(root, "plain.md", fact("plain", "zebra crossing lights"))
    put(root, "nested.md", fact("nested", "quartz mining permit", NESTED))
    put(root, "crlf.md", fact("crlf", "harbour tide tables").replace("\n", "\r\n"))
    undated = "---\nname: undated\ndescription: violin string gauge\ntype: user\n---\n\nno date\n"
    put(root, "undated.md", undated)
    return root


def index(root: Path) -> str:
    return (root / "index.md").read_text(encoding="utf-8")


def test_a_save_opens_each_file_once_and_a_refused_one_in_every_pass(root: Path, watch: Watch):
    put(root, "broken.md", "no frontmatter\n")
    store = MemoryStore(root)
    watch.facts = str(root / "facts")
    assert store.save(*NEW).status == "saved"
    assert watch.passes == 3
    once = ("crlf.md", "fresh-one.md", "nested.md", "plain.md", "undated.md")
    assert watch.opened == {"broken.md": 3, **dict.fromkeys(once, 1)}
    # Nothing is kept for the next one, whether this one was written or refused.
    watch.opened.clear()
    assert store.save("project", "other", "zebra crossing lights plain", "b").status == "duplicate"
    assert watch.opened["crlf.md"] == 1
    watch.opened.clear()
    with pytest.raises(MemoryBudgetExceeded):
        MemoryStore(root, index_budget=10).save("project", "second", "marble stair polish", "b")
    assert watch.opened["crlf.md"] == 1
    assert not (root / "facts" / "second.md").exists()


def test_hand_written_keys_come_through_an_update(root: Path):
    MemoryStore(root).save("project", "nested", "quartz mining permit renewed", "new body")
    assert NESTED in (root / "facts" / "nested.md").read_text(encoding="utf-8")
    assert "quartz mining permit renewed" in index(root)


@pytest.mark.parametrize("at", [2, 3])
def test_an_edit_that_moves_only_the_ctime_is_seen(root: Path, watch: Watch, at: int):
    """Same file, same size, mtime put back: the ctime alone tells."""
    path = root / "facts" / "plain.md"

    def edit(n: int) -> None:
        if n != at:
            return
        before = path.stat()
        path.write_bytes(path.read_bytes().replace(b"zebra", b"llama"))
        os.utime(path, (LONG_AGO, LONG_AGO))
        after = path.stat()
        assert (after.st_ino, after.st_size) == (before.st_ino, before.st_size)
        assert after.st_mtime_ns == before.st_mtime_ns
        assert after.st_ctime_ns != before.st_ctime_ns

    store = MemoryStore(root)
    watch.facts, watch.each = str(root / "facts"), edit
    store.save(*NEW)
    assert watch.passes == 3
    assert "llama crossing lights" in index(root)


def test_an_edit_right_after_the_text_was_read_is_seen_by_the_next_pass(root: Path, monkeypatch):
    path = root / "facts" / "plain.md"
    real, edited = generated.py_read_text, []

    def reading(p, *rest):
        text = real(p, *rest)
        if p == str(path) and not edited:
            edited.append(p)
            path.write_bytes(path.read_bytes().replace(b"zebra", b"llama"))
            os.utime(path, (LONG_AGO, LONG_AGO))
        return text

    monkeypatch.setattr(generated, "py_read_text", reading)
    MemoryStore(root).save(*NEW)
    assert edited
    assert "llama crossing lights" in index(root)


@pytest.mark.parametrize("at", [2, 3])
def test_a_file_deleted_and_one_added_between_passes(root: Path, watch: Watch, at: int):
    def edit(n: int) -> None:
        if n == at:
            (root / "facts" / "plain.md").unlink()
            put(root, "added.md", fact("added", "glacier melt survey"))

    store = MemoryStore(root)
    watch.facts, watch.each = str(root / "facts"), edit
    store.save(*NEW)
    assert "zebra" not in index(root)
    assert "glacier melt survey" in index(root)


def test_the_stamp_is_of_a_regular_file_and_none_for_anything_else(root: Path):
    p = root / "facts" / "plain.md"
    st = p.stat()
    want = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
    assert lstat_stamp(str(p)) == ":".join(map(str, want))
    others = [str(root / "facts"), str(root / "none.md"), str(p / "below"), "nul\0byte"]
    if os.name != "nt":
        (root / "link").symlink_to(p)
        (root / "dangling").symlink_to(root / "none.md")
        others += [str(root / "link"), str(root / "dangling")]
    assert [other for other in others if lstat_stamp(other) is not None] == []
    if os.name != "nt" and os.getuid() != 0:
        p.chmod(0)
        assert lstat_stamp(str(p)) is not None  # the mode of the file does not stop a stat
        p.parent.chmod(0)
        shut = lstat_stamp(str(p))
        p.parent.chmod(0o755)
        assert shut is None


def child(root: Path, body: str) -> list[str]:
    head = "import os, signal, sys\nfrom bantamkit.memory import MemoryStore\n"
    head += f"s = MemoryStore({str(root)!r})\n"
    return [sys.executable, "-c", head + body]


def test_two_processes_save_at_once_and_no_fact_is_lost(root: Path):
    body = (
        "for i in range(20):\n"
        "    got = s.save('project', f'{tag}-{i}', ' '.join(f'{w}{tag}{i}' for w in 'abcd'), 'b')\n"
        "    assert got.status == 'saved', got\n"
    )
    running = [subprocess.Popen(child(root, f"tag = {tag!r}\n{body}")) for tag in ("left", "right")]
    assert [p.wait(timeout=60) for p in running] == [0, 0]
    text = index(root)
    names = [f"{tag}-{i}" for tag in ("left", "right") for i in range(20)]
    assert [name for name in names if f"[[{name}]]" not in text] == []
    assert len(text.splitlines()) == 44


@pytest.mark.skipif(os.name == "nt", reason="no SIGKILL there")
def test_a_save_killed_between_the_fact_and_the_index_is_repaired_by_the_next(root: Path):
    MemoryStore(root).save(*NEW)
    body = (
        "def hook(event, args):\n"
        "    if event == 'open' and os.path.basename(str(args[0])).startswith('index.md.'):\n"
        "        os.kill(os.getpid(), signal.SIGKILL)\n"
        "sys.addaudithook(hook)\n"
        "s.save('project', 'cut-short', 'falcon nest camera', 'b')\n"
    )
    assert subprocess.run(child(root, body), timeout=60, check=False).returncode == -9
    assert (root / "facts" / "cut-short.md").exists()
    assert "cut-short" not in index(root)
    MemoryStore(root).save("project", "later", "mosaic tile grout", "b")
    assert "cut-short" in index(root)
    assert "later" in index(root)
