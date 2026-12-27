"""U11: `bantamkit_status`, its prompt, and a footer that appears only when something is wrong.

The contract these nodes hold is `docs/status.md`, which `runtime-ts` implements against.
Four of them carry the unit, and each one is the answer to "how would you know this is not
vacuous":

* `test_the_footer_is_on_a_degraded_call_and_absent_from_a_healthy_one` — the PAIR. One
  half alone proves nothing: a footer that is always emitted passes the first assertion and
  a footer that is never emitted passes the second. Only both together say "conditional".
* `test_<each>_is_observed_when_it_is_constructed` — four nodes, one per condition, each of
  which builds the broken state on disk and then reads the report. A condition that cannot
  be constructed is not claimed, so a condition with no node here must not be in the list.
  **AMENDED 2026-09-11 (J46-11, `docs/roadmap-agent-stack.md` AS-7): five, not four.**
  `install-source-missing` joined the list, last, and
  `test_an_install_whose_origin_path_is_gone_is_observed_and_named` is its node — built the
  same way, from a real path that is really deleted.
* `test_no_argument_value_reaches_the_status_report_or_the_footer` — the absence asserted
  POSITIVELY, against a sentinel that provably went into three different tools.
* `test_the_server_refuses_to_start_without_the_status_manifest_entry` — the registration
  is read out of `assets/tools/`, so deleting the entry must stop the process rather than
  quietly serve seven tools. (served-tools: dated — "seven" is the surface as it stood
  when this node was written; the node asserts a refusal, not a count.)
"""

import asyncio
import json
import os
import shutil
import subprocess
import sys
import sysconfig
import tomllib
from pathlib import Path

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402

from bantamkit import skillpropose, skillreport, updatecheck  # noqa: E402
from bantamkit.assets import AssetNotFound, assets_root  # noqa: E402
from bantamkit.eventlog import EventLog  # noqa: E402
from bantamkit.mcpserver import (  # noqa: E402
    SERVED_PROMPTS,
    SERVED_RESOURCE_TEMPLATES,
    STATUS_NAME,
    build_server,
    degraded_conditions,
)
from bantamkit.memory import Memory, undegraded_index_ceiling  # noqa: E402
from bantamkit.memory.__main__ import _PROG  # noqa: E402

FOOTER_MARK = "⚠️ bantamkit degraded"
HEALTHY_LINE = "bantamkit Active 🟢"
DEGRADED_LINE = "bantamkit Degraded 🟠"


@pytest.fixture(autouse=True)
def record_home(tmp_path, monkeypatch):
    """A home nobody lives in, for every node here — the report now reads a file off it.

    `AUTOUSE`, because the report's last line is a function of the operator's own
    `~/.bantamkit/update-check.json`. A node that asserted the line against the real home
    would pass on a machine that has never run `--update` and fail on one that has, which is
    the "passes on a Tuesday" shape this whole surface is written against. The redirection
    moves `updatecheck._home` — the one seam every path in that module derives from — so it
    is total, and the `.bantamkit` directory is made so a record can be constructed.

    The default state is therefore `never checked`: the directory is empty.

    #204 (job69 J69-7): the report's storage lines read `Path.home()` -- the tiers, the logs
    and `retention.json` -- so `HOME`/`USERPROFILE` move to the same root, and the native
    override is cleared so the host-data tier is the redirected home's, not the operator's.
    """
    root = tmp_path / "record-home"
    (root / ".bantamkit").mkdir(parents=True)
    monkeypatch.setattr(updatecheck, "_home", lambda: root)
    monkeypatch.setenv("HOME", str(root))
    monkeypatch.setenv("USERPROFILE", str(root))
    monkeypatch.delenv("CLAUDE_COWORK_MEMORY_PATH_OVERRIDE", raising=False)
    return root


def write_update_record(home: Path, text: str) -> Path:
    """The record, exactly as given — including shapes no writer would produce."""
    path = home / ".bantamkit" / "update-check.json"
    path.write_text(text, encoding="utf-8")
    return path


def running_version() -> str:
    """The version the report prints on line 2, which is the one the update line compares.

    Read off the report rather than off `__version__` so the two halves cannot drift: the
    line under test claims something ABOUT the number line 2 carries.
    """
    from bantamkit.mcpserver import build_identity

    return str(build_identity()["version"])


def run(coro):
    return asyncio.run(coro)


def make_memory(tmp_path, **kwargs) -> Memory:
    """A `Memory` whose store is ON DISK, because every test below breaks one by hand.

    THE `mkdir` IS THE FIXTURE'S OWN AS OF job48, and it is a fixture change and not a
    weakened assertion. The project layer is built `create=False` -- a cwd that nothing can
    be created under must be a refused write and not a startup crash -- so constructing a
    `Memory` no longer brings `facts/` and `archive/` into existence. The tests here all
    start from a store that is already there (`_break_the_project_layer` rmtree's `facts/`;
    the budget helper saves into it), so the directories they were relying on the
    constructor for are made here instead. Not one assertion below moves.
    """
    root = tmp_path / "store"
    (root / "facts").mkdir(parents=True, exist_ok=True)
    (root / "archive").mkdir(parents=True, exist_ok=True)
    return Memory(store=root, **kwargs)


def status_of(server) -> str:
    """The report, off the wire, through the tool. Never by calling the function directly.

    `test_mcp_endpoint.py` states the reason at length and it applies here: a node that
    called `status_report()` would agree with itself through any registration mistake, and
    the registration is half of what this unit added.
    """

    async def scenario():
        async with Client(server) as c:
            return (await c.call_tool(STATUS_NAME, {})).content[0].text

    return run(scenario())


def validate_reply(server) -> dict:
    """A call to a tool that touches NEITHER the memory store nor the asset pack.

    `validate_json` is the carrier on purpose: three of the four conditions are built by
    breaking something `memory_recall` would itself trip over, and a footer observed on a
    reply that failed for the same reason would prove nothing about the footer.
    """

    async def scenario():
        async with Client(server) as c:
            answer = await c.call_tool("validate_json", {"output": "{}", "schema": {}})
            return answer.structured_content

    return run(scenario())


# --------------------------------------------------------------------------- the surface


def test_the_status_tool_is_served_and_answers_active_on_a_healthy_server(tmp_path):
    memory = make_memory(tmp_path)
    report = status_of(build_server(memory))
    lines = report.split("\n")
    assert lines[0] == HEALTHY_LINE
    # AMENDED job69 J69-7 (#204): 6 -> 10, the four storage lines appended after line 6.
    # AMENDED job68 J68-6 (#199, plan Task 6 names the two status lines): 10 -> 12, the
    # read-repair count and the usage ledger appended after the storage block.
    # AMENDED job70 T200-1 (#200, plan Task 1 names the `touch:` line): 12 -> 13, `touch: none`
    # between the logs and retention, so retention and the two lines after it move down one.
    # AMENDED job72 J72-25 (#207 amendment 3, Q8): 13 -> 14, the `queries:` line LAST.
    # AMENDED job73 A4 (#205 Task 4): 14 -> 15, the `skill audit:` line LAST.
    # AMENDED job73 C9 (#206 Task 8): 15 -> 16, the `skills:` line LAST.
    # AMENDED #292 (reply-native): 16 -> 17, the `reply-native:` line LAST.
    assert len(lines) == 17, report
    assert lines[1].startswith("version ") and ", build sha256:" in lines[1]
    # AMENDED job73 A6 (#205 Task 6): 1 prompt -> 2, `skill_audit` joined `bantamkit_status`.
    # AMENDED job73 C12 (#206 Task 11): 2 prompts -> 3, `skill_propose` listed third.
    assert lines[2] == "serving 17 tools, 3 prompts, 2 resource templates"
    # AMENDED job65/#142: line 4 names the store it counts, by path. WAS: no path, so a store
    # the walk bound ABOVE the project was invisible on the one surface that reports binding.
    assert lines[3] == (
        "memory: 0 facts in the project store, index 0 of 24000 bytes; "
        f"bound to {memory.store.root}"
    )
    assert lines[4] == "event log: off"
    # Line 6, and it is NOT a condition: the home is redirected and empty, so the server is
    # still `Active 🟢` while saying it has never been checked.
    assert lines[5] == updatecheck.UPDATE_NEVER
    # #204 (job69 J69-7): the storage block, on a home with no hook, no native directory, no
    # log and no retention record -- the MCP-only profile. The index is built by the report
    # itself (a fast refresh, as recall does), so its bytes are the files it left.
    assert lines[6] == "storage: core on; hooks off; host data off"
    idx = memory.store.index()
    held = sum(
        p.stat().st_size
        for p in [
            idx.path,
            *[idx.shard_path(f, i) for f in ("postings", "words") for i in range(16)],
        ]
        if p.exists()
    )
    assert held > 0
    assert lines[7] == f"index facts project: 0 docs, {held} bytes, persisted"
    assert lines[8] == "logs: none"
    assert lines[9] == "touch: none"  # #200 (job70 T200-1)
    assert lines[10] == "retention: off; last ran never; refused 0"
    assert lines[11] == "read-repaired: 0 this process"
    assert lines[12] == f"usage ledger: {memory.usage().path} (0 lines, 0 skipped)"
    assert lines[13] == "queries: 0 of 0 facts"  # S10 (#207 amendment 3, Q8)
    # job73 A4 (#205 Task 4): conftest pins BANTAMKIT_SKILL_AUDIT=off; the home has no record.
    assert lines[14] == "skill audit: off; never ran; usage adapter none"
    # job73 C9 (#206 Task 8): the miner follows the audit switch; no endpoint is configured.
    # AMENDED job73 C13b: the line ends with the auto switch (off by default, pinned off here).
    assert lines[15] == (
        "skills: off; miner never ran; drafter host agent; "
        "auto off (BANTAMKIT_SKILL_AUTO=on to opt in)"
    )


def test_the_queries_line_counts_the_facts_that_carry_queries(tmp_path, monkeypatch):
    """S10 `queries: <n> of <m> facts` LAST before any problems block; S11 when the walk
    raises (#207 amendment 3, Q8). The home is `record_home`'s scratch."""
    memory = make_memory(tmp_path)
    memory.save("project", "a-fact", "something worth keeping", "b")
    # AMENDED job73 C9 (#206 Task 8): [-2] -> [-3], the `skills:` line after the audit line.
    # AMENDED #292 (reply-native): [-3] -> [-4], the `reply-native:` line LAST.
    assert status_of(build_server(memory)).split("\n")[-4] == "queries: 0 of 1 facts"
    memory.queries_write([{"name": "a-fact", "queries": ["what is kept"]}])
    assert status_of(build_server(memory)).split("\n")[-4] == "queries: 1 of 1 facts"

    def boom():
        raise OSError("unreadable")

    monkeypatch.setattr(memory, "queries_coverage", boom)
    assert status_of(build_server(memory)).split("\n")[-4] == "queries: unavailable"
    _shrink_the_budget_under_the_index(memory)
    lines = status_of(build_server(memory)).split("\n")
    at = lines.index("queries: unavailable")
    # AMENDED job73 A4 (#205 Task 4): the `skill audit:` line sits between them.
    assert lines[at + 1].startswith("skill audit: "), lines
    # AMENDED job73 C9 (#206 Task 8): the `skills:` line follows it.
    assert lines[at + 2].startswith("skills: "), lines
    # AMENDED #292 (reply-native): the `reply-native:` line follows it, before the problems.
    assert lines[at + 3].startswith("reply-native: "), lines
    assert lines[at + 4].endswith("problem:"), lines


def _record(latest: str, checked_at: str = "2026-09-19T21:04:11Z") -> str:
    """A record carrying BOTH registries, the way the writer on each side leaves it."""
    return json.dumps(
        {
            "checked_at": checked_at,
            "npm": {"package": "bantamkit-mcp", "latest": latest},
            "pypi": {"distribution": "bantamkit", "latest": latest},
        }
    )


@pytest.mark.parametrize("state", list(updatecheck.STATES))
def test_the_report_carries_the_update_line_in_every_one_of_the_five_states(
    tmp_path, record_home, state
):
    """All five, CONSTRUCTED — not one of them waits for the world to be in a mood.

    Both installs on this machine are at the same version, so there is no naturally stale one
    to point at and a node that waited for one would be a node that passes on a Tuesday. The
    record is written by hand and the report is read back OFF THE WIRE through the tool, which
    is the same reason `status_of` exists: a node that called `status_report()` would agree
    with itself through any registration mistake.

    `99.0.0` and `0.0.1` are used rather than a number next to the running one so this keeps
    working after a release bumps the version out from under it.
    """
    installed = running_version()
    path = record_home / ".bantamkit" / "update-check.json"
    expected = {
        updatecheck.STATE_NEVER: updatecheck.UPDATE_NEVER,
        updatecheck.STATE_AVAILABLE: updatecheck.UPDATE_AVAILABLE.format(
            program=updatecheck.PROGRAM,
            installed=installed,
            latest="99.0.0",
            command=updatecheck.update_command(),  # job66/#171
        ),
        updatecheck.STATE_CURRENT: updatecheck.UPDATE_CURRENT.format(
            program=updatecheck.PROGRAM, installed=installed, date="2026-09-19"
        ),
        updatecheck.STATE_AHEAD: updatecheck.UPDATE_AHEAD.format(
            program=updatecheck.PROGRAM, installed=installed, latest="0.0.1"
        ),
        updatecheck.STATE_UNREADABLE: updatecheck.UPDATE_UNREADABLE,
    }[state]

    if state == updatecheck.STATE_AVAILABLE:
        write_update_record(record_home, _record("99.0.0"))
    elif state == updatecheck.STATE_CURRENT:
        write_update_record(record_home, _record(installed))
    elif state == updatecheck.STATE_AHEAD:
        write_update_record(record_home, _record("0.0.1"))
    elif state == updatecheck.STATE_UNREADABLE:
        write_update_record(record_home, "<html>captive portal</html>")
    else:
        assert not path.exists(), "the `never` arm must start with no record at all"

    lines = status_of(build_server(make_memory(tmp_path))).split("\n")

    assert lines[5] == expected
    # THE LINE IS NOT A CONDITION, IN EVERY STATE. This is the half that makes the node worth
    # running: a stale install is not a fault, so line 1 stays Active, the report grows no
    # `problems:` block, and `degraded_conditions` never learns the record exists.
    assert lines[0] == HEALTHY_LINE
    # AMENDED job69 J69-7 (#204): 6 -> 10, the four storage lines after the update line.
    # AMENDED job68 J68-6 (#199, plan Task 6): 10 -> 12, read-repair and the usage ledger.
    # AMENDED job70 T200-1 (#200, plan Task 1): 12 -> 13, the `touch:` line.
    # AMENDED job72 J72-25 (#207 amendment 3, Q8): 13 -> 14, the `queries:` line.
    # AMENDED job73 A4 (#205 Task 4): 14 -> 15, the `skill audit:` line.
    # AMENDED job73 C9 (#206 Task 8): 15 -> 16, the `skills:` line.
    # AMENDED #292 (reply-native): 16 -> 17, the `reply-native:` line LAST.
    assert len(lines) == 17, lines
    assert FOOTER_MARK not in "\n".join(lines)
    assert degraded_conditions(make_memory(tmp_path), EventLog(None)) == []



def test_the_prompt_is_the_person_facing_half_and_carries_the_report_itself(tmp_path):
    """`prompts/list` was EMPTY on both runtimes; this is the first entry in it.

    The message is asserted to CONTAIN the report rather than to name it: a prompt that
    told the model "call bantamkit_status" would make the operator pay a tool round trip
    for an answer the server already had at `prompts/get` time.
    """
    server = build_server(make_memory(tmp_path))
    report = status_of(server)

    async def scenario():
        async with Client(server) as c:
            listed = (await c.list_prompts()).prompts
            got = await c.get_prompt(STATUS_NAME, {})
            return listed, got

    listed, got = run(scenario())
    # AMENDED job73 A6 (#205 Task 6): the skill audit is the second prompt, listed after this one.
    # AMENDED job73 C12 (#206 Task 11): `skill_propose` is the third, listed after the audit.
    assert [p.name for p in listed] == [
        STATUS_NAME,
        "skill_audit",
        skillpropose.SKILL_PROPOSE_NAME,
    ]
    assert len(listed) == SERVED_PROMPTS
    assert got.messages[0].role == "user"
    text = got.messages[0].content.text
    assert report in text
    assert text != report  # the instruction line is there too


def test_the_skill_audit_prompt_on_a_home_with_no_claude_is_the_could_not_run_report(
    tmp_path, record_home, monkeypatch
):
    """#205 Task 6: `prompts/get skill_audit` gathers and audits NOW, server-side. Over a home with
    no `.claude/` and a cwd with none, the message is the could-not-run sentence and the tail,
    exactly. The cwd is moved because the project root is read from it. An unknown name is still
    refused. `runtime-ts/test/server.test.mjs` mirrors this; `skill-host` compares the frames."""
    from mcp.shared.exceptions import MCPError

    cwd = tmp_path / "cwd"
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    server = build_server(make_memory(tmp_path))

    async def scenario():
        async with Client(server) as c:
            got = await c.get_prompt("skill_audit", {})
            try:
                await c.get_prompt("nope", {})
                refused = None
            except MCPError as e:
                refused = (e.error.code, e.error.message)
            return got, refused

    got, refused = run(scenario())
    assert got.messages[0].role == "user"
    assert got.messages[0].content.text == (
        "skill audit — could not run: no skill directory was found for this host. The "
        "`skill_audit` tool still audits any directory you name as `root`.\n\n"
        + skillreport.SKILL_AUDIT_PROMPT_TAIL
    )
    assert refused == (-32602, "Unknown prompt: nope")
    assert not (record_home / ".claude").exists()  # it only reads


def test_the_advertised_counts_the_report_prints_are_the_counts_on_the_wire(tmp_path):
    """`SERVED_PROMPTS` and `SERVED_RESOURCE_TEMPLATES` are a declaration, not a guess.

    Line 3 of the report prints two numbers the SDK offers no public count of. Nothing
    stops them drifting except this node, which reads both off a live session — so adding
    or removing a registration without moving the constant fails here.
    """

    async def scenario():
        async with Client(build_server(make_memory(tmp_path))) as c:
            return (
                len((await c.list_prompts()).prompts),
                len((await c.list_resource_templates()).resource_templates),
            )

    prompts, templates = run(scenario())
    assert prompts == SERVED_PROMPTS
    assert templates == SERVED_RESOURCE_TEMPLATES


def test_the_server_refuses_to_start_without_the_status_manifest_entry(tmp_path, monkeypatch):
    """NON-VACUITY 4: the tool comes from the asset pack, not from a Python constant.

    RED FIRST, by mutation (served-tools: dated — measured at eight tools): with
    `_from_manifest(bantamkit_status, "bantamkit_status")`
    replaced by a decorator-style registration, this node passed the pack ALREADY MUTATED —
    the server started, served eight tools, and no manifest was read. As written, deleting
    one file stops the process.
    """
    pack = tmp_path / "pack"
    shutil.copytree(assets_root(), pack)
    (pack / "tools" / f"{STATUS_NAME}.json").unlink()
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(pack))
    with pytest.raises(AssetNotFound, match=f"{STATUS_NAME}.json"):
        build_server(make_memory(tmp_path))


# ------------------------------------------------------------------ the conditional footer


def test_the_footer_is_on_a_degraded_call_and_absent_from_a_healthy_one(tmp_path):
    """NON-VACUITY 1: the pair. Same tool, same arguments, two server states.

    RED FIRST, by mutation: `degraded_notice` returning its line unconditionally (drop the
    `if not conditions: return ""`) fails the HEALTHY half —
    `assert "bantamkit_degraded" not in healthy` — while every other node in this file
    still passes. Returning `""` unconditionally fails the DEGRADED half. Neither half
    alone is the property.
    """
    memory = make_memory(tmp_path)
    server = build_server(memory)

    healthy = validate_reply(server)
    assert "bantamkit_degraded" not in healthy
    assert healthy == {"valid": True, "feedback": None}

    _break_the_project_layer(memory)

    degraded = validate_reply(server)
    assert degraded["valid"] is True and degraded["feedback"] is None
    assert list(degraded)[-1] == "bantamkit_degraded"
    assert degraded["bantamkit_degraded"].startswith(f"{FOOTER_MARK} (1):")
    assert "Call `bantamkit_status` for the full report." in degraded["bantamkit_degraded"]


def test_the_footer_reaches_a_prose_reply_as_text_and_only_when_degraded(tmp_path):
    """The other half of the footer's two shapes: appended after a blank line.

    A JSON result has no margin to write in, so structured tools carry the notice under a
    key; a prose reply carries it as prose. Both are the contract, so both are held.
    """
    memory = make_memory(tmp_path)
    server = build_server(memory)

    async def save():
        async with Client(server) as c:
            return (
                await c.call_tool(
                    "memory_save",
                    {"type": "project", "name": "n", "description": "d", "body": "b"},
                )
            ).content[0].text

    healthy = run(save())
    assert healthy == "saved 'n'"

    _shrink_the_budget_under_the_index(memory)

    degraded = run(save())
    assert degraded.startswith("similar memory") or degraded.startswith("updated") or degraded
    assert f"\n\n{FOOTER_MARK}" in degraded
    assert degraded.split(f"\n\n{FOOTER_MARK}")[0] != ""


def test_the_status_report_itself_never_carries_the_footer(tmp_path):
    """It already lists every condition in full; a footer would repeat one of them."""
    memory = make_memory(tmp_path)
    server = build_server(memory)
    _break_the_project_layer(memory)
    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert FOOTER_MARK not in report
    assert report.endswith(".")


def test_the_detail_argument_chooses_the_form_of_the_logs_lines(tmp_path, record_home):
    """job78: `detail` reaches the storage block through the tool, and only there.

    Two usage ledgers: the default report folds them into one `usage/*` line, `detail: true`
    prints one line each, and every other line of the report is the same in both.
    """
    usage = record_home / ".bantamkit" / "usage"
    usage.mkdir()
    (usage / "aa.jsonl").write_bytes(b'{"ts":"1"}\n')
    (usage / "bb.jsonl").write_bytes(b'{"ts":"2"}\nbroken\n')
    server = build_server(make_memory(tmp_path))

    async def scenario():
        async with Client(server) as c:
            plain = (await c.call_tool(STATUS_NAME, {})).content[0].text
            off = (await c.call_tool(STATUS_NAME, {"detail": False})).content[0].text
            on = (await c.call_tool(STATUS_NAME, {"detail": True})).content[0].text
            return plain, off, on

    plain, off, on = run(scenario())
    assert plain == off
    summary = [ln for ln in plain.split("\n") if ln.startswith("logs: ")]
    detailed = [ln for ln in on.split("\n") if ln.startswith("logs: ")]
    assert summary == ["logs: usage/* 2 files 29 (0 rotated, 1 skipped)"]
    assert detailed == [
        "logs: usage/aa 11 (0 rotated, 0 skipped)",
        "logs: usage/bb 18 (0 rotated, 1 skipped)",
    ]
    rest = [ln for ln in plain.split("\n") if not ln.startswith("logs: ")]
    assert rest == [ln for ln in on.split("\n") if not ln.startswith("logs: ")]


def test_no_argument_value_reaches_the_status_report_or_the_footer(tmp_path):
    """NON-VACUITY 3: the absence, asserted POSITIVELY, against a sentinel.

    The sentinel goes in through three different tools — a memory body, a recall query and
    a validated output — because those are the three shapes of unbounded free text on this
    surface. It is then looked for in the report AND in a degraded footer, which are the
    two rendered surfaces this unit added.

    RED FIRST, by mutation: appending `repr(last_arguments)` to `status_report`'s last line
    fails here and nowhere else in the suite.
    """
    sentinel = "ZQ7-sentinel-argument-value-4f2a"
    memory = make_memory(tmp_path)
    server = build_server(memory)

    async def traffic():
        async with Client(server) as c:
            await c.call_tool(
                "memory_save",
                {"type": "project", "name": "s", "description": sentinel, "body": sentinel},
            )
            await c.call_tool("memory_recall", {"query": sentinel})
            await c.call_tool("validate_json", {"output": sentinel, "schema": {}})

    run(traffic())
    assert sentinel not in status_of(server)

    _shrink_the_budget_under_the_index(memory)
    degraded_server = build_server(memory)
    footer = validate_reply(degraded_server)["bantamkit_degraded"]
    assert sentinel not in footer
    assert sentinel not in status_of(degraded_server)


# ------------------------------------------------------- NON-VACUITY 2: the four conditions


def _break_the_project_layer(memory: Memory) -> None:
    """Make `<store>/facts` a regular FILE, so listing it raises `NotADirectoryError`.

    A file rather than `chmod 0o000`, because a mode of zero is not a refusal for root and
    is not a refusal at all on Windows, and this repository is under a standing requirement
    to work on both. `count_facts` re-raises everything that is not `FileNotFoundError`, so
    the layer reads as unreadable and never as empty.
    """
    facts = memory.store.root / "facts"
    shutil.rmtree(facts)
    facts.write_text("not a directory", encoding="utf-8")


def _shrink_the_budget_under_the_index(memory: Memory) -> None:
    """Save one fact, then re-bind the same root at a budget its index already fills."""
    memory.store.save("project", "pressure", "a fact that fills the budget", "body", ())
    size = (memory.store.root / "index.md").stat().st_size
    assert size > 0
    memory.store.index_budget = size


def test_an_unreadable_memory_layer_is_observed_and_named_by_kind_not_by_name(tmp_path):
    memory = make_memory(tmp_path)
    server = build_server(memory)
    assert degraded_conditions(memory, EventLog(None)) == []

    _break_the_project_layer(memory)

    keys = [c.key for c in degraded_conditions(memory, EventLog(None))]
    assert keys == ["memory-layer-unreadable"]
    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert "1 problem:" in report
    assert "1 memory layer could not be read (1 kind: project)" in report
    # KIND, never NAME: the store's own path is the operator's, and `extra:<name>` is a
    # grant name. Neither is reportable IN A CONDITION, so neither may appear there.
    # AMENDED job65/#142: WAS `not in report`. Line 4 now names the bound store by path --
    # the issue's contract, and line 4 is not a condition (`docs/status.md`'s metadata rule
    # is "No path appears in any SENTENCE" of the condition list). The condition block, which
    # is also what the degraded footer carries on other tools' replies, stays path-free.
    problems = report.split("1 problem:\n", 1)[1]
    assert str(memory.store.root) not in problems
    assert report.split("\n")[3].endswith(f"; bound to {memory.store.root}")


def test_a_granted_layer_is_reported_by_its_kind_and_never_by_its_grant_name(
    tmp_path, monkeypatch
):
    """The sharp case for the metadata rule: `extra:<name>` carries the operator's words."""
    grant = tmp_path / "teamdocs" / ".bantamkit" / "memory"
    # Built here rather than by `Memory(store=grant)` for the reason `make_memory` gives:
    # since job48 constructing a store creates nothing. The on-disk state this test
    # actually needs is unchanged -- `archive/` a directory, `facts/` a regular file.
    (grant / "archive").mkdir(parents=True)
    (grant / "facts").write_text("not a directory", encoding="utf-8")
    project_root = tmp_path / "proj"
    (project_root / ".bantamkit" / "memory").mkdir(parents=True)
    (project_root / ".bantamkit" / "config.yaml").write_text(
        f"extra_stores:\n  - {grant}\n", encoding="utf-8"
    )
    home = tmp_path / "home"
    (home / ".bantamkit").mkdir(parents=True)
    (home / ".bantamkit" / "config.yaml").write_text(
        f"extra_stores:\n  - {grant}\n", encoding="utf-8"
    )
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    memory = Memory.layered(start=project_root)
    conditions = degraded_conditions(memory, EventLog(None))
    assert [c.key for c in conditions] == ["memory-layer-unreadable"]
    assert "kind: extra" in conditions[0].sentence
    assert "teamdocs" not in conditions[0].sentence


def test_a_grants_config_refused_after_startup_is_reported_in_the_hooks_sentence(tmp_path):
    """J103-B7 (owner ruling 2026-12-12): `bantamkit_status` reports a grants config that is
    refused NOW (a server cannot start on one, so it broke since). The sentence is the one the
    hooks show (`grants_refused_notice` over the reader's own refusal, which names the file),
    and it is ON DEMAND ONLY: the per-call footer never reads the config."""
    project_root = (tmp_path / "proj").resolve()
    (project_root / ".bantamkit" / "memory" / "facts").mkdir(parents=True)
    (project_root / ".bantamkit" / "memory" / "archive").mkdir(parents=True)
    config = project_root / ".bantamkit" / "config.yaml"
    config.write_text("extra_stores: []\n", encoding="utf-8")
    memory = Memory.layered(start=project_root)
    server = build_server(memory)
    assert status_of(server).startswith(HEALTHY_LINE)

    config.write_text("extra_stores: ../grant\n", encoding="utf-8")
    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert report.split("\n")[-2:] == [
        "1 problem:",
        "- bantamkit refuses this project's memory grants config, so the MCP server cannot "
        "start with it and prompts get no recalled memory until it is fixed: invalid memory "
        f"config {config}: extra_stores must be a list of paths",
    ]
    assert degraded_conditions(memory, EventLog(None)) == []
    assert "bantamkit_degraded" not in validate_reply(server)


def test_a_memory_bound_with_store_reads_no_grants_config(tmp_path):
    """`--store` binds one store and reads no grants, so a refused config beside it is not
    reported: the server it serves would start on it."""
    memory = make_memory(tmp_path)
    (tmp_path / "config.yaml").write_text("extra_stores: ../grant\n", encoding="utf-8")
    assert status_of(build_server(memory)).startswith(HEALTHY_LINE)


def test_an_index_that_nearly_fills_its_budget_is_observed(tmp_path):
    memory = make_memory(tmp_path)
    server = build_server(memory)
    assert degraded_conditions(memory, EventLog(None)) == []

    _shrink_the_budget_under_the_index(memory)

    conditions = degraded_conditions(memory, EventLog(None))
    assert [c.key for c in conditions] == ["index-budget-low"]
    size = memory.store.index_budget
    assert f"the memory index is {size} bytes of a {size}-byte budget" in conditions[0].sentence
    assert status_of(server).startswith(DEGRADED_LINE)


def test_the_ninety_percent_line_is_where_the_index_condition_turns_on(tmp_path):
    """The threshold is a number, so it is swept rather than asserted at one point.

    89% healthy and 90% degraded, both computed from the SAME index — a comparison written
    with `>` instead of `>=`, or against the wrong side of the multiplication, moves one of
    these two and not the other.
    """
    memory = make_memory(tmp_path)
    memory.store.save("project", "pressure", "a fact that fills the budget", "body", ())
    size = (memory.store.root / "index.md").stat().st_size

    memory.store.index_budget = (size * 100) // 89
    assert degraded_conditions(memory, EventLog(None)) == []
    memory.store.index_budget = (size * 100) // 90
    assert [c.key for c in degraded_conditions(memory, EventLog(None))] == ["index-budget-low"]


def test_the_helper_compaction_aims_at_is_the_same_line_the_report_warns_at(tmp_path):
    """Two spellings of one threshold, swept across the byte where they could disagree.

    `_index_pressure_condition` cross-multiplies (`size * 100 >= PERCENT * budget`);
    `MemoryStore.compact` needs the same line as a SIZE, and `undegraded_index_ceiling`
    spells it `(PERCENT * budget - 1) // 100`. The identity is exact over the integers, and
    nothing in either file makes it stay that way — this does. Sweeping budgets around
    `(index * 100) // 90` puts the boundary inside the range rather than near it, and both
    outcomes are asserted to occur, so a helper that answered a constant would redden this.
    """
    memory = make_memory(tmp_path)
    memory.store.save("project", "pressure", "a fact that fills the budget", "body", ())
    size = (memory.store.root / "index.md").stat().st_size

    seen = set()
    for budget in range((size * 100) // 90 - 3, (size * 100) // 90 + 4):
        memory.store.index_budget = budget
        fires = [c.key for c in degraded_conditions(memory, EventLog(None))] == [
            "index-budget-low"
        ]
        assert fires == (size > undegraded_index_ceiling(budget)), (
            f"the two spellings disagree at budget {budget} on an index of {size} bytes"
        )
        seen.add(fires)
    assert seen == {True, False}, "the sweep never crossed the line it claims to pin"


def test_the_index_remedy_names_the_command_this_install_actually_provides(tmp_path):
    """The remedy is a command the person reading the report can run.

    Two spellings of one command exist inside `runtime-py`: `_PROG` in
    `bantamkit/memory/__main__.py`, whose comment calls itself "the one place this CLI's
    own name is spelled", and a literal in `mcpserver.py`'s `index-budget-low` sentence,
    which that comment does not cover. Nothing made them agree, so this is the thing that
    does — and it does it WITHOUT the server importing the CLI: a production import would
    pull argparse into the server's graph, reach through a private name across a layer
    boundary, and load `__main__` a second time under a second name. The link belongs in a
    test because the risk is drift, not coupling.

    Since J103-A1 that command is `bantamkit-memory` on both runtimes, and the old
    `python -m bantamkit.memory` spelling is asserted ABSENT so a half-reverted report (one
    copy moved, one not) fails here. The command must also EXIST: the next test holds the
    console script `pyproject.toml` declares, as `runtime-ts/test/server.test.mjs` holds the
    npm `bin`.
    """
    memory = make_memory(tmp_path)
    server = build_server(memory)
    _shrink_the_budget_under_the_index(memory)

    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert _PROG == "bantamkit-memory"
    assert f"`{_PROG} compact`" in report
    assert "python -m bantamkit.memory" not in report


def test_the_command_the_remedy_names_is_a_console_script_this_package_declares():
    """`bantamkit-memory` is declared in `[project.scripts]`, and in this venv it runs.

    The mirror of `runtime-ts/test/server.test.mjs`'s check that `package.json` ships a
    `bantamkit-memory` bin. Read from `pyproject.toml` rather than spelled, so a renamed or
    dropped console script fails here instead of shipping a report that names a command
    pip no longer installs. The entry point must be `main`, which returns the exit code and
    takes `argv=None`, so the generated wrapper's `sys.exit(main())` is the CLI's contract.

    The installed half runs where the test interpreter has the script beside it (an
    editable or wheel install into a venv); a bare `PYTHONPATH` checkout has none, and that
    half is skipped there rather than passed.
    """
    pyproject = Path(__file__).resolve().parents[1] / "pyproject.toml"
    scripts = tomllib.loads(pyproject.read_text(encoding="utf-8"))["project"]["scripts"]
    assert scripts.get("bantamkit-memory") == "bantamkit.memory.__main__:main", scripts
    assert scripts.get("bantamkit-mcp") == "bantamkit.mcpserver:main", scripts

    exe = "bantamkit-memory.exe" if os.name == "nt" else "bantamkit-memory"
    script = Path(sysconfig.get_path("scripts")) / exe
    if not script.exists():
        pytest.skip(f"no installed console script at {script}")
    env = {k: v for k, v in os.environ.items() if k not in ("COLUMNS", "LINES")}
    done = subprocess.run(
        [str(script), "--help"], capture_output=True, env=env, timeout=60, check=False
    )
    assert done.returncode == 0, done.stderr
    assert done.stdout.startswith(b"usage: bantamkit-memory [-h]"), done.stdout[:200]
    module = subprocess.run(
        [sys.executable, "-m", "bantamkit.memory", "--help"],
        capture_output=True,
        env=env,
        timeout=60,
        check=False,
    )
    assert module.stdout == done.stdout, "the -m form and the console script must print one help"


def _put_the_index_inside_the_old_no_op_band(memory: Memory) -> tuple[int, int, int]:
    """Fill a store and bind a budget the report warns about and the OLD `compact` ignored.

    The band is `[ceil(90% of budget) .. budget - largest index line]`. The report fires at
    its bottom edge and `compact`'s pre-fix target — `budget - reserve`, `reserve`
    defaulting to the largest index line kept — sat at its top edge, so every size in
    between printed a command that exited 0 having archived nothing (`docs/porting.md`,
    "Defects registered against `runtime-py`, not fixed here", item 7).

    THE BUDGET IS DERIVED, NOT GUESSED, and the band is asserted non-empty before it is
    used: an input picked where the two thresholds already agree would prove nothing. The
    budget chosen is the band's midpoint, so neither edge is what makes this pass.
    """
    for n in range(20):
        # Pairwise below the duplicate threshold the way `_describe` in `test_memory.py`
        # is: one token unique to the fact, one shared, so jaccard is 1/3 and no save is
        # swallowed as a near-duplicate of the last one.
        memory.store.save("project", f"pressure-{n}", f"subject{n} " + "y" * 60, "body", ())
    size = (memory.store.root / "index.md").stat().st_size
    largest = max(
        len(memory.store._index_line(fact).encode()) for fact in memory.store._facts()
    )
    lowest_degraded_budget = size + largest  # the largest budget the old target ignored
    highest_degraded_budget = (size * 100) // 90  # the largest budget that still warns
    assert lowest_degraded_budget < highest_degraded_budget, (
        f"fixture is not inside the band: index {size}, largest line {largest}"
    )
    budget = (lowest_degraded_budget + highest_degraded_budget) // 2
    memory.store.index_budget = budget
    return size, budget, largest


def test_the_index_remedy_is_not_a_no_op_at_the_moment_it_is_printed(tmp_path):
    """`docs/porting.md` item 7, closed: run the command the sentence names and it works.

    MEASURED BEFORE THE FIX, on a read-only copy of this machine's own project store
    (`.bantamkit/memory`, 101 facts, index.md 21819 bytes of a 24000-byte budget = 90.91%,
    largest index line 361 bytes so the old target was 23639 = 98.50%): the report printed
    `index-budget-low` and `MemoryStore.compact()` answered `archived=[]`, leaving the
    condition firing. That is the whole defect and this is the node that would see it come
    back.

    The band's TOP edge moves with the store — the register measured 99.2% when the
    largest index line was 186 bytes, and the same store measured 98.50% at 361 — so the
    fixture derives both edges instead of quoting either number.
    """
    memory = make_memory(tmp_path)
    size, budget, largest = _put_the_index_inside_the_old_no_op_band(memory)

    # The band, asserted rather than assumed: the report fires, AND the pre-fix target
    # (`budget - largest index line`) sat at or above the index, so it archived nothing.
    assert [c.key for c in degraded_conditions(memory, EventLog(None))] == ["index-budget-low"]
    assert size <= budget - largest, "the old target would have archived something here"

    result = memory.store.compact()

    assert result.archived, "the command the report names must do something"
    assert result.index_after < budget, "merely-fitting leaves the caller in a retry loop"
    assert degraded_conditions(memory, EventLog(None)) == [], (
        "running the remedy the report named must clear the condition it was printed for"
    )
    assert memory.store.compact().archived == [], "and a second run must still archive nothing"


def test_an_event_log_whose_writes_fail_is_observed_from_the_lost_record_onward(tmp_path):
    """The log is the one channel that cannot report its own silence, so this one does.

    NOTHING IS CLAIMED BEFORE A RECORD IS ACTUALLY LOST: the flag is set inside `record`'s
    `except OSError` and nowhere else, so a freshly built server over an unwritable path is
    still healthy. MEASURED, and it corrected an assumption written into this node first
    draft: the footer arrives on the SAME call that loses the record, not on the next one,
    because every handler records before it renders.
    """
    blocker = tmp_path / "blocker"
    blocker.write_text("a regular file where a directory would have to be", encoding="utf-8")
    log = EventLog(blocker / "events" / "mcp.jsonl")
    memory = make_memory(tmp_path)
    server = build_server(memory, log=log)

    assert log.enabled and not log.write_failed
    assert _keys(memory, log) == []

    first = validate_reply(server)
    assert log.write_failed
    assert first["bantamkit_degraded"].startswith(f"{FOOTER_MARK} (1): the event log")
    assert _keys(memory, log) == ["event-log-unwritable"]
    assert "event log: on" in status_of(server)


def test_an_install_whose_origin_path_is_gone_is_observed_and_named(tmp_path, monkeypatch):
    """The fifth condition, end to end: `degraded_conditions`, the footer, and the report.

    WHAT IS REAL HERE AND WHAT IS SUBSTITUTED. The path is real, it really exists and is
    really deleted, and everything from `_install_source_condition` outward — the ordering,
    the footer, the report — is the shipped code. What is substituted is the one step that
    cannot be built inside this process: `_install_once` walks `sys.path` for the
    distribution that owns the RUNNING bantamkit, and this interpreter has exactly one
    answer to that. Discovery itself is tested where it can be honest, against real
    `.dist-info` directories, in `test_install_shape.py`.

    LAST, NOT FIRST, and that is asserted rather than assumed: the server is serving
    correctly and what is broken is the next attempt to UPDATE it, so a working event log
    outranks it. The footer therefore keeps spelling out the event log's sentence while the
    count moves to 2 — which is the behaviour that would break first if the order were
    changed by hand.
    """
    from bantamkit import _mcp_identity

    archive = tmp_path / "scratchpad" / "bantamkit-mcp-0.25.0.tgz"
    archive.parent.mkdir()
    archive.write_bytes(b"a tarball that will not be here for long")
    monkeypatch.setattr(
        _mcp_identity,
        "_install_once",
        lambda: (_mcp_identity.Install("local-file", str(archive)), None),
    )
    memory = make_memory(tmp_path)
    server = build_server(memory)

    assert _keys(memory, EventLog(None)) == [], "a source that is there is not a problem"

    archive.unlink()

    assert _keys(memory, EventLog(None)) == ["install-source-missing"]
    notice = validate_reply(server)["bantamkit_degraded"]
    assert notice.startswith(f"{FOOTER_MARK} (1): this server was installed from ")
    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert str(archive) in report
    assert "reinstall bantamkit by name from a package registry" in report

    blocker = tmp_path / "blocker"
    blocker.write_text("a regular file", encoding="utf-8")
    log = EventLog(blocker / "events" / "mcp.jsonl")
    log.record("validate_json", "valid")
    assert _keys(memory, log) == ["event-log-unwritable", "install-source-missing"]

    archive.write_bytes(b"reinstalled")
    assert _keys(memory, EventLog(None)) == [], "and it clears when the path comes back"


def test_a_disabled_event_log_is_never_a_degraded_condition(tmp_path):
    """OFF is the default, so a default deployment must not wear a warning.

    RED FIRST, by mutation: dropping `enabled` from `eventLogFound`'s guard
    fails here. That mutation is not hypothetical — it is what the first draft of that
    function shipped, and this node is what found it.
    """
    memory = make_memory(tmp_path)
    log = EventLog(None)
    log.write_failed = True  # unreachable through `record`; pinned so it cannot start to be
    assert _keys(memory, log) == []


def test_an_asset_pack_that_disappears_after_startup_is_observed(tmp_path, monkeypatch):
    """The one condition that is invisible from inside: the pack was read once, at startup.

    `build_server` raises for a missing manifest, so a RUNNING server resolved its pack.
    Losing it afterwards is quiet — the descriptions keep being served from memory while
    `resources/read` and every later `load_skill` have nothing behind them.
    """
    pack = tmp_path / "pack"
    shutil.copytree(assets_root(), pack)
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(pack))
    memory = make_memory(tmp_path)
    server = build_server(memory)
    assert _keys(memory, EventLog(None)) == []

    shutil.rmtree(pack)

    assert _keys(memory, EventLog(None)) == ["asset-pack-missing"]
    report = status_of(server)
    assert report.startswith(DEGRADED_LINE)
    assert "`bantamkit-mcp --assets-root`" in report
    # No path in the sentence: the two runtimes resolve DIFFERENT roots by construction.
    assert str(pack) not in report


def test_the_worst_condition_is_the_one_the_footer_spells_out(tmp_path, monkeypatch):
    """Order is severity and the footer shows `[0]`, so the order is pinned, not implied."""
    pack = tmp_path / "pack"
    shutil.copytree(assets_root(), pack)
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(pack))
    memory = make_memory(tmp_path)
    log = EventLog(tmp_path / "blocker" / "events" / "mcp.jsonl")
    (tmp_path / "blocker").write_text("a file", encoding="utf-8")
    log.record("validate_json", "valid")
    # The server is built while the pack is still there — a server that could not start is
    # not a degraded server, it is no server, and that case belongs to the manifest node.
    server = build_server(memory, log=log)
    _shrink_the_budget_under_the_index(memory)
    _break_the_project_layer(memory)
    shutil.rmtree(pack)

    assert _keys(memory, log) == [
        "asset-pack-missing",
        "memory-layer-unreadable",
        "index-budget-low",
        "event-log-unwritable",
    ]
    notice = validate_reply(server)["bantamkit_degraded"]
    assert notice.startswith(f"{FOOTER_MARK} (4): the asset pack")
    assert "4 problems:" in status_of(server)


def _keys(memory: Memory, log: EventLog) -> list[str]:
    return [c.key for c in degraded_conditions(memory, log)]


# ------------------------------------------------------------------- what must NOT move


def test_a_degraded_server_writes_the_same_event_log_record_as_a_healthy_one(tmp_path):
    """The footer is a rendering decision; the record is the component's decision.

    `wire.mjs` byte-compares the two runtimes' event logs, so a record that moved with the
    filesystem would be a second thing to keep true in two runtimes for no gain.
    """
    memory = make_memory(tmp_path)
    healthy_log = EventLog(tmp_path / "a.jsonl", clock=lambda: 1)
    build_server(make_memory(tmp_path / "clean"), log=healthy_log)
    validate_reply(build_server(memory, log=healthy_log))

    _break_the_project_layer(memory)
    degraded_log = EventLog(tmp_path / "b.jsonl", clock=lambda: 1)
    validate_reply(build_server(memory, log=degraded_log))

    assert (tmp_path / "a.jsonl").read_bytes() == (tmp_path / "b.jsonl").read_bytes()


def test_the_status_tool_writes_no_record_and_nothing_to_stderr(tmp_path, capfd):
    """It observes rather than decides, so there is no outcome to record.

    `runtime-ts/test/server.test.mjs` asserts a clean session writes nothing to stderr and
    `wire.mjs` byte-compares both streams, so the stderr half is a cross-runtime contract
    and not a tidiness preference.
    """
    path = tmp_path / "log.jsonl"
    server = build_server(make_memory(tmp_path), log=EventLog(path, clock=lambda: 1))
    assert status_of(server).startswith(HEALTHY_LINE)
    assert not path.exists()
    assert capfd.readouterr().err == ""


def test_the_report_names_the_build_so_two_endpoints_under_one_name_are_tellable_apart(
    tmp_path,
):
    """`build_id`, not `version`: RB-P45 measured a checkout advertising somebody else's."""
    report = status_of(build_server(make_memory(tmp_path)))
    build_line = report.split("\n")[1]
    digest = build_line.split(", build ")[1]
    assert digest.startswith("sha256:") and len(digest) == len("sha256:") + 64


def test_a_pack_that_cannot_be_fingerprinted_says_unavailable_and_never_a_sentinel(
    tmp_path, monkeypatch
):
    """`RB-P51`: "could not determine" must never read as a value, on this surface either."""
    pack = tmp_path / "pack"
    shutil.copytree(assets_root(), pack)
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(pack))
    server = build_server(make_memory(tmp_path))
    shutil.rmtree(pack)
    line = status_of(server).split("\n")[1]
    assert line.endswith(", build unavailable")


def test_the_status_manifest_claims_the_mcp_surface_and_nothing_else():
    """`surfaces` is load-bearing: `assets/tools/` serves the eval agent too."""
    import json

    asset = json.loads(
        (Path(assets_root()) / "tools" / f"{STATUS_NAME}.json").read_text(encoding="utf-8")
    )
    assert asset["name"] == STATUS_NAME
    assert asset["surfaces"] == ["mcp"]


def test_the_report_counts_read_repairs_and_names_the_usage_ledger(tmp_path):
    """#199 Task 6: `read-repaired: <n> this process` and `usage ledger: <path> (...)`."""
    memory = make_memory(tmp_path)
    memory.save("project", "deploy-steps", "how deploy steps run", "b")
    p = memory.store.root / "facts" / "deploy-steps.md"
    p.write_text(
        p.read_text(encoding="utf-8").replace(
            "last_recalled: null", "last_recalled: '2026-10-01'"
        ),
        encoding="utf-8",
    )
    memory.recall("deploy steps")
    ledger = memory.usage().path
    with ledger.open("a", encoding="utf-8") as fh:
        fh.write("not json\n")
    lines = status_of(build_server(memory)).split("\n")
    # AMENDED job70 T200-1 (#200): indexes 10/11 -> 11/12, the `touch:` line sits above them.
    assert lines[11] == "read-repaired: 1 this process"
    # save, recall_hit, seed, and the corrupt line.
    assert lines[12] == f"usage ledger: {ledger} (4 lines, 1 skipped)"


def test_a_budget_past_the_doubles_is_printed_as_the_integer_it_is(tmp_path):
    """`--index-budget` is an `int` of any size; the compiled report prints what it is handed,
    so this side hands it the digits."""
    memory = make_memory(tmp_path, index_budget=10**22)
    report = status_of(build_server(memory))
    assert f"index 0 of {10**22} bytes; bound to " in report


def test_the_report_names_hooks_an_older_version_wrote_and_the_footer_does_not(
    tmp_path, record_home
):
    from bantamkit.mcpserver import _report_conditions, degraded_conditions

    (record_home / ".claude").mkdir()
    entry = {"type": "command", "command": "/p/python -m bantamkit.mcpserver --hook"}
    (record_home / ".claude" / "settings.json").write_text(
        json.dumps({"hooks": {"Stop": [{"hooks": [entry]}]}}), encoding="utf-8"
    )
    memory, log = make_memory(tmp_path), EventLog(None)
    footer = [condition.key for condition in degraded_conditions(memory, log)]
    assert "hooks-older" not in footer
    assert [c.key for c in _report_conditions(memory, log)] == [*footer, "hooks-older"]


def test_an_index_that_is_absent_is_empty_and_one_that_cannot_be_read_is_unknown(tmp_path):
    from bantamkit._generated.statusread import index_size

    assert index_size(str(tmp_path)) == 0
    (tmp_path / "index.md").write_text("four", encoding="utf-8")
    assert index_size(str(tmp_path)) == 4
    # The store is a file, so asking for anything inside it is refused.
    assert index_size(str(tmp_path / "index.md")) is None
