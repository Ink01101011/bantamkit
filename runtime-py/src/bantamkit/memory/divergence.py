"""Do two memory stores hold the same facts? A read-only instrument, owning no writer.

Since #316 (J103-K1) the logic is `runtime-ts/src/memory/divergence.ts`, compiled to
`bantamkit/_generated/divergence.py` by crabpot:
both runtimes compare two stores with one
source, and the TypeScript is the documentation (the shapes measured on the two live stores, why
shape is decided per file, why the index is told apart by its contents, why a pin is the writer's
answer and never this module's). This module keeps the Python surface: the frozen dataclasses,
`DivergenceReport` and its methods, `pathlib.Path` for the two roots (owner ruling Q3b,
2026-12-11: JS has no path type; the string values are equal) and `MemoryValidationError`,
converted at every crossing.

The `ast` self-inspection that used to live here (`writer_source_files`, `env_names_in_source`,
`writer_store_env_names`, `unaccounted_writer_env`, `resolver_honours_env` and the register they
serve, `ACCOUNTED_WRITER_ENV` and `NOT_STORE_LEVERS`) inspects this package's own Python source,
which has no meaning on Node: it moved to `runtime-py/tests/_writer_env.py` (J102-C row 27).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bantamkit._generated import divergence as _g
from bantamkit._generated._crabpot_adapters import PyUnicodeDecodeError as _PyUnicodeDecodeError

__all__ = [
    "ABSENT",
    "BodyDiff",
    "DescriptionDiff",
    "DivergenceReport",
    "INDEX_CANDIDATE_NAMES",
    "NATIVE_ROOT_ENV",
    "PRESENT",
    "StoreAvailability",
    "StoredFact",
    "UNREADABLE",
    "UnparseableFact",
    "bantamkit_store_availability",
    "bantamkit_store_root",
    "compare_stores",
    "native_store_root",
    "parse_fact",
    "read_store",
    "store_availability",
]

# Candidates for a store's generated roll-up; the contents decide (`isGeneratedIndex` in the TS).
INDEX_CANDIDATE_NAMES = set(_g.INDEX_CANDIDATE_NAMES)
# The INSTRUMENT's knob for the native root, not the writer's.
NATIVE_ROOT_ENV: str = _g.NATIVE_ROOT_ENV

PRESENT: str = _g.PRESENT
ABSENT: str = _g.ABSENT
UNREADABLE: str = _g.UNREADABLE


@dataclass(frozen=True)
class StoredFact:
    """One fact as it sits on disk, with the shape it was found in recorded."""

    name: str
    description: str
    type: str
    body: str
    shape: str  # "bantamkit" | "native" — which frontmatter this file carried
    path: str


@dataclass(frozen=True)
class UnparseableFact:
    """A file that claimed to be a fact and is not. Reported, never skipped silently."""

    path: str
    reason: str


@dataclass(frozen=True)
class BodyDiff:
    """One name both stores hold, disagreeing about the text under the frontmatter."""

    name: str
    a_path: str
    b_path: str
    a_bytes: int
    b_bytes: int


@dataclass(frozen=True)
class DescriptionDiff:
    """One name both stores hold, agreeing about the body and disagreeing about the line that
    gets it recalled (MS2's four; see `DescriptionDiff` in the TypeScript)."""

    name: str
    a_path: str
    b_path: str
    a_description: str
    b_description: str


@dataclass(frozen=True)
class StoreAvailability:
    """Whether a store root can be read, and -- when it cannot -- which kind of cannot."""

    root: str
    state: str  # PRESENT | ABSENT | UNREADABLE
    reason: str

    @property
    def present(self) -> bool:
        return bool(_g.StoreAvailability(self.root, self.state, self.reason).present)


@dataclass
class DivergenceReport:
    """The five ways two stores can disagree, named separately (the remedies differ)."""

    a_root: str
    b_root: str
    a_count: int
    b_count: int
    only_in_a: list[str] = field(default_factory=list)
    only_in_b: list[str] = field(default_factory=list)
    body_differs: list[BodyDiff] = field(default_factory=list)
    description_differs: list[DescriptionDiff] = field(default_factory=list)
    unparseable: list[UnparseableFact] = field(default_factory=list)

    @property
    def clean(self) -> bool:
        return bool(_report_in(self).clean)

    def summary(self) -> str:
        return str(_report_in(self).summary())

    def explain(self) -> str:
        """Every diverging fact BY NAME, with the path to each side of it; no elision at N."""
        return str(_report_in(self).explain())


# ---- the crossing ----


def _report_in(r: DivergenceReport) -> Any:
    return _g.DivergenceReport(
        r.a_root,
        r.b_root,
        r.a_count,
        r.b_count,
        list(r.only_in_a),
        list(r.only_in_b),
        [_g.BodyDiff(d.name, d.a_path, d.b_path, d.a_bytes, d.b_bytes) for d in r.body_differs],
        [
            _g.DescriptionDiff(d.name, d.a_path, d.b_path, d.a_description, d.b_description)
            for d in r.description_differs
        ],
        [_g.UnparseableFact(u.path, u.reason) for u in r.unparseable],
    )


def _fact_out(f: Any) -> StoredFact:
    return StoredFact(
        name=f.name, description=f.description, type=f.type, body=f.body, shape=f.shape,
        path=f.path,
    )


def _bad_out(u: Any) -> UnparseableFact:
    return UnparseableFact(path=u.path, reason=u.reason)


def _availability_out(a: Any) -> StoreAvailability:
    return StoreAvailability(root=a.root, state=a.state, reason=a.reason)


def _report_out(r: Any) -> DivergenceReport:
    return DivergenceReport(
        a_root=r.aRoot,
        b_root=r.bRoot,
        a_count=r.aCount,
        b_count=r.bCount,
        only_in_a=list(r.onlyInA),
        only_in_b=list(r.onlyInB),
        body_differs=[
            BodyDiff(
                name=d.name, a_path=d.aPath, b_path=d.bPath, a_bytes=d.aBytes, b_bytes=d.bBytes
            )
            for d in r.bodyDiffers
        ],
        description_differs=[
            DescriptionDiff(
                name=d.name, a_path=d.aPath, b_path=d.bPath, a_description=d.aDescription,
                b_description=d.bDescription,
            )
            for d in r.descriptionDiffers
        ],
        unparseable=[_bad_out(u) for u in r.unparseable],
    )


def _opt(path: str | Path | None) -> str | None:
    return None if path is None else str(path)


def _cpython(call: Any, *args: Any) -> Any:
    """`call(*args)`, a `.git` file that is not UTF-8 raising CPython's `UnicodeDecodeError` as this
    module always did, not the generated module's `PyUnicodeDecodeError` (as
    `shiftwork._cpython`)."""
    try:
        return call(*args)
    except _PyUnicodeDecodeError as e:
        original = getattr(e, "python_error", None)
        if isinstance(original, UnicodeDecodeError):
            raise original from None
        raise


# ---- the API ----


def store_availability(root: str | Path) -> StoreAvailability:
    """Probe a store root without reading a fact out of it (PRESENT, ABSENT or UNREADABLE)."""
    return _availability_out(_cpython(_g.store_availability, str(root)))


def bantamkit_store_root(start: str | Path | None = None) -> Path:
    """`<repo>/.bantamkit/memory`, anchored on the repo; a pin outranks it, as the writer says.

    RAISES `MemoryValidationError`, from the writer, when a pin is set and unusable.
    """
    return Path(_cpython(_g.bantamkit_store_root, _opt(start)))


def bantamkit_store_availability(start: str | Path | None = None) -> StoreAvailability:
    """`store_availability()` for the bantamkit store, with the pin's raise folded in."""
    return _availability_out(_cpython(_g.bantamkit_store_availability, _opt(start)))


def native_store_root(start: str | Path | None = None) -> Path:
    """`~/.claude/projects/<slug>/memory`, from the canonical checkout or `NATIVE_ROOT_ENV`."""
    return Path(_cpython(_g.native_store_root, _opt(start)))


def parse_fact(path: str | Path) -> StoredFact:
    """Read one fact file, deciding its shape from its own frontmatter.

    Raises `MemoryValidationError` for a file that is not what it claims to be.
    """
    return _fact_out(_cpython(_g.parse_fact, str(path)))


def read_store(root: str | Path) -> tuple[list[StoredFact], list[UnparseableFact]]:
    """Every fact in a store, plus every file that looked like one and was not.

    A store that cannot be opened raises `MemoryValidationError`.
    """
    facts, bad = _cpython(_g.read_store, str(root))
    return [_fact_out(f) for f in facts], [_bad_out(u) for u in bad]


def compare_stores(
    a: str | Path | None = None,
    b: str | Path | None = None,
    *,
    start: str | Path | None = None,
) -> DivergenceReport:
    """Compare two stores by fact NAME, then by BODY and description. With no arguments, the
    real two (`bantamkit_store_root(start)` and `native_store_root(start)`)."""
    return _report_out(_cpython(_g.compare_stores, _opt(a), _opt(b), _opt(start)))
