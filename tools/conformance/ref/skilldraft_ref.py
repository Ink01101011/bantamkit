"""Reference side of the `skill-draft` conformance suite (#206 Task 6).

Imports `bantamkit.skilldraft` rather than copying it. The Node half runs the same ops
against `runtime-ts/dist/skilldraft.js`. Every drafter is a stub: sampling is a function
here, the endpoint is the suite's stub server in its own process. Every fixture is synthetic.

Protocol: one JSON request on stdin, one JSON response on stdout.

    {"bundles": [record, ...],
     "unfence": [str, ...],
     "gates": [{"text", "record", "home", "cwd"}, ...],
     "env": [{"url": str | null, "model": str | null, "sampling": bool}, ...],
     "drafts": [{"record", "home", "cwd", "now",
                 "chain": [{"kind": "sampling" | "plain", "answer": str | int | null,
                            "fail": bool, "absent": bool}
                           | {"kind": "endpoint", "url": str} | {"kind": "endpoint-none"}
                           | {"kind": "host"}]}, ...],
     "generated": bool}
      -> {"bundles": [{"json", "system", "user", "sha"}, ...],
          "unfence": [str, ...],
          "gates": [{"ok", "reasons", "name"}, ...],
          "env": [{"active", "chain"}, ...],
          "drafts": [{"outcome", "sampling", "log"}, ...]}

`log` is the drafts log's bytes as base64 (absent: null).
"""

from __future__ import annotations

import base64
import errno
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import skilldraft as sd


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def run_bundle(record: dict) -> dict:
    b = sd.bundle(record)
    system, user = sd.prompt(b)
    return {
        "json": sd.bundle_json(b),
        "system": system,
        "user": user,
        "sha": sd.prompt_sha256(b),
    }


def run_gate(case: dict) -> dict:
    g = sd.gate(case["text"], sd.bundle(case["record"]), case["home"], case["cwd"])
    return {"ok": g.ok, "reasons": g.reasons, "name": None if g.doc is None else g.doc.name}


def run_env(case: dict) -> dict:
    saved = {k: os.environ.get(k) for k in (sd.LLM_URL_ENV, sd.LLM_MODEL_ENV)}
    try:
        for key, value in ((sd.LLM_URL_ENV, case["url"]), (sd.LLM_MODEL_ENV, case["model"])):
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        send = (lambda s, u: "x") if case["sampling"] else None
        return {
            "active": sd.active_drafter(case["sampling"]),
            "chain": [d.label for d in sd.default_chain(send)],
        }
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


class Plain:
    """J103-H1: a hand-written drafter (not a bantamkit class), as a caller may pass one; it
    raises a plain Python exception where the Node half throws a TypeError."""

    label = "plain stub"

    def __init__(self, link: dict, calls: list[str]) -> None:
        self.link, self.calls = link, calls

    def ask(self, system: str, user: str) -> str:
        self.calls.append(hashlib.sha256(f"{system}\0{user}".encode()).hexdigest())
        if self.link.get("fail"):
            raise RuntimeError("plain refused")
        return self.link.get("answer")  # type: ignore[return-value]


def generated() -> dict:
    """J103-H1: whether the walks this reference runs are the generated ones."""
    from bantamkit._generated import skilldraftcore as g
    from bantamkit._generated import skillinstallcore as gi

    return {
        "classes": sd.HostAgentDrafter is getattr(g, "HostAgentDrafter", None)
        and sd.SamplingDrafter is getattr(g, "SamplingDrafter", None)
        and sd.Unreachable is getattr(g, "Unreachable", None),
        "draft": hasattr(g, "draft"),
        "improve": hasattr(g, "improve"),
        "improveStep": hasattr(gi, "improve_step"),
    }


def run_draft(case: dict) -> dict:
    calls: list[str] = []
    chain = []
    for link in case["chain"]:
        if link["kind"] == "sampling":
            if link.get("absent"):
                chain.append(sd.SamplingDrafter(None))
                continue

            def send(system: str, user: str, link: dict = link) -> str:
                calls.append(hashlib.sha256(f"{system}\0{user}".encode()).hexdigest())
                if link.get("fail"):
                    raise RuntimeError("sampling refused")
                return link.get("answer")  # type: ignore[return-value]

            chain.append(sd.SamplingDrafter(send))
        elif link["kind"] == "endpoint":
            chain.append(sd.EndpointDrafter(link["url"], "m1", max_retries=1))
        elif link["kind"] == "endpoint-none":
            chain.append(sd.EndpointDrafter("", ""))
        elif link["kind"] == "plain":
            chain.append(Plain(link, calls))
        else:
            chain.append(sd.HostAgentDrafter())
    out = sd.draft(case["record"], chain, case["home"], case["cwd"], case["now"])
    handoff = None
    if out.handoff is not None:
        handoff = {
            "bundle": sd.bundle_json(out.handoff["bundle"]),
            "instructions": out.handoff["instructions"],
            "target": out.handoff["target"],
        }
    log = sd.drafts_log(case["home"])
    return {
        "outcome": {
            "drafter": out.drafter,
            "ok": out.ok,
            "text": out.text,
            "reasons": out.reasons,
            "unreachable": out.unreachable,
            "handoff": handoff,
        },
        "sampling": calls,
        "log": b64(log.read_bytes()) if log.exists() else None,
    }


def run_edge(case: dict) -> dict:
    """J94-7 (#316 G6): the edges generating `skilldraftcore` moved toward Node (the suite says
    which), each answered here as the suite's Node half answers it."""
    op = case["op"]
    if op == "tmpgate":
        saved = {k: os.environ.get(k) for k in ("TMPDIR", "TMP", "TEMP")}
        try:
            for key in ("TMP", "TEMP"):
                os.environ.pop(key, None)
            os.environ["TMPDIR"] = case["tmpdir"]
            try:
                g = sd.gate(case["text"], sd.bundle(case["record"]), case["home"], case["cwd"])
            except OSError as e:
                return {"raised": errno.errorcode.get(e.errno, str(e.errno))}
            return {"ok": g.ok, "reasons": g.reasons}
        finally:
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
    if op == "paths":
        return {
            "log": str(sd.drafts_log(case["home"])),
            "target": sd.target_root({"level": "project", "top": case["home"]}, case["home"]),
        }
    if op == "logwalk":
        sd.draft({"id": "c"}, [], case["home"], None, case["now"])
        return {k: os.path.exists(p) for k, p in case["probe"].items()}
    if op == "bundle":
        return {"json": sd.bundle_json(sd.bundle(case["record"]))}
    if op == "counts":
        counts = case["counts"]
        if case.get("floats"):  # J94-RF: text lifted to float, as the suite lifts it with Number
            counts = {k: float(v) for k, v in counts.items()}
        user = sd.improve_prompt(["narrow"], "x", sd.bundle({}), counts)[1]
        return {"line": next(x for x in user.split("\n") if x.startswith("The counts:"))}
    raise ValueError(op)


def edge(case: dict) -> dict:
    """`run_edge`, a raise answered as its class (so a moved edge fails its case, not the run)."""
    try:
        return run_edge(case)
    except Exception as e:  # noqa: BLE001 - the answer is the raise
        return {"raisedPython": type(e).__name__}


def main() -> None:
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    json.dump(
        {
            "bundles": [run_bundle(r) for r in request.get("bundles", [])],
            "unfence": [sd.unfence(t) for t in request.get("unfence", [])],
            "gates": [run_gate(c) for c in request.get("gates", [])],
            "env": [run_env(c) for c in request.get("env", [])],
            "drafts": [run_draft(c) for c in request.get("drafts", [])],
            "edges": [edge(c) for c in request.get("edges", [])],
            "generated": generated() if request.get("generated") else None,
        },
        sys.stdout,
    )


if __name__ == "__main__":
    main()
