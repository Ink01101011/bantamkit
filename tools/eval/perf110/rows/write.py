"""The Python half of write.mjs: the same rows over `runtime-py/src` of the arm's tree."""

import json
import os
import shutil
from pathlib import Path

ALL = ["real", "full", "k1", "k10"]
MANY = ["real", "full", "k1"]


def fact_path(bed, name):
    return Path(bed.store) / "facts" / f"{name}.md"


def open_bed(bed, budget=None):
    """A Memory on the bed with its hot index built, and `reset()` that puts every file these rows write back."""
    from bantamkit.memory.component import Memory

    memory = Memory.layered(bed.project, index_budget=budget or bed.indexBudget)
    store = memory.store
    store.index().refresh("fast")
    index_md = Path(bed.store) / "index.md"
    index = index_md.read_bytes()
    usage_log = Path(bed.usageLog)
    usage = usage_log.read_bytes()

    def reset():
        index_md.write_bytes(index)
        usage_log.write_bytes(usage)
        shutil.rmtree(Path(bed.home) / ".bantamkit" / "queries", ignore_errors=True)
        store.index().refresh("fast")

    return memory, store, reset


def new_name(j):
    return f"bench-new-fact-{j}"


def new_args(bed, tag, j):
    stem = f"qx{tag}x{j}"
    return ["project", new_name(j), f"{stem}a {stem}b {stem}c {stem}d", "one short body line", [bed.names[0]], ["bench"]]


def saved(reply):
    if not reply.startswith("saved '"):
        raise RuntimeError(f"save answered {reply[:200]}")


def single(name, make):
    def setup(ctx):
        bed = ctx.bed
        memory, _, reset = open_bed(bed)
        args, undo = make(bed)

        def after(i, reply):
            saved(reply)
            undo()
            reset()

        return {"run": lambda i: memory.save(*args(i)), "after": after}

    return {"name": name, "issue": "390", "profiles": ALL, "setup": setup}


def fresh(queries):
    def make(bed):
        return (lambda i: [*new_args(bed, i, 0), queries]), (lambda: fact_path(bed, new_name(0)).unlink())

    return make


def update(bed):
    name = bed.names[len(bed.names) // 2]
    original = fact_path(bed, name).read_bytes()

    def args(i):
        return ["project", name, f"updated{i} qy{i}a qy{i}b qy{i}c", "the new body line", [], ["bench"]]

    return args, lambda: fact_path(bed, name).write_bytes(original)


def batched(store, work):
    """Upper bound for a batch (see write.mjs): one read of the facts, one hot-index refresh. Not a design."""
    core = store._core
    facts, write_fact = core.facts, core.writeFact
    held = None

    def held_facts(findings=None, skipped=None):
        nonlocal held
        if held is None:
            held = facts() if skipped is None else facts(skipped=skipped)
        return held

    def write(fact):
        nonlocal held
        write_fact(fact)
        source = os.path.join(str(core.root), "facts", f"{fact['name']}.md")
        held = sorted([f for f in held if f["source"] != source] + [{**fact, "source": source}], key=lambda f: f["source"])

    core.facts, core.writeFact, core.afterWrite = held_facts, write, lambda: None
    try:
        work()
    finally:
        del core.facts, core.writeFact, core.afterWrite
    core.afterWrite()


def in_a_row(count, batch):
    def setup(ctx):
        bed = ctx.bed
        memory, store, reset = open_bed(bed, bed.indexBudget * 2)

        def run(i):
            replies = []

            def work():
                for j in range(count):
                    replies.append(memory.save(*new_args(bed, i, j)))

            batched(store, work) if batch else work()
            return replies

        def after(i, replies):
            for reply in replies:
                saved(reply)
            for j in range(count):
                fact_path(bed, new_name(j)).unlink()
            reset()

        return {"run": run, "after": after}

    return {"name": f"save{count}{'_batch' if batch else ''}", "issue": "395", "profiles": MANY, "setup": setup}


def unarchive(bed, names):
    for name in names:
        os.rename(Path(bed.store) / "archive" / f"{name}.md", fact_path(bed, name))


def merge3(ctx):
    bed = ctx.bed
    _, store, reset = open_bed(bed, bed.indexBudget * 2)
    names = bed.names[3:6]

    def run(i):
        return store.merge(names, new_name(0), "project", f"qm{i}a qm{i}b qm{i}c qm{i}d", "merged body", apply=True)

    def after(i, result):
        fact_path(bed, new_name(0)).unlink()
        unarchive(bed, names)
        reset()

    return {"run": run, "after": after}


def archive10(ctx):
    bed = ctx.bed
    _, store, reset = open_bed(bed)
    names = bed.names[10:20]

    def run(i):
        for name in names:
            store.archive(name)

    def after(i, result):
        unarchive(bed, names)
        reset()

    return {"run": run, "after": after}


def repair(rows, keywords, k):
    def setup(ctx):
        from bantamkit.memory.store import MemoryStore

        bed = ctx.bed
        reader = MemoryStore(bed.store, index_budget=bed.indexBudget)
        for fact in reader.readable_facts()[0]:
            fact.keywords = ["store", "recall"] if keywords else []
            reader._write_fact(fact)
        lines = []
        for i in range(rows):
            row = {"ts": "2026-10-25T12:00:00Z", "fact": bed.names[i % len(bed.names)], "kind": "save" if i % 5 == 0 else "recall_hit"}
            if i % 5 == 0:
                row["keywords"] = []
            lines.append(json.dumps(row, separators=(",", ":")))
        log = ("\n".join(lines) + "\n").encode()
        usage_log = Path(bed.usageLog)
        usage_log.write_bytes(log)
        memory, _, _ = open_bed(bed)
        queries = [bed.queries[0], bed.queries[1], bed.queries[4]]

        def after(i, reply):
            if not reply:
                raise RuntimeError("empty reply")
            usage_log.write_bytes(log)

        return {"run": lambda i: memory.recall(queries[i % len(queries)], k), "after": after}

    return {"name": f"recall_{'kw' if keywords else 'nokw'}_u{rows}_k{k}", "issue": "391", "profiles": ["real", "k1"], "setup": setup}


ROWS = [
    single("save_new", fresh(None)),
    single("save_update", update),
    single("save_new_queries", fresh(["how is the bench fact saved", "bench fact question"])),
    in_a_row(10, False),
    in_a_row(10, True),
    in_a_row(50, False),
    in_a_row(50, True),
    {"name": "merge3", "issue": "395", "profiles": MANY, "setup": merge3},
    {"name": "archive10", "issue": "395", "profiles": MANY, "setup": archive10},
    *[repair(rows, kw, k) for rows in (525, 1000, 4000) for kw, k in ((False, 3), (False, 10), (True, 3))],
]
