"""The job, state and document tools of the compiled runner (`mcp/tools/jobtools.ts`,
`statetools.ts`), run in the bed of `test_mcp_runner.py`."""

import gzip
import json

import pytest

pytest.importorskip("mcp")

from test_mcp_runner import Bed  # noqa: E402

from bantamkit import _mcp_runner, docmanifest, docread, workflowtools  # noqa: E402
from bantamkit._generated import docread as generated_docread  # noqa: E402
from bantamkit.contract import (  # noqa: E402
    bantamkit_read_unknown_part,
    document_error,
    document_offset_past_end,
)

STATE = ".workflow/jobs/j1.json"
SAID = "; correct that, then call again"
JOB = {"job": {"id": "j1", "goal": "g"}, "units": [{"id": "A", "title": "a"}]}


def _measure(_config, call, *_):
    facts = {"freeDiskBytes": 1e12, "freeMemoryBytes": 1e11, "idleCpuPercent": 90}
    return {"facts": {"now": call["now"], **facts}, "missing": []}


@pytest.fixture
def bed(tmp_path, monkeypatch):
    repo = tmp_path / "repo"
    repo.mkdir()
    monkeypatch.chdir(repo)
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setattr(workflowtools, "measure", _measure)
    return Bed(tmp_path)


def records(bed):
    return [json.loads(line) for line in bed.records("new")]


def test_one_job_from_draft_to_done(bed):
    calls = [
        ("workflow_draft", JOB, "draft"),
        ("workflow_draft", {**JOB, "write": True}, "written"),
        ("workflow_plan", {"state": STATE}, "plan"),
        ("workflow_next", {"state": STATE, "max": 1.0}, "started"),  # 1.0 is 1
        ("workflow_status", {"state": STATE}, "status"),
        (
            "workflow_complete",
            {
                "state": STATE,
                "unit": "A",
                "verdict": "done",
                "handoff": {"notes": "done"},
                "usage": {"model": "m", "basis": "actual", "tokens": 5.0},
            },
            "recorded",
        ),
        ("workflow_change", {"state": STATE, "op": "close"}, "error"),  # A owes its feedback
        (
            "workflow_change",
            {"state": STATE, "op": "feedback", "args": {"unit": "A", "lessons": [], "nothing": []}},
            "changed",
        ),
        ("workflow_change", {"state": STATE, "op": "close"}, "changed"),
        ("workflow_next", {"state": STATE}, "done"),
    ]
    for name, arguments, result in calls:
        given = json.dumps(arguments)
        answer = bed.new(name, arguments)
        assert answer["result"] == result, (name, answer)
        assert json.dumps(arguments) == given, "the arguments were changed"
    assert [(r["tool"], r["outcome"], r["detail"]) for r in records(bed)] == [
        (name, result, {}) for name, _, result in calls
    ]


def test_a_late_report_and_a_link_out_of_the_project_are_refused(bed, tmp_path):
    bed.new("workflow_draft", {**JOB, "write": True})
    for _ in range(2):
        started = bed.new("workflow_next", {"state": STATE})
        args = {"unit": "A", "reason": "silent"}
        bed.new("workflow_change", {"state": STATE, "op": "release", "args": args})
    started = bed.new("workflow_next", {"state": STATE})
    assert "\nRun: 3\n" in started["briefs"][0]["text"]
    usage = {"model": "m", "basis": "unknown"}
    report = {"unit": "A", "verdict": "done", "handoff": {"notes": "n"}, "usage": usage}
    for run in (1, 2):
        late = bed.new("workflow_complete", {"state": STATE, "run": run, **report})
        said = f'it is of run {run}, but run 3 of "A" is going on; drop the late handoff'
        assert late["reason"].endswith(said)
    other = tmp_path / "other"
    other.mkdir()
    (other / ".workflow").symlink_to(tmp_path / "repo" / ".workflow")
    linked = {"state": str(other / STATE), "run": 3, **report}
    assert " leads out of the project, to " in bed.new("workflow_complete", linked)["reason"]
    recorded = bed.new("workflow_complete", {"state": STATE, "run": 3, **report})
    assert recorded["result"] == "recorded"


def test_a_search_is_joined_with_the_finished_jobs(bed, tmp_path, monkeypatch):
    monkeypatch.delenv("BANTAMKIT_INDEX_DIR", raising=False)
    for project, job in (("repo", "ours"), ("other", "theirs")):
        archive = tmp_path / project / ".shiftwork" / "archive" / f"{job}.json.gz"
        archive.parent.mkdir(parents=True)
        archive.write_bytes(gzip.compress(json.dumps({"brief.md": "one\na word\n"}).encode()))
    home = tmp_path / "home" / ".bantamkit"
    bed.new("workflow_draft", {**JOB, "write": True})
    ours = [{"job": "ours", "file": "brief.md", "line": 2}]
    assert bed.new("workflow_status", {"search": "word"})["matches"] == ours
    assert bed.new("workflow_status", {"state": STATE, "search": "word"})["matches"] == ours
    there = bed.new("workflow_status", {"repo": str(tmp_path / "other"), "search": "word"})
    assert there["matches"] == [{**ours[0], "job": "theirs"}]
    assert bed.new("workflow_status", {"search": "nowhere"})["matches"] == []
    assert len(list(home.rglob("shiftwork-*"))) == 2, "an index per project, in this HOME"
    assert "matches" not in bed.new("workflow_status", {"state": STATE})


def test_a_number_reaches_the_tool_as_javascript_reads_it(bed, monkeypatch):
    given = []

    def change(arguments, *_):
        given.append(json.dumps(dict(arguments["args"])))
        return {"result": "changed"}

    monkeypatch.setattr(workflowtools, "workflow_change", change)
    bed.new("workflow_change", {"state": STATE, "op": "update", "args": {"n": 5.0, "m": 1.5}})
    assert given == ['{"n": 5, "m": 1.5}']


def test_the_old_checkpoint_is_checked_by_its_old_schema(bed, tmp_path):
    (tmp_path / "repo" / "cp.json").write_text("{}", encoding="utf-8")
    answer = bed.new("workflow_draft", {"from": "cp.json"})
    assert answer["result"] == "error"
    assert "required property" in answer["reason"], answer


@pytest.mark.parametrize(
    ("name", "arguments", "begins"),
    [
        ("workflow_draft", {"job": {"id": "j"}}, "job: 'goal' is a required property"),
        ("workflow_plan", {"state": 5.0}, "state: 5 is not of type 'string'"),
        ("workflow_next", {"state": "s", "units": ["A", 1]}, "units.1: 1 is not of type"),
        (
            "workflow_complete",
            {"state": "s", "unit": "A", "verdict": "no", "handoff": {"notes": "n"}, "usage": {}},
            "verdict: 'no'",
        ),
        ("workflow_status", {"search": [float("inf")]}, "search: [inf] is not of type"),
    ],
)
def test_the_arguments_are_refused(bed, name, arguments, begins):
    answer = bed.new(name, arguments)
    assert answer["result"] == "error"
    assert answer["reason"].startswith(begins), answer
    assert answer["reason"].endswith(SAID)
    assert [r["outcome"] for r in records(bed)] == ["error"]


@pytest.mark.parametrize("pad", ["", "x"])
def test_a_long_reason_is_cut_at_400_utf16_units(bed, pad):
    """One of the two cuts falls inside a surrogate pair, and takes the half that is left."""
    said = bed.new("workflow_plan", {"state": [pad + "\U0001f600" * 300]})["reason"]
    head = said.removesuffix("..." + SAID)
    assert head != said
    assert len(head.encode("utf-16-le")) // 2 in (399, 400)
    assert head.endswith("\U0001f600")


@pytest.mark.parametrize(
    ("name", "arguments"),
    [
        ("workflow_plan", {"state": "gone.json"}),
        ("workflow_next", {"state": "gone.json"}),
        ("workflow_status", {"state": "gone.json"}),
        ("workflow_change", {"state": "gone.json", "op": "close"}),
        ("workflow_draft", {}),
    ],
)
def test_the_refusals_of_the_tools(bed, name, arguments):
    answer = bed.new(name, arguments)
    assert answer == workflowtools.run_workflow_tool(name, arguments)
    assert answer["result"] == "error" and answer["reason"]
    assert [r["outcome"] for r in records(bed)] == ["error"]


@pytest.mark.parametrize("old", sorted(workflowtools.RENAMED_TOOLS))
def test_an_old_name_says_the_new_one_and_writes_nothing(bed, tmp_path, old):
    bed.degrade()
    answer = bed.new(old, {"anything": 1})
    assert answer["result"] == "error"
    assert answer["reason"].startswith(f"{old} is now {workflowtools.RENAMED_TOOLS[old]};")
    assert list(answer)[-1] == "bantamkit_degraded"
    assert records(bed)[0]["outcome"] == "error"
    assert not (tmp_path / "repo" / ".workflow").exists()


def test_the_identity_and_its_record(bed):
    assert bed.new("build_identity", {}) == bed.old("build_identity", {})
    old, new = bed.records("old"), bed.records("new")
    assert old == new and len(new) == 1
    bed.host["identity"] = lambda: _mcp_runner._tagged({"unavailable": ["a", "b"]})
    bed.new("build_identity", {})
    assert (records(bed)[-1]["outcome"], records(bed)[-1]["detail"]) == (
        "partial",
        {"unavailable": 2},
    )


def test_the_status_report_has_no_record_and_no_notice(bed):
    bed.degrade()
    bed.host["status"] = lambda detail: f"report {detail}"
    assert bed.new("bantamkit_status", {}) == "report False"
    assert bed.new("bantamkit_status", {"detail": True}) == "report True"
    assert bed.records("new") == []


@pytest.fixture
def parses(bed, monkeypatch):
    """The tool calls that read a document anew, by the first thing `extract` asks of one: compiled
    code calls `extract` itself directly, and past anything put in its place."""
    seen, stats = [], []
    stat, new = generated_docread.doc_stat_path, bed.new

    def counted(path):
        stats.append(path)
        return stat(path)

    def call(*args):
        stats.clear()
        answer = new(*args)
        seen.extend(stats[:1])
        return answer

    monkeypatch.setattr(generated_docread, "doc_stat_path", counted)
    monkeypatch.setattr(bed, "new", call)
    return seen


def manifest(path):
    return docmanifest.render_manifest([(path, docread.extract(path))])


def test_a_document_is_parsed_once_until_it_changes(bed, parses, tmp_path):
    path = str(tmp_path / "repo" / "doc.txt")
    (tmp_path / "repo" / "doc.txt").write_text("one\ntwo\n", encoding="utf-8")
    assert bed.new("bantamkit_read", {"path": path}) == manifest(path)
    page = bed.new("bantamkit_read", {"path": path, "part": "0", "offset": 1, "limit": 999})
    assert "two" in page and "one" not in page
    assert len(parses) == 1
    (tmp_path / "repo" / "doc.txt").write_text("three\nfour\nfive\n", encoding="utf-8")
    assert bed.new("bantamkit_read", {"path": path}) == manifest(path)
    assert len(parses) == 2
    assert [(r["outcome"], r["detail"]["rows"]) for r in records(bed)] == [
        ("manifest", 2),
        ("page", 1),
        ("manifest", 3),
    ]
    part = docread.extract(path).parts[0].name
    past = bed.new("bantamkit_read", {"path": path, "part": "0", "offset": 9})
    assert past == document_offset_past_end(part, 9, 3)
    unknown = bed.new("bantamkit_read", {"path": path, "part": "zz"})
    assert unknown == bantamkit_read_unknown_part("zz", path, [part])
    assert [r["outcome"] for r in records(bed)][-2:] == ["refused-offset", "refused-unknown-part"]
    assert len(parses) == 2


@pytest.mark.parametrize("name", ["gone.txt", ".", "a\x00b", "bytes.bin"])
def test_a_document_that_cannot_be_read(bed, parses, tmp_path, name):
    (tmp_path / "repo" / "bytes.bin").write_bytes(b"\x00\x01\x02" * 100)
    with pytest.raises((docread.DocumentReadError, OSError)) as refused:
        docread.extract(name)
    said = document_error(refused.value).replace("\0", " ")
    for _ in range(2):
        assert bed.new("bantamkit_read", {"path": name}) == said
    assert len(parses) == 2, "a refusal was cached"
    assert [r["outcome"] for r in records(bed)] == ["refused-unreadable"] * 2
