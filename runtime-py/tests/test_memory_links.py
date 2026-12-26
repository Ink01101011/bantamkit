"""Where a memory store writes when a folder or a file of it is a link, and what an archived copy
is called (`docs/memory.md`, *Links in a store*). The Node half is
`runtime-ts/test/memory-links.test.mjs`, test for test."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from bantamkit.memory import MemoryStore
from bantamkit.memory.component import Memory
from bantamkit.memory.dream import dream
from bantamkit.memory.store import MemoryValidationError

OUT_OF_PROJECT = (
    r"^memory store is read only: .* leads out of its project, to .*, so nothing was written; "
    r"if that folder is yours, name it itself with --store or BANTAMKIT_MEMORY_DIR, "
    r"else replace the link with a folder$"
)
OUT_OF_STORE = (
    r"^memory store is read only: .* leads out of the store, to .*, so nothing was written; "
    r"replace the link with a folder$"
)

pytestmark = pytest.mark.skipif(os.name == "nt", reason="directory links need a privilege there")


def _store(root: Path, budget: int = 24000) -> MemoryStore:
    return MemoryStore(root, index_budget=budget, today=lambda: "2026-08-21", create=False)


def _seeded(root: Path) -> Path:
    """A store of three facts, with no `archive/`, at `root`."""
    (root / "facts").mkdir(parents=True)
    for name in ("one", "two", "three"):
        (root / "facts" / f"{name}.md").write_text(
            f"---\nname: {name}\ndescription: the {name} fact\ntype: project\n"
            f'created: "2026-01-0{len(name)}"\n---\n{name} body\n',
            encoding="utf-8",
        )
    return root


def _names(folder: Path) -> list[str]:
    return sorted(p.name for p in folder.iterdir())


def _set_home(monkeypatch: pytest.MonkeyPatch, home: Path) -> None:
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))


def test_no_write_of_a_store_goes_through_an_archive_that_leads_out_of_it(tmp_path):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    out = tmp_path / "out"
    out.mkdir()
    (out / "one.md").write_text("theirs", encoding="utf-8")
    (mem / "archive").symlink_to(out)
    store = _store(mem, 60)
    for write in (
        store.compact,
        lambda: store.archive("one"),
        lambda: store.restore("one"),
        lambda: store.save("project", "four", "a fourth", "b"),
    ):
        with pytest.raises(MemoryValidationError, match=OUT_OF_STORE):
            write()
    assert _names(out) == ["one.md"]
    assert (out / "one.md").read_text(encoding="utf-8") == "theirs"
    assert _names(mem / "facts") == ["one.md", "three.md", "two.md"]
    assert not (mem / "index.md").exists()


@pytest.mark.parametrize("part", [".bantamkit", "memory", "facts"])
def test_a_project_folder_that_leads_out_of_the_project_is_read_and_not_written(tmp_path, part):
    out, project = tmp_path / "out", tmp_path / "p"
    mem = project / ".bantamkit" / "memory"
    if part == ".bantamkit":
        _seeded(out / "memory")
        project.mkdir()
        (project / ".bantamkit").symlink_to(out)
    elif part == "memory":
        _seeded(out)
        mem.parent.mkdir(parents=True)
        mem.symlink_to(out)
    else:
        _seeded(out)
        mem.mkdir(parents=True)
        (mem / "facts").symlink_to(out / "facts")
    store = _store(mem)
    assert "one body" in Memory(store=mem).recall("the one fact")
    with pytest.raises(
        MemoryValidationError, match=OUT_OF_STORE if part == "facts" else OUT_OF_PROJECT
    ):
        store.save("project", "four", "a fourth", "b")
    with pytest.raises(MemoryValidationError):
        store.compact()
    assert _names(mem / "facts") == ["one.md", "three.md", "two.md"]


def test_no_folder_is_made_where_a_projects_store_leads(tmp_path):
    (tmp_path / "out").mkdir()
    (tmp_path / "p" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "p" / ".bantamkit" / "memory").symlink_to(tmp_path / "out")
    store = MemoryStore(tmp_path / "p" / ".bantamkit" / "memory")
    with pytest.raises(MemoryValidationError, match=OUT_OF_PROJECT):
        store.save("project", "four", "a fourth", "b")
    assert _names(tmp_path / "out") == []


def test_a_link_that_stays_inside_the_project_is_written_through(tmp_path):
    _seeded(tmp_path / "p" / "notes")
    (tmp_path / "p" / ".bantamkit").mkdir()
    (tmp_path / "p" / ".bantamkit" / "memory").symlink_to(tmp_path / "p" / "notes")
    _store(tmp_path / "p" / ".bantamkit" / "memory").save("project", "four", "a fourth", "b")
    assert (tmp_path / "p" / "notes" / "facts" / "four.md").exists()


def test_an_archive_that_is_a_link_inside_the_store_is_written_through(tmp_path):
    root = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    (root / "kept").mkdir()
    (root / "archive").symlink_to(root / "kept")
    _store(root).archive("one")
    assert _names(root / "kept") == ["one.md"]


def test_a_folder_beside_the_project_whose_name_starts_the_same_is_outside_it(tmp_path):
    _seeded(tmp_path / "p-other")
    (tmp_path / "p" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "p" / ".bantamkit" / "memory").symlink_to(tmp_path / "p-other")
    with pytest.raises(MemoryValidationError, match=OUT_OF_PROJECT):
        _store(tmp_path / "p" / ".bantamkit" / "memory").save("project", "four", "a fourth", "b")


def test_the_links_of_the_home_folder_and_of_a_named_store_are_the_users_own(tmp_path, monkeypatch):
    home, dot = tmp_path / "home", tmp_path / "dot"
    _seeded(dot / "memory")
    (dot / "arch").mkdir()
    (home / ".bantamkit").mkdir(parents=True)
    (dot / "memory" / "archive").symlink_to(dot / "arch")
    (home / ".bantamkit" / "memory").symlink_to(dot / "memory")
    _set_home(monkeypatch, home)
    store = _store(home / ".bantamkit" / "memory")
    store.save("user", "four", "a fourth", "b")
    store.archive("one")
    assert (dot / "memory" / "facts" / "four.md").exists()
    assert _names(dot / "arch") == ["one.md"]

    _seeded(tmp_path / "mine")
    (tmp_path / "named").symlink_to(tmp_path / "mine")
    _store(tmp_path / "named").archive("one")
    assert _names(tmp_path / "mine" / "archive") == ["one.md"]


def test_dream_writes_neither_store_when_one_of_them_leads_out(tmp_path):
    profile = _seeded(tmp_path / "profile")
    _seeded(tmp_path / "out")
    (tmp_path / "p" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "p" / ".bantamkit" / "memory").symlink_to(tmp_path / "out")
    with pytest.raises(MemoryValidationError, match=OUT_OF_PROJECT):
        dream(
            _store(tmp_path / "p" / ".bantamkit" / "memory"), _store(profile), dry_run=False
        )
    assert _names(profile / "facts") == ["one.md", "three.md", "two.md"]


@pytest.mark.parametrize("there", [True, False])
def test_an_index_that_leads_out_of_the_store_is_not_written(tmp_path, there):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    if there:
        (tmp_path / "notes.md").write_text("theirs", encoding="utf-8")
    (mem / "index.md").symlink_to(tmp_path / "notes.md")
    store = _store(mem, 60)
    for write in (store.compact, lambda: store.archive("one")):
        with pytest.raises(MemoryValidationError, match="replace the link with a file$"):
            write()
    assert _names(mem / "facts") == ["one.md", "three.md", "two.md"]
    assert (tmp_path / "notes.md").exists() is there
    assert not there or (tmp_path / "notes.md").read_text(encoding="utf-8") == "theirs"


def test_a_recall_repairs_no_fact_of_a_folder_that_leads_out(tmp_path):
    out = _seeded(tmp_path / "out")
    fact = out / "facts" / "one.md"
    old = fact.read_text(encoding="utf-8")
    old = old.replace("created:", 'last_recalled: "2026-02-02"\ncreated:')
    fact.write_text(old, encoding="utf-8")
    (tmp_path / "p" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "p" / ".bantamkit" / "memory").symlink_to(out)
    reply = Memory(store=tmp_path / "p" / ".bantamkit" / "memory").recall("the one fact")
    assert "one body" in reply
    assert fact.read_text(encoding="utf-8") == old


def test_a_store_that_takes_no_writes_opens_and_is_read(tmp_path):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    (mem / "archive").symlink_to(tmp_path / "out")
    store = MemoryStore(mem)
    assert len(store.list_facts()) == 3
    assert not (tmp_path / "out").exists()


def test_a_second_archived_copy_gets_a_name_of_its_own_and_restore_takes_the_latest(tmp_path):
    root = _seeded(tmp_path / "m")
    fact, archive = root / "facts" / "one.md", root / "archive"
    first = fact.read_text(encoding="utf-8")
    archive.mkdir()
    (archive / "one.md").write_text(first, encoding="utf-8")
    (archive / "one.2.md").write_text(first.replace("one body", "second"), encoding="utf-8")
    fact.write_text(first.replace("one body", "third"), encoding="utf-8")
    _store(root, 70).compact(0)
    assert (archive / "one.3.md").read_text(encoding="utf-8") == first.replace("one body", "third")
    assert (archive / "one.md").read_text(encoding="utf-8") == first
    store = _store(root)
    assert store.archived() == sorted({n.split(".")[0] for n in _names(archive)})
    store.restore("one")
    assert "third" in fact.read_text(encoding="utf-8")
    assert [n for n in _names(archive) if n.startswith("one")] == ["one.2.md", "one.md"]


def test_a_link_to_nothing_under_an_archived_name_stays(tmp_path):
    root = _seeded(tmp_path / "m")
    (root / "archive").mkdir()
    (root / "archive" / "one.md").symlink_to(tmp_path / "nothing")
    _store(root, 70).compact(0)
    assert (root / "archive" / "one.md").is_symlink()
    assert (root / "archive" / "one.2.md").exists()
    assert not (tmp_path / "nothing").exists()


def test_a_move_that_fails_leaves_no_empty_copy(tmp_path):
    root = _seeded(tmp_path / "m")
    (root / "archive").mkdir()
    with pytest.raises(FileNotFoundError):
        _store(root)._move_to_archive(root / "facts" / "gone.md")
    assert _names(root / "archive") == []
