"""skillinstall (#206 Task 7): the auto rule, the caps, probation and undo.

Every home is a tmp dir; nothing reaches the real `~/.bantamkit`. Every fixture is synthetic.
`runtime-ts/test/skillinstall.test.mjs` mirrors this file.
"""

from __future__ import annotations

import errno
import json
import os
import re
from pathlib import Path

import pytest

from bantamkit import skillfile as sf
from bantamkit import skillinstall as si

NOW = "2026-10-27T12:00:00.000Z"


def stamp_at(days: int) -> str:
    return si._iso(sf.parse_now(NOW) + days * si.DAY_MS)


day = stamp_at


def draft(name: str) -> str:
    return (
        f"---\nname: {name}\ndescription: Does {name}. Use when {name} is asked.\n---\n\n"
        "## When to use\n\nWhen asked.\n\n## Steps\n\n1. Do it [job1/U1].\n\n"
        "## Pitfalls\n\nNone.\n\n## Example\n\nx\n"
    )


def record(
    name: str,
    successes: int = 6,
    *,
    bar: int = 3,
    auto_eligible: bool | None = None,
    status: str = "pending",
    ok_draft: bool = True,
    level: str = "user",
    top: str | None = None,
    ts: str = "2026-01-01T00:00:00Z",
) -> dict:
    rec = {
        "auto_bar": 2 * bar,
        "auto_eligible": successes >= 2 * bar if auto_eligible is None else auto_eligible,
        "bar": bar,
        "eligible": successes >= bar,
        "evidence": [
            {
                "commits": ["feat: a (#1)"] if i == 0 else [],
                "failure": None,
                "id": f"job1/U{i + 1}",
                "ok": True,
                "paths": ["src/a.py"],
                "prompt": "p" * 120,
                "repo": "/r/.git",
                "signals": {"commit": True, "tests": False},
                "source": "shiftwork",
                "tools": ["Read", "Edit"],
                "ts": ts,
            }
            for i in range(successes)
        ],
        "id": f"c-{name}",
        "keywords": [f"k{i}" for i in range(20)],
        "level": level,
        "members": successes,
        "pitfalls": [],
        "repos": [],
        "source": "shiftwork",
        "status": status,
        "steps": [],
        "successes": successes,
        "top": top,
    }
    if ok_draft:
        rec["draft"] = si.draft_entry("endpoint m", draft(name), NOW)
    return rec


@pytest.fixture(autouse=True)
def _auto_on(monkeypatch):
    # AMENDED job73 C13b: automatic installs are OFF by default in 0.37.0, so the tests of the
    # auto rule opt in explicitly (unset used to mean on)
    monkeypatch.setenv(si.AUTO_ENV, "on")


def target(home: Path, name: str) -> Path:
    return sf.skills_root(home) / name


def test_install_stamps_writes_and_records(tmp_path):
    rec = record("fixing-a")
    got = si.install(rec, draft("fixing-a"), None, tmp_path, NOW, auto=True)
    text = (target(tmp_path, "fixing-a") / "SKILL.md").read_text(encoding="utf-8")
    doc = sf.parse_skill(text)
    assert doc.metadata["bantamkit-generated-by"] == "bantamkit"
    assert doc.metadata["bantamkit-evidence"].split(",")[:2] == ["job1/U1", "job1/U2"]
    assert len(doc.metadata["bantamkit-keywords"].split(",")) == si.KEYWORDS_MAX
    assert doc.metadata["bantamkit-version"] == "1"
    assert doc.metadata["bantamkit-cluster"] == "c-fixing-a"
    assert not sf.is_edited(text)
    entry = sf.read_state(tmp_path)["skills"]["fixing-a"]
    assert entry["probation_until"] == stamp_at(30)
    assert entry["sha256"] == doc.metadata["bantamkit-sha256"]
    assert entry["versions"] == {"1": {"false_fires": 0, "injects": 0, "successes": 0, "uses": 0}}
    assert sf.read_state(tmp_path)["auto_dates"] == ["2026-10-27"]
    assert rec["status"] == "installed"
    assert got.event == "installed skill fixing-a"


def test_an_approved_install_has_no_probation(tmp_path):
    si.install(record("fixing-a"), draft("fixing-a"), None, tmp_path, NOW, auto=False)
    entry = sf.read_state(tmp_path)["skills"]["fixing-a"]
    assert "probation_until" not in entry
    assert "auto_dates" not in sf.read_state(tmp_path)


def test_evidence_cuts_prompts_by_level_and_keeps_commits_whole(tmp_path):
    rec = record("fixing-a", top=str(tmp_path / "repo"), level="project")
    user = si.evidence_markdown(rec, "fixing-a", "user")
    project = si.evidence_markdown(rec, "fixing-a", "project")
    assert "  > " + "p" * 120 in user
    assert "  > " + "p" * 80 + "\n" in project and "p" * 81 not in project
    assert "  - feat: a (#1)" in project
    si.install(rec, draft("fixing-a"), None, tmp_path, NOW, auto=False)
    ev = tmp_path / "repo" / ".bantamkit" / "skills" / "fixing-a" / "references" / "evidence.md"
    assert ev.read_text(encoding="utf-8") == project


def test_evidence_is_x4_clean(tmp_path):
    rec = record("fixing-a")
    rec["evidence"][0]["tool_result"] = "PLANTED"
    rec["result"] = "PLANTED"
    assert "PLANTED" not in si.evidence_markdown(rec, "fixing-a", "user")


def test_install_refusals(tmp_path):
    with pytest.raises(si.InstallError, match="names no project"):
        rec = record("fixing-a", level="project")
        si.install(rec, draft("fixing-a"), None, tmp_path, NOW, True)
    with pytest.raises(si.InstallError, match="level must be project or user"):
        si.install(record("fixing-a"), draft("fixing-a"), "global", tmp_path, NOW, True)
    with pytest.raises(si.InstallError, match="## Steps is missing"):
        si.install(record("x"), "---\nname: x\ndescription: d\n---\n", None, tmp_path, NOW, True)
    si.install(record("fixing-a"), draft("fixing-a"), None, tmp_path, NOW, False)
    with pytest.raises(si.InstallError, match="is already installed"):
        si.install(record("fixing-a"), draft("fixing-a"), None, tmp_path, NOW, False)


@pytest.mark.parametrize("seam", ["first", "second"])
def test_a_failed_rename_leaves_nothing(tmp_path, monkeypatch, seam):
    real = sf._rename
    calls = [0]

    def rename(src, dst):
        calls[0] += 1
        if seam == "first" or calls[0] == 2:
            raise OSError("injected")
        real(src, dst)

    monkeypatch.setattr(sf, "_rename", rename)
    with pytest.raises(OSError):
        si.install(record("fixing-a"), draft("fixing-a"), None, tmp_path, NOW, True)
    assert not target(tmp_path, "fixing-a").exists()
    assert sf.read_state(tmp_path)["skills"] == {}
    backups = sf.backup_root(tmp_path) / "fixing-a"
    assert not backups.exists() or os.listdir(backups) == []
    assert not any(p.name.startswith("fixing-a.") for p in sf.skills_root(tmp_path).glob("*"))


def test_auto_step_installs_at_twice_the_bar_not_at_the_bar(tmp_path):
    props = {"clusters": [record("at-bar", 3), record("one-below", 5)]}
    state = sf.read_state(tmp_path)
    assert si.auto_step(props, state, tmp_path, NOW) == []
    props = {"clusters": [record("at-auto", 6)]}
    assert si.auto_step(props, state, tmp_path, NOW) == ["installed skill at-auto"]
    assert props["clusters"][0]["status"] == "installed"
    assert "at-auto" in state["skills"]


def test_auto_step_needs_a_passed_draft_and_an_open_status(tmp_path):
    state = sf.read_state(tmp_path)
    props = {
        "clusters": [
            record("no-draft", ok_draft=False),
            record("rejected", status="rejected"),
            record("installed", status="installed"),
        ]
    }
    props["clusters"].append(record("gate-failed"))
    props["clusters"][-1]["draft"]["ok"] = False
    assert si.auto_step(props, state, tmp_path, NOW) == []
    assert not sf.skills_root(tmp_path).exists()


def test_one_a_day_the_second_the_next_day(tmp_path):
    state = sf.read_state(tmp_path)
    props = {"clusters": [record("first", 8), record("second", 7)]}
    assert si.auto_step(props, state, tmp_path, NOW) == ["installed skill first"]
    assert si.auto_step(props, state, tmp_path, "2026-10-27T23:59:59.999Z") == []
    assert si.auto_step(props, state, tmp_path, day(1)) == ["installed skill second"]


def test_best_first_then_oldest_then_id(tmp_path):
    state = sf.read_state(tmp_path)
    props = {
        "clusters": [
            record("newer", 6, ts="2026-02-01T00:00:00Z"),
            record("older", 6, ts="2026-01-01T00:00:00Z"),
        ]
    }
    assert si.auto_step(props, state, tmp_path, NOW) == ["installed skill older"]


def test_five_live_the_sixth_waits(tmp_path):
    state = sf.read_state(tmp_path)
    names = [f"skill-{c}" for c in "abcdef"]
    for i, n in enumerate(names[:5]):
        assert si.auto_step({"clusters": [record(n)]}, state, tmp_path, day(i)) == [
            f"installed skill {n}"
        ]
    assert si.auto_step({"clusters": [record(names[5])]}, state, tmp_path, day(5)) == []
    si.undo("skill-a", tmp_path)
    state = sf.read_state(tmp_path)
    assert si.auto_step({"clusters": [record(names[5])]}, state, tmp_path, day(6)) == [
        "installed skill skill-f"
    ]


@pytest.mark.parametrize("value", ["off", "OFF", " 0 ", "false", "no"])
def test_skill_auto_off(tmp_path, monkeypatch, value):
    monkeypatch.setenv(si.AUTO_ENV, value)
    assert si.auto_step({"clusters": [record("a-b")]}, sf.read_state(tmp_path), tmp_path, NOW) == []


@pytest.mark.parametrize("value", [None, "", "banana", "enabled", "on please", " "])
def test_skill_auto_is_off_by_default_and_on_unknown(tmp_path, monkeypatch, value):
    """0.37.0: unset, empty and any unknown word leave automatic installs off (job73 C13b)."""
    if value is None:
        monkeypatch.delenv(si.AUTO_ENV, raising=False)
    else:
        monkeypatch.setenv(si.AUTO_ENV, value)
    assert si.auto_enabled() is False
    props = {"clusters": [record("a-b")]}
    assert si.auto_step(props, sf.read_state(tmp_path), tmp_path, NOW) == []
    assert props["clusters"][0]["status"] == "pending"
    assert not target(tmp_path, "a-b").exists()


@pytest.mark.parametrize("value", ["on", " ON ", "1", "true", "True", "yes", "YES"])
def test_skill_auto_opt_in_spellings(tmp_path, monkeypatch, value):
    monkeypatch.setenv(si.AUTO_ENV, value)
    assert si.auto_enabled() is True
    state = sf.read_state(tmp_path)
    assert si.auto_step({"clusters": [record("a-b")]}, state, tmp_path, NOW) == [
        "installed skill a-b"
    ]


def test_a_refused_candidate_is_failed_and_the_next_is_tried(tmp_path):
    (sf.skills_root(tmp_path) / "taken").mkdir(parents=True)
    state = sf.read_state(tmp_path)
    props = {"clusters": [record("taken", 8), record("free", 7)]}
    assert si.auto_step(props, state, tmp_path, NOW) == ["installed skill free"]
    assert [r["status"] for r in props["clusters"]] == ["failed", "installed"]


def _installed(tmp_path) -> dict:
    state = sf.read_state(tmp_path)
    si.auto_step({"clusters": [record("fixing-a")]}, state, tmp_path, NOW)
    return state


def test_probation_day_29_kept_day_30_removed_and_undo_restores(tmp_path):
    state = _installed(tmp_path)
    t = target(tmp_path, "fixing-a")
    before = {p.relative_to(t).as_posix(): p.read_bytes() for p in t.rglob("*") if p.is_file()}
    assert si.probation_step(state, {}, tmp_path, stamp_at(29)) == []
    assert t.is_dir()
    assert si.probation_step(state, {}, tmp_path, stamp_at(30)) == ["removed unused skill fixing-a"]
    assert not t.exists()
    assert "fixing-a" not in state["skills"]
    assert si.undo("fixing-a", tmp_path) == (
        "restored fixing-a from its backup of 20261126T120000.000Z"
    )
    after = {p.relative_to(t).as_posix(): p.read_bytes() for p in t.rglob("*") if p.is_file()}
    assert after == before
    entry = sf.read_state(tmp_path)["skills"]["fixing-a"]
    assert "probation_until" not in entry
    # the next undo spends the install's "absent" backup
    assert si.undo("fixing-a", tmp_path).startswith("removed fixing-a; it did not exist before")
    assert not t.exists() and sf.read_state(tmp_path)["skills"] == {}


def test_a_removal_that_fails_leaves_the_ones_before_it_out_of_the_state(tmp_path, monkeypatch):
    """#316 J105-PT112."""
    state = sf.read_state(tmp_path)
    si.auto_step({"clusters": [record("fixing-a")]}, state, tmp_path, NOW)
    si.auto_step({"clusters": [record("fixing-b")]}, state, tmp_path, stamp_at(1))  # one a day
    assert sorted(state["skills"]) == ["fixing-a", "fixing-b"]
    real = sf._rename

    def rename(src, dst):
        if Path(dst).parent.name == "fixing-b":  # its backup
            raise PermissionError(errno.EACCES, "injected")
        real(src, dst)

    with monkeypatch.context() as patch, pytest.raises(PermissionError):
        patch.setattr(sf, "_rename", rename)
        si.probation_step(state, {}, tmp_path, stamp_at(31))
    assert not target(tmp_path, "fixing-a").exists() and target(tmp_path, "fixing-b").exists()
    now = sf.read_state(tmp_path)
    assert (list(now["skills"]), list(now["removed"])) == (["fixing-b"], ["fixing-a"])
    assert si.probation_step(now, {}, tmp_path, stamp_at(31)) == ["removed unused skill fixing-b"]
    assert sf.read_state(tmp_path) == now
    assert sorted(now["removed"]) == ["fixing-a", "fixing-b"]


def test_probation_day_30_edited_is_proposed_never_deleted(tmp_path):
    state = _installed(tmp_path)
    skill = target(tmp_path, "fixing-a") / "SKILL.md"
    skill.write_bytes(skill.read_bytes().replace(b"When asked.", b"When I ask."))
    assert si.probation_step(state, {}, tmp_path, stamp_at(30)) == [
        "proposed removing edited skill fixing-a"
    ]
    assert skill.is_file()
    entry = sf.read_state(tmp_path)["skills"]["fixing-a"]
    assert entry["proposal"] == {"at": stamp_at(30), "kind": "remove", "status": "pending"}
    assert "probation_until" not in entry
    assert si.probation_step(state, {}, tmp_path, stamp_at(60)) == []


def test_a_use_leaves_probation_for_good(tmp_path):
    state = _installed(tmp_path)
    assert si.probation_step(state, {"fixing-a": 1}, tmp_path, stamp_at(10)) == []
    assert "probation_until" not in state["skills"]["fixing-a"]
    assert si.probation_step(state, {}, tmp_path, stamp_at(90)) == []
    assert target(tmp_path, "fixing-a").is_dir()


def test_undo_removes_no_folder_but_the_one_of_its_skill(tmp_path):
    """Whatever the state file says."""
    _installed(tmp_path)
    file = tmp_path / ".bantamkit" / "skills-state.json"
    victim = tmp_path / "victim"
    others = (victim / ".bantamkit/skills/other", tmp_path / ".claude/skills/fixing-a")
    for place in (victim, *others, tmp_path / "fixing-a"):
        place.mkdir(parents=True, exist_ok=True)
        (place / "keep").write_text("k", encoding="utf-8")
        state = json.loads(file.read_text(encoding="utf-8"))
        state["skills"]["fixing-a"]["path"] = str(place)
        file.write_text(json.dumps(state), encoding="utf-8")
        with pytest.raises(sf.SkillFileError, match="is not the folder of the skill fixing-a"):
            si.undo("fixing-a", tmp_path)
        assert (place / "keep").exists()


def test_undo_right_after_an_install_removes_it(tmp_path):
    _installed(tmp_path)
    said = si.undo("fixing-a", tmp_path)
    assert said == "removed fixing-a; it did not exist before 20261027T120000.000Z"
    assert not target(tmp_path, "fixing-a").exists()
    assert sf.read_state(tmp_path)["skills"] == {}
    with pytest.raises(si.InstallError, match="no skill named 'fixing-a' is installed"):
        si.undo("fixing-a", tmp_path)


def test_constants():
    assert (si.AUTO_PER_DAY, si.AUTO_LIVE_MAX, si.PROBATION_DAYS) == (1, 5, 30)
    assert (si.KEYWORDS_MAX, si.EVIDENCE_PROJECT_CHARS, si.EVIDENCE_USER_CHARS) == (16, 80, 500)


# ------------------------------------------------------------ trigger phrases (#301 Task 3)


def live_text(home: Path, name: str) -> str:
    return (target(home, name) / "SKILL.md").read_text(encoding="utf-8")


def test_triggers_key():
    assert si.TRIGGERS_KEY == "bantamkit-triggers"


def test_skill_text_stamps_triggers_only_when_present():
    rec = record("fixing-a", ok_draft=False)
    with_t = si.skill_text({**rec, "triggers": ["merge feature", "merge feature into"]},
                           draft("fixing-a"))  # fmt: skip
    # skillfile renders every metadata value quoted
    assert 'bantamkit-triggers: "merge feature|merge feature into"' in with_t
    assert not sf.is_edited(with_t)
    assert "bantamkit-triggers" not in si.skill_text({**rec, "triggers": []}, draft("fixing-a"))
    # a record without the key renders byte for byte as it did before #301
    assert si.skill_text(rec, draft("fixing-a")) == si.skill_text(
        {**rec, "triggers": []}, draft("fixing-a")
    )


def test_an_install_writes_the_records_triggers(tmp_path):
    rec = {**record("fixing-a"), "triggers": ["lexer crash", "fix lexer crash"]}
    si.install(rec, draft("fixing-a"), None, tmp_path, NOW, auto=False)
    meta = sf.parse_skill(live_text(tmp_path, "fixing-a")).metadata
    assert meta["bantamkit-triggers"] == "lexer crash|fix lexer crash"


def _plain_install(tmp_path) -> str:
    si.install(record("fixing-a"), draft("fixing-a"), None, tmp_path, NOW, auto=False)
    return "c-fixing-a"


def test_triggers_step_leaves_a_skill_of_job_units_to_a_person(tmp_path):
    rec = {"id": _plain_install(tmp_path), "source": "shiftwork", "triggers": ["merge feature"]}
    assert si.triggers_step(sf.read_state(tmp_path), {"clusters": [rec]}, tmp_path, day(1)) == []


def test_triggers_step_backfills_an_unedited_install(tmp_path):
    cid = _plain_install(tmp_path)
    doc = {"clusters": [{"id": cid, "triggers": ["merge feature", "fix lexer crash"]}]}
    state = sf.read_state(tmp_path)
    assert si.triggers_step(state, doc, tmp_path, day(1)) == ["added triggers to skill fixing-a"]
    text = live_text(tmp_path, "fixing-a")
    meta = sf.parse_skill(text).metadata
    assert meta["bantamkit-triggers"] == "merge feature|fix lexer crash"
    assert meta["bantamkit-version"] == "2"
    assert not sf.is_edited(text)
    # the caller's state is the state written: a later step does not see a hand edit
    entry = state["skills"]["fixing-a"]
    assert entry["sha256"] == sf.canonical_hash(text) and entry["version"] == 2
    assert entry["versions"]["2"]["kind"] == "auto"
    assert (target(tmp_path, "fixing-a") / "references" / "history" / "v1.md").is_file()
    assert si.triggers_step(sf.read_state(tmp_path), doc, tmp_path, day(2)) == []


def test_triggers_step_runs_with_auto_off(tmp_path, monkeypatch):
    cid = _plain_install(tmp_path)
    monkeypatch.setenv(si.AUTO_ENV, "off")
    doc = {"clusters": [{"id": cid, "triggers": ["merge feature"]}]}
    assert si.triggers_step(sf.read_state(tmp_path), doc, tmp_path, day(1)) == [
        "added triggers to skill fixing-a"
    ]


def test_triggers_step_never_touches_an_edited_skill(tmp_path):
    cid = _plain_install(tmp_path)
    skill = target(tmp_path, "fixing-a") / "SKILL.md"
    skill.write_bytes(skill.read_bytes().replace(b"When asked.", b"When I ask."))
    before = skill.read_bytes()
    doc = {"clusters": [{"id": cid, "triggers": ["merge feature"]}]}
    assert si.triggers_step(sf.read_state(tmp_path), doc, tmp_path, day(1)) == []
    assert skill.read_bytes() == before


def test_triggers_step_skips_no_record_and_an_empty_list(tmp_path):
    cid = _plain_install(tmp_path)
    before = (target(tmp_path, "fixing-a") / "SKILL.md").read_bytes()
    for doc in (
        {"clusters": []},
        {"clusters": [{"id": "c-other", "triggers": ["merge feature"]}]},
        {"clusters": [{"id": cid, "triggers": []}]},
        {"clusters": [{"id": cid}]},
    ):
        assert si.triggers_step(sf.read_state(tmp_path), doc, tmp_path, day(1)) == []
    assert (target(tmp_path, "fixing-a") / "SKILL.md").read_bytes() == before


@pytest.mark.parametrize("bad", [" 7", " true", " [c-fixing-a]"])
def test_triggers_step_skips_a_non_string_cluster_id_only(tmp_path, bad):
    # f1 (#301): a number, bool or list `bantamkit-cluster` is no id; that skill alone is
    # skipped, as the Node step skips it. (A block list or mapping under the key was a case here
    # while PyYAML read the frontmatter; since #316 G6, J94-4, parse refuses it, as Node does.)
    for name in ("fixing-a", "fixing-b"):
        si.install(record(name), draft(name), None, tmp_path, NOW, auto=False)
    skill = target(tmp_path, "fixing-a") / "SKILL.md"
    text = live_text(tmp_path, "fixing-a")
    text = re.sub(r"bantamkit-cluster: .*", f"bantamkit-cluster:{bad}", text)
    text = re.sub(r'bantamkit-sha256: ".*"', 'bantamkit-sha256: ""', text)
    text = text.replace('bantamkit-sha256: ""', f'bantamkit-sha256: "{sf.canonical_hash(text)}"')
    assert not isinstance(sf.parse_skill(text).metadata["bantamkit-cluster"], str)
    assert not sf.is_edited(text)
    skill.write_text(text, encoding="utf-8")
    state = sf.read_state(tmp_path)
    state["skills"]["fixing-a"]["sha256"] = sf.canonical_hash(text)
    sf.write_state(tmp_path, state)
    doc = {"clusters": [
        {"id": "c-fixing-a", "triggers": ["merge feature"]},
        {"id": "c-fixing-b", "triggers": ["fix lexer crash"]},
    ]}  # fmt: skip
    before = skill.read_bytes()
    assert si.triggers_step(sf.read_state(tmp_path), doc, tmp_path, day(1)) == [
        "added triggers to skill fixing-b"
    ]
    assert skill.read_bytes() == before


def test_a_backfill_on_probation_day_30_is_still_removed_as_unused(tmp_path):
    state = _installed(tmp_path)
    doc = {"clusters": [{"id": "c-fixing-a", "triggers": ["merge feature"]}]}
    assert si.triggers_step(state, doc, tmp_path, stamp_at(30)) == [
        "added triggers to skill fixing-a"
    ]
    assert si.probation_step(state, {}, tmp_path, stamp_at(30)) == ["removed unused skill fixing-a"]


def test_j94_8p_respellings_answer_as_before_on_their_edges() -> None:
    # J94-8P: `appendToSection` (one pass), `evidenceMarkdown` (each field read once), `clean`
    # (factfile's `wellFormed` for a string) and `cut` (`pyCut`) answer as before on the edges their
    # new forms could get wrong (Node's answers at e3e5c2aa); mirrored in skillinstall.test.mjs.
    B = "# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n"
    cases = [
        [B, "## Steps", ["2. b"]],
        [B, "## Pitfalls", ["- q"]],
        [B, "## When to use", ["x"]],
        ["## Steps\n## Pitfalls\n- p", "## Steps", ["1. a"]],
        ["## Steps \t\n\n  None.  \n\n## Pitfalls\n", "## Steps", ["1. a", "2. b"]],
        ["## Steps\n\nNone.\nx\n", "## Steps", ["1. a"]],
        ["## Steps\n#x\n### deep\n#\t\n1. a\n", "## Steps", ["2. b"]],
        ["## Steps\n1. a\n#", "## Steps", ["2. b"]],
        ["x\n## Steps\n1. a\n   \n\t\n## Next\n", "## Steps", ["2. b"]],
        ["", "## Steps", ["1. a"]],
        ["## Steps\n\n1. a\n## Steps\n\n1. z\n", "## Steps", ["2. b"]],
    ]
    assert [si.append_to_section(b, h, ls) for b, h, ls in cases] == [
        "# T\n\n## Steps\n\n1. a\n2. b\n\n## Pitfalls\n\n- p\n",
        "# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n- q\n",
        "# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n\n## When to use\n\nx",
        "## Steps\n\n1. a\n\n## Pitfalls\n- p",
        "## Steps \t\n\n1. a\n2. b\n\n## Pitfalls\n",
        "## Steps\n\nNone.\nx\n1. a\n",
        "## Steps\n#x\n### deep\n2. b\n\n#\t\n1. a\n",
        "## Steps\n1. a\n2. b\n\n#",
        "x\n## Steps\n1. a\n2. b\n   \n\t\n## Next\n",
        "## Steps\n\n1. a",
        "## Steps\n\n1. a\n2. b\n\n## Steps\n\n1. z\n",
    ]
    evidence = [
        {
            "id": "e1", "ok": True, "ts": "t", "signals": {"b": True, "a": True, "c": False},
            "tools": ["T"], "paths": ["p"], "commits": ["c1"],
            "failure": "corrected in the next turn: no\ud800", "prompt": "x" * 10,
        },
        {"id": "", "ok": False},
        {"id": 5},
        "junk",
        {"id": "e2", "ok": None, "failure": "", "prompt": ""},
        {"id": "e3", "failure": 3, "prompt": 7, "ts": 9, "signals": []},
    ]  # fmt: skip
    cl = {"id": "c\ud800", "source": "s", "successes": 2, "members": 3, "evidence": evidence}
    assert si.evidence_markdown(cl, "n\udc00", "user").split("\n") == [
        "# Evidence: n\ufffd",
        "",
        "Cluster `c\ufffd` (s): 2 successful of 3 pieces of work, user level.",
        "Every step in SKILL.md cites one of the ids below. Prompts are cut to 500 characters.",
        "",
        "## e1",
        "",
        "- Result: success",
        "- Time: t",
        "- Signals: a, b",
        "- Tools: T",
        "- Paths: `p`",
        "- Commits:",
        "  - c1",
        "- Failure: corrected in the next turn: no\ufffd",
        "- Prompt:",
        "",
        "  > xxxxxxxxxx",
        "",
        "## e2",
        "",
        "- Result: not known",
        "- Time: not known",
        "- Signals: none",
        "- Tools: none",
        "- Paths: none",
        "",
        "## e3",
        "",
        "- Result: not known",
        "- Time: not known",
        "- Signals: none",
        "- Tools: none",
        "- Paths: none",
        "",
    ]
    assert si.evidence_markdown({"evidence": "x"}, "n", "project").split("\n") == [
        "# Evidence: n",
        "",
        "Cluster `` (): 0 successful of 0 pieces of work, project level.",
        "Every step in SKILL.md cites one of the ids below. Prompts are cut to 80 characters.",
        "",
    ]
    want = "- [e\ufffd] a"
    assert si.pitfall_line("e\ud800", "corrected in the next turn:  a\nb") == want
