"""Layer 1 — a shift-work experiment: what a candidate submitted, and how candidates rank.

#265. Pure functions over values already read, no filesystem, no clock
(`docs/architecture.md`, Layer 1); `shiftwork.py` reads the checkpoint and the ledger and
decides what to refuse.
Spec: `docs/superpowers/specs/2026-11-03-shiftwork-experimentation-design.md`.

J103-D2 (#316 G11): compiled from `runtime-ts/src/experiment.ts` by tools/ts2py
(`_generated/experiment.py`). This module keeps the public names and their Python types: a
score is a `float`, a spend an `int`, `CANDIDATE_DIMENSIONS` a tuple; an int a double cannot
hold exactly reaches the compiled `spent` as the exact BigInt the TypeScript sums, as
`shiftwork.ts` hands one over.
"""

from typing import Any

from ._generated import experiment as _experiment
from ._generated._ts2py_runtime import _JsBigInt

__all__ = ["CANDIDATE_DIMENSIONS", "full_sha", "rank", "score_value", "spent"]

#: The declarable dimensions of `job.experiment.candidate_budget`, in the order refusals read them.
CANDIDATE_DIMENSIONS = tuple(_experiment.CANDIDATE_DIMENSIONS)

_EXACT = 2**53


def full_sha(ref: Any) -> bool:
    """A full SHA-1 or SHA-256 object name, lowercase hex: 40 or 64 characters."""
    return _experiment.full_sha(ref)


def score_value(ref: Any) -> float | None:
    """The score a ref states, or None when it is not a JSON number."""
    value = _experiment.score_value(ref)
    return None if value is None else float(value)


def rank(entries: list[dict[str, Any]], direction: str) -> list[dict[str, Any]]:
    """Validated candidates `[{id, score, sha}]` in pick order: score in `direction`, then id.

    `score` is the reported string; it is compared by `score_value`. `direction` is
    `minimize` or `maximize`. Ties fall to the id, compared as Python compares it, so the
    order is total for string ids and the pick is the first entry. An entry without `score` or
    `id` raises `KeyError`.
    """
    return _experiment.rank(list(entries), direction)


def _exact(line: Any) -> Any:
    if not isinstance(line, dict):
        return line
    return {
        key: _JsBigInt(value)
        if type(value) is int and not -_EXACT <= value <= _EXACT
        else value
        for key, value in line.items()
    }


def spent(lines: list[Any], unit_id: str) -> dict[str, int | None]:
    """What one unit's accounting lines record, `{tokens, wallclock_ms}`.

    Accounting lines only (no `event` key); an `uncommitted` event annuls the unit's line
    just above it, as `jobbudget` counts. A figure that is not a non-negative number counts 0;
    a figure that is not finite makes that dimension None (J93-2F).
    """
    # J103-D7: the lines are copied only when one holds an int past 2**53 (one scan over every
    # value; the compiled `spent` reads the lines and never changes them).
    lines = list(lines)
    ints = [
        value
        for line in lines
        if isinstance(line, dict)
        for value in line.values()
        if type(value) is int
    ]
    if ints and (max(ints) > _EXACT or min(ints) < -_EXACT):
        lines = [_exact(line) for line in lines]
    used = _experiment.spent(lines, unit_id)
    return {key: None if value is None else int(value.value) for key, value in used.items()}
