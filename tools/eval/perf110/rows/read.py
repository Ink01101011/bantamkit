"""The read side on the Python runtime: the store, `Memory` and file rows and the prompt hook of
read.mjs, with the same queries."""

import hashlib
import json
import os
import re
import subprocess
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


def write_queries(bed, share):
    """A queries sidecar over the first `share` of the facts, six prompts each, as in read.mjs."""
    facts = {}
    for i, name in enumerate(bed.names[: int(len(bed.names) * share + 0.5)]):
        a, b, c = name.split("-")[:3]
        queries = [f"how {a} {b}", f"why {b} {c}", f"{a} topic{i % 100}"]
        queries += [f"แก้ไข {a} ยังไง", f"ผลลัพธ์ {c}", f"ทดสอบ {b} {a}"]
        raw = (Path(bed.store) / "facts" / f"{name}.md").read_bytes()
        facts[name] = {"queries": queries, "sha": hashlib.sha1(raw).hexdigest()}
    directory = Path(bed.home) / ".bantamkit" / "queries"
    directory.mkdir(parents=True, exist_ok=True)
    ident = hashlib.sha256(bed.store.encode("utf-8")).hexdigest()[:16]
    text = json.dumps({"facts": facts, "v": 1}, ensure_ascii=False, separators=(",", ":"))
    (directory / f"{ident}.json").write_text(text, encoding="utf-8")


def write_profile(bed):
    """A profile layer of a few facts beside the project store: what a user's own habits add."""
    directory = Path(bed.home) / ".bantamkit" / "memory" / "facts"
    directory.mkdir(parents=True, exist_ok=True)
    for i in range(10):
        head = f"---\nname: profile-habit-{i}\ndescription: habit {i} topic{i} service{i}\n"
        rest = "type: user\ncreated: '2026-08-01'\nlast_recalled: null\nlinks: []\n"
        text = head + rest + "keywords: [habit]\n---\n\nkeep it\n"
        (directory / f"profile-habit-{i}.md").write_text(text, encoding="utf-8")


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


def memory_row(reused):
    """The mixed shares through `Memory`: layers, saved queries, the walk by name, the counts."""

    def setup(ctx):
        from bantamkit.memory import Memory

        ready(ctx)
        write_queries(ctx.bed, 0.27)
        write_profile(ctx.bed)

        def make():
            return Memory.layered(ctx.bed.project, index_budget=ctx.bed.indexBudget)

        held = make()
        # the profile layer's index is built before a timed call
        held.recall_outcome("store", None, 0.0, stamp=False)
        if held.queries_coverage()[0] == 0:
            raise RuntimeError("the saved queries are not those of this store")

        def run(i):
            q = QUERIES[MIX[i % len(MIX)]](ctx.bed, i)
            return (held if reused else make()).recall_outcome(q, None, 0.0, stamp=False)

        def after(i, got):
            kind = MIX[i % len(MIX)]
            want = {"exact": got.lookup == "hit", "exactmiss": got.lookup == "miss"}
            want["miss"] = got.returned == 0
            if got.layers != 2 or not want.get(kind, got.returned > 0):
                raise RuntimeError(f"{kind} call {i}: {got.status} {got.lookup}")

        return {"run": run, "after": after}

    return {"name": f"mixed_memory_{'reused' if reused else 'new'}", "issue": "398", "setup": setup}


LINKED = 20


def related(ctx):
    """`memory_recall` with `file` on a tracked file some facts name; the graph is built first."""
    from bantamkit.memory import Memory

    for i, name in enumerate(ctx.bed.names):
        if i % 4:
            continue
        file = Path(ctx.bed.store) / "facts" / f"{name}.md"
        text = file.read_text(encoding="utf-8")
        named = rf"\1 src/read-{(i // 4) % LINKED}.ts"
        file.write_text(re.sub(r"^(description: .*)$", named, text, count=1, flags=re.MULTILINE), encoding="utf-8")
    ready(ctx)

    def git(*args):
        who = ["-c", "user.email=b@b", "-c", "user.name=b", "-c", "commit.gpgsign=false"]
        subprocess.run(
            ["git", *who, "-C", ctx.bed.project, *args],
            check=True, capture_output=True, env={**os.environ, "GIT_CONFIG_NOSYSTEM": "1"},
        )

    git("add", "src")
    git("commit", "-qm", "the files of the bench")
    mem = Memory.layered(ctx.bed.project, index_budget=ctx.bed.indexBudget)
    mem.recall_file("read-0.ts")

    def after(i, got):
        if got.status != "answered":
            raise RuntimeError(f"related call {i}: {got.reply[:200]}")

    return {"run": lambda i: mem.recall_file(f"read-{i % LINKED}.ts"), "after": after}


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
] + [
    mixed_row(False), mixed_row(True), memory_row(False), memory_row(True),
    {"name": "related", "issue": "398", "setup": related}, {"name": "hook_prompt", "issue": "398", "setup": hook},
]
