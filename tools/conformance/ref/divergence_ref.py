"""Reference side of the `memory-divergence` conformance suite (#316, J103-K1).

Imports `bantamkit.memory.divergence` and lets the real code answer; the Node half is the
dispatcher in `tools/conformance/suites/memory-divergence.mjs` over the same calls
(`tools/conformance/lib/divergence_beds.mjs` builds the beds and the call list).

    {"calls": [call, ...]} -> {"results": [json, ...]}

    {"fn": "parse_fact", "path": p}                    the fact, or the error
    {"fn": "read_store", "root": p}                    [facts, unparseable], or the error
    {"fn": "compare_stores", "a": p|null, "b": p|null, "start"?: p|null}   the report
    {"fn": "store_availability", "root": p}            the availability
    {"fn": "bantamkit_store_availability", "start": p|null}
    {"fn": "bantamkit_store_root", "start": p|null}    str(path), or the error
    {"fn": "native_store_root", "start": p|null}       str(path), or the error
    {"fn": "explain", "report": {...}}                 a hand-built report's summary and explain()

Each call may carry `env` (a variable -> a value, or null to unset it, for that call only) and
`cwd`. An error is `{"error": kind, "message": str(e)}`, kind one of `MemoryValidationError`,
`OSError`, `UnicodeDecodeError`, `RuntimeError` or the class name. Strings travel as JSON, so a
lone surrogate survives both ways (`g3_ref.py`). stdin is decoded as UTF-8 explicitly (#249).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit.memory import divergence as dv
from bantamkit.memory.store import MemoryValidationError


def _error(e: BaseException) -> dict:
    if isinstance(e, MemoryValidationError):
        kind = "MemoryValidationError"
    elif isinstance(e, OSError):
        kind = "OSError"
    elif isinstance(e, UnicodeDecodeError):
        kind = "UnicodeDecodeError"
    elif isinstance(e, RuntimeError):
        kind = "RuntimeError"
    else:
        kind = type(e).__name__
    return {"error": kind, "message": str(e)}


def _fact(f) -> dict:
    return {"name": f.name, "description": f.description, "type": f.type, "body": f.body,
            "shape": f.shape, "path": f.path}


def _bad(u) -> dict:
    return {"path": u.path, "reason": u.reason}


def _report(r) -> dict:
    return {
        "a_root": r.a_root, "b_root": r.b_root, "a_count": r.a_count, "b_count": r.b_count,
        "only_in_a": list(r.only_in_a), "only_in_b": list(r.only_in_b),
        "body_differs": [{"name": d.name, "a_path": d.a_path, "b_path": d.b_path,
                          "a_bytes": d.a_bytes, "b_bytes": d.b_bytes} for d in r.body_differs],
        "description_differs": [{"name": d.name, "a_path": d.a_path, "b_path": d.b_path,
                                 "a_description": d.a_description,
                                 "b_description": d.b_description}
                                for d in r.description_differs],
        "unparseable": [_bad(u) for u in r.unparseable],
        "clean": r.clean, "summary": r.summary(), "explain": r.explain(),
    }


def _availability(a) -> dict:
    return {"root": a.root, "state": a.state, "reason": a.reason, "present": a.present}


def _built(rep: dict):
    return dv.DivergenceReport(
        a_root=rep["a_root"], b_root=rep["b_root"], a_count=rep["a_count"], b_count=rep["b_count"],
        only_in_a=list(rep["only_in_a"]), only_in_b=list(rep["only_in_b"]),
        body_differs=[dv.BodyDiff(**d) for d in rep["body_differs"]],
        description_differs=[dv.DescriptionDiff(**d) for d in rep["description_differs"]],
        unparseable=[dv.UnparseableFact(**u) for u in rep["unparseable"]],
    )


def _answer(c: dict):
    fn = c["fn"]
    if fn == "parse_fact":
        return _fact(dv.parse_fact(c["path"]))
    if fn == "read_store":
        facts, bad = dv.read_store(c["root"])
        return [[_fact(f) for f in facts], [_bad(u) for u in bad]]
    if fn == "compare_stores":
        return _report(dv.compare_stores(c.get("a"), c.get("b"), start=c.get("start")))
    if fn == "store_availability":
        return _availability(dv.store_availability(c["root"]))
    if fn == "bantamkit_store_availability":
        return _availability(dv.bantamkit_store_availability(c.get("start")))
    if fn == "bantamkit_store_root":
        root = dv.bantamkit_store_root(c.get("start"))
        return {"type": type(root).__name__, "path": str(root)}
    if fn == "native_store_root":
        root = dv.native_store_root(c.get("start"))
        return {"type": type(root).__name__, "path": str(root)}
    if fn == "explain":
        r = _built(c["report"])
        return {"clean": r.clean, "summary": r.summary(), "explain": r.explain()}
    raise ValueError(f"unknown fn {fn}")


def _call(c: dict):
    saved = {k: os.environ.get(k) for k in (c.get("env") or {})}
    cwd = os.getcwd()
    try:
        for k, v in (c.get("env") or {}).items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        if c.get("cwd"):
            os.chdir(c["cwd"])
        try:
            return _answer(c)
        except Exception as e:  # noqa: BLE001 -- every error is an answer here
            return _error(e)
    finally:
        os.chdir(cwd)
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


def main() -> None:
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.write(json.dumps({"results": [_call(c) for c in req["calls"]]}))


if __name__ == "__main__":
    main()
