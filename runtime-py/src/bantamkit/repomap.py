"""Repo map: hand-rolled definition scan, personalised PageRank, byte-budgeted listing.

Roadmap #10. **This is a precision feature and it is not a token saving.** Row 10's own
gate — "build only after #4 shows discovery tokens dominate" — was REFUTED by measurement:
discovery is 4,266.6 k estimated tokens, 33.8 % of tool-result bytes, but **0.114 %** of
3,739,207.9 k real prompt tokens, because 97.8 % of the real bill is `cache_read`. It
ships on an explicit user ruling to build it anyway. Nothing here saves bytes; what it
buys is the right file found sooner.

**No parser, and that is a ruling rather than a shortcut.** Row 10 says "tree-sitter
defs". `runtime-ts` declares exactly one runtime dependency (`@modelcontextprotocol/sdk`)
and the standing ruling is a pure-node `npx` install, so tree-sitter cannot land there.
Landing it in Python ALONE would be strictly worse than landing none: the two runtimes
would extract different definitions from the same file and every conformance case over
this module would become a ruled divergence — the exact failure the two-runtime rule
exists to prevent. tree-sitter is a MECHANISM; row 10's property is "definitions, ranked
by graph centrality, truncated to a budget", and that is what is implemented, the same
way on both sides.

**Every number below was measured before it was chosen**, on this repository's own 235
tracked source files, against a ground truth that is NOT an input to the ranking: with
file F as the focus, where in the ranking do F's own resolved in-repo imports land?
(19 focal files, 83 import pairs; `.shiftwork/notes-job45/J45-9-repomap.md` holds the
commands.) Imports are the yardstick precisely because they are not edges.

Each decision below names the alternative it beat.

- **Edges are name references, never imports.** Import-only edges leave 232 of 235
  files at score exactly 0.0 and have not converged after 40 rounds (L1 3.00e-03);
  adding the 41 import-only edges on top of the reference graph changes no top-10,
  top-20 or top-50 membership. References carry the graph; import resolution is
  per-language module-path logic both runtimes would have to reproduce byte for byte,
  bought for a rank swap between two files already in the top ten.
- **Comments and docstrings are stripped before BOTH the definition scan and the
  reference scan.** Leaving them in: recall@10 0.361, median rank 32. Stripped: 0.578
  and 7. Prose in a docstring — "and", "of", "what", "used" — was being read as a
  reference to whatever file happened to define that name.
- **ECMAScript definitions are taken at column 0 only.** Any-indentation 0.361,
  restricted 0.410 on its own. A local `const` inside a function is not a file's
  identity: 452 of `runtime-ts/src/docread.ts`'s "definitions" were locals, and they
  made it the top-ranked file for a focus on `memory/dream.py`.
- **A name must be defined in EXACTLY ONE file to carry an edge.** Allowing 2 / 3 / 5 / 10
  / any number of definers gives recall@10 0.566 / 0.518 / 0.530 / 0.518 / 0.506 against
  0.614 for one. A name defined in 51 files (`main`) says nothing about which file you
  want. **This is deliberately NOT a named constant.** It was one, and nothing read it —
  the rule lives in `_name_index`'s ambiguity set, so a port that changed the constant
  would have changed nothing, and a number the code ignores is a lie about what is
  configurable.
- **`REFERENCE_DF_MAX_NUM / _DEN = 1/8`** — a name referenced by more than an eighth of
  the scanned files is dropped before it can make an edge. Thresholds
  none / 1/2 / 1/4 / 1/8 / 1/16 / 1/32 / 1/64 give recall@10
  0.614 / 0.614 / 0.687 / **0.735** / 0.627 / 0.554 / 0.229. This is the one knob whose
  curve TURNS rather than merely rising, so the optimum is an optimum and not the end of
  a slope. It is also what makes a hand-maintained list of language builtins unnecessary:
  the most-referenced names in this repository are `from` (224 files), `import` (224),
  `return` (215), `for` (200), `not` (184), `name` (182), `path` (168), `str` (158) — and
  before this filter, `runtime-ts/src/shiftwork.ts` ranked SECOND for a focus on
  `memory/dream.py` purely because it declares `const str` at top level and every Python
  file mentions `str`. The comparison is written as the integer
  `df * REFERENCE_DF_MAX_DEN > files * REFERENCE_DF_MAX_NUM`, so no float enters it, and
  it is floored at `REFERENCE_DF_MAX_DEN` files so that a tree smaller than the
  denominator does not reject every name it holds.
- **`MIN_REFERENCE_LENGTH = 3`.** Lengths 1 / 2 / 3 / 4 / 5 give recall@10
  0.578 / 0.590 / 0.614 / 0.627 / 0.687 — the curve keeps rising, and past 3 it is
  overfitting the yardstick, because 4 and 5 drop real API names (`run`, `key`, `page`,
  `Fact`) to score better on a ground truth built from long private helpers. Three is
  the principled line: one- and two-character names are loop variables.
- **`DAMPING = 0.20`.** 0.10 / 0.20 / 0.30 / 0.50 / 0.85 give recall@10
  0.614 / 0.614 / 0.590 / 0.566 / 0.313. 0.85 is calibrated for global web authority;
  this is a LOCAL query and 0.85 measures three times worse. 0.10 ties 0.20, so the
  larger value is taken — it keeps more of the graph.
- **`ITERATIONS = 30`, with no early stop.** The iteration is affine with linear part
  `damping * (column-stochastic)`, so successive L1 deltas contract by at most `damping`
  each round: after 30 rounds the residual is bounded by `2 * 0.2**30` = 2.1e-21, below
  one ULP of any score. Measured on this repository the vector reaches an EXACT fixed
  point at round 16 and the remaining 14 rounds change no bit. A fixed count is also one
  fewer float comparison for the port to reproduce.

**The ranking is not a dressed-up neighbour count.** Measured over the same 19 focal
files, the top 20 differs from a plain edge-weight sort on 19 of 19, and a mean of 2.0
files per top-20 are files the focus does not reference directly at all.

## Determinism — what `runtime-ts` must reproduce, and the traps that were pinned

PageRank is floating-point iteration and both runtimes must produce the same ranking from
the same tree. IEEE-754 `+`, `*` and `/` on doubles are correctly rounded and identical in
CPython and V8, so bit-identity is achievable — but only if nothing in the loop is allowed
to be clever. Four CPython/JS traps were probed rather than assumed (J45-2 and J45-3 pinned
six others in `dream`; these are numbered on from those):

- **(7) `sum()` over floats is COMPENSATED in CPython and is not in JS.** Measured on
  CPython 3.12.13: `sum([0.1, 0.2, 0.3, 1e16, -1e16])` is `0.6`, an explicit accumulation
  loop over the same list is `0.0`, and node gives `0`. Nothing in this module calls
  `sum()` on floats: every accumulation in `pagerank` is a written-out loop, and
  `test_no_float_summation_or_rounding_in_the_source` reads that function's body to keep
  it that way.
- **(8) `float` -> `str` disagrees in FORM.** `repr(1.0)` is `'1.0'` and `String(1.0)` is
  `'1'`; `1e-07` vs `1e-7`; `1e+16` vs `10000000000000000` — four of six probed values
  differ. **No raw float is ever rendered.** `RepoMap.text` carries no score at all, and
  the structured result carries `rank_units`, an integer.
- **(9) `round()` is banker's in CPython and half-up in JS.** `round(0.5)` is 0 and 2 in
  the two; `round(2.5)` is 2 and 3. Never used. `rank_units` is
  `math.floor(score * SCORE_SCALE)`, and `math.floor` and `Math.floor` agreed on every
  probed value including negatives.
- **(10) `sorted()` on `str` is code-point order; JS's default `Array.sort` is UTF-16
  code-UNIT order**, and the two disagree above the BMP. Every sort here is over paths and
  names and goes through an explicit comparator the port must copy (`_by_code_point`).

Beyond those: the accumulation ORDER is pinned (nodes in sorted order, each node's out-edges
in sorted target order), the contribution is written `score[i] * w / out[i]` and evaluated
strictly left to right, dangling mass goes to the personalisation vector, and the initial
vector IS the personalisation vector. `rank_units` is a second line of defence rather than
the first: because the arithmetic is bit-identical the scores are equal, not merely close,
and quantising then breaking ties by path means a future drift degrades to a stable order
instead of an unstable one.

## The budget is counted in UTF-8 BYTES, and that is stated rather than converted

Row 10 says "1 K-token budget". This module cannot honour that unit honestly. The
repository's exported `tokens()` (`memory/store.py`) is an ASCII-only word split returning
a SET — it is a similarity primitive, not a counter, and it is not a model tokenizer. No
tokenizer exists in either runtime and adding one is a dependency the ruling forbids. So
**the budget is stated, enforced and reported in UTF-8 bytes**, and `DEFAULT_BUDGET` is
4000 — 1 K tokens at the char/4 convention this repository already uses in
`tools/hooks/bantamkit-hook.mjs`. That convention is an ESTIMATE and **its error bar is not
measured here**, because measuring it needs a tokenizer this runtime is not allowed to
have. Bytes are what is enforced; the token figure is a note about where 4000 came from.

The omission footer is deliberately NOT charged to the budget. A budget that can suppress
the disclosure of what it dropped is the defect the footer exists to close.

**Since #316 G8 (J96-3) this module is a shim.** The scanner, the walk, the graph, the rank and
the listing are computed by `bantamkit/_generated/repomap.py`, compiled from
`runtime-ts/src/repomap.ts` by `tools/ts2py`, so a change to any of them is a change to the
TypeScript and a regeneration (`docs/porting.md`, *Generated modules*). The shim keeps the Python
surface: the constants (`SKIP_DIRS` and `OMISSION_ORDER` tuples, `LANGUAGES` a dict),
`Definition`, `Omission`, `RankedFile` and `RepoMap` the frozen dataclasses they were (the
generated plain objects converted at the crossing), `scan_definitions` a tuple,
`reference_names` a set, `build_graph` a dict of dicts, `pagerank` a list of floats, and
`repo_map`'s keyword arguments. `_by_code_point` stays: the conformance reference sorts with it.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass, field  # noqa: F401 (`field`: importable at f32caa4a)
from pathlib import Path

from bantamkit._generated import repomap as _g
from bantamkit._generated._ts2py_runtime import _JsMap, _JsSet, _JsTypeError

# J97-X (S2): the generated module's names as first imported, kept on it. `_resync` sets a name a
# caller rebinds here on the generated module (a constant, or a bridge back into this module), and
# `importlib.reload` re-runs this file against it: every capture below (`_G_*`, the constants, the
# originals `_resync` compares with) must read the generated names, not what a rebinding left there,
# or a reload calls its own bridge (`RecursionError`) and keeps the rebound values. So they are put
# back first, and a reload answers as a fresh import.
for _name, _value in vars(_g).setdefault(
    "__bantamkit_generated__", {k: v for k, v in vars(_g).items() if not k.startswith("__")}
).items():
    if vars(_g).get(_name) is not _value:
        setattr(_g, _name, _value)
del _name, _value

__all__ = [
    "DAMPING",
    "DEFAULT_BUDGET",
    "ITERATIONS",
    "MAX_FILE_BYTES",
    "MIN_REFERENCE_LENGTH",
    "REFERENCE_DF_MAX_DEN",
    "REFERENCE_DF_MAX_NUM",
    "OMIT_BUDGET",
    "OMIT_NO_DEFINITIONS",
    "OMIT_SIZE_CAP",
    "OMIT_UNKNOWN_LANGUAGE",
    "OMIT_PER_FILE_CAP",
    "OMIT_UNREACHABLE",
    "OMIT_UNREADABLE",
    "SCORE_SCALE",
    "Definition",
    "Omission",
    "RankedFile",
    "RepoMap",
    "SKIP_DIRS",
    "MAX_DEFINITIONS_PER_FILE",
    "build_graph",
    "language_of",
    "pagerank",
    "reference_names",
    "repo_map",
    "scan_definitions",
    "select_definitions",
    "strip_noncode",
    "walk_sources",
]

# --- pinned constants (`repomap.ts`; measured in the table above) ------------------------
DAMPING: float = float(_g.DAMPING)
ITERATIONS: int = _g.ITERATIONS
MIN_REFERENCE_LENGTH: int = _g.MIN_REFERENCE_LENGTH
REFERENCE_DF_MAX_NUM: int = _g.REFERENCE_DF_MAX_NUM
REFERENCE_DF_MAX_DEN: int = _g.REFERENCE_DF_MAX_DEN
MAX_DEFINITIONS_PER_FILE: int = _g.MAX_DEFINITIONS_PER_FILE
DEFAULT_BUDGET: int = _g.DEFAULT_BUDGET
SCORE_SCALE: int = _g.SCORE_SCALE
MAX_FILE_BYTES: int = _g.MAX_FILE_BYTES

#: Directory names the walk never descends into.
SKIP_DIRS: tuple[str, ...] = tuple(_g.SKIP_DIRS)

#: Suffix -> dialect. Two dialects only: `python` and `ecma`. The generated module's own dict
#: (J96-X): an entry a caller sets reaches `language_of`, as it reached the hand-written one.
LANGUAGES: dict[str, str] = _g.LANGUAGES

OMIT_UNKNOWN_LANGUAGE: str = _g.OMIT_UNKNOWN_LANGUAGE
OMIT_UNREADABLE: str = _g.OMIT_UNREADABLE
OMIT_SIZE_CAP: str = _g.OMIT_SIZE_CAP
OMIT_NO_DEFINITIONS: str = _g.OMIT_NO_DEFINITIONS
OMIT_UNREACHABLE: str = _g.OMIT_UNREACHABLE
OMIT_PER_FILE_CAP: str = _g.OMIT_PER_FILE_CAP
OMIT_BUDGET: str = _g.OMIT_BUDGET

#: Fixed render order for the footer.
OMISSION_ORDER: tuple[str, ...] = tuple(_g.OMISSION_ORDER)


@dataclass(frozen=True)
class Definition:
    """One definition, at the line it was declared on. `line` is 1-based and counts lines
    of the ORIGINAL file, not of the comment-stripped view: a caller that jumps to it must
    land where the reader would."""

    path: str
    line: int
    kind: str
    name: str


@dataclass(frozen=True)
class Omission:
    """Something the tree holds that the map does not carry, as a COUNT and the fact
    behind it. Never an adjective. `subject` is one of the `OMIT_*` tokens; a renderer that
    meets a token it does not know must still print the count."""

    subject: str
    count: int
    size: int = 0
    facts: tuple[tuple[str, int], ...] = ()


@dataclass(frozen=True)
class RankedFile:
    path: str
    rank_units: int
    definitions: tuple[Definition, ...]
    # The raw double. Reported for a caller that wants it; NEVER rendered, and never the
    # sort key — see trap (8).
    score: float = 0.0


@dataclass(frozen=True)
class RepoMap:
    text: str
    ranked: tuple[RankedFile, ...]
    omissions: tuple[Omission, ...]
    focus: tuple[str, ...]
    nodes: int
    edges: int
    definitions: int
    damping: float
    iterations: int
    budget: int
    per_file: int
    listing_bytes: int
    files_rendered: int = 0
    definitions_rendered: int = 0


def _by_code_point(value: str) -> tuple[int, ...]:
    """Sort key that is code-point order in BOTH runtimes — trap (10); the TypeScript's
    `cmpCodepoint`. The conformance reference sorts its wire sets with it."""
    return tuple(ord(ch) for ch in value)


# --- the crossing: plain JS objects in and out -------------------------------------------


def _definition(d: dict) -> Definition:
    return Definition(d["path"], d["line"], d["kind"], d["name"])


def _definition_js(d: Definition) -> dict:
    return {"path": d.path, "line": d.line, "kind": d.kind, "name": d.name}


def _omission(o: dict) -> Omission:
    return Omission(o["subject"], o["count"], o["size"], tuple((k, v) for k, v in o["facts"]))


def _definitions_js(definitions: dict[str, tuple[Definition, ...]]) -> _JsMap:
    return _JsMap(
        [[path, [_definition_js(d) for d in found]] for path, found in definitions.items()]
    )


def _references_js(references: dict[str, set[str]]) -> _JsMap:
    # Each file's names as the iterable it is: the generated code only iterates them, and a
    # list that names one twice counts it twice, as the hand-written loops did.
    return _JsMap([[path, list(names)] for path, names in references.items()])


# --- Python's answers the TypeScript does not give, kept here (J96-3) ---------------------


def _refuse_nul_root(top: str) -> None:
    # `os.walk` lets `scandir`'s ValueError out (its `onerror` sees only OSError); Node's
    # `readdirSync` throws and `walkSources` catches it, an empty walk. Kept for a direct
    # `walk_sources` call only: the G8 ruling of 2026-12-10 ("Node") names `repo_map`'s root
    # and `files` entries, not this function, which still differs (unruled, J98-3).
    if "\x00" in top:
        os.scandir(top)


def _not_text(value: object) -> None:
    # The hand-written scanner's first operation on a value that is not a `str`, so a wrong
    # argument raises what it raised (the generated code refuses it in ts2py's words).
    if not isinstance(value, str):
        value.replace("\r\n", "\n")  # type: ignore[attr-defined]


def language_of(path: str) -> str | None:
    """The dialect for a path, or `None` when this scanner has no reader for it."""
    if not isinstance(path, str):
        path.rfind(".")  # type: ignore[attr-defined]
    _sync()
    return _GENERATED["language_of"](path)


def strip_noncode(text: str, language: str) -> list[str]:
    """The file's lines with comments and docstrings blanked, one output line per input
    line so line numbers survive (`repomap.ts`, `stripNoncode`)."""
    _not_text(text)
    _sync()
    return list(_GENERATED["strip_noncode"](text, language))


def scan_definitions(text: str, language: str, path: str = "") -> tuple[Definition, ...]:
    """Every definition in `text`, in source order (`repomap.ts`, `scanDefinitions`)."""
    _not_text(text)
    _sync()
    return tuple(_definition(d) for d in _GENERATED["scan_definitions"](text, language, path))


def reference_names(text: str, language: str) -> set[str]:
    """Every identifier of at least `MIN_REFERENCE_LENGTH` characters outside a comment."""
    _not_text(text)
    _sync()
    return set(_GENERATED["reference_names"](text, language)._items)


def walk_sources(root: str | os.PathLike[str]) -> list[str]:
    """Every path under `root`, relative, POSIX, code-point sorted (`repomap.ts`,
    `walkSources`). Directory symlinks are NOT followed."""
    top = os.fspath(Path(root))
    _refuse_nul_root(top)
    _sync()
    return list(_GENERATED["walk_sources"](top))


def build_graph(
    definitions: dict[str, tuple[Definition, ...]],
    references: dict[str, set[str]],
) -> dict[str, dict[str, int]]:
    """`source -> {target: weight}` (`repomap.ts`, `buildGraph`)."""
    _sync()
    edges = _GENERATED["build_graph"](_definitions_js(definitions), _references_js(references))
    return {source: dict(row._entries) for source, row in edges._entries.items()}


def select_definitions(
    definitions: tuple[Definition, ...], references: dict[str, int], limit: int
) -> tuple[Definition, ...]:
    """At most `limit` of a file's definitions, chosen by kind then reach, returned in
    SOURCE order (`repomap.ts`, `selectDefinitions`)."""
    if not isinstance(limit, int):
        # Python's comparisons and slice, as the hand-written function made them: a float
        # limit slices nothing, it raises (JS truncates it).
        if limit <= 0 or len(definitions) <= limit:
            return definitions
        list(definitions)[:limit]
    held = [_definition_js(d) for d in definitions]
    _sync()
    chosen = _GENERATED["select_definitions"](
        held, _JsMap(list(map(list, references.items()))), limit
    )
    if chosen is held:
        return definitions
    return tuple(_definition(d) for d in chosen)


def _is_fraction(value: object) -> bool:
    """A finite float that is not an integer: what the generated `repoMap` refuses for
    `iterations` and `per_file` (`repomap.ts`, `isFraction`)."""
    return isinstance(value, float) and math.isfinite(value) and not value.is_integer()


def _rounds(count: int, damping: object, iterations: object) -> tuple[object, object]:
    """`(damping, iterations)` for the generated rank, raising where the hand-written
    `pagerank` raised: `range(iterations)` of a value that is not an int, then
    `damping * dangling` (a float) in the first round. JS's `round < iterations` and
    `damping * x` take what Python refuses (and `??` reads None as the default)."""
    if count == 0:
        return damping, iterations
    if not isinstance(iterations, int):
        range(iterations)  # type: ignore[call-overload]
    if iterations > 0 and not isinstance(damping, (int, float)):
        damping * 0.0  # type: ignore[operator]
    if not isinstance(damping, (int, float)):
        return DAMPING, iterations
    return damping, iterations


def pagerank(
    nodes: list[str],
    edges: dict[str, dict[str, int]],
    personal: list[str],
    damping: float = DAMPING,
    iterations: int = ITERATIONS,
) -> list[float]:
    """Personalised PageRank, bit-identical to the TypeScript by construction (it is the
    TypeScript, compiled)."""
    nodes = list(nodes)
    damping, iterations = _rounds(len(nodes), damping, iterations)
    rows = _JsMap([[source, _JsMap(list(map(list, row.items())))] for source, row in edges.items()])
    # A JS number the generated code holds as a Python int (an integral double) is the same
    # double; the hand-written function answered floats, so the shim does.
    _sync()
    ranks = _GENERATED["pagerank"](nodes, rows, list(personal), damping, iterations)
    return [float(s) for s in ranks]


# What an omitted option is (the defaults below, fixed when this module is imported); `None` reads
# as the same.
_OPTION_DEFAULTS = (DEFAULT_BUDGET, DAMPING, ITERATIONS, MAX_DEFINITIONS_PER_FILE)


def repo_map(
    root: str | os.PathLike[str],
    focus: list[str] | tuple[str, ...] = (),
    budget: int = DEFAULT_BUDGET,
    files: list[str] | None = None,
    damping: float = DAMPING,
    iterations: int = ITERATIONS,
    per_file: int = MAX_DEFINITIONS_PER_FILE,
) -> RepoMap:
    """Scan `root`, rank its files against `focus`, and render a listing within `budget`
    (`repomap.ts`, `repoMap`). `budget` is UTF-8 BYTES of the listing."""
    # `None` for an option is that option's default, and the answer reports the default (owner
    # ruling G8 of 2026-12-10, "Node": `??` there). v0.40.0 computed with `None` and raised, or
    # echoed it on an empty tree.
    if budget is None:
        budget = _OPTION_DEFAULTS[0]
    if damping is None:
        damping = _OPTION_DEFAULTS[1]
    if iterations is None:
        iterations = _OPTION_DEFAULTS[2]
    if per_file is None:
        per_file = _OPTION_DEFAULTS[3]
    base = Path(root)
    top = os.fspath(base)
    focus_in = [str(f) for f in focus]
    # A NUL in the root or a `files` entry is not refused (owner ruling G8 of 2026-12-10, "Node"):
    # the generated walk catches the listing's ValueError (an empty map) and the scan counts the
    # entry unreadable, as Node does; v0.40.0 let `ValueError` out of `repo_map`.
    if files is None:
        candidates = None
    else:
        candidates = sorted(files, key=_by_code_point)
        # What the hand-written scan raised before it read anything: `language_of` of an entry
        # that is not a `str`.
        for rel in candidates:
            if not isinstance(rel, str):
                rel.rfind(".")
    # A value the hand-written module could not compute with is not handed to the generated
    # one (where `??` reads None as the default and JS coerces the rest); it raises below
    # exactly where the hand-written module raised, or is echoed where that module echoed it.
    numeric = (int, float)
    # A finite `iterations` that is not an integer reaches the generated module, which refuses it
    # where the rank would run (owner ruling G8 of 2026-12-10: one sentence on both runtimes).
    rounds = iterations if isinstance(iterations, int) or _is_fraction(iterations) else 0
    _sync()
    try:
        out = _g.repo_map(
            top,
            {
                "focus": focus_in,
                "budget": budget if isinstance(budget, numeric) else DEFAULT_BUDGET,
                "files": candidates,
                "damping": damping if isinstance(damping, numeric) else DAMPING,
                "iterations": rounds,
                "perFile": per_file if isinstance(per_file, numeric) else MAX_DEFINITIONS_PER_FILE,
            },
        )
    except _JsTypeError as error:
        # The generated refusal is JS's TypeError; Python's face of it is `TypeError` itself.
        refusals = (
            _g.non_integer_refusal("iterations", iterations),
            _g.non_integer_refusal("per_file", per_file),
        )
        if str(error) in refusals:
            raise TypeError(str(error)) from None
        raise
    _rounds(out["nodes"], damping, iterations)
    if out["ranked"]:
        if not isinstance(per_file, numeric):
            per_file <= 0  # type: ignore[operator]  # noqa: B015
        elif not isinstance(per_file, int) and any(
            o["subject"] == OMIT_PER_FILE_CAP for o in out["omissions"]
        ):
            [][:per_file]  # type: ignore[misc]  # noqa: B018
        if not isinstance(budget, numeric):
            0 > budget  # type: ignore[operator]  # noqa: B015
    return RepoMap(
        text=out["text"],
        ranked=tuple(
            RankedFile(
                entry["path"],
                int(entry["rankUnits"]),
                tuple(_definition(d) for d in entry["definitions"]),
                float(entry["score"]),
            )
            for entry in out["ranked"]
        ),
        omissions=tuple(_omission(o) for o in out["omissions"]),
        focus=tuple(out["focus"]),
        nodes=out["nodes"],
        edges=out["edges"],
        definitions=out["definitions"],
        damping=damping,
        iterations=iterations,
        budget=budget,
        per_file=per_file,
        listing_bytes=out["listingBytes"],
        files_rendered=out["filesRendered"],
        definitions_rendered=out["definitionsRendered"],
    )


# --- what a caller may rebind (J96-X) -----------------------------------------------------
#
# Every module-level name of the hand-written module that one of its functions read at call
# time reaches the generated module as it reached the hand-written one: `_sync` hands it each
# constant (converted to the shape the generated code holds) and, for a function a caller has
# rebound here, a bridge the generated code calls by that name (a `[[rebound]]` row each, so the
# compiled module reads it too) that hands the caller's function what the hand-written module
# handed it and converts the answer back. Measured at f32caa4a (`docs/porting.md`, "G8 as it
# stands", J96-X).


def _definitions_py(definitions: _JsMap) -> dict[str, tuple[Definition, ...]]:
    return {
        path: tuple(_definition(d) for d in found) for path, found in definitions._entries.items()
    }


def _references_py(references: _JsMap) -> dict[str, object]:
    return {
        path: set(names._items) if type(names) is _JsSet else names
        for path, names in references._entries.items()
    }


def _language_of_bridge(path: object) -> object:
    return language_of(path)  # type: ignore[arg-type]


def _strip_noncode_bridge(text: object, language: object) -> object:
    return list(strip_noncode(text, language))  # type: ignore[arg-type]


def _scan_definitions_bridge(text: object, language: object, path: object = "") -> object:
    return [_definition_js(d) for d in scan_definitions(text, language, path)]  # type: ignore[arg-type]


def _reference_names_bridge(text: object, language: object) -> object:
    return list(reference_names(text, language))  # type: ignore[arg-type]


def _walk_sources_bridge(root: object) -> object:
    # The hand-written `repo_map` walked `Path(root)`.
    return list(walk_sources(Path(root)))  # type: ignore[arg-type]


def _build_graph_bridge(definitions: _JsMap, references: _JsMap) -> object:
    edges = build_graph(_definitions_py(definitions), _references_py(references))  # type: ignore[arg-type]
    return _JsMap([[source, _JsMap(list(map(list, row.items())))] for source, row in edges.items()])


def _pagerank_bridge(
    nodes: object, edges: _JsMap, personal: object, damping: object, iterations: object
) -> object:
    rows = {source: dict(row._entries) for source, row in edges._entries.items()}
    return list(pagerank(nodes, rows, personal, damping, iterations))  # type: ignore[arg-type]


def _select_definitions_bridge(definitions: object, references: _JsMap, limit: object) -> object:
    held = tuple(_definition(d) for d in definitions)  # type: ignore[attr-defined]
    chosen = select_definitions(held, dict(references._entries), limit)  # type: ignore[arg-type]
    return [_definition_js(d) for d in chosen]


def _cmp_codepoint_bridge(a: object, b: object) -> int:
    """`cmpCodepoint` as the order of a caller's `_by_code_point` key, which every sort of the
    hand-written module keyed on."""
    left, right = _by_code_point(a), _by_code_point(b)  # type: ignore[arg-type]
    return -1 if left < right else 1 if left > right else 0


# The generated module's own value of every name `_sync` may hand it something else for.
_GENERATED = {
    name: getattr(_g, name)
    for name in (
        "MAX_FILE_BYTES",
        "MIN_REFERENCE_LENGTH",
        "REFERENCE_DF_MAX_NUM",
        "REFERENCE_DF_MAX_DEN",
        "SCORE_SCALE",
        "SKIP_DIRS",
        "_SKIP_DIR_SET",
        "LANGUAGES",
        "OMIT_UNKNOWN_LANGUAGE",
        "OMIT_UNREADABLE",
        "OMIT_SIZE_CAP",
        "OMIT_NO_DEFINITIONS",
        "OMIT_UNREACHABLE",
        "OMIT_PER_FILE_CAP",
        "OMIT_BUDGET",
        "OMISSION_ORDER",
        "language_of",
        "strip_noncode",
        "scan_definitions",
        "reference_names",
        "walk_sources",
        "build_graph",
        "pagerank",
        "select_definitions",
        "cmp_codepoint",
    )
}


def _same(value: object) -> object:
    return value


# `(name, convert)`: the generated module holds this module's value of `name`, converted.
_SYNCED = (
    ("MAX_FILE_BYTES", _same),
    ("MIN_REFERENCE_LENGTH", _same),
    ("REFERENCE_DF_MAX_NUM", _same),
    ("REFERENCE_DF_MAX_DEN", _same),
    ("SCORE_SCALE", _same),
    ("LANGUAGES", _same),
    ("OMIT_UNKNOWN_LANGUAGE", _same),
    ("OMIT_UNREADABLE", _same),
    ("OMIT_SIZE_CAP", _same),
    ("OMIT_NO_DEFINITIONS", _same),
    ("OMIT_UNREACHABLE", _same),
    ("OMIT_PER_FILE_CAP", _same),
    ("OMIT_BUDGET", _same),
    ("OMISSION_ORDER", list),
)

# `(name here, generated name, bridge)`: while `name` is not this module's own, the generated
# module calls `bridge` by its name.
_BRIDGED = (
    ("language_of", "language_of", _language_of_bridge),
    ("strip_noncode", "strip_noncode", _strip_noncode_bridge),
    ("scan_definitions", "scan_definitions", _scan_definitions_bridge),
    ("reference_names", "reference_names", _reference_names_bridge),
    ("walk_sources", "walk_sources", _walk_sources_bridge),
    ("build_graph", "build_graph", _build_graph_bridge),
    ("pagerank", "pagerank", _pagerank_bridge),
    ("select_definitions", "select_definitions", _select_definitions_bridge),
    ("_by_code_point", "cmp_codepoint", _cmp_codepoint_bridge),
)

_ORIGINAL = {
    name: globals()[name]
    for name in (*(n for n, _ in _SYNCED), "SKIP_DIRS", *(n for n, _, _ in _BRIDGED))
}


def _sync() -> None:
    """Hand the generated module every name above a caller may have set here."""
    names = globals()
    original = _ORIGINAL
    for name, convert in _SYNCED:
        value = names[name]
        setattr(_g, name, _GENERATED[name] if value is original[name] else convert(value))
    skip = names["SKIP_DIRS"]
    if skip is original["SKIP_DIRS"]:
        _g.SKIP_DIRS = _GENERATED["SKIP_DIRS"]
        _g._SKIP_DIR_SET = _GENERATED["_SKIP_DIR_SET"]
    else:
        # `d not in SKIP_DIRS`: the walk's one question of it, asked of the caller's value.
        _g.SKIP_DIRS = list(skip)
        _g._SKIP_DIR_SET = _JsSet(list(skip))
    for name, target, bridge in _BRIDGED:
        setattr(_g, target, _GENERATED[target] if names[name] is original[name] else bridge)
