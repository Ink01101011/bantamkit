"""The skill drafter (#206 Task 6): bundle, prompt, gate, and the X5 chain.

**Generated, not hand-written (#316 G6, J94-7).** Every rule but the walk is
`bantamkit/_generated/skilldraftcore.py`, compiled from `runtime-ts/src/skilldraftcore.ts` by
`tools/ts2py` (`docs/porting.md`, *Generated modules*; do not edit it, regenerate it); the
TypeScript is the documentation. This module is the SHIM: it keeps the Python surface the
hand-written module had, converted at every crossing:

- `bundle` answers the dict it did (the generated function's own); `prompt` and
  `improve_prompt` answer `(system, user)` tuples, `evidence_ids` a `set`, `TUNE_KINDS` a tuple;
- `gate` answers the `GateResult` dataclass with the `skillfile.SkillDoc` it parsed;
  `splice_description` raises `skillfile.SkillFileError`;
- paths are taken as `str` or `os.PathLike`; `drafts_log` answers a `Path`.

The drafters and the two walks (`draft`, `improve`) stay here, synchronous: in Node they are
`runtime-ts/src/skilldraft.ts`, NOT compiled, because a drafter's `ask` awaits the MCP client or
`client.ts` (the G4 retention child's split, `tools/ts2py/RULES.md`, J94-7). Each walk is the
Node walk statement for statement over the generated pieces, `client` reached only through
`EndpointDrafter.ask`, as before.

THE BUNDLE is built from the proposals record alone, so X4 holds by construction: the bundle
copies only named fields of it (ids, the user's prompt cut to `EVIDENCE_PROMPT_CHARS` code
points, tool names, paths, the signal booleans, the pitfall notes).

THE GATE lists every reason, in a fixed order: `skillfile.parse_skill`'s refusal (then nothing
else), or every `skillfile.validate` sentence; `a skill named <repr> already exists at <path>`
per skills root that holds the name; `trigger phrase <repr> is shared with <skill>` through
#205's `audit_roots(check="phrase")` over a temp root (`os.tmpdir()` as Node reads it, made with
`mkdtempSync`: an unwritable TMPDIR raises, as on Node); per `## Steps` item, `step <n> cites no
evidence id` or `step <n> cites <id>, which is not in the evidence`.

THE X5 CHAIN walks its drafters in order. A drafter that cannot be reached is listed in
`unreachable` and passed over. The FIRST drafter that answers ends the walk, pass or fail (plan
reading R11). The host agent never drafts: it ends the walk with the instructions, the bundle and
the target root. Every walk is one line in `<home>/.bantamkit/skill-drafts.jsonl`: never the
draft text, never the bundle.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit import skillfile as _sf
from bantamkit._generated import skilldraftcore as _g
from bantamkit._generated._ts2py_runtime import _JsTypeError
from bantamkit.skillfile import SkillDoc, SkillFileError  # noqa: F401 - the surface it had
from bantamkit.storage.logsegment import LogSegment

EVIDENCE_PROMPT_CHARS = _g.EVIDENCE_PROMPT_CHARS
DRAFTS_LOG = _g.DRAFTS_LOG
LLM_URL_ENV = _g.LLM_URL_ENV
LLM_MODEL_ENV = _g.LLM_MODEL_ENV
DRAFTER_SAMPLING = _g.DRAFTER_SAMPLING
DRAFTER_HOST = _g.DRAFTER_HOST
DRAFTER_ENDPOINT = _g.DRAFTER_ENDPOINT
#: The directory the draft is audited under: a leading hyphen is no valid skill name.
DRAFT_DIR = _g.DRAFT_DIR
_NO_USAGE_MS = _g._NO_USAGE_MS
DRAFT_SYSTEM = _g.DRAFT_SYSTEM
DRAFT_INSTRUCTIONS = _g.DRAFT_INSTRUCTIONS

TUNE_NARROW = _g.TUNE_NARROW
TUNE_WIDEN = _g.TUNE_WIDEN
TUNE_KINDS = tuple(_g.TUNE_KINDS)
IMPROVE_SYSTEM = _g.IMPROVE_SYSTEM
IMPROVE_NARROW = _g.IMPROVE_NARROW
IMPROVE_WIDEN = _g.IMPROVE_WIDEN
IMPROVE_TAIL = _g.IMPROVE_TAIL


def _path(p: Any) -> Any:
    """A path argument as the generated module takes it: a `str` (an `os.PathLike` converted)."""
    return p if p is None or type(p) is str else os.fspath(p)


def _record(m: Any) -> Any:
    """A mapping handed over as the plain dict the generated module reads as an object."""
    return m if m is None or type(m) is dict else dict(m)


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    """`fn(*args)`, the generated skill file's refusal raised as `skillfile.SkillFileError` and a
    JS `TypeError` as a plain one (`skillfile`'s own conversion)."""
    try:
        return fn(*args)
    except (_sf._g.SkillFileError, _JsTypeError) as e:
        _sf._raise_python(e)
        raise


# --------------------------------------------------------------------------------- bundle


def bundle(cluster: Mapping[str, Any]) -> dict[str, Any]:
    """The evidence bundle for one proposals record, built from named fields only (X4)."""
    return _g.bundle(_record(cluster))


def bundle_json(b: Mapping[str, Any]) -> str:
    return _g.bundle_json(_record(b))


def prompt(b: Mapping[str, Any]) -> tuple[str, str]:
    """`(system, user)`: the exact two messages every drafter that drafts is sent."""
    system, user = _g.prompt(_record(b))
    return system, user


def evidence_ids(b: Mapping[str, Any]) -> set[str]:
    return set(_g.evidence_ids(_record(b))._items.values())


def unfence(answer: str) -> str:
    """The answer with surrounding blank space cut, and one code fence around it all removed."""
    return _g.unfence(answer)


# ----------------------------------------------------------------------------------- gate


@dataclass(frozen=True)
class GateResult:
    ok: bool
    reasons: list[str]
    doc: SkillDoc | None


def gate(
    text: str,
    b: Mapping[str, Any],
    home: str | Path,
    cwd: str | None,
    own: str | Path | None = None,
) -> GateResult:
    """Every reason `text` may not be kept, in the fixed order; `ok` when there is none.

    `own` is the directory of the installed skill `text` would become a new version of
    (Task 10a): that skill is not a collision with itself (nor is a link resolving to it), and
    its own trigger phrases, or a skill directory of its name, are not shared with it.
    """
    r = _call(_g.gate, text, _record(b), _path(home), _path(cwd), _path(own))
    doc = r["doc"]
    return GateResult(r["ok"], list(r["reasons"]), None if doc is None else _sf._doc_out(doc))


# ------------------------------------------------------------------------------- drafters


class Unreachable(Exception):
    """The drafter could not be asked, or gave no answer text."""


class SamplingDrafter:
    """MCP sampling, inside the server only. `send(system, user)` returns the answer text;
    `None` means the client did not declare the `sampling` capability."""

    label = DRAFTER_SAMPLING

    def __init__(self, send: Callable[[str, str], str] | None) -> None:
        self.send = send

    def ask(self, system: str, user: str) -> str:
        if self.send is None:
            raise Unreachable("the client did not declare sampling")
        answer = self.send(system, user)
        if not isinstance(answer, str):
            raise Unreachable("sampling gave no text")
        return answer


def endpoint_config() -> tuple[str, str] | None:
    """`(url, model)` when `BANTAMKIT_LLM_URL` and `BANTAMKIT_LLM_MODEL` are both set."""
    cfg = _g.endpoint_config()
    return None if cfg is None else (cfg[0], cfg[1])


class EndpointDrafter:
    """A configured OpenAI-compatible endpoint (`client.OpenAICompatible`)."""

    def __init__(
        self,
        url: str | None = None,
        model: str | None = None,
        *,
        max_retries: int = 3,
        transport: Any = None,
    ) -> None:
        if url is None or model is None:
            cfg = endpoint_config()
            url, model = cfg if cfg is not None else ("", "")
        self.url = url
        self.model = model
        self.max_retries = max_retries
        self.transport = transport

    @property
    def label(self) -> str:
        return f"{DRAFTER_ENDPOINT} {self.model}"

    def ask(self, system: str, user: str) -> str:
        from bantamkit.client import Message, OpenAICompatible

        if not self.url or not self.model:
            raise Unreachable("no endpoint is configured")
        with OpenAICompatible(
            self.url, self.model, max_retries=self.max_retries, transport=self.transport
        ) as c:
            messages = [Message(role="system", content=system), Message(role="user", content=user)]
            r = c.chat(messages)
        if not isinstance(r.message.content, str):
            raise Unreachable("the endpoint gave no text")
        return r.message.content


class HostAgentDrafter:
    """Never drafts. Ends the walk with what the host agent needs to draft it itself."""

    label = DRAFTER_HOST


def target_root(cluster: Mapping[str, Any], home: str | Path) -> str:
    """Where the skill goes (X3/X7): the project's `.bantamkit/skills` for a project-level
    cluster with a known top, else the user's."""
    return _g.target_root(_record(cluster), _path(home))


def default_chain(
    send: Callable[[str, str], str] | None = None, host_agent: bool = True
) -> list[Any]:
    """Sampling when the client declared it, the endpoint when configured, then the host agent."""
    chain: list[Any] = []
    if send is not None:
        chain.append(SamplingDrafter(send))
    if endpoint_config() is not None:
        chain.append(EndpointDrafter())
    if host_agent:
        chain.append(HostAgentDrafter())
    return chain


def active_drafter(sampling: bool) -> str:
    """`sampling` | `endpoint <model>` | `host agent`, for the status line."""
    return _g.active_drafter(sampling)


# ---------------------------------------------------------------------------------- draft


@dataclass(frozen=True)
class DraftOutcome:
    drafter: str | None
    ok: bool
    text: str | None
    reasons: list[str]
    unreachable: list[str]
    #: The host agent's hand-off: `{instructions, bundle, target}`. None for every other end.
    handoff: dict[str, Any] | None = field(default=None)

    def log_line(self, ts: str, cluster: str) -> dict[str, Any]:
        return _g.log_line(
            {
                "drafter": self.drafter,
                "ok": self.ok,
                "text": self.text,
                "reasons": list(self.reasons),
                "unreachable": list(self.unreachable),
                "handoff": self.handoff,
            },
            ts,
            cluster,
        )


def drafts_log(home: str | Path) -> Path:
    return Path(_g.drafts_log(_path(home)))


def draft(
    cluster: Mapping[str, Any],
    chain: Sequence[Any],
    home: str | Path,
    cwd: str | None,
    now: str,
    own: str | Path | None = None,
) -> DraftOutcome:
    """Walk `chain` for one proposals record; log the outcome; never write a skill. `own` is
    passed to the gate (#247: a split's halves are gated with the skill being split as `own`)."""
    b = bundle(cluster)
    system, user = prompt(b)
    unreachable: list[str] = []
    outcome: DraftOutcome | None = None
    for d in chain:
        if isinstance(d, HostAgentDrafter):
            handoff = {
                "bundle": b,
                "instructions": DRAFT_INSTRUCTIONS,
                "target": target_root(cluster, home),
            }
            outcome = DraftOutcome(d.label, False, None, [], unreachable, handoff)
            break
        try:
            answer = d.ask(system, user)
        except Exception:  # noqa: BLE001 - every failure to answer is "unreachable" (R11)
            unreachable.append(d.label)
            continue
        text = unfence(answer)
        g = gate(text, b, home, cwd, own=own)
        outcome = DraftOutcome(d.label, g.ok, text if g.ok else None, g.reasons, unreachable)
        break
    if outcome is None:
        outcome = DraftOutcome(None, False, None, [], unreachable)
    LogSegment(drafts_log(home)).append(outcome.log_line(now, b["cluster"]))
    return outcome


def prompt_sha256(b: Mapping[str, Any]) -> str:
    """SHA-256 of the UTF-8 system message, a NUL, and the user message: the per-side literal."""
    return _g.prompt_sha256(_record(b))


# ---------------------------------------------------------------- improvement (Task 10b)


def improve_bundle(
    cluster: Mapping[str, Any] | None, cluster_id: str, ids: Sequence[str]
) -> dict[str, Any]:
    """The bundle an improvement is gated and drafted against: the cluster's record when the
    proposals file still holds it, plus an empty entry for every id the skill already cites."""
    return _g.improve_bundle(_record(cluster), cluster_id, list(ids))


def improve_prompt(
    kinds: Sequence[str], skill_text: str, b: Mapping[str, Any], counts: Mapping[str, int]
) -> tuple[str, str]:
    """`(system, user)` for a description tune; `kinds` in `TUNE_KINDS` order."""
    system, user = _g.improve_prompt(list(kinds), skill_text, _record(b), _record(counts))
    return system, user


def splice_description(answer: str, skill_text: str) -> str:
    """`skill_text` with the description of `answer` (a SKILL.md); SkillFileError when the
    answer has none to take."""
    return _call(_g.splice_description, answer, skill_text)


def improve_check(
    answer: str, skill_text: str, b: Mapping[str, Any], home: str | Path, cwd: str | None, own: Any
) -> tuple[str | None, list[str]]:
    """`(spliced text, [])` when the answer's description, in the skill, passes the gate;
    `(None, reasons)` otherwise."""
    text, reasons = _call(
        _g.improve_check, answer, skill_text, _record(b), _path(home), _path(cwd), _path(own)
    )
    return text, list(reasons)


def improve(
    kinds: Sequence[str],
    skill_text: str,
    b: Mapping[str, Any],
    counts: Mapping[str, int],
    chain: Sequence[Any],
    home: str | Path,
    cwd: str | None,
    now: str,
    own: Any,
) -> DraftOutcome:
    """The X5 walk for a description tune (as `draft`): the first drafter that answers ends it,
    pass or fail; the host agent ends it with the prompt to answer. One drafts-log line."""
    system, user = improve_prompt(kinds, skill_text, b, counts)
    unreachable: list[str] = []
    outcome: DraftOutcome | None = None
    for d in chain:
        if isinstance(d, HostAgentDrafter):
            handoff = {"bundle": b, "instructions": user, "target": str(own)}
            outcome = DraftOutcome(d.label, False, None, [], unreachable, handoff)
            break
        try:
            answer = d.ask(system, user)
        except Exception:  # noqa: BLE001 - every failure to answer is "unreachable" (R11)
            unreachable.append(d.label)
            continue
        text, reasons = improve_check(answer, skill_text, b, home, cwd, own)
        outcome = DraftOutcome(d.label, text is not None, text, reasons, unreachable)
        break
    if outcome is None:
        outcome = DraftOutcome(None, False, None, [], unreachable)
    LogSegment(drafts_log(home)).append(outcome.log_line(now, b["cluster"]))
    return outcome
