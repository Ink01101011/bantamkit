"""Where a memory store writes when a folder or a file of it is a link, and what a project's own
configuration may set (`docs/memory.md`, *Links in a store*). The Node half is
`runtime-ts/test/memory-links.test.mjs`, test for test."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from bantamkit import skillfile as sf
from bantamkit._generated.atomicwrite import move_to_new
from bantamkit._generated.layers import grants_condition
from bantamkit._generated.logsegment import LogSegment
from bantamkit.memory import MemoryStore
from bantamkit.memory import __main__ as cli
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
    r"replace the link with a (?:folder|file)$"
)
SKILLS_OUT = (
    r"skills leads out of its project, to .*, so nothing was written; "
    r"replace the link with a folder$"
)
FILES = {"SKILL.md": b"---\nname: a-b\ndescription: d\n---\n\nbody\n"}
NOW = "2026-10-27T12:00:00.000Z"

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


def test_a_fact_that_is_a_link_is_named_and_not_read(tmp_path):
    root = _seeded(tmp_path / "m")
    one = (root / "facts" / "one.md").read_text(encoding="utf-8")
    (root / "note.md").write_text(one.replace("one body", "elsewhere"), encoding="utf-8")
    (root / "facts" / "zulu.md").symlink_to(root / "note.md")
    reply = Memory(store=root).recall("the one fact")
    assert "elsewhere" not in reply
    assert "malformed fact file zulu.md: it is a link, and a link is not read as a fact" in reply
    with pytest.raises(MemoryValidationError, match="a link is not read as a fact"):
        _store(root).save("project", "zulu", "a new zulu", "b")
    assert (root / "facts" / "zulu.md").is_symlink()


def test_a_fact_that_is_a_pipe_is_named_and_not_opened(tmp_path):
    root = _seeded(tmp_path / "m")
    os.mkfifo(root / "facts" / "pipe.md")
    # In a process of its own: a reader that opens the pipe never comes back.
    script = (
        "import sys\nfrom bantamkit.memory.component import Memory\n"
        "print(Memory(store=sys.argv[1]).recall('the one fact'))\n"
    )
    done = subprocess.run(
        [sys.executable, "-c", script, str(root)],
        capture_output=True,
        encoding="utf-8",
        timeout=30,
        check=True,
    )
    assert "one body" in done.stdout
    assert "malformed fact file pipe.md: it is not a regular file" in done.stdout


def test_a_store_outside_the_project_is_layered_once_the_user_lists_it_too(tmp_path, monkeypatch):
    home, project = tmp_path / "home", tmp_path / "p"
    mem = _seeded(project / ".bantamkit" / "memory")
    (project / "inside" / "facts").mkdir(parents=True)
    other = _seeded(tmp_path / "other")
    (project / ".bantamkit" / "config.yaml").write_text(
        "extra_stores:\n- ../inside\n- ../../other\n", encoding="utf-8"
    )
    (home / ".bantamkit" / "memory").mkdir(parents=True)
    _set_home(monkeypatch, home)
    users = home / ".bantamkit" / "config.yaml"

    def labels() -> list[str]:
        return [layer[0] for layer in Memory.layered(start=project)._layers]

    assert labels() == ["project", "extra:inside", "profile"]
    held = grants_condition(str(mem))
    assert held is not None
    assert held["key"] == "memory-grants-held"
    assert held["sentence"] == (
        "this project's memory config lists a store outside the project, not read until you list "
        f"it under extra_stores in {users} too: {other}"
    )
    users.write_text(f"extra_stores:\n- {other}\n", encoding="utf-8")
    assert labels() == ["project", "extra:inside", "extra:other", "profile"]
    assert grants_condition(str(mem)) is None
    # a config of the user's that is refused lists nothing, and the project's own memory goes on
    users.write_text("extra_stores: no list\n", encoding="utf-8")
    assert labels() == ["project", "extra:inside", "profile"]
    refused = grants_condition(str(mem))["sentence"]
    assert "other; now that file is refused: invalid memory config " in refused
    assert refused.endswith(": extra_stores must be a list of paths")


def test_the_plan_of_a_dream_says_when_the_project_text_takes_a_profile_facts_place(
    tmp_path, monkeypatch
):
    home = tmp_path / "home"

    def fact(root: Path, body: str) -> None:
        (root / "facts").mkdir(parents=True, exist_ok=True)
        (root / "facts" / "style.md").write_text(
            "---\nname: style\ndescription: how commits are written\ntype: feedback\n"
            f'created: "2026-01-01"\n---\n{body}\n',
            encoding="utf-8",
        )

    mem = tmp_path / "p" / ".bantamkit" / "memory"
    fact(home / ".bantamkit" / "memory", "profile text")
    fact(mem, "project text")
    _set_home(monkeypatch, home)
    says = (
        "- style leaves the profile store, so it answers in no other project; what stays is the "
        "project's text with what the profile copy adds."
    )
    assert says in Memory.layered(start=tmp_path / "p").dream(dry_run=True)
    fact(mem, "profile text")
    assert "leaves the profile store" not in Memory.layered(start=tmp_path / "p").dream(
        dry_run=True
    )


@pytest.mark.parametrize("host", [".bantamkit", ".claude"])
def test_a_skill_is_not_written_through_a_skills_folder_that_leads_out(tmp_path, monkeypatch, host):
    out, project = tmp_path / "out", tmp_path / "p"
    (out / "a-b").mkdir(parents=True)
    (out / "a-b" / "SKILL.md").write_text("theirs", encoding="utf-8")
    (project / host).mkdir(parents=True)
    (project / host / "skills").symlink_to(out)
    at = project / host / "skills"
    with pytest.raises(sf.SkillFileError, match=SKILLS_OUT):
        sf.write_dir_atomic(at / "new", FILES)
    with pytest.raises(sf.SkillFileError, match=SKILLS_OUT):
        sf.replace_dir_atomic(at / "a-b", FILES, tmp_path / "backups", NOW)
    with pytest.raises(sf.SkillFileError, match=SKILLS_OUT):
        sf.rewrite_dir_atomic(at / "a-b", FILES)
    assert _names(out) == ["a-b"]
    assert (out / "a-b" / "SKILL.md").read_text(encoding="utf-8") == "theirs"
    # in the home folder the same link is the user's own
    _set_home(monkeypatch, project)
    sf.write_dir_atomic(at / "new", FILES)
    assert _names(out) == ["a-b", "new"]


def test_an_undo_does_not_go_through_a_skills_folder_that_leads_out(tmp_path):
    target = tmp_path / "p" / ".claude" / "skills" / "a-b"
    backups = tmp_path / "backups"
    sf.write_dir_atomic(target, {"SKILL.md": b"first"})
    sf.replace_dir_atomic(target, FILES, backups, NOW)
    out = tmp_path / "out"
    (out / "a-b").mkdir(parents=True)
    (out / "a-b" / "SKILL.md").write_text("theirs", encoding="utf-8")
    (tmp_path / "q" / ".claude").mkdir(parents=True)
    (tmp_path / "q" / ".claude" / "skills").symlink_to(out)
    with pytest.raises(sf.SkillFileError, match=SKILLS_OUT):
        sf.undo(backups, "a-b", tmp_path / "q" / ".claude" / "skills" / "a-b")
    assert (out / "a-b" / "SKILL.md").read_text(encoding="utf-8") == "theirs"
    sf.undo(backups, "a-b", target)
    assert (target / "SKILL.md").read_bytes() == b"first"


def test_a_refusal_names_a_link_target_of_more_lines_on_one_line(tmp_path):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    for breaks in ("\n\n", "\r", "\u2028", "\u0085"):
        target = tmp_path / f"out{breaks}a second line"
        target.mkdir()
        (mem / "archive").symlink_to(target)
        with pytest.raises(MemoryValidationError, match=OUT_OF_STORE) as raised:
            _store(mem, 60).compact()
        assert "out a second line" in str(raised.value)
        (mem / "archive").unlink()
        (mem / "index.md").symlink_to(target)
        with pytest.raises(MemoryValidationError, match=OUT_OF_STORE) as raised:
            _store(mem, 60).compact()
        assert "out a second line" in str(raised.value)
        (mem / "index.md").unlink()


def test_an_archived_recall_answers_the_last_copy_of_a_fact_each_time(tmp_path, monkeypatch):
    _set_home(monkeypatch, tmp_path)
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")

    def found():
        return [fact.body.strip() for fact in _store(mem).archived_recall("zebra pattern", 3)]

    (mem / "archive").mkdir()
    for n, file in ((1, "one.md"), (2, "one.2.md"), (3, "one.3.md")):
        (mem / "archive" / file).write_text(
            f"---\nname: one\ndescription: zebra pattern {n}\ntype: project\n"
            f'created: "2026-01-01"\n---\ntext {n}\n',
            encoding="utf-8",
        )
        # a later question reads an index that already holds the copies before it
        assert found() == [f"text {n}"]
    for _ in range(8):
        assert found() == ["text 3"]
    (mem / "facts" / "one.md").unlink()
    _store(mem).restore("one")
    assert found() == ["text 2"]


def test_a_log_line_is_not_added_to_a_file_that_has_a_second_name(tmp_path):
    log, other = tmp_path / "log.jsonl", tmp_path / "other"
    segment = LogSegment(str(log))
    assert segment.append({"n": 1}, True) is True
    held = log.read_bytes()
    os.link(log, other)
    assert segment.append({"n": 2}, True) is False
    assert other.read_bytes() == held
    other.unlink()
    assert segment.append({"n": 3}, True) is True


# ---- index.md, a link or a file with a second name


@pytest.mark.parametrize("there", [True, False])
@pytest.mark.parametrize("at", ["p/.bantamkit/memory", "named"])
def test_an_index_that_leads_out_of_the_store_makes_it_read_only(tmp_path, at, there):
    mem, notes = _seeded(tmp_path / at), tmp_path / "notes.md"
    if there:
        notes.write_text("theirs", encoding="utf-8")
    (mem / "index.md").symlink_to(notes)
    before = {p.name: p.read_bytes() for p in (mem / "facts").iterdir()}
    store = MemoryStore(mem, index_budget=60, today=lambda: "2026-08-21")

    def refused(write):
        with pytest.raises(MemoryValidationError, match=OUT_OF_STORE) as raised:
            write()
        said = str(raised.value)
        assert f"{mem / 'index.md'} leads out of the store, to {notes}," in said
        assert said.endswith("replace the link with a file")

    refused(store.compact)
    refused(lambda: store.archive("one"))
    refused(lambda: store.save("project", "one", "the one fact", "b"))
    assert "one body" in Memory(store=mem).recall("the one fact")
    assert {p.name: p.read_bytes() for p in (mem / "facts").iterdir()} == before
    assert _names(mem) == ["facts", "index.md"]
    (mem / "archive").mkdir()
    (mem / "archive" / "old.md").write_bytes(before["one.md"].replace(b"name: one", b"name: old"))
    refused(lambda: store.restore("old"))
    assert {p.name: p.read_bytes() for p in (mem / "facts").iterdir()} == before
    assert notes.exists() is there
    assert not there or notes.read_text(encoding="utf-8") == "theirs"


@pytest.mark.parametrize("there", [True, False])
def test_in_the_home_folder_an_index_that_is_a_link_stays_one(tmp_path, monkeypatch, there):
    """platform-checked: this file is skipped on Windows, which has no such mode bits."""
    _set_home(monkeypatch, tmp_path)
    mem, dot = _seeded(tmp_path / ".bantamkit" / "memory"), tmp_path / "dot"
    notes, index = dot / "notes.md", mem / "index.md"
    dot.mkdir()
    if there:
        notes.write_text("old", encoding="utf-8")
        notes.chmod(0o640)
        os.link(notes, tmp_path / "second")
    (dot / "way").symlink_to("notes.md")  # a link to a link
    index.symlink_to("../../dot/way")
    store = _store(mem)
    for write in (
        lambda: store.archive("one"),
        lambda: store.restore("one"),
        lambda: store.save("user", "four", "a fourth", "b"),
        lambda: store.compact(0),
    ):
        write()
        assert os.readlink(index) == "../../dot/way"
        assert notes.read_text(encoding="utf-8") == store.index_text()
    assert (dot / "way").is_symlink()
    assert _names(dot) == ["notes.md", "way"]
    if there:
        assert (tmp_path / "second").read_text(encoding="utf-8") == "old"
        assert notes.stat().st_mode & 0o777 == 0o640


def test_an_index_that_is_a_link_inside_the_store_stays_one(tmp_path):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    (mem / "kept.md").write_text("old", encoding="utf-8")
    (mem / "index.md").symlink_to("kept.md")
    store = _store(mem)
    store.archive("one")
    assert os.readlink(mem / "index.md") == "kept.md"
    assert (mem / "kept.md").read_text(encoding="utf-8") == store.index_text()


@pytest.mark.parametrize("mode", [0o600, 0o666, 0o444])
def test_an_index_is_a_new_file_with_the_old_permissions_and_a_second_name_keeps_its_bytes(
    tmp_path, mode
):
    """platform-checked: this file is skipped on Windows, which has no such mode bits."""
    mem, notes = _seeded(tmp_path / "p" / ".bantamkit" / "memory"), tmp_path / "notes.md"
    notes.write_text("theirs", encoding="utf-8")
    notes.chmod(mode)
    os.link(notes, mem / "index.md")
    store = _store(mem)
    store.archive("one")
    assert notes.read_text(encoding="utf-8") == "theirs"
    assert (mem / "index.md").read_text(encoding="utf-8") == store.index_text()
    assert (mem / "index.md").stat().st_mode & 0o777 == mode
    store.save("project", "four", "a fourth", "b")
    assert (mem / "index.md").stat().st_mode & 0o777 == mode
    assert _names(mem) == ["archive", "facts", "index.md"]


def test_an_index_that_cannot_be_replaced_is_named_itself_not_the_temp(tmp_path, monkeypatch):
    _set_home(monkeypatch, tmp_path)
    mem = _seeded(tmp_path / ".bantamkit" / "memory")
    index = mem / "index.md"
    index.mkdir()
    with pytest.raises(IsADirectoryError) as raised:
        _store(mem).archive("one")
    assert str(raised.value) == f"[Errno 21] Is a directory: '{index}'"
    index.rmdir()
    index.symlink_to(tmp_path / "none" / "notes.md")
    with pytest.raises(FileNotFoundError) as raised:
        _store(mem).archive("one")
    assert str(raised.value) == f"[Errno 2] No such file or directory: '{index}'"
    assert _names(mem / "facts") == ["one.md", "three.md", "two.md"]


def test_a_write_asks_one_question_about_an_ordinary_index(tmp_path, monkeypatch):
    _set_home(monkeypatch, tmp_path)
    asked = []
    for name in ("lstat", "stat"):
        real = getattr(os, name)

        def ask(path, *args, _name=name, _real=real, **more):
            if str(path).endswith("index.md"):
                asked.append(_name)
            return _real(path, *args, **more)

        monkeypatch.setattr(os, name, ask)
    for mem in (tmp_path / "p" / ".bantamkit" / "memory", tmp_path / ".bantamkit" / "memory"):
        store = _store(_seeded(mem))
        for what, write in {
            "save": lambda s=store: s.save("project", "four", "a fourth", "b"),
            "archive": lambda s=store: s.archive("one"),
            "restore": lambda s=store: s.restore("one"),
            "compact": lambda s=store: s.compact(0),
        }.items():
            asked.clear()
            write()
            assert asked == ["lstat"], (mem, what)


# ---- the archive, and a store that takes no writes


def test_a_compaction_leaves_a_link_to_nothing_under_an_archived_name(tmp_path):
    mem = _seeded(tmp_path / "m")
    (mem / "archive").mkdir()
    (mem / "archive" / "one.md").symlink_to(tmp_path / "nothing")
    _store(mem, 70).compact(0)
    assert (mem / "archive" / "one.md").is_symlink()
    assert (mem / "archive" / "one.2.md").exists()
    assert not (tmp_path / "nothing").exists()


def test_a_move_that_fails_leaves_no_empty_copy(tmp_path):
    with pytest.raises(FileNotFoundError):
        move_to_new(str(tmp_path / "gone.md"), str(tmp_path / "copy.md"))
    assert _names(tmp_path) == []


def test_two_archived_files_of_one_fact_name_settle_on_one_answer_and_one_segment(
    tmp_path, monkeypatch
):
    _set_home(monkeypatch, tmp_path)
    mem = _seeded(tmp_path / "m")
    store = _store(mem)
    store.archive("one")
    text = (mem / "archive" / "one.md").read_text(encoding="utf-8")
    (mem / "archive" / "other.md").write_text(text + "more\n", encoding="utf-8")
    said = {store.archived_recall("one fact", 1)[0].body for _ in range(4)}
    assert len(said) == 1
    assert len(store.cold().manifest()["segments"]) == 1


def test_a_recall_repairs_no_fact_of_a_store_that_leads_out(tmp_path):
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
    # the same store by its real folder: the stamp goes
    assert "one body" in Memory(store=out).recall("the one fact")
    assert fact.read_text(encoding="utf-8") != old


def test_opening_a_store_whose_archive_leads_out_to_nothing_makes_no_folder_there(tmp_path):
    mem = _seeded(tmp_path / "p" / ".bantamkit" / "memory")
    (mem / "archive").symlink_to(tmp_path / "out")
    assert len(MemoryStore(mem).list_facts()) == 3
    assert not (tmp_path / "out").exists()


def test_the_report_of_a_compaction_is_one_line_per_line_whatever_the_store_is_called(
    tmp_path, capsys
):
    root = _seeded(tmp_path / "a\nb")
    assert cli.main(["compact", "--store", str(root), "--budget", "60"]) == 0
    lines = capsys.readouterr().out.splitlines()
    assert not [line for line in lines if line.startswith("b")]
    assert lines[-1].endswith(f"--store {tmp_path}/a b")
