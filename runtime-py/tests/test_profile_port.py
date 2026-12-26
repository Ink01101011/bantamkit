"""#316 J105-PT33: the asset YAML reader (`runtime-ts/src/contractdoc.ts`, `parseAssetDocument`),
`profile` and `textutil`, compiled from TypeScript, against PyYAML and the old answers."""

from __future__ import annotations

import random
from pathlib import Path

import pytest
import yaml

from bantamkit._generated.contractdoc import parse_asset_document
from bantamkit.client import BantamError
from bantamkit.contract import ContractParseError
from bantamkit.profile import REQUIRED, default, default_float, load_profile
from bantamkit.textutil import truncate, truncate_counted

ASSETS = Path(__file__).resolve().parents[2] / "assets"
SHIPPED = sorted(ASSETS.rglob("*.yaml"))


def same(a, b) -> bool:
    """Equal as JSON text: `1`, `1.0` and `True` differ, and so does another key order."""
    if type(a) is not type(b):
        return False
    if type(a) is dict:
        return list(a) == list(b) and all(same(a[key], b[key]) for key in a)
    if type(a) is list:
        return len(a) == len(b) and all(map(same, a, b))
    return a == b


def verdict(text: str) -> str:
    try:
        read = parse_asset_document(text)
    except ContractParseError:
        return "refused"
    try:
        return "equal" if same(read, yaml.safe_load(text)) else "another value"
    except yaml.YAMLError:
        return "accepted, and PyYAML refuses it"


def test_the_comparison_can_fail():
    assert not same({"a": 1}, {"a": 1.0})
    assert not same({"a": 1}, {"a": True})
    assert not same({"a": 1, "b": 2}, {"b": 2, "a": 1})
    assert not same(["a "], ["a"])


@pytest.mark.parametrize("path", SHIPPED, ids=lambda p: p.relative_to(ASSETS).as_posix())
def test_every_shipped_asset_reads_as_pyyaml_reads_it(path):
    text = path.read_text(encoding="utf-8")
    assert same(parse_asset_document(text), yaml.safe_load(text))


def broken(rng: random.Random, text: str) -> str:
    """`text` with one line's indentation, tab, quote or bracket broken."""
    lines = text.split("\n")
    kind = rng.choice(["deeper", "shallower", "tab", "quote", "bracket"])
    wanted = {"shallower": "  ", "quote": "\"'", "bracket": "[]{}"}.get(kind)
    fits = [
        at
        for at, line in enumerate(lines)
        if line.strip()
        and not line.lstrip().startswith("#")
        and (
            wanted is None
            or (line.startswith(wanted) if kind == "shallower" else set(wanted) & set(line))
        )
    ]
    if not fits:
        return broken(rng, text)
    at = rng.choice(fits)
    line = lines[at]
    if kind == "deeper":
        line = " " + line
    elif kind == "shallower":
        line = line[1:]
    elif kind == "tab":
        line = "\t" + line.lstrip()
    else:
        cut = rng.choice([i for i, ch in enumerate(line) if ch in wanted])
        line = line[:cut] + line[cut + 1 :]
    lines[at] = line
    return "\n".join(lines)


def test_200_broken_variants_are_refused_or_read_as_pyyaml_reads_them():
    rng = random.Random(33)
    small = [t for t in (p.read_text(encoding="utf-8") for p in SHIPPED) if len(t) < 3000]
    verdicts = {}
    for _ in range(200):
        text = broken(rng, rng.choice(small))
        verdicts.setdefault(verdict(text), []).append(text)
    # "equal": the break fell inside a block scalar or prose, and YAML still reads the document.
    assert set(verdicts) == {"refused", "equal"}, {k: v[0] for k, v in verdicts.items()}
    assert len(verdicts["refused"]) >= 80


READ = [
    "",
    "# only a comment\n",
    "---\na: 1\n",
    "a:\nb: ~\nc: null\n",
    "a: [yes, No, on, OFF, true, False]\n",
    "a: [0, -0, +7, -12, 9007199254740991]\n",
    "a: [1.0, 0.75, .5, 5., -1.5, 010.5, 1.5e+3, 1e5, 1.]\n",
    "a: x # c\nb: x#c\nc: 'x'#c\n",
    "a: one\n  two\n\n  three - four\nb: 2\n",
    "a: 'it''s\n   one \n\n   two'\n",
    'a: "one \\\n   two\\\n   \\ three\\t\n   \\x41\\u00e9\\U0001F600"\n',
    "a: |\n  x\n   y\n\n  z\n\n\nb: |-\n  x\n\nc: |+\n  x\n\n\n",
    "a: >\n  x\n  y\n\n  z\n    deep\n  w\nb: >-\n  x\n  y\n",
    "a: |2\n    x\n  y\nb: >1-\n x\n",
    "a: |\n\n\n  x",
    "a: |\nb: |+\n\nc: 1\n",
    "a: |\n  \ttab\n",
    "a:\n- b: 1\n  c: 2\n-\n- - x\n  - y\nd:\n  - z\n",
    "a:\n  text on\n  its own lines\nb:\n  'quoted'\n",
    "a: {b: 1, 'c':2, \"d\": [x, {e: f}], }\n",
    "a: [one\n two, # c\n three]\n",
    "a: [http://x:80/y, a:b, -1, -x]\n",
    "- a\n- b\n",
    '{"a": [1, 2]}\n',
    "'quoted key': 1\n\"b:c\" : 2\nd:e: 3\n",
    "a: 1\r\nb: |\r\n  x\r\n",
]


@pytest.mark.parametrize("text", READ)
def test_the_subset_reads_as_pyyaml_reads_it(text):
    assert same(parse_asset_document(text), yaml.safe_load(text))


REFUSED = [
    ("a: &x 1\n", "line 1 opens a value with the YAML indicator '&'"),
    ("a: 1\nb: *x\n", "line 2 opens a value with the YAML indicator '*'"),
    ("a: !!str 1\n", "line 1 opens a value with the YAML indicator '!'"),
    ("<<: {a: 1}\n", "line 1 has the key '<<', which YAML does not read as text"),
    ("yes: 1\n", "line 1 has the key 'yes', which YAML does not read as text"),
    ("'1': 1\n", "line 1 has the key '1', which JavaScript does not keep in its place"),
    ("__proto__: 1\n", "line 1 has the key '__proto__', which JavaScript does not keep"),
    ("? a\n: b\n", 'line 1 is not a "key: value" entry or a list item'),
    ("a: 1\n---\nb: 1\n", "line 2 opens or ends a document"),
    ("--- a: 1\n", "line 1 opens or ends a document"),
    ("a: 1\n...\n", "line 2 opens or ends a document"),
    ("%YAML 1.1\n---\na: 1\n", 'line 1 is not a "key: value" entry or a list item'),
    ("just text\n", 'line 1 is not a "key: value" entry or a list item'),
    ("a: 0x1F\n", "line 1 has the plain value '0x1F', which YAML reads as tag:yaml.org,2002:int"),
    ("a: 012\n", "line 1 has the plain value '012', which YAML reads as tag:yaml.org,2002:int"),
    ("a: 1:30\n", "line 1 has the plain value '1:30', which YAML reads as tag:yaml.org,2002:int"),
    ("a: 9007199254740992\n", "line 1 has the plain value '9007199254740992'"),
    ("a: .inf\n", "line 1 has the plain value '.inf', which YAML reads as tag:yaml.org,2002:float"),
    ("a: 1\n b: 2\n", "line 2 has ': ' or a final ':' inside a plain value"),
    ("a: '1'\n b: 2\n", "line 2 is indented under a value that is complete"),
    ("a:\n    b: 1\n  c: 2\n", "line 3 is indented under a value that is complete"),
    ("a: - b\n", "line 1 opens a value with the YAML indicator '-'"),
    ("- a\nb: 1\n", "line 2 is not a list item, as the lines above it are"),
    ("a:\n\tb: 1\n", "line 2 has a tab outside a double-quoted value or a comment"),
    ('a: 1\nb: "x\n', "line 2 opens a quoted value that does not close"),
    ("a: 'x' y\n", "line 1 has content after the end of a value"),
    ('a: "\\ud83d\\ude00"\n', "line 1 has an escape naming half a surrogate pair"),
    ('a: "\\q"\n', "line 1 has an unknown escape \\q"),
    ("a: [1, 2\n", "line 1 ends inside a flow collection"),
    ("a: [b: 1]\n", "line 1 has a flow collection entry not followed by ',' or ']'"),
    ("a: {b, c}\n", 'line 1 has a flow mapping entry that is not "key: value"'),
    ("a: |x\n", "line 1 has a malformed block scalar header"),
    ("a: b\u2028c\n", "line 1 holds U+2028, a YAML line break"),
    ("\ufeffa: 1\n", "line 1 opens with a byte order mark"),
    ("a: " + "[" * 65 + "]" * 65 + "\n", "line 1 nests deeper than 64 levels"),
]


@pytest.mark.parametrize(("text", "sentence"), REFUSED)
def test_outside_the_subset_is_one_sentence_naming_the_line(text, sentence):
    with pytest.raises(ContractParseError) as caught:
        parse_asset_document(text)
    assert isinstance(caught.value, BantamError)
    assert str(caught.value).startswith(sentence)
    assert str(caught.value).endswith("which is outside this reader")
    assert "\n" not in str(caught.value)


@pytest.fixture
def profile_file(tmp_path, monkeypatch):
    (tmp_path / "profiles").mkdir()
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    return tmp_path / "profiles" / "default.yaml"


def test_the_profile_names_answer_python_types(profile_file):
    text = (ASSETS / "profiles" / "default.yaml").read_text(encoding="utf-8")
    text = text.replace("optional_cutoff: 0.75", "optional_cutoff: 1")
    profile_file.write_text(text, encoding="utf-8")
    assert type(load_profile()) is dict
    assert REQUIRED["critique"] == ("max_rounds", "evidence_budget")
    assert (default("agent", "max_turns"), type(default("agent", "max_turns"))) == (10, int)
    assert type(default_float("token_budget", "optional_cutoff")) is float
    for lookup in (default, default_float):
        with pytest.raises(KeyError, match="nope"):
            lookup("agent", "nope")


def test_a_value_that_is_no_number_is_refused(profile_file):
    text = (ASSETS / "profiles" / "default.yaml").read_text(encoding="utf-8")
    profile_file.write_text(text.replace("max_turns: 10", "max_turns: ten"), encoding="utf-8")
    with pytest.raises(ValueError, match="invalid literal"):
        default("agent", "max_turns")
    with pytest.raises(BantamError, match="agent.max_turns is not a number"):
        default_float("agent", "max_turns")


NO_AGENT = "profile 'default' section 'agent' missing key(s): max_turns, observation_budget"
OUTSIDE = "which is outside this reader"


@pytest.mark.parametrize(
    ("text", "sentence"),
    [
        ("", NO_AGENT),
        ("- a\n", NO_AGENT),
        ("agent:\n", NO_AGENT),
        ("agent: {max_turns: 1}\n", NO_AGENT.replace("max_turns, ", "")),
        ("agent: *x\n", f"line 1 opens a value with the YAML indicator '*', {OUTSIDE}"),
    ],
)
def test_a_profile_that_is_not_whole_is_one_sentence(profile_file, text, sentence):
    profile_file.write_text(text, encoding="utf-8")
    with pytest.raises(BantamError) as caught:
        load_profile()
    assert str(caught.value) == sentence


def test_a_profile_that_is_not_utf8_raises_cpythons_error(profile_file):
    profile_file.write_bytes(b"name: \xff\n")
    for call in (load_profile, lambda: default("agent", "max_turns")):
        with pytest.raises(UnicodeDecodeError):
            call()


def test_truncate_cuts_bytes_as_the_slice_did():
    rng = random.Random(33)
    for _ in range(500):
        text = "".join(rng.choice("aé๐😀\n\ufeff") for _ in range(rng.randint(0, 12)))
        budget = rng.randint(-15, 40)
        raw = text.encode()
        if len(raw) <= budget:
            want = (text, 0)
        else:
            dropped = len(raw) - budget
            want = (f"{raw[:budget].decode(errors='ignore')}\n[truncated {dropped} bytes]", dropped)
        assert truncate_counted(text, budget) == want
        assert truncate(text, budget) == want[0]
