"""bantamkit's own learned skills as a read-only recall layer, tagged `[skill]` (#206, X8).

**Generated, not hand-written (#316 G6, J94-6).** Every rule is `bantamkit/_generated/skills.py`,
compiled from `runtime-ts/src/memory/skills.ts` by `tools/ts2py` (`docs/porting.md`, *Generated
modules*; do not edit it, regenerate it), so the two runtimes run one source. This module is the
SHIM: `SkillStore` keeps the Python surface it had (`Path` roots, `Fact` / `Pool` dataclasses, the
reference's `(facts, {name: phrases})` offer with each phrase a tuple, the static `fire`, the
Python-only `snapshot()`), converted at every crossing with the store shim's `_fact_in` /
`_fact_out` / `_pool_out`; `promoted_names` answers a frozenset and `triggers_of` tuples, as before.
The generated component holds the generated `SkillStore` itself (`memory/component.py`'s
`_store_in` / `_store_out`), so the six G3 adapter rows that reached this module are gone.

A skill bantamkit installed is a directory `<root>/<name>/SKILL.md` in the Agent Skills format
(`bantamkit.skillfile`). This layer offers each one to #199's scorer and gate exactly as the
`native` layer offers a host fact: the prompt is matched against the skill's name, its
`description` and the comma-separated `metadata.bantamkit-keywords` (plan reading R9), one header
line `[skill] [<name>] (skill) <description>` is injected, and the body is read through
`memory_recall` by name. It costs nothing until a prompt matches it.

ROOTS, in order: `<project top>/.bantamkit/skills` (the project store's parent's `skills`,
only when that parent is a `.bantamkit` directory), then `~/.bantamkit/skills`. One directory
is one root. A name both roots hold keeps the first, and the second is skipped with the hot
index's own `duplicate name` sentence.

LEFT OUT, silently: a skill `skills-state.json` records as promoted (its native link carries
it, and injecting it too would pay for it twice), and a directory entry that is not a skill
directory: a hidden one, a build or set-aside directory `skillfile` makes
(`<name>.tmp-<pid>-<n>`, `<name>.old-<pid>-<n>`), one that is not a directory (a symlink loop
included: J94-2 ruling 2, owner 2026-11-29, symlinks Python as Node), or one with no `SKILL.md`
file.
LEFT OUT, and named in `skipped`: a `SKILL.md` that is not UTF-8, cannot be read, does not
parse, or breaks any `skillfile.validate` rule (directory name included).

READ-ONLY in every sense `native` is: no stamp, no read-repair, no save, no compaction, no
dream ever writes a skills directory. A use is recorded in the usage ledger by name (R10),
which lives under `~/.bantamkit/usage`, never here.

NO HOT INDEX. The plan named one; `HotIndex` lists a flat directory of `*.md` files and a skill
is a directory, and `validate` has to read the whole `SKILL.md` (body line count, `## Steps`)
before a skill may be offered at all, so every pool parses every skill either way. A skills
root holds a handful of directories (the installer caps automatic installs at five live), so
the files answer every recall. Nothing is written anywhere, the index directory included.
"""

from __future__ import annotations

import os
from collections.abc import Collection, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from bantamkit._generated import skills as _g
from bantamkit._generated._ts2py_runtime import _JsMap, _JsSet

from .store import Fact, Pool, _bare_methods, _fact_out, _pool_out, _undefined

#: The label the layer's hits carry: `[skill] [name] (skill) description`.
SKILL_LAYER: str = _g.SKILL_LAYER
#: The type every skill fact carries; absent from `retrieval.W_TYPE`, so it weighs `W_TYPE_OTHER`.
SKILL_TYPE: str = _g.SKILL_TYPE
#: The metadata key whose comma-separated value is the fact's `keywords` (R9).
KEYWORDS_KEY: str = _g.KEYWORDS_KEY
#: #301: the metadata key whose `|`-separated value is the skill's trigger phrases (the one the
#: installer stamps; `skillinstall.TRIGGERS_KEY` is the same string).
TRIGGERS_KEY: str = _g.TRIGGERS_KEY
#: #301: the switch for firing on one, read with the `BANTAMKIT_SKILL_AUTO` parse.
TRIGGERS_ENV: str = _g.TRIGGERS_ENV
#: #301: the most trigger phrases a skill has (`skillmine.TRIGGERS_TOP` is the same number).
TRIGGERS_TOP: int = _g.TRIGGERS_TOP
#: Set by the #301 ship-bar measurement (plan Task 8): True iff precision@inject passed.
TRIGGERS_DEFAULT: bool = _g.TRIGGERS_DEFAULT

#: One pool walk's offered skills, in listing order, and each one's trigger phrases (#302).
Offer = tuple[list[Fact], dict[str, list[tuple[str, ...]]]]


def skill_roots(project_store: Path | str, home: Path | str) -> list[Path]:
    """The layer's roots for a project store: its `.bantamkit/skills`, then the user's."""
    return [Path(p) for p in _g.skill_roots(os.fspath(project_store), os.fspath(home))]


def promoted_names(home: Path | str) -> frozenset[str]:
    """Names `skills-state.json` records as promoted: an entry whose `promoted` is set.

    Set means present, not `null` and not `false`. A state file that cannot be read excludes
    nothing: the layer keeps answering, and the worst case is a promoted skill offered twice.
    """
    return frozenset(_g.promoted_names(os.fspath(home)))


def keywords_of(value: Any) -> list[str]:
    """`metadata.bantamkit-keywords` split on `,`, each stripped, the empty ones dropped."""
    # The generated function answers a fresh list on every call (J94-6P: no copy of it here).
    return _g.keywords_of(value)


def triggers_enabled() -> bool:
    """`BANTAMKIT_SKILL_TRIGGERS`: unset or blank is `TRIGGERS_DEFAULT`; else on iff in `ON`."""
    return bool(_g.triggers_enabled())


def triggers_of(value: Any) -> list[tuple[str, ...]]:
    """`metadata.bantamkit-triggers` split on `|`, each phrase split on spaces; empties dropped.

    A phrase of fewer than two tokens is dropped: the miner never writes one (#301). At most
    `TRIGGERS_TOP` phrases are kept, the first in file order after that filter: the miner never
    writes more, and a hand-edited file must not buy more matching work or more ways in.
    """
    return [tuple(phrase) for phrase in _g.triggers_of(value)]


#: A walk's list as the generated `candidates` answered it, its `Fact`s, and (once `offer` has
#: asked) its trigger phrases as the reference's `{name: [tuple, ...]}`.
_Faces = tuple[Any, tuple[Fact, ...], "dict[str, list[tuple[str, ...]]] | None"]


def _phrases_out(triggers: Any) -> dict[str, list[tuple[str, ...]]]:
    return {name: [tuple(ph) for ph in phrases] for name, phrases in triggers}


def _shadow_in(shadow: Any) -> Any:
    return _g._EMPTY if not shadow else _JsSet(list(shadow))


@_bare_methods
class SkillStore:
    """A read-only layer over `roots`: the methods `Memory` calls on a layer, and no write."""

    def __init__(self, roots: Sequence[Path | str], home: Path | str | None = None):
        self.roots = [Path(r) for r in roots]
        # The store's identity for the queries sidecar and the unreadable-layer report.
        self.root = self.roots[0]
        self._home = None if home is None else Path(home)
        self._core = _g.SkillStore(
            [str(r) for r in self.roots], None if self._home is None else str(self._home)
        )
        object.__setattr__(self._core, "_bk_shim", self)
        self._faces: _Faces | None = None

    @classmethod
    def _of(cls, core: Any) -> SkillStore:
        """The Python face of a generated `SkillStore` the generated component built."""
        shim = cls.__new__(cls)
        shim.roots = [Path(r) for r in core.roots]
        shim.root = Path(core.root)
        shim._home = None if core.home is None else Path(core.home)
        shim._core = core
        shim._faces = None
        object.__setattr__(core, "_bk_shim", shim)
        return shim

    def _state_home(self) -> Path:
        return Path(self._core.stateHome())

    def index(self) -> Any:
        """This layer keeps no hot index (see the module docstring)."""
        return self._core.index()

    # ------------------------------------------------------------------ the files

    def _listing(self) -> list[Path]:
        """Every `<root>/<dir>/SKILL.md`, roots in order, directories in code-point order."""
        return [Path(p) for p in self._core.listing()]

    def _read(self, path: Path) -> Fact:
        """One `SKILL.md` as a `Fact`; raises `BantamError` with the `malformed skill` sentence."""
        return _fact_out(self._core.read(str(path)))

    def candidates(
        self, skipped: list[dict[str, str]] | None = None, shadow: Any = frozenset()
    ) -> list[Fact]:
        """Every offered skill, in listing order; the promoted and the shadowed left out.

        A skill that cannot be offered, and the second one claiming a name, go to `skipped`.
        """
        got = self._core.candidates(_undefined(skipped), _shadow_in(shadow))
        facts = [_fact_out(d) for d in got]
        # J94-6P: the walk's own list (the generated `candidates` keeps it as its `offered`) and
        # its Python faces, so `offer` answers these same `Fact`s while that walk is the offer.
        self._faces = (got, tuple(facts), None)
        return facts

    def offer(self) -> Offer:
        """What the last `candidates` walk offered, and each offered skill's trigger phrases."""
        # J94-6P: the offer is the last walk's (the generated `candidates` keeps its list as
        # `offered`), converted once per walk: the `Fact`s this shim's own `candidates` answered,
        # or, after a walk it did not convert (a `pool`, a `lookup`, the generated component's),
        # that walk's facts converted here on the first `offer`. As in the hand-written layer,
        # each call answers a new list and a new dict, and the phrase lists are the layer's own.
        walk = self._core.offered
        faces = self._faces
        if faces is None or faces[0] is not walk:
            offered, triggers = self._core.offer()
            facts, phrases = tuple(_fact_out(d) for d in offered), _phrases_out(triggers)
        else:
            facts, phrases = faces[1], faces[2]
            if phrases is None:
                phrases = _phrases_out(self._core.offer()[1])
        self._faces = (walk, facts, phrases)
        return list(facts), dict(phrases)

    @staticmethod
    def fire(tokens: Sequence[str], shown: Collection[str], offer: Offer) -> Fact | None:
        """The one skill a trigger phrase names in `tokens`: longest match, then name (#301).

        A trigger fires when it occurs as a contiguous run of `tokens`. A skill in `shown` never
        fires, nor a promoted or a shadowed one: `offer` is what the recall's own pool walk
        offered (`offer()`), which left those out. No file is read (#302).
        """
        offered, triggers = offer
        # The generated `fire` reads a fact's `name` alone and answers the one it was handed.
        held = [{"name": f.name} for f in offered]
        phrases = _JsMap([[name, [list(ph) for ph in phs]] for name, phs in triggers.items()])
        got = _g.SkillStore.fire(list(tokens), _JsSet(list(shown)), [held, phrases])
        if got is None:
            return None
        return next(f for f, d in zip(offered, held, strict=True) if d is got)

    def count(self) -> int:
        """How many skill directories the roots list; 0 when none is there."""
        return int(self._core.count())

    # ------------------------------------------------------------------ the recall surface

    def pool(
        self,
        q: list[str],
        skipped: list[dict[str, str]] | None = None,
        shadow: Any = frozenset(),
        every_row: bool = False,
    ) -> Pool:
        """This layer's share of a pooled recall, the `shadow` names taken out before scoring."""
        got = self._core.pool(list(q), _undefined(skipped), _shadow_in(shadow), every_row)
        return _pool_out(got)

    def resolve(self, pool: Pool, row: int) -> Fact | None:
        """The fact a row stands for: the files answered, so the pool holds it."""
        assert pool.facts is not None
        return pool.facts[row]

    def lookup(
        self, name: str, stamp: bool = False, skipped: list[dict[str, str]] | None = None
    ) -> Fact | None:
        """The offered skill named exactly `name`, or `None`. `stamp` never writes."""
        got = self._core.lookup(name, stamp, _undefined(skipped))
        return None if got is None else _fact_out(got)

    def archived_recall(self, query: str, k: int, exclude: Any = ()) -> list[Fact]:
        """A skill has no archive this layer reads."""
        return [_fact_out(d) for d in self._core.archivedRecall(query, k, list(exclude))]

    @contextmanager
    def snapshot(self) -> Iterator[None]:
        """Nothing to pin: nothing here is ever written by recall."""
        yield


__all__ = [
    "KEYWORDS_KEY",
    "SKILL_LAYER",
    "SKILL_TYPE",
    "TRIGGERS_DEFAULT",
    "TRIGGERS_ENV",
    "TRIGGERS_KEY",
    "TRIGGERS_TOP",
    "Offer",
    "SkillStore",
    "keywords_of",
    "promoted_names",
    "skill_roots",
    "triggers_enabled",
    "triggers_of",
]
