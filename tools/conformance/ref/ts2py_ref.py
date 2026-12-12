"""Python arms of the ts2py conformance suite: the GENERATED planner and `bantamkit.workplan`.

    {"fixture": str, "generated": str} -> {"generated": [answer], "legacy": [answer]}
    {"lower": {"runtime": str, "inputs": [str]}} -> {"lower": [answer]}   (J89-7)
    {"sort": {"runtime": str, "arrays": [[number | "NaN"]]}} -> {"sort": [answer]}   (J90-P2)
    {"adapters": {"classes": [str], "scratch": str}} -> {"adapters": {...}}   (J90-P5)

`fixture` is `tools/conformance/fixtures/workplan-cases.json`, read HERE with `json.load` and
never handed over as a payload: the payload travels through `JSON.stringify`, which would turn
the file's `3.0` into `3` and `-0.0` into `0` before Python ever saw them, and those are exactly
the values whose Python type is under test. `generated` is the module ts2py wrote into the
run's scratch a moment ago, imported by path so no stale copy on `sys.path` can answer for it.

Each answer is the planner's result as compact JSON text with non-ASCII kept, which is the
spelling `JSON.stringify` gives on the Node side, so key order is compared too. A planner that
raises answers `RAISED <type>: <message>` instead, so a crash is one red case that names itself.

The legacy arm imports `bantamkit.workplan` from this checkout's `runtime-py/src`, whatever
serves that name: the hand-written planner today, the generated one once #314 switches.

`lower` (J89-7) imports the ts2py runtime at `runtime` by path and answers `_js_m_toLowerCase` of
each input, or `RAISED <type>: <message>` where it refuses.

`sort` (J90-P2) imports the runtime the same way and sorts each array (`"NaN"` is NaN) with
`_js_m_sort` under each comparator of `_COMPARATORS`, the Python spelling of the suite's
JavaScript one: per array, `String()` of every item of each answer joined by `,`, then the calls
the first comparator was made, each `a<b`.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import workplan as legacy


def _load(path: str):
    spec = importlib.util.spec_from_file_location("ts2py_generated_workplan", path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"cannot import the generated module at {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _answer(module, nodes) -> str:
    try:
        result = module.plan(copy.deepcopy(nodes))
    except Exception as exc:  # noqa: BLE001 - the crash IS the answer under test
        return f"RAISED {type(exc).__name__}: {exc}"
    return json.dumps(result, ensure_ascii=False, separators=(",", ":"))


def _lower(runtime, text: str) -> str:
    try:
        return runtime._js_m_toLowerCase(text)
    except Exception as exc:  # noqa: BLE001 - the refusal IS the answer under test
        return f"RAISED {type(exc).__name__}: {exc}"


def _comparators(rt):
    # Each the JavaScript comparator of the same index in `suites/ts2py.mjs` (`SORTS`).
    num, mod, add, mul = rt._js_num, rt._js_mod, rt._js_add, rt._js_mul
    return [
        lambda a, b, *_: num(num(a) - num(b)),
        lambda a, b, *_: num(num(b) - num(a)),
        lambda a, b, *_: 1 if rt._js_gt(a, b) else 0,
        lambda a, b, *_: num(mod(add(mul(a, 7), mul(b, 3)), 5) - 2),
    ]


def _sort(rt, items) -> list[str]:
    items = [float("nan") if x == "NaN" else x for x in items]
    out = []
    calls = []

    def logged(a, b, *_):
        calls.append(rt._js_str(a) + "<" + rt._js_str(b))
        return rt._js_num(rt._js_num(a) - rt._js_num(b))

    for compare in [logged, *_comparators(rt)[1:]]:
        try:
            got = rt._js_m_sort(list(items), compare)
            out.append(",".join(rt._js_str(x) for x in got))
        except Exception as exc:  # noqa: BLE001 - the crash IS the answer under test
            out.append(f"RAISED {type(exc).__name__}: {exc}")
    out.append(" ".join(calls))
    return out


def _dicts_in(value, out):
    # Every plain dict reachable from an adapter's answer (through lists, dicts and `_JsMap`s).
    from bantamkit._generated._ts2py_runtime import _JsMap

    work = [value]
    while work:
        item = work.pop()
        if isinstance(item, dict):
            out.append(item)
            work.extend(item.values())
        elif isinstance(item, list):
            work.extend(item)
        elif isinstance(item, _JsMap):
            work.extend(item._entries.values())
    return out


def _zip_infolist(adapters) -> list:
    """J96-4: `DocZipReader.infolist()` over a zip holding a file and a directory."""
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("d/", b"")
        zf.writestr("d/a.xml", b"<a/>")
    return getattr(adapters.DocZipReader, "from")(buf.getvalue()).infolist()


def _older_commands_sample(adapters) -> list:
    """`hi_older_commands` with the shim's `_older_commands` answering one fixed entry."""
    from unittest import mock

    fixed = [("/base/bin/python3", ["-m", "bantamkit.mcpserver"])]
    with mock.patch.object(adapters._hostinstall(), "_older_commands", lambda: fixed):
        return adapters.hi_older_commands()


def _probe_options(cwd: str) -> dict:
    """The options `probePasses` hands `spawnSync` (shiftwork.ts), at a short timeout."""
    return {"shell": True, "cwd": cwd, "stdio": "ignore", "timeout": 5000, "killSignal": "SIGKILL"}


def _adapters(request) -> dict:
    """J90-P5: what each adapter object REALLY provides. A class: its `_js_own` (the members
    `_js_object_get` answers; anything else is `undefined`). A dict producer: every dict it built
    over sample inputs that reach each of its shapes, as `{key: str literal or null}` so the Node
    side can match a discriminant (`kind`, `t`)."""
    import types

    from bantamkit._generated import _ts2py_adapters as adapters
    from bantamkit.memory import component

    classes = {name: sorted(getattr(adapters, name)._js_own) for name in request["classes"]}
    # J103-B1: `parse_native` is gone (`storage/nativefact.ts` is compiled, adapter 63 retired).
    # J103-B2: `parse_config_document` is gone (`memory/grantconfig.ts` is compiled, adapters
    # 106/107 retired).
    # The scratch directory the probes below run in (it held the `parse_native` sample's file).
    scratch = Path(request["scratch"])
    scratch.mkdir(parents=True, exist_ok=True)
    samples = {
        "py_relative_scan": [adapters.py_relative_scan("met 3 days ago and yesterday, then")],
        "parse_json": [adapters.parse_json('{"a": [1, 1.5, "s", true, null, {}]}')],
        # J94-4P: `{t, tags, value}` of a dict document, of one with a 16-digit run, and of a list.
        "parse_json_js": [
            adapters.parse_json_js(text)
            for text in ('{"version": 1, "skills": {}}', '{"h": "1234567890123456", "n": 2}', "[1]")
        ],
        # J93-4: a probe that ran (`{status}`) and one whose shell could not start in its
        # directory (`{status, error}`).
        "spawn_sync": [
            adapters.spawn_sync("exit 3", _probe_options(str(scratch))),
            adapters.spawn_sync("true", _probe_options(str(scratch / "no-such-dir"))),
            # J95-4: `touch/repo.ts`'s two git spawns: the probe (`{status, signal}`, and a spawn
            # that fails, `{status, signal, error}`) and `git()` (`{status, signal, stdout}`).
            adapters.spawn_sync(
                sys.executable,
                ["-c", "pass"],
                {"env": {}, "timeout": 20000, "windowsHide": True, "stdio": "ignore"},
            ),
            adapters.spawn_sync(
                str(scratch / "no-such-git"),
                ["--version"],
                {"env": {}, "timeout": 20000, "windowsHide": True, "stdio": "ignore"},
            ),
            adapters.spawn_sync(
                sys.executable,
                ["-c", "print(1)"],
                {
                    "cwd": str(scratch),
                    "env": {},
                    "timeout": 20000,
                    "windowsHide": True,
                    "encoding": "buffer",
                    "maxBuffer": 64,
                },
            ),
        ],
        # J94-8's `find_repo` sample is gone: `findRepo` is generated since J95-4 (no adapter).
        # J95-7B: the hook's two children, each over a scratch store / cwd (`hookio.ts`).
        "hook_compact_child": [
            adapters.hook_compact_child(str(scratch / "store"), 24000, 0),
        ],
        "hook_dream_child": [adapters.hook_dream_child(str(scratch))],
        "hook_update_signal": [adapters.hook_update_signal(str(scratch), [])],
        # J96-4: docread's seams, each shape: a clean scan, an invalid sequence, an incomplete
        # tail; a two-part MIME message; a zip's entries, a file and a directory.
        "doc_utf8_scan": [
            adapters.doc_utf8_scan(b"ab", True),
            adapters.doc_utf8_scan(b"a\xff", True),
            adapters.doc_utf8_scan(b"a\xe2\x82", False),
        ],
        "doc_mime_leaves": [
            adapters.doc_mime_leaves(
                b"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=b\r\n\r\n"
                b"--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>x</p>\r\n--b--\r\n"
            )
        ],
        "DocZipReader.infolist": [_zip_infolist(adapters)],
        # J96-P: a clean decode, an invalid sequence, an incomplete tail held back; one sheet's
        # tally (a dated, an unplaced and a duplicated cell, a blank row).
        "doc_utf8_prefix": [
            adapters.doc_utf8_prefix(b"ab", True),
            adapters.doc_utf8_prefix(b"a\xff", True),
            adapters.doc_utf8_prefix(b"a\xe2\x82", False),
        ],
        "doc_sheet_tally": [
            adapters.doc_sheet_tally(
                adapters.doc_parse_xml(
                    b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                    b'<sheetData><row><c r="A1" s="1"><v>1</v></c><c r="A1"><v>2</v></c>'
                    b'<c r="1"><v>3</v></c></row><row/></sheetData></worksheet>'
                ),
                [],
                ["", "mm-dd-yy"],
                {"remaining": 1 << 24, "total": 0, "dropped": 0},
            )
        ],
        # J103-D6: the engine's error `best_match` chose, at the root and below it.
        "schema_failure": [
            adapters.schema_failure(adapters.parse_json(doc), adapters.parse_json(schema), 2020)
            for doc, schema in (('"a"', '{"type": "integer"}'), ('{"a": [1]}', '{"properties": {"a": {"items": {"type": "string"}}}}'))
        ],
        # J103-A5: `olderCommands`'s `{command, args}` items, over a fixed older command (what
        # `_older_commands()` answers depends on whether this interpreter is a venv's).
        "hi_older_commands": _older_commands_sample(adapters),
        "component._context_in": [
            component._context_in(
                types.SimpleNamespace(weights={}, strong_window=["p"], graph=None)
            )
        ],
    }
    dicts = {
        name: [
            {k: (v if isinstance(v, str) else None) for k, v in d.items()}
            for answer in answers
            for d in _dicts_in(answer, [])
        ]
        for name, answers in samples.items()
    }
    return {"classes": classes, "dicts": dicts}


def main() -> None:
    request = json.load(sys.stdin)
    if "adapters" in request:
        sys.stdout.write(json.dumps({"adapters": _adapters(request["adapters"])}))
        return
    if "sort" in request:
        runtime = _load(request["sort"]["runtime"])
        sys.stdout.write(json.dumps({"sort": [_sort(runtime, a) for a in request["sort"]["arrays"]]}))
        return
    if "lower" in request:
        runtime = _load(request["lower"]["runtime"])
        sys.stdout.write(
            json.dumps({"lower": [_lower(runtime, t) for t in request["lower"]["inputs"]]})
        )
        return
    with open(request["fixture"], encoding="utf-8") as handle:
        cases = json.load(handle)
    generated = _load(request["generated"])
    out = {
        "generated": [_answer(generated, case["input"]) for case in cases],
        "legacy": [_answer(legacy, case["input"]) for case in cases],
    }
    # ASCII envelope: the answers inside keep their non-ASCII, and stdout's encoding cannot
    # mangle what it never sees.
    sys.stdout.write(json.dumps(out))


if __name__ == "__main__":
    main()
