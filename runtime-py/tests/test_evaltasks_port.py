"""#316 J105-PT59: `evaltasks` and `evaldocs`, compiled from TypeScript, by themselves and through
`bantamkit.evalrun` (since J105-PT62 a layer over them), and the Node build against Python."""

from __future__ import annotations

import copy
import hashlib
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from bantamkit import evalrun
from bantamkit._generated import evaldocs, evaltasks
from bantamkit.client import BantamError, Message, ToolCall

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
DIST = ROOT / "runtime-ts" / "dist"
TASK_DIRS = [ASSETS / "evals" / part / "tasks" for part in (".", "devteam", "document")]
SHIPPED = [task for folder in TASK_DIRS for task in evalrun.load_tasks(folder)]
ENTRIES = [e for task in SHIPPED for e in task.get("document_setup") or []]

ALPHABET = [
    "a", "b", "i", "I", "k", "s", "S", "ß", "ẞ", "İ", "ı", "ſ", "\u212a", "µ", "μ", "Σ", "σ", "ς",
    "ก", "ข", "่", "า", "1", "2", "0", "๒", "²", "Ⅻ", "_", ",", ".", " ", "-", "(", "*", "\\", "\n",
    "😀", "\u0345", "ǅ", "ﬅ", "ﬆ",
]


def outcome(call, *args):
    """What a call answers: the value, or the class name and sentence of what it raises."""
    try:
        return ("value", call(*args))
    except Exception as error:  # noqa: BLE001
        return (type(error).__name__, str(error))


def node(module: str, script: str, payload: object) -> object:
    """`script` over `payload` with the Node build's `module` as `m`."""
    if shutil.which("node") is None or not (DIST / f"{module}.js").is_file():
        pytest.skip("no node or no TypeScript build")
    program = (
        f"const m = await import({json.dumps((DIST / f'{module}.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        f"process.stdout.write(JSON.stringify({script}));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return json.loads(done.stdout)


def test_the_comparison_can_fail():
    assert outcome(evalrun.contains_term, "1,200", "200") != outcome(lambda *_: True)


@pytest.mark.parametrize("folder", TASK_DIRS, ids=["tasks", "devteam", "document"])
def test_every_shipped_task_file_loads_as_before(folder):
    assert repr(evaltasks.load_tasks(str(folder))) == repr(evalrun.load_tasks(folder))


def test_the_default_task_folder_and_the_empty_ones(tmp_path):
    assert repr(evaltasks.load_tasks()) == repr(evalrun.load_tasks())
    for folder in (tmp_path, tmp_path / "absent"):
        old = outcome(evalrun.load_tasks, folder)
        new = outcome(evaltasks.load_tasks, str(folder))
        assert new == old and new[0] == "EvalConfigError"
    assert issubclass(evaltasks.EvalConfigError, BantamError)


def term_cases(count: int) -> list[tuple[str, str]]:
    rng = random.Random(59)
    cases = []
    for _ in range(count):
        term = "".join(rng.choices(ALPHABET, k=rng.choice([0, 1, 1, 2, 2, 3, 5])))
        swapped = rng.choice([term, term.upper(), term.lower(), term.swapcase(), term.casefold()])
        around = ["".join(rng.choices(ALPHABET, k=rng.randrange(3))) for _ in range(2)]
        cases.append((around[0] + swapped + around[1], term))
    return cases


def test_contains_term_answers_as_before_on_python_and_node():
    cases = term_cases(6000) + [
        ("1,200 requests", "200"),
        ("about 200, give", "200"),
        ("200,5", "200"),
        ("STRASSE", "straße"),
        ("STRAẞE", "straße"),
        ("İSTANBUL", "istanbul"),
        ("ทีม แอตลาส ครับ", "แอตลาส"),
        ("ทีมแอตลาส", "แอตลาส"),
    ]
    old = [evalrun.contains_term(*case) for case in cases]
    assert 500 < sum(old) < len(cases) - 500
    assert [evaltasks.contains_term(*case) for case in cases] == old
    assert node("evaltasks", "given.map(([o, t]) => m.containsTerm(o, t))", cases) == old


def test_every_code_point_folds_on_node_as_re_folds_it():
    """`caselessKey` against `re` itself: each cased character and its partners."""
    every = map(chr, range(0x110000))
    cased = [c for c in every if c.lower() != c or c.upper() != c]
    pairs = [(a, b) for a in cased for b in {a.lower(), a.upper(), a.casefold(), a} if len(b) == 1]
    pairs += [("i", "İ"), ("ı", "I"), ("s", "ſ"), ("k", "\u212a"), ("θ", "ϑ"), ("θ", "ϴ")]
    pairs += [("ω", "\u2126")]
    old = [evalrun.contains_term(a, b) for a, b in pairs]
    assert node("evaltasks", "given.map(([o, t]) => m.containsTerm(o, t))", pairs) == old


def score_cases() -> list[tuple[dict, str, list]]:
    def task(kind, expected):
        return {"scoring": {"kind": kind, "expected": expected}}

    def calls(*names):
        made = [ToolCall(id="1", name=n, arguments={}) for n in names]
        return [Message(role="assistant", content="", tool_calls=made)]

    # fmt: off
    outputs = [
        "not json", "", '{"a": 1}', '{"a": 1.0}', '{"a": true}', '{"a": 2}', '{"a": "1"}', '{"a": 1, "b": 0}',  # noqa: E501
        "```json\n[1, 2]\n```", "[1.0, 2]", '{"a": NaN}', '{"a": 9007199254740993}', '{"__proto__": 1}',  # noqa: E501
        '{"a": null}', "{", "Atlas has 1,200 and 100 items", "x [true, false] y",
    ]
    expected = [{"a": 1}, {"a": 1.0}, {"a": True}, {"a": None}, {"a": 9007199254740992}, [1, 2], [1, 0], {}]  # noqa: E501
    # fmt: on
    cases = [(task("json_equal", e), o, []) for e in expected for o in outputs]
    for terms in (["atlas"], ["100", "atlas"], [100], [1.5], [True], [None], [], "ab", ["200"]):
        cases += [(task("contains", terms), o, []) for o in [*outputs, "a b", "1.5 True None"]]
    for names in (["a"], ["a", "b"], ["b", "a"], ["a", "a"], [], ["c"], [1]):
        a, b = calls("a"), calls("b")
        for trace in ([], a, calls("a", "b"), b + a, a + a):
            cases.append((task("tool_trace", names), "", trace))
    cases += [
        (task("guess", []), "", []),
        (task("contains", 3), "", []),
        ({}, "", []),
        ({"scoring": {"kind": "contains"}}, "", []),
    ]
    return cases


def test_score_output_answers_as_before():
    for case in score_cases():
        old = outcome(evalrun.score_output, *case)
        assert outcome(evaltasks.score_output, *case) == old, case


def test_score_output_on_node():
    cases, old = [], []
    for task, output, messages in score_cases():
        answer = outcome(evalrun.score_output, task, output, messages)
        dumped = json.dumps(task)
        # Node holds no `1.0` apart from `1`, and no int past 2**53.
        if answer[0] != "value" or "1.0" in dumped or "1.5" in dumped or "9007" in dumped:
            continue
        names = [{"tool_calls": [{"name": tc.name} for tc in m.tool_calls]} for m in messages]
        cases.append([task, output, names])
        old.append(answer[1])
    assert len(cases) > 200
    assert node("evaltasks", "given.map((c) => m.scoreOutput(...c))", cases) == old


def test_every_shipped_document_has_the_same_bytes_on_python_and_node():
    assert len(ENTRIES) >= 9
    docx = {"path": "a/n.docx", "seed": 7, "rows": 40, "columns": [
        {"name": "id&<>", "kind": "key", "prefix": "ก-", "width": 3},
        {"name": "c", "kind": "choice", "values": ["x & y", "ข", 3, True, None]},
        {"name": "n", "kind": "int", "low": -5, "high": 5},
    ]}  # fmt: skip
    wide = {"path": "w.xlsx", "seed": -3, "sheets": [{"name": "ส<", "rows": 3, "columns": [
        {"name": f"c{i}", "kind": "int", "low": 0, "high": 10**6} for i in range(30)
    ]}]}  # fmt: skip
    entries = [*ENTRIES, docx, wide]
    old = [evalrun.build_document(e) for e in entries]
    # Pinned: the bytes the Python `evalrun` wrote before J105-PT62.
    pinned = "71fce0132c4814796d9528990a8a9447bcb4f878a299cf45b14c846a0c004f51"
    assert hashlib.sha256(b"".join(old)).hexdigest() == pinned
    assert [bytes(evaldocs.build_document(e)) for e in entries] == old
    said = node("evaldocs", "given.map((e) => m.buildDocument(e).toString('base64'))", entries)
    import base64

    assert [base64.b64decode(s) for s in said] == old


def fields(fixtures) -> list[tuple]:
    """The fields of either class; the compiled one holds them under TypeScript's names."""
    names = "name path file_bytes sha256 text_bytes row_counts answers est_tokens".split()
    out = []
    for fixture in fixtures:
        compiled = not isinstance(fixture, evalrun.DocumentFixture)
        held = {}
        for name in names:
            head, *rest = name.split("_")
            camel = head + "".join(map(str.title, rest))
            held[name] = getattr(fixture, camel if compiled else name)
        held["path"] = str(held["path"])
        held["row_counts"] = tuple(held["row_counts"])
        held["answers"] = dict(held["answers"])
        out.append(tuple(held.values()))
    return out


def test_materialised_fixtures_are_the_same(tmp_path):
    seen = 0
    for task in SHIPPED:
        if not task.get("document_setup"):
            continue
        old = fields(evalrun.materialise_documents(task, tmp_path, "bare"))
        written = [Path(f[1]).read_bytes() for f in old]
        assert fields(evaldocs.materialise_documents(task, str(tmp_path), "bare")) == old
        assert [Path(f[1]).read_bytes() for f in old] == written
        seen += 1
    assert seen >= 9


GOOD = {
    "path": "d/book.xlsx",
    "seed": 1,
    "sheets": [{"name": "s", "rows": 3, "columns": [
        {"name": "k", "kind": "key"},
        {"name": "c", "kind": "choice", "values": ["a"]},
        {"name": "n", "kind": "int", "low": 1, "high": 9},
    ]}],
    "answers": {"expected_n": "s!C2"},
}  # fmt: skip
# fmt: off
ODD = [
    None, True, False, 0, -1, 1.0, 2.5, "", "x", "1", [], [1], ["a", "a"], {}, {"a": 1}, {"b": 1, "a": 2},  # noqa: E501
    "a'b", 'a"b', "ก\t", "/abs.xlsx", "../x.xlsx", "a/../b.xlsx", "x.pdf", "x", ".xlsx", "a.", "a.XLSX",  # noqa: E501
    "a.docx", "./a//b.xlsx", "int", "key", "choice", "s!C2", "s!A9", "s!Z1", "s!1", "s!A", "t!A1", "0!A1",  # noqa: E501
    "s!A0", "s!A²", "s!a2", "s!ß2", "!A1",
]  # fmt: skip
KEYS = ["path", "seed", "sheets", "rows", "columns", "answers", "name", "kind", "values", "low",
        "high", "zz", "row", "width", "prefix"]
# fmt: on


def holders(value, found: list) -> list:
    if isinstance(value, dict):
        found.append(value)
        for item in value.values():
            holders(item, found)
    elif isinstance(value, list):
        found.append(value)
        for item in value:
            holders(item, found)
    return found


def broken_entries(count: int) -> list:
    rng = random.Random(59)
    bases = [GOOD, {"path": "a.docx", "seed": 2, "rows": 2, "columns": GOOD["sheets"][0]["columns"],
                    "answers": {"expected_a": "0!A2"}}]  # fmt: skip
    entries: list = list(ODD)
    while len(entries) < count:
        entry = copy.deepcopy(rng.choice(bases))
        for _ in range(rng.choice([1, 1, 1, 2])):
            holder = rng.choice(holders(entry, []))
            if isinstance(holder, list):
                if holder and rng.random() < 0.7:
                    holder[rng.randrange(len(holder))] = copy.deepcopy(rng.choice(ODD))
                else:
                    holder.append(copy.deepcopy(holder[0] if holder else rng.choice(ODD)))
            elif holder and rng.random() < 0.25:
                del holder[rng.choice(list(holder))]
            else:
                key = rng.choice([*holder, *holder, *KEYS])
                holder[key] = copy.deepcopy(rng.choice(ODD))
        entries.append(entry)
    return entries


def test_broken_entries_are_refused_with_the_same_sentence(tmp_path):
    refused, built = 0, 0
    for number, entry in enumerate(broken_entries(1500)):
        old = outcome(evalrun.validate_document_entry, entry)
        new = outcome(evaldocs.validate_document_entry, entry)
        # A compiled `void` answers JavaScript's `undefined`, which no caller reads.
        assert (new[0], None if new[0] == "value" else new[1]) == old, entry
        refused += old[0] == "DocumentSetupError"
        if old[0] != "value":
            continue
        task = {"name": f"t{number}", "document_setup": [entry]}
        first = outcome(evalrun.materialise_documents, task, tmp_path, "bare")
        first = (first[0], fields(first[1]) if first[0] == "value" else first[1])
        second = outcome(evaldocs.materialise_documents, task, str(tmp_path), "bare")
        second = (second[0], fields(second[1]) if second[0] == "value" else second[1])
        assert second == first, entry
        built += 1
    assert refused > 300 and built > 100


def test_the_task_level_refusals(tmp_path):
    for declared in (None, [], 0, "", "x", {"a": 1}, 3, [None]):
        task = {"name": "t'", "document_setup": declared}
        old = outcome(evalrun.materialise_documents, task, tmp_path, "bare")
        new = outcome(evaldocs.materialise_documents, task, str(tmp_path), "bare")
        assert new == old, declared
    assert issubclass(evaldocs.DocumentSetupError, evaltasks.EvalConfigError)




NODE_REFUSAL = """given.entries.map((e, n) => {
  try {
    const task = { name: `t${n}`, document_setup: [e] };
    const built = m.materialiseDocuments(task, given.dir, 'bare');
    return ['value', built.map((f) => [f.sha256, f.textBytes, f.answers])];
  } catch (error) { return [error.constructor.name, error.message]; }
})"""


def has_float(value) -> bool:
    if isinstance(value, dict):
        return any(map(has_float, value.values()))
    if isinstance(value, list):
        return any(map(has_float, value))
    return isinstance(value, float)


def test_broken_entries_on_node(tmp_path):
    """Refusals and fixtures of the Node build; a float is left out, Node holds no `1.0`."""
    entries = [e for e in broken_entries(1500) if not has_float(e)]
    old = []
    for number, entry in enumerate(entries):
        task = {"name": f"t{number}", "document_setup": [entry]}
        answer = outcome(evalrun.materialise_documents, task, tmp_path / "py", "bare")
        if answer[0] == "value":
            answer = ("value", [[f.sha256, f.text_bytes, f.answers] for f in answer[1]])
        old.append(list(answer))
    said = node("evaldocs", NODE_REFUSAL, {"entries": entries, "dir": str(tmp_path / "js")})
    # An error that is not a refusal (a bad `width`, a letter with no `ord`) is compared by class.
    for entry, ours, theirs in zip(entries, said, old, strict=True):
        if theirs[0] in ("value", "DocumentSetupError"):
            assert ours == theirs, entry
        else:
            assert ours[0] != "value", entry
    assert sum(o[0] == "DocumentSetupError" for o in old) > 300


def test_tasks_load_on_node():
    folders = [str(folder) for folder in TASK_DIRS]
    said = node("evaltasks", "given.map((d) => m.loadTasks(d))", folders)
    assert said == [evalrun.load_tasks(folder) for folder in TASK_DIRS]


@pytest.mark.parametrize(
    "extra", [{"width": -1}, {"width": 0}, {"width": "3"}, {"width": "x"}, {"prefix": None}]
)
def test_a_key_column_formats_as_before(extra):
    entry = {"path": "a.docx", "seed": 1, "rows": 2,
             "columns": [{"name": "k", "kind": "key", **extra}]}  # fmt: skip
    old = outcome(evalrun.build_document, entry)
    new = outcome(evaldocs.build_document, entry)
    assert (new[0], bytes(new[1]) if new[0] == "value" else new[1]) == old
