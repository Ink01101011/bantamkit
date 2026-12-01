"""#206 Task 11: the `skill_propose` prompt and the skills SessionStart line.

**Generated, not hand-written (#316 G6, J94-9), but for the awaited half.** Every synchronous
rule is `bantamkit/_generated/skillproposecore.py`, compiled from
`runtime-ts/src/skillproposecore.ts` by `tools/ts2py` (`docs/porting.md`, *Generated modules*; do
not edit it, regenerate it). This module is the SHIM: the constants, `handoff_path` (a `Path`),
`render_list`, `event_item`, `render_line`, `session_line` and the private steps (`_install`,
`_approve_item`, `_undo_split`, `_reject_split`, `_drop_tune`, `_drop_proposal`, the hand-off
texts, `_gate_failed`) are the generated ones. `render` and the three approves that draft
(`_approve_proposal`, `_approve_tune`, `_approve_split`) stay hand-written here, with the small
readers only they use (`_int`, `_num`, `_strs`, `_arg`, `_records`, `_pending`, `_skills`,
`_waiting`, `_tuning`, `_tune_kinds`, `_state`): on Node they await the drafter's chain
(`skillpropose.ts`, not compiled; ts2py refuses `async`/`await`).

THE COMMAND (spec component 5). `/mcp__bantamkit__skill_propose` in Claude Code: a PERSON's
command, served by both MCP servers as a prompt with three optional arguments, `action`
(`list` by default, `approve`, `reject`, `undo`, `promote`, `demote`), `target` (a proposal id,
or a skill name) and `level` (`project` or `user`, X3's override on approve). `render` runs the
action server-side and answers ONE user message: the outcome, never an RPC error. Claude Code
passes a prompt's arguments space-separated in this order, so the routes this module prints
read `/mcp__bantamkit__skill_propose undo <name>`; a value typed as `action=undo` is read too.

APPROVE (X5, R11). A proposal that already holds a gated draft is installed (`auto=False`, so
not on probation, R13). One without walks the server's chain: MCP sampling when the client
declared it, the endpoint when one is configured, then the host agent. A draft that fails the
gate is discarded and logged and does NOT fall through. The host agent gets the bundle, the
drafting instructions and the exact path to write one SKILL.md to (`handoff_path`, under
`~/.bantamkit`, outside every skills root, so the gate never meets the draft twice); the second
approve finds that file, gates it, stamps it and installs it, with `references/evidence.md`
written by the installer from named fields only (X4). Without a Claude Code adapter the
stamped file is printed for the person to place, and nothing is written.

THE LINE (spec component 6). `session_line` names, once, each thing the daily run did that a
person should know (an install, a probation removal or proposal, a promotion, a rollback) and
each newly pending proposal, in at most `LINE_MAX_BYTES` UTF-8 bytes, with the undo route.
What was shown is remembered in `skills-state.json` `surfaced`; nothing new is None and no
write, so SessionStart adds 0 bytes. `BANTAMKIT_SKILL_AUDIT=off` (the miner's switch, Q2)
silences it, as it silences #205's line.
"""

from __future__ import annotations

import os
import shutil
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from . import stdlib312 as _stdlib312
from ._generated import skillproposecore as _g

SKILL_PROPOSE_NAME = _g.SKILL_PROPOSE_NAME
SKILL_PROPOSE_PROMPT_TITLE = _g.SKILL_PROPOSE_PROMPT_TITLE
SKILL_PROPOSE_PROMPT_DESCRIPTION = _g.SKILL_PROPOSE_PROMPT_DESCRIPTION
#: `(name, description)` of the prompt's arguments, all optional, in the order Claude Code
#: fills them from a space-separated command line.
ARGUMENTS = tuple((a[0], a[1]) for a in _g.ARGUMENTS)
ACTIONS = tuple(_g.ACTIONS)
COMMAND = _g.COMMAND
#: The `maxTokens` of the one `sampling/createMessage` request a draft sends.
SAMPLING_MAX_TOKENS = _g.SAMPLING_MAX_TOKENS
#: Where the host agent writes its draft: `~/.bantamkit/skill-handoff/<proposal id>/SKILL.md`.
HANDOFF_DIR = _g.HANDOFF_DIR
LINE_MAX_BYTES = _g.LINE_MAX_BYTES
EMPTY = _g.EMPTY
#: The hand-off name of a tune: never a proposal id (16 hex digits), never a skill name.
TUNE_HANDOFF = _g.TUNE_HANDOFF


def _p(x: Any) -> Any:
    return x if x is None or type(x) is str else os.fspath(x)


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    """A generated step; a generated refusal that escapes it raised as the Python surface's."""
    from bantamkit import skillpromote as _spr

    return _spr._call(fn, *args)


def handoff_path(home: str | Path, cid: str) -> Path:
    return Path(_g.handoff_path(_p(home), cid))


def render_list(home: str | Path) -> str:
    return _call(_g.render_list, _p(home))


def _handoff_text(rec: Mapping[str, Any], handoff: Mapping[str, Any], home: str | Path) -> str:
    return _g.handoff_text(rec, handoff, _p(home))


def _gate_failed(where: str, reasons: list[str], tail: str) -> str:
    return _g.gate_failed(where, list(reasons), tail)


def _install(
    rec: dict[str, Any],
    doc: dict[str, Any],
    text: str,
    level: str | None,
    home: str | Path,
    cwd: str | None,
    now: str,
) -> str:
    return _call(_g.install_now, rec, doc, text, level, _p(home), _p(cwd), now)


def _split_handoff_text(
    name: str, todo: list[tuple[str, Mapping[str, Any]]], home: str | Path
) -> str:
    return _g.split_handoff_text(name, [[cid, h] for cid, h in todo], _p(home))


def _approve_item(name: str, p: Mapping[str, Any], home: str | Path, now: str) -> str:
    return _call(_g.approve_item, name, p, _p(home), now)


def _tune_handoff_text(name: str, kinds: list[str], handoff: Mapping[str, Any], path: Path) -> str:
    return _g.tune_handoff_text(name, handoff, _p(path))


def _drop_tune(home: str | Path, name: str) -> None:
    _call(_g.drop_tune, _p(home), name)


def _drop_proposal(home: str | Path, name: str, status: str | None = None) -> None:
    _call(_g.drop_proposal, _p(home), name, status)


def _undo_split(name: str, split: Mapping[str, Any], home: str | Path, now: str) -> str:
    return _call(_g.undo_split, name, split, _p(home), now)


def _reject_split(home: str | Path, name: str, p: Mapping[str, Any]) -> None:
    _call(_g.reject_split, _p(home), name, p)


def event_item(event: str) -> str:
    """The line's words for one daily event (the strings `skillinstall`/`skillpromote` make)."""
    return _g.event_item(event)


def render_line(items: list[str]) -> str:
    """`[bantamkit] skills: a; b; +k more — <command> lists them.`, at most `LINE_MAX_BYTES`."""
    return _g.render_line(list(items))


def session_line(home: str | Path) -> str | None:
    """One SessionStart line for what `surfaced` has not seen; None, with no write, when nothing
    is new. Never raises."""
    return _g.session_line(_p(home))



Sampler = Callable[[str, str], str]


def _int(v: Any) -> int | None:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return v if type(v) is int and 0 <= v <= 2**53 - 1 else None


def _num(v: Any) -> str:
    n = _int(v)
    return "?" if n is None else str(n)


def _strs(v: Any) -> list[str]:
    return [s for s in v if isinstance(s, str)] if isinstance(v, list) else []


def _arg(value: Any, name: str) -> str | None:
    """An argument as typed: None or "" is absent; `name=value` is read as `value`."""
    if not isinstance(value, str) or value == "":
        return None
    prefix = f"{name}="
    if value.startswith(prefix):
        value = value[len(prefix) :]
    return value or None




def _records(doc: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    if doc is None:
        return []
    return [r for r in doc["clusters"] if isinstance(r, dict) and isinstance(r.get("id"), str)]


def _pending(doc: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    """The pending proposals, file order, at most `PENDING_MAX` (a hand-edited file may hold
    more; the cap is the surface's, not only the miner's)."""
    from bantamkit.skillmine import PENDING_MAX

    return [r for r in _records(doc) if r.get("status") == "pending"][:PENDING_MAX]


def _skills(state: Mapping[str, Any] | None) -> dict[str, dict[str, Any]]:
    if state is None:
        return {}
    return {n: e for n, e in state["skills"].items() if isinstance(e, dict)}


def _waiting(state: Mapping[str, Any] | None) -> list[tuple[str, dict[str, Any]]]:
    """Needs-user items: a skill whose `proposal` is still pending, by name."""
    out = []
    for name in sorted(_skills(state)):
        p = _skills(state)[name].get("proposal")
        if isinstance(p, dict) and p.get("status") == "pending" and isinstance(p.get("kind"), str):
            out.append((name, p))
    return out


# --------------------------------------------------------------------------------- list




def _tuning(state: Mapping[str, Any] | None) -> dict[str, dict[str, Any]]:
    """Description tunes waiting on a drafter (Task 10b's `entry.tune`), by name."""
    out = {}
    for name in sorted(_skills(state)):
        t = _skills(state)[name].get("tune")
        if isinstance(t, dict) and _strs(t.get("kinds")):
            out[name] = t
    return out


def _tune_kinds(t: Mapping[str, Any]) -> list[str]:
    from bantamkit.skilldraft import TUNE_KINDS

    return [k for k in TUNE_KINDS if k in _strs(t.get("kinds"))]








# ------------------------------------------------------------------------------ approve








def _approve_proposal(
    rec: dict[str, Any],
    doc: dict[str, Any],
    level: str | None,
    home: str | Path,
    cwd: str | None,
    now: str,
    sampler: Sampler | None,
) -> str:
    from bantamkit.skilldraft import (
        DRAFTER_HOST,
        DraftOutcome,
        bundle,
        default_chain,
        draft,
        drafts_log,
        gate,
    )
    from bantamkit.skillinstall import _draft_text, draft_entry
    from bantamkit.skillmine import write_proposals
    from bantamkit.storage.logsegment import LogSegment

    cid = rec["id"]
    if rec.get("status") == "installed":
        return f"proposal {cid} is already installed"
    if rec.get("eligible") is not True:
        return (
            f"proposal {cid} has not cleared its bar: {_num(rec.get('successes'))} of "
            f"{_num(rec.get('bar'))} successes"
        )
    text = _draft_text(rec)
    if text is not None:
        g = gate(text, bundle(rec), home, cwd)
        if not g.ok:
            # A draft that passed when mined can fail now (a skill took its name since). Kept,
            # it would be refused on every approve; discarded, the next approve drafts anew.
            stored = rec.pop("draft")
            drafter = stored.get("drafter") if isinstance(stored.get("drafter"), str) else None
            outcome = DraftOutcome(drafter, False, None, g.reasons, [])
            LogSegment(drafts_log(home)).append(outcome.log_line(now, cid))
            write_proposals(home, doc)
            return _gate_failed(
                "The stored draft",
                g.reasons,
                f"It was discarded and logged; run {COMMAND} approve {cid} again to draft anew.",
            )
        return _install(rec, doc, text, level, home, cwd, now)
    staged = handoff_path(home, cid)
    if _stdlib312.path_is_file(staged):
        try:
            text = staged.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            return f"{staged} is not UTF-8 text; nothing was installed"
        g = gate(text, bundle(rec), home, cwd)
        outcome = DraftOutcome(DRAFTER_HOST, g.ok, text if g.ok else None, g.reasons, [])
        LogSegment(drafts_log(home)).append(outcome.log_line(now, cid))
        if not g.ok:
            return _gate_failed(
                f"The SKILL.md at {staged}",
                g.reasons,
                f"Fix it and run {COMMAND} approve {cid} again.",
            )
        return _install(rec, doc, text, level, home, cwd, now)
    out = draft(rec, default_chain(sampler, host_agent=True), home, cwd, now)
    if out.handoff is not None:
        return _handoff_text(rec, out.handoff, home)
    if not out.ok or out.text is None:
        return _gate_failed(
            f"The draft from {out.drafter}",
            out.reasons,
            f"It was discarded and logged; proposal {cid} stays as it is.",
        )
    rec["draft"] = draft_entry(out.drafter, out.text, now)
    write_proposals(home, doc)
    return _install(rec, doc, out.text, level, home, cwd, now)




def _approve_split(
    name: str,
    p: Mapping[str, Any],
    home: str | Path,
    cwd: str | None,
    now: str,
    sampler: Sampler | None,
) -> str:
    """#247: a split approved. Each of the two clusters is drafted like a proposal (its stored
    draft, then the host agent's staged file, then the chain), gated with the skill being split
    as `own` (it is going away), the first installed before the second is gated (so the two
    cannot share a name or a trigger), then the skill is removed with a backup. Anything that
    fails leaves the skill as it was and nothing of the split installed."""
    from bantamkit.skilldraft import (
        DRAFTER_HOST,
        DraftOutcome,
        bundle,
        default_chain,
        draft,
        drafts_log,
        gate,
    )
    from bantamkit.skillfile import SkillFileError, backup_dir, backup_root, update_state
    from bantamkit.skillinstall import _draft_text, _remove_dir, draft_entry, install, undo
    from bantamkit.skillmine import ProposalsError, read_proposals, write_proposals
    from bantamkit.skillpromote import demote
    from bantamkit.storage.logsegment import LogSegment

    entry = _skills(_state(home)).get(name, {})
    own = Path(entry["path"]) if isinstance(entry.get("path"), str) else None
    into = _strs(p.get("into"))
    try:
        doc = read_proposals(home)
    except ProposalsError as e:
        return f"could not split {name}: {e}"
    recs = [next((r for r in _records(doc) if r["id"] == cid), None) for cid in into]
    if (
        own is None
        or not _stdlib312.path_is_dir(own)
        or len(into) != 2
        or doc is None
        or None in recs
    ):
        return (
            f"the split of {name} no longer matches the mined clusters; "
            f"{COMMAND} reject {name} drops it"
        )
    texts: list[str | None] = []
    kept: list[bool] = []
    todo: list[tuple[str, Mapping[str, Any]]] = []
    for rec in recs:
        assert rec is not None
        cid = rec["id"]
        text = _draft_text(rec)
        staged = handoff_path(home, cid)
        drafter = None
        if text is None and _stdlib312.path_is_file(staged):
            try:
                text = staged.read_bytes().decode("utf-8")
            except UnicodeDecodeError:
                return f"{staged} is not UTF-8 text; nothing was split"
            drafter = DRAFTER_HOST
        stored = text is not None
        if text is None:
            out = draft(rec, default_chain(sampler, host_agent=True), home, cwd, now, own=own)
            if out.handoff is not None:
                todo.append((cid, out.handoff))
                texts.append(None)
                kept.append(False)
                continue
            if not out.ok or out.text is None:
                return _gate_failed(
                    f"The draft of cluster {cid} from {out.drafter}",
                    out.reasons,
                    f"It was discarded and logged; {name} stays as it is.",
                )
            rec["draft"] = draft_entry(out.drafter, out.text, now)
            text = out.text
            stored = True
        elif drafter is not None:
            g = gate(text, bundle(rec), home, cwd, own=own)
            LogSegment(drafts_log(home)).append(
                DraftOutcome(drafter, g.ok, text if g.ok else None, g.reasons, []).log_line(
                    now, cid
                )
            )
        texts.append(text)
        kept.append(stored)
    if todo:
        write_proposals(home, doc)
        return _split_handoff_text(name, todo, home)
    level = entry.get("level") if entry.get("level") in ("project", "user") else None
    done: list[str] = []
    # `install` marks its record `installed` in the in-memory doc; a back-out puts it back,
    # or a later write would persist a cluster as installed that has no skill on disk
    before = [(rec, "status" in rec, rec.get("status")) for rec in recs if rec is not None]

    def back_out() -> None:
        for n in reversed(done):
            try:
                undo(n, home)
            except SkillFileError:
                pass
        for rec, had, status in before:
            if had:
                rec["status"] = status
            else:
                rec.pop("status", None)

    for rec, text, was_stored in zip(recs, texts, kept, strict=True):
        assert rec is not None and text is not None
        g = gate(text, bundle(rec), home, cwd, own=own)
        if not g.ok:
            back_out()
            if was_stored:
                # kept, it would be refused on every approve; dropped, the next one drafts anew
                rec.pop("draft", None)
                write_proposals(home, doc)
            return _gate_failed(
                f"The SKILL.md for cluster {rec['id']}",
                g.reasons,
                f"Nothing was split; {name} stays as it is.",
            )
        try:
            got = install(rec, text, level, home, now, auto=False)
        except SkillFileError as e:
            back_out()
            return f"could not split {name}: {e}"
        done.append(got.name)
    if isinstance(entry.get("promoted"), dict):
        try:
            demote(name, home)
        except SkillFileError as e:
            back_out()
            return f"could not split {name}: {e}"
    backup_dir(backup_root(home), own, now)
    _remove_dir(own)
    split = {"at": now, "into": into, "names": list(done), "successes": p.get("successes")}

    def change(fresh: dict[str, Any]) -> None:
        e = fresh["skills"].pop(name, None)
        if isinstance(e, dict):
            e.pop("proposal", None)
            e["split"] = split
            if not isinstance(fresh.get("removed"), dict):
                fresh["removed"] = {}
            fresh["removed"][name] = e

    update_state(home, change)
    write_proposals(home, doc)
    for cid in into:
        shutil.rmtree(handoff_path(home, cid).parent, ignore_errors=True)
    return f"split skill {name} into {' and '.join(done)}.\nundo: {COMMAND} undo {name}"








def _approve_tune(
    name: str,
    entry: Mapping[str, Any],
    t: Mapping[str, Any],
    home: str | Path,
    cwd: str | None,
    now: str,
    sampler: Sampler | None,
) -> str:
    """A description tune the daily run could not draft: drafted here (sampling, the endpoint,
    then the host agent's hand-off file), gated, and applied without asking (it is low risk);
    on a skill edited by hand it becomes a proposed change instead."""
    from bantamkit.skilldraft import (
        DRAFTER_HOST,
        DraftOutcome,
        default_chain,
        drafts_log,
        improve,
        improve_bundle,
        improve_check,
    )
    from bantamkit.skillfile import SkillFileError, parse_skill, update_state
    from bantamkit.skillinstall import _csv, _live_text, _tally, apply_text
    from bantamkit.skillmine import ProposalsError, read_proposals
    from bantamkit.storage.logsegment import LogSegment

    kinds = _tune_kinds(t)
    live = _live_text(entry)
    if live is None:
        return f"skill {name} has no SKILL.md at {entry.get('path')}"
    target, raw = live
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return f"skill {name} is not UTF-8 text"
    try:
        ids = _csv(parse_skill(text).metadata.get("bantamkit-evidence"))
    except SkillFileError as e:
        return f"could not read skill {name}: {e}"
    cid = entry["cluster"] if isinstance(entry.get("cluster"), str) else ""
    try:
        doc = read_proposals(home)
    except ProposalsError:
        doc = None
    rec = next((r for r in _records(doc) if r["id"] == cid), None)
    b = improve_bundle(rec, cid, ids)
    versions = entry.get("versions") if isinstance(entry.get("versions"), dict) else {}
    v = versions.get(str(_int(entry.get("version"))))
    v = v if isinstance(v, dict) else {}
    counts = {k: _tally(v, k) for k in ("false_fires", "injects", "misses")}
    staged = handoff_path(home, TUNE_HANDOFF + name)
    if _stdlib312.path_is_file(staged):
        try:
            answer = staged.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            return f"{staged} is not UTF-8 text; nothing was applied"
        final, reasons = improve_check(answer, text, b, home, cwd, target)
        outcome = DraftOutcome(DRAFTER_HOST, final is not None, final, reasons, [])
        LogSegment(drafts_log(home)).append(outcome.log_line(now, b["cluster"]))
        if final is None:
            return _gate_failed(
                f"The SKILL.md at {staged}",
                reasons,
                f"Fix it and run {COMMAND} approve {name} again.",
            ).replace("nothing was installed", "nothing was applied")
    else:
        out = improve(
            kinds, text, b, counts, default_chain(sampler, host_agent=True), home, cwd, now, target
        )
        if out.handoff is not None:
            return _tune_handoff_text(name, kinds, out.handoff, staged)
        if not out.ok or out.text is None:
            return _gate_failed(
                f"The draft from {out.drafter}",
                out.reasons,
                f"It was discarded and logged; the tune of {name} still waits.",
            ).replace("nothing was installed", "nothing was applied")
        final = out.text
    event, reasons = apply_text(name, final, home, cwd, now, b)
    if event is None:
        return "\n".join([f"could not apply the tune of {name}:"] + [f"- {r}" for r in reasons])

    def drop(fresh: dict[str, Any]) -> None:
        e = fresh["skills"].get(name)
        if isinstance(e, dict):
            e.pop("tune", None)

    update_state(home, drop)
    shutil.rmtree(staged.parent, ignore_errors=True)
    if event.startswith("improved skill "):
        return f"{event}, its description tuned ({' and '.join(kinds)})"
    return (
        f"{name} was edited by hand, so its tuned description waits on you as a proposed "
        f"change: {COMMAND} list shows it"
    )










def _state(home: str | Path) -> dict[str, Any] | None:
    from bantamkit.skillfile import SkillFileError, read_state

    try:
        return read_state(home)
    except SkillFileError:
        return None


# ------------------------------------------------------------------------------- render


def render(
    action: str | None,
    target: str | None,
    level: str | None,
    home: str | Path,
    cwd: str | None,
    now: str,
    sampler: Sampler | None = None,
) -> str:
    """The text of the one user message `prompts/get skill_propose` answers. Never raises for
    anything a person typed: every refusal is a sentence in the message."""
    from bantamkit.skillfile import SkillFileError
    from bantamkit.skillinstall import undo
    from bantamkit.skillmine import ProposalsError, read_proposals, write_proposals
    from bantamkit.skillpromote import demote, promote

    action = _arg(action, "action") or "list"
    target = _arg(target, "target")
    level = _arg(level, "level")
    if action not in ACTIONS:
        return f"unknown action '{action}'; one of {', '.join(ACTIONS)}"
    if action == "list":
        return render_list(home)
    if target is None:
        return f"action {action} needs a target: {COMMAND} {action} <id or name>"
    if level is not None and level not in ("project", "user"):
        return "level must be project or user"
    if action in ("approve", "reject"):
        try:
            doc = read_proposals(home)
        except ProposalsError as e:
            return f"could not {action} {target}: {e}"
        rec = next((r for r in _records(doc) if r["id"] == target), None)
        if rec is not None and doc is not None:
            if action == "approve":
                return _approve_proposal(rec, doc, level, home, cwd, now, sampler)
            if rec.get("status") == "installed":
                return f"proposal {target} is installed; {COMMAND} undo <name> removes its skill"
            successes = _int(rec.get("successes")) or 0
            rec["status"] = "rejected"
            rec["rejected_at"] = successes
            write_proposals(home, doc)
            return (
                f"rejected proposal {target}; it is offered again once it has "
                f"{2 * successes} successes"
            )
        st = _state(home)
        item = dict(_waiting(st)).get(target)
        if item is None:
            t = _tuning(st).get(target)
            if t is None:
                return f"no pending proposal or change is named '{target}'"
            if action == "approve":
                return _approve_tune(target, _skills(st)[target], t, home, cwd, now, sampler)
            _drop_tune(home, target)
            return f"kept skill {target} as it is; the tune of its description is dropped"
        if action == "approve":
            if item["kind"] == "split":
                return _approve_split(target, item, home, cwd, now, sampler)
            return _approve_item(target, item, home, now)
        _drop_proposal(home, target, "rejected")
        if item["kind"] == "split":
            _reject_split(home, target, item)
            return (
                f"kept skill {target}; the proposed split is dropped and offered again once "
                f"{2 * (_int(item.get('successes')) or 0)} successes are in the two clusters"
            )
        return f"kept skill {target}; the proposed {item['kind']} change is dropped"
    if action == "promote":
        try:
            return promote(target, home, cwd, now).reason
        except SkillFileError as e:
            return str(e)
    if action == "demote":
        try:
            return demote(target, home)
        except SkillFileError as e:
            return str(e)
    # undo: a promoted skill is demoted first (its link would dangle otherwise); else the
    # newest backup is put back. An install undone marks its proposal rejected, so the daily
    # run does not install it again.
    entry = _skills(_state(home)).get(target)
    st = _state(home)
    gone = st.get("removed") if st is not None and isinstance(st.get("removed"), dict) else {}
    if entry is None and isinstance(gone.get(target), dict):
        if isinstance(gone[target].get("split"), dict):
            return _undo_split(target, gone[target]["split"], home, now)
    try:
        if entry is not None and isinstance(entry.get("promoted"), dict):
            return demote(target, home)
        said = undo(target, home)
    except SkillFileError as e:
        return str(e)
    if entry is not None and target not in _skills(_state(home)):
        cid = entry.get("cluster")
        try:
            doc = read_proposals(home)
        except ProposalsError:
            doc = None
        rec = next((r for r in _records(doc) if r["id"] == cid), None)
        if rec is not None and doc is not None and rec.get("status") == "installed":
            rec["status"] = "rejected"
            rec["rejected_at"] = _int(rec.get("successes")) or 0
            write_proposals(home, doc)
            said += f"; proposal {cid} is marked rejected"
    return said


# --------------------------------------------------------------------- the SessionStart line















__all__ = [
    "ACTIONS",
    "ARGUMENTS",
    "COMMAND",
    "EMPTY",
    "HANDOFF_DIR",
    "LINE_MAX_BYTES",
    "SAMPLING_MAX_TOKENS",
    "SKILL_PROPOSE_NAME",
    "SKILL_PROPOSE_PROMPT_DESCRIPTION",
    "SKILL_PROPOSE_PROMPT_TITLE",
    "event_item",
    "handoff_path",
    "render",
    "render_line",
    "render_list",
    "session_line",
]
