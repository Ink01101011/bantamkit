"""#316 J105-PT61: `evalloop`, `evaltools` and `evalconfigs`, compiled from TypeScript, by
themselves and through `bantamkit.evalrun` (since J105-PT62 a layer over them): rows, transcripts
byte for byte, what a client is sent, and what is raised. `runtime-ts/test/evalloop.test.mjs` pins
the same bytes on Node."""

from __future__ import annotations

import inspect
import json
import random
import sys
import tempfile
from pathlib import Path

import pytest
from conftest import FakeClient, assistant, call

from bantamkit import evalrun
from bantamkit._generated import evalconfigs, evaldocs, evalloop, evaltools
from bantamkit.agent import MaxTurnsExceeded
from bantamkit.client import APIError, BantamError, Message, Tool, ToolCall, TransportError, Usage
from bantamkit.critique import CritiqueExhausted
from bantamkit.profile import load_profile
from bantamkit.structured import StructuredOutputError

EVALS = Path(__file__).resolve().parents[2] / "assets" / "evals"
TASKS = {
    task["name"]: task
    for part in (".", "devteam", "document")
    for task in evalrun.load_tasks(EVALS / part / "tasks")
}
COLUMNS = list(evalrun.TaskResult.__dataclass_fields__)
LOW = '{"score": 1, "feedback": "thin"}'


class Scripted(FakeClient):
    """Answers in order (the last one for ever), raises an exception it finds, keeps the wire."""

    def __init__(self, script, seed=False, memo=None):
        super().__init__([])
        self.script, self.wire = list(script), []
        if seed:
            self.seed, self.model = None, "m-1"
        if memo is not None:
            self._response_format_unsupported = memo

    def chat(self, messages, tools=None, **rest):
        sent = [[m.to_wire() for m in messages], [t.to_wire() for t in tools or []], rest]
        self.wire.append([json.dumps(sent), getattr(self, "seed", None)])
        said = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        if isinstance(said, BaseException):
            raise said
        return said


def ran(compiled, tmp_path, task, config, script, *, profile=None, repeat=0, **client):
    """Everything one run can be seen by."""
    # The same folder for both: a document's path or a store's may be in what the model reads.
    work = tmp_path / "work"
    out = tmp_path / ("new" if compiled else "old")
    out.mkdir(parents=True, exist_ok=True)
    asked = Scripted(script, **client)
    try:
        if compiled:
            options = {"transcriptsDir": str(out), "repeat": repeat, "profile": profile}
            row = evalloop.run_task(asked, task, config, str(work), options)
        else:
            row = evalrun.run_task(asked, task, config, work, out, repeat, profile)
        said = {name: getattr(row, name) for name in COLUMNS}
    except Exception as error:  # noqa: BLE001
        said = [type(error).__name__, str(error)]
    if work.exists():
        work.rename(tmp_path / f"done-{out.name}-{len(list(tmp_path.iterdir()))}")
    files = {f.name: f.read_bytes() for f in out.iterdir()}
    for f in out.iterdir():
        f.unlink()
    return said, asked.wire, files


def same(tmp_path, *args, **kwargs):
    old = ran(False, tmp_path, *args, **kwargs)
    assert ran(True, tmp_path, *args, **kwargs) == old
    return old[0]


def test_the_arms_and_the_outcomes_are_evalruns():
    for name in ("CONFIGS", "GRAPH_CONFIGS", "BUDGET_CONFIGS", "GUARD_CONFIGS", "READER_CONFIGS"):
        assert getattr(evalconfigs, name) == getattr(evalrun, name)
    assert evalconfigs.PASTE_CONFIGS == evalrun.PASTE_CONFIGS
    assert evalconfigs.CONFIG_CHOICES == evalrun.CONFIG_CHOICES
    assert evalloop.OUTCOMES == evalrun.OUTCOMES
    for config in [*evalrun.CONFIG_CHOICES, "other", "toString"]:
        assert evalconfigs.effective_config(config) == evalrun.effective_config(config)
    for name in ("PASTE_MAX_BYTES", "DOCUMENT_PAGE_ROW_LIMIT", "DOCUMENT_PAGE_MAX_ROWS"):
        assert getattr(evaltools, name) == getattr(evalrun, name)
    assert evaltools.DOCUMENT_PAGE_MAX_BYTES == evalrun.DOCUMENT_PAGE_MAX_BYTES


def test_the_seed_is_the_one_past_runs_were_sampled_with():
    assert evalloop.run_seed("qwen2.5:14b", "recall-owner", 0) == 66591604
    for model in ("m", "", None, "ไทย"):
        for repeat in (0, 1, 12):
            assert evalloop.run_seed(model, "t", repeat) == evalrun.run_seed(model, "t", repeat)


def test_the_bytes_of_a_request_are_counted_as_before():
    messages = [
        Message("user", 'ไทย "😀"\n'),
        Message("assistant", None, [ToolCall("1", "f", {"a": 1.0, "b": [2**60]})]),
        Message("tool", "x", [], "1"),
    ]
    tools = [evalrun.BUILTIN_TOOLS["price_lookup"].tool]
    for offered in (None, [], tools):
        counted = evalrun.request_wire_bytes(messages, offered)
        assert evalloop.request_wire_bytes(messages, offered) == counted


CALLS = [
    call("read_file", {"path": "missing"}),
    call("list_files", {}),
    call("price_lookup", {"item": "Widget"}),
    call("price_lookup", {"item": "zzz"}),
    call("stock_lookup", {"item": 7}),
    call("memory_recall", {"query": "owner"}),
    call("document_list", {"document": "x"}),
    call("document_read", {"offset": 137, "limit": 2}),
    call("document_read", {"offset": -(10**22), "part": "nope"}),
    call("file_graph", {}),
    call("price_lookup", {}),
    call("read_file", {}),
    call("nope", {"n": 1.0}),
]


@pytest.mark.parametrize("config", evalrun.CONFIG_CHOICES)
def test_every_config_over_the_shipped_tasks_is_the_same_run(tmp_path, config):
    rng = random.Random(config)
    for name in rng.sample(sorted(TASKS), 9):
        task = TASKS[name]
        paths = [call("read_file", {"path": p}) for p in list(task.get("workspace") or {})[:2]]
        script = []
        for _ in range(rng.randint(0, 5)):
            script.append(assistant(None, rng.choices(CALLS + paths * 5, k=2), rng.randint(1, 900)))
        right = task["scoring"]["expected"]
        good = '{"score": 9, "feedback": "ok"}'
        script += [assistant(rng.choice(["prose", LOW, good])), assistant(json.dumps(right))]
        script += rng.choices([assistant(good), assistant(LOW), assistant("no")], k=3)
        client = {"seed": rng.random() < 0.5, "memo": rng.choice([None, True, False])}
        same(tmp_path / name, task, config, script, repeat=rng.randint(0, 2), **client)


@pytest.mark.parametrize(
    ("error", "outcome"),
    [
        (TransportError("lost"), "transport-error"),
        (APIError(500, "body"), "transport-error"),
        (StructuredOutputError("gave up", [Message("user", "kept")]), "schema-exhausted"),
        (MaxTurnsExceeded("turns", [Message("user", "kept")]), "turns-exhausted"),
        (CritiqueExhausted("critic"), "critique-exhausted"),
    ],
)
def test_what_the_run_gave_up_with_is_in_the_row(tmp_path, error, outcome):
    for config in ("bare", "full", "structured"):
        row = same(tmp_path / config, TASKS["extract-contact"], config, [error])
        assert row["outcome"] == outcome and row["error"] == f"{type(error).__name__}: {error}"


def test_an_error_that_is_not_a_bantam_error_ends_the_run(tmp_path):
    task = TASKS["recall-owner"]
    assert same(tmp_path, task, "bare", [ValueError("boom")]) == ["ValueError", "boom"]
    with pytest.raises(KeyboardInterrupt):
        evalloop.run_task(Scripted([KeyboardInterrupt()]), task, "bare", str(tmp_path))


def test_budgets_exhausted_gates_and_a_profile(tmp_path):
    profile = load_profile()
    profile["token_budget"] = {"ceiling": 40, "optional_cutoff": 0.5}
    profile["critique"]["max_rounds"] = 1
    profile["schema_gate"]["max_attempts"] = 2
    profile["agent"]["max_turns"] = 3
    task, seen = TASKS["extract-contact"], set()
    scripts = [[assistant("no", None, 100)], [assistant(LOW)], [assistant(None, [CALLS[1]])]]
    for config in ("budgeted", "critique", "grounded", "full", "structured"):
        for at, script in enumerate(scripts):
            row = same(tmp_path / f"{config}{at}", task, config, script, profile=profile)
            seen.add(row["outcome"])
    assert seen >= {"schema-exhausted", "critique-exhausted", "turns-exhausted", "budget-exhausted"}


def test_a_broken_task_is_refused_in_the_same_words(tmp_path):
    whole = TASKS["extract-contact"]
    broken = [{k: v for k, v in whole.items() if k != gone} for gone in whole]
    broken += [whole | {"tools": ["nope"]}, whole | {"tools": None}, whole | {"tools": [[]]}]
    broken += [whole | {"scoring": {"kind": "weird", "expected": []}}, whole | {"schema": None}]
    broken += [whole | {"scoring": {"kind": "tool_trace", "expected": []}}]
    broken += [whole | {"document_setup": "x"}, whole | {"memory_setup": [{"type": "project"}]}]
    for at, task in enumerate(broken):
        for config in ("bare", "structured", "full", "graph"):
            same(tmp_path / f"{at}{config}", task, config, [assistant("{}")], seed=True)


def pairs(tmp_path):
    task = TASKS["doc-small-137"]
    new = evaldocs.materialise_documents(task, str(tmp_path), "reader")
    return evalrun.materialise_documents(task, tmp_path, "reader"), new


def test_the_document_tools_answer_what_evalruns_answer(tmp_path):
    old, new = pairs(tmp_path)
    assert evaltools.paste_head(new) == evalrun._paste_head(old)
    before, after = evalrun._document_tools(old), evaltools.document_tools(new)
    assert [t.tool for t in after] == [t.tool for t in before]
    assert after[0].handler() == before[0].handler()
    odd = [None, 0, 1, 137, 400, 401, -1, "7", " 8 ", "last", [], {}, 4.7, True, 2**70, -(2**70)]
    for offset in odd:
        for limit in odd:
            given = {"offset": offset, "limit": limit}
            assert after[1].handler(**given) == before[1].handler(**given), given
    for part in (None, "", "0", "nope", 0, 5, old[0].name):
        assert after[1].handler(part=part) == before[1].handler(part=part)
        assert after[1].handler(document=part) == before[1].handler(document=part)
    assert evaltools.document_tools([])[1].handler() == evalrun._document_tools([])[1].handler()


def test_a_handler_takes_keywords_or_positions_and_nothing_undeclared(tmp_path):
    read = evaltools.workspace_tools({"a": "1"})["read_file"].handler
    assert read("a") == read(path="a") == "1"
    assert list(inspect.signature(read).parameters) == ["path"]
    for wrong in ({}, {"path": "a", "find": "x"}):
        with pytest.raises(TypeError):
            read(**wrong)


@pytest.mark.parametrize("config", ["bare", "graph-off", "graph-guarded", "memory-guarded"])
def test_a_wrong_call_reads_the_same_behind_a_wrapper(tmp_path, config):
    """A guard and a graph hide the signature, so CPython's sentence, names and all, is read."""
    task = TASKS["nav-prod-port"] | {"tools": ["read_file", "list_files", "price_lookup"]}
    wrong = [call("read_file", {}), call("price_lookup", {}), call("list_files", {"a": 1})]
    same(tmp_path, task, config, [assistant(None, wrong), assistant("x")])


def test_the_wrapper_is_as_transparent_as_it_was():
    class TwoArguments:
        def chat(self, messages, tools=None):
            return assistant("ok")

    client = evalloop.TrackingClient(TwoArguments())
    assert not hasattr(client, "_response_format_unsupported") and not hasattr(client, "seed")
    client.chat([Message("user", "x")], tools=None, response_format={"type": "json_schema"})
    assert client.calls == 1 and client.usage == Usage(10, 5)
    held = Scripted([assistant("ok")], memo=False)
    client = evalloop.TrackingClient(held)
    client.chat([Message("user", "x")], None, response_format={"a": 1})
    assert '{"response_format": {"a": 1}}' in held.wire[0][0]
    held._response_format_unsupported = True
    assert client._response_format_unsupported is True


def test_a_component_put_into_evalrun_is_the_one_that_is_used(tmp_path, monkeypatch):
    held = []

    class Mine(evalrun.GroundedCritiqueGate):
        def setup(self, agent):
            super().setup(agent)
            held.append(self.client)

    monkeypatch.setattr(evalrun, "GroundedCritiqueGate", Mine)
    client = Scripted([assistant("x"), assistant('{"score": 9, "feedback": "k"}')])
    evalloop.run_task(client, TASKS["shop-total"], "grounded", str(tmp_path))
    assert isinstance(held[0], evalloop.TrackingClient) and held[0].inner is client


def test_a_transcript_that_cannot_be_written_warns_and_keeps_the_row(tmp_path, capsys):
    task = TASKS["recall-owner"]
    options = {"transcriptsDir": str(tmp_path / "gone")}
    row = evalloop.run_task(Scripted([assistant("x")]), task, "bare", str(tmp_path), options)
    said = capsys.readouterr().err
    evalrun.run_task(Scripted([assistant("x")]), task, "bare", tmp_path, tmp_path / "gone")
    assert row.outcome == "malformed-output" and said == capsys.readouterr().err
    assert said.startswith("warning: could not write transcript ")


def suite_folder(tmp_path):
    folder = tmp_path / "tasks"
    folder.mkdir()
    for name in ("recall-owner", "extract-contact"):
        (folder / f"{name}.yaml").write_text(json.dumps(TASKS[name]), encoding="utf-8")
    return folder


def test_a_suite_is_the_same_rows_in_the_same_order(tmp_path):
    folder, seen = suite_folder(tmp_path), []
    script = [assistant("x"), TransportError("lost"), assistant(LOW)]
    old = evalrun.run_suite(
        Scripted(script, seed=True), ["memory", "critique"], tmp_path / "a", folder, 2
    )
    options = {"configs": ["memory", "critique"], "workdir": str(tmp_path / "b")}
    options |= {"tasksDir": str(folder), "repeats": 2, "onResult": seen.append}
    new = evalloop.run_suite(Scripted(script, seed=True), options)
    assert [[getattr(r, c) for c in COLUMNS] for r in new] == [
        [getattr(r, c) for c in COLUMNS] for r in old
    ]
    assert all(a is b for a, b in zip(seen, new, strict=True))
    assert sorted(p.name for p in (tmp_path / "b").iterdir()) == ["repeat-0", "repeat-1"]


@pytest.mark.parametrize("ends", [None, ValueError, KeyboardInterrupt])
def test_the_suites_own_folder_stays_so_a_failed_run_can_be_read(tmp_path, monkeypatch, ends):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    held = []

    def look(_row):
        held.extend(p.name for p in tmp_path.glob("bantamkit-eval-*"))
        if ends is not None:
            raise ends("stop")

    options = {"configs": ["memory"], "tasksDir": str(suite_folder(tmp_path)), "onResult": look}
    if ends is None:
        evalloop.run_suite(Scripted([assistant("x")]), options)
    else:
        with pytest.raises(ends):
            evalloop.run_suite(Scripted([assistant("x")]), options)
    assert held and [p.name for p in tmp_path.glob("bantamkit-eval-*")] == held[:1]
    with pytest.raises(BantamError, match="no task files found"):
        evalloop.run_suite(Scripted([]), {"tasksDir": str(tmp_path)})


def test_a_callers_own_run_task_gets_what_evalruns_gives_it(tmp_path):
    seen = []

    def runner(client, task, config, workdir, transcripts_dir=None, repeat=0, profile=None):
        seen.append([task["name"], config, workdir, transcripts_dir, repeat, profile])
        return "row"

    options = {"configs": ["bare"], "workdir": str(tmp_path), "runner": runner, "profile": {"p": 1}}
    folder = suite_folder(tmp_path)
    assert evalloop.run_suite(None, options | {"tasksDir": str(folder)}) == ["row", "row"]
    assert seen[0] == ["extract-contact", "bare", tmp_path / "repeat-0", None, 0, {"p": 1}]


# ---- J105-PT114: a task's name stays inside the run's folder ----

STORED = {"memory_setup": [{"type": "user", "name": "n", "description": "d e f", "body": "b"}]}
BOOK = {
    "document_setup": [
        {"path": "d.docx", "seed": 1, "rows": 2, "columns": [{"name": "k", "kind": "key"}]}
    ]
}


def named(name, **more):
    scoring = {"kind": "contains", "expected": ["x"]}
    return {"name": name, "family": "f", "prompt": "p", "tools": [], "scoring": scoring, **more}


def written(folder):
    return sorted(str(p.relative_to(folder)) for p in folder.rglob("*"))


@pytest.mark.parametrize("config", ["bare", "memory", "reader", "full"])
@pytest.mark.parametrize(
    "name",
    ["../../evil", "a/../../../evil", "..", "/evil", "\\evil", "..\\evil", "C:evil", "x\0y"],
)
def test_a_task_name_that_leads_out_is_refused_before_anything_is_written(tmp_path, config, name):
    work = tmp_path / "in" / "work"
    client = Scripted([assistant("x")])
    for more in (STORED, BOOK, STORED | BOOK, {}):
        with pytest.raises(evalrun.EvalConfigError, match="leads out of the run's folder"):
            evalrun.run_task(client, named(name, **more), config, work, tmp_path / "in")
    with pytest.raises(evalrun.EvalConfigError, match="leads out of the run's folder"):
        evalrun.materialise_documents(named(name, **BOOK), work, config)
    assert written(tmp_path) == [] and client.wire == []


@pytest.mark.parametrize("name", ["plain", "a/b", "a..b", "...", "ชื่อ", "ab: c", 5])
def test_any_other_task_name_runs_where_it_ran(tmp_path, name):
    row = evalrun.run_task(Scripted([assistant("x")]), named(name, **STORED), "full", tmp_path)
    evalrun.materialise_documents(named(name, **BOOK), tmp_path, "full")
    assert row.task == name
    assert (tmp_path / f"{name}-full-mem").is_dir()
    assert (tmp_path / f"{name}-full-docs" / "d.docx").is_file()


@pytest.mark.parametrize("link", ["t-full-mem", "t-full-docs", "a"])
def test_a_link_that_leads_out_is_refused(tmp_path, link):
    work, out = tmp_path / "work", tmp_path / "out"
    work.mkdir()
    out.mkdir()
    (work / link).symlink_to(out, target_is_directory=True)
    task = named("a/t" if link == "a" else "t", **STORED, **BOOK)
    client = Scripted([assistant("x")])
    with pytest.raises(evalrun.EvalConfigError, match="is a link, or is behind one"):
        evalrun.run_task(client, task, "full", work)
    assert written(out) == [] and written(work) == [link] and client.wire == []


def test_a_document_is_not_written_through_a_link_that_leads_out(tmp_path):
    docs, out = tmp_path / "work" / "t-reader-docs", tmp_path / "out.docx"
    docs.mkdir(parents=True)
    out.write_bytes(b"mine")
    (docs / "d.docx").symlink_to(out)
    with pytest.raises(evalrun.DocumentSetupError, match="must not escape the workdir"):
        evalrun.materialise_documents(named("t", **BOOK), tmp_path / "work", "reader")
    assert out.read_bytes() == b"mine"


def test_a_link_inside_the_folder_and_a_folder_that_is_a_link_are_no_way_out(tmp_path):
    (tmp_path / "real" / "kept").mkdir(parents=True)
    (tmp_path / "work").symlink_to(tmp_path / "real", target_is_directory=True)
    (tmp_path / "real" / "t-memory-mem").symlink_to(tmp_path / "real" / "kept")
    client = Scripted([assistant("x")])
    assert evalrun.run_task(client, named("t", **STORED), "memory", tmp_path / "work").passed
    assert written(tmp_path / "real" / "kept")


@pytest.mark.parametrize(
    ("names", "said"),
    [
        (["good", "../evil"], "'../evil' leads out"),
        (["Recall", "recall"], "'Recall' and 'recall' are one folder"),
        (["caf\u00e9", "cafe\u0301"], "are one folder"),
    ],
)
def test_a_suite_asks_every_name_before_its_first_run(tmp_path, monkeypatch, names, said):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    folder = tmp_path / "tasks"
    folder.mkdir()
    for i, name in enumerate(names):
        (folder / f"{i}.yaml").write_text(json.dumps(named(name, **STORED)), encoding="utf-8")
    client = Scripted([assistant("x")])
    with pytest.raises(evalrun.EvalConfigError, match=said):
        evalrun.run_suite(client, ["memory"], tasks_dir=folder)
    assert client.wire == [] and [p.name for p in tmp_path.iterdir()] == ["tasks"]


def test_a_suite_takes_its_configs_from_any_iterable(tmp_path):
    folder = suite_folder(tmp_path)
    want = ["bare", "bare", "memory", "memory"]
    for made in (list, tuple, iter):
        rows = evalrun.run_suite(
            Scripted([assistant("x")]), made(["bare", "memory"]), tmp_path / "w", folder
        )
        assert [row.config for row in rows] == want
    rows = evalrun.run_suite(Scripted([assistant("x")]), (), tmp_path / "w", folder)
    assert [row.config for row in rows][::2] == evalrun.CONFIGS


def test_counting_a_request_costs_one_call_a_tool():
    """`to_wire` of each and nothing around it: the roster is sent whole on every turn."""

    def cost(tools):
        made = 0

        def count(_frame, event, _arg):
            nonlocal made
            made += event in ("call", "c_call")

        roster = [Tool(f"t{i}", "d", {"type": "object"}) for i in range(tools)]
        sys.setprofile(count)
        try:
            evalloop.request_wire_bytes([Message("user", "p")], roster)
        finally:
            sys.setprofile(None)
        return made

    cost(1)
    assert cost(110) - cost(10) <= 200
