"""Reference side of the G6 prep cases (#316 G6, J94-1): one loop over the skill modules' calls.

`lib/skill_j94.mjs` holds the specs and the Node half; every owning `skill*` suite runs its own
share through `j94Run`. Each case is set up in one directory, run here, the directory deleted
and set up again, and run by the Node half, so both sides see the same absolute paths.

    {"cases": [{"name": str, "dir": str, "env": {name: str|null}, "calls": [call, ...]}]}
        -> {"results": [{"name": str, "steps": [{"r": {"value": <json>} | {"raised", "msg"},
                                                  "files": {relpath: b64 | "->target" | "<dir>"}}]}]}

A call is `{"fn": <name>, ...args}`; paths in it are relative to the case directory unless they
already start with it (`@DIR@` is substituted by the Node half before either side runs). What a
call RAISES is its answer (`{"raised": <class>, "msg": <str(e)>}`), and every step snapshots the
whole directory (a symlink as `->target`, a directory as `<dir>`, an unreadable file as
`<unreadable>`), so a temp left behind or a write into the wrong place shows. The set-up calls
(`write`, `mkdir`, `symlink`, `chmod`) answer null.

`env` is set for the case's calls and put back afterwards; `HOME` defaults to `<dir>/home`.
"""

from __future__ import annotations

import base64
import errno
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import skillaudit as sa
from bantamkit import skillfile as sf
from bantamkit import skillhost as sh
from bantamkit import skillinstall as si
from bantamkit import skillmine as sm
from bantamkit import skillpromote as sp
from bantamkit import skillpropose as spp
from bantamkit import skillreport as sr
from bantamkit.memory import skills as msk


def b64b(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(text: str) -> bytes:
    return base64.b64decode(text)


def plain(v):
    """A frontmatter value as JSON: a non-JSON scalar travels as `{"py": <type name>}`."""
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, int):
        return {"py": "int"}
    if isinstance(v, list):
        return [plain(x) for x in v]
    if isinstance(v, dict):
        return {k: plain(x) for k, x in v.items()}
    return {"py": type(v).__name__}


def doc_out(d) -> dict:
    return {
        "name": d.name,
        "description": d.description,
        "metadata": plain(d.metadata),
        "body": d.body,
    }


def doc_in(o: dict):
    return sf.SkillDoc(
        o["name"], o["description"], dict(o.get("metadata") or {}), o.get("body", "")
    )


def snapshot(root: Path) -> dict[str, str]:
    out: dict[str, str] = {}

    def walk(d: Path) -> None:
        try:
            names = sorted(os.listdir(d))
        except OSError:
            return
        for n in names:
            p = d / n
            rel = p.relative_to(root).as_posix()
            if p.is_symlink():
                out[rel] = "->" + os.readlink(p)
            elif p.is_dir():
                out[rel] = "<dir>"
                walk(p)
            else:
                try:
                    out[rel] = b64b(p.read_bytes())
                except OSError:
                    out[rel] = "<unreadable>"

    walk(root)
    return out


def clean(v):
    """A value as JSON: a non-finite float as `{"float": repr}`, a tuple as a list, a set sorted."""
    if (
        isinstance(v, float)
        and v != v
        or v in (float("inf"), float("-inf"))
        and isinstance(v, float)
    ):
        return {"float": repr(v)}
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    if isinstance(v, (set, frozenset)):
        return sorted(clean(x) for x in v)
    if isinstance(v, dict):
        return {str(k): clean(x) for k, x in v.items()}
    return v


def call(root: Path, c: dict):
    def at(p):
        if p is None:
            return None
        return p if os.path.isabs(p) else str(root / p)

    fn = c["fn"]
    if fn == "write":
        p = Path(at(c["path"]))
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(unb64(c["b64"]))
        return None
    if fn == "mkdir":
        Path(at(c["path"])).mkdir(parents=True, exist_ok=True)
        return None
    if fn == "symlink":
        link = Path(at(c["link"]))
        link.parent.mkdir(parents=True, exist_ok=True)
        os.symlink(c["to"], link)
        return None
    if fn == "chmod":
        os.chmod(at(c["path"]), int(c["mode"], 8))
        return None
    if fn == "parse":
        return doc_out(sf.parse_skill(c["text"]))
    if fn == "validate_text":
        return sf.validate(sf.parse_skill(c["text"]), c.get("dirname"))
    if fn == "validate":
        return sf.validate(doc_in(c["doc"]), c.get("dirname"))
    if fn == "render":
        return sf.render(doc_in(c["doc"]))
    if fn == "hash":
        return sf.canonical_hash(c["text"])
    if fn == "write_dir":
        files = {k: unb64(v) for k, v in c["files"].items()}
        return sf.write_dir_atomic(at(c["target"]), files)
    if fn == "replace_dir":
        files = {k: unb64(v) for k, v in c["files"].items()}
        return str(sf.replace_dir_atomic(at(c["target"]), files, at(c["backups"]), c["now"]))
    if fn == "undo_dir":
        return sf.undo(at(c["backups"]), c["name"], at(c["target"]))
    if fn == "read_state":
        return sf.read_state(at(c["home"]))
    if fn == "write_state":
        return sf.write_state(at(c["home"]), c["state"])
    if fn == "fire":
        store = msk.SkillStore([at(r) for r in c["roots"]], at(c.get("home") or "home"))
        store.candidates([])
        got = msk.SkillStore.fire(c["tokens"], set(c["shown"]), store.offer())
        return None if got is None else got.name
    if fn == "store":
        store = msk.SkillStore([at(r) for r in c["roots"]], at(c.get("home") or "home"))
        skipped: list = []
        names = [f.name for f in store.candidates(skipped)]
        return {"names": names, "skipped": skipped, "count": store.count()}
    if fn == "skill_roots":
        return [str(p) for p in msk.skill_roots(at(c["store"]), at(c["home"]))]
    if fn == "audit_roots":
        a = sa.audit_roots(
            [(label, at(p)) for label, p in c["roots"]],
            enabled=c.get("enabled", []),
            check=c.get("check", "all"),
        )
        return json.loads(a.as_json())
    if fn == "known_skills":
        return sorted(sh.known_skills([at(r) for r in c["roots"]]))
    if fn == "gather":
        now_ms = 1_795_953_600_000  # 2026-11-29T12:00:00.000Z, the harness's NOW
        return sh.ClaudeCodeAdapter().gather(at(c["home"]), at(c.get("cwd")), now_ms).as_dict()
    if fn == "own_roots":
        return [list(x) for x in sr.own_roots(at(c["home"]), at(c.get("cwd")))]
    if fn == "tree_hash":
        return sp.tree_hash(at(c["root"]))
    if fn == "link_path":
        return str(sp.link_path(c["source"]))
    if fn == "repo_key":
        return sm.repo_key(at(c["root"]))
    if fn == "status_line":
        return sm.status_line(at(c["home"]), False)
    if fn == "proposals_path":
        return str(sm.proposals_path(c["home"]))
    if fn == "sr_state_path":
        return str(sr.state_path(c["home"]))
    if fn == "handoff_path":
        return str(spp.handoff_path(c["home"], c["cid"]))
    if fn == "sr_daily":
        sr.daily(str(root / c["home"]), None, "2026-11-29T12:00:00Z")
        return sorted(n for n in os.listdir(root / "h" / ".bantamkit") if n.startswith("skill-audit"))
    if fn == "write_proposals":
        return str(sm.write_proposals(str(root / c["home"]), {"clusters": [], "version": 1}))
    if fn == "remove_dir":
        return si._remove_dir(Path(at(c["target"])))
    if fn == "si_undo":
        return si.undo(c["name"], at(c["home"]))
    if fn == "new_version":
        return si.new_version(c["name"], c["text"], at(c["home"]), c["now"], c["kind"])
    if fn == "promote":
        return sp.promote(
            c["name"], at(c["home"]), at(c.get("cwd")), c["now"], c.get("budget")
        ).as_dict()
    if fn == "demote":
        return sp.demote(c["name"], at(c["home"]))
    if fn == "iso":
        return si._iso(c["ms"])
    if fn == "backup_stamp":
        return sf.backup_stamp(c["now"])
    raise SystemExit(f"unknown j94 fn {fn!r}")


def run_case(case: dict) -> list[dict]:
    root = Path(case["dir"])
    root.mkdir(parents=True, exist_ok=True)
    env = {"HOME": str(root / "home"), **(case.get("env") or {})}
    saved = {k: os.environ.get(k) for k in env}
    for k, v in env.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
    steps = []
    try:
        for c in case["calls"]:
            try:
                answer = {"value": clean(call(root, c))}
            except BaseException as e:  # noqa: BLE001 - what is raised IS the measurement
                answer = {"raised": type(e).__name__, "msg": str(e)}
                if isinstance(e, OSError) and e.errno is not None:
                    answer["errno"] = errno.errorcode.get(e.errno, str(e.errno))
            steps.append({"r": answer, "files": snapshot(root)})
    finally:
        for k, v in saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        # put every mode back so the harness can delete the directory
        for dirpath, dirnames, _ in os.walk(root):
            for n in dirnames:
                p = os.path.join(dirpath, n)
                if not os.path.islink(p):
                    try:
                        os.chmod(p, 0o755)
                    except OSError:
                        pass
    return steps


def main() -> None:
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    results = [{"name": c["name"], "steps": run_case(c)} for c in req["cases"]]
    sys.stdout.write(json.dumps({"pid": os.getpid(), "results": results}))


if __name__ == "__main__":
    main()
