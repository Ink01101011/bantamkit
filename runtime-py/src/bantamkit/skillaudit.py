"""Price the skill catalogue a session pays for, and name the collisions in it.

**Generated, not hand-written (#316 G6, J94-5).** Every rule is
`bantamkit/_generated/skillaudit.py`, compiled from `runtime-ts/src/skillaudit.ts` by
crabpot (`docs/porting.md`, *Generated modules*); the TypeScript is the documentation
(exact quoted phrases and why a similarity score
was refuted, the apostrophe rule, whole-value scalars, routers, `enabled`, one version per plugin
resolved before anything is counted and `versions` as host truth, the symlink walk, nothing
dropped in silence). This module is the SHIM: it keeps the Python surface the hand-written module
had, converted at every crossing:

- `audit` and `audit_roots` take keyword arguments (the generated functions take one options
  object); `usage` and `versions` are dicts, handed over as Maps; a root is a `str` or an
  `os.PathLike`; a labelled root is a `(label, path)` pair.
- `Audit`, `Finding` and `Omission` are the frozen dataclasses they were (tuples where they held
  tuples), and `Audit.as_json` is `json.dumps(..., indent=2, ensure_ascii=False)` as before.
- `scan_roots` and the test seams `_scan`, `_walk` and `_load` answer `_Skill` records with the
  fields and properties they had (`id`, `in_plugin`, `plugin_id`, `bytes`, ...).
- `SkillAuditError` IS the generated class, a `bantamkit.client.BantamError`.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsMap

from bantamkit._generated import skillaudit as _g

__all__ = [
    "Audit",
    "BACKSLASH",
    "BAD_NO_BLOCK",
    "BAD_NO_DESCRIPTION",
    "BAD_UNTERMINATED",
    "CHECK_FAMILIES",
    "DOUBLE_ESCAPES",
    "FINDING_ORDER",
    "FRONTMATTER_FENCE",
    "Finding",
    "KEY_DESCRIPTION",
    "KEY_NAME",
    "KEY_ROUTER",
    "KIND_FRONTMATTER",
    "KIND_NAME_MISMATCH",
    "KIND_NEVER_INVOKED",
    "KIND_OVER_BUDGET",
    "KIND_SHARED_PHRASE",
    "OMISSION_ORDER",
    "OMIT_DUPLICATE",
    "OMIT_NOT_ENABLED",
    "OMIT_STALE_VERSION",
    "OMIT_UNPARSED",
    "OMIT_UNREADABLE",
    "Omission",
    "PLUGIN_PATH_SEGMENTS",
    "SCALAR_QUOTES",
    "SEVERITY",
    "SKILLS_SEGMENT",
    "SKILL_FILE",
    "SkillAuditError",
    "TRUE_VALUES",
    "VERSION_PATH_SEGMENTS",
    "audit",
    "audit_roots",
    "phrases",
    "scan_roots",
    "unwrap_scalar",
]

SKILL_FILE = _g.SKILL_FILE
SKILLS_SEGMENT = _g.SKILLS_SEGMENT
PLUGIN_PATH_SEGMENTS = _g.PLUGIN_PATH_SEGMENTS
VERSION_PATH_SEGMENTS = _g._VERSION_PATH_SEGMENTS

OMIT_NOT_ENABLED = _g.OMIT_NOT_ENABLED
OMIT_DUPLICATE = _g.OMIT_DUPLICATE
OMIT_STALE_VERSION = _g.OMIT_STALE_VERSION
OMIT_UNREADABLE = _g.OMIT_UNREADABLE
OMIT_UNPARSED = _g.OMIT_UNPARSED
OMISSION_ORDER = tuple(_g.OMISSION_ORDER)

KIND_SHARED_PHRASE = _g.KIND_SHARED_PHRASE
KIND_OVER_BUDGET = _g.KIND_OVER_BUDGET
KIND_NEVER_INVOKED = _g.KIND_NEVER_INVOKED
KIND_FRONTMATTER = _g.KIND_FRONTMATTER
KIND_NAME_MISMATCH = _g.KIND_NAME_MISMATCH
SEVERITY = dict(_g.SEVERITY)
FINDING_ORDER = tuple(_g.FINDING_ORDER)
CHECK_FAMILIES = {name: frozenset(kinds) for name, kinds in _g.CHECK_FAMILIES.items()}

BAD_NO_BLOCK = _g.BAD_NO_BLOCK
BAD_UNTERMINATED = _g.BAD_UNTERMINATED
BAD_NO_DESCRIPTION = _g.BAD_NO_DESCRIPTION

FRONTMATTER_FENCE = _g._FRONTMATTER_FENCE
KEY_NAME = _g._KEY_NAME
KEY_DESCRIPTION = _g._KEY_DESCRIPTION
KEY_ROUTER = _g._KEY_ROUTER
TRUE_VALUES = frozenset(_g._TRUE_VALUES)
SCALAR_QUOTES = (_g._DOUBLE_QUOTE, _g._SINGLE_QUOTE)
BACKSLASH = _g._BACKSLASH
DOUBLE_ESCAPES = frozenset({_g._DOUBLE_QUOTE, BACKSLASH})

SkillAuditError = _g.SkillAuditError


@dataclass(frozen=True)
class Omission:
    """A `SKILL.md` that was found and not counted: `subject`, `count`, `size`, `what`."""

    subject: str
    count: int
    size: int = 0
    what: str = ""

    def as_dict(self) -> dict:
        return {"subject": self.subject, "count": self.count, "size": self.size, "what": self.what}


@dataclass(frozen=True)
class Finding:
    """One thing wrong with the catalogue; `severity` is `SEVERITY[kind]`."""

    kind: str
    skills: tuple[str, ...]
    detail: str

    @property
    def severity(self) -> str:
        return SEVERITY[self.kind]

    def as_dict(self) -> dict:
        return {
            "kind": self.kind,
            "severity": self.severity,
            "skills": list(self.skills),
            "detail": self.detail,
        }


@dataclass(frozen=True)
class Audit:
    """The whole answer. `skills` plus every omission's `count` is every `SKILL.md` found."""

    roots: tuple[str, ...]
    skills: int
    catalogue_bytes: int
    findings: tuple[Finding, ...] = ()
    omissions: tuple[Omission, ...] = ()

    def as_dict(self) -> dict:
        return {
            "roots": list(self.roots),
            "skills": self.skills,
            "catalogue_bytes": self.catalogue_bytes,
            "findings": [f.as_dict() for f in self.findings],
            "omissions": [o.as_dict() for o in self.omissions],
        }

    def as_json(self) -> str:
        """Two-space indent and no ASCII escaping: `JSON.stringify(doc, null, 2)`'s bytes."""
        return json.dumps(self.as_dict(), indent=2, ensure_ascii=False)


@dataclass
class _Skill:
    """One `SKILL.md` as the scan decided it (the generated `Skill` record)."""

    relpath: str
    directory: str
    marketplace: str = ""
    plugin: str = ""
    version: str = ""
    description: str = ""
    name: str = ""
    router: bool = False
    omitted: str | None = None
    malformed: str | None = None
    phrases: tuple[str, ...] = field(default_factory=tuple)
    linked: bool = False
    real: str = ""

    @property
    def in_plugin(self) -> bool:
        return bool(self.plugin)

    @property
    def id(self) -> str:
        """`<plugin>:<name>`, or `<name>` alone for a skill outside a plugin."""
        return f"{self.plugin}:{self.directory}" if self.in_plugin else self.directory

    @property
    def plugin_id(self) -> str:
        return f"{self.plugin}@{self.marketplace}"

    @property
    def plugin_key(self) -> tuple[str, str]:
        return (self.marketplace, self.plugin)

    @property
    def dedupe_key(self) -> tuple[str, str, str]:
        return (self.marketplace, self.plugin, self.directory)

    @property
    def bytes(self) -> int:
        return len(self.description.encode("utf-8"))


def _skill(s: Any) -> _Skill:
    return _Skill(
        relpath=s["relpath"],
        directory=s["directory"],
        marketplace=s["marketplace"],
        plugin=s["plugin"],
        version=s["version"],
        description=s["description"],
        name=s["name"],
        router=s["router"],
        omitted=s["omitted"],
        malformed=s["malformed"],
        phrases=tuple(s["phrases"]),
        linked=s["linked"],
        real=s["real"],
    )


def _int(n: Any) -> Any:
    """A JS number that is whole as the Python `int` the hand-written module answered."""
    return int(n) if type(n) is float and n.is_integer() else n


def _audit(a: Any) -> Audit:
    return Audit(
        roots=tuple(a.roots),
        skills=_int(a.skills),
        catalogue_bytes=_int(a.catalogueBytes),
        findings=tuple(Finding(f.kind, tuple(f.skills), f.detail) for f in a.findings),
        omissions=tuple(
            Omission(o.subject, _int(o.count), _int(o.size), o.what) for o in a.omissions
        ),
    )


def _map(d: dict[str, Any] | None) -> _JsMap | None:
    return None if d is None else _JsMap([[k, v] for k, v in d.items()])


def _list(xs: Iterable[str] | None) -> list[str] | None:
    return None if xs is None else list(xs)


def _options(
    enabled: Iterable[str] | None,
    usage: dict[str, int] | None,
    check: str,
    budget: int | None,
    versions: dict[str, str] | None,
) -> dict[str, Any]:
    return {
        "enabled": _list(enabled),
        "usage": _map(usage),
        "check": check,
        "budget": budget,
        "versions": _map(versions),
    }


def _labelled(roots: Iterable[tuple[str, str | os.PathLike[str]]]) -> list[dict[str, str]]:
    return [{"label": label, "path": os.fspath(root)} for label, root in roots]


# ------------------------------------------------------------------------------ phrases


def unwrap_scalar(value: str) -> str:
    """A whole-value quoted YAML scalar without its quotes; every other value unchanged."""
    return _g.unwrap_scalar(value)


def phrases(text: str) -> tuple[str, ...]:
    """Every literal quoted phrase in `text`, in order, deduplicated."""
    return tuple(_g.phrases(text))


# --------------------------------------------------------------------------- the scan


def _walk(root: str | os.PathLike[str]) -> list[Path]:
    """Every `SKILL.md` under `root`, in scan order (the generated `scanTree`'s first answer)."""
    base = os.fspath(root)
    return [Path(base, *parts) for parts in _g._scan_tree(base)["files"]]


def _load(path: str | os.PathLike[str], root: str | os.PathLike[str]) -> _Skill:
    """One file read, decoded and parsed (the generated `load`)."""
    parts = list(Path(path).relative_to(root).parts)
    return _skill(_g._load(os.fspath(root), parts))


def _scan(
    root: str | os.PathLike[str],
    enabled: Iterable[str] | None = None,
    versions: dict[str, str] | None = None,
) -> list[_Skill]:
    """The scan, decided but not yet reported (the generated `decide`)."""
    return [_skill(s) for s in _g._decide(os.fspath(root), _list(enabled), _map(versions))]


def scan_roots(
    roots: list[tuple[str, str | os.PathLike[str]]],
    enabled: Iterable[str] | None = None,
    versions: dict[str, str] | None = None,
) -> list[_Skill]:
    """`_scan` over several LABELLED roots, decided as one catalogue (#205)."""
    return [
        _skill(s) for s in _g._decide_many(_labelled(roots), _list(enabled), _map(versions))
    ]


# --------------------------------------------------------------------------- the audit


def audit(
    root: str | os.PathLike[str],
    enabled: Iterable[str] | None = None,
    usage: dict[str, int] | None = None,
    check: str = "all",
    budget: int | None = None,
    versions: dict[str, str] | None = None,
) -> Audit:
    """Walk `root` and answer the whole audit."""
    return _audit(_g.audit(os.fspath(root), _options(enabled, usage, check, budget, versions)))


def audit_roots(
    roots: list[tuple[str, str | os.PathLike[str]]],
    enabled: Iterable[str] | None = None,
    usage: dict[str, int] | None = None,
    check: str = "all",
    budget: int | None = None,
    versions: dict[str, str] | None = None,
) -> Audit:
    """`audit` over several labelled roots as one catalogue: the gatherer's entry (#205)."""
    options = _options(enabled, usage, check, budget, versions)
    return _audit(_g.audit_roots(_labelled(roots), options))
