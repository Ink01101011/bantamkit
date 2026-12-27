"""`UsageLedger.keywordsCopy` reads the log once for all facts. A repair pass must still write what
a pass that reads the log for every hit writes, so the cases run both ways on one store path. The
Node half, with more of the cases, is `runtime-ts/test/usage-keywords.test.mjs`."""

from __future__ import annotations

import gzip
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from bantamkit.memory import component
from bantamkit.memory.usage import UsageLedger

NOW = "2026-10-15T00:00:00Z"
REAL = component._ledger


def _fact(name, description, stamp="null", more=""):
    return (
        f"---\nname: {name}\ndescription: {description}\ntype: project\ncreated: '2026-01-01'\n"
        f"last_recalled: {stamp}\nlinks: []\n{more}---\n\nbody\n"
    )


# The stamped one ranks first: its `seed` append (and a fold it starts) comes before the others
# are asked.
FACTS = {
    "stamped": _fact("stamped", "walnut walnut walnut walnut", "'2026-10-01'"),
    "alpha": _fact("alpha", "walnut zebra crossing lights"),
    "bravo": _fact("bravo", "walnut quartz mining permit"),
    "charlie": _fact("charlie", "walnut copper kettle descaling"),
    "delta": _fact("delta", "walnut harbour tide tables", "null", "keywords:\n- tide\n"),
}


def _ev(name, kind="save", keywords=None, **extra):
    row = {"ts": "2026-10-02T00:00:00Z", "fact": name, "kind": kind}
    if keywords is not None:
        row["keywords"] = keywords
    return json.dumps({**row, **extra}, separators=(",", ":")) + "\n"


LOG = (
    _ev("alpha", keywords=["first"])
    + _ev("alpha", keywords=["second", 7, None, "third"])
    + _ev("bravo", keywords=["before the bare save"])
    + _ev("bravo")
    + "{damaged\n"
    + _ev("stamped", "folded", weight=1.5, last="2026-10-01T00:00:00Z")
    + _ev("delta", keywords=["never asked"])
)


def per_hit(home, root):
    """The pass's ledger, but each question is answered by a new one: one read for every hit."""
    led = REAL(home, root)
    led.keywordsCopy = lambda fact, *_: REAL(home, root).keywordsCopy(fact)
    return led


def _bed(root: Path, log: str, segment: bool) -> Path:
    shutil.rmtree(root, ignore_errors=True)
    (root / "facts").mkdir(parents=True)
    for name, text in FACTS.items():
        (root / "facts" / f"{name}.md").write_bytes(text.encode())
    file = UsageLedger(Path.home(), root).path
    shutil.rmtree(file.parent, ignore_errors=True)
    file.parent.mkdir(parents=True)
    if segment:
        Path(f"{file}.1.gz").write_bytes(gzip.compress(log.encode(), mtime=0))
    else:
        file.write_bytes(log.encode())
    return file


def _pass(monkeypatch, root, make, log=LOG, segment=False):
    file = _bed(root, log, segment)
    monkeypatch.setattr(component, "_ledger", lambda home, store, *_: make(home, store))
    memory = component.Memory(root)
    memory.store._now = lambda: NOW
    reply = memory.recall_outcome("walnut", 10, 0, stamp=True)
    folders = (root / "facts", file.parent)
    files = {p.name: p.read_bytes() for d in folders for p in sorted(d.iterdir())}
    assert files[file.name].count(NOW.encode()) == files[file.name].count(b"recall_hit") > 0
    return str(reply), memory.repaired, files


@pytest.mark.parametrize(
    ("log", "segment", "repaired"), [(LOG, False, 3), (LOG, True, 3), ("", False, 1)]
)
def test_one_read_for_all_hits_writes_what_a_read_for_every_hit_writes(
    tmp_path, monkeypatch, log, segment, repaired
):
    root = tmp_path / "store"
    want = _pass(monkeypatch, root, per_hit, log, segment)
    got = _pass(monkeypatch, root, REAL, log, segment)
    assert got == want
    assert got[1] == repaired
    assert got[2]["charlie.md"] == FACTS["charlie"].encode()


def test_another_processs_save_between_the_read_and_the_write_is_kept(tmp_path, monkeypatch):
    root = tmp_path / "store"
    # Saved again while the pass runs, with unlike descriptions so that neither is taken for a
    # duplicate.
    others = {
        "alpha": "saved meanwhile: orchard frost warning",
        "bravo": "saved meanwhile: violin string gauge",
    }
    code = (
        "import sys\nfrom bantamkit.memory import MemoryStore\n"
        f"store = MemoryStore(sys.argv[1], now=lambda: {NOW!r}, today=lambda: '2026-10-15')\n"
        f"for name, about in {others!r}.items():\n"
        "    assert store.save('project', name, about, 'newer', [], ['newer']).status == 'saved'\n"
    )

    asked = []

    def interrupted(home, store):
        led = REAL(home, store)
        first_read = led.keywordsCopy

        def then_save(fact, *_):
            found = first_read(fact)
            if not asked:
                asked.append(fact)
                src = str(Path(component.__file__).resolve().parents[2])
                env = {**os.environ, "PYTHONPATH": src}
                command = [sys.executable, "-c", code, str(root)]
                subprocess.run(command, env=env, check=True, timeout=60)
            return found

        led.keywordsCopy = then_save
        return led

    _, _, files = _pass(monkeypatch, root, interrupted)
    assert asked
    for name, about in others.items():
        text = files[f"{name}.md"].decode()
        assert about in text and "keywords:\n- newer\n" in text


def test_this_ledgers_keyword_append_and_fold_are_seen(tmp_path):
    led = UsageLedger(tmp_path, tmp_path / "store")
    assert led.keywords_copy("a") is None
    led.append("a", "save", NOW, ["x", "y"])
    first = led.keywords_copy("a")
    assert first == ["x", "y"]
    first.append("mine")
    assert led.keywords_copy("a") == ["x", "y"]
    led.append("__proto__", "save", NOW, [])
    assert led.keywords_copy("__proto__") == []
    assert led.keywords_copy("constructor") is None
    led.append("a", "save", NOW)
    led.append("b", "save", NOW, ["z"])
    assert led.keywords_copy("b") == ["z"]
    led.append("a", "seed", NOW)
    with led.path.open("a", encoding="utf-8") as f:
        f.write(_ev("b", keywords=["from outside"]))
    assert led.keywords_copy("b") == ["z"]
    led.fold(NOW)
    assert led.keywords_copy("b") == ["from outside"]
    assert led.keywords_copy("a") is None
