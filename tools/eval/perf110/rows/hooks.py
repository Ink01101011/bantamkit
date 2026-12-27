"""The hook side in Python: the rows of hooks.mjs, one arm layout only (one ledger file per session)."""

import json
import os
import subprocess
from datetime import UTC, datetime, timedelta
from importlib.util import find_spec
from pathlib import Path

SIZES = [1, 55, 1000, 10000]
AT = "2026-11-01T00:00:00.000Z"
MODULE = ["-m", "bantamkit.mcpserver", "--hook"]


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def seed_ledger(bed, n):
    """Writes a ledger of `n` entries for the bed's session; answers its text."""
    reads = {}
    have = list(json.loads(Path(bed.ledger).read_text(encoding="utf-8"))["reads"].items())
    for i in range(n):
        if i < len(have):
            reads[have[i][0]] = have[i][1]
        else:
            file = f"{bed.project}/src/module-{i % 700}/read-{i}.ts"
            reads[f"{bed.transcript}|{file}||"] = {
                "sig": f"1790000000000.{i % 1000}|{1000 + i}", "at": AT, "count": 1, "refused": False,
                "transcript": bed.transcript, "file": file,
            }
    text = dumps({"reads": reads})
    Path(bed.ledger).write_text(text, encoding="utf-8")
    return text


def has(bed, key):
    return key in json.loads(Path(bed.ledger).read_text(encoding="utf-8"))["reads"]


def read_event(bed, file, **extra):
    return {
        "hook_event_name": "PreToolUse", "tool_name": "Read", "session_id": bed.session,
        "transcript_path": bed.transcript, "cwd": bed.project, "tool_input": {"file_path": file, **extra},
    }


def update_row(n):
    def setup(ctx):
        from bantamkit import hookadapter
        from bantamkit._generated import hookadapter as generated

        # An arm with a ledger module is given a change to make, an older one a ledger to rewrite.
        takes_changes = find_spec("bantamkit._generated.hookledger") is not None
        bed = ctx.bed
        text = seed_ledger(bed, n)
        run_ = hookadapter._js_run(hookadapter._new_run())
        file = bed.files[0]

        def key(i):
            return f"{bed.transcript}|{file}|{1_000_000 + i}|"

        def run(i):
            k = key(i)

            now = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            record = {
                "sig": "1790000000000.5|600", "at": now, "count": 1, "refused": False,
                "transcript": bed.transcript, "file": file,
            }

            def rewrite(ledger, *_):
                ledger["reads"][k] = record
                return True

            def change(*_):
                return {"op": "read", "key": k, **record}

            if takes_changes:  # the wait is per hook process, and this run object is used again
                run_["ledgerWaitMs"] = generated._JS_UNDEFINED
            (getattr(generated, "_update_ledger", None) or generated.update_ledger)(
                run_, bed.session, change if takes_changes else rewrite
            )

        def after(i, _):
            if not has(bed, key(i)):
                raise RuntimeError("the record is not in the ledger")
            Path(bed.ledger).write_text(text, encoding="utf-8")

        return {"run": run, "after": after}

    return {"name": f"ledger-update-{n}", "issue": "#389", "setup": setup}


def hook_read_row(n):
    def setup(ctx):
        bed = ctx.bed
        text = seed_ledger(bed, 55 if n is None else n)
        if '"permissionDecision":"deny"' not in ctx.spawn(MODULE, dumps(read_event(bed, bed.files[0]))):
            raise RuntimeError("the hook did not match the seeded record")
        Path(bed.ledger).write_text(text, encoding="utf-8")
        log = Path(bed.ledger).parent / "hook-log.jsonl"
        size = log.stat().st_size
        file = f"{bed.project}/src/missing.ts" if n is None else bed.files[0]

        def after(i, out):
            if out != "":
                raise RuntimeError(f"the hook answered {out}")
            if n is not None:
                if not has(bed, f"{bed.transcript}|{file}|{1_000_000 + i}|"):
                    raise RuntimeError("the record is not in the ledger")
                Path(bed.ledger).write_text(text, encoding="utf-8")
            os.truncate(log, size)

        return {"run": lambda i: ctx.spawn(MODULE, dumps(read_event(bed, file, offset=1_000_000 + i))), "after": after}

    return {"name": "hook-read-no-ledger" if n is None else f"hook-read-{n}", "issue": "#389", "setup": setup}


def hook_post_row(n):
    def setup(ctx):
        bed = ctx.bed
        seed_ledger(bed, n)
        size = os.path.getsize(bed.touchLog)
        event = dumps({**read_event(bed, bed.files[0]), "hook_event_name": "PostToolUse", "tool_response": {}})

        def after(i, _):
            if os.path.getsize(bed.touchLog) <= size:
                raise RuntimeError("no touch row was written")
            os.truncate(bed.touchLog, size)

        return {"run": lambda i: ctx.spawn(MODULE, event), "after": after}

    return {"name": f"hook-post-{n}", "issue": "#389", "setup": setup}


# Per session of the largest touch log in daily use: [touches, uses, bash-turn touches, highest seq].
REAL_SESSIONS = [
    [16, 1, 523, 35], [7, 0, 4, 24], [16, 2, 815, 42], [3, 1, 9, 25], [0, 0, 909, 8],
    [0, 0, 12, 9], [0, 1, 1596, 36], [0, 1, 338, 28], [0, 0, 6, 10], [1, 1, 36, 42],
]


def stamp(i):
    return (datetime(2026, 11, 1, tzinfo=UTC) + timedelta(seconds=i)).strftime("%Y-%m-%dT%H:%M:%SZ")


def touch_rows(shape):
    rows = []
    if shape != "real":
        for i in range(int(shape)):
            row = {"ts": stamp(i), "session": "s0", "seq": i}
            if i % 3 == 0:
                row.update(op="use", fact=f"fact-{i % 200}", kind="recall_hit")
            else:
                row.update(op="read", path=f"src/f{i % 150}.ts")
                if i % 101 == 0:
                    row.update({"via": "bash-turn", "from": i - 100})
            rows.append(row)
        return rows
    p = 0
    for s, (touches, uses, turns, top) in enumerate(REAL_SESSIONS):
        for kind, count in (("touch", touches), ("use", uses), ("turn", turns)):
            for i in range(count):
                seq = {"touch": 1 + i * top // max(touches, 1), "use": 1 + (i + 1) * top // (uses + 1), "turn": top}[kind]
                row = {"ts": stamp(len(rows)), "session": f"session-{s}-aaaa-bbbb-cccc-ddddeeeeffff", "seq": seq}
                if kind == "use":
                    row.update(op="use", fact=f"fact-{(s + i) % 5}", kind="recall_hit")
                else:
                    row.update(op="read" if kind == "touch" else "write", path=f"packages/module-{p % 60}/src/component/file-{p % 2649}.ts")
                    p += 1
                    if kind == "turn":
                        row.update({"via": "bash-turn", "from": max(0, top - [1, 4, 4, 30][i % 4])})
                rows.append(row)
    return rows


def weak_row(shape):
    def setup(ctx):
        from bantamkit.touch.graph import build_weak

        rows = touch_rows(shape)

        def after(i, out):
            if not out:
                raise RuntimeError("no weak edge")

        return {"run": lambda i: build_weak(rows), "after": after}

    return {"name": f"weak-{shape}", "issue": "#393", "setup": setup}


def load_row(shape, cached):
    def setup(ctx):
        from bantamkit.memory.component import Memory
        from bantamkit.touch.graph import TouchGraph
        from bantamkit.touch.repo import find_repo

        bed = ctx.bed
        git = ["git", "-c", "user.name=bench", "-c", "user.email=bench@example.invalid", "-c", "commit.gpgsign=false"]
        for args in (["add", "src"], ["commit", "-q", "-m", "bench"]):
            subprocess.run([*git, *args], cwd=bed.project, check=True, stdout=subprocess.DEVNULL)
        Path(bed.touchLog).write_text("".join(dumps(r) + "\n" for r in touch_rows(shape)), encoding="utf-8")
        layers = Memory.layered(bed.project, index_budget=bed.indexBudget).layer_stores()
        graph = TouchGraph(bed.home, find_repo(bed.project))
        if graph.load(layers) is None:
            raise RuntimeError("no graph")
        path = Path(bed.home) / ".bantamkit" / "graph" / f"{bed.repoId}.json"
        fresh = path.read_text(encoding="utf-8")
        head, _, tail = fresh.rpartition('"weak_print":"')
        stale = f'{head}"weak_print":"0:0{tail[tail.index(chr(34)):]}'

        def after(i, out):
            if out is None or not out["weak"]:
                raise RuntimeError("no graph")
            if path.read_text(encoding="utf-8") != fresh:
                raise RuntimeError("the graph file is another one")

        return {
            "before": lambda i: path.write_text(fresh if cached else stale, encoding="utf-8"),
            "run": lambda i: graph.load(layers), "after": after,
        }

    return {"name": f"graph-load-{shape}{'-cached' if cached else ''}", "issue": "#393", "setup": setup}


SHAPES = ["real", "1000", "10000"]
ROWS = [
    *(update_row(n) for n in SIZES),
    hook_read_row(None),
    *(hook_read_row(n) for n in SIZES),
    *(hook_post_row(n) for n in SIZES),
    *(weak_row(s) for s in SHAPES),
    *(load_row(s, False) for s in SHAPES),
    load_row("real", True),
]
