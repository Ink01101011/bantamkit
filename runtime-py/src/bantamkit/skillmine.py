"""The experience miner (#206): pieces of work, their signature, clusters and proposals.

**Generated, not hand-written (#316 G6, J94-8).** Every rule but the daily walk is
`bantamkit/_generated/skillminecore.py`, compiled from `runtime-ts/src/skillminecore.ts` by
`tools/ts2py` (`docs/porting.md`, *Generated modules*; do not edit it, regenerate it); the
TypeScript is the documentation. This module is the SHIM: it keeps the Python surface the
hand-written module had, converted at every crossing (`Piece`, `Signature` and `Cluster` frozen
dataclasses with tuples and frozensets, phrases as tuples, `Counter` document frequencies,
`MinerCache` with `entries` / `bytes_read` / a `Path`, paths taken as `str` or `os.PathLike`
and answered as `Path`s, the generated refusal raised as this module's `ProposalsError`).
`daily` stays here, hand-written, as it was: in Node it is `runtime-ts/src/skillmine.ts`, NOT
compiled, because it awaits the drafter (`skilldraft.draft`) and `improve_step` (J94-7's split).

Task 4a of `docs/superpowers/plans/2026-10-27-skills-from-experience.md` — the shiftwork
source (R1, R2, R6, R7) and the signature every source shares; Task 5 — clustering, the X1
bars and the proposals file; Task 4b — the transcript source (below, "sessions").

A **piece of work** from shiftwork is one unit's LAST clock-out line in a job's ledger
(`<checkpoint>.log.jsonl`), live under `<root>/.shiftwork/` or archived by #204's Retention
into `.shiftwork/archive/<job>.json.gz` (`{relpath: text | {"base64": ...}}`). An
`uncommitted` event for the unit takes back the clock-out it follows (shiftwork #162). A
ledger line that is not JSON, not an object, or not a clock-out (it carries an `event`, or
lacks a string `ts` or a known `status`) is skipped.

- `ok` (R2): `done` is a success, `blocked` a failure, `dropped` and `in_progress` neither.
- `prompt`: the unit's title, then `\\n` and the brief file's text when the brief is
  readable and inside the root (an archived brief is read from the bundle first). X4 lists
  shiftwork briefs as the orchestrator's words, so they may enter a piece.
- `paths`: the repo-relative paths the brief names that exist as regular files under the
  root at mining time (`_named_paths`); `.git/` and `.shiftwork/` are never named.
- `failure`: the newest history-ring entry for a unit that is not `done` (`outcome`, then
  `\\n` and `notes` when present).
- `repo` (R7): the realpath of the root's COMMON git dir — a linked worktree's `commondir`
  is followed — so the worktrees of one repository share one key; `""` outside a repo.

The **signature** is `tokenize_label` keywords of the prompt (a term in more than half of the
source's pieces is dropped, then the `KEYWORDS_TOP` most frequent, ties in code-point
order), the tool-name n-grams for `NGRAM_SIZES`, and the touched paths. **Similarity** is a
weighted Jaccard over the three, each component whose union is empty left out of both sums,
answered as an exact reduced fraction `(num, den)`; `meets` compares on integers only, so the
two runtimes cannot disagree at the `SIM_MIN` boundary. `tokenize_label` is the miner's own
tokenizer (#289), not recall's `tokenize_v2`: recall's code-point bigrams split Thai vowels and
tone marks (`ทำต่อ` became `ทํ ํา าต ต่ ่อ`) and let filler words such as `แล้ว` and `ทำ` decide
the clusters. It groups a base character with its combining marks and following vowels
(`ะ า ำ ๅ` and Lao `ະ າ ຳ`, which are Lo, not marks) and a leading vowel with the character
after it, drops `LABEL_STOPWORDS`, and forms bigrams of those units; spaced-script
words are kept whole as `tokenize_v2` keeps them, minus English function words, one-code-point
words and ASCII-digit-only words (#299, `LABEL_STOPWORDS_EN`). A piece left with no keyword
joins no cluster (`similarity` is 0). `tokenize_v2` is unchanged, because
recall is measured on it.

**Clusters** (Task 5): leader clustering per source, the X1 bars on successful members only,
twice the bar for the installer, recurring steps, pitfalls from failed members, and the X3
level from the repo keys. `proposals` turns them into the `skill-proposals.json` document,
carrying identity, status and rejection memory from the previous document; only
`write_proposals` writes, temp-then-rename under the storage lock.

**Sessions** (Task 4b): a piece is one user turn of a Claude Code transcript — a prompt (R3:
a `type: "user"` record that is not `isMeta`, not `isCompactSummary`, carries no
`toolUseResult`, is not `isSidechain` and is not under `subagents/`; its string content or its
`text` blocks, with every `CUT_TAGS` span cut out) through the record before the next prompt,
holding at least one `tool_use`. X4 is held by construction: the only facts read from a tool
result are which call it answers and its `is_error` flag; the agent's tool names, the file
arguments of Read/Edit/Write and a Bash command's text (matched, never stored) are structure.
The signals (R5): `commit`, `tests` (the LAST test run in the turn), `uncorrected` (Q1's word
list, or the interrupt marker; a last turn has none). The `MinerCache` keeps each transcript's
offset and open turn, so an unchanged file is not read and a grown one is read from where the
last run stopped. Measured shapes (job73 C6 Step 0) added `bash-*`, `task-notification` and
`local-command-caveat` to the cut list: a `!` command's output and a background task's result
arrive as non-meta user records. #289 added `ide_opened_file`, `ide_selection`,
`ide_diagnostics` and `browser_instruction`: the IDE and the Chrome extension write their
notices into the user's record, and a prompt made only of them is empty and starts no piece.

`runtime-ts/src/skillmine.ts` is the port;
`tools/conformance/suites/skill-miner.mjs` compares the two.
"""

from __future__ import annotations

import os
import weakref
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit import skillfile as _sf
from bantamkit._generated import skilllabel as _label
from bantamkit._generated import skillminecore as _g
from bantamkit._generated._ts2py_runtime import _JsMap, _JsSet, _JsTypeError
from bantamkit.touch.log import AGENT_ID  # noqa: F401 - the surface it had

SOURCE_SHIFTWORK = _g.SOURCE_SHIFTWORK
SOURCE_SESSION = _g.SOURCE_SESSION

KEYWORDS_TOP = _g.KEYWORDS_TOP
#: A term in more than this share of one source's pieces is noise there, not a keyword.
KEYWORD_DF_MAX = tuple(_g.KEYWORD_DF_MAX)
NGRAM_SIZES = tuple(_g.NGRAM_SIZES)
#: #301: the trigger phrases a cluster keeps (`cluster_triggers`).
TRIGGERS_TOP = _g.TRIGGERS_TOP
TRIGGER_SHARE = tuple(_g.TRIGGER_SHARE)
TRIGGER_DF_MAX = tuple(_g.TRIGGER_DF_MAX)
TRIGGER_SIZES = tuple(_g.TRIGGER_SIZES)
SIM_WEIGHTS = tuple((k, w) for k, w in _g.SIM_WEIGHTS)
SIM_MIN = tuple(_g.SIM_MIN)


@dataclass(frozen=True)
class Piece:
    id: str
    source: str
    ts: str
    repo: str
    prompt: str
    tools: tuple[str, ...] = ()
    paths: frozenset[str] = frozenset()
    ok: bool | None = None
    signals: Mapping[str, bool] = field(default_factory=dict)
    failure: str | None = None
    #: The subjects of the turn's successful `git commit`s, each the first line of its `-m`
    #: argument (R4: the agent's input, never the command's output). Sessions only.
    commits: tuple[str, ...] = ()
    #: #266: the subagent the unit ran in, off its counting clock-out line (shiftwork only).
    #: Never in `as_dict`: proposals and the cache stay byte for byte what they were.
    agent_id: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "commits": list(self.commits),
            "failure": self.failure,
            "id": self.id,
            "ok": self.ok,
            "paths": sorted(self.paths),
            "prompt": self.prompt,
            "repo": self.repo,
            "signals": {k: self.signals[k] for k in sorted(self.signals)},
            "source": self.source,
            "tools": list(self.tools),
            "ts": self.ts,
        }


@dataclass(frozen=True)
class Signature:
    keywords: frozenset[str]
    ngrams: frozenset[str]
    paths: frozenset[str]

    def as_dict(self) -> dict[str, list[str]]:
        return {
            "keywords": sorted(self.keywords),
            "ngrams": sorted(self.ngrams),
            "paths": sorted(self.paths),
        }


def _sorted(xs: Iterable[str]) -> list[str]:
    return sorted(xs)


def _piece_in(p: Piece) -> dict[str, Any]:
    """A `Piece` as the plain object the generated module reads (`paths` a Set)."""
    return {
        "id": p.id,
        "source": p.source,
        "ts": p.ts,
        "repo": p.repo,
        "prompt": p.prompt,
        "tools": list(p.tools),
        "paths": _JsSet(sorted(p.paths)),
        "ok": p.ok,
        "signals": dict(p.signals),
        "failure": p.failure,
        "commits": list(p.commits),
        "agentId": p.agent_id,
    }


def _piece_out(d: Any) -> Piece:
    agent = d.get("agentId")
    commits = d.get("commits")
    return Piece(
        id=d["id"],
        source=d["source"],
        ts=d["ts"],
        repo=d["repo"],
        prompt=d["prompt"],
        tools=tuple(d["tools"]),
        paths=frozenset(d["paths"]),
        ok=d["ok"],
        signals=dict(d["signals"]),
        failure=d["failure"],
        commits=tuple(commits) if isinstance(commits, list) else (),
        agent_id=agent if isinstance(agent, str) else None,
    )


def _sig_in(s: Signature) -> dict[str, Any]:
    return {
        "keywords": _JsSet(sorted(s.keywords)),
        "ngrams": _JsSet(sorted(s.ngrams)),
        "paths": _JsSet(sorted(s.paths)),
    }


#: J94-8P: the generated object each `Signature` is handed over as, built once per (equal)
#: signature instead of three Sets per side on every `similarity` call. `similarity` only reads
#: the Sets. Kept only for a `Signature` of three frozensets (what `signature` builds): it is then
#: immutable and hashable, and an equal one holds equal sets, so either's object answers; any
#: other (a mutable set handed in through the API) is converted on every call, as before.
_SIG_JS: weakref.WeakKeyDictionary[Signature, dict[str, Any]] = weakref.WeakKeyDictionary()


def _sig_js(s: Signature) -> dict[str, Any]:
    if type(s) is not Signature or not (
        type(s.keywords) is frozenset and type(s.ngrams) is frozenset and type(s.paths) is frozenset
    ):
        return _sig_in(s)
    got = _SIG_JS.get(s)
    if got is None:
        got = _SIG_JS[s] = _sig_in(s)
    return got


def _sig_out(d: Any) -> Signature:
    return Signature(frozenset(d["keywords"]), frozenset(d["ngrams"]), frozenset(d["paths"]))


def _path(p: Any) -> Any:
    return p if p is None or type(p) is str else os.fspath(p)


def _record(m: Any) -> Any:
    """A mapping handed over as the plain dict the generated module reads as an object; anything
    else (None, a list, a scalar) as it is, which the generated module answers as Node does."""
    return dict(m) if isinstance(m, Mapping) and type(m) is not dict else m


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    """`fn(*args)`, the generated refusals raised as the Python surface's (`ProposalsError`,
    `skillfile`'s conversion)."""
    try:
        return fn(*args)
    except _g.ProposalsError as e:
        raise ProposalsError(str(e)) from None
    except (_sf._g.SkillFileError, _JsTypeError) as e:
        _sf._raise_python(e)
        raise


# ------------------------------------------------------------------------------ reading


def repo_key(root: str | Path) -> str:
    """R7: the realpath of `root`'s common git dir, or `''` when `root` is in no repository."""
    return _g.repo_key(_path(root))


def shiftwork_pieces(root: str | Path) -> list[Piece]:
    """Every unit's last counting clock-out under `root/.shiftwork/` (live and archived), as
    pieces sorted by `(ts, id)` in code-point order; never raises."""
    return [_piece_out(p) for p in _g.shiftwork_pieces(_path(root))]


# ---------------------------------------------------------------------------- signature


# #316 G6 (J94-3): the label tokenizer is compiled from `runtime-ts/src/skilllabel.ts` by ts2py
# (`_generated/skilllabel.py`). The names below keep the hand-written surface: `LABEL_STOPWORDS`
# a tuple and `LABEL_STOPWORDS_EN` a frozenset, as before, and the private `_label_units` /
# `_label_word_kept` the tests reach. `memory/skills` and `tools/skillsurface/replay.py` import
# `tokenize_label` from here.

#: #289: Thai filler words dropped from a label; each is matched as a unit sequence.
LABEL_STOPWORDS: tuple[str, ...] = tuple(_label.LABEL_STOPWORDS)

#: #299: English function words dropped from a label (a word of one character and a word of
#: digits only are dropped too).
LABEL_STOPWORDS_EN: frozenset[str] = frozenset(_label.LABEL_STOPWORDS_EN)

_label_units = _label._label_units
_label_word_kept = _label._label_word_kept


def tokenize_label(text: str) -> list[str]:
    """The miner's tokenizer (#289, #299), compiled from `skilllabel.ts` (J94-3)."""
    return _label.tokenize_label(text)


def doc_freq(pieces: Iterable[Piece]) -> tuple[Counter[str], int]:
    """Document frequency of each `tokenize_label` term over one source's pieces, and the count."""
    df, n = _g.doc_freq([_piece_in(p) for p in pieces])
    return Counter(dict(df)), n


Phrase = tuple[str, ...]
_PHRASE_SEP = "\u0000"


def phrases(tokens: Sequence[str]) -> set[Phrase]:
    """Every contiguous `TRIGGER_SIZES`-token run of `tokens`."""
    return {tuple(v) for _k, v in _g.phrases(list(tokens))}


def prompt_phrases(prompt: str) -> set[Phrase]:
    """The phrases of what the user typed: pasted blocks, code, URLs and paths framed out."""
    return {tuple(v) for _k, v in _g.prompt_phrases(prompt)}


def phrase_doc_freq(pieces: Iterable[Piece]) -> tuple[Counter[Phrase], int]:
    """Document frequency of each phrase over one source's pieces, and the count."""
    df, n = _g.phrase_doc_freq([_piece_in(p) for p in pieces])
    return Counter({tuple(k.split(_PHRASE_SEP)): v for k, v in df}), n


def _phrase_map(df: Mapping[Phrase, int]) -> Any:
    return _JsMap([[_PHRASE_SEP.join(k), v] for k, v in df.items()])


def cluster_triggers(members: Sequence[Piece], df: Mapping[Phrase, int], n: int) -> tuple[str, ...]:
    """#301: the trigger phrases of one cluster, space-joined, most shared first."""
    return tuple(_g.cluster_triggers([_piece_in(p) for p in members], _phrase_map(df), n))


def ngrams(tools: Iterable[str]) -> frozenset[str]:
    """The 2- and 3-grams of a tool sequence, each `a>b` / `a>b>c`."""
    return frozenset(_g.ngrams(list(tools)))


def signature(piece: Piece, df: Mapping[str, int], n: int) -> Signature:
    """A piece's signature against its source's document frequencies."""
    return _sig_out(_g.signature(_piece_in(piece), _JsMap([[k, v] for k, v in df.items()]), n))


def similarity(a: Signature, b: Signature) -> tuple[int, int]:
    """The weighted Jaccard of two signatures as an exact fraction `(num, den)`."""
    num, den = _g.similarity(_sig_js(a), _sig_js(b))
    return num, den


def meets(sim: tuple[int, int]) -> bool:
    return _g.meets(list(sim))


# --------------------------------------------------------------------------- clustering

SHIFTWORK_BAR = _g.SHIFTWORK_BAR
SESSION_BAR = _g.SESSION_BAR
#: X1: an auto install needs `AUTO_FACTOR` times the proposing bar.
AUTO_FACTOR = _g.AUTO_FACTOR
#: X1: at most this many `pending` records at once.
PENDING_MAX = _g.PENDING_MAX
#: X1: a rejected cluster is offered again only at this many times its successes.
REJECT_FACTOR = _g.REJECT_FACTOR
#: A step shared by at least this share of the successful members is a recurring step.
STEP_SHARE = tuple(_g.STEP_SHARE)
PROPOSALS_NAME = _g.PROPOSALS_NAME
PROPOSALS_VERSION = _g.PROPOSALS_VERSION
LEVEL_PROJECT = _g.LEVEL_PROJECT
LEVEL_USER = _g.LEVEL_USER
STATUSES = tuple(_g.STATUSES)


class ProposalsError(Exception):
    """`skill-proposals.json` exists and is not a version-1 proposals document."""


@dataclass(frozen=True)
class Cluster:
    id: str
    source: str
    members: tuple[Piece, ...]
    successes: int
    bar: int
    auto_bar: int
    keywords: tuple[str, ...]
    steps: tuple[str, ...]
    pitfalls: tuple[tuple[str, str | None], ...]
    evidence: tuple[str, ...]
    repos: tuple[str, ...]
    level: str
    top: str | None
    #: #301: the trigger phrases (`cluster_triggers`), space-joined.
    triggers: tuple[str, ...] = ()


def _cluster_in(c: Cluster) -> dict[str, Any]:
    return {
        "id": c.id,
        "source": c.source,
        "members": [_piece_in(p) for p in c.members],
        "successes": c.successes,
        "bar": c.bar,
        "autoBar": c.auto_bar,
        "keywords": list(c.keywords),
        "steps": list(c.steps),
        "pitfalls": [list(p) for p in c.pitfalls],
        "evidence": list(c.evidence),
        "repos": list(c.repos),
        "level": c.level,
        "top": c.top,
        "triggers": list(c.triggers),
    }


def _cluster_out(d: Any) -> Cluster:
    return Cluster(
        id=d["id"],
        source=d["source"],
        members=tuple(_piece_out(p) for p in d["members"]),
        successes=d["successes"],
        bar=d["bar"],
        auto_bar=d["autoBar"],
        keywords=tuple(d["keywords"]),
        steps=tuple(d["steps"]),
        pitfalls=tuple((p[0], p[1]) for p in d["pitfalls"]),
        evidence=tuple(d["evidence"]),
        repos=tuple(d["repos"]),
        level=d["level"],
        top=d["top"],
        triggers=tuple(d["triggers"]),
    )


def _sha16(text: str) -> str:
    return _g.sha16(text)


def cluster(pieces: Iterable[Piece]) -> list[Cluster]:
    """Leader clustering per source; clusters below their bar are kept (the proposals file
    drops the singletons), every member's ordering fixed."""
    return [_cluster_out(c) for c in _g.cluster([_piece_in(p) for p in pieces])]


def match_previous(cluster: Cluster, previous: Iterable[Any]) -> dict[str, Any] | None:
    """The previous record this cluster continues (most shared evidence ids; ties by id)."""
    return _g.match_previous(_cluster_in(cluster), list(previous))


def _int(v: Any) -> int | None:
    return v if type(v) is int and 0 <= v <= 2**53 - 1 else None


def proposals(
    clusters: Iterable[Cluster],
    previous: Mapping[str, Any] | None,
    now: str,
    ms: int = 0,
) -> dict[str, Any]:
    """The `skill-proposals.json` document (the rules are `skillminecore.ts`'s)."""
    return _g.proposals([_cluster_in(c) for c in clusters], _record(previous), now, ms)


def mine(
    pieces: Iterable[Piece], previous: Mapping[str, Any] | None, now: str, ms: int = 0
) -> dict[str, Any]:
    """`proposals(cluster(pieces), previous, now, ms)`."""
    return _g.mine([_piece_in(p) for p in pieces], _record(previous), now, ms)


def proposals_path(home: str | Path) -> Path:
    return Path(_g.proposals_path(_path(home)))


def proposals_bytes(doc: Mapping[str, Any]) -> bytes:
    return bytes(_g.proposals_bytes(_record(doc)))


def read_proposals(home: str | Path) -> dict[str, Any] | None:
    """The proposals document, None when there is none; `ProposalsError` when the file exists
    and is not a version-1 proposals document."""
    return _call(_g.read_proposals, _path(home))


def write_proposals(home: str | Path, doc: Mapping[str, Any]) -> Path:
    """Temp-then-rename under the storage lock."""
    return Path(_call(_g.write_proposals, _path(home), _record(doc)))


# ---------------------------------------------------------------- the transcript source

EVIDENCE_PROMPT_CHARS = _g.EVIDENCE_PROMPT_CHARS
MINE_DAYS = _g.MINE_DAYS
DAY_MS = _g.DAY_MS
CACHE_NAME = _g.CACHE_NAME
CACHE_VERSION = _g.CACHE_VERSION
CORRECTIONS = tuple(_g.CORRECTIONS)
INTERRUPT = _g.INTERRUPT
CUT_TAGS = tuple(_g.CUT_TAGS)
PATH_TOOLS = tuple(_g.PATH_TOOLS)
PATH_KEYS = tuple(_g.PATH_KEYS)
BASH_TOOL = _g.BASH_TOOL


def _user_text(content: Any) -> str | None:
    return _g._user_text(content)


def clean_prompt(text: str) -> str:
    """The user's own words: every `CUT_TAGS` span cut out (an unclosed one to the end),
    stripped."""
    return _g.clean_prompt(text)


def is_correction(prompt: str) -> bool:
    return _g.is_correction(prompt)


def _ts_ms(value: Any) -> int | None:
    return _g._ts_ms(value)


def commit_subject(command: str) -> str | None:
    """The subject of the first `git commit` in `command`, or None when it names no message."""
    return _g.commit_subject(command)


_feed = _g._feed


def _piece_from(d: Any) -> Piece | None:
    got = _g._piece_from(d)
    return None if got is None else _piece_out(got)


class MinerCache:
    """`<home>/.bantamkit/skill-miner-cache.json`: per transcript `{size, mtime_ms, offset,
    open_turn, pieces}`; an unreadable cache is an empty one. `bytes_read` counts the transcript
    bytes the last runs read (the test seam). The generated `MinerCache` behind it."""

    def __init__(self, path: str | Path) -> None:
        self._js = _g.MinerCache(_path(path))

    @classmethod
    def for_home(cls, home: str | Path) -> MinerCache:
        out = cls.__new__(cls)
        out._js = _g.MinerCache.forHome(_path(home))
        return out

    @property
    def path(self) -> Path:
        return Path(self._js.path)

    @property
    def entries(self) -> dict[str, dict[str, Any]]:
        return self._js.entries

    @entries.setter
    def entries(self, value: dict[str, dict[str, Any]]) -> None:
        self._js.entries = value

    @property
    def bytes_read(self) -> int:
        return self._js.bytesRead

    @bytes_read.setter
    def bytes_read(self, value: int) -> None:
        self._js.bytesRead = value

    def load(self) -> MinerCache:
        self._js.load()
        return self

    def doc(self) -> dict[str, Any]:
        return self._js.doc()

    def save(self) -> Path:
        """Temp-then-rename under the storage lock."""
        return Path(_call(self._js.save))


def _transcripts(projects: str) -> list[str]:
    return list(_g._transcripts(projects))


def _host(adapter: Any) -> dict[str, Any]:
    return {"host": adapter.host}


def session_pieces(home: str | Path, adapter: Any, now_ms: int, cache: MinerCache) -> list[Piece]:
    """The transcript source: every turn of the last `MINE_DAYS` as a piece (Claude Code only),
    `cache` updated in place (the caller saves it)."""
    got = _g.session_pieces(_path(home), _host(adapter), now_ms, cache._js)
    return [_piece_out(p) for p in got]


def session_tops(cache: MinerCache, now_ms: int) -> list[str]:
    """The distinct repository tops the window's prompts ran in, code-point order."""
    return list(_g.session_tops(cache._js, now_ms))


def miner_pieces(
    home: str | Path, root: str | Path, adapter: Any, now_ms: int, cache: MinerCache
) -> list[Piece]:
    """Both sources: the transcripts and every repository's shiftwork pieces."""
    got = _g.miner_pieces(_path(home), _path(root), _host(adapter), now_ms, cache._js)
    return [_piece_out(p) for p in got]


# ------------------------------------------------------------- the daily run (Task 8)

#: The `skills-state.json` events the SessionStart line reads (C12): the newest kept.
EVENTS_KEEP = _g.EVENTS_KEEP
#: The usage-ledger kinds that count as a use of a skill (R10).
USE_KINDS = tuple(_g.USE_KINDS)
HOOK_LOG = tuple(_g.HOOK_LOG)


def error_name(e: BaseException) -> str:
    """The word `miner.error` holds: `OSError` for any filesystem error (Node's errors carry an
    errno `code` and a `syscall`, never Python's subclass names), else the class name."""
    return "OSError" if isinstance(e, OSError) else type(e).__name__


def _failed_doc(previous: Mapping[str, Any] | None, now: str, ms: int, error: str) -> dict:
    """The proposals file after a miner error: the previous clusters kept as they were,
    `miner.error` set."""
    return _g.failed_doc(_record(previous), now, ms, error)


def draft_candidate(doc: Mapping[str, Any]) -> dict[str, Any] | None:
    """R12: the one record the daily child drafts (the record itself, in `doc`)."""
    return _g.draft_candidate(doc)


def use_counts(home: str | Path, since: Mapping[str, int]) -> dict[str, int]:
    """Uses of each named skill since its time, from the usage ledger (R10)."""
    return _g.use_counts(_path(home), _JsMap([[k, v] for k, v in since.items()]))


def skill_uses(home: str | Path, state: Mapping[str, Any]) -> dict[str, int]:
    return _g.skill_uses(_path(home), _record(state))


def promote_uses(home: str | Path, state: Mapping[str, Any], now_ms: int) -> dict[str, int]:
    return _g.promote_uses(_path(home), _record(state), now_ms)


def improve_sources(
    home: str | Path, pieces: Iterable[Piece], state: Mapping[str, Any]
) -> dict[str, list[dict[str, Any]]]:
    """Task 10a's inputs: the uses (usage ledgers, touch rows, the hook log's injections), the
    session turns and the shiftwork units (#266) the improver reads."""
    return _g.improve_sources(_path(home), [_piece_in(p) for p in pieces], _record(state))


def _record_events(home: str | Path, events: list[str], now: str) -> None:
    _call(_g.record_events, _path(home), list(events), now)


def daily(home: str | Path, cwd: str | None, now: str) -> None:
    """The miner's once-a-day run, in the Retention child after #205's audit under the same
    claimed day. Silent; never raises.

    Runs only when `BANTAMKIT_SKILL_AUDIT` is not off (Q2). Mines both sources into
    `skill-proposals.json` (and saves the miner cache); then, with an endpoint configured and
    `BANTAMKIT_SKILL_AUTO` on, drafts the ONE best auto-eligible record through the endpoint
    alone (R11, R12); then `auto_step` and `probation_step`; then (Task 10a) `stats_step` off
    `improve_sources`, `promote_step` off `promote_uses`, (Task 10b) `improve_step` with the
    endpoint as its only drafter, and `judge_step`, each on its own so
    one that fails cannot lose the events before it; the events go to `skills-state.json`'s
    `events` for the SessionStart line. A miner error writes `miner.error`
    over the previous clusters and NOTHING later runs. A proposals file that exists and cannot
    be read is refused: left as it is, and nothing runs.
    """
    import time

    from bantamkit.storage.retention import audit_enabled

    if not audit_enabled():
        return
    try:
        _daily(home, cwd, now, time.monotonic_ns)
    except Exception:  # noqa: BLE001 - the next day's run tries again; no hook or tool fails
        pass


def _daily(home: str | Path, cwd: str | None, now: str, clock: Any) -> None:
    from bantamkit.skilldraft import default_chain, draft, endpoint_config
    from bantamkit.skillfile import read_state
    from bantamkit.skillhost import select_adapter
    from bantamkit.skillinstall import (
        auto_enabled,
        auto_step,
        draft_entry,
        improve_step,
        judge_step,
        probation_step,
        stats_step,
        triggers_step,
    )
    from bantamkit.skillpromote import promote_step
    from bantamkit.storage.retention import parse_now
    from bantamkit.touch.repo import find_repo

    t0 = clock()
    try:
        previous = read_proposals(home)
    except ProposalsError:
        return
    try:
        now_ms = parse_now(now)
        repo = find_repo(cwd) if cwd else None
        root = repo.top if repo is not None else (cwd or "")
        cache = MinerCache.for_home(home).load()
        pieces = miner_pieces(home, root, select_adapter(home), now_ms, cache)
        doc = mine(pieces, previous, now, 0)
        cache.save()
    except Exception as e:  # noqa: BLE001 - recorded, and the later steps do not run
        ms = (clock() - t0) // 1_000_000
        write_proposals(home, _failed_doc(previous, now, ms, error_name(e)))
        return
    doc["miner"]["ms"] = (clock() - t0) // 1_000_000
    write_proposals(home, doc)
    written = proposals_bytes(doc)
    if endpoint_config() is not None and auto_enabled():
        rec = draft_candidate(doc)
        if rec is not None:
            out = draft(rec, default_chain(None, host_agent=False), home, cwd, now)
            if out.ok:
                rec["draft"] = draft_entry(out.drafter, out.text, now)
    state = read_state(home)
    events = auto_step(doc, state, home, now)
    if proposals_bytes(doc) != written:
        write_proposals(home, doc)
    # #301: trigger phrases for skills installed before the miner had them. On its own like
    # the steps below; it replaces `state` with the state it wrote, so probation reads the
    # new hash and never takes a backfilled skill for a hand-edited one.
    try:
        events += triggers_step(state, doc, home, now)
    except Exception:  # noqa: BLE001
        pass
    events += probation_step(state, skill_uses(home, state), home, now)
    # Task 10a: count, promote, judge. Each step is on its own: one that fails leaves the
    # events already made to be recorded, and the next day's run tries it again.
    sources: dict[str, Any] = {}
    try:
        sources = improve_sources(home, pieces, state)
        stats_step(state, sources, home, now)
    except Exception:  # noqa: BLE001
        pass
    try:
        events += promote_step(state, promote_uses(home, state, now_ms), home, cwd, now)
    except Exception:  # noqa: BLE001
        pass
    # Task 10b: the improvement signals, before the judge, so a version made today is never
    # judged on the day it is made.
    try:
        chain = default_chain(None, host_agent=False)
        events += improve_step(state, sources, doc, home, cwd, now, chain)
    except Exception:  # noqa: BLE001
        pass
    try:
        events += judge_step(state, home, now)
    except Exception:  # noqa: BLE001
        pass
    _record_events(home, events, now)


def status_line(home: str | Path, sampling: bool = False) -> str:
    """The `skills:` line of `bantamkit_status`, after the `skill audit:` line. Never raises."""
    return _g.status_line(_path(home), sampling)
