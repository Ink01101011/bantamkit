"""A name rebound on the `selfupdate` shim reaches `--update`'s report as it reached the
hand-written module (#316 G9, J97-5).

Every module-level name of the hand-written `bantamkit/selfupdate.py` (dfa1f2b3, the last commit
before G9 generated its decision) that one of its functions read at call time is rebound here one
at a time, and a fixed workload is read under it: `update` over every arm with a stub index answer,
a stub installer and a stub read-back (nothing is fetched or installed), `latest_from_index_payload`
over good and garbage answers, the record the report writes (under a scratch home), and the pure
helpers. The answers are held to what dfa1f2b3 answered under the same rebinding
(`data/rebinds/dfa1f2b3-selfupdate.json`: the workload's answers, and for each name only the
entries the rebinding changed there). The method is `test_shim_rebinds_updatecheck.py`'s (J97-2).
Library names (`json`, `os`, `shlex`, `subprocess`, `sys`, `tempfile`, `datetime`, `_stdlib312`)
are not rebound, as there.

The JSON is recorded from the dfa1f2b3 tree, not from this one:

    PYTHONPATH=<dfa1f2b3 checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds_selfupdate.py OUT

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

from bantamkit import selfupdate as U
from bantamkit import updatecheck

RECORD = Path(__file__).parent / "data" / "rebinds" / "dfa1f2b3-selfupdate.json"


def _report(version: str) -> str:
    return json.dumps({"version": "1", "install": [{"metadata": {"name": "bantamkit", "version": version}}]})


BODIES = {
    "good": _report("0.36.0"),
    "padded": _report("  0.36.0 \n"),
    "not-json": "<html>captive portal</html>",
    "no-install": json.dumps({"install": []}),
    "no-version": json.dumps({"install": [{"metadata": {"name": "bantamkit"}}]}),
    "number": json.dumps({"install": [{"metadata": {"version": 36}}]}),
    "blank": _report("   "),
}

SHAPES = ("registry", "local-file", "linked", "checkout", "ephemeral", "unheard-of")


def shape(value: object) -> object:
    if isinstance(value, BaseException):
        return {"raise": type(value).__name__, "msg": str(value)}
    if isinstance(value, Path):
        return ["Path", str(value)]
    return repr(value)


def call(fn, *args, **kw):  # type: ignore[no-untyped-def]
    try:
        return shape(fn(*args, **kw))
    except Exception as exc:  # noqa: BLE001
        return shape(exc)


def _fetch(body):  # type: ignore[no-untyped-def]
    return lambda command, timeout: body


def _installer(code, output, seen):  # type: ignore[no-untyped-def]
    def run(command):  # type: ignore[no-untyped-def]
        seen.append(list(command))
        return code, output

    return run


def _record_text(home: Path) -> str:
    path = home / ".bantamkit" / "update-check.json"
    if not path.exists():
        return "(no record)"
    return re.sub(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", "<STAMP>", path.read_text(encoding="utf-8"))


def workload(root: Path) -> dict[str, object]:
    out: dict[str, object] = {}
    record = root / ".bantamkit" / "update-check.json"
    for name, body in BODIES.items():
        out[f"latest {name}"] = call(U.latest_from_index_payload, body)
    for installed in ("0.35.1", "0.36.0", "0.40.0"):
        for shape_word in SHAPES:
            seen: list[list[str]] = []
            record.write_text(json.dumps({"checked_at": "2026-09-19T21:04:11Z", "npm": {"latest": "0.37.0"}}), encoding="utf-8")
            out[f"update {installed} {shape_word}"] = call(
                U.update,
                installed,
                U.Origin(shape_word, "/src/tree"),
                fetch=_fetch(BODIES["good"]),
                installer=_installer(0, "Successfully installed bantamkit-0.36.0\n", seen),
                installed_version=lambda: "0.36.0",
            )
            out[f"update {installed} {shape_word} ran"] = seen
            out[f"update {installed} {shape_word} record"] = _record_text(root)
    for arm, code, output, found in (
        ("failed", 1, "ERROR: no\n", "0.36.0"),
        ("silent", 0, "  \n", "0.36.0"),
        ("stale", 0, "done", "0.35.1"),
        ("gone", 0, "done", None),
        ("padded", 0, "done", "0.36"),
    ):
        seen = []
        out[f"arm {arm}"] = call(
            U.update,
            "0.35.1",
            U.Origin("registry", ""),
            fetch=_fetch(BODIES["good"]),
            installer=_installer(code, output, seen),
            installed_version=lambda found=found: found,
        )
        out[f"arm {arm} ran"] = seen
    for name in ("not-json", "no-version"):
        out[f"garbage {name}"] = call(U.update, "0.35.1", U.Origin("registry", ""), fetch=_fetch(BODIES[name]))

    def timeout(command, seconds):  # type: ignore[no-untyped-def]
        raise TimeoutError("slow")

    def refused(command, seconds):  # type: ignore[no-untyped-def]
        raise OSError("No matching distribution found for bantamkit")

    out["timeout"] = call(U.update, "0.35.1", U.Origin("registry", ""), fetch=timeout, timeout=2.5)
    out["unreachable"] = call(U.update, "0.35.1", U.Origin("registry", ""), fetch=refused)
    record.unlink()
    out["record fresh"] = call(U.record_update, "0.9.9", "2026-01-02T03:04:05Z")
    out["record fresh text"] = _record_text(root)
    out["record merge"] = call(U.record_update, "1.0.0", "2026-01-02T03:04:05Z")
    out["record merge text"] = _record_text(root)
    out["index command"] = call(U.index_command)
    out["upgrade command"] = call(U.upgrade_command, "0.36.0")
    out["seconds"] = [call(U._seconds, t) for t in (10, 10.0, 2.5)]
    out["article"] = [call(U._article, w) for w in ("ephemeral", "local-file", "", "Upper")]
    out["pip reason"] = [call(U._pip_failure_reason, 1, t) for t in ("", "a\nERROR: b\n", "x\ny\n")]
    out["compare"] = call(U.compare_versions, "0.30", "0.30.0")
    return out


def _setter(name, make):  # type: ignore[no-untyped-def]
    return lambda: setattr(U, name, make())


def _louder(name):  # type: ignore[no-untyped-def]
    return _setter(name, lambda: getattr(U, name).upper() + " {program}!")


def _wrap(name, fn):  # type: ignore[no-untyped-def]
    original = getattr(U, name)
    return lambda *a, **k: fn(original, *a, **k)


class _XRefused(Exception):
    pass


REBINDS = {
    **{name: _louder(name) for name in (
        "COMPARISON", "UP_TO_DATE", "AHEAD", "UPDATING", "PRINTED", "UPDATED", "RESTART",
        "NO_ROUTE", "TIMED_OUT", "UNREACHABLE", "NOT_A_VERSION", "COMMAND_FAILED", "NOT_INSTALLED",
        "NO_INSTALLED_VERSION", "NOT_JSON", "NO_VERSION_FIELD", "NO_RECORDED_ROUTE", "SHAPE_UNKNOWN",
        "NO_OUTPUT",
    )},
    "PROGRAM": _setter("PROGRAM", lambda: "bk"),
    "DISTRIBUTION": _setter("DISTRIBUTION", lambda: "bantamkit-fork"),
    "DEFAULT_TIMEOUT_SECONDS": _setter("DEFAULT_TIMEOUT_SECONDS", lambda: 3.0),
    "STAMP": _setter("STAMP", lambda: "%Y"),
    "ROUTES": _setter("ROUTES", lambda: {"checkout": "CHECKOUT {source} {distribution} {latest} {article} {shape}"}),
    "UpdateRefused": _setter("UpdateRefused", lambda: type("XRefused", (_XRefused,), {"__module__": "rebinds"})),
    "Origin": _setter("Origin", lambda: type("XOrigin", (U.Origin,), {"__module__": "rebinds"})),
    "latest_from_index_payload": _setter("latest_from_index_payload", lambda: _wrap("latest_from_index_payload", lambda o, text: o(text) + ".1")),
    "record_update": _setter("record_update", lambda: lambda latest, now=None: False),
    "compare_versions": _setter("compare_versions", lambda: lambda a, b: -1),
    "_article": _setter("_article", lambda: lambda word: "THE"),
    "upgrade_command": _setter("upgrade_command", lambda: lambda latest: ["pip", "install", f"bantamkit=={latest}", "two words"]),
    "index_command": _setter("index_command", lambda: lambda: ["asked"]),
    "_seconds": _setter("_seconds", lambda: lambda timeout: "many"),
    "_pip_failure_reason": _setter("_pip_failure_reason", lambda: lambda code, stderr: "REASON"),
    "fetch_index": _setter("fetch_index", lambda: lambda command, timeout=10.0: _report("9.9.9")),
    "run_installer": _setter("run_installer", lambda: lambda command: (0, "x")),
    "installed_version": _setter("installed_version", lambda: lambda: "9.9.9"),
}


def _scrub(value: object, root: Path) -> object:
    text = json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>")
    return json.loads(text.replace(json.dumps(sys.executable)[1:-1], "<PYTHON>"))


def answers() -> dict[str, object]:
    """Each rebinding's workload answers, and `(none)` and `(restored)`'s."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        (root / ".bantamkit").mkdir()
        saved = dict(vars(U))
        home = updatecheck._home
        try:
            updatecheck._home = lambda: root  # type: ignore[assignment]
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
            updatecheck._home = home  # type: ignore[assignment]
            for key, value in saved.items():
                if vars(U).get(key) is not value:
                    setattr(U, key, value)


def test_every_selfupdate_rebinding_reaches_the_report_as_at_dfa1f2b3() -> None:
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
    assert not wrong, f"rebinding no longer reaches the report as at dfa1f2b3: {wrong}"


#: Rebindings that changed nothing at dfa1f2b3, and change nothing here: the defaults of `update`
#: (`fetch`, `installer`, `installed_version`, `timeout`) were bound when it was defined, and
#: `SHAPE_UNKNOWN` is read by `mcpserver` only; the workload reads an `Origin` by its fields.
INERT = sorted(["DEFAULT_TIMEOUT_SECONDS", "Origin", "SHAPE_UNKNOWN", "fetch_index", "run_installer", "installed_version"])


def test_the_record_holds_a_change_for_each_reaching_name() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    inert = sorted(name for name in record if name != "(none)" and not record[name])
    assert inert == INERT
    assert set(record) == {"(none)", *REBINDS}


# The public names (no leading underscore, not a module) the hand-written module had at dfa1f2b3,
# measured with vars().
BASE_PUBLIC = (
    "AHEAD COMMAND_FAILED COMPARISON Callable DEFAULT_TIMEOUT_SECONDS DISTRIBUTION NOT_A_VERSION "
    "NOT_INSTALLED NOT_JSON NO_INSTALLED_VERSION NO_OUTPUT NO_RECORDED_ROUTE NO_ROUTE "
    "NO_VERSION_FIELD Origin PRINTED PROGRAM RESTART ROUTES SHAPE_UNKNOWN STAMP TIMED_OUT "
    "UNREACHABLE UPDATED UPDATING UP_TO_DATE UTC UpdateRefused annotations compare_versions "
    "dataclass datetime fetch_index index_command installed_version latest_from_index_payload "
    "record_update run_installer update upgrade_command"
).split()


def test_every_public_name_of_the_hand_written_module_is_still_there() -> None:
    import types

    public = sorted(
        n for n, v in vars(U).items() if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC)


def test_the_refusal_class_and_the_origin_are_the_hand_written_ones() -> None:
    """`UpdateRefused` is still `class UpdateRefused(Exception)` of this module (the generated
    decision builds it through the `refusal` seam), and `Origin` the frozen dataclass."""
    assert U.UpdateRefused.__module__ == "bantamkit.selfupdate"
    assert U.UpdateRefused.__mro__[1:] == (Exception, BaseException, object)
    assert U.Origin.__dataclass_params__.frozen  # type: ignore[attr-defined]
    try:
        U.latest_from_index_payload("not json")
    except U.UpdateRefused as exc:
        assert type(exc) is U.UpdateRefused
        assert exc.args == (str(exc),)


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
