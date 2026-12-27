"""The read side on the Python runtime: the store rows and the prompt hook of read.mjs, with the same queries."""

import json
import re
from pathlib import Path


def tag_facts(bed):
    for i, name in enumerate(bed.names):
        file = Path(bed.store) / "facts" / f"{name}.md"
        text = file.read_text(encoding="utf-8")
        file.write_text(
            re.sub(r"^(description: .*)$", rf"\1 topic{i % 100} service{i % 50}", text, count=1, flags=re.MULTILINE), encoding="utf-8"
        )


THAI = ["ความจำ index", "ค้นหา", "ทดสอบ ความเร็ว", "ห้าม deploy"]
BROAD = ["store", "recall index", "budget hook ledger", "session release"]
QUERIES = {
    "exact": lambda bed, i: bed.names[(i * 227) % len(bed.names)],
    "exactmiss": lambda bed, i: f"no-such-fact-{i}",
    "rare": lambda bed, i: str((i * 227) % len(bed.names)),
    "medium": lambda bed, i: f"topic{i % 100} service{i % 50}",
    "broad": lambda bed, i: BROAD[i % len(BROAD)],
    "miss": lambda bed, i: f"zzznothing{i}",
    "thai": lambda bed, i: THAI[i % len(THAI)],
}
MIX = ["exactmiss", "exact", "exact", "rare", "rare", "rare", "medium", "medium", "broad", "miss"]


def rewind(file):
    path = Path(file)
    size = path.stat().st_size if path.exists() else 0

    def reset():
        if path.exists():
            with path.open("r+b") as f:
                f.truncate(size)

    return reset


def ready(ctx):
    from bantamkit.memory.store import MemoryStore

    tag_facts(ctx.bed)

    def make():
        return MemoryStore(ctx.bed.store, create=False, index_budget=ctx.bed.indexBudget)

    make().index().refresh("full")
    return make


def ask(store, kind, q, stamped):
    return store.lookup(q, stamped) if kind.startswith("exact") else store.recall(q, 3, stamped)


def read_row(kind, reused, stamped):
    def setup(ctx):
        make = ready(ctx)
        reset = rewind(ctx.bed.usageLog)
        held = make()
        hits = 1 if kind == "exact" else 0 if kind in ("exactmiss", "miss") else None

        def after(i, got):
            n = int(got is not None) if kind.startswith("exact") else len(got)
            if n < 1 if hits is None else n != hits:
                raise RuntimeError(f"{kind} call {i} answered {n}")
            if stamped:
                reset()

        return {"run": lambda i: ask(held if reused else make(), kind, QUERIES[kind](ctx.bed, i), stamped), "after": after}

    name = f"read_{kind}_{'reused' if reused else 'new'}{'_stamped' if stamped else ''}"
    return {"name": name, "issue": "394" if kind.startswith("exact") else "396", "setup": setup}


def mixed_row(reused):
    def setup(ctx):
        make = ready(ctx)
        held = make()

        def run(i):
            kind = MIX[i % len(MIX)]
            return ask(held if reused else make(), kind, QUERIES[kind](ctx.bed, i), False)

        return {"run": run}

    return {"name": f"mixed_{'reused' if reused else 'new'}", "issue": "398", "setup": setup}


def hook(ctx):
    ready(ctx)
    # A fact shown in a session is not shown again: every call finds the session as the bed left it.
    ledger = Path(ctx.bed.ledger)
    before = ledger.read_bytes()
    prompts = ["why does the recall index go stale after a release", "แก้ไข deploy ที่ค้าง ยังไง", "topic7 service7 status"]

    def run(i):
        payload = {
            "hook_event_name": "UserPromptSubmit", "session_id": ctx.bed.session, "transcript_path": ctx.bed.transcript,
            "cwd": ctx.bed.project, "prompt": prompts[i % len(prompts)],
        }
        return ctx.spawn(["-m", "bantamkit.mcpserver", "--hook"], input=json.dumps(payload))

    def after(i, out):
        if "additionalContext" not in out:
            raise RuntimeError(f"hook said {out[:200]}")
        ledger.write_bytes(before)
        ledger.with_suffix(".turn.json").unlink(missing_ok=True)

    return {"run": run, "after": after}


ROWS = [
    read_row(kind, reused, stamped)
    for stamped in (False, True)
    for reused in (False, True)
    for kind in QUERIES
    if not (stamped and kind in ("exactmiss", "miss"))
] + [mixed_row(False), mixed_row(True), {"name": "hook_prompt", "issue": "398", "setup": hook}]
