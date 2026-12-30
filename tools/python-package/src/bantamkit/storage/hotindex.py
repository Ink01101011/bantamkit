"""The hot index: what a recall reads of one source, derived from its files (#204, S1/S3).

**Generated, not hand-written (#316 G4, J90-2).** Every rule is `bantamkit/_generated/hotindex.py`,
compiled from `runtime-ts/src/storage/hotindex.ts` by crabpot (`docs/porting.md`, *Generated
modules*), with `rowindex`, `indexhead`, `rowparts` and `rowpatch` beside it; the TypeScript is the
documentation of the layout (the head, the sixteen postings parts, the documents in parts of 128
rows, when a refresh is fresh, patched or rebuilt). A document keeps its ROW while it is there and a
row whose name is `""` is free, so `cols()` and `segments()` speak of rows, in no order. This module
is the SHIM: `HotIndex` keeps the Python surface it had (snake_case methods, `Path` attributes,
dicts where the generated class answers Maps, `parse_file`'s `(doc, reason)` pair, `ValueError`
for an unknown kind or mode), converted at every crossing; the module's functions and constants
are the generated ones under their Python names; `no_gc` is Python-only (`docs/porting.md`).

The generated store builds its own `HotIndex` (the generated class) and `MemoryStore.index()`
answers it through this shim (`HotIndex._of`), so a Python caller and the store read one index.

`dumps` stays hand-written here: it is the shared serialisation the UNGENERATED modules write with
(`touch.graph`, `skillreport`, the conformance refs) -- `json.dumps(..., ensure_ascii=False,
sort_keys=True, separators=(",", ":"))`, which the generated `dump_index` reproduces over the
index's own data. (J90-3 retired `_loads` / `_iso`, the hand-written cold index's reader and stamp:
the cold index is generated now.)
"""

from __future__ import annotations

import gc
import json
import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Literal

from crabpot_runtime import _JsMap

from bantamkit._generated import hotindex as _g
from bantamkit._generated import indexhead as _head
from bantamkit._generated.rowparts import CODE_KEYWORDS, CODE_NAME

from .. import stdlib312 as _stdlib312

__all__ = [
    "DUPLICATE",
    "FAMILIES",
    "FULL_REFRESH_EVERY_S",
    "HEAD_KEYS",
    "HotIndex",
    "INDEX_DIR_ENV",
    "INDEX_VERSION",
    "Kind",
    "Result",
    "SEG",
    "SHARDS",
    "TAIL_KEYS",
    "decode",
    "dumps",
    "encode",
    "head_text",
    "no_gc",
    "sha16",
    "shard_of",
]

INDEX_VERSION = _g.INDEX_VERSION
FULL_REFRESH_EVERY_S = _g.FULL_REFRESH_EVERY_S
SHARDS = _g.SHARDS
# Where `MemoryStore.index()` keeps hot indexes instead of `~/.bantamkit/index/`, when set and
# non-empty. Honoured by both runtimes; the test runners and the conformance harness set it.
INDEX_DIR_ENV = _g.INDEX_DIR_ENV
FAMILIES = tuple(_g.FAMILIES)
# What `head_text` reads: the state of an index, its kind and its source. Nothing stands in a second
# half any more.
HEAD_KEYS = (
    "apart",
    "blocks",
    "cols",
    "dir_mtime_ns",
    "full_at",
    "kind",
    "lens_total",
    "loose",
    "posts",
    "skipped",
    "source",
)
TAIL_KEYS: tuple[str, ...] = ()
# One run of a term's segments: its first row, how many rows, and the counts packed in one number.
SEG = 3
DUPLICATE = _g.DUPLICATE

Kind = Literal["facts", "native"]
Result = Literal["fresh", "rebuilt", "patched"]


def sha16(path: Path | str) -> str:
    """The first 16 hex characters of sha256 over the realpath, as UTF-8 (`usage.store_id`)."""
    return _g.sha16(os.fspath(path))


def shard_of(term: str) -> int:
    """The shard a term lives in: the first 32 bits of sha256 over its UTF-8, mod `SHARDS`."""
    return _g.shard_of(term)


def dumps(obj: Any) -> str:
    """The shared serialisation (see the module doc); `hotindex.ts` `dumpIndex` writes the same."""
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def head_text(data: dict[str, Any]) -> str:
    """The head's text, from a dict of `HEAD_KEYS`."""
    state = {**data, "skipped": _JsMap([[k, v] for k, v in data["skipped"].items()])}
    return _head.head_text(state, data["kind"], data["source"])


def decode(names: list[str], seg: Any) -> list[list[Any]]:
    """A term's segments as `[name, field, tf]` rows, in the order of `names`, then of the field."""
    if (
        not isinstance(seg, list)
        or len(seg) % SEG
        or not all(isinstance(x, int) and not isinstance(x, bool) for x in seg)
    ):
        raise ValueError("malformed postings")
    out: list[list[Any]] = []
    for start, count, code in zip(seg[::SEG], seg[1::SEG], seg[2::SEG], strict=True):
        if count < 1 or start < 0 or start + count > len(names) or code < 0:
            raise ValueError("malformed postings")
        keywords, low = divmod(code, int(CODE_KEYWORDS))
        name, description = divmod(low, int(CODE_NAME))
        counts = (("name", name), ("description", description), ("keywords", keywords))
        for row in range(start, start + count):
            out.extend([names[row], field, tf] for field, tf in counts if tf)
    return out


def encode(rows: list[tuple[int, int, int, int]]) -> list[int]:
    """`(row, tf_name, tf_description, tf_keywords)`, rows ascending, as segments."""
    out: list[int] = []
    for row, name, description, keywords in rows:
        code = keywords * int(CODE_KEYWORDS) + name * int(CODE_NAME) + description
        if out and out[-3] + out[-2] == row and out[-1] == code:
            out[-2] += 1
        else:
            out += [row, 1, code]
    return out


@contextmanager
def no_gc() -> Iterator[None]:
    """The cyclic collector off for a block that only ALLOCATES (a parse, a scoring pass).

    Python-only: Node's collector is not the one this tunes (`docs/porting.md`). It would
    otherwise run every 700 allocations and walk the young generation -- and, as the head's 5,000
    docs age into the old generation, all of them -- for containers that hold no cycle.
    Re-enabled on the way out only if it was on on the way in.
    """
    enabled = gc.isenabled()
    gc.disable()
    try:
        yield
    finally:
        if enabled:
            gc.enable()


def _dict(m: Any) -> dict[str, Any]:
    """A Map the generated index answers, as the dict the Python surface answers.

    J90-PF: a plain Map (not a subclass) whose every key is its own tag (`_keys is None`: not
    waiting to be settled, none kept apart) holds that dict already, in order: `dict(m)` of its
    `[key, value]` pairs builds the same one."""
    if type(m) is _JsMap and m._keys is None:
        return dict(m._entries)
    return dict(m)


class HotIndex:
    """The Python face of the generated `HotIndex` (`_js`); see the module doc."""

    def __init__(
        self,
        source: Path | str,
        kind: Kind,
        home: Path | str,
        index_dir: Path | str | None = None,
    ):
        if kind not in ("facts", "native"):
            raise ValueError(f"unknown index kind: {kind!r}")
        self._js = _g.HotIndex(
            os.fspath(source),
            kind,
            os.fspath(home),
            None if index_dir is None else os.fspath(index_dir),
        )
        object.__setattr__(self._js, "_bk_shim", self)
        self._names: tuple[Any, Any] | None = None
        self._persisted: bool | None = None

    @classmethod
    def _of(cls, core: Any) -> HotIndex:
        """The shim over a generated index already built (the one the generated store holds);
        one shim per index, so `store.index()` is the same object each time."""
        held = core.__dict__.get("_bk_shim")
        if held is not None:
            return held
        shim = cls.__new__(cls)
        shim._js = core
        shim._names = None
        shim._persisted = None
        object.__setattr__(core, "_bk_shim", shim)
        return shim

    # ---------------------------------------------------------------- attributes

    @property
    def source(self) -> Path:
        return Path(self._js.source)

    @property
    def kind(self) -> str:
        return self._js.kind

    @property
    def home(self) -> Path:
        return Path(self._js.home)

    @property
    def real(self) -> str:
        return self._js.real

    @property
    def path(self) -> Path:
        return Path(self._js.path)

    @property
    def dir(self) -> Path:
        return Path(self._js.dir)

    @property
    def persisted(self) -> bool:
        """False when the index is held in memory alone; what is set here holds until a refresh."""
        return bool(self._js.persisted) if self._persisted is None else self._persisted

    @persisted.setter
    def persisted(self, value: bool) -> None:
        self._persisted = bool(value)

    # --------------------------------------------------------------------- reads

    def docs(self) -> dict[str, dict[str, Any]]:
        return _dict(self._js.docs())

    def names(self) -> Any:
        """The doc names, from the head: a membership test that reads no doc."""
        ids = self._js.names()
        if self._names is None or self._names[0] is not ids:
            self._names = (ids, _dict(ids))
        return self._names[1].keys()

    def docs_unchecked(self) -> dict[str, Any]:
        return _dict(self._js.docsUnchecked())

    def doc(self, name: str) -> dict[str, Any] | None:
        return self._js.doc(name)

    def cols(self) -> dict[str, list[Any]]:
        return self._js.cols()

    def file_of(self, name: str) -> str | None:
        return self._js.fileOf(name)

    def postings(self) -> dict[str, list[list[Any]]]:
        return _dict(self._js.postings())

    def query(self, terms: Any) -> dict[str, list[list[Any]]]:
        return _dict(self._js.query(list(terms)))

    def segments(self, terms: Any) -> dict[str, list[int]]:
        return _dict(self._js.segments(list(terms)))

    def query_words(self, words: Any) -> dict[str, list[str]]:
        return _dict(self._js.queryWords(list(words)))

    def df(self) -> dict[str, int]:
        return _dict(self._js.df())

    def size(self) -> int:
        """How many docs the index holds: BM25's `n` (`docCount()` in the TypeScript)."""
        return self._js.docCount()

    def lens(self, name: str) -> list[int] | None:
        return self._js.lens(name)

    def lens_total(self) -> list[int]:
        return self._js.lensTotal()

    def avgdl(self) -> float:
        # A float, as the head writes it (`4.0`): `JSON.parse` reads an integral one as 4.
        return float(self._js.avgdl())

    @property
    def skipped(self) -> dict[str, str]:
        return _dict(self._js.skipped)

    @property
    def loose(self) -> list[str]:
        return self._js.loose

    def exists(self) -> bool:
        return bool(_stdlib312.path_exists(self._js))

    def head_print(self) -> str:
        return self._js.headPrint()

    def invalidate(self) -> None:
        self._js.invalidate()
        self._names = None
        self._persisted = None

    def shard_path(self, family: str, i: int) -> Path:
        """The file of postings part `i`. There is no other family: `ValueError`."""
        if family not in FAMILIES:
            raise ValueError(f"no such family: {family!r}")
        return Path(self._js.shardPath(family, i))

    def _loaded(self) -> dict[str, Any]:
        """The held head as the generated index holds it (a test reads its `posts`)."""
        self._js.docCount()
        return self._js.rows.held()

    # ------------------------------------------------------------------- refresh

    def refresh(self, mode: Literal["fast", "full"] = "fast") -> Result:
        if mode not in ("fast", "full"):
            raise ValueError(f"unknown refresh mode: {mode!r}")
        # J90-PF2 (#316 G4): NOT run with the collector off. J90-PF did, and it only moved the
        # collector's work: the allocation counts kept rising while it was off, so the young and
        # middle collections the refresh owed ran in whatever came next (the compiled 3.12 open
        # path paid a 2.6 ms middle collection), and the full one a build triggers ran in the next
        # retention pass instead (9-11 ms there against 2-4); the collector's total over the bench
        # and the sum of its paths were the same or worse (docs/porting.md, *after J90-PF2*). The
        # JSON parses inside a refresh still run with it off, as 9c6bc181's did (`_js_json_parse`).
        self._persisted = None
        return self._js.refresh(mode)

    def parse_file(
        self, path: Path | str, mtime_ns: str, size: int
    ) -> tuple[dict[str, Any] | None, str]:
        """Any one file read as this source reads its own, as a doc stamped `(mtime_ns, size)`,
        or `(None, reason)`; a file whose `name` is not a string is refused here."""
        got = self._js.parseFile(os.fspath(path), mtime_ns, size)
        if isinstance(got, str):
            return None, got
        return got, ""
