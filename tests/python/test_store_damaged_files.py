"""Files of a store or a project that are not what their name says: a fact under another fact's file
name, a file or an archive far too large, a pipe where a side file belongs, a lock nobody gives
back. A write never costs a fact, and one such file never costs the others their answer. The Node
half is `runtime-ts/test/store-damaged-files.test.mjs`."""

from __future__ import annotations

import gzip
import itertools
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit._generated import retention as generated
from bantamkit._generated import store as generated_store
from bantamkit.memory import MemoryStore
from bantamkit.memory.component import Memory
from bantamkit.memory.dream import dream
from bantamkit.memory.queries import sidecar_path
from bantamkit.memory.store import MemoryValidationError
from bantamkit.memory.usage import UsageLedger
from bantamkit.storage import retention
from bantamkit.storage.logsegment import LogSegment

posix = pytest.mark.skipif(os.name == "nt", reason="no pipe and no file mode there")


def text(name: str, description: str | None = None) -> str:
    return (
        f"---\nname: {name}\ndescription: {description or f'the {name} words'}\ntype: project\n"
        f"created: '2026-01-01'\nlast_recalled: null\nlinks: []\n---\n\nbody of {name}\n"
    )


def bed(root: Path, files: dict[str, str]) -> Path:
    (root / "facts").mkdir(parents=True)
    for file, body in files.items():
        (root / "facts" / file).write_text(body, encoding="utf-8")
    return root


def names_in(folder: Path) -> list[str]:
    return sorted(p.name for p in folder.iterdir())


def test_a_save_keeps_the_file_of_another_fact_that_stands_under_its_name(tmp_path):
    root = bed(tmp_path / "s", {"beta.md": text("alpha")})
    with pytest.raises(MemoryValidationError, match="fact 'alpha' in beta.md: .*would overwrite"):
        MemoryStore(root).save("project", "beta", "something else entirely", "new")
    assert (root / "facts" / "beta.md").read_text(encoding="utf-8") == text("alpha")


def test_a_disk_that_ignores_case_keeps_the_file_that_opens(tmp_path):
    root = bed(tmp_path / "s", {"Beta.md": text("alpha")})
    store = MemoryStore(root)
    if (root / "facts" / "beta.md").exists():
        with pytest.raises(MemoryValidationError, match="would overwrite that file"):
            store.save("project", "beta", "something else entirely", "new")
    else:
        assert store.save("project", "beta", "something else", "new").status == "saved"
    assert (root / "facts" / "Beta.md").read_text(encoding="utf-8") == text("alpha")


def test_a_file_that_opens_under_the_name_and_is_not_listed_is_kept(tmp_path):
    names = {"deploy.MD": "deploy", "note\u017f.md": "notes", "\ufb01le.md": "file"}
    for i, (file, name) in enumerate(names.items()):
        root = bed(tmp_path / str(i), {file: text("zeta")})
        if (root / "facts" / f"{name}.md").exists():
            with pytest.raises(MemoryValidationError, match="would overwrite that file"):
                MemoryStore(root).save("project", name, "something else entirely", "new")
        assert (root / "facts" / file).read_text(encoding="utf-8") == text("zeta")


def test_restore_and_archive_go_by_the_fact_not_by_the_file(tmp_path):
    root = bed(tmp_path / "s", {"k.md": text("omega")})
    (root / "archive").mkdir()
    (root / "archive" / "q.md").write_text(text("y"), encoding="utf-8")
    store = MemoryStore(root)
    with pytest.raises(MemoryValidationError, match="no archived fact 'q' under .*q.md holds 'y'"):
        store.restore("q")
    store.restore("y")
    assert names_in(root / "facts") == ["k.md", "y.md"]
    with pytest.raises(MemoryValidationError, match="no fact 'k' under"):
        store.archive("k")


def test_a_fact_whose_name_is_no_valid_name_goes_by_its_file_name(tmp_path):
    files = {"my-fact.md": text("My Fact"), "notes.md": text("Notes")}
    root = bed(tmp_path / "s", files)
    store = MemoryStore(root)
    for file, body in files.items():
        store.archive(file[:-3])
        assert (root / "archive" / file).read_text(encoding="utf-8") == body
        store.restore(file[:-3])
        assert (root / "facts" / file).read_text(encoding="utf-8") == body


def test_restore_names_the_other_archived_files_that_hold_the_name(tmp_path):
    root = bed(tmp_path / "s", {})
    (root / "archive").mkdir()
    for file in ("q.md", "r.md", "y.md", "y.2.md"):
        (root / "archive" / file).write_text(text("y"), encoding="utf-8")
    for file in ("z.md", "z.2.md"):
        (root / "archive" / file).write_text(text("z"), encoding="utf-8")
    said = {}
    for name in "yz":
        cmd = [sys.executable, "-m", "bantamkit.memory", "restore", name, "--store", str(root)]
        got = subprocess.run(cmd, capture_output=True, encoding="utf-8", check=True)
        said[name] = got.stdout.splitlines()
    assert said["y"][1:] == ["'y' is also the name in archive/: q.md, r.md"]
    assert len(said["z"]) == 1


@pytest.mark.parametrize("zero", [True, False])
def test_a_disk_without_steady_file_numbers_still_updates(tmp_path, monkeypatch, zero):
    other = {"Alpha.md": text("alpha", "walnut kettle"), "Other.md": text("zeta", "copper bridge")}
    files = {**other, "Deploy.md": text("deploy")}
    root = bed(tmp_path / "s", files)
    if not (root / "facts" / "deploy.md").exists():
        pytest.skip("this disk keeps letters apart")
    ids = itertools.count(1)
    real = generated_store.stat_sync

    def stat_sync(path, *rest):
        st = real(path, *rest)
        if rest:
            st.__dict__["ino"] = type(st.ino)(0 if zero else next(ids))
        return st

    monkeypatch.setattr(generated_store, "stat_sync", stat_sync)
    store = MemoryStore(root)
    assert store.save("project", "deploy", "the deploy words", "new").status == "saved"
    with pytest.raises(MemoryValidationError, match="fact 'zeta' in Other.md: .*would overwrite"):
        store.save("project", "other", "something else entirely", "new")


def test_an_update_a_number_for_a_name_and_a_new_fact_are_saved_as_before(tmp_path):
    root = bed(tmp_path / "s", {"beta.md": text("beta"), "7.md": text("7")})
    store = MemoryStore(root)
    for name in ("beta", "7", "gamma"):
        got = store.save("project", name, f"plan {name} zebra{name}", "new")
        assert got.status == "saved", name


def test_archive_moves_the_file_that_holds_the_fact(tmp_path):
    root = bed(tmp_path / "s", {"renamed.md": text("alpha"), "beta.md": text("gamma")})
    store = MemoryStore(root)
    for name in ("alpha", "gamma"):
        store.archive(name)
    (root / "facts" / "broken.md").write_text("no fact\n", encoding="utf-8")
    store.archive("broken")  # one that cannot be read goes by its file name
    assert names_in(root / "facts") == []
    assert (root / "archive" / "alpha.md").read_text(encoding="utf-8") == text("alpha")
    assert (root / "archive" / "gamma.md").read_text(encoding="utf-8") == text("gamma")
    with pytest.raises(MemoryValidationError, match="no fact 'alpha' under"):
        store.archive("alpha")


@pytest.mark.parametrize("taken", [False, True])
def test_a_merge_of_renamed_files_is_whole_or_nothing(tmp_path, taken):
    files = {"one.md": text("one", "walnut a1 a2"), "moved.md": text("two", "walnut b1 b2")}
    root = bed(tmp_path / "s", files)
    store = MemoryStore(root)
    if taken:
        (root / "archive").mkdir(exist_ok=True)
        (root / "archive" / "two.md").write_text("older", encoding="utf-8")
        with pytest.raises(MemoryValidationError, match="fact 'two' is already archived"):
            store.merge(["one", "two"], "both", "project", "copper kettle", "b", apply=True)
        assert names_in(root / "facts") == ["moved.md", "one.md"]
    else:
        store.merge(["one", "two"], "both", "project", "copper kettle", "b", apply=True)
        assert names_in(root / "archive") == ["one.md", "two.md"]
        assert names_in(root / "facts") == ["both.md"]


def test_a_fact_file_far_too_large_is_not_read_and_the_others_are_found(tmp_path):
    root = bed(tmp_path / "s", {"good.md": text("good", "walnut kettle"), "big.md": text("big")})
    os.truncate(root / "facts" / "big.md", 5_000_000)
    reply = Memory(root).recall("walnut")
    assert "good" in reply
    assert "the file has 5000000 bytes, and at most 1048576 characters are read" in reply


def test_a_save_that_could_not_take_the_lock_says_so(tmp_path):
    root = bed(tmp_path / "s", {})
    memory = Memory(root)
    assert memory.save("project", "one", "walnut kettle", "b") == "saved 'one'"
    lock = root / "store.lock"
    lock.touch()
    os.utime(lock, (time.time() + 5, time.time() + 5))  # held, and not stale
    reply = memory.save("project", "two", "copper wire", "b")
    assert reply.startswith(f"saved 'two'\n\nThe lock {lock} stayed taken, so this was written")
    lock.unlink()
    assert memory.save("project", "three", "zebra crossing", "b") == "saved 'three'"


@posix
def test_a_new_log_is_its_owners_alone_and_one_that_is_there_keeps_its_mode(tmp_path, request):
    def mode(p: Path) -> int:
        return p.stat().st_mode & 0o777

    umask = os.umask(0o022)
    request.addfinalizer(lambda: os.umask(umask))
    new, old = tmp_path / "new.jsonl", tmp_path / "old.jsonl"
    LogSegment(new).append({"ts": "a"})
    assert mode(new) == 0o600
    old.write_text('{"ts":"a"}\n', encoding="utf-8")
    old.chmod(0o644)  # platform-checked: `@posix` above is a `skipif` on Windows
    LogSegment(old).append({"ts": "b"})
    LogSegment(old).fold("b", lambda _rows: [{"ts": "a"}])
    assert mode(old) == 0o644


@posix
def test_a_pipe_under_the_name_of_a_side_file_is_waited_for_by_nobody(tmp_path):
    root = bed(tmp_path / "s", {"one.md": text("one")})
    side, ledger = Path(sidecar_path(tmp_path, root)), Path(UsageLedger(tmp_path, root).path)
    for p in (side, ledger):
        p.parent.mkdir(parents=True, exist_ok=True)
        os.mkfifo(p)
    code = (
        "import sys; from bantamkit._generated import queries, queryrows, usage\n"
        "home, root, side = sys.argv[1:]\n"
        "queries.layer_terms(home, root); queryrows.layer_queries(home, root)\n"
        "queries.read_sidecar(side)\n"
        "usage.UsageLedger(home, root).append('one', 'save', '2026-01-01T00:00:00Z')\n"
        "print('done')"
    )
    argv = [sys.executable, "-c", code, str(tmp_path), str(root), str(side)]
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(p for p in sys.path if p)}
    got = subprocess.run(
        argv, check=False, capture_output=True, encoding="utf-8", timeout=30, env=env
    )
    assert got.stdout == "done\n", got.stderr


def test_dream_reads_dates_from_the_file_of_the_fact(tmp_path):
    body = text("alpha", "walnut kettle since yesterday")
    project = bed(tmp_path / "project", {"moved.md": body})
    profile = bed(tmp_path / "profile", {"alpha.md": text("alpha", "walnut kettle")})
    plan = dream(MemoryStore(project), MemoryStore(profile), dry_run=False)
    assert not plan.applied
    assert "was read from" in str(plan.refused[0])
    assert (project / "facts" / "moved.md").read_text(encoding="utf-8") == body


# ------------------------------------------------------------------------------ archives


@pytest.fixture
def repo(tmp_path, monkeypatch):
    monkeypatch.delenv("BANTAMKIT_RETENTION", raising=False)
    (tmp_path / "home" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "repo" / ".shiftwork" / "archive").mkdir(parents=True)
    return tmp_path / "home", tmp_path / "repo"


def pack(root: Path, name: str, body: str) -> None:
    data = gzip.compress(json.dumps({"f": body}).encode())
    (root / ".shiftwork" / "archive" / f"{name}.json.gz").write_bytes(data)


def test_a_job_too_large_to_bundle_stays_where_it_is_and_is_named(repo):
    home, root = repo
    sw = root / ".shiftwork"
    for job, size in (("big", generated.JOB_FILES_MAX_BYTES), ("small", 10)):
        brief, checkpoint = sw / f"briefs-{job}" / "b.md", sw / f"checkpoint-{job}.json"
        brief.parent.mkdir()
        brief.touch()
        os.truncate(brief, size)
        done = {"job": {"goal": job}, "plan": {"units": [{"id": "a", "status": "done"}]}}
        checkpoint.write_text(json.dumps(done), encoding="utf-8")
        for p in (brief, checkpoint):
            os.utime(p, (1_767_225_600, 1_767_225_600))
    report = retention.run_retention(home, [root], "2026-10-16T00:00:00.000Z")
    big = {"path": str(sw / "checkpoint-big.json"), "reason": "too large to archive"}
    assert report["refused"] == [big]
    assert report["archived"] == [str(sw / "archive" / "small.json.gz")]
    assert (sw / "briefs-big" / "b.md").exists()


def test_a_call_indexes_a_bounded_number_of_words_and_names_what_is_left(repo):
    home, root = map(str, repo)
    words = generated.DOC_WORDS_MAX - 1
    for n in "abcd":
        pack(repo[1], n, "needle " + " ".join(f"{n}{i}" for i in range(words)))
    left: list[str] = []
    jobs = {h["job"] for h in generated.search_jobs(root, "needle", home, left)}
    assert jobs == {"a", "b", "c"}
    assert ".shiftwork/archive/d.json.gz" in left
    assert {h["job"] for h in generated.search_jobs(root, "needle", home)} == set("abcd")


def test_damaged_archives_are_named_and_never_hide_the_good_ones(repo):
    home, root = map(str, repo)
    archive = repo[1] / ".shiftwork" / "archive"
    for i in range(70):
        (archive / f"a{i}.json.gz").write_bytes(b"not a gzip file, but long enough")
    pack(repo[1], "z", "needle here")
    left: list[str] = []
    assert len(generated.search_jobs(root, "needle", home, left)) == 1
    assert len(left) == 70
    assert "calling again does not help" in left[0]
    pack(repo[1], "a0", "needle mended")
    assert len(generated.search_jobs(root, "mended", home)) == 1


def test_an_archive_that_becomes_whole_while_it_is_read_is_found_next(repo, monkeypatch):
    home, root = map(str, repo)
    broken = repo[1] / ".shiftwork" / "archive" / "x.json.gz"
    broken.write_bytes(b"not a gzip file, but it says a size\x10\0\0\0")

    # In the library that unpacks it, not in a function of the module: a compiled one calls its own.
    unpack, seen = gzip.GzipFile, []

    def mended(*args, **options):
        if not seen:
            seen.append(args)
            pack(repo[1], "x", "needle here")
        return unpack(*args, **options)

    with monkeypatch.context() as patch:
        patch.setattr(gzip, "GzipFile", mended)
        assert generated.search_jobs(root, "needle", home) == []
    assert seen
    assert len(generated.search_jobs(root, "needle", home)) == 1


def test_an_archive_damaged_after_it_was_indexed_is_named(repo):
    home, root = map(str, repo)
    archive = repo[1] / ".shiftwork" / "archive"
    for name in "abc":
        pack(repo[1], name, "needle here")
    assert len(generated.search_jobs(root, "needle", home)) == 3
    (archive / "a.json.gz").write_bytes(b"broken now, but long enough")
    (archive / "b.json.gz").unlink()
    left: list[str] = []
    assert [h["job"] for h in generated.search_jobs(root, "needle", home, left)] == ["c"]
    assert len(left) == 1
    assert left[0].startswith(".shiftwork/archive/a.json.gz (damaged")


def test_ordinary_archives_are_all_found_by_the_first_call(repo):
    home, root = map(str, repo)
    for i in range(60):
        pack(repo[1], f"j{i}", f"needle number{i}\n" + "ordinary words of a brief\n" * 200)
    left: list[str] = []
    assert len(generated.search_jobs(root, "needle", home, left)) == retention.SEARCH_MAX
    assert left == []
    assert len(generated.search_jobs(root, "number59", home)) == 1


def test_a_save_whose_index_cannot_be_written_says_that_the_fact_is_saved(tmp_path):
    memory = Memory(tmp_path)
    index = tmp_path / "index.md"
    index.mkdir()
    reply = memory.save("project", "kettle", "walnut kettle", "on the stove")
    said = r"saved 'kettle' \(index\.md not written: [^\n;]+; the next save writes it\)"
    assert re.fullmatch(said, reply), reply
    assert "on the stove" in memory.recall("kettle")
    with pytest.raises(OSError):
        memory.store.save("project", "kettle", "walnut kettle", "gone")
    index.rmdir()
    assert memory.save("project", "kettle", "walnut kettle", "on the shelf") == "saved 'kettle'"
    assert "kettle" in index.read_text(encoding="utf-8")
