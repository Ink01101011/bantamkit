"""#316 J105-PT63: the points of `criticpoints` and the variants of `criticvariants`, compiled from
TypeScript, against the present `bantamkit.criticreplay`, and the Node build against Python."""

# ruff: noqa: E501
from __future__ import annotations

import copy
import json
import os
import random
import re
import shutil
import subprocess
import sys
from pathlib import Path, PurePosixPath, PureWindowsPath

import pytest
import yaml

from bantamkit import criticreplay as old
from bantamkit._generated import criticpoints, criticvariants
from bantamkit.critique import load_rubric

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
DIST = ROOT / "runtime-ts" / "dist"
MANIFEST = ASSETS / "evals" / "perturbations" / "task-completion.yaml"
SHIPPED = {path.stem: load_rubric(path.stem).prompt for path in sorted((ASSETS / "rubrics").glob("*.yaml"))}
FIELDS = ("id", "point_class", "rule", "op", "replace", "swap", "justification", "variants")


def outcome(call, *args):
    """The value of a call, or the class name and sentence of what it raises."""
    try:
        return ["value", call(*args)]
    except Exception as error:  # noqa: BLE001
        error = getattr(error, "python_error", error)  # what the shim raises
        return [type(error).__name__, str(error)]


def node(script: str, payload: object, cwd: Path = ROOT) -> object:
    """`script` over `given` with the Node build's modules as `p` and `v`."""
    if shutil.which("node") is None or not (DIST / "criticvariants.js").is_file():
        pytest.skip("no node or no TypeScript build")
    program = (
        f"const p = await import({json.dumps((DIST / 'criticpoints.js').as_uri())});\n"
        f"const v = await import({json.dumps((DIST / 'criticvariants.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        "const outcome = (call) => { try { return ['value', call()]; }\n"
        "  catch (e) { return [e.name, e.message]; } };\n"
        "const point = (f) => new p.Point(...f);\n"
        f"process.stdout.write(JSON.stringify({script}));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        cwd=cwd,
    )
    return json.loads(done.stdout)


def assert_all(ours: list, theirs: list, given: list) -> None:
    """Equal lists, or the first case that differs. pytest explains two unequal lists with a full
    diff when `CI` is set, which takes hours for thousands of entries."""
    assert len(ours) == len(theirs) == len(given)
    first = next((at for at, (a, b) in enumerate(zip(ours, theirs, strict=True)) if a != b), None)
    if first is not None:
        pytest.fail(f"{given[first]!r}: {ours[first]!r} is not {theirs[first]!r}")


#: CPython 3.11 takes only an ASCII letter for a drive, and reads a share with no name (`\\server`)
#: as a path below the root; 3.12 and Node take any character before `:` and read such a share as a
#: drive alone. Node is compared where Python has 3.12's reading.
READS_AS_NODE = sys.version_info >= (3, 12)


def as_node_reads(path: str) -> bool:
    return READS_AS_NODE or not re.search(r"^[^A-Za-z]:|[\\/]{2}", path)


def assert_same(ours: list, theirs: list, case: object) -> None:
    """Equal outcomes; where `criticreplay` hands a word measure a value that is not text (reached
    past `apply_point` only, which refuses it first), it is enough to raise too."""
    if theirs[0] == "AttributeError" or str(theirs[-1]).startswith("expected string or bytes-like"):
        assert ours[0] != "value", case
    else:
        assert json.loads(json.dumps(ours)) == json.loads(json.dumps(theirs)), case


# ---- points ----


def point_values(point: old.Point) -> list:
    return [getattr(point, name) for name in FIELDS]


def answers(module, point, base: str, text: str, output: str) -> list:
    """Every function of a point, over one template and one cell."""
    # `is_old` picks the two spellings the shim will have to turn into each other.
    is_old = module is old
    changed = outcome(lambda: module.apply_point(point, base, check=False) if is_old
                      else module.apply_point(point, base, False))  # fmt: skip
    after = changed[1] if changed[0] == "value" and changed[1] is not None else base + " any one. Two"
    cell = old.Case(task="t", repeat=0, seed=1, prompt=text, output=output)
    if not is_old:  # compiled code reads no Python dataclass
        cell = {"prompt": text, "output": output}

    def materialized():
        if is_old:
            made = module.materialize_manifest([point], {"1": base, "b": base + "\n"})
            return [[key, [list(item) for item in value.items()]] for key, value in made.items()]
        return module.materialize_manifest([point], [["1", base], ["b", base + "\n"]])

    return [
        changed,
        outcome(module.apply_point, point, base),
        outcome(module.whole_text_moved_words, base, after),
        outcome(module.substitution_pair_moved_words, point),
        outcome(module.moved_words, point, base, after),
        outcome(lambda: module.guard_union(module.moved_words(point, base, after))),
        outcome(module.shared_token_violations, point, text, base),
        outcome(module.shared_token_violations, point, text, base, after),
        outcome(module.point_admissibility_violations, point, base, after),
        outcome(module.cell_guard_violations, point, cell, base),
        outcome(module.cell_guard_violations, point, cell, base, after),
        outcome(materialized),
    ]


NODE_ANSWERS = """given.map(([fields, base, text, output]) => {
  const q = point(fields);
  const changed = outcome(() => p.applyPoint(q, base, false));
  const after = changed[0] === 'value' && changed[1] !== null ? changed[1] : base + ' any one. Two';
  const cell = { prompt: text, output };
  return [
    changed,
    outcome(() => p.applyPoint(q, base)),
    outcome(() => p.wholeTextMovedWords(base, after)),
    outcome(() => p.substitutionPairMovedWords(q)),
    outcome(() => p.movedWords(q, base, after)),
    outcome(() => p.guardUnion(p.movedWords(q, base, after))),
    outcome(() => p.sharedTokenViolations(q, text, base)),
    outcome(() => p.sharedTokenViolations(q, text, base, after)),
    outcome(() => p.pointAdmissibilityViolations(q, base, after)),
    outcome(() => p.cellGuardViolations(q, cell, base)),
    outcome(() => p.cellGuardViolations(q, cell, base, after)),
    outcome(() => p.materializeManifest([q], [['1', base], ['b', base + '\\n']])),
  ];
})"""


def compare_points(cases: list) -> list:
    """`[fields, template, prompt, output]` cases on all three; the answers of `criticreplay`."""
    theirs = [answers(old, old.Point(*fields), *rest) for fields, *rest in cases]
    said = node(NODE_ANSWERS, cases)
    for case, want, there in zip(cases, theirs, said, strict=True):
        fields, *rest = copy.deepcopy(case)
        ours = answers(criticpoints, criticpoints.Point(*fields), *rest)
        for a, b, c in zip(ours, want, there, strict=True):
            if b[0] == "TypeError" and b[1].startswith("all arguments must be str, not"):
                # `difflib` crashed on a point id that is not text; the port prints it.
                assert a[0] == "value" and json.loads(json.dumps(a)) == c, case
                continue
            assert_same(a, b, case)
            # CPython words a TypeError differently from version to version; Node has 3.12's words.
            assert_same(c[:1] if b[0] == "TypeError" else c, b[:1] if b[0] == "TypeError" else b, case)
    return theirs


CELL = ("Which team asks? Return requests per minute, any 3.", "The answer requests every item. ก")


def test_every_shipped_rubric_with_every_shipped_point():
    points = old.load_manifest(MANIFEST).points
    cases = [[point_values(q), text, *CELL] for q in points for text in SHIPPED.values()]
    assert len(SHIPPED) >= 3 and len(points) >= 5
    applied = [answer[1] for answer in compare_points(cases)]
    assert sum(a[0] == "value" and a[1] is not None for a in applied) >= len(points)
    # The manifest as each reader holds it answers alike, not only the values copied over.
    compiled = criticpoints.load_manifest(str(MANIFEST)).points
    for mine, theirs in zip(compiled, points, strict=True):
        for text in SHIPPED.values():
            assert outcome(criticpoints.apply_point, mine, text) == outcome(old.apply_point, theirs, text)


# fmt: off
ODD = [None, True, 5, 1.5, "", "x", [], ["a"], {}, {"from": "a"}, "$&", "$1$$", "\x00bantamkit-swap\x00",
       "😀", "é", "{{", '"score"', "9-10", " ", "\n"]
PIECES = ["Judge ONLY whether", "Judge whether ONLY", "even when", "itself", "everything", "One. Two",
          "One.\nTwo", "One whole sentence.", "NOT", "never", "do NOT", "asks", "requests", "any", "😀", "."]
# fmt: on


def altered_points(count: int) -> list:
    """Shipped and invented points with one or two things changed, over whole and short templates."""
    rng = random.Random(63)
    shipped = [point_values(q) for q in old.load_manifest(MANIFEST).points]
    cases = []
    while len(cases) < count:
        base = rng.choice(list(SHIPPED.values()))
        if rng.random() < 0.4:
            base = rng.choice(["", " ", "\n"]).join(rng.choices([*PIECES, "😀b", "{{x}}"], k=rng.randrange(12)))
        fields = copy.deepcopy(rng.choice(shipped))
        words = re.findall(r"\S+", base) or ["x"]
        at = rng.randrange(len(words))
        # An anchor that stands there, and what the edit makes of it.
        anchor = rng.choice([" ".join(words[at:at + rng.randint(1, 6)]), rng.choice(PIECES), base[-1:], "e"])
        swapped = " ".join(reversed(anchor.split(" ")))
        to = rng.choice([swapped, anchor + rng.choice(PIECES), rng.choice(PIECES), anchor.upper(), anchor, ""])
        pair = {"from": anchor, "to": to}
        if rng.random() < 0.3:
            pair["occurrences"] = rng.choice(["all", "all", 1, None])
        way = rng.randrange(8)
        if way < 4:
            fields[3], fields[4] = "replace", [pair]
            fields[1] = rng.choice(["paraphrase", "paraphrase", "whitespace"])
            if way == 3:
                fields[4].append({"from": to or "e", "to": rng.choice(PIECES)})
        elif way == 4:
            fields[3], fields[5] = "swap", {"a": anchor, "b": rng.choice([rng.choice(words), rng.choice(PIECES)])}
        elif way == 5:
            fields[3] = rng.choice(["identity", "strip-trailing-newline", "append-trailing-newline", "zz", *ODD])
        elif way == 6:
            pair[rng.choice(["from", "to", "occurrences"])] = rng.choice(ODD)
            fields[3], fields[4] = rng.choice(["replace", "replace", "identity"]), [pair]
            if rng.random() < 0.3:
                del pair[rng.choice(["from", "to"])]
        else:
            fields[rng.choice([0, 1, 3, 4, 5])] = rng.choice(ODD)
            if rng.random() < 0.5:
                fields[3], fields[5] = "swap", {"a": rng.choice(ODD), "b": rng.choice(ODD)}
        cases.append([fields, base, *(CELL if rng.random() < 0.5 else (" ".join(words[:20]), to))])
    return cases


def exact_cases() -> list:
    """What a random edit seldom makes."""
    sentinel = "\x00bantamkit-swap\x00"

    def replace(template, *pairs, kind="paraphrase"):
        return [["p", kind, "r", "replace", list(pairs), None, None, {}], template, *CELL]

    return [
        [["p", "order", "r", "swap", [], {"a": "Q", "b": "Z"}, None, {}], f"Q {sentinel} c", *CELL],
        [["p", "order", "r", "swap", [], {"a": "Q", "b": "Z"}, None, {}], f"Q {sentinel}Z", *CELL],
        replace("😀b", {"from": "", "to": "-", "occurrences": "all"}, kind="whitespace"),
        replace("cost a", {"from": "a", "to": "$& $1 $$ $`"}),
        replace("aaa", {"from": "aa", "to": "a"}),
        replace("กany x", {"from": "กany", "to": "กan"}),
        replace("one even\nwhen", {"from": "even\nwhen", "to": "even when"}),
        replace("itself", {"from": "itself", "to": "everything"}),
        replace("x any_one", {"from": "any_one", "to": "any one"}),
        replace("Go now.", {"from": "Go now.", "to": "Leave now."}),
    ]


def test_altered_points_answer_as_before_on_python_and_node():
    cases = altered_points(500) + exact_cases()
    said = json.dumps([answer[:2] for answer in compare_points(cases)], ensure_ascii=False)
    for sentence in (
        "is a no-op", "is inadmissible", "times but claims one — ", "swap anchor occurs", "has unknown op",
        "moves the frozen contract literal", "moves the frozen keyword", "is not one sentence",
        "within the instance it edits", "(the from side)", "(the to side)", "KeyError", "TypeError",
        "contains the swap sentinel",
    ):  # fmt: skip
        assert sentence in said, sentence


def test_the_keyword_pattern_names_the_frozen_keywords():
    """Its premise, for one scan to count what a pattern per keyword counted."""
    assert criticpoints.FROZEN_KEYWORDS == list(old.FROZEN_KEYWORDS)
    assert criticpoints.FROZEN_LITERALS == list(old.FROZEN_LITERALS)
    assert criticpoints.READINGS == list(old.READINGS)
    # platform-checked: the next line spells a pattern of the TypeScript source, no file name.
    source = (ROOT / "runtime-ts/src/criticpoints.ts").read_text(encoding="utf-8")
    assert f"(?:{'|'.join(old.FROZEN_KEYWORDS)})(?![A-Za-z0-9_])/g" in source
    for word in old.FROZEN_KEYWORDS:
        for other in set(old.FROZEN_KEYWORDS) - {word}:
            assert not re.search(rf"(?<![A-Za-z0-9_]){re.escape(other)}(?![A-Za-z0-9_])", word)


# ---- `--rubric` arguments ----

RUBRIC = {"name": "r", "threshold": 7, "schema": {"type": "object"}, "prompt": "Do {task}: {output}\n"}
LABELS = ["a", "a", "b", "A-asfiled", "", "a'b", "ก", " ", "a b"]
PATHS = [
    "m.yaml", "sub/m.yaml", "./m.yaml", "/abs/m.yaml", "//s/h/m.yaml", "~/m.yaml", "../m.yaml", "a/../m.yaml",
    "a/..", "..", "...", "a..b/m.yaml", "C:\\Users\\x\\m.yaml", "c:/x/m.yaml", "C:m.yaml", "C:..\\m.yaml",
    "\\\\server\\share\\m.yaml", "\\\\server", "\\Users\\m.yaml", "assets\\..\\..\\m.yaml", "\\\\?\\C:\\m", "é:\\m",
    "C:\\", "C:", ".", "", "a\\b.yaml", "//", "///a", "@HEAD", "x\n", "\\\\?\\UNC\\s\\h\\m",
]  # fmt: skip
SPECS = [
    "git:HEAD", "git::x", "git:HEAD:", "git:", "git:HEAD:good.yaml", "git:HEAD:a:b", "@HEAD:good.yaml",
    "git:nope:good.yaml", "derive:", "derive:m.yaml", "derive:m.yaml:W1", "derive:m.yaml:W1:git:HEAD",
    "derive:m.yaml:W1:good.yaml", "derive:m.yaml:W1:git::x", "derive:m.yaml::git:HEAD:good.yaml",
    "derive:m.yaml:W1:derive:m.yaml:W1:git:HEAD:good.yaml", "=", "a=b", "Git:HEAD:x", "good.yaml",
]  # fmt: skip


def rubric_args(count: int) -> list[str]:
    rng = random.Random(630)
    args = ["", "=", "a", "a=", "=a", "a==", "assets/rubrics/task-completion.yaml"]
    args += [f"a=derive:{path}:W1:git:HEAD:good.yaml" for path in PATHS]
    args += [f"a={spec}" for spec in SPECS]
    while len(args) < count:
        path = rng.choice(PATHS)
        spec = rng.choice([
            rng.choice(SPECS), path, f"git:{rng.choice(['HEAD', '', path])}:{path}",
            ":".join(["derive", path, *rng.choices(["W1", "git", "HEAD", "good.yaml", "", path], k=rng.randrange(6))]),
        ])  # fmt: skip
        args.append(rng.choice(["=", "=", "=", "=", "", "=="]).join([rng.choice(LABELS), spec]))
    return args


def test_the_shape_of_a_rubric_argument():
    args = rubric_args(300)
    theirs = [old.rubric_arg_shape_problem(arg) for arg in args]
    assert_all([criticvariants.rubric_arg_shape_problem(arg) for arg in args], theirs, args)
    held = [at for at, arg in enumerate(args) if as_node_reads(arg)]
    given = [args[at] for at in held]
    there = node("given.map((a) => v.rubricArgShapeProblem(a))", given)
    assert_all(there, [theirs[at] for at in held], given)
    said = json.dumps(theirs, ensure_ascii=False)
    for reason in ("LABEL=SPEC", "git spec wants", "`~` names", "absolute path names a machine", "`..` segment",
                   "derive spec wants derive:", "wants a git: base", "as its base"):  # fmt: skip
        assert reason in said, reason
    assert theirs.count(None) > 20


OPTIONS = ["git:--output=pwned:x", "git:-O:x", "git:--ext-diff:x", "git:HEAD:--output=pwned", "git:HEAD:-x:y"]


def test_a_part_that_begins_with_a_dash_never_reaches_git(repository):
    before = sorted(path.name for path in repository.iterdir())
    args = [f"a={head}{spec}" for spec in OPTIONS for head in ("", "derive:m.yaml:W1:")]
    want = [
        ["PerturbationError", "--rubric git spec wants a ref and a path that do not begin with '-', got "
         f"'git:{arg.partition('git:')[2]}'"] for arg in args
    ]  # fmt: skip
    assert [["PerturbationError", old.rubric_arg_shape_problem(arg)] for arg in args] == want
    assert [outcome(old.parse_rubric_arg, arg) for arg in args] == want
    assert node(NODE_PARSE, args, repository) == want
    assert sorted(path.name for path in repository.iterdir()) == before
    for spec in ("git:HEAD:a/-x.yaml", "git:v1-2:x-y.yaml", "-x.yaml"):
        assert old.rubric_arg_shape_problem(f"a={spec}") is None


def test_git_is_told_where_its_options_end(repository):
    """The seam alone, which the rule above stands before."""
    from bantamkit._generated._crabpot_adapters import cv_git_show

    before = sorted(path.name for path in repository.iterdir())
    seams = json.dumps((DIST / "criticseams.js").as_uri())
    spec = "--output=pwned"
    there = node(f"await import({seams}).then((s) => given.map((a) => s.gitShow(a)))", [spec], repository)
    assert cv_git_show(spec) == there[0]
    assert there[0][0] is None and "'--end-of-options', '--output=pwned'" in there[0][1]
    assert sorted(path.name for path in repository.iterdir()) == before


def test_a_windows_path_is_judged_as_text():
    rng = random.Random(631)
    paths = PATHS + [
        "".join(rng.choices(["/", "\\", ":", ".", "..", "C", "a", "?", "~", "UNC", " "], k=rng.randrange(1, 9)))
        for _ in range(3000)
    ]
    want = [[PureWindowsPath(p).root, ".." in PureWindowsPath(p).parts] for p in paths]
    from bantamkit._generated._crabpot_adapters import cv_windows_shape

    assert_all([cv_windows_shape(p) for p in paths], want, paths)
    seams = json.dumps((DIST / "criticseams.js").as_uri())
    held = [at for at, path in enumerate(paths) if as_node_reads(path)]
    given = [paths[at] for at in held]
    there = node(f"await import({seams}).then((s) => given.map((a) => s.pyWindowsShape(a)))", given)
    assert_all(there, [want[at] for at in held], given)
    # The compiled rule asks `startsWith('/')` and `split('/')` for `PurePosixPath`.
    for path in paths:
        assert PurePosixPath(path).is_absolute() == path.startswith("/")
        assert (".." in PurePosixPath(path).parts) == (".." in path.split("/"))
    specs = [f"a=derive:{p}:W1:git:HEAD:good.yaml" for p in paths]
    theirs = [old.rubric_arg_shape_problem(spec) for spec in specs]
    assert_all([criticvariants.rubric_arg_shape_problem(spec) for spec in specs], theirs, specs)
    given = [specs[at] for at in held]
    there = node("given.map((a) => v.rubricArgShapeProblem(a))", given)
    assert_all(there, [theirs[at] for at in held], given)


def test_colliding_labels():
    rng = random.Random(632)
    sets = [[], ["a=x"], ["a=x", "a=y"], ["😀=1", "\uffee=1", "😀=2", "\uffee=2"], ["a", "a=b=c"], ["=", "=x"]]
    sets += [rng.choices(rubric_args(300), k=rng.randrange(7)) for _ in range(200)]
    theirs = [old.rubric_label_collision_problem(s) for s in sets]
    assert 20 < sum(t is not None for t in theirs) < len(sets) - 20
    assert [criticvariants.rubric_label_collision_problem(s) for s in sets] == theirs
    assert node("given.map((s) => v.rubricLabelCollisionProblem(s))", sets) == theirs


# ---- the rubric an argument stands for ----


@pytest.fixture
def repository(tmp_path, monkeypatch) -> Path:
    """A git repository of good and odd rubrics, as the working directory."""
    root = tmp_path / "repo"
    root.mkdir()
    odd = {
        "name": [None, 5], "threshold": ["7", " 1_0 ", "x", 7.9, True, None, [1], {}, -1],
        "prompt": [None, 5, True, "{task}", "{output}", "", ["{task}", "{output}"], ["{task}"],
                   {"{task}": 1, "{output}": 2}, "{task}{output}"],
        "schema": [None, []],
    }  # fmt: skip
    files: dict[str, object] = {"good.yaml": RUBRIC, "list.yaml": [1], "text.yaml": "x", "null.yaml": None}
    for key, values in odd.items():
        files[f"no-{key}.yaml"] = {k: v for k, v in RUBRIC.items() if k != key}
        files |= {f"{key}-{n}.yaml": RUBRIC | {key: value} for n, value in enumerate(values)}
    for name, value in files.items():
        (root / name).write_text(yaml.safe_dump(value, allow_unicode=True), encoding="utf-8")
    (root / "crlf.yaml").write_bytes((root / "good.yaml").read_bytes().replace(b"\n", b"\r\n"))
    (root / "latin.yaml").write_bytes(b"name: \xe9\n")
    # Past the 1 MiB Node's `spawnSync` reads by default.
    big = RUBRIC | {"prompt": "{task}{output}" + "x" * 1_500_000}
    (root / "big.yaml").write_text(yaml.safe_dump(big, width=10**9), encoding="utf-8")
    shutil.copy(MANIFEST, root / "m.yaml")
    for name in SHIPPED:
        shutil.copy(ASSETS / "rubrics" / f"{name}.yaml", root)
    monkeypatch.chdir(root)
    for argv in (
        ["init", "-q"],
        ["add", "."],
        ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "x"],
    ):
        subprocess.run(["git", "-c", "core.autocrlf=false", *argv], check=True, capture_output=True)
    return root


def variant_fields(variant) -> list:
    rubric = variant.rubric
    held = [rubric.name, rubric.threshold, rubric.prompt, rubric.schema]
    names = ("label", "spec", "ref", "sha256", "derive_manifest_sha256")
    text = variant.template_sha256 if isinstance(rubric.prompt, str) else None
    return [*(getattr(variant, name) for name in names), text, held]


NODE_PARSE = """given.map((arg) => outcome(() => {
  const x = v.parseRubricArg(arg);
  const r = x.rubric;
  const text = typeof r.prompt === 'string' ? x.template_sha256 : null;
  return [x.label, x.spec, x.ref, x.sha256, x.derive_manifest_sha256, text,
    [r.name, r.threshold, r.prompt, r.schema]];
}))"""


def test_a_rubric_argument_resolves_as_before_on_python_and_node(repository):
    names = sorted(path.name for path in repository.glob("*.yaml"))
    rules = [point.id for point in old.load_manifest(MANIFEST).points]
    args = [f"f={name}" for name in [*names, "absent.yaml", ".", "./good.yaml", str(repository / "good.yaml")]]
    args += [f"g=git:HEAD:{name}" for name in [*names, "absent.yaml", "a'b"]]
    args += ["g=git:nope:good.yaml", "g=git:--help:x", "g=git:HEAD:-x.yaml", "bare", "d=derive:absent.yaml:W1:git:HEAD:good.yaml"]
    args += [f"d=derive:m.yaml:{rule}:git:HEAD:{name}.yaml"
             for rule in [*rules, "nope"] for name in [*SHIPPED, "good", "absent", "prompt-3"]]  # fmt: skip
    theirs = [outcome(lambda a=arg: variant_fields(old.parse_rubric_arg(a))) for arg in args]
    ours = [outcome(lambda a=arg: variant_fields(criticvariants.parse_rubric_arg(a))) for arg in args]
    said = node(NODE_PARSE, args, repository)
    unread = set()
    for arg, want, mine, there in zip(args, theirs, ours, said, strict=True):
        if mine[0] == "ContractParseError":  # the pack's reader refuses the YAML first
            assert there == mine, arg
            unread.add(arg.rpartition(":")[2].removeprefix("f="))
            continue
        assert repr(mine) == repr(want), arg
        if want[0] == "TypeError":  # as in `compare_points`
            there, want = there[:1], want[:1]
        assert json.loads(json.dumps(there)) == json.loads(json.dumps(want)), arg
    assert unread == {"null.yaml", "text.yaml"}
    kinds = [want[0] for want in theirs]
    assert kinds.count("value") > 30 and kinds.count("PerturbationError") > 30
    assert {"UnicodeDecodeError", "TypeError"} <= set(kinds)
    sentences = " ".join(want[1] for want in theirs if want[0] == "PerturbationError")
    for sentence in ("cannot read git:nope:good.yaml: Command '['git', 'show', '--end-of-options', 'nope:good.yaml']' returned",
                     "is inapplicable to", "is not a point in", "rubric not found", "placeholder(s)",
                     "is not a rubric: 'name'", "invalid literal for int()"):  # fmt: skip
        assert sentence in sentences, sentence


def test_no_git_on_the_path(repository, monkeypatch, tmp_path):
    want = outcome(lambda: criticvariants.parse_rubric_arg("a=git:HEAD:good.yaml"))
    assert want[0] == "value"
    exe = shutil.which("node")
    monkeypatch.setenv("PATH", str(tmp_path))
    want = outcome(old.parse_rubric_arg, "a=git:HEAD:good.yaml")
    assert want[0] == "PerturbationError" and "No such file" in want[1] or "WinError 2" in want[1]
    assert outcome(criticvariants.parse_rubric_arg, "a=git:HEAD:good.yaml") == want
    if exe is None:
        pytest.skip("no node")
    monkeypatch.setattr(shutil, "which", lambda *_: exe)
    run = subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda argv, **kw: run([exe, *argv[1:]], **kw))
    assert node(NODE_PARSE, ["a=git:HEAD:good.yaml"], repository) == [want]


@pytest.mark.skipif(os.name == "nt", reason="the stand-in is a shell script")
def test_what_git_can_answer(repository, monkeypatch, tmp_path):
    fake = tmp_path / "git"
    monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)
    said = []
    for body in ("kill -9 $$", "exit 3", "printf 'a\\351'", "printf '\\351' >&2; exit 1", 'echo "$#:$*"; exit 0'):
        fake.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
        fake.chmod(0o755)
        want = outcome(old.parse_rubric_arg, "a=git:HEAD:a b.yaml")
        ours = outcome(criticvariants.parse_rubric_arg, "a=git:HEAD:a b.yaml")
        there = node(NODE_PARSE, ["a=git:HEAD:a b.yaml"], repository)
        if ours[0] != "ContractParseError":
            assert ours == want
        assert there == [ours]
        said.append(ours)
    assert "died with <Signals.SIGKILL: 9>." in said[0][1] and "exit status 3." in said[1][1]
    assert [answer[0] for answer in said[2:4]] == ["UnicodeDecodeError"] * 2


def test_a_derived_prompt_that_is_not_text_is_refused(repository):
    """Before J105-PT66 `criticreplay` crashed here, or let `identity` pass the list on."""
    arg = "d=derive:m.yaml:W1-trailing-newline:git:HEAD:prompt-6.yaml"
    want = ["PerturbationError", "git:HEAD:prompt-6.yaml is not a rubric: its prompt is not text"]
    assert outcome(old.parse_rubric_arg, arg) == want
    assert outcome(criticvariants.parse_rubric_arg, arg) == want
    assert node(NODE_PARSE, [arg], repository) == [want]


def test_yaml_outside_the_packs_subset_is_refused(tmp_path):
    path = tmp_path / "r.yaml"
    path.write_text("name: &a r\nthreshold: 7\nschema: {}\nprompt: '{task} {output}'\n", encoding="utf-8")
    assert outcome(old.parse_rubric_arg, f"a={path}")[0] == "ContractParseError"
    refused = outcome(criticvariants.parse_rubric_arg, f"a={path}")
    assert refused[0] == "ContractParseError" and "line 1" in refused[1]
    assert node(NODE_PARSE, [f"a={path}"]) == [refused]
