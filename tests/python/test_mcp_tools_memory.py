"""The compiled memory tools against the hand-written handlers they replaced.

The tools write, so the two sides get a store each, built by the same steps; after every call the
replies, the records and the files of the two must be the same.
"""

import json
import os

import pytest

pytest.importorskip("mcp")

from test_mcp_runner import Bed, answer, outcome  # noqa: E402

from bantamkit import mcpserver  # noqa: E402
from bantamkit.eventlog import EventLog  # noqa: E402
from bantamkit.memory.store import MemoryStore  # noqa: E402

THAI = "ความจำ ของ ทีม 😀 𠜎"


def save(name, description, type="project", body="body", **more):
    return ("memory_save", dict(type=type, name=name, description=description, body=body, **more))


def recall(query=None, **more):
    given = {} if query is None else {"query": query}
    return ("memory_recall", {**given, **more})


def queries(*facts):
    return ("memory_queries", {"facts": list(facts)})


PROMPTS = ["how to deploy", "deploy steps", THAI]

SAVES = [
    save("deploy-command", "how we deploy the service", queries=PROMPTS, keywords=["ship", THAI]),
    save("likes-short", "the user likes short answers", type="user"),
    save("user-outcome", "a user fact with an outcome", type="user", outcome="success"),
    save("no-mock", "do not mock the database", type="feedback", outcome="error"),
    save(
        "board", "the release dashboard url", type="reference", links=["deploy-command", "No Mock"]
    ),
    save("thai-fact", THAI, body=THAI * 3, status="open"),
    save("thai-fact", THAI, status="done"),
    save("Deploy Command", "another one"),
    save("deploy-again", "how we deploy the service"),
    save("bad-type", "x", type="bogus"),
    save("", "an empty name"),
    save("two-lines", "a\nb"),
    save("bad-outcome", "x", outcome="maybe"),
    save("bad-status", "x", status="maybe"),
    save("bad-queries", "a fact with a bad query", queries=[""]),
    save("empty-lists", "a fact with empty lists", links=[], keywords=[], queries=[]),
]

RECALLS = [
    recall("deploy service"),
    recall("deploy-command"),
    recall("no-such-fact"),
    recall("deploy", k=0),
    recall("deploy", k=99),
    recall("deploy", k=2, include_archived=False),
    recall("database release user", include_archived=True),
    recall(THAI),
    recall(""),
    recall("   "),
    recall("deploy", outcome="error"),
    recall("deploy", outcome="nonsense"),
    recall(),
    recall(file="src/app.py"),
    recall("ignored", file="src/app.py", k=1),
    recall(file=""),
]

QUERIES = [
    ("memory_queries", {}),
    ("memory_queries", {"facts": None}),
    queries(),
    queries({"name": "likes-short", "queries": PROMPTS}),
    queries({"name": "no-mock", "queries": []}),
    queries({"name": "likes-short", "queries": PROMPTS, "layer": None}),
    queries({"name": "likes-short", "queries": PROMPTS, "layer": "project"}),
    queries({"name": "likes-short", "queries": PROMPTS, "layer": "nope"}),
    queries({"name": "likes-short", "queries": PROMPTS, "layer": 3}),
    queries({"name": "nobody", "queries": PROMPTS}),
    queries({"name": "nobody", "queries": PROMPTS, "layer": "project"}),
    queries({"name": 5, "queries": PROMPTS}),
    queries({"name": "", "queries": PROMPTS}),
    queries({"name": "likes-short"}),
    queries({}),
    queries({"name": "likes-short", "queries": "a string"}),
    queries({"name": "likes-short", "queries": [1.0]}),
    queries({"name": "likes-short", "queries": None}),
    queries({"name": "likes-short", "queries": {"a": 1}}),
    queries({"name": "likes-short", "queries": [12345678901234567890]}),
    queries({"name": "likes-short", "queries": ["q"] * 50}),
    queries({"name": "likes-short", "queries": PROMPTS}, {"name": "nobody", "queries": []}),
    ("memory_queries", {}),
]

UPKEEP = [
    ("memory_dream", {}),
    ("memory_dream", {"dry_run": True}),
    ("memory_dream", {"dry_run": None}),
    ("memory_compact", {}),
    ("memory_compact", {"reserve": -5}),
    ("memory_compact", {"reserve": 10**20}),
    ("memory_compact", {"reserve": 500}),
    recall("deploy service", include_archived=True),
    recall("deploy-command", include_archived=True),
    ("memory_dream", {"dry_run": False}),
    ("memory_dream", {"dry_run": False}),
]

FILL = [
    save(f"filler-{word}", " ".join(f"{word}{i}" for i in range(16)))
    for word in ("amber", "birch", "cedar", "delta", "ember", "fjord", "grove", "heron", "iris")
]


class Pair:
    def __init__(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path / "home"))
        monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
        self.roots = [tmp_path / "a", tmp_path / "b"]
        self.old, self.new = (Bed(root) for root in self.roots)
        self.seen = set()
        self.calls = 0
        # The ledger counts whole seconds: a second that ends between the two sides would give
        # them other weights, so both read the number of the call.
        for bed in (self.old, self.new):
            bed.memory.store._now = self.now

    def now(self):
        minutes, seconds = divmod(self.calls, 60)
        return f"2026-01-02T00:{minutes:02}:{seconds:02}Z"

    def layer(self, label, facts):
        """A second store on both sides, read-only for a save."""
        for bed, root in zip((self.old, self.new), self.roots, strict=True):
            store = MemoryStore(root / label.replace(":", "-"), 1000)
            for name, description in facts:
                store.save("project", name, description, "body of " + name)
            bed.memory._layers.append((label, store, False))

    def files(self, root):
        found = {}
        for path in sorted(root.rglob("*")):
            if path.is_file() and path.suffix != ".jsonl" and os.access(path, os.R_OK):
                found[str(path.relative_to(root))] = path.read_bytes().replace(
                    str(root).encode(), b"<root>"
                )
        return found

    def call(self, name, arguments):
        given = json.dumps(arguments)
        self.calls += 1
        a, b = (str(root) for root in self.roots)
        old = outcome(self.old.old, name, arguments).replace(a, "<root>")
        new = outcome(self.new.new, name, arguments).replace(b, "<root>")
        assert new == old, (name, arguments)
        assert json.dumps(arguments) == given, "the arguments were changed"
        assert self.new.records("new") == self.old.records("old"), (name, arguments)
        assert self.files(self.roots[1]) == self.files(self.roots[0]), (name, arguments)
        for line in self.new.records("new")[-1:]:
            record = json.loads(line)
            self.seen.add((record["tool"], record["outcome"]))
        return new


@pytest.mark.parametrize("degraded", [False, True])
def test_the_answers_the_records_and_the_files_are_those_of_the_present_handlers(
    tmp_path, monkeypatch, degraded
):
    if degraded:
        monkeypatch.setattr(mcpserver, "degraded_notice", lambda conditions: "NOTICE ไทย")
    pair = Pair(tmp_path, monkeypatch)
    calls = [recall("anything"), *SAVES, *RECALLS, *QUERIES]
    calls += [*FILL, *UPKEEP, ("memory_queries", {})]
    for name, arguments in calls:
        reply = pair.call(name, arguments)
        if not reply.startswith("raised: "):
            assert ("NOTICE" in reply) == degraded, (name, arguments)
    assert len(pair.new.records("new")) == len(calls)
    assert {
        ("memory_save", "saved"),
        ("memory_save", "duplicate"),
        ("memory_save", "refused-validation"),
        ("memory_save", "refused-budget"),
        ("memory_recall", "raised"),
        ("memory_queries", "written"),
        ("memory_queries", "error"),
        ("memory_compact", "archived"),
        ("memory_compact", "nothing-archived"),
    } <= pair.seen


def test_the_other_layers(tmp_path, monkeypatch):
    """A profile layer that dream consolidates, and a read-only grant."""
    pair = Pair(tmp_path, monkeypatch)
    pair.layer("extra:team", [("team-rule", "the team rule about reviews")])
    pair.layer(
        "profile", [("likes-short", "short answers please"), ("only-there", "a profile fact")]
    )
    calls = [
        *SAVES[:2],
        SAVES[3],
        save("team-rule", "the team rule about reviews"),
        recall("team rule reviews"),
        recall("team-rule"),
        recall("only-there", include_archived=True),
        ("memory_queries", {}),
        queries({"name": "team-rule", "queries": PROMPTS}),
        queries({"name": "only-there", "queries": PROMPTS, "layer": "profile"}),
        ("memory_compact", {"reserve": 400}),
        ("memory_dream", {}),
        ("memory_dream", {"dry_run": False}),
        ("memory_dream", {"dry_run": False}),
        recall("short answers"),
    ]
    for name, arguments in calls:
        pair.call(name, arguments)
    assert len({o for tool, o in pair.seen if tool == "memory_dream"}) >= 2


@pytest.mark.skipif(
    os.name == "nt" or (hasattr(os, "geteuid") and os.geteuid() == 0),
    reason="a mode bit does not stop this process from reading",
)
@pytest.mark.parametrize("what", ["facts", "one fact", "not utf-8", "index"])
def test_an_unreadable_store(tmp_path, monkeypatch, what):
    pair = Pair(tmp_path, monkeypatch)
    for name, arguments in SAVES[:3]:
        pair.call(name, arguments)
    closed = []
    for bed in (pair.old, pair.new):
        root = bed.memory.store.root
        fact = next(root.rglob("deploy-command.md"))
        if what == "not utf-8":
            fact.write_bytes(b"\xff\xfe")
        else:
            closed.append(
                {"facts": fact.parent, "one fact": fact, "index": root / "index.md"}[what]
            )
    modes = [path.stat().st_mode for path in closed]
    try:
        for path in closed:
            path.chmod(0)
        for name, arguments in [
            recall("deploy service"),
            recall("deploy-command"),
            save("after", "saved after the store broke"),
            ("memory_queries", {}),
            queries({"name": "no-mock", "queries": PROMPTS}),
            ("memory_compact", {}),
            ("memory_dream", {}),
        ]:
            pair.call(name, arguments)
    finally:
        for path, mode in zip(closed, modes, strict=True):
            path.chmod(mode)


def test_the_index_is_counted_only_when_the_log_is_on(tmp_path, monkeypatch):
    bed = Pair(tmp_path, monkeypatch).new
    counted = []
    core = bed.memory._core
    count = core.indexAccounting
    monkeypatch.setattr(core, "indexAccounting", lambda: counted.append(1) or count())
    name, arguments = SAVES[0]
    answer(name, arguments, bed.make_host(EventLog(None)))
    assert counted == []
    answer(name, arguments, bed.host)
    assert counted == [1]
