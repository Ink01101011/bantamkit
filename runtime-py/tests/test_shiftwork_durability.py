"""#351 (J101-1): the shift-work checkpoint's write and lock durability, one test per item.

Each test names the mutation that turns it red. The cross-runtime half is `--suite shiftwork` /
`--suite shiftwork-draft` (`j101/...` specs in `tools/conformance/lib/shiftwork_j93.mjs`); these
hold the Python surface (`bantamkit.shiftwork`) on its own. Every test works in `tmp_path`.
"""

from __future__ import annotations

import json
from pathlib import Path

from bantamkit import shiftwork as ops

JOB = {"id": "job-x", "goal": "ship", "done_definition": "shipped", "constraints": ["c"]}
REPO = {"branch": "b", "head_sha": "abc1234", "dirty": False}
TICKET = {
    "id": "a",
    "title": "do a",
    "role": "implementer",
    "verify": "v-a",
    "data_shape": "a.json",
    "brief": "Build a.",
}


def _unit(unit_id: str) -> dict:
    return {
        "id": unit_id,
        "title": unit_id,
        "brief_path": f"briefs/{unit_id}.md",
        "status": "todo",
        "role": "implementer",
        "depends_on": [],
        "verify": "true",
    }


def _checkpoint(path: Path, ids=("A",)) -> Path:
    doc = {
        "version": 1,
        "job": {"id": "j", "goal": "g", "done_definition": "d", "constraints": []},
        "plan": {"cursor": ids[0], "units": [_unit(i) for i in ids]},
        "state": {
            "repo": {"branch": "b", "head_sha": "abc1234", "dirty": False},
            "artifacts": [],
            "external": [],
        },
        "handoff": {"next_action": "n", "open_questions": [], "do_not": []},
        "history": [],
    }
    path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    return path


def _out(path, unit="A"):
    return ops.clock_out(str(path), unit, "done", {}, {"unit": unit, "outcome": "x"})


# ------------------------------------------------------------------------------------ item 7


def test_351_item7_working_directory_checkpoint_is_refused_before_any_lock(tmp_path, monkeypatch):
    """'' and '.' name the working directory: clock_out locked `<cwd>.lock` in the PARENT before
    the read refused it, so a lock held there made it wait and answer `locked`. Mutation: drop
    `workingDirectoryRefusal` (shiftwork.ts) and every clock_out below answers `checkpoint locked
    by another clock-out`; drop the draft's `.` check and the draft does too."""
    work = tmp_path / "work"
    work.mkdir()
    lock = tmp_path / "work.lock"
    lock.write_text("1\n", encoding="utf-8")  # pid 1: alive, so never stale
    monkeypatch.chdir(work)
    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    for cp in ("", ".", "./"):
        for answer in (_out(cp), ops.status(cp), ops.plan_batches(cp), ops.clock_in(cp)):
            assert answer["result"] == "error", (cp, answer)
            assert answer["reason"].startswith("checkpoint unreadable: "), (cp, answer)
    for cp in (".", "./"):
        drafted = ops.draft(JOB, [TICKET], REPO, checkpoint=cp, briefs_dir="b", write=True)
        assert drafted == {
            "result": "error",
            "reason": f"checkpoint {cp} already exists; shiftwork_draft never overwrites a job",
            "written": [],
        }
    assert lock.read_text(encoding="utf-8") == "1\n"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["work", "work.lock"]
    assert list(work.iterdir()) == []
