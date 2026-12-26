"""Reference side of the `repomap` suite's J96-3 block: calls at the edges of the walk and the options.

`repomap.py` is a shim over the generated module since #316 G8 (J96-3), so this runs the generated
code with the shim's Python answers on top (`lib/repomap_j96.mjs` names each probe and why).

Protocol: one JSON request on stdin, `{"root": <scratch tree>, "probes": [<name>, ...]}`; one JSON
response on stdout, `{"out": {<name>: {"ok": <answer>} | {"raise": "<class>: <message>"}}}`. The
scratch root is written `<root>` in every answer, so a literal holds across runs.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import repomap


def answer(result: object, root: str) -> object:
    if isinstance(result, repomap.RepoMap):
        value: object = {
            "text": result.text,
            "ranked": [[e.path, e.rank_units] for e in result.ranked],
            "nodes": result.nodes,
            "budget": result.budget,
            "damping": result.damping,
            "iterations": result.iterations,
            "perFile": result.per_file,
        }
    else:
        value = result
    return json.loads(json.dumps(value).replace(json.dumps(root)[1:-1], "<root>"))


def probes(root: str) -> dict:
    tree = Path(root)
    return {
        "root-through-a-link-then-dotdot": lambda: repomap.repo_map(os.path.join(root, "other", "link", "..")),
        "walk-through-a-link-then-dotdot": lambda: repomap.walk_sources(os.path.join(root, "other", "link", "..")),
        "files-absolute-entry": lambda: repomap.repo_map(tree / "real", files=[str(tree / "other" / "c.py"), "a.py"]),
        "files-entry-through-a-link-then-dotdot": lambda: repomap.repo_map(tree / "other", files=["link/../top.py", "c.py"]),
        "walk-through-a-link-into-a-subdir-then-dotdot-twice": lambda: repomap.walk_sources(
            os.path.join(root, "other", "link") + "/sub/../.."
        ),
        "files-absolute-entry-through-a-link-then-dotdot": lambda: repomap.repo_map(
            tree / "real", files=[f"{root}/other/link/../top.py", "a.py"]
        ),
        # The omissions, whose `size` is where the two differ (the listing is the same).
        "files-entry-with-a-trailing-slash": lambda: [
            [o.subject, o.count, o.size] for o in repomap.repo_map(tree / "real", files=["a.py/", "a.py"]).omissions
        ],
        "root-holding-a-nul": lambda: repomap.repo_map(root + "/\x00x"),
        "walk-holding-a-nul": lambda: repomap.walk_sources(root + "/\x00x"),
        "files-entry-holding-a-nul": lambda: repomap.repo_map(tree / "real", files=["a\x00.py", "a.py"]),
        "budget-null": lambda: repomap.repo_map(tree / "real", budget=None),
        "damping-null": lambda: repomap.repo_map(tree / "real", damping=None),
        "iterations-null": lambda: repomap.repo_map(tree / "real", iterations=None),
        "per-file-null": lambda: repomap.repo_map(tree / "real", per_file=None),
        "iterations-2.5": lambda: repomap.repo_map(tree / "real", iterations=2.5),
        "per-file-1.5": lambda: repomap.repo_map(tree / "real", per_file=1.5),
        "budget-null-empty-tree": lambda: repomap.repo_map(tree / "missing", budget=None),
        # Agreeing: each is spelled the way both runtimes join it the same.
        "root-trailing-slash": lambda: repomap.repo_map(root + "/real/"),
        "root-double-slash": lambda: repomap.repo_map(root + "//real"),
        "root-dotdot-plain": lambda: repomap.repo_map(os.path.join(root, "real", "..", "other")),
        "root-dotdot-under-a-missing-dir": lambda: repomap.repo_map(os.path.join(root, "nope", "..", "real")),
        "root-a-link": lambda: repomap.repo_map(os.path.join(root, "other", "link")),
        "files-dot-and-double-slash": lambda: repomap.repo_map(tree / "real", files=["./a.py", "sub//b.py"]),
        "files-plain-dotdot": lambda: repomap.repo_map(tree / "real", files=["../other/c.py", "a.py"]),
        "files-a-directory-and-under-a-file": lambda: repomap.repo_map(tree / "real", files=["sub", "notdir/x.py", "a.py"]),
        "per-file-2.0": lambda: repomap.repo_map(tree / "real", per_file=2.0),
        "iterations-negative": lambda: repomap.repo_map(tree / "real", iterations=-3),
        "iterations-2.5-empty-tree": lambda: repomap.repo_map(tree / "missing", iterations=2.5),
        "per-file-1.5-nothing-to-cut": lambda: repomap.repo_map(tree / "other", per_file=1.5),
        # J103-AY (J103-AR m4): one ill-typed option call of each kind.
        "budget-a-string": lambda: repomap.repo_map(tree / "real", budget="3"),
        "budget-a-string-empty-tree": lambda: repomap.repo_map(tree / "missing", budget="3"),
        "damping-a-list": lambda: repomap.repo_map(tree / "real", damping=[]),
        "damping-nan": lambda: repomap.repo_map(tree / "real", damping=float("nan")),
        "iterations-a-mapping": lambda: repomap.repo_map(tree / "real", iterations={}),
        "iterations-nan": lambda: repomap.repo_map(tree / "real", iterations=float("nan")),
        "iterations-2.0": lambda: repomap.repo_map(tree / "real", iterations=2.0),
        "per-file-a-string": lambda: repomap.repo_map(tree / "real", per_file="x"),
        "per-file-nan": lambda: repomap.repo_map(tree / "real", per_file=float("nan")),
    }


def main() -> None:
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    root = request["root"]
    table = probes(root)
    out = {}
    for name in request["probes"]:
        try:
            out[name] = {"ok": answer(table[name](), root)}
        except Exception as e:  # noqa: BLE001 - the class and message ARE the answer
            out[name] = {"raise": f"{type(e).__name__}: {e}"}
    sys.stdout.write(json.dumps({"out": out}))


if __name__ == "__main__":
    main()
