"""Where the skill audit's host facts come from (#205, K3).

**Generated, not hand-written (#316 G6, J94-5).** Every rule is `bantamkit/_generated/skillhost.py`,
compiled from `runtime-ts/src/skillhost.ts` by crabpot (`docs/porting.md`, *Generated
modules*); the TypeScript is the documentation (the adapters, the two shapes of a call, the
transcript searched as bytes and each candidate line decoded strictly, the walk that never
descends a symlinked directory, `st_mtime_ns // 1_000_000`). Read-only: nothing here writes, and
nothing here ever writes under `~/.claude`. This module is the SHIM: it keeps the Python surface
the hand-written module had, converted at every crossing:

- `UsageScan` and `Gathered` are the frozen dataclasses they were (`counts`, `sources` and
  `versions` dicts, `roots` and `enabled` tuples); `summary()` and `as_dict()` are the generated
  methods' answers.
- `NullAdapter`, `ClaudeCodeAdapter` and `select_adapter` take `home` as a `str` or an
  `os.PathLike` and answer a `Gathered`.
- `_jsonl_files` (the miner's transcript walk) answers `Path`s; `known_skills` a `frozenset`.

Two answers follow Node since generation (owner ruling 2026-11-29, J94-1 item 25, paths: Python
as Node): a path's real path is `realpath(3)` (`fs.realpathSync.native`), which spells a name a
case-insensitive filesystem folds as the filesystem spells it, and a directory entry's name is
decoded as Node decodes it (UTF-8, U+FFFD for an invalid byte).
"""

from __future__ import annotations

import os
from collections.abc import Collection
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsMap, _JsSet

from bantamkit._generated import skillaudit as _audit
from bantamkit._generated import skillhost as _g

__all__ = [
    "ClaudeCodeAdapter",
    "DAY_MS",
    "Gathered",
    "HOST_CLAUDE_CODE",
    "HOST_NONE",
    "NullAdapter",
    "PLUGIN_PATH_SEGMENTS",
    "SKILLS_SEGMENT",
    "SKILL_FILE",
    "SKILL_TOOL",
    "USAGE_DAYS",
    "UsageScan",
    "count_skill_usage",
    "known_skills",
    "select_adapter",
]

HOST_CLAUDE_CODE = _g.HOST_CLAUDE_CODE
HOST_NONE = _g.HOST_NONE
USAGE_DAYS = _g.USAGE_DAYS
DAY_MS = _g.DAY_MS
SKILL_TOOL = _g.SKILL_TOOL
SKILL_FILE = _g.SKILL_FILE
#: `<marketplace>/<plugin>/<version>/skills/<skill>/SKILL.md`: the path shape `skillaudit` reads
#: a plugin skill from, and so the shape its `id` (`<plugin>:<skill>`) comes from.
PLUGIN_PATH_SEGMENTS = _audit.PLUGIN_PATH_SEGMENTS
SKILLS_SEGMENT = _audit.SKILLS_SEGMENT


def _int(n: Any) -> Any:
    """A JS number that is whole as the Python `int` the hand-written module answered."""
    return int(n) if type(n) is float and n.is_integer() else n


@dataclass(frozen=True)
class UsageScan:
    counts: dict[str, int]
    span_days: int
    transcripts: int
    unreadable: int
    skipped_lines: int

    def _js(self) -> Any:
        counts = _JsMap([[k, v] for k, v in self.counts.items()])
        return _g.UsageScan(
            counts, self.span_days, self.transcripts, self.unreadable, self.skipped_lines
        )

    def summary(self) -> dict[str, Any]:
        out = dict(self._js().summary())
        out["calls"] = _int(out["calls"])
        out["counts"] = dict(out["counts"])
        return out


def _usage(u: Any) -> UsageScan:
    return UsageScan(
        counts={k: _int(v) for k, v in u.counts},
        span_days=_int(u.spanDays),
        transcripts=_int(u.transcripts),
        unreadable=_int(u.unreadable),
        skipped_lines=_int(u.skippedLines),
    )


@dataclass(frozen=True)
class Gathered:
    host: str
    roots: tuple[tuple[str, str], ...] = ()
    enabled: tuple[str, ...] = ()
    versions: dict[str, str] | None = None
    sources: dict[str, str] = field(default_factory=dict)
    usage: UsageScan | None = None

    def as_dict(self) -> dict[str, Any]:
        g = _g.Gathered(
            self.host,
            [[label, p] for label, p in self.roots],
            list(self.enabled),
            None if self.versions is None else dict(self.versions),
            dict(self.sources),
            None if self.usage is None else self.usage._js(),
        )
        out = dict(g.asDict())
        out["usage"] = None if self.usage is None else self.usage.summary()
        out["sources"] = dict(out["sources"])
        if out["versions"] is not None:
            out["versions"] = dict(out["versions"])
        return out


def _gathered(g: Any) -> Gathered:
    return Gathered(
        host=g.host,
        roots=tuple((r[0], r[1]) for r in g.roots),
        enabled=tuple(g.enabled),
        versions=None if g.versions is None else dict(g.versions),
        sources=dict(g.sources),
        usage=None if g.usage is None else _usage(g.usage),
    )


def _jsonl_files(root: str | os.PathLike[str]) -> list[Path]:
    """Every `*.jsonl` under `root`, in the walk's order (sorted, never through a symlinked
    directory, an unreadable directory skipped)."""
    return [Path(p) for p in _g.jsonl_files(os.fspath(root))]


def known_skills(roots: Collection[str | os.PathLike[str]]) -> frozenset[str]:
    """Every skill id the roots hold, spelled as `skillaudit` spells `_Skill.id`."""
    return frozenset(_g.known_skills([os.fspath(r) for r in roots]))


def count_skill_usage(
    projects: str | os.PathLike[str],
    now_ms: int,
    days: int = USAGE_DAYS,
    known: Collection[str] | None = None,
) -> UsageScan:
    """`tool-usage.mjs --group skill --since <days>d --no-events`, ported."""
    seen = None if known is None else _JsSet(list(known))
    return _usage(_g.count_skill_usage(os.fspath(projects), now_ms, days, seen))


def _cwd(cwd: str | os.PathLike[str] | None) -> str | None:
    return None if cwd is None else os.fspath(cwd)


class NullAdapter:
    host = HOST_NONE

    def gather(
        self, home: str | os.PathLike[str], cwd: str | None, now_ms: int
    ) -> Gathered:
        return _gathered(_g.NullAdapter().gather(os.fspath(home), _cwd(cwd), now_ms))


class ClaudeCodeAdapter:
    host = HOST_CLAUDE_CODE

    def gather(
        self, home: str | os.PathLike[str], cwd: str | None, now_ms: int
    ) -> Gathered:
        """Roots in the order `plugins, project, user` (Amendment A1: the personal copy wins)."""
        return _gathered(_g.ClaudeCodeAdapter().gather(os.fspath(home), _cwd(cwd), now_ms))


def select_adapter(home: str | os.PathLike[str]) -> ClaudeCodeAdapter | NullAdapter:
    chosen = _g.select_adapter(os.fspath(home))
    return ClaudeCodeAdapter() if chosen.host == HOST_CLAUDE_CODE else NullAdapter()
