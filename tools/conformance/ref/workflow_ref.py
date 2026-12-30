"""Reference side of the `workflow` and `workflow-migrate` conformance suites (#375).

The workflow tools of the Python runtime, run over the steps the Node side ran, in one bed
directory that is rebuilt at the same path for each scenario, so every path in every answer is
the same string on both sides. The time of each call is given and the facts of the machine are
made up (`lib/workflow_bed.mjs` has the same ones).

    {"bed": str, "scenarios": [[step, ...], ...]} -> {"results": [[[answer, files], ...], ...]}

The steps are listed in `lib/workflow_bed.mjs`.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import workflowtools
from bantamkit._generated._crabpot_adapters import wf_look_into
from bantamkit._generated.workflow.change import workflow_change
from bantamkit._generated.workflow.cleanup import clean_up, sweep_trash
from bantamkit._generated.workflow.complete import workflow_complete
from bantamkit._generated.workflow.draft import workflow_draft
from bantamkit._generated.workflow.facts import measure
from bantamkit._generated.workflow.next import workflow_next
from bantamkit._generated.workflow.plan import workflow_plan
from bantamkit._generated.workflow.status import workflow_status
from bantamkit.assets import load_schema
from bantamkit.contract import schema_error
from crabpot_runtime import _js_json_parse, _js_json_stringify

MACHINE = {"totalMemoryBytes": 16_000_000_000, "platform": "linux"}


def _problem_of(text, *_):
    return schema_error(text, load_schema("shiftwork-checkpoint"))


def _call(step: dict) -> str:
    name, args, now = step["tool"], step["args"], step["now"]
    if step.get("via") == "server":
        if "raw" in step:
            args = json.loads(step["raw"])
        try:
            return _js_json_stringify(workflowtools.run_workflow_tool(name, args, now))
        except Exception as error:  # noqa: BLE001 - a tool never raises: kept as the answer, so the case is red
            return json.dumps({"result": "raised", "error": f"{type(error).__name__}: {error}"})

    tree = step.get("tree", "tree1")
    host = {
        "freeDisk": lambda *_: 1_000_000_000_000,
        "freeMemory": lambda *_: 100_000_000_000,
        "idleCpu": lambda *_: 90,
        "treeOf": lambda *_: (
            None if tree is None else {"tree": tree.removeprefix("dirty:"), "clean": not tree.startswith("dirty:")}
        ),
    }

    def facts(config, call, *_):
        return measure(config, call, host)

    def clean(plan, job, *_):
        if "steal" in step:
            Path(step["steal"] + ".lock").write_text("1\nelsewhere\n00000000000000ff\n", encoding="utf-8")
        return clean_up(plan, job)

    cleaner = {"cleanUp": clean, "sweepTrash": sweep_trash}
    given = _js_json_parse(json.dumps(args))
    run = {
        "workflow_draft": lambda: workflow_draft(given, MACHINE, facts, now, _problem_of),
        "workflow_plan": lambda: workflow_plan(given, facts, now),
        "workflow_next": lambda: workflow_next(given, facts, cleaner, now),
        "workflow_complete": lambda: workflow_complete(given, facts, cleaner, now),
        "workflow_status": lambda: workflow_status(given, wf_look_into, now),
        "workflow_change": lambda: workflow_change(given, facts, now),
    }
    return _js_json_stringify(run[name]())


def _listing(bed: Path) -> str:
    out = []
    for path in bed.rglob("*"):
        rel = path.relative_to(bed).as_posix()
        if path.is_symlink():
            out.append((rel, " -> " + os.readlink(path)))
            continue
        out.append((rel, "/" if path.is_dir() else "\n" + path.read_bytes().decode("utf-8", "replace")))
    return "\n".join(rel + body for rel, body in sorted(out))


def _next_tick() -> None:
    """`nextTick` in `lib/workflow_bed.mjs`: the clock of new files on Linux is a little behind."""
    if sys.platform.startswith("linux"):
        time.sleep(0.02)


def _step(bed: Path, step: dict, after_call: bool) -> list[str]:
    if step["do"] == "call":
        answer = _call(step)
    else:
        target = bed / step["path"]
        if step["do"] == "rm":
            target.unlink(missing_ok=True)
        else:
            if after_call:
                _next_tick()
            target.parent.mkdir(parents=True, exist_ok=True)
            if step["do"] == "link":
                target.symlink_to(step["to"])
            elif step["do"] == "move":
                (bed / step["from"]).rename(target)
            else:
                target.write_bytes(step["text"].encode("utf-8") if "text" in step else bytes(step["bytes"]))
        answer = ""
    return [answer, _listing(bed)]


def main() -> None:
    # stdin is a byte protocol: decode it as utf-8, not through the ANSI code page.
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    bed = Path(request["bed"])
    results = []
    for steps in request["scenarios"]:
        os.chdir(bed.parent)
        shutil.rmtree(bed, ignore_errors=True)
        (bed / "repo").mkdir(parents=True)
        (bed / "work").mkdir()
        os.chdir(bed / "repo")
        results.append(
            [_step(bed, step, i > 0 and steps[i - 1]["do"] == "call") for i, step in enumerate(steps)]
        )
    json.dump({"results": results}, sys.stdout)


if __name__ == "__main__":
    main()
