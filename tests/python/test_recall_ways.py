"""The three ways a `memory_recall` request takes, and how each gets out of trouble: a query that
is exactly a fact's name opens that fact and scores nothing; any other query is scored; `file`
reads the touch graph and scores nothing. The caller picks the way, nothing guesses it.

Mirrored by runtime-ts/test/recall-ways.test.mjs.

WHICH WAY RAN IS COUNTED AT THE FILE SYSTEM, not on the product's methods, so it counts the same
on a compiled build: a scoring walk reads the saved-queries file of every layer it scores (the bed
gives each layer one, without an entry), the graph way reads the graph file, and a fact is opened
by its path.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys

import pytest

from bantamkit.memory import Memory
from bantamkit.memory import queries as Q
from bantamkit.memory.store import MemoryValidationError
from bantamkit.touch import recallfile as rf

# ---------------------------------------------------------------------------------- the counter

_opened: list[str] | None = None


def _hook(event, args):
    if _opened is not None and event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
        _opened.append(os.fsdecode(args[0]).replace(os.sep, "/"))


sys.addaudithook(_hook)  # an audit hook cannot be removed: it records only while `counted` runs


def counted(run):
    """`(answer, (layers scored, graph file asked for, fact files opened))`."""
    global _opened
    _opened = []
    try:
        answer = run()
    finally:
        seen, _opened = _opened, None
    scored = {p for p in seen if re.search(r"/\.bantamkit/queries/[0-9a-f]{16}\.json$", p)}
    facts = {m[1] for p in seen if (m := re.search(r"/(?:facts|archive|native)/([^/]+)\.md$", p))}
    return answer, (len(scored), any("/.bantamkit/graph/" in p for p in seen), sorted(facts))


# -------------------------------------------------------------------------------------- the bed


def fact_text(name, description, body):
    return (
        f"---\nname: {name}\ndescription: {description}\ntype: project\ncreated: '2026-08-01'\n"
        f"last_recalled: null\nlinks: []\nkeywords: [k-{name}]\n---\n\n{body}\n"
    )


def put(directory, name, description, body):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / f"{name}.md").write_text(fact_text(name, description, body), encoding="utf-8")


def replace(file, text):
    """An outside writer that replaces the file as an editor does: a new file renamed over it."""
    new = file.with_name(file.name + ".new")
    new.write_text(text, encoding="utf-8")
    os.replace(new, file)


def in_place(file, text):
    file.write_text(text, encoding="utf-8")


def git(top, *args):
    subprocess.run(
        [
            "git",
            "-c",
            "user.email=t@t",
            "-c",
            "user.name=t",
            "-c",
            "commit.gpgsign=false",
            "-C",
            str(top),
            *args,
        ],
        check=True,
        capture_output=True,
        env={**os.environ, "GIT_CONFIG_NOSYSTEM": "1"},
    )


class Bed:
    """A git project with three layers (project, profile, native), an archived fact, own HOME."""

    def __init__(self, tmp, monkeypatch):
        self.tmp = tmp
        self.home, self.top, self.index, self.native = (
            tmp / "home",
            tmp / "repo",
            tmp / "index",
            tmp / "native",
        )
        (self.top / "src" / "app").mkdir(parents=True)
        (self.top / "src" / "app" / "main.ts").write_text("x\n", encoding="utf-8")
        git(self.top, "init", "-q")
        git(self.top, "add", "src")
        git(self.top, "commit", "-qm", "the first commit")
        store = self.top / ".bantamkit" / "memory"
        self.facts = store / "facts"
        self.profile_facts = self.home / ".bantamkit" / "memory" / "facts"
        put(self.facts, "deploy-command", "how we deploy to prod", "make ship-prod")
        put(
            self.facts, "release-notes", "about src/app/main.ts and the release", "write them first"
        )
        put(self.facts, "shared-name", "the project copy", "from the project")
        put(store / "archive", "old-runbook", "the runbook we retired", "turn it off")
        put(self.profile_facts, "shared-name", "the profile copy", "from the profile")
        put(self.profile_facts, "editor-habit", "tabs over spaces", "always tabs")
        put(self.native, "native-hint", "a hint the host kept", "from the host")
        monkeypatch.setenv("HOME", str(self.home))
        monkeypatch.setenv("USERPROFILE", str(self.home))
        monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(self.index))
        monkeypatch.chdir(self.top)
        self.mem = self.bind()
        roots = (store, self.profile_facts.parent, self.native)
        self.sidecars = [Q.sidecar_path(self.home, root) for root in roots]
        self.sidecars[0].parent.mkdir(parents=True, exist_ok=True)
        for file in self.sidecars:
            file.write_text("{}", encoding="utf-8")
        ask(self.mem, "warm the indexes")

    def bind(self):
        return Memory.layered(self.top, native=self.native)


@pytest.fixture
def make_bed(tmp_path, monkeypatch):
    made = []

    def make():
        tmp = tmp_path.resolve() / f"bed{len(made)}"
        made.append(tmp)
        return Bed(tmp, monkeypatch)

    return make


@pytest.fixture
def bed(make_bed):
    return make_bed()


def ask(mem, query, archived=False):
    """`recall_outcome` as the hook asks it: nothing is stamped, so no call changes a later one."""
    return mem.recall_outcome(query, None, 0.0, stamp=False, include_archived=archived)


DEPLOY = "[project] [deploy-command] (project) how we deploy to prod\nmake ship-prod"
NOTES = (
    "[project] [release-notes] (project) about src/app/main.ts and the release\nwrite them first"
)
SHARED = "[project] [shared-name] (project) the project copy\nfrom the project"
HABIT = "[profile] [editor-habit] (project) tabs over spaces\nalways tabs"
HINT = "[native] [native-hint] (project) a hint the host kept\nfrom the host"
RUNBOOK = "[project] [archived] [old-runbook] (project) the runbook we retired\nturn it off"
NOTHING = "no memories matched. Try different words, or proceed without."


def missed(name, rest):
    return f"no fact named '{name}' in any layer bound here; matching by words instead:\n\n{rest}"


def file_reply(reply):
    """The history line and the facts under it, without the line's commit hash."""
    return re.sub(r"last commit [0-9a-f]{7}", "last commit *", reply, count=1)


LINKED = f"[file] main.ts — last touched never; last commit * the first commit\n\n{NOTES}"
UNLINKED = (
    "[file] main.ts — last touched never; last commit * the first commit\n\n"
    "No memory is linked to main.ts."
)

# ----------------------------------------------------------------------- which way a request takes


def test_a_name_opens_its_own_fact_and_scores_nothing(bed):
    out, seen = counted(lambda: ask(bed.mem, "deploy-command"))
    assert (out.reply, out.lookup, out.reached) == (DEPLOY, "hit", 1)
    assert seen == (0, False, ["deploy-command"])


def test_a_query_is_scored_in_every_layer_and_reads_no_graph(bed):
    out, seen = counted(lambda: ask(bed.mem, "deploy prod"))
    assert (out.reply, out.lookup, out.reached) == (DEPLOY, None, 3)
    assert seen == (3, False, ["deploy-command"])


@pytest.mark.parametrize("query", [None, "deploy prod", "deploy-command"])
def test_file_reads_the_graph_and_scores_nothing_whatever_query_comes_with_it(bed, query):
    out, seen = counted(lambda: bed.mem.recall_file("app/main.ts", None, query))
    ignored = "" if query is None else "\n(query ignored: file was given)"
    assert file_reply(out.reply) == LINKED.replace("commit\n\n", f"commit{ignored}\n\n")
    assert seen == (0, True, ["release-notes"])


def test_the_usage_ledger_is_told_a_named_fact_was_read_a_scored_one_hit_and_nothing_of_a_file(bed):
    def ledger():
        return [
            (row["fact"], row["kind"])
            for file in (bed.home / ".bantamkit" / "usage").glob("*.jsonl")
            for row in map(json.loads, file.read_text(encoding="utf-8").splitlines())
        ]

    bed.mem.recall_file("app/main.ts")
    assert ledger() == []
    bed.mem.recall("deploy-command")
    bed.mem.recall("deploy prod")
    assert ledger() == [("deploy-command", "body_read"), ("deploy-command", "recall_hit")]


# ----------------------------------------------------------------------------------- the way out


def damage(directory):
    """Every file under the index directory, overwritten with bytes no layout reads."""
    files = [p for p in directory.rglob("*") if p.is_file()]
    assert files, "there was no index to damage"
    for file in files:
        file.write_text('{"not": an index', encoding="utf-8")


@pytest.mark.parametrize(
    "spoil", [lambda b: damage(b.index), lambda b: shutil.rmtree(b.index)], ids=["damaged", "none"]
)
@pytest.mark.parametrize(
    ("query", "reply"),
    [
        ("deploy-command", DEPLOY),
        ("editor-habit", HABIT),
        ("deploy prod", DEPLOY),
        ("zzz", NOTHING),
    ],
)
def test_with_a_damaged_index_or_none_a_name_and_a_query_answer_as_before(bed, spoil, query, reply):
    spoil(bed)
    assert ask(bed.bind(), query).reply == reply


def test_a_damaged_index_under_file_links_the_facts_of_the_files(bed):
    assert file_reply(bed.mem.recall_file("main.ts").reply) == LINKED
    damage(bed.index)
    assert file_reply(bed.bind().recall_file("main.ts").reply) == LINKED


def test_no_index_under_file_links_the_facts_of_the_files(bed):
    shutil.rmtree(bed.index)
    assert file_reply(bed.bind().recall_file("main.ts").reply) == LINKED


def test_a_damaged_graph_is_built_again_and_one_that_cannot_be_written_links_nothing(bed):
    graphs = bed.home / ".bantamkit" / "graph"
    assert file_reply(bed.mem.recall_file("main.ts").reply) == LINKED
    for file in graphs.iterdir():
        file.write_text("not a graph", encoding="utf-8")
    assert file_reply(bed.bind().recall_file("main.ts").reply) == LINKED
    shutil.rmtree(graphs)
    graphs.write_text("a file where the directory goes", encoding="utf-8")
    assert file_reply(bed.bind().recall_file("main.ts").reply) == UNLINKED


def test_file_outside_a_repository_says_so_and_scores_nothing(bed, monkeypatch):
    monkeypatch.chdir(bed.tmp)
    out, seen = counted(lambda: bed.mem.recall_file("main.ts"))
    assert out.reply == rf.FILE_NOT_IN_REPO
    assert seen == (0, False, [])


# platform-checked: root reads through any mode, and Windows has none; both are left out.
sealed = pytest.mark.skipif(
    sys.platform == "win32" or getattr(os, "getuid", lambda: 1)() == 0,
    reason="modes stop nobody here",
)


# platform-checked: `sealed` leaves out Windows and root
@sealed
def test_a_name_whose_only_holder_is_an_unreadable_layer_is_a_miss_then_words(bed):
    os.chmod(bed.profile_facts, 0o000)
    try:
        out = ask(bed.bind(), "editor-habit")
        assert (out.lookup, out.unreadable) == ("miss", 1)
        assert out.reply == missed("editor-habit", ask(bed.bind(), "editor habit").reply)
        assert ask(bed.bind(), "deploy-command").reply == DEPLOY, (
            "a layer above it still answers by name"
        )
    finally:
        os.chmod(bed.profile_facts, 0o700)


# platform-checked: `sealed` leaves out Windows and root
@sealed
def test_an_unreadable_project_layer_fails_a_name_and_a_query_and_links_nothing_under_file(bed):
    assert file_reply(bed.mem.recall_file("main.ts").reply) == LINKED
    os.chmod(bed.facts, 0o000)
    try:
        with pytest.raises(MemoryValidationError):
            bed.bind()  # a memory is not even bound
        for query in ("deploy-command", "deploy prod"):  # one bound before the layer closed
            with pytest.raises(MemoryValidationError):
                ask(bed.mem, query)
        assert file_reply(bed.mem.recall_file("main.ts").reply) == UNLINKED
    finally:
        os.chmod(bed.facts, 0o700)


# ------------------------------------------------------------------------------------ near misses


@pytest.mark.parametrize(
    ("query", "lookup", "reply"),
    [
        ("Deploy-Command", None, DEPLOY),
        ("deploy -command", None, DEPLOY),
        ("deploy command", None, DEPLOY),
        ("deploy-comm", "miss", missed("deploy-comm", DEPLOY)),
        ("deploy-command release-notes", None, f"{DEPLOY}\n\n{NOTES}"),
    ],
)
def test_only_the_whole_query_is_exact_anything_near_a_name_is_scored(bed, query, lookup, reply):
    out, seen = counted(lambda: ask(bed.mem, query))
    assert (out.reply, out.lookup) == (reply, lookup)
    assert seen[0] == 3


def test_blanks_around_a_name_are_not_part_of_it(bed):
    assert ask(bed.mem, " deploy-command\n").lookup == "hit"


# ----------------------------------------------------------------------------------------- layers


def test_by_name_the_first_layer_that_holds_it_a_native_fact_too_never_an_archived_one(bed):
    shared, first = counted(lambda: ask(bed.mem, "shared-name"))
    assert (shared.reply, shared.reached, first[0]) == (SHARED, 1, 0)
    hint, third = counted(lambda: ask(bed.mem, "native-hint"))
    assert (hint.reply, hint.reached, hint.lookup, third[0]) == (HINT, 3, "hit", 0)
    gone, scored = counted(lambda: ask(bed.mem, "old-runbook"))
    assert (gone.reply, gone.lookup, scored[0]) == (missed("old-runbook", NOTHING), "miss", 3)
    assert ask(bed.mem, "old-runbook", True).reply == missed("old-runbook", RUNBOOK)


# ------------------------------------------------------------------- an edit between two requests


@pytest.mark.parametrize("write", [replace, in_place])
def test_a_fact_edited_between_two_requests_by_name_is_read_as_it_is_now(bed, write):
    file = bed.facts / "deploy-command.md"
    assert ask(bed.mem, "deploy-command").reply == DEPLOY
    write(file, fact_text("deploy-command", "how we deploy to prod", "make ship-it-now"))
    assert ask(bed.mem, "deploy-command").reply == DEPLOY.replace(
        "make ship-prod", "make ship-it-now"
    )
    write(file, fact_text("rollout-command", "how we deploy to prod", "renamed"))
    assert ask(bed.mem, "deploy-command").lookup == "miss"


def test_saved_queries_that_appear_change_and_go_between_two_queries_count_at_once(bed):
    file, asked = bed.sidecars[0], (["where is the quokka"], "")
    file.unlink()
    assert ask(bed.mem, "quokka").reply == NOTHING
    Q.write_entries(file, {"deploy-command": asked})
    assert ask(bed.mem, "quokka").reply == DEPLOY
    Q.write_entries(file, {"deploy-command": None, "release-notes": asked})
    assert ask(bed.mem, "quokka").reply == NOTES
    file.unlink()
    assert ask(bed.mem, "quokka").reply == NOTHING


def test_a_fact_replaced_then_one_added_between_two_queries_is_scored_as_it_is_now(bed):
    assert ask(bed.mem, "quokka").reply == NOTHING
    replace(
        bed.facts / "deploy-command.md",
        fact_text("deploy-command", "the quokka deploy", "make ship-prod"),
    )
    changed = "[project] [deploy-command] (project) the quokka deploy\nmake ship-prod"
    assert ask(bed.mem, "quokka").reply == changed
    put(bed.facts, "quokka-care", "feeding a quokka", "leaves")
    assert (
        ask(bed.mem, "quokka").reply
        == f"[project] [quokka-care] (project) feeding a quokka\nleaves\n\n{changed}"
    )


def test_a_fact_replaced_between_two_requests_by_file_is_linked_as_it_is_now(bed):
    file = bed.facts / "release-notes.md"
    assert file_reply(bed.mem.recall_file("main.ts").reply) == LINKED
    replace(file, fact_text("release-notes", "about the release", "write them first"))
    assert file_reply(bed.mem.recall_file("main.ts").reply) == UNLINKED
    replace(file, fact_text("release-notes", "about src/app/main.ts, again", "write them last"))
    assert file_reply(bed.mem.recall_file("main.ts").reply) == LINKED.replace(
        "about src/app/main.ts and the release\nwrite them first",
        "about src/app/main.ts, again\nwrite them last",
    )
