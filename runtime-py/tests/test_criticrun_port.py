"""#316 J105-PT64: `criticverdict` and `criticrun`, compiled from TypeScript, against the present
`bantamkit.criticreplay` and the Node build: cells, rows, payload shas, the order and the bytes of the
model calls, what is handed over before a failure, and what is raised."""

# ruff: noqa: E501
from __future__ import annotations

import copy
import json
import os
import random
import shutil
import subprocess
from pathlib import Path

import pytest
from crabpot_runtime import _js_m_entries

from bantamkit import criticreplay as old
from bantamkit._generated import criticpoints, criticrun, criticstats, criticvariants, criticverdict
from bantamkit._generated._crabpot_adapters import PyUnicodeDecodeError
from bantamkit.client import APIError, Message, Response, TransportError, Usage
from bantamkit.critique import Rubric, load_rubric

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
DIST = ROOT / "runtime-ts" / "dist"
MANIFEST = ASSETS / "evals" / "perturbations" / "task-completion.yaml"
FIELDS = ("id", "point_class", "rule", "op", "replace", "swap", "justification", "variants")
RAISED = {
    "api": lambda: APIError(500, "boom ก"),
    "transport": lambda: TransportError("no route"),
    "bug": lambda: RuntimeError("a bug of the client"),
}


class Client:
    """Answers in order, the last one for ever; `odd` ones raise. Keeps what it was sent."""

    def __init__(self, spec):
        self.script, self.wire = list(spec["script"]), []
        for name, value in spec["has"].items():
            setattr(self, name, value)

    def chat(self, messages, tools=None, **rest):
        self.wire.append([[m.to_wire() for m in messages], tools, rest, getattr(self, "seed", "none")])
        said = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        if said in RAISED:
            raise RAISED[said]()
        return Response(message=Message(role="assistant", content=said), usage=Usage(len(said or ""), 3))


def outcome(call):
    try:
        return ["value", call()]
    except Exception as error:  # noqa: BLE001
        error = error.python_error if isinstance(error, PyUnicodeDecodeError) else error
        return [type(error).__name__, str(error)]


def plain(value: object) -> object:
    """As the artifacts have it: a key that is no text becomes one, as it does in a JS object."""
    return json.loads(json.dumps(value))


def table_of(guard, is_old: bool) -> list:
    """`(task, repeat) -> ...` as sorted rows, from one dict or from Maps in Maps."""
    if is_old:
        rows = [[task, repeat, [[pid, words] for pid, words in hits.items()]] for (task, repeat), hits in guard.items()]
    else:
        rows = [[t, r, [list(hit) for hit in _js_m_entries(hits)]] for t, repeats in _js_m_entries(guard) for r, hits in _js_m_entries(repeats)]
    return sorted(rows, key=lambda row: (str(row[0]), row[1]))


def result_of(result, is_old: bool) -> list:
    return [
        [list(row.row().items()) for row in result.rows],
        list(plain(result.dropped).items()),
        result.selected,
        result.labels,
        result.threshold,
        [[c.task, c.repeat, c.seed, c.prompt, c.output] for c in result.cells],
        table_of(result.guard, is_old),
        [[name, table_of(table, is_old)] for name, table in result.guard_readings.items()],
        result.guard_mode,
        json.dumps((old if is_old else criticstats).summarize(result, "cafe")),
    ]


def played(case: dict, compiled: bool) -> dict:
    """Everything one run can be seen by."""
    points_module, verdicts = (criticpoints, criticverdict) if compiled else (old, old)
    folder, client, told = Path(case["folder"]), Client(case["client"]), []
    tasks = case["tasks"]
    if compiled:
        cells = outcome(lambda: verdicts.load_cases(str(folder / "t"), tasks, str(folder / "tasks")))
    else:
        cells = outcome(lambda: old.load_cases(folder / "t", tasks, folder / "tasks"))
    seen = {"cells": cells}
    if cells[0] == "value":
        seen["cells"] = ["value", [[c.task, c.repeat, c.seed, c.prompt, c.output] for c in cells[1]]]
    keeps = cells[0] == "value" and (cells[1] or case["empty"])
    held = cells[1] if keeps else [verdicts.Case(*spare) for spare in case["spare"]]

    points = [points_module.Point(*copy.deepcopy(fields)) for fields in case["points"]]
    manifest = points_module.Manifest("r", [], points, {}, "cafe", "the/manifest.yaml")
    variant_class = criticvariants.RubricVariant if compiled else old.RubricVariant
    variants = []
    for kind, label, name, threshold, prompt, schema in case["variants"]:
        rubric = Rubric(name, threshold, prompt, schema)
        variants.append(variant_class(label, "s", f"ref {label}", rubric, "f00d") if kind == "variant" else rubric)
    if case["stranger"]:
        variants.append({"name": "no rubric"})
    options = dict(case["options"])

    def go():
        if compiled:
            return criticrun.run(client, variants, manifest, held, {**options, "onRow": told.append})
        names = {"identityReplays": "identity_replays", "identityOnly": "identity_only"}
        kept = {names.get(key, key): value for key, value in options.items()}
        return old.run(client, variants, manifest, held, **kept, on_row=told.append)

    ran = outcome(go)
    seen["run"] = ["value", result_of(ran[1], not compiled)] if ran[0] == "value" else ran
    seen["told"] = [list(row.row().items()) for row in told]
    seen["wire"] = client.wire
    return seen


NODE = """
import { readFileSync } from 'node:fs';
const load = (name) => import(new URL(name, process.argv[1]).href);
const p = await load('criticpoints.js'), v = await load('criticvariants.js'), q = await load('criticverdict.js');
const r = await load('criticrun.js'), s = await load('criticstats.js'), k = await load('critique.js'), c = await load('client.js');
const raised = {
  api: () => new c.APIError(500, 'boom ก'),
  transport: () => new c.TransportError('no route'),
  bug: () => Object.assign(new Error('a bug of the client'), { name: 'RuntimeError' }),
};
const outcome = async (call) => {
  try { return ['value', await call()]; } catch (e) { return [e.name === 'Error' ? e.constructor.name : e.name, e.message]; }
};
const client = (spec) => {
  const script = [...spec.script];
  return {
    ...spec.has,
    wire: [],
    async chat(messages, options = {}) {
      const { tools = null, ...rest } = options;
      this.wire.push([messages.map((m) => m.to_wire()), tools, rest, 'seed' in this ? this.seed : 'none']);
      await new Promise((resolve) => setImmediate(resolve));
      const said = script.length > 1 ? script.shift() : script[0];
      if (Object.hasOwn(raised, said ?? '')) throw raised[said]();
      return new c.Response(new c.Message('assistant', said), new c.Usage([...(said ?? '')].length, 3));
    },
  };
};
const table = (guard) => [...guard]
  .flatMap(([task, repeats]) => [...repeats].map(([repeat, hits]) => [task, repeat, [...hits]]))
  .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : a[1] - b[1]));
const cell = (x) => [x.task, x.repeat, x.seed, x.prompt, x.output];
const rows = (list) => list.map((row) => Object.entries(row.row()));
const out = [];
for (const given of JSON.parse(readFileSync(0, 'utf8'))) {
  const cells = await outcome(() => q.loadCases(given.folder + '/t', given.tasks, given.folder + '/tasks'));
  const seen = { cells: cells[0] === 'value' ? ['value', cells[1].map(cell)] : cells };
  const keeps = seen.cells[0] === 'value' && (cells[1].length > 0 || given.empty);
  const held = keeps ? cells[1] : given.spare.map((x) => new q.Case(...x));
  const manifest = new p.Manifest('r', [], given.points.map((f) => new p.Point(...f)), {}, 'cafe', 'the/manifest.yaml');
  const variants = given.variants.map(([kind, label, ...rest]) => {
    const rubric = new k.Rubric(...rest);
    return kind === 'variant' ? new v.RubricVariant(label, 's', `ref ${label}`, rubric, 'f00d') : rubric;
  });
  if (given.stranger) variants.push({ name: 'no rubric' });
  const asked = client(given.client), told = [];
  const onRow = async (row) => { await null; told.push(row); };
  const ran = await outcome(() => r.run(asked, variants, manifest, held, { ...given.options, onRow }));
  if (ran[0] === 'value') {
    const x = ran[1];
    ran[1] = [rows(x.rows), Object.entries(x.dropped), x.selected, x.labels, x.threshold, x.cells.map(cell),
      table(x.guard), Object.entries(x.guard_readings).map(([name, held]) => [name, table(held)]), x.guard_mode,
      JSON.stringify(s.summarize(x, 'cafe'))];
  }
  out.push({ ...seen, run: ran, told: rows(told), wire: asked.wire });
}
process.stdout.write(JSON.stringify(out));
"""


def node(script: str, given: object) -> object:
    if shutil.which("node") is None or not (DIST / "criticrun.js").is_file():
        pytest.skip("no node or no TypeScript build")
    done = subprocess.run(
        ["node", "--input-type=module", "-e", script, f"{DIST.as_uri()}/"],
        input=json.dumps(given), capture_output=True, text=True, encoding="utf-8", check=False,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


# ---- seeded runs ----

SHIPPED = {name: load_rubric(name) for name in ("task-completion", "grounded-completion")}
SHORT = "Judge ONLY the facts, any of them.\nTask: {task}\nAnswer: {output}\n9-10 good; 0-4 bad. {{x}}\n"
CHANGED = SHORT.replace("Judge ONLY", "Please judge ONLY").rstrip("\n")
WORDS = "requests per minute asks facts any answer good bad alpha points item every ONLY ไทย 😀 9-10".split()
LABELS = ["before", "after", "ไทย", "it's", "A-asfiled", "task-completion"]


def good(rng) -> str:
    """An answer of the critic, plain or in a fence, its score at times spelled oddly."""
    verdict = {"score": rng.choice([0, 4, 6, 7, 8, 10, 7.0]), "feedback": rng.choice(["ok", "", "ก\n\"q\"", "😀"])}
    if rng.random() < 0.3:
        verdict["reasoning"] = "because"
    text = json.dumps(verdict, ensure_ascii=rng.random() < 0.5)
    return rng.choice([text, text, f"```json\n{text}\n```", f"Sure: {text}"])


def answer(rng) -> str | None:
    if rng.random() < 0.8:
        return good(rng)
    broken = ["not json", None, "", '{"score": 11, "feedback": "x"}', '{"score": "7", "feedback": "x"}', "[1]",
              '{"feedback": "x"}', '{"score": 7}', "{", '{"score": 3, "feedback": null}', *RAISED]  # fmt: skip
    return rng.choice(broken)


def schema_of(rng) -> dict:
    """The shipped schema, or one so wide that `int(data["score"])` meets what a schema stops."""
    if rng.random() < 0.8:
        return copy.deepcopy(SHIPPED["task-completion"].schema)
    return rng.choice([{}, {"type": "object"}, {"type": "object", "required": ["score"], "ก": [0.5, "é", True]}])


def points_of(rng, texts: list[str]) -> list:
    shipped = [[getattr(q, name) for name in FIELDS] for q in old.load_manifest(MANIFEST).points]
    points = [q for q in shipped if rng.random() < 0.6]
    for at in range(rng.choice([0, 0, 0, 1, 1, 2])):
        words = rng.choice(texts).split()
        start = rng.randrange(len(words))
        anchor = " ".join(words[start : start + rng.randint(1, 3)])
        to = rng.choice([f"{anchor} {rng.choice(WORDS)}", f"{rng.choice(WORDS)} {anchor}", rng.choice([rng.choice(WORDS), anchor])])
        pair = {"from": anchor, "to": to, "occurrences": rng.choice(["all", "all", "all", 1])}
        points.append([f"X{at}", rng.choice(["paraphrase", "whitespace", "whitespace", "whitespace", "order"]), "r", "replace", [pair], None, None, {}])
    for q in points:
        q[7] = {}  # the shipped materialization is of other labels
        if rng.random() < 0.05:
            sha = old.sha256_text(rng.choice(texts))
            q[7] = {rng.choice(LABELS): rng.choice([{"applicable": True, "sha256": sha}, {"applicable": False}, {}, None])}
    if points and rng.random() < 0.05:
        points.append([*points[-1][:0], "twin", *points[-1][1:]])
    rng.shuffle(points)
    return points


def transcript(rng, task: str, repeat: int) -> bytes:
    data = {"task": task, "repeat": repeat, "seed": rng.randrange(2**32), "output": f"{WORDS[repeat]} {task} asks", "messages": []}
    if rng.random() < 0.06:
        data["output"] = " ".join(rng.choices(WORDS, k=4))
    if rng.random() < 0.06:
        key, value = rng.choice([
            ("output", None), ("seed", None), ("seed", "12"), ("seed", 3.0), ("seed", "x"), ("seed", [1]), ("repeat", "1"),
            ("repeat", None), ("repeat", True), ("task", "missing"), ("task", ["a"]), ("task", None), ("output", "\ud800x"),
        ])  # fmt: skip
        data[key] = value
    if rng.random() < 0.03:
        del data[rng.choice(["task", "repeat", "seed", "output"])]
    text = json.dumps(data)
    if rng.random() < 0.02:
        return rng.choice([b"", b"{", b"\xff\xfe", b"[]", b"3", b'{"task": 1} x', text.encode()[:-3], b"\xef\xbb\xbf" + text.encode()])
    return text.encode()


def seeded_case(rng, folder: Path) -> dict:
    texts = rng.choice([[SHORT, CHANGED], [SHIPPED["task-completion"].prompt, SHIPPED["task-completion"].prompt.rstrip("\n")]])
    if rng.random() < 0.05:
        texts = [texts[0], texts[1] + rng.choice([" {evidence}", " {", " }", " {task}"])]
    (folder / "t").mkdir(parents=True)
    (folder / "tasks").mkdir()
    names = rng.sample(["alpha", "beta-2", "ก", "1"], k=rng.randint(1, 3))
    for name in names:
        prompt = json.dumps(" ".join(rng.choices(WORDS, k=5)), ensure_ascii=False)
        (folder / "tasks" / f"{name}.yaml").write_text(f"name: x\nprompt: {prompt}\n", encoding="utf-8", newline="\n")
    for at in range(rng.choice([0, 1, 2, 2, 3, 4])):
        name = rng.choice(names)
        (folder / "t" / f"{rng.choice('abc')}{at}.json").write_bytes(transcript(rng, name, rng.randrange(3)))
    (folder / "t" / "notes.txt").write_text("no transcript", encoding="utf-8")

    labels = rng.sample(LABELS, k=3)
    variants = []
    for at in range(rng.choice([1, 2, 2, 2, 3])):
        label = labels[at] if rng.random() < 0.97 else labels[0]
        threshold = 7 if rng.random() < 0.98 else rng.choice([5, 6.5])
        variants.append([rng.choice(["variant", "variant", "rubric"]), label, label, threshold, texts[at % 2], schema_of(rng)])
    if rng.random() < 0.02:
        variants = []
    has = {}
    if rng.random() < 0.9:
        has["seed"] = rng.choice([None, 5])
    if rng.random() < 0.9:
        has["model"] = rng.choice(["fake-14b", "ไทย", "", None])
    if rng.random() < 0.8:
        has["_response_format_unsupported"] = rng.choice([False, False, True])
    options = {}
    if rng.random() < 0.6:
        options["replays"] = rng.choice([1, 2, 3, 3, 0] if rng.random() < 0.2 else [1, 2])
    if rng.random() < 0.8:
        options["identityReplays"] = rng.choice([1, 2, 3])
    if rng.random() < 0.15:
        options["identityOnly"] = rng.choice([True, False])
    if rng.random() < 0.3:
        options["guard"] = rng.choice(["strict", None] if rng.random() < 0.1 else ["warn", "error"])
    if rng.random() < 0.4:
        options["model"] = rng.choice(["named", ""])
    steady = rng.random() < 0.6
    return {
        "folder": str(folder),
        "tasks": rng.choice([None, None, None, [], names[:1], ["nobody"]]),
        "spare": [["alpha", 0, 11, "requests per minute", "asks 10"], ["alpha", 2, 12, "x", "y"], ["Z", 10, 1, "x", "item"]],
        "points": points_of(rng, texts),
        "variants": variants,
        "empty": rng.random() < 0.1,
        "stranger": rng.random() < 0.02,
        "client": {"script": [good(rng) if steady else answer(rng) for _ in range(12)], "has": has},
        "options": options,
    }


def compare(folder: Path, seed: int, count: int) -> list[dict]:
    """Every seeded case on all three; what `criticreplay` answered."""
    rng = random.Random(seed)
    cases = [seeded_case(rng, folder / str(at)) for at in range(count)]
    theirs = []
    for case in cases:
        before, after = played(case, False), played(case, True)
        assert after == before, case
        theirs.append(before)
    for case, want, there in zip(cases, theirs, node(NODE, cases), strict=True):
        for part, said in plain(want).items():
            # CPython words a TypeError and an AttributeError by version: the class is compared.
            loose = said and said[0] in ("TypeError", "AttributeError")
            if part == "run" and said[0] == "value":  # texts of JSON: `7.0` is `7` on Node
                said[1][-1], there[part][1][-1] = json.loads(said[1][-1]), json.loads(there[part][1][-1])
            assert (there[part][:1] == said[:1]) if loose else (there[part] == said), (part, case)
    return theirs


def test_seeded_runs_are_the_ones_of_criticreplay_on_python_and_node(tmp_path):
    seen = compare(tmp_path, 64, int(os.environ.get("BANTAMKIT_CRITICRUN_CASES", "250")))
    said = json.dumps(seen, ensure_ascii=False)
    assert sum(one["run"][0] == "value" for one in seen) > len(seen) / 4
    assert sum(one["run"][0] != "value" and bool(one["told"]) for one in seen) >= 5  # rows, then a failure
    for sentence in (
        "is not a transcript", "is not readable as JSON", "records no seed", "disagree about cell", "task asset not found",
        "violated on", "unknown guard mode", "produce the same template", "is inadmissible on variant",
        "has drifted from the rubric", "share the label", "disagree on threshold", "variants must be RubricVariant",
        "nothing to replay: no cells", "nothing to replay: no rubric variants", "replays must be >= 1",
        "StructuredOutputError", "APIError", "TransportError", "RuntimeError",
    ):  # fmt: skip
        assert sentence in said, sentence


# ---- the payload shas ----


def frozen_cell():
    """The cell two committed record families hold, and the sha each has of it (RB-P18)."""
    data = ROOT / "docs" / "eval-data"
    sa3 = json.loads((data / "2026-08-11-sa3-14b-nav-prod-port-critic-replay.json").read_text(encoding="utf-8"))
    lines = (data / "2026-08-11-pb14-14b-nav-prod-port-perturbation.jsonl").read_text(encoding="utf-8").splitlines()
    rows = [json.loads(line) for line in lines]
    row = next(r for r in rows if (r["point"], r["variant"], r["repeat"]) == ("identity", "A-asfiled", 0))
    entry = next(e for e in sa3["replay_verdicts"] if (e["ref"], e["repeat"]) == ("d2f78b7", 0))
    return sa3, row, criticverdict.payload_shas_recorded(entry["payload_sha256"])


def test_one_request_still_has_the_shas_both_committed_records_hold():
    sa3, row, canonical = frozen_cell()
    client = Client({"script": ['{"score": 5, "feedback": ""}'], "has": {"seed": None, "model": sa3["model"], "_response_format_unsupported": False}})
    cell = criticverdict.Case(sa3["task"], 0, row["seed"], sa3["task_prompt"], sa3["answer_replayed"])
    (verdict,) = criticverdict.replay_verdicts(client, SHIPPED["task-completion"], cell)
    assert verdict.prompt_sha256 == row["prompt_sha256"]
    assert verdict.payload_sha256 == row["payload_sha256"]
    assert [verdict.payload_canonical_sha256] == canonical
    assert (verdict.guard_violations, verdict.guard_readings, client.seed) == ([], {}, row["seed"])


# fmt: off
FORMATS = [None, {}, {"b": 1, "a": {"d": [1, "é", None, True], "c": 0.1}}, {"é": "\x7f\u2028\x00\\\"/", "z": -1, "Z": 1e300},
           {"😀": 1, "\uffff": 2, "a": 1e-7}, {"n": 1e22, "m": 123456789.125}, {"schema": {"type": ["object"], "x": []}}]
WHOLE = [{"a": 1.0}, {"a": [2.0, -0.0]}, {"9": 1, "a": 2, "1": 3}, {"n": 2**60 + 1}, {"n": 1e16}]
# fmt: on


def test_neither_payload_recipe_moves_by_a_byte():
    given = [[model, seed, text, form] for model in ("m", "", None, "ไทย") for seed in (None, 0, 2**32 - 1)
             for text in ("", 'ก "q"\n😀') for form in FORMATS + WHOLE]  # fmt: skip
    want = [list(old._payload_shas(m, s, [Message("user", t)], f)) for m, s, t, f in given]
    assert [criticverdict.payload_shas(m, s, [Message("user", t)], f) for m, s, t, f in given] == want
    script = NODE.split("const raised")[0] + (
        "process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, 'utf8'))"
        ".map(([m, s, t, f]) => q.payloadShas(m, s, [new c.Message('user', t)], f))));"
    )
    differ = {json.dumps(case[3]) for case, a, b in zip(given, node(script, given), want, strict=True) if a != b}
    # FORCED: what a double, or the order of a JS object's keys, cannot hold. `1e16` does hold.
    assert differ <= {json.dumps(form) for form in WHOLE}
    assert json.dumps({"a": 1.0}) in differ


def test_a_recorded_sha_field_is_read_as_before():
    odd = ["ab", "", [], ["a"], ["a", "b"], ["a", 1], None, 5, 1.5, {"a": 1}, [["a"]], True, [None], "it's"]
    for value in odd:
        ours, theirs = outcome(lambda v=value: criticverdict.payload_shas_recorded(v)), outcome(lambda v=value: old.payload_shas_recorded(v))
        assert plain(ours) == plain(theirs), value
    script = NODE.split("const client")[0] + (
        "process.stdout.write(JSON.stringify(await Promise.all(JSON.parse(readFileSync(0, 'utf8'))"
        ".map((held) => outcome(() => q.payloadShasRecorded(held))))));"
    )
    assert node(script, odd) == [plain(outcome(lambda v=value: old.payload_shas_recorded(v))) for value in odd]


def summed(seen: dict) -> dict:
    """What `played` saw, without the order in which a JS object lists the labels 2 and 7."""
    seen = plain(seen)
    if seen["run"][0] == "value":
        kept = seen["run"][1]
        kept[1], kept[-1] = dict(kept[1]), json.loads(kept[-1])
    return seen


def test_a_point_id_and_a_label_that_are_no_text_stay_what_they_are(tmp_path):
    """YAML hands over `id: 5`: a row, a table and the summary's lists name the point 5, not "5", in the
    order of numbers, and the point is as tainted as one named by a text."""
    case = seeded_case(random.Random(3), tmp_path / "a")
    twist = [["W", "whitespace", "r", "replace", [{"from": "requests", "to": "asks"}], None, None, {}] for _ in range(4)]
    for q, name, to in zip(twist, (5, 10, 1, 3), ("asks", "minute", "points", "alpha"), strict=True):
        q[0], q[4][0]["to"] = name, to
    prompt = "requests any\n{task} {output}"
    for guard in ("warn", "error"):
        case.update(points=twist, stranger=False, tasks=["nobody"], empty=False, options={"guard": guard, "replays": 1})
        case["variants"] = [["variant", 7, "n", 7, prompt, {}], ["rubric", 2, 2, 7, prompt + ".", {}]]
        case["client"] = {"script": ['{"score": 8}'], "has": {}}
        before, after = played(case, False), played(case, True)
        assert after == before
        assert before["run"][0] == ("value" if guard == "warn" else "PerturbationError")
        assert summed(node(NODE, [case])[0]) == summed(before)
        if guard == "warn":
            summary = json.loads(before["run"][1][-1])
            assert [hit["point"] for hit in summary["guard"]["violations"]] == [1, 3, 5, 10]
            assert summary["cells"][0]["variants"]["7"]["guard_dropped"]["family_size"] == 0
