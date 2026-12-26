"""The touch graph (#200): file -> facts, a #204 derived index; delete it and a load rebuilds it.

Generated since #316 G7 (J95-5): the body is `bantamkit._generated.graph`, compiled by
crabpot from `runtime-ts/src/touch/graph.ts`, whose header holds the rules. This module is
the Python surface its Python callers (the tests, the conformance reference and the recall eval;
the generated hook dispatch calls the generated module directly since J95-7B) import: `TouchGraph`
over a `Repo` and a home `Path`, `load` taking the reference's `(label, store)` / `(label, store,
writable)` layers and answering a `dict`, `build_strong` and `build_weak` answering `dict`s, the
constants Python ints.

`~/.bantamkit/graph/<repo-id>.json` holds two halves, each with its own print:

- `strong`: `path -> [[fact, symbol | None], ...]`, from the facts' `refs` (the hot index's
  slot) resolved against `git ls-files` and the renames. Its print is
  `sha16(dumps([GRAPH_VERSION, repo.head_print, [layer index print, ...]]))`, so a commit, a
  `git add` or a fact write moves it, and a tool call does not.
- `weak`: `path -> fact -> [ts, ...]`, a fact used (`use` row) in the same session within
  `WEAK_SPAN` tool calls of a touch, or inside a bash turn (`from < use.seq <= seq`). Its
  print is the touch log's live size and segment count, so a tool call moves only it.

`load` rebuilds a half only when its print moved, and writes temp-then-rename under the O_EXCL
lock; the bytes are `dumpIndex`'s, so either runtime reads the other's file. ANY failure returns
`None` ("no graph": `w_context` is 0). A read-only layer that cannot be read contributes no
edges; the writable one failing fails the strong half.

Owner ruling 2026-12-04 Q8 (docs/python-1.0.0-migration.md): `sha16_text` never raises on a lone
surrogate, which hashes as U+FFFD (Node's answer; the hand-written module raised
UnicodeEncodeError).

`touch-graph` compares the two runtimes.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsMap, _JsObject

from bantamkit._generated import graph as _generated
from bantamkit.storage.hotindex import HotIndex

from .log import TouchLog
from .refs import FileSet
from .repo import Repo, _plain

__all__ = [
    "GRAPH_VERSION",
    "TouchGraph",
    "WEAK_SPAN",
    "WEAK_TS_MAX",
    "build_strong",
    "build_weak",
    "sha16_text",
]

GRAPH_VERSION = int(_generated.GRAPH_VERSION)
WEAK_SPAN = int(_generated.WEAK_SPAN)
WEAK_TS_MAX = int(_generated.WEAK_TS_MAX)

sha16_text = _generated.sha16_text


def _dict(m: Any) -> dict[Any, Any]:
    """A Map the generated module answers, as a dict in its order."""
    if type(m) is _JsMap and m._keys is None:
        return dict(m._entries)
    return {k: v for k, v in m}


def build_strong(
    layer_refs: list[dict[str, list[str]]], fs: FileSet, ren: dict[str, str], top: str
) -> dict[str, list[list[Any]]]:
    """`path -> [[fact, symbol | None], ...]`: first layer first, then name order, one per pair."""
    return _dict(_generated.build_strong(list(layer_refs), fs, ren, top))


def build_weak(rows: list[dict[str, Any]]) -> dict[str, dict[str, list[str]]]:
    """`path -> fact -> [ts, ...]`, the newest `WEAK_TS_MAX` distinct use timestamps, ascending."""
    return {p: _dict(facts) for p, facts in _dict(_generated.build_weak(list(rows))).items()}


class _Index(_JsObject):
    """A Python index that is not the hot index shim (a test's stand-in: `dir`, `refresh`,
    `head_print`, `docs`) as the generated graph reads one: `dir` a string, `docs` a Map."""

    _js_name = "HotIndex"
    _js_own = frozenset({"dir", "refresh", "headPrint", "docs"})
    _js_own_methods = frozenset({"refresh", "headPrint", "docs"})

    def __init__(self, idx: Any) -> None:
        object.__setattr__(self, "_idx", idx)
        self.dir = os.fspath(idx.dir)

    def refresh(self, mode: str) -> Any:
        return self._idx.refresh(mode)

    def headPrint(self) -> str:  # noqa: N802 - the TypeScript method's name
        return self._idx.head_print()

    def docs(self) -> _JsMap:
        return _JsMap([[n, d] for n, d in self._idx.docs().items()])


class _Store(_JsObject):
    """A layer's store as the generated graph reads one: `index()`, called when the graph asks
    (inside its own `try`); the hot index shim's generated core where the store answers one."""

    _js_name = "Store"
    _js_own = frozenset({"index"})
    _js_own_methods = frozenset({"index"})

    def __init__(self, store: Any) -> None:
        object.__setattr__(self, "_store", store)

    def index(self) -> Any:
        idx = self._store.index()
        if isinstance(idx, HotIndex):
            return idx._js
        if isinstance(idx, _JsObject):
            return idx
        return _Index(idx)


def _layers_in(layers: list[tuple[Any, ...]]) -> list[list[Any]]:
    """The reference's `(label, store)` / `(label, store, writable)` layers as graph.ts's."""
    return [
        [e[0], _Store(e[1]), bool(e[2])] if len(e) > 2 else [e[0], _Store(e[1])] for e in layers
    ]


class TouchGraph:
    def __init__(self, home: Path | str, repo: Repo) -> None:
        self.home = Path(home)
        self.repo = repo
        self._js = _generated.TouchGraph(str(self.home), _plain(repo))
        self.path = Path(self._js.path)
        self.log = TouchLog(self.home, repo.id)

    def weak_print(self) -> str:
        return self._js.weakPrint()

    def strong_print(self, layers: list[tuple[Any, ...]]) -> str:
        return self._js.strongPrint(_layers_in(layers))

    def load(self, layers: list[tuple[Any, ...]]) -> dict[str, Any] | None:
        return self._js.load(_layers_in(layers))
