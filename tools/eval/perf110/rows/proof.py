"""The two proof rows: memory_recall on a reused Memory, and MemoryStore.save of a new fact."""

from pathlib import Path


def rewind(file):
    path = Path(file)
    size = path.stat().st_size if path.exists() else 0

    def reset():
        if path.exists():
            with path.open("r+b") as f:
                f.truncate(size)

    return reset


def recall(ctx):
    from bantamkit.memory.component import Memory

    bed = ctx.bed
    memory = Memory.layered(bed.project, index_budget=bed.indexBudget)
    reset = rewind(bed.usageLog)

    def after(i, reply):
        if not reply:
            raise RuntimeError("empty reply")
        reset()

    return {"run": lambda i: memory.recall(bed.queries[i % len(bed.queries)]), "after": after}


def save(ctx):
    from bantamkit.memory.store import MemoryStore

    bed = ctx.bed
    store = MemoryStore(bed.store, index_budget=bed.indexBudget)
    index = Path(bed.store) / "index.md"
    before = index.read_bytes()
    reset = rewind(bed.usageLog)

    def run(i):
        return store.save(
            "project", f"bench-new-fact-{i}", f"qx{i}a qx{i}b qx{i}c new fact", "one short body line",
            [bed.names[0]], ["bench"],
        )

    def after(i, result):
        if result.status != "saved":
            raise RuntimeError(f"save answered {result.status}")
        (Path(bed.store) / "facts" / f"bench-new-fact-{i}.md").unlink()
        index.write_bytes(before)
        reset()

    return {"run": run, "after": after}


ROWS = [
    {"name": "memory_recall", "issue": "proof", "setup": recall},
    {"name": "memory_save", "issue": "proof", "setup": save},
]
