"""The Python half of delta.mjs: the same rows over `runtime-py/src` of the arm's tree. With DELTA_OUT=FILE every
timed save appends the line `node rows/delta.mjs --share FILE` reads; the refresh is timed by wrapping it on the
instance, which a compiled build does not allow."""

import json
import os
import time
from pathlib import Path

PROFILES = ["real", "k1", "k10"]
NAME = "merge-bench-new-fact"


def row(name, save=None, recall=None, cold_save=False):
    def setup(ctx):
        from bantamkit.memory.component import Memory

        bed = ctx.bed

        def make():
            return Memory.layered(bed.project, index_budget=bed.indexBudget)

        memory, other = make(), make()
        index = memory.store.index()
        index.refresh("fast")

        def file(n):
            return Path(bed.store) / "facts" / f"{n}.md"

        target = sorted(bed.names)[len(bed.names) // 2]
        original = file(target).read_bytes()
        kept = [(p, p.read_bytes()) for p in (Path(bed.store) / "index.md", Path(bed.usageLog))]
        queries = [bed.queries[0], bed.queries[1], bed.queries[4]]
        out = os.environ.get("DELTA_OUT")
        state = {"saver": memory, "reader": memory, "refresh": 0.0, "calls": 0}

        def timed(store):
            core = store._core.index()  # the hot index, which the save refreshes
            if getattr(core, "_timed", False):
                return
            real = core.refresh

            def refresh(mode="fast"):
                t0 = time.perf_counter_ns()
                got = real(mode)
                state["refresh"] += (time.perf_counter_ns() - t0) / 1e6
                return got

            core.refresh = refresh
            core._timed = True

        def before(_i):
            state["saver"] = make() if cold_save else memory
            if out:
                timed(state["saver"].store)  # every store that saves, a new one too
            state["reader"] = make() if recall == "cold" else other if recall == "other" else state["saver"]
            state["refresh"] = 0.0

        def run(i):
            t0 = time.perf_counter_ns()
            reply = ""
            if save == "new":
                reply = state["saver"].save("project", NAME, f"qx{i}a qx{i}b qx{i}c qx{i}d", "one short body line", [bed.names[0]], ["bench"])
            elif save == "update":
                reply = state["saver"].save("project", target, f"updated{i} qy{i}a qy{i}b qy{i}c", "the new body line", [], ["bench"])
            saved, refreshed = (time.perf_counter_ns() - t0) / 1e6, state["refresh"]
            hits = None if recall is None else state["reader"].recall_outcome(queries[i % 3], 3, 0, stamp=True).returned
            return reply, saved, refreshed, hits

        def after(_i, got):
            reply, saved, refreshed, hits = got
            if save and not reply.startswith("saved '"):
                raise RuntimeError(f"save answered {reply[:200]}")
            if recall and hits != 3:
                raise RuntimeError(f"recall returned {hits}, not 3")
            if out and save:
                line = {"arm": Path(ctx.tree).name, "profile": bed.profile, "row": name, "call": state["calls"], "saved": saved, "refreshed": refreshed}
                with open(out, "a", encoding="utf-8") as f:
                    f.write(json.dumps(line) + "\n")
            state["calls"] += 1
            if save == "new":
                file(NAME).unlink()
            elif save == "update":
                file(target).write_bytes(original)
            for p, data in kept:
                p.write_bytes(data)
            index.refresh("fast")
            if recall == "other":
                other.store.index().refresh("fast")

        return {"before": before, "run": run, "after": after}

    return {"name": name, "issue": "400", "profiles": PROFILES, "setup": setup}


ROWS = [
    row("save_new", save="new"),
    row("save_update", save="update"),
    row("save_new_cold", save="new", cold_save=True),
    row("save_recall", save="new", recall="same"),
    row("save_recall_cold", save="new", recall="cold"),
    row("save_recall_other", save="new", recall="other"),
    row("recall_held", recall="same"),
    row("recall_cold", recall="cold"),
]
