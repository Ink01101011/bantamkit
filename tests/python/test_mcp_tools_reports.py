"""The compiled `skill_audit`, `repo_map` and `token_ledger` against the handlers they replaced.

`repo_map` is not registered on the server (job50 I5), so there is no old handler to call: its
replies are held against the engine and the hand-written `repo_map_reply`, its refusals against the
sentences of the dormant handler.
"""

import json
import os

import pytest

pytest.importorskip("mcp")

from reference_mcp_server import repo_map_reply  # noqa: E402
from test_mcp_runner import Bed, outcome  # noqa: E402

from bantamkit import repomap  # noqa: E402
from bantamkit.contract import tool_failed  # noqa: E402

RATE = {
    "recorded": "2026-09-11",
    "source": "a test",
    "input_tokens": 3000000,
    "cache_creation_input_tokens": 3750000,
    "cache_read_input_tokens": 300000,
    "output_tokens": 15000000,
}


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def skill(root, rel, name, description):
    write(root / rel / "SKILL.md", f"---\nname: {name}\ndescription: {description}\n---\n")


def record(session, request, **usage):
    zero = dict.fromkeys(
        ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"),
        0,
    )
    message = {"usage": {**zero, **usage}} if usage else {}
    return json.dumps(
        {
            "sessionId": session,
            "requestId": request,
            "type": "assistant",
            "cwd": "/w/ไทย",
            "timestamp": "2026-01-02T03:04:05Z",
            "message": message,
        },
        ensure_ascii=False,
    )


@pytest.fixture
def places(tmp_path):
    cache = tmp_path / "cache"
    skill(cache, "market/plug/1.0.0/skills/one", "one", 'Use when "reading ไฟล์".')
    skill(cache, "market/plug/2.0.0/skills/one", "one", 'Use when "reading ไฟล์" 😀.')
    skill(cache, "market/other/1.0.0/skills/two", "two", 'Use when "reading ไฟล์".')
    skill(cache, "local", "local", "Use when local. " + "long " * 80)
    write(cache / "broken" / "SKILL.md", "---\nname: [\n")
    (cache / "bytes").mkdir()
    (cache / "bytes" / "SKILL.md").write_bytes(b"\xff")

    logs = tmp_path / "logs"
    lines = [
        record("s1", "r1", input_tokens=5, output_tokens=7, cache_read_input_tokens=2**52),
        record("s1", "r1", input_tokens=5, output_tokens=7),
        record("s2", "r2", input_tokens=1, output_tokens=1),
        record("s2", "r3"),
        "{",
        "[]",
    ]
    write(logs / "p" / "a.jsonl", "\n".join(lines) + "\n")
    (logs / "bad.jsonl").write_bytes(b"\xff\n")

    repo = tmp_path / "repo"
    write(repo / "a.py", "def parse_config(path):\n    return load_table(path)\n")
    write(repo / "lib" / "b.ts", "export function load_table(p: string) { return p; }\n")
    write(repo / "c.js", "function renderTable() { return parse_config(); }\n")

    (tmp_path / "empty").mkdir()
    prices = {
        "schema_version": 1,
        "currency": "USD",
        "unit": "micro_usd_per_million_tokens",
        "rates": {"m": RATE},
    }
    write(tmp_path / "prices.json", json.dumps(prices))
    write(tmp_path / "broken.json", "{")
    skill(cache, "shut", "shut", "Use when shut.")
    # platform-checked: where a mode closes nothing the file is read, by both handlers alike.
    (cache / "shut" / "SKILL.md").chmod(0)
    write(logs / "shut.jsonl", lines[0] + "\n").chmod(0)
    write(tmp_path / "shut.json", "{}").chmod(0)
    closed = tmp_path / "closed"
    skill(closed, "inner", "inner", "Use when closed.")
    write(closed / "t.jsonl", lines[0] + "\n")
    write(closed / "d.py", "def hidden_thing():\n    pass\n")
    closed.chmod(0)
    yield tmp_path
    closed.chmod(0o755)


def calls(base):
    cache, logs = str(base / "cache"), str(base / "logs")
    roots = [str(base / name) for name in ("empty", "missing", "closed", "prices.json")]
    roots += ["", cache + "/", logs + "\0x"]
    one = [("skill_audit", {"root": r}) for r in [cache, *roots]]
    one += [
        ("skill_audit", {"root": cache, **more})
        for more in (
            {"budget": 0},
            {"budget": 1},
            {"budget": 2**53 - 1},
            {"budget": -1},
            {"budget": -(2**70)},
            {"check": "nope"},
            {"check": "budget", "budget": 1},
            {"check": "duplicates"},
            {"enabled": []},
            {"enabled": ["plug@market"]},
            {"usage": {}},
            {"usage": {"plug:one": 2**70, "local": 0, "__proto__": 1}},
            {"versions": {"plug@market": "1.0.0"}},
        )
    ]
    one += [("token_ledger", {"root": r}) for r in [logs, *roots]]
    one += [
        ("token_ledger", {"root": logs, **more})
        for more in (
            {"model": ""},
            {"model": "m", "prices": str(base / "prices.json")},
            {"model": "unpriced", "prices": str(base / "prices.json")},
            {"model": "m"},
            {"model": "m", "prices": str(base / "broken.json")},
            {"model": "m", "prices": str(base / "missing.json")},
            {"model": "m", "prices": str(base / "empty")},
            {"model": "m", "prices": str(base / "shut.json")},
            {"prices": str(base / "broken.json")},
        )
    ]
    return one


@pytest.mark.parametrize("degraded", [False, True])
def test_the_audit_and_the_ledger_answer_and_record_as_the_present_handlers(places, degraded):
    bed = Bed(places / "bed")
    if degraded:
        bed.degrade()
    given = calls(places)
    for name, arguments in given:
        before = json.dumps(arguments)
        old, new = outcome(bed.old, name, arguments), outcome(bed.new, name, arguments)
        # a name in a refusal is printed without its control characters
        assert new == old.replace("\\u0000", " "), (name, arguments)
        assert json.dumps(arguments) == before, "the arguments were changed"
        assert ("bantamkit_status" in new) == degraded
    assert bed.records("new") == bed.records("old")
    seen = {json.loads(line)["outcome"] for line in bed.records("new")}
    assert {"audited", "read", "refused"} <= seen


def test_the_fixture_reaches_what_it_is_for(places):
    bed = Bed(places / "bed")
    audit = json.loads(bed.new("skill_audit", {"root": str(places / "cache"), "budget": 1}))
    assert audit["findings"] and (audit["omissions"] or os.name == "nt")
    ledger = json.loads(
        bed.new(
            "token_ledger",
            {"root": str(places / "logs"), "model": "m", "prices": str(places / "prices.json")},
        )
    )
    assert ledger["totals"]["cache_read_input_tokens"] == 2**52
    assert ledger["cost"]["micros"] > 0 and (ledger["omissions"] or os.name == "nt")


def mapped(root, shown, **options):
    result = repomap.repo_map(root, **options)
    reply = repo_map_reply(result)
    return reply.replace(f"budget: {result.budget} UTF-8", f"budget: {shown} UTF-8"), result


@pytest.mark.parametrize(
    ("arguments", "options"),
    [
        ({}, {}),
        ({"focus": ["a.py", "nothing"]}, {"focus": ["a.py", "nothing"]}),
        ({"budget": 0}, {"budget": 0}),
        ({"budget": 1}, {"budget": 1}),
        ({"budget": 40}, {"budget": 40}),
        ({"budget": 2**70 + 1}, {"budget": 2**70 + 1}),
    ],
)
def test_a_map_is_the_engines(places, arguments, options):
    bed = Bed(places / "bed")
    root = str(places / "repo")
    reply, result = mapped(root, arguments.get("budget", repomap.DEFAULT_BUDGET), **options)
    given = {"root": root + "/.//", **arguments}
    assert bed.new("repo_map", given) == reply
    assert result.nodes == 3
    (line,) = bed.records("new")
    assert json.loads(line)["outcome"] == "mapped"
    assert json.loads(line)["detail"] == {
        "definitions": result.definitions,
        "edges": result.edges,
        "files_rendered": result.files_rendered,
        "listing_bytes": result.listing_bytes,
        "nodes": result.nodes,
    }


def test_a_map_of_an_empty_and_of_a_closed_root(places):
    bed = Bed(places / "bed")
    for name in ("empty", "closed"):
        reply, _ = mapped(places / name, repomap.DEFAULT_BUDGET)
        assert bed.new("repo_map", {"root": str(places / name)}) == reply


def test_the_refusals_of_the_map(places):
    bed = Bed(places / "bed")
    missing, file = str(places / "missing"), str(places / "prices.json") + "/"
    refusals = [
        ({"root": ""}, "root must not be empty; name the directory to map"),
        ({"root": ".", "budget": -(2**70)}, f"budget must not be negative; got {-(2**70)}"),
        ({"root": missing}, f"no such directory: {missing}"),
        ({"root": "a\0b"}, "no such directory: a b"),
        ({"root": file}, f"{file} is a file, not a directory to map"),
    ]
    for arguments, detail in refusals:
        assert bed.new("repo_map", arguments) == tool_failed("repo_map", detail)
    records = [json.loads(line) for line in bed.records("new")]
    assert [(r["outcome"], r.get("detail", {})) for r in records] == [("refused", {})] * 5


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="needs a directory that denies")
def test_a_stat_that_is_denied_is_raised_and_recorded(places):
    bed = Bed(places / "bed")
    with pytest.raises(PermissionError):
        bed.new("repo_map", {"root": str(places / "closed" / "x")})
    (line,) = bed.records("new")
    assert json.loads(line)["detail"] == {"type": "PermissionError"}
