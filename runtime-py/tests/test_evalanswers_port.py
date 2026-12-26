"""#316 J105-PT60: `evalanswers`, compiled from TypeScript, through `bantamkit.evalrun` and by
itself, and the Node build against Python."""

from __future__ import annotations

import copy
import dataclasses
import json
import random
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from bantamkit import evalrun
from bantamkit._generated import evalanswers, evaldocs

ROOT = Path(__file__).resolve().parents[2]
TASKS = ROOT / "assets" / "evals" / "document" / "tasks"
DIST = ROOT / "runtime-ts" / "dist"
CHECKS = ("check_expected_against_corpus", "check_question_against_prompt")


@pytest.fixture(scope="module")
def shipped(tmp_path_factory) -> list[tuple[dict, list]]:
    work = tmp_path_factory.mktemp("docs")
    tasks = [t for t in evalrun.load_tasks(TASKS) if t.get("document_setup")]
    assert len(tasks) >= 9
    return [(t, evalrun.materialise_documents(t, work, "bare")) for t in tasks]


def outcome(call, *args):
    """`None` where the call passes (a compiled `void` answers `undefined`), else the refusal."""
    try:
        call(*args)
    except Exception as error:  # noqa: BLE001
        return [type(error).__name__, str(error)]
    return None


def compiled(fixtures) -> list:
    """The same fixtures as the class the compiled checks read: a Python dataclass is not one."""
    return [
        evaldocs.DocumentFixture(
            f.name, str(f.path), f.file_bytes, f.sha256, f.text_bytes, list(f.row_counts), f.answers
        )
        for f in fixtures
    ]


def both(task, fixtures) -> list:
    """The two checks' outcomes, after asserting the compiled ones answer as the present ones."""
    said = []
    for name in CHECKS:
        old = outcome(getattr(evalrun, name), task, fixtures)
        assert outcome(getattr(evalanswers, name), task, compiled(fixtures)) == old, (name, task)
        said.append(old)
    return said


# --------------------------------------------------------------------------- altered tasks

LABELS = [
    "expected_region", "expected_units", "expected_x", "expected_", "question_sku", "question_2",
    "sku", "unasked_sku", "unasked_", "unasked_question_sku", "ป้าย", "expected_ภาค", "7",
]  # fmt: skip
VALUES = [
    "east", "SKU-000137", "SKU-999999", "SKU-000000", "137", "", "ภาคเหนือ", "a'b", 'a"b\n', "๑๓๗",
]  # fmt: skip
ODD = [None, True, 0, 137, 2.5, "", "x", "ค่า", [], ["a"], [137], {}, {"a": 1}, [None]]


def rename(entry, fixture, label: str, to: str) -> None:
    """One answer label under another name, in the declaration and in what was read back."""
    renamed = {(to if k == label else k): v for k, v in fixture.answers.items()}
    fixture.answers.clear()  # the dataclass is frozen, its dict is not
    fixture.answers.update(renamed)
    entry["answers"] = {(to if k == label else k): v for k, v in entry["answers"].items()}


def alter(rng: random.Random, task: dict, fixtures: list) -> None:
    entries = task["document_setup"]
    i = rng.randrange(min(len(entries), len(fixtures)))
    entry, fixture = entries[i], fixtures[i]
    scoring = task["scoring"]
    how = rng.randrange(14)
    if how == 0 and fixture.answers:
        rename(entry, fixture, rng.choice(list(fixture.answers)), rng.choice(LABELS))
    elif how == 1:
        label = rng.choice([*fixture.answers, rng.choice(LABELS)])
        fixture.answers[label] = rng.choice(VALUES)
    elif how == 2:
        if isinstance(scoring.get("expected"), dict) and scoring["expected"]:
            key = rng.choice([*scoring["expected"], "x", "ภาค"])
            scoring["expected"][key] = rng.choice([*ODD, *VALUES])
        else:
            scoring["expected"] = rng.choice(ODD)
    elif how == 3:
        scoring["kind"] = rng.choice(
            ["contains", "json_equal", "tool_trace", "guess", "ชนิด", None, 1, ["contains"]]
        )
    elif how == 4:
        values = [v for v in fixture.answers.values()]
        kept = [v for v in values if rng.random() < 0.6]
        scoring["kind"], scoring["expected"] = "contains", [*kept, *rng.sample(VALUES, 1)]
        if rng.random() < 0.4:
            scoring["expected"] = kept
    elif how == 5:
        prompt = str(task.get("prompt"))
        token = rng.choice([v for v in fixture.answers.values()] or ["SKU-"])
        extra = rng.choice(VALUES)
        task["prompt"] = rng.choice(
            [
                prompt.replace(token, rng.choice(VALUES)),
                f"{prompt} {extra}",
                f"ราคา {extra} กับ{token}เท่าไร",
                f"1{token} {token}2 SKU-๐๐๐๑๓๗ XSKU-000001SKU-000002",
                prompt.upper(),
                "",
                None,
                5,
            ]
        )
    elif how == 6:
        other, second = copy.deepcopy(entry), copy.deepcopy(fixture)
        other["path"] = "อื่น/second.xlsx"
        second = dataclasses.replace(second, name=other["path"])
        if rng.random() < 0.7 and second.answers:
            second.answers[rng.choice(list(second.answers))] = rng.choice(VALUES)
        entries.append(other)
        fixtures.append(second)
    elif how == 7 and fixture.answers:
        label = rng.choice(list(fixture.answers))
        rename(entry, fixture, label, "unasked_" + label)
    elif how == 8:
        for label in list(fixture.answers):
            if rng.random() < 0.8:
                del fixture.answers[label]
                entry["answers"].pop(label, None)
    elif how == 9:
        column = rng.choice(entry["sheets"][0]["columns"])
        key, value = rng.choice(
            [
                ("kind", "key"),
                ("prefix", ""),
                ("prefix", "ร-("),
                ("prefix", "😀"),
                ("width", 1),
                ("width", "3"),
                ("width", 0),
                ("name", None),
            ]
        )
        column[key] = value
    elif how == 10:
        entry["sheets"][0]["rows"] = rng.choice([1, 100, 136, 137])
        entry["sheets"][0].pop("name", None)
    elif how == 11:
        entry.pop("answers", None) if rng.random() < 0.5 else entries.insert(0, "not a mapping")
    elif how == 12:
        task["name"] = rng.choice([*ODD, "ชื่องาน", "it's"])
    else:
        rng.choice([fixtures.clear, lambda: task.pop("scoring"), lambda: task.pop("name")])()


def altered(shipped, count: int) -> list[tuple[dict, list]]:
    rng = random.Random(60)
    cases = []
    while len(cases) < count:
        task, fixtures = rng.choice(shipped)
        task, fixtures = copy.deepcopy(task), [copy.deepcopy(f) for f in fixtures]
        for _ in range(rng.choice([1, 1, 2, 3])):
            if task.get("document_setup") and fixtures and "scoring" in task:
                entry = task["document_setup"][0]
                if isinstance(entry, dict) and "answers" in entry:
                    alter(rng, task, fixtures)
        cases.append((task, fixtures))
    return cases


# --------------------------------------------------------------------------- tests


def test_the_constants_are_the_same():
    for name in (
        "ANSWER_CLAIM_PREFIX",
        "QUESTION_EXEMPT_PREFIX",
        "KEYED_SCORING_KINDS",
        "UNKEYED_SCORING_KINDS",
        "TRACE_SCORING_KINDS",
    ):
        old = getattr(evalrun, name)
        new = getattr(evalanswers, name)
        assert (new if isinstance(old, str) else tuple(new)) == old
    for name in ("UncheckedAnswerError", "UnaskedAnswerError"):
        assert issubclass(getattr(evalanswers, name), evaldocs.EvalConfigError)
    assert not issubclass(evalanswers.UnaskedAnswerError, evalanswers.UncheckedAnswerError)


def test_every_shipped_document_task_passes_both(shipped):
    for task, fixtures in shipped:
        assert both(task, fixtures) == [None, None]
        assert both(task, []) == [None, None]


def test_altered_tasks_are_refused_with_the_same_sentence(shipped):
    seen: list[set] = [set(), set()]
    for task, fixtures in altered(shipped, 1500):
        for held, said in zip(seen, both(task, fixtures), strict=True):
            held.add(None if said is None else (said[0], said[1].split(": ", 1)[-1][:12]))
    # Both halves reached many different refusals, and both still pass some altered tasks.
    assert [len(held) >= 7 and None in held for held in seen] == [True, True], seen


def token_pattern(prefix: str, width: int) -> re.Pattern[str]:
    """What a row's token is, in the words of `re`: the prefix, its digits, no digit beside it."""
    return re.compile(rf"(?<!\d){re.escape(prefix)}\d{{{width}}}(?!\d)")


def test_row_identities_find_what_re_finds(shipped):
    seen = 0
    for task, _ in altered(shipped, 500):
        for entry in task.get("document_setup") or []:
            if not isinstance(entry, dict):
                continue
            for found in evalanswers.row_identity_patterns(entry):
                rows = [f"{found.prefix}{i:0{found.width}d}" for i in (1, 2, 3)]
                assert [found.spelling(i) for i in (1, 2, 3)] == rows
                text = f"{task.get('prompt')} {rows[0]}{rows[1]} {rows[2]}"
                expected = token_pattern(found.prefix, found.width).findall(text)
                assert list(found.tokens(text)) == expected, (entry, text)
                seen += 1
    assert seen > 400


NODE = """given.map(([task, fixtures]) =>
  ['checkExpectedAgainstCorpus', 'checkQuestionAgainstPrompt'].map((name) => {
    try { m[name](task, fixtures); return null; }
    catch (error) { return [error.constructor.name, error.message]; }
  }))"""


def has_float(value) -> bool:
    if isinstance(value, dict):
        return any(map(has_float, value.values()))
    if isinstance(value, list):
        return any(map(has_float, value))
    return isinstance(value, float)


def numbered_label(case) -> bool:
    """A JavaScript object lists a key that is a number first, so its order is not the dict's."""
    return any(label.isdigit() for f in case[1] for label in f.answers)


def test_altered_tasks_on_node(shipped):
    if shutil.which("node") is None or not (DIST / "evalanswers.js").is_file():
        pytest.skip("no node or no TypeScript build")
    cases = [
        c
        for c in [*shipped, *altered(shipped, 1500)]
        if not has_float(c[0]) and not numbered_label(c)
    ]
    assert len(cases) > 1200
    old = [[outcome(getattr(evalrun, name), *case) for name in CHECKS] for case in cases]
    payload = [[task, [dataclasses.asdict(f) for f in fixtures]] for task, fixtures in cases]
    program = (
        f"const m = await import({json.dumps((DIST / 'evalanswers.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        f"process.stdout.write(JSON.stringify({NODE}));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps(payload, default=str),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    for case, ours, theirs in zip(cases, json.loads(done.stdout), old, strict=True):
        for said, was in zip(ours, theirs, strict=True):
            # An error that is not a refusal (a `width` that is no int) is compared by refusing.
            if was is None or was[0].endswith("AnswerError"):
                assert said == was, case[0]
            else:
                assert said is not None, case[0]


def test_row_tokens_are_re_findall_on_python_and_node():
    rng = random.Random(61)
    alphabet = ["S", "K", "-", "(", ".", "\\", "1", "2", "0", "๓", "²", "😀", "ก", " "]
    cases = []
    for _ in range(3000):
        prefix = "".join(rng.choices(alphabet, k=rng.choice([0, 1, 2, 3])))
        width = rng.choice([0, 1, 2, 3, 6])
        parts = rng.choices([*alphabet, prefix, prefix + "0" * width], k=rng.randrange(12))
        cases.append(["".join(parts), prefix, width])
    old = []
    for prompt, prefix, width in cases:
        column = {"kind": "key", "prefix": prefix, "width": width}
        new = evalanswers.row_identity_patterns({"columns": [column]})[0]
        old.append(token_pattern(prefix, width).findall(prompt))
        assert list(new.tokens(prompt)) == old[-1], (prompt, prefix, width)
    assert sum(map(bool, old)) > 500
    if shutil.which("node") is None or not (DIST / "evalanswers.js").is_file():
        pytest.skip("no node or no TypeScript build")
    program = (
        f"const m = await import({json.dumps((DIST / 'evalanswers.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        "process.stdout.write(JSON.stringify(given.map(([p, prefix, width]) =>"
        " new m.RowIdentity('w', prefix, width, 1).tokens(p))));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps(cases),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    assert json.loads(done.stdout) == old
