"""Recall on a store that holds saved queries, on the Python runtime: the rows of queries.mjs, with the same bed."""

import hashlib
import json
import re
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

_spec = spec_from_file_location("bench_read_rows", Path(__file__).with_name("read.py"))
read = module_from_spec(_spec)
_spec.loader.exec_module(read)

REACH = [10, 20, 30, 50, 70, 100]


def tag_reach(bed):
    for i, name in enumerate(bed.names):
        words = " ".join(f"reach{p}" for p in REACH if i % 100 < p)
        file = Path(bed.store) / "facts" / f"{name}.md"
        text = file.read_text(encoding="utf-8")
        file.write_text(re.sub(r"^(description: .*)$", rf"\1 {words}", text, count=1, flags=re.MULTILINE), encoding="utf-8")


def sidecar(bed):
    key = hashlib.sha256(bed.store.encode()).hexdigest()[:16]
    return Path(bed.home) / ".bantamkit" / "queries" / f"{key}.json"


def write_queries(bed, share):
    facts = {}
    for i, name in enumerate(bed.names[: int(len(bed.names) * share / 100 + 0.5)]):
        a, b, c = name.split("-")[:3]
        queries = [f"how {a} {b}", f"why {b} {c}", f"{a} topic{i % 100}", f"แก้ไข {a} ยังไง", f"ผลลัพธ์ {c}", f"ทดสอบ {b} {a}"]
        body = (Path(bed.store) / "facts" / f"{name}.md").read_bytes()
        facts[name] = {"queries": queries, "sha": hashlib.sha1(body).hexdigest()}
    path = sidecar(bed)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"facts": facts, "v": 1}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def row(name, share, kind, reused=False, stamped=False, reach=0, changed=False):
    def setup(ctx):
        from bantamkit.memory.component import Memory

        bed = ctx.bed
        read.tag_facts(bed)
        if reach:
            tag_reach(bed)
        write_queries(bed, share)

        def make():
            return Memory(bed.store, index_budget=bed.indexBudget)

        make().store.index().refresh("full")
        held = make()
        # Without keywords in the log no hit is repaired: a repair writes a fact, which is not what these rows time.
        usage = Path(bed.usageLog)
        log = re.sub(r',"keywords":\[[^\]]*\]', "", usage.read_text(encoding="utf-8"))
        usage.write_text(log, encoding="utf-8")
        file = sidecar(bed)
        text = file.read_text(encoding="utf-8")

        def before(i):
            if changed:
                file.write_text(text.replace("how ", f"how{'x' * (i % 7)} ", 1), encoding="utf-8")

        def run(i):
            memory = held if reused else make()
            query = f"reach{reach}" if reach else read.QUERIES[kind](bed, i)
            return memory.recall_outcome(query, stamp=stamped)

        def after(i, got):
            if got.returned != 0 if kind == "miss" else got.returned < 1:
                raise RuntimeError(f"{name} call {i} answered {got.returned}")
            if stamped:
                usage.write_text(log, encoding="utf-8")

        return {"before": before, "run": run, "after": after}

    return {"name": name, "issue": "396", "setup": setup}


ROWS = [
    row(f"queries_{share}_{kind}_{'reused' if reused else 'new'}{'_stamped' if stamped else ''}", share, kind, reused, stamped)
    for share in (27, 100)
    for reused in (False, True)
    for stamped in (False, True)
    for kind in ("rare", "medium", "broad", "miss")
]
ROWS += [
    row(f"queries_reach{reach}_{'reused' if reused else 'new'}", 27, "reach", reused, reach=reach)
    for reused in (False, True)
    for reach in REACH
]
ROWS += [row(f"queries_{share}_changed_rare", share, "rare", True, changed=True) for share in (27, 100)]
