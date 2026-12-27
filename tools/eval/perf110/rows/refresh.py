"""The Python half of refresh.mjs: the same rows over `runtime-py/src` of the arm's tree. A tree marked
`.perf110-split` has the generated index's functions wrapped with timers at run time; one marked `.perf110-nowords`
has its `words` shards left empty. No source file is patched."""

import json
import os
import re
import time
from pathlib import Path

WARMUP_SEEN = 3
NEW_NAME = "merge-bench-new-fact"


class Split:
    """Exclusive time per part, only between start() and stop()."""

    def __init__(self):
        self.on, self.t, self.stack, self.mark = False, {}, [], 0

    def lap(self):
        now = time.perf_counter_ns()
        if self.stack:
            top = self.stack[-1]
            self.t[top] = self.t.get(top, 0) + (now - self.mark) / 1e6
        self.mark = now

    def start(self):
        self.on, self.t, self.stack = True, {}, []

    def stop(self):
        self.on = False
        return self.t

    def wrap(self, part, f):
        def timed(*args, **kwargs):
            if not self.on:
                return f(*args, **kwargs)
            self.lap()
            self.stack.append(part)
            try:
                return f(*args, **kwargs)
            finally:
                self.lap()
                self.stack.pop()

        return timed


METHODS = {
    "statHead": "stat_head", "dirMtime": "stat_dir", "load": "load_head", "shard": "load_shard", "check": "check_docs",
    "listing": "listing", "statListing": "stats", "patch": "patch_other", "parse": "parse", "derive": "derive_other",
    "write": "write_other",
}
GLOBALS = {
    "_complete_tail": "load_tail", "_derived_key": "derived_key", "_columns": "columns", "encode_segments": "encode",
    "_print_of": "hashes", "dump_index": "text", "replace_file": "write_files", "tokenize_v2": "tokenise", "tokens": "tokenise",
}


def instrument(tree):
    from bantamkit._generated import hotindex as g

    if (Path(tree) / ".perf110-nowords").exists():
        g.tokens = lambda text, *_: []
    if not (Path(tree) / ".perf110-split").exists():
        return None
    split = Split()
    for name, part in GLOBALS.items():
        setattr(g, name, split.wrap(part, getattr(g, name)))
    for name, part in METHODS.items():
        setattr(g.HotIndex, name, split.wrap(part, getattr(g.HotIndex, name)))
    return split


def snapshot(directory):
    return {p.name: (p.stat().st_ino, p.read_bytes()) for p in Path(directory).iterdir() if p.name.endswith(".json")}


def written(before, after):
    out = {}
    for f, (ino, data) in after.items():
        fam = "postings" if ".postings-" in f else "words" if ".words-" in f else "head"
        g = out.setdefault(fam, dict(files=0, bytes=0, written=0, writtenBytes=0, changed=0, terms=0, termsChanged=0))
        was = before.get(f)
        g["files"] += 1
        g["bytes"] += len(data)
        if was and was == (ino, data):
            continue
        g["written"] += 1
        g["writtenBytes"] += len(data)
        g["changed"] += not was or was[1] != data
        if fam != "head":
            a = json.loads(was[1])["terms"] if was else {}
            b = json.loads(data)["terms"]
            for term in set(a) | set(b):
                g["terms"] += 1
                g["termsChanged"] += a.get(term) != b.get(term)
    return out


def atomic(path, text):
    tmp = Path(f"{path}.bench-tmp")
    tmp.write_bytes(text.encode())
    os.replace(tmp, path)


def make(kind, cold):
    row_name = f"refresh_{kind}{'_cold' if cold else ''}"

    def setup(ctx):
        from bantamkit.memory.store import MemoryStore

        split = instrument(ctx.tree)
        bed = ctx.bed
        index = MemoryStore(bed.store, index_budget=bed.indexBudget).index()
        index.refresh("fast")
        index_dir = Path(bed.home) / ".bantamkit" / "index"
        names = sorted(bed.names)
        target = names[len(names) // 2]

        def fact(n):
            return Path(bed.store) / "facts" / f"{n}.md"

        original = fact(target).read_bytes().decode()

        def sub(pattern, line, text):
            return re.sub(pattern, lambda _: line, text, count=1, flags=re.MULTILINE)

        def description(i):
            other = fact(names[(i * 7 + 1) % len(names)]).read_bytes().decode()
            return f"{re.search(r'^description: (.*)$', other, re.MULTILINE)[1]} qz{i}"

        state = {"snap": None, "total": 0.0, "parts": None, "calls": 0}

        def before(i):
            if kind == "new":
                text = sub(r"^name: .*$", f"name: {NEW_NAME}", original)
                atomic(fact(NEW_NAME), sub(r"^description: .*$", f"description: {description(i)}", text))
            elif kind == "desc":
                atomic(fact(target), sub(r"^description: .*$", f"description: {description(i)}", original))
            else:
                stripped = original.rstrip("\n")
                atomic(fact(target), f"{stripped}\nappended body line {i}\n")
            if cold:
                index.invalidate()
            state["snap"] = snapshot(index_dir) if state["calls"] < WARMUP_SEEN else None

        def run(i):
            if split:
                split.start()
            t0 = time.perf_counter_ns()
            got = index.refresh("fast")
            state["total"] = (time.perf_counter_ns() - t0) / 1e6
            state["parts"] = split.stop() if split else None
            return got

        def after(i, got):
            if got != "patched":
                raise RuntimeError(f"refresh answered {got}")
            if len(index.skipped):
                raise RuntimeError(f"skipped {index.skipped}")
            line = {
                "tree": Path(ctx.tree).name, "lang": "python", "profile": bed.profile, "row": row_name,
                "call": state["calls"], "total": state["total"], "parts": state["parts"],
            }
            if state["snap"] is not None:
                line["files"] = written(state["snap"], snapshot(index_dir))
            if os.environ.get("SPLIT_OUT"):
                with open(os.environ["SPLIT_OUT"], "a", encoding="utf-8") as f:
                    f.write(json.dumps(line, separators=(",", ":")) + "\n")
            state["calls"] += 1
            if kind == "new":
                fact(NEW_NAME).unlink()
            else:
                atomic(fact(target), original)
            index.refresh("fast")

        return {"before": before, "run": run, "after": after}

    return {"name": row_name, "issue": "400", "profiles": ["real", "k1", "k10"], "setup": setup}


ROWS = [make("new", False), make("desc", False), make("body", False), make("new", True)]
