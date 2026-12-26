"""Path references in fact text, resolved against the repo (#200, E4).

Generated since #316 G7 (J95-1C): the body is `bantamkit._generated.refs`, compiled by
crabpot from `runtime-ts/src/touch/refs.ts`, whose header holds the rules. This module is the
Python surface its Python callers (the `touch/recallfile` shim, the `bantamkit.touch` package, the
tests and tools; the generated hook dispatch calls the generated module directly since J95-7B)
import.

`extract_refs` finds the raw references a text names: a match of `REF_RE` that holds a `/` or
ends in `.<letter>[A-Za-z0-9]{0,7}`, with a `:line` / `:a-b` suffix dropped and a `#symbol`
kept as `path#symbol`. Every URL span is blanked first, so a URL is never a path. A bare name
with no extension and no `/` (`Makefile`, `README`) is never a reference: matching every
capitalised word against `git ls-files` would guess.

`resolve_ref` turns a raw reference into one tracked path through `FileSet.matches` and the
repo's renames (a `dict`); `shortest_suffix` is the inverse: the fewest trailing components that
still resolve to exactly that path.

ASCII classes only, and `REF_RE`'s source text is the TypeScript's: the two runtimes' regex
engines disagree on Unicode classes (`\\w` takes Thai letters in Python and not in JavaScript).
`REF_RE` and `URL_RE` are the generated module's own, as the `re` patterns it runs.

`touch-refs` compares the two runtimes.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

from bantamkit._generated import refs as _generated

__all__ = [
    "FileSet",
    "REF_RE",
    "RENAME_HOPS",
    "URL_RE",
    "extract_refs",
    "fact_refs",
    "resolve_ref",
    "shortest_suffix",
]

REF_RE: re.Pattern[str] = _generated.REF_RE.program.fast
URL_RE: re.Pattern[str] = _generated.URL_RE.program.fast
RENAME_HOPS = int(_generated.RENAME_HOPS)

extract_refs = _generated.extract_refs


def fact_refs(description: str, keywords: Iterable[str], body: str) -> list[str]:
    """`extract_refs` over the description, each keyword, then the body, deduped in that order."""
    return _generated.fact_refs(description, list(keywords), body)


class FileSet(_generated.FileSet):
    """The tracked files of a repo, repo-relative with `/` separators: the generated class, built
    from any iterable of paths. `files` is the generated set (`in` and `len` work on it)."""

    def __init__(self, files: Iterable[str]) -> None:
        super().__init__(list(files))


def resolve_ref(
    raw: str, fs: FileSet, renames: dict[str, str], top: str
) -> tuple[str, str | None] | None:
    """`(path, symbol)` for one raw reference; `None` when it is missing or ambiguous."""
    got = _generated.resolve_ref(raw, fs, renames, top)
    return None if got is None else (got[0], got[1])


def shortest_suffix(path: str, fs: FileSet) -> str:
    """The fewest trailing components `s` with `fs.matches(s) == [path]`; else the full path."""
    return _generated.shortest_suffix(path, fs)
