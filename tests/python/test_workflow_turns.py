"""One job by turns (#375): Node runs one workflow tool call, Python the next, on the same file.

Every answer and the bytes of the job file after every call are what Node alone gives. The time is
given and the facts of the machine are made up, the same for both. Needs `node` and a built
`runtime-ts/dist`; skips without them.
"""

import json
import os
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from bantamkit import workflowtools

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
NODE = shutil.which("node")
OLD_JOB = REPO / "runtime-ts" / "test" / "fixtures" / "workflow-migrate"

pytestmark = pytest.mark.skipif(
    NODE is None or not (REPO / "runtime-ts" / "dist" / "workflow" / "draft.js").is_file(),
    reason="needs node and a built runtime-ts/dist",
)

STATE = ".workflow/jobs/job1.json"
JOB = {
    "id": "job1",
    "goal": "ลองเครื่องมือ 😀",
    "models": {"implementer": ["model-m"]},
    "agreements": ["small units"],
    "workspace_root": "{folder}/work",
}
UNITS = [
    {
        "id": "A",
        "title": "first",
        "touches": ["src/a.ts"],
        "estimate": {"tokens": 1000, "duration_ms": 60000},
        "workspace": [{"path": "{folder}/work/tmp-a", "kind": "temp"}],
    },
    {"id": "B", "title": "second", "depends_on": ["A"]},
    {"id": "C", "title": "third", "touches": ["src/a.ts"], "depends_on": ["B"]},
]


def on_job(tool, **more):
    return (f"workflow_{tool}", {"state": STATE, **more})


def change(op, **args):
    return on_job("change", op=op, args=args)


def finish(unit, tokens=1234, **handoff):
    return on_job(
        "complete",
        unit=unit,
        verdict="done",
        handoff={"notes": f"built {unit}", "lessons": [], "nothing": [], **handoff},
        usage={"model": "model-m", "basis": "actual", "tokens": tokens, "duration_ms": 5000.0},
    )


DRAFT = {"job": JOB, "units": UNITS}
OPEN_TO_CLOSE = [
    ("workflow_draft", DRAFT),
    ("workflow_draft", {**DRAFT, "write": True}),
    ("workflow_draft", {**DRAFT, "write": True}),  # refused: the job is there
    on_job("plan"),
    on_job("next"),
    on_job("next", max=2),  # nothing can start
    finish("B"),  # refused: not running
    finish(
        "A",
        tokens=5000,  # over its estimate; its temp folder is deleted
        lessons=[{"text": "write the test first", "scope": "policy"}],
        follow_ups=[{"id": "D", "title": "found on the way", "touches": ["src/d.ts"]}],
    ),
    on_job("status"),
    change("no-such-op"),
    change("stop", question="go on?"),
    on_job("next"),
    change("resume", text="yes", by="owner"),
    on_job("next", max=3),
    on_job("status"),
    finish("B"),
    change("drop", unit="D", reason="not needed"),  # refused: it runs
    finish("D"),
    on_job("next", units=["C"]),
    finish("C"),
    change("close"),  # refused: a lesson is open
    change("lessons", adopt=["L1"]),
    change("close"),
    on_job("plan"),
    ("workflow_status", {}),
]

OLD_STATE = ".workflow/jobs/job7.json"
FROM_SHIFTWORK = [
    ("workflow_draft", {"from": ".shiftwork/cp.json"}),
    ("workflow_draft", {"from": ".shiftwork/cp.json", "write": True}),
    ("workflow_draft", {"from": ".shiftwork/cp.json", "write": True}),  # refused: converted
    ("workflow_draft", {"from": ".shiftwork/cp.json.log.jsonl"}),  # refused: not a checkpoint
    ("workflow_plan", {"state": OLD_STATE}),
    *(
        ("workflow_change", {"state": OLD_STATE, "op": op, "args": args})
        for op, args in [
            ("answer", {"question": "question-1", "text": "--fast", "by": "owner"}),
            ("answer", {"question": "question-2", "text": "yes", "by": "owner"}),
            ("resume", {"text": "it is over", "by": "owner"}),
        ]
    ),
    ("workflow_next", {"state": OLD_STATE}),
    ("workflow_status", {"state": OLD_STATE}),
]


class Node:
    def __init__(self, cwd):
        self.process = subprocess.Popen(
            [NODE, str(HERE / "workflow_turns_node.mjs")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            encoding="utf-8",
            cwd=cwd,
            env={**os.environ, "BANTAMKIT_ASSETS": str(REPO / "assets")},
        )
        assert self.process.stdout.readline() == "ready\n"

    def __call__(self, name, args, now):
        self.process.stdin.write(json.dumps({"name": name, "args": args, "now": now}) + "\n")
        self.process.stdin.flush()
        return json.loads(self.process.stdout.readline())

    def close(self):
        self.process.communicate()


def _measure(_config, call, *_):
    facts = {"freeDiskBytes": 1e12, "freeMemoryBytes": 1e11, "idleCpuPercent": 90}
    return {"facts": {"now": call["now"], **facts}, "missing": []}


def _run(calls, state, folder, monkeypatch, python_takes):
    """The answers and the job file after each call, in a fresh `folder` (one name for all runs)."""
    repo, temp = folder / "repo", folder / "work" / "tmp-a"
    for old in (repo, folder / "work"):
        if old.exists():
            shutil.rmtree(old)
    temp.parent.mkdir(parents=True)
    (repo / ".shiftwork").mkdir(parents=True)
    for name in ("job.json", "job.json.log.jsonl"):
        shutil.copy(OLD_JOB / name, repo / ".shiftwork" / name.replace("job", "cp", 1))
    calls = json.loads(json.dumps(calls).replace("{folder}", folder.as_posix()))
    monkeypatch.chdir(repo)
    seen = []
    node = Node(repo)
    try:
        for number, (name, args) in enumerate(calls):
            now = f"2026-12-25T10:{number:02}:00.000Z"
            tool = workflowtools.run_workflow_tool if python_takes(number) else node
            answer = json.dumps(tool(name, args, now), ensure_ascii=False)
            file = repo / state
            seen.append((name, answer, file.read_bytes() if file.is_file() else None))
            # made once the job names it: a path that was there before is kept
            if args.get("write") and not temp.exists():
                time.sleep(0.02)  # the clock of new files on Linux is up to 10 ms behind
                temp.mkdir()
                (temp / "left.txt").write_text("left over", encoding="utf-8")
        seen.append(("the temp folder", json.dumps({"result": temp.exists()}), None))
    finally:
        node.close()
        monkeypatch.chdir(folder)
    return seen


# What Node answers, so that two halves that refuse everything are not "equal".
OPEN_TO_CLOSE_SAYS = (
    "draft written error plan started waiting error recorded status error changed stopped "
    "changed started status recorded error recorded started recorded error changed changed done "
    "status"
).split()
FROM_SHIFTWORK_SAYS = (
    "draft written error error stopped changed changed changed started status"
).split()


@pytest.mark.parametrize(
    ("calls", "state", "says"),
    [
        (OPEN_TO_CLOSE, STATE, [*OPEN_TO_CLOSE_SAYS, False]),
        (FROM_SHIFTWORK, OLD_STATE, [*FROM_SHIFTWORK_SAYS, True]),
    ],
    ids=["open-to-close", "from-shiftwork"],
)
def test_a_job_run_by_turns_is_the_job_node_runs_alone(calls, state, says, tmp_path, monkeypatch):
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(REPO / "assets"))
    monkeypatch.setattr(workflowtools, "measure", _measure)
    alone = _run(calls, state, tmp_path, monkeypatch, lambda number: False)
    assert [json.loads(answer).get("result") for _, answer, _ in alone] == says, alone
    by_turns = {
        "Python alone": lambda number: True,
        "Node first": lambda number: number % 2 == 1,
        "Python first": lambda number: number % 2 == 0,
    }
    for who, python_takes in by_turns.items():
        mine = _run(calls, state, tmp_path, monkeypatch, python_takes)
        for number, (theirs, ours) in enumerate(zip(alone, mine, strict=True)):
            assert ours == theirs, (who, number)
