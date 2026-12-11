"""A name rebound on the `updatecheck` shim reaches the decision as it reached the hand-written
module (#316 G9, J97-2).

Every module-level name of the hand-written `bantamkit/updatecheck.py` (e2aabb5f, the last commit
before G9 generated it) that one of its functions read at call time is rebound here one at a time,
and a fixed workload is read under it. The answers are held to what e2aabb5f answered under the
same rebinding (`data/rebinds/e2aabb5f-updatecheck.json`: the workload's answers, and for each name
only the entries the rebinding changed there). The method is `test_shim_rebinds.py`'s (J96-X).
Library names (`Path`, `sys`, `re`, `_stdlib312`) are not rebound, as there.

The JSON is recorded from the e2aabb5f tree, not from this one:

    PYTHONPATH=<e2aabb5f checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds_updatecheck.py OUT

and the record is checked by hand against the rebinding before it is committed. Recording is a
separate command and never a mode of this test.
"""

# ruff: noqa: E501  (one rebinding per line, kept whole to be read as a table)
from __future__ import annotations

import json
import re
import sys
import tempfile
from pathlib import Path

from bantamkit import updatecheck as U

RECORD = Path(__file__).parent / "data" / "rebinds" / "e2aabb5f-updatecheck.json"

RECORDS = {
    "available.json": {"checked_at": "2026-09-19T21:04:11Z", "pypi": {"latest": "0.36.0"}, "npm": {"latest": "0.37.0"}},
    "current.json": {"checked_at": "2026-09-19T21:04:11Z", "pypi": {"latest": " 0.35.1 ", "checked_at": "2026-09-20T00:00:00Z"}},
    "ahead.json": {"checked_at": "2026-09-19", "pypi": {"latest": "0.30"}},
    "vprefix.json": {"checked_at": "2026-09-19", "pypi": {"latest": "v0.40.0"}},
    "nodate.json": {"checked_at": "19 Sep 2026", "pypi": {"latest": "0.36.0"}},
    "notdict.json": ["pypi"],
}


def write_records(root: Path) -> None:
    for name, payload in RECORDS.items():
        (root / name).write_text(json.dumps(payload), encoding="utf-8")
    (root / "broken.json").write_text("{not json", encoding="utf-8")
    (root / ".bantamkit").mkdir()
    (root / ".bantamkit" / "update-check.json").write_text(json.dumps(RECORDS["available.json"]), encoding="utf-8")
    (root / "other").mkdir()
    (root / "other" / ".bantamkit").mkdir()
    (root / "other" / ".bantamkit" / "update-check.json").write_text(json.dumps(RECORDS["ahead.json"]), encoding="utf-8")
    (root / "other" / ".bantamkit" / "alt.json").write_text(json.dumps(RECORDS["current.json"]), encoding="utf-8")


def shape(value: object) -> object:
    if isinstance(value, BaseException):
        return {"raise": type(value).__name__, "msg": str(value)}
    if hasattr(value, "__dataclass_fields__"):
        return [type(value).__name__, repr(value)]
    if isinstance(value, Path):
        return ["Path", str(value)]
    return repr(value)


def call(fn, *args, **kw):  # type: ignore[no-untyped-def]
    try:
        return shape(fn(*args, **kw))
    except Exception as exc:  # noqa: BLE001
        return shape(exc)


def workload(root: Path) -> dict[str, object]:
    out: dict[str, object] = {}
    for name in (*RECORDS, "broken.json", "missing.json"):
        path = root / name
        for installed in ("0.35.1", "0.36.0", "0.40.0"):
            out[f"status {name} {installed}"] = call(U.update_status, installed, path=path)
        out[f"line {name}"] = call(U.update_line, "0.35.1", "pypi", path)
        out[f"npm {name}"] = call(U.update_status, "0.35.1", "npm", path, "CMD")
        out[f"load {name}"] = call(U.load_record, path)
        out[f"read {name}"] = call(U.read_record, path)
    out["status home"] = call(U.update_status, "0.35.1")
    out["line home"] = call(U.update_line, "0.40.0")
    out["load home"] = call(U.load_record)
    out["path"] = call(U.record_path)
    out["command"] = call(U.update_command)
    record = RECORDS["available.json"]
    for source in (U.SOURCE_ABSENT, U.SOURCE_UNREADABLE, U.SOURCE_RECORD, "absent", "unreadable", "record"):
        out[f"decide {source}"] = call(U.decide, "0.35.1", source, record)
    out["decide current"] = call(U.decide, "0.36.0", "record", record, "pypi", "C")
    out["decide ahead"] = call(U.decide, "1.0", "record", record, "npm", "C")
    return out


def _wrap(name, fn):  # type: ignore[no-untyped-def]
    original = getattr(U, name)
    return lambda *a, **k: fn(original, *a, **k)


def _setter(name, make):  # type: ignore[no-untyped-def]
    return lambda: setattr(U, name, make())


def _louder(name):  # type: ignore[no-untyped-def]
    return _setter(name, lambda: getattr(U, name).upper() + "!")


REBINDS = {
    **{name: _louder(name) for name in (
        "SOURCE_ABSENT", "SOURCE_UNREADABLE", "SOURCE_RECORD",
        "STATE_NEVER", "STATE_AVAILABLE", "STATE_CURRENT", "STATE_AHEAD", "STATE_UNREADABLE",
        "UPDATE_NEVER", "UPDATE_UNREADABLE", "PROGRAM", "KEY", "RECORD_DIR",
    )},
    "UPDATE_AVAILABLE": _setter("UPDATE_AVAILABLE", lambda: "NEW {latest} over {installed} via {command}; {{braces}}"),
    "UPDATE_CURRENT": _setter("UPDATE_CURRENT", lambda: "SAME {installed} since {date!r}"),
    "UPDATE_AHEAD": _setter("UPDATE_AHEAD", lambda: "AHEAD {program} {nope}"),
    "RECORD_NAME": _setter("RECORD_NAME", lambda: "alt.json"),
    "_VERSION": _setter("_VERSION", lambda: re.compile(r"v?[0-9.]+$")),
    "_DATE_PREFIX": _setter("_DATE_PREFIX", lambda: re.compile(r"([0-9]+) [A-Z][a-z]+")),
    "_checked_date": _setter("_checked_date", lambda: lambda record, key: "DATE"),
    "_latest_in": _setter("_latest_in", lambda: _wrap("_latest_in", lambda o, record, key: o(record, key) or "9.9.9")),
    "compare_versions": _setter("compare_versions", lambda: lambda installed, latest: -1 if installed < latest else 1),
    "update_command": _setter("update_command", lambda: lambda: "REBOUND --update"),
    "UpdateStatus": _setter("UpdateStatus", lambda: type("XUpdateStatus", (U.UpdateStatus,), {"__module__": "rebinds"})),
    "_home": _setter("_home", lambda: lambda: Path(U._home()) / "other"),
    "record_path": _setter("record_path", lambda: _wrap("record_path", lambda o: o().with_name("alt.json"))),
    "load_record": _setter("load_record", lambda: _wrap("load_record", lambda o, path=None: (o(path)[0], {"pypi": {"latest": "0.1", "checked_at": "2020-01-01"}}))),
    "decide": _setter("decide", lambda: _wrap("decide", lambda o, i, s, r, k="pypi", c=None: o(i, s, r, k, "WRAPPED"))),
    "update_status": _setter("update_status", lambda: _wrap("update_status", lambda o, i, k="pypi", p=None, c=None: o(i, k, p, c).__class__("x", "y"))),
}


def _scrub(value: object, root: Path) -> object:
    text = json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>")
    return json.loads(text.replace(json.dumps(sys.executable)[1:-1], "<PYTHON>"))


def answers() -> dict[str, object]:
    """Each rebinding's workload answers, and `(none)` and `(restored)`'s."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        write_records(root)
        saved = dict(vars(U))
        try:
            U._home = lambda: root  # type: ignore[assignment]
            base = dict(vars(U))
            out = {"(none)": _scrub(workload(root), root)}
            for name, rebind in REBINDS.items():
                rebind()
                out[name] = _scrub(workload(root), root)
                for key in list(vars(U)):
                    if key not in base:
                        delattr(U, key)
                for key, value in base.items():
                    if vars(U).get(key) is not value:
                        setattr(U, key, value)
            out["(restored)"] = _scrub(workload(root), root)
            return out
        finally:
            for key, value in saved.items():
                if vars(U).get(key) is not value:
                    setattr(U, key, value)


def test_every_updatecheck_rebinding_reaches_the_decision_as_at_e2aabb5f() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    got = answers()
    assert got["(restored)"] == got["(none)"], "a rebinding outlived its restore"
    assert got["(none)"] == record["(none)"], "the workload's own answers moved"
    wrong = {}
    for name in record:
        if name == "(none)":
            continue
        want = record[name]
        have = {key: got[name].get(key) for key in want}
        if have != want:
            wrong[name] = sorted(key for key in want if have[key] != want[key])
    assert not wrong, f"rebinding no longer reaches the decision as at e2aabb5f: {wrong}"


def test_the_record_holds_a_change_for_each_reaching_name() -> None:
    """Each name below changed e2aabb5f's answers (so this file would see it ignored); `KEY`
    changed nothing there (every default was bound when the function was defined), and changes
    nothing here either."""
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    inert = sorted(name for name in record if name != "(none)" and not record[name])
    assert inert == ["KEY"]
    assert set(record) == {"(none)", *REBINDS}
    got = answers()
    assert got["KEY"] == got["(none)"]


# The public names (no leading underscore, not a module) the hand-written module had at e2aabb5f,
# measured with vars().
BASE_PUBLIC = (
    "Any KEY PROGRAM Path RECORD_DIR RECORD_NAME SOURCE_ABSENT SOURCE_RECORD SOURCE_UNREADABLE "
    "STATES STATE_AHEAD STATE_AVAILABLE STATE_CURRENT STATE_NEVER STATE_UNREADABLE UPDATE_AHEAD "
    "UPDATE_AVAILABLE UPDATE_CURRENT UPDATE_NEVER UPDATE_UNREADABLE UpdateStatus annotations "
    "compare_versions dataclass decide load_record read_record record_path update_command "
    "update_line update_status"
).split()


def test_every_public_name_of_the_hand_written_module_is_still_there() -> None:
    import types

    public = sorted(
        n for n, v in vars(U).items() if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC)


def record() -> dict[str, object]:
    """What the JSON holds: `(none)`'s answers whole, and for each rebinding only the entries it
    changed (an empty dict: it changed none)."""
    got = answers()
    out: dict[str, object] = {"(none)": got["(none)"]}
    plain = got["(none)"]
    for name in REBINDS:
        out[name] = {key: value for key, value in got[name].items() if plain.get(key) != value}  # type: ignore[union-attr]
    return out


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(record(), indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
