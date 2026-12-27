#!/usr/bin/env python3
"""run.mjs for the Python runtime: the same options, arms, order and JSON lines. An arm's rows import
`runtime-py/src` of that arm's tree; beds are made by profiles.mjs with the base tree."""

import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import counters  # noqa: E402


def load_rows(path):
    spec = importlib.util.spec_from_file_location("bench_rows", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.ROWS


def quantile(ordered, q):
    at = (len(ordered) - 1) * q
    lo = int(at)
    return ordered[lo] + (ordered[min(lo + 1, len(ordered) - 1)] - ordered[lo]) * (at - lo)


def worker(job):
    bed = SimpleNamespace(**job["bed"])
    src = Path(job["tree"]) / "runtime-py" / "src"
    state = {"counting": False, "child": None}
    import bantamkit

    if not Path(bantamkit.__file__).resolve().is_relative_to(src.resolve()):
        raise SystemExit(f"bantamkit imported from {bantamkit.__file__}, not from the arm's tree")

    def spawn(args, input="", env=None):
        """A whole process of the arm's tree: `args` after `python`, starting with `-m module`."""
        file = Path(bed.dir) / "child-counts.json"
        pre = [str(HERE / "counters.py")] if state["counting"] else []
        more = dict(env or {})
        if state["counting"]:
            more["BENCH_COUNT_FILE"] = str(file)
        got = subprocess.run(
            [sys.executable, *pre, *args], input=input, cwd=bed.project, env={**os.environ, **more},
            check=False, capture_output=True, encoding="utf-8",
        )
        if got.returncode:
            raise RuntimeError(f"{args} exited {got.returncode}: {got.stderr}")
        if state["counting"]:
            state["child"] = json.loads(file.read_text(encoding="utf-8"))
        return got.stdout

    ctx = SimpleNamespace(tree=job["tree"], bed=bed, spawn=spawn)
    row = load_rows(job["file"])[job["index"]]["setup"](ctx)
    i = 0

    # The counted call is always call 0, so the counters do not depend on how many calls came before.
    def once(timed):
        nonlocal i
        k = 0 if state["counting"] else i
        i += 1
        if "before" in row:
            row["before"](k)
        if state["counting"]:
            counters.reset()
        t0 = time.perf_counter_ns()
        out = row["run"](k)
        ms = (time.perf_counter_ns() - t0) / 1e6
        got = (state["child"] or counters.snapshot()) if state["counting"] else None
        if "after" in row:
            row["after"](k, out)
        return ms if timed else got

    real_out = sys.stdout
    for line in sys.stdin:
        cmd, _, count = line.strip().partition(" ")
        value = None
        if cmd == "warm":
            for _ in range(int(count)):
                once(True)
        elif cmd == "time":
            for _ in range(int(count)):
                once(True)
            value = once(True)
        elif cmd == "count":
            state["counting"] = True
            counters.install()
            value = once(False)
        else:
            break
        real_out.write(f"@@{json.dumps(value)}\n")
        real_out.flush()


class Worker:
    def __init__(self, job, env, cwd):
        self.p = subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "--worker", json.dumps(job)],
            env=env, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
        )

    def ask(self, line):
        self.p.stdin.write(line + "\n")
        self.p.stdin.flush()
        while True:
            got = self.p.stdout.readline()
            if not got:
                raise RuntimeError(f"worker exited {self.p.wait()}")
            if got.startswith("@@"):
                return json.loads(got[2:])

    def stop(self):
        if self.p.poll() is None:
            try:
                self.p.stdin.close()
            except BrokenPipeError:
                pass
        self.p.wait()


def arm_env(home, tree, cache):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BANTAMKIT_", "CLAUDE", "BENCH_", "PYTHON"))}
    return {**env, "HOME": home, "PYTHONPATH": str(Path(tree) / "runtime-py" / "src"), "PYTHONPYCACHEPREFIX": str(cache)}


def main():
    if sys.argv[1:2] == ["--worker"]:
        return worker(json.loads(sys.argv[2]))
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--work", required=True)
    ap.add_argument("--arm", action="append", required=True, help="name=TREE; one must be base")
    ap.add_argument("--rows", default="proof", help="rows/<topic>.py or a path")
    ap.add_argument("--row")
    ap.add_argument("--profile", default="real")
    ap.add_argument("--n", type=int, default=40)
    ap.add_argument("--warmup", type=int, default=10)
    ap.add_argument("--wake", type=int, default=1)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--out")
    o = ap.parse_args()
    arms = [(n, str(Path(t).resolve())) for n, _, t in (a.partition("=") for a in o.arm)]
    base = next((t for n, t in arms if n == "base"), None)
    if base is None:
        ap.error("--arm base=TREE is needed")
    for name, tree in arms:
        if not (Path(tree) / "runtime-py" / "src" / "bantamkit").is_dir():
            ap.error(f"arm {name}: no runtime-py/src in {tree}")
    arms.insert(1, ("base-aa", base))
    work = Path(o.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    only = o.row.split(",") if o.row else None
    summary = []
    for profile in o.profile.split(","):
        for spec in o.rows.split(","):
            file = Path(spec).resolve() if any(c in spec for c in "/.") else HERE / "rows" / f"{spec}.py"
            for index, row in enumerate(load_rows(file)):
                if (only and row["name"] not in only) or ("profiles" in row and profile not in row["profiles"]):
                    continue
                running = []
                try:
                    for name, tree in arms:
                        d = work / f"bed-{name}"
                        subprocess.run(
                            ["node", str(HERE / "profiles.mjs"), "--dir", str(d), "--tree", base,
                             "--profile", profile, "--seed", str(o.seed)],
                            check=True, stdout=subprocess.DEVNULL,
                        )
                        bed = json.loads((d / "bed.json").read_text(encoding="utf-8"))
                        job = {"file": str(file), "index": index, "tree": tree, "bed": bed}
                        running.append((name, Worker(job, arm_env(bed["home"], tree, work / "pycache"), bed["project"]), d, []))
                    for _, w, _, _ in running:
                        w.ask(f"warm {o.warmup}")
                    for rnd in range(o.n):
                        for k in range(len(running)):
                            _, w, _, times = running[(rnd + k) % len(running)]
                            times.append(w.ask(f"time {o.wake}"))
                    baseline = None
                    for name, w, _, times in running:
                        t = sorted(times)
                        line = {
                            "row": row["name"], "issue": row["issue"], "lang": "python", "profile": profile,
                            "arm": name, "n": len(t), "p50": round(quantile(t, 0.5), 4),
                            "p95": round(quantile(t, 0.95), 4), "counters": w.ask("count"),
                        }
                        baseline = baseline or line
                        text = json.dumps(line, separators=(",", ":"))
                        print(text, flush=True)
                        if o.out:
                            with open(o.out, "a", encoding="utf-8") as f:
                                f.write(text + "\n")
                        summary.append((line, baseline))
                finally:
                    for _, w, d, _ in running:
                        w.stop()
                        shutil.rmtree(d, ignore_errors=True)
    if not summary:
        raise SystemExit("no row ran")
    print("row | profile | arm | p50 ms | p95 ms | p50 against base", file=sys.stderr)
    for line, b in summary:
        diff = line["p50"] - b["p50"]
        d = "" if line is b else f"{diff / b['p50'] * 100:+.1f}% ({diff:+.3f} ms){' A/A' if line['arm'] == 'base-aa' else ''}"
        print(f"{line['row']} | {line['profile']} | {line['arm']} | {line['p50']} | {line['p95']} | {d}", file=sys.stderr)


if __name__ == "__main__":
    main()
