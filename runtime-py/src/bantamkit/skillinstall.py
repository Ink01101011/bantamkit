"""The skill installer (#206 Task 7): the auto rule, the caps, probation and undo.

**Generated, not hand-written (#316 G6, J94-8).** Every rule but `improve_step` is
`bantamkit/_generated/skillinstallcore.py`, compiled from `runtime-ts/src/skillinstallcore.ts` by
`tools/ts2py` (`docs/porting.md`, *Generated modules*; do not edit it, regenerate it); the
TypeScript is the documentation. This module is the SHIM: it keeps the Python surface the
hand-written module had, converted at every crossing (paths taken as `str` or `os.PathLike`,
`install_root` a `(level, Path)` tuple, `Installed` a dataclass, `_live_text` a `(Path, bytes)`
tuple, pairs as tuples, the generated refusals raised as this module's `InstallError` and
`skillfile.SkillFileError`). `improve_step` stays here, hand-written, with the helpers only it
reads: in Node it is `runtime-ts/src/skillinstall.ts`, NOT compiled, because it awaits the tune's
drafter (`skilldraft.improve`), as `skilldraft.ts` keeps its awaited half (J94-7).

A draft that passed the gate (`skilldraft.gate`) becomes a skill directory here, in the
Agent Skills shape `skillfile` writes:

    <root>/<name>/SKILL.md                 the draft, stamped (below)
    <root>/<name>/references/evidence.md   every piece of work the skill was learned from

`<root>` is `<project top>/.bantamkit/skills` for a project-level cluster (X3/X7) and
`~/.bantamkit/skills` for a user-level one; a caller may override the level.

THE STAMP. `bantamkit-generated-by: bantamkit` (#205's audit reads it), `bantamkit-evidence`
(the cluster's evidence ids joined by `,`), `bantamkit-keywords` (its keywords, at most
`KEYWORDS_MAX`, joined by `,`; the `[skill]` layer reads them, R9), `bantamkit-version: "1"`,
`bantamkit-cluster`, and last `bantamkit-sha256` (R8). `skillfile.stamp` re-renders the file,
so every installed SKILL.md is in the one X9 shape both runtimes write byte for byte.

EVIDENCE (`evidence_markdown`) is built from named fields of the proposals record only, so X4
holds by construction: ids, the time, the result, the signal names, the tools, the paths, the
commit subjects (in full: the Q8 ruling) and the user's prompt. A prompt, and the prompt a
`corrected in the next turn:` note quotes, is cut to `EVIDENCE_PROJECT_CHARS` code points in a
PROJECT-level skill (its directory may be committed to a public repo, Q8) and to
`EVIDENCE_USER_CHARS` in a user-level one.

THE AUTO RULE (`auto_step`). At most one install per run, and only when ALL hold:
`BANTAMKIT_SKILL_AUTO` is `on` (or `1`, `true`, `yes`, any case, trimmed: it is OFF by default
in 0.37.0, and any other value, unset or empty included, leaves it off); the cluster has twice the
X1 repeats (`auto_eligible` and `successes >= auto_bar`); its stored draft passed the gate;
fewer than `AUTO_PER_DAY` automatic installs on `now`'s UTC date; fewer than `AUTO_LIVE_MAX`
live automatic installs. Candidates are tried best first (most successes, then the oldest
first piece of work, then id); one the installer refuses is marked `failed` and the next is
tried. A rejected, installed or failed cluster is never a candidate.

PROBATION (`probation_step`, automatic installs only: R13). A live automatic install whose
`probation_until` (install time + `PROBATION_DAYS`) has come with no use since it was installed
is removed when its SKILL.md still matches its hash (a backup of the directory is taken first,
so `undo` brings it back byte for byte), and is proposed for removal (never deleted) when it
does not. A skill with any use leaves probation.

EVERY WRITE is temp-then-rename (`skillfile`). An install takes an "absent" backup first, so
`undo` right after it removes the skill; if the directory write or the state write fails,
nothing is left: no directory, no state entry, no backup.

`runtime-ts/src/skillinstall.ts` is the port; `tools/conformance/suites/skill-install.mjs`
compares the two.
"""

from __future__ import annotations

import hashlib
import os
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit import skillfile as _sf
from bantamkit._generated import skillinstallcore as _g
from bantamkit._generated._ts2py_runtime import _JsMap, _JsTypeError
from bantamkit.skillfile import (
    SkillFileError,
    parse_skill,
    read_state,
    update_state,
)
from bantamkit.storage.retention import parse_now

AUTO_ENV = _g.AUTO_ENV
#: #301: the switch for firing a skill in recall on a trigger phrase (`memory.skills`), and the
#: SKILL.md metadata key holding the cluster's trigger phrases, `|`-joined.
TRIGGERS_ENV = _g.TRIGGERS_ENV
TRIGGERS_KEY = _g.TRIGGERS_KEY
AUTO_SAID_ON = _g.AUTO_SAID_ON
AUTO_SAID_OFF = _g.AUTO_SAID_OFF
AUTO_PER_DAY = _g.AUTO_PER_DAY
AUTO_LIVE_MAX = _g.AUTO_LIVE_MAX
PROBATION_DAYS = _g.PROBATION_DAYS
DAY_MS = _g.DAY_MS
KEYWORDS_MAX = _g.KEYWORDS_MAX
#: Q8 (user ruling 2026-10-27): a project-level evidence file keeps the first 80 code points
#: of each prompt; a user-level one keeps up to the miner's `EVIDENCE_PROMPT_CHARS`.
EVIDENCE_PROJECT_CHARS = _g.EVIDENCE_PROJECT_CHARS
EVIDENCE_USER_CHARS = _g.EVIDENCE_USER_CHARS
EVIDENCE_FILE = _g.EVIDENCE_FILE
GENERATED_BY = _g.GENERATED_BY
LEVEL_PROJECT = _g.LEVEL_PROJECT
LEVEL_USER = _g.LEVEL_USER
#: The statuses an automatic install may take a cluster from.
AUTO_FROM = tuple(_g.AUTO_FROM)
#: How many automatic-install dates the state keeps (the per-day cap reads only today's).
AUTO_DATES_KEEP = _g.AUTO_DATES_KEEP
CORRECTED = _g.CORRECTED

JUDGE_USES = _g.JUDGE_USES
VERDICT_KEPT = _g.VERDICT_KEPT
VERDICT_ROLLED_BACK = _g.VERDICT_ROLLED_BACK
HISTORY_DIR = _g.HISTORY_DIR
VERSION_KINDS = tuple(_g.VERSION_KINDS)

TUNE_MIN_INJECTS = _g.TUNE_MIN_INJECTS
FALSE_FIRE_TUNE = tuple(_g.FALSE_FIRE_TUNE)
MISS_TUNE = _g.MISS_TUNE
PITFALL_CHARS = _g.PITFALL_CHARS
TOGETHER_SESSIONS = _g.TOGETHER_SESSIONS
TOGETHER_SHARE = tuple(_g.TOGETHER_SHARE)
#: The needs-user item kinds `entry.proposal` may hold.
ITEM_KINDS = tuple(_g.ITEM_KINDS)
PITFALLS = _g.PITFALLS
STEPS = _g.STEPS

# The hand-written `improve_step` below reads these two patterns.
_LONE_SURROGATE = re.compile("[\ud800-\udfff]")
_TURN_ID = re.compile(r"s([\s\S]{1,8})#([0-9]{1,15})")


class InstallError(SkillFileError):
    """The installer refuses; the message is the sentence."""


@dataclass(frozen=True)
class Installed:
    name: str
    level: str
    path: str
    event: str
    entry: dict[str, Any] = field(default_factory=dict)


def _raise_python(e: BaseException) -> None:
    """A generated refusal as the Python surface's: `InstallError`, `skillpromote.PromoteError`,
    then `skillfile`'s own conversion (`SkillFileError`, a JS `TypeError` as a plain one)."""
    from bantamkit import skillpromote as _sp

    if isinstance(e, _g.InstallError):
        raise InstallError(str(e)) from None
    if isinstance(e, _sp._g.PromoteError):
        raise _sp.PromoteError(str(e)) from None
    _sf._raise_python(e)


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except (_sf._g.SkillFileError, _JsTypeError) as e:
        _raise_python(e)
        raise


def _path(p: Any) -> Any:
    return p if p is None or type(p) is str else os.fspath(p)


def _record(m: Any) -> Any:
    """A mapping handed over as the plain dict the generated module reads as an object; anything
    else (None, a list, a scalar) as it is, which the generated module answers as Node does."""
    return dict(m) if isinstance(m, Mapping) and type(m) is not dict else m


def auto_enabled() -> bool:
    """True only when `BANTAMKIT_SKILL_AUTO` is `on` (or `1`, `true`, `yes`), any case, trimmed.
    OFF by default: it gates the automatic installs, their daily draft and `improve_step`'s
    automatic edits, never the judge or its rollback."""
    return _g.auto_enabled()


def _int(v: Any) -> int | None:
    return _g.int_(v)


def _iso(ms: int) -> str:
    return _call(_g.iso, ms)


def _ms(now: str) -> int:
    return _call(_g.ms_of, now)


def evidence_ids(cluster: Mapping[str, Any]) -> list[str]:
    return list(_g.evidence_ids(_record(cluster)))


def evidence_markdown(cluster: Mapping[str, Any], name: str, level: str) -> str:
    return _call(_g.evidence_markdown, _record(cluster), name, level)


def install_root(
    cluster: Mapping[str, Any], level_override: str | None, home: str | Path
) -> tuple[str, Path]:
    """`(level, root)` for a cluster: the override, else its own level (a project one with no
    top falls back to user)."""
    level, root = _call(_g.install_root, _record(cluster), level_override, _path(home))
    return level, Path(root)


def skill_text(cluster: Mapping[str, Any], text: str) -> str:
    return _call(_g.skill_text, _record(cluster), text)


def _remove_dir(target: Path) -> None:
    _call(_g.remove_dir, _path(target))


def install(
    cluster: dict[str, Any],
    text: str,
    level_override: str | None,
    home: str | Path,
    now: str,
    auto: bool,
) -> Installed:
    got = _call(_g.install, _record(cluster), text, level_override, _path(home), now, auto)
    return Installed(got["name"], got["level"], got["path"], got["event"], got["entry"])


def draft_entry(drafter: str | None, text: str | None, now: str) -> dict[str, Any] | None:
    return _g.draft_entry(drafter, text, now)


def _draft_text(rec: Mapping[str, Any]) -> str | None:
    return _g.draft_text(_record(rec))


def _first_ts(rec: Mapping[str, Any]) -> str:
    return _g.first_ts(_record(rec))


def live_auto(state: Mapping[str, Any]) -> list[str]:
    return list(_g.live_auto(_record(state)))


def auto_step(
    proposals: dict[str, Any], state: dict[str, Any], home: str | Path, now: str
) -> list[str]:
    return list(_call(_g.auto_step, proposals, state, _path(home), now))


def probation_step(
    state: dict[str, Any], uses: Mapping[str, int], home: str | Path, now: str
) -> list[str]:
    return list(_call(_g.probation_step, state, _record(uses), _path(home), now))


def undo(name: str, home: str | Path) -> str:
    return _call(_g.undo, name, _path(home))


def _live_text(entry: Mapping[str, Any]) -> tuple[Path, bytes] | None:
    got = _g.live_text(_record(entry))
    return None if got is None else (Path(got[0]), bytes(got[1]))


def edited_by_hand(entry: Mapping[str, Any]) -> bool | None:
    return _g.edited_by_hand(_record(entry))


def stats_step(
    state: dict[str, Any], sources: Mapping[str, Any], home: str | Path, now: str
) -> None:
    _call(_g.stats_step, state, _record(sources), _path(home), now)


def new_version(
    name: str, text: str, home: str | Path, now: str, kind: str, base: str | None = None
) -> str:
    return _call(_g.new_version, name, text, _path(home), now, kind, base)


def triggers_step(
    state: dict[str, Any], doc: Mapping[str, Any], home: str | Path, now: str
) -> list[str]:
    return list(_call(_g.triggers_step, state, _record(doc), _path(home), now))


def _tally(v: Mapping[str, Any], k: str) -> int:
    return _g.tally(_record(v), k)


def judge_step(state: dict[str, Any], home: str | Path, now: str) -> list[str]:
    return list(_call(_g.judge_step, state, _path(home), now))


def pitfall_line(evidence_id: str, failure: str) -> str:
    """`- [<id>] <note>`: the correcting prompt's first line (or the failure's), cut."""
    return _g.pitfall_line(evidence_id, failure)


def append_to_section(body: str, heading: str, lines: list[str]) -> str:
    return _g.append_to_section(body, heading, list(lines))


def next_step_number(body: str) -> int:
    return _g.next_step_number(body)


def skill_diff(old: str, new: str) -> str:
    return _g.skill_diff(old, new)


def _csv(v: Any) -> list[str]:
    return list(_g.csv(v))


def apply_text(
    name: str,
    text: str,
    home: str | Path,
    cwd: str | None,
    now: str,
    b: Mapping[str, Any],
    auto: bool = True,
) -> tuple[str | None, list[str]]:
    event, reasons = _call(
        _g.apply_text, name, text, _path(home), _path(cwd), now, _record(b), auto
    )
    return event, list(reasons)


def split_halves(
    entry: Mapping[str, Any], doc: Mapping[str, Any] | None
) -> list[tuple[str, int, int]]:
    return [(r[0], r[1], r[2]) for r in _g.split_halves(_record(entry), _record(doc))]


def split_offers(
    skills: Mapping[str, Any],
    doc: Mapping[str, Any] | None,
    marks: Mapping[str, Any],
    merges: Mapping[str, str],
) -> dict[str, tuple[list[str], int]]:
    got = _g.split_offers(
        _record(skills),
        _record(doc),
        _JsMap([[k, list(v)] for k, v in marks.items()]),
        _JsMap([[k, v] for k, v in merges.items()]),
    )
    return {k: (list(v[0]), v[1]) for k, v in got}


# ------------------------------------------------------------ improve_step (hand-written)
# Node keeps it in `runtime-ts/src/skillinstall.ts`, uncompiled (it awaits the tune's drafter);
# here it is the walk it was, over the shim's names and the helpers below, which only it reads.


def _clean(s: str) -> str:
    return _LONE_SURROGATE.sub("�", s)


def _strs(v: Any) -> list[str]:
    return [_clean(x) for x in v if isinstance(x, str)] if isinstance(v, list) else []


def _ts(v: Any) -> int | None:
    try:
        return parse_now(v)
    except ValueError:
        return None


def _rows(sources: Mapping[str, Any], key: str) -> list[dict[str, Any]]:
    v = sources.get(key) if isinstance(sources, Mapping) else None
    return [r for r in v if isinstance(r, dict)] if isinstance(v, list) else []


def _units(sources: Mapping[str, Any]) -> dict[str, tuple[int, int, Any, str, Any, list[str]]]:
    """#266: per `agent_id` claimed by exactly ONE unit, that unit as a turn:
    `(ts ms, 0, ok, id, failure, [])`. An id two units claim is nobody's, never guessed."""
    seen: dict[str, int] = {}
    out: dict[str, tuple[int, int, Any, str, Any, list[str]]] = {}
    for u in _rows(sources, "units"):
        agent, uid, at = u.get("agent_id"), u.get("id"), _ts(u.get("ts"))
        if not isinstance(agent, str) or not agent or not isinstance(uid, str) or at is None:
            continue
        seen[agent] = seen.get(agent, 0) + 1
        out[agent] = (at, 0, u.get("ok"), uid, u.get("failure"), [])
    return {a: t for a, t in out.items() if seen[a] == 1}


def _agent(u: Mapping[str, Any]) -> str | None:
    a = u.get("agent_id")
    return a if isinstance(a, str) and a else None


def _with(text: str, body: str | None, metadata: Mapping[str, str]) -> str:
    from bantamkit.skillfile import SkillDoc, render

    doc = parse_skill(text)
    return render(
        SkillDoc(
            doc.name,
            doc.description,
            {**doc.metadata, **metadata},
            doc.body if body is None else body,
        )
    )


def _with_step(text: str, tid: str, step: str) -> str:
    """`text` with `step` added as the next numbered line of `## Steps`, `tid` in its evidence."""
    doc = parse_skill(text)
    line = f"{next_step_number(doc.body)}. {step}"
    ids = _csv(doc.metadata.get("bantamkit-evidence"))
    if tid not in ids:
        ids.append(tid)
    body = append_to_section(doc.body, STEPS, [line])
    return _with(text, body, {"bantamkit-evidence": ",".join(ids)})


def _proposal(kind: str, raw: bytes, old: str, text: str, now: str) -> dict[str, Any]:
    return {
        "at": now,
        "base": hashlib.sha256(raw).hexdigest(),
        "diff": skill_diff(old, text),
        "kind": kind,
        "status": "pending",
        "text": text,
    }


def _steps_gate(
    text: str,
    target: str | Path,
    rec: Mapping[str, Any] | None,
    b: Mapping[str, Any],
    home: str | Path,
    cwd: str | None,
    now: str,
) -> bool:
    """A `## Steps` proposal passes the drafter's `gate` (`own` = the skill) like every other
    edit, against the bundle of the ids the proposed text cites; a failure is logged."""
    from bantamkit.skilldraft import DraftOutcome, drafts_log, gate, improve_bundle
    from bantamkit.storage.logsegment import LogSegment

    try:
        ids = _csv(parse_skill(text).metadata.get("bantamkit-evidence"))
    except SkillFileError:
        ids = []
    g = gate(text, improve_bundle(rec, b["cluster"], ids), home, cwd, own=target)
    if not g.ok:
        LogSegment(drafts_log(home)).append(
            DraftOutcome(None, False, None, g.reasons, []).log_line(now, b["cluster"])
        )
    return g.ok


def _slot_free(e: Mapping[str, Any]) -> bool:
    p = e.get("proposal")
    return not (isinstance(p, dict) and p.get("status") == "pending")


def _session_turns(
    sources: Mapping[str, Any],
) -> dict[str, list[tuple[int, int, Any, str, Any, list[str]]]]:
    """Per session prefix: `(ts ms, ordinal, ok, id, failure, tools)` of each turn, sorted."""
    out: dict[str, list[tuple[int, int, Any, str, Any, list[str]]]] = {}
    for t in _rows(sources, "turns"):
        m = _TURN_ID.fullmatch(t["id"]) if isinstance(t.get("id"), str) else None
        at = _ts(t.get("ts"))
        if m is None or at is None:
            continue
        out.setdefault(m.group(1), []).append(
            (at, int(m.group(2)), t.get("ok"), t["id"], t.get("failure"), _strs(t.get("tools")))
        )
    for v in out.values():
        v.sort(key=lambda r: (r[0], r[1]))
    return out


def improve_step(
    state: dict[str, Any],
    sources: Mapping[str, Any],
    doc: Mapping[str, Any] | None,
    home: str | Path,
    cwd: str | None,
    now: str,
    chain: list[Any],
) -> list[str]:
    """The X10 signals for every live skill (see above); the events. `chain` holds the drafters
    that may answer in this process (the daily child: the endpoint, when configured). `state`
    is read for the decisions and replaced in place by the state written."""
    from bantamkit.memory.retrieval import tokenize_v2
    from bantamkit.skilldraft import TUNE_KINDS, TUNE_NARROW, TUNE_WIDEN, improve, improve_bundle
    from bantamkit.skillmine import STEP_SHARE, ngrams

    now_ms = _ms(now)
    auto = auto_enabled()
    skills = state.get("skills") if isinstance(state.get("skills"), dict) else {}
    records: dict[str, dict[str, Any]] = {}
    clusters = doc.get("clusters") if isinstance(doc, Mapping) else None
    for r in clusters if isinstance(clusters, list) else []:
        if isinstance(r, dict) and isinstance(r.get("id"), str):
            records.setdefault(r["id"], r)
    uses = [
        (u["fact"], u["session"], at, _agent(u))
        for u in _rows(sources, "uses")
        if isinstance(u.get("fact"), str)
        and isinstance(u.get("session"), str)
        and u["session"]
        and (at := _ts(u.get("ts"))) is not None
        and at <= now_ms
    ]
    units = _units(sources)
    unit_agents = {t[3]: a for a, t in units.items()}
    injects = [
        ({n for n in i["names"] if isinstance(n, str)}, i["session"], at)
        for i in _rows(sources, "injects")
        if isinstance(i.get("names"), list)
        and isinstance(i.get("session"), str)
        and i["session"]
        and (at := _ts(i.get("ts"))) is not None
        and at <= now_ms
    ]
    turns = _session_turns(sources)
    events: list[str] = []
    marks: dict[str, tuple[int, int, list[str], dict[str, Any] | None, dict[str, Any] | None]] = {}
    for name in sorted(skills):
        e = skills[name]
        n = _int(e.get("version")) if isinstance(e, dict) else None
        live = _live_text(e) if n is not None and n >= 1 else None
        if live is None:
            continue
        target, raw = live
        try:
            text = raw.decode("utf-8")
            sdoc = parse_skill(text)
        except (UnicodeDecodeError, SkillFileError):
            continue
        versions = e.get("versions") if isinstance(e.get("versions"), dict) else {}
        v = versions.get(str(n)) if isinstance(versions.get(str(n)), dict) else {}
        mark = _ts(e.get("improved_to"))
        start = _ts(v.get("at")) if isinstance(v.get("at"), str) else _ts(e.get("at"))
        if mark is None and start is None:
            continue

        def inside(at: int, mark: int | None = mark, start: int | None = start) -> bool:
            return at > mark if mark is not None else at >= start  # type: ignore[operator]

        rec = records.get(e["cluster"]) if isinstance(e.get("cluster"), str) else None
        seen = {s[:8] for f, s, _, _ in uses if f == name}
        seen |= {s[:8] for names, s, _ in injects if name in names}
        seen_agents = {a for f, _, _, a in uses if f == name and a is not None}
        missed: list[dict[str, Any]] = []
        for ev in (rec.get("evidence") or []) if rec is not None else []:
            if not isinstance(ev, dict) or not isinstance(ev.get("id"), str):
                continue
            at = _ts(ev.get("ts"))
            if at is None or at > now_ms or not inside(at):
                continue
            # #266: a unit that named its subagent was missed when no use came from it
            if ev["id"] in unit_agents:
                if unit_agents[ev["id"]] not in seen_agents:
                    missed.append(ev)
                continue
            m = _TURN_ID.fullmatch(ev["id"])
            if m is None or m.group(1) in seen:
                continue
            missed.append(ev)
        misses = _tally(v, "misses") + len(missed)
        tried = set(_strs(v.get("tried")))
        inj, ff = _tally(v, "injects"), _tally(v, "false_fires")
        tunes = []
        if inj >= TUNE_MIN_INJECTS and ff * FALSE_FIRE_TUNE[1] > inj * FALSE_FIRE_TUNE[0]:
            tunes.append(TUNE_NARROW)
        if misses >= MISS_TUNE:
            tunes.append(TUNE_WIDEN)
        tunes = [t for t in tunes if t not in tried]
        pits: list[tuple[str, str]] = []
        steps_from: tuple[int, str, str] | None = None
        recurring = set(_strs(rec.get("steps"))) if rec is not None else set()
        done: set[str] = set()
        for _f, s, at, a in sorted(
            (u for u in uses if u[0] == name and inside(u[2])), key=lambda u: (u[2], u[1])
        ):
            turn = units.get(a) if a is not None else None  # #266: the unit, when it is one
            if turn is None:
                for t in turns.get(s[:8], []):
                    if t[0] <= at:
                        turn = t
            if turn is None or turn[3] in done:
                continue
            done.add(turn[3])
            tid = turn[3]
            if turn[2] is False and isinstance(turn[4], str) and turn[4]:
                if f"[{tid}]" not in text:
                    pits.append((tid, turn[4]))
                    if steps_from is None:
                        note = pitfall_line(tid, turn[4]).split("] ", 1)[1]
                        steps_from = (
                            turn[0],
                            tid,
                            f"Before you finish, check for what [{tid}] was corrected for: {note}",
                        )
            elif turn[2] is True and recurring:
                grams = ngrams(turn[5])
                num, den = STEP_SHARE
                if grams and len(grams & recurring) * den < len(grams) * num and steps_from is None:
                    steps_from = (turn[0], tid, f"It also worked as {' > '.join(turn[5])} [{tid}].")
        kw = _csv(sdoc.metadata.get("bantamkit-keywords"))
        new_kw = list(kw)
        if TUNE_WIDEN in tunes and rec is not None:
            words = {
                t
                for ev in missed
                if isinstance(ev.get("prompt"), str)
                for t in tokenize_v2(ev["prompt"])
            }
            for k in _strs(rec.get("keywords")):
                if len(new_kw) >= KEYWORDS_MAX:
                    break
                if k in words and k not in new_kw and "," not in k:
                    new_kw.append(k)
        ids = _csv(sdoc.metadata.get("bantamkit-evidence"))
        new_ids = ids + [i for i, _ in pits if i not in ids]
        b = improve_bundle(
            rec, e.get("cluster") if isinstance(e.get("cluster"), str) else "", new_ids
        )
        changed = new_kw != kw or bool(pits)
        det = text
        if changed:
            body = (
                append_to_section(sdoc.body, PITFALLS, [pitfall_line(i, f) for i, f in pits])
                if pits
                else None
            )
            det = _with(
                text,
                body,
                {"bantamkit-evidence": ",".join(new_ids), "bantamkit-keywords": ",".join(new_kw)},
            )
        final = det if changed else None
        wait: list[str] = []
        if tunes:
            counts = {"false_fires": ff, "injects": inj, "misses": misses}
            out = improve(tunes, det, b, counts, chain, home, cwd, now, target) if chain else None
            if out is None or out.drafter is None:
                wait = [k for k in TUNE_KINDS if k in tunes]
            elif out.ok and out.text is not None:
                final = out.text
        if final is not None:
            drafted = final is not det
            folded = False
            gb, unfolded = b, (final, det)
            if not auto and steps_from is not None:
                # automatic edits off: this change becomes the skill's ONE proposal, so the
                # steps line rides in it rather than being dropped for want of a free slot
                try:
                    final_s = _with_step(final, steps_from[1], steps_from[2])
                    det_s = _with_step(det, steps_from[1], steps_from[2]) if drafted else final_s
                except (UnicodeDecodeError, SkillFileError):
                    pass
                else:
                    final, det, folded = final_s, det_s, True
                    # the step cites its turn, which joins the evidence it is gated against
                    gb = improve_bundle(rec, b["cluster"], [*new_ids, steps_from[1]])
            event, _ = apply_text(name, final, home, cwd, now, gb, auto)
            if event is None and drafted and changed:
                event, _ = apply_text(name, det, home, cwd, now, gb, auto)
            if event is None and folded:
                # the step failed the gate with the change: the change goes on alone, the
                # step is gated again as its own proposal below
                folded = False
                event, _ = apply_text(name, unfolded[0], home, cwd, now, b, auto)
                if event is None and drafted and changed:
                    event, _ = apply_text(name, unfolded[1], home, cwd, now, b, auto)
            if event is not None:
                events.append(event)
                if folded:
                    steps_from = None
        if wait:
            old = e.get("tune") if isinstance(e.get("tune"), dict) else {}
            kinds = [k for k in TUNE_KINDS if k in wait or k in _strs(old.get("kinds"))]
            if kinds != [k for k in TUNE_KINDS if k in _strs(old.get("kinds"))]:
                events.append(f"waiting on a drafter to tune {name}")
            tune = {"at": old["at"] if isinstance(old.get("at"), str) else now, "kinds": kinds}
        else:
            tune = None
        prop = None
        if steps_from is not None:
            fresh = read_state(home)["skills"].get(name)
            now_live = _live_text(fresh) if isinstance(fresh, dict) else None
            if now_live is not None and _slot_free(fresh):  # type: ignore[arg-type]
                try:
                    cur = now_live[1].decode("utf-8")
                    ptext = _with_step(cur, steps_from[1], steps_from[2])
                except (UnicodeDecodeError, SkillFileError):
                    ptext = None
                if ptext is not None and _steps_gate(ptext, now_live[0], rec, b, home, cwd, now):
                    prop = _proposal("steps", now_live[1], cur, ptext, now)
                    events.append(f"proposed a change to {name}")
        marks[name] = (n, misses, sorted(tried | set(tunes)), tune, prop)

    # two skills that fire together: a proposed merge, on the first name
    fired: dict[str, set[str]] = {}
    for names, s, _ in injects:
        for nm in names:
            if nm in skills:
                fired.setdefault(nm, set()).add(s)
    merges: dict[str, str] = {}
    num, den = TOGETHER_SHARE
    for a in sorted(fired):
        for b2 in sorted(fired):
            if b2 <= a or a in merges:
                continue
            co = len(fired[a] & fired[b2])
            if (
                co < TOGETHER_SESSIONS
                or co * den < len(fired[a]) * num
                or co * den < len(fired[b2]) * num
            ):
                continue
            ea = skills.get(a)
            if (
                not isinstance(ea, dict)
                or not _slot_free(ea)
                or (marks.get(a) and marks[a][4] is not None)
            ):
                continue
            pa = ea.get("proposal")
            if isinstance(pa, dict) and pa.get("kind") == "merge" and pa.get("with") == b2:
                continue
            merges[a] = b2
    splits = split_offers(skills, doc, marks, merges)
    if not marks and not merges and not splits:
        return events
    # a merge or split is reported only once it is stored: the slot may have been taken in
    # this run (an `improve` proposal from `apply_text`) after the snapshot it was offered on
    stored: set[tuple[str, str]] = set()

    def change(fresh: dict[str, Any]) -> None:
        for name, (n, misses, tried, tune, prop) in marks.items():
            e = fresh["skills"].get(name)
            if not isinstance(e, dict):
                continue
            e["improved_to"] = now
            if not isinstance(e.get("versions"), dict):
                e["versions"] = {}
            v = e["versions"].get(str(n))
            if not isinstance(v, dict):
                v = e["versions"][str(n)] = {}
            if misses:
                v["misses"] = misses
            if tried:
                v["tried"] = tried
            if tune is not None:
                e["tune"] = tune
            if prop is not None and _slot_free(e):
                e["proposal"] = prop
        for a, b2 in merges.items():
            e = fresh["skills"].get(a)
            if isinstance(e, dict) and _slot_free(e):
                e["proposal"] = {"at": now, "kind": "merge", "status": "pending", "with": b2}
                stored.add(("merge", a))
        for name, (into, total) in splits.items():
            e = fresh["skills"].get(name)
            if isinstance(e, dict) and _slot_free(e):
                e["proposal"] = {
                    "at": now,
                    "into": into,
                    "kind": "split",
                    "status": "pending",
                    "successes": total,
                }
                stored.add(("split", name))

    written = update_state(home, change)
    events.extend(
        f"proposed merging {a} with {b2}" for a, b2 in merges.items() if ("merge", a) in stored
    )
    events.extend(f"proposed splitting {n}" for n in sorted(splits) if ("split", n) in stored)
    state.clear()
    state.update(written)
    return events
