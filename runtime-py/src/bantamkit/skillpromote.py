"""Promotion and demotion of a learned skill (#206 Task 9, X8 second half).

**Generated, not hand-written (#316 G6, J94-8).** Every rule is
`bantamkit/_generated/skillpromote.py`, compiled from `runtime-ts/src/skillpromote.ts` by
crabpot (`docs/porting.md`, *Generated modules*; do not edit it, regenerate it); the
TypeScript is the documentation. This module is the
SHIM: it keeps the Python surface the hand-written module had, converted at every crossing (paths
taken as `str` or `os.PathLike`, `link_path` a `Path`, `PromoteResult` a dataclass, a
`skillhost.Gathered` handed over as the generated one, the generated refusals raised as this
module's `PromoteError`, `skillinstall.InstallError` and `skillfile.SkillFileError`).

A skill bantamkit installed lives in `.bantamkit/skills/<name>` and reaches the agent through
the `[skill]` recall layer, which costs no standing context. PROMOTION gives it a native link
the host loads every session:

    <base>/.claude/skills/<name>  ->  <base>/.bantamkit/skills/<name>

`<base>` is the directory that holds the skill's `.bantamkit` (the home for a user-level skill,
the project top for a project-level one), so the link is the RELATIVE path
`../../.bantamkit/skills/<name>`: the same bytes on every machine, and a project's link still
resolves after the checkout moves. Where the platform refuses a symlink for want of a right
(`EPERM`, `EACCES`, or Windows error 1314 without Developer Mode) the directory is COPIED
instead, built in a temp dir beside the target and renamed into place, and the copy's tree
hash is recorded so a later demotion can tell whether anyone changed it. Any other failure
(a missing parent, say) is refused, never copied.

THE ORDER OF REFUSALS (each a fixed sentence, `PromoteResult.reason`): the name is not an
installed skill; its source has no SKILL.md; the host is not Claude Code (`skillhost`'s Null
adapter: no skill directory to link into); the link path already holds something that is not
this skill's link (never overwritten); the catalogue budget. A link that is already this
skill's answers ok without writing anything.

THE BUDGET (user ruling Q4, 2026-10-27). Promotion is the only step that costs standing
context, so it alone is refused when the summed `description` bytes of every enabled skill the
host would load, with this one added, would exceed `BUDGET_DEFAULT` (8192) bytes, or the
`BANTAMKIT_SKILL_BUDGET` env value (a run of ASCII digits; anything else is the default). At
exactly the budget it passes. The sum is #205's own measure (`skillaudit.audit_roots`) over
the gatherer's roots, PLUS every symlinked skill directory directly inside the project and user
skills roots (written when the audit never walked into a symlinked directory; since #245 it
does, and counts one skill per real directory, so these extra roots add nothing twice), PLUS the
candidate. Roots are re-read at every call, so a
promotion made earlier in the same run is counted.

STATE. `skills-state.json` `skills[<name>].promoted` = `{at, link, mode}` (+ `tree_sha256`
for a copy). The `[skill]` layer reads that key live and leaves a promoted skill out; demotion
deletes it and the skill is back in the layer. `promote_step` records a refusal as
`promote_refused = {at, reason}` and does not try that skill again the same UTC day.

DEMOTION removes the link (or the copy, only while its tree hash still matches) and never
touches the source in `.bantamkit/skills`.

REFRESH (#244). A symlink follows its source by itself; a COPY does not, so every path that
rewrites a live source (`new_version`, so an approved change too; a rollback; `undo`) calls
`refresh_copy` after its write. The copy is rebuilt from the source while its tree hash still
matches the recorded one, and the record takes the new hash; a copy changed after promotion is
left as it is, and the caller's sentence says so (`; left the promoted copy at ...`).

Promotion is automatic in the daily run (`promote_step`, Q5 default): a live skill with at
least `PROMOTE_USES` uses in the last `PROMOTE_DAYS` days; the caller counts the uses (R10).
Like the automatic installs and edits, it follows `BANTAMKIT_SKILL_AUTO`
(`skillinstall.auto_enabled`, OFF by default in 0.37.0; job73 ruling): with the switch off,
`promote_step` promotes nothing and records nothing as refused. `promote` itself (what
`skill_propose promote <name>` calls) never reads the switch, because the person asked.

`runtime-ts/src/skillpromote.ts` is the port; `tools/conformance/suites/skill-promote.mjs`
compares the two.
"""

from __future__ import annotations

import errno
import os
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from crabpot_runtime import _JS_UNDEFINED, _JsTypeError

from bantamkit import skillfile as _sf
from bantamkit import skillhost as _sh
from bantamkit._generated import skillpromote as _g
from bantamkit.skillfile import SkillFileError
from bantamkit.skillhost import Gathered

__all__ = [
    "BUDGET_DEFAULT",
    "BUDGET_ENV",
    "CANDIDATE_LABEL",
    "MODE_COPY",
    "MODE_SYMLINK",
    "NO_RIGHT",
    "PROMOTE_DAYS",
    "PROMOTE_USES",
    "PromoteError",
    "PromoteResult",
    "Symlink",
    "WIN_PRIVILEGE",
    "catalogue_bytes",
    "demote",
    "link_path",
    "promote",
    "promote_step",
    "record_refusal",
    "refresh_copy",
    "skill_budget",
    "tree_hash",
]

PROMOTE_USES = _g.PROMOTE_USES
PROMOTE_DAYS = _g.PROMOTE_DAYS
BUDGET_ENV = _g.BUDGET_ENV
BUDGET_DEFAULT = _g.BUDGET_DEFAULT
MODE_SYMLINK = _g.MODE_SYMLINK
MODE_COPY = _g.MODE_COPY
#: Windows `ERROR_PRIVILEGE_NOT_HELD`: a symlink without Developer Mode or admin rights.
WIN_PRIVILEGE = _g.WIN_PRIVILEGE
#: The symlink failures that mean "no right to link here": the directory is copied instead.
NO_RIGHT = (errno.EPERM, errno.EACCES)
CANDIDATE_LABEL = _g.CANDIDATE_LABEL

Symlink = Callable[[str, str], None]


class PromoteError(SkillFileError):
    """Demotion refuses; the message is the sentence."""


@dataclass(frozen=True)
class PromoteResult:
    ok: bool
    mode: str | None
    reason: str

    def as_dict(self) -> dict[str, Any]:
        return {"mode": self.mode, "ok": self.ok, "reason": self.reason}


def _raise_python(e: BaseException) -> None:
    """A generated refusal as the Python surface's: `PromoteError`, `InstallError`, then
    `skillfile`'s own conversion (`SkillFileError`, a JS `TypeError` as a plain one)."""
    from bantamkit._generated import skillinstallcore as _gi

    if isinstance(e, _g.PromoteError):
        raise PromoteError(str(e)) from None
    if isinstance(e, _gi.InstallError):
        from bantamkit.skillinstall import InstallError

        raise InstallError(str(e)) from None
    _sf._raise_python(e)


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except (_sf._g.SkillFileError, _JsTypeError) as e:
        _raise_python(e)
        raise


def _path(p: Any) -> Any:
    return p if p is None or type(p) is str else os.fspath(p)


def _gathered_in(g: Gathered | None) -> Any:
    """A `skillhost.Gathered` as the generated one (None stays None)."""
    if g is None:
        return None
    return _sh._g.Gathered(
        g.host,
        [[label, p] for label, p in g.roots],
        list(g.enabled),
        None if g.versions is None else dict(g.versions),
        dict(g.sources),
        None if g.usage is None else g.usage._js(),
    )


def _symlink_seam(symlink: Symlink | None) -> Any:
    """A caller's symlink function as the generated module calls it: a Windows
    `ERROR_PRIVILEGE_NOT_HELD` (`winerror` 1314, which CPython reports with errno EINVAL) raised
    as the EPERM libuv maps it to, so the copy fallback reads it as Node does."""
    if symlink is None:
        return None

    def call(target: str, link: str) -> None:
        try:
            symlink(target, link)
        except OSError as e:
            if getattr(e, "winerror", None) == WIN_PRIVILEGE:
                raise PermissionError(errno.EPERM, os.strerror(errno.EPERM), link) from e
            raise

    return call


def _opts(symlink: Symlink | None, gathered: Gathered | None) -> dict[str, Any]:
    return {"symlink": _symlink_seam(symlink), "gathered": _gathered_in(gathered)}


def _rewrite_seam(rewrite: Callable[[Path, dict[str, bytes]], None]) -> Any:
    """A caller's directory rewrite as the generated `refreshCopy` calls it."""

    def call(target: str, files: Any, *_: Any) -> Any:
        return rewrite(Path(target), {k: bytes(v) for k, v in files.items()})

    return call


def skill_budget() -> int:
    """`BANTAMKIT_SKILL_BUDGET` when it is a run of ASCII digits, else `BUDGET_DEFAULT`."""
    return _g.skill_budget()


def link_path(source: Path | str) -> Path:
    """`<base>/.claude/skills/<name>` for a source at `<base>/.bantamkit/skills/<name>`."""
    return Path(_g.link_path(_path(source)))


def tree_hash(root: Path | str) -> str:
    return _call(_g.tree_hash, _path(root))


def _code(e: OSError) -> str:
    return errno.errorcode.get(e.errno, "EUNKNOWN") if isinstance(e.errno, int) else "EUNKNOWN"


def _no_right(e: OSError) -> bool:
    return getattr(e, "winerror", None) == WIN_PRIVILEGE or e.errno in NO_RIGHT


def catalogue_bytes(
    gathered: Gathered, home: Path | str, cwd: str | None, candidate: Path | str | None
) -> int:
    """The catalogue's description bytes the way #205 measures them, with the symlinked skill
    directories of the project and user roots, and `candidate` (a skill directory), added."""
    return _call(
        _g.catalogue_bytes, _gathered_in(gathered), _path(home), _path(cwd), _path(candidate)
    )


def promote(
    name: str,
    home: Path | str,
    cwd: str | None,
    now: str,
    budget: int | None = None,
    *,
    symlink: Symlink | None = None,
    gathered: Gathered | None = None,
) -> PromoteResult:
    got = _call(_g.promote, name, _path(home), _path(cwd), now, budget, _opts(symlink, gathered))
    return PromoteResult(got["ok"], got["mode"], got["reason"])


def record_refusal(home: Path | str, name: str, now: str, reason: str) -> None:
    """Record a refused promotion on `name` (`promote_refused`); not retried the same UTC day."""
    _call(_g.record_refusal, _path(home), name, now, reason)


def refresh_copy(
    name: str,
    home: Path | str,
    rewrite_dir_atomic: Callable[[Path, dict[str, bytes]], None] | None = None,
) -> str | None:
    """Bring the COPY a promotion made of `name` up to its source's current files (#244); None
    when there is nothing to say, the sentence when the copy was left as it is."""
    seam = _JS_UNDEFINED if rewrite_dir_atomic is None else _rewrite_seam(rewrite_dir_atomic)
    return _call(_g.refresh_copy, name, _path(home), seam)


def demote(name: str, home: Path | str) -> str:
    """Remove the native link (a copy only while unchanged); the source is never touched."""
    return _call(_g.demote, name, _path(home))


def promote_step(
    state: dict[str, Any],
    uses: Mapping[str, int],
    home: Path | str,
    cwd: str | None,
    now: str,
    budget: int | None = None,
    *,
    symlink: Symlink | None = None,
    gathered: Gathered | None = None,
) -> list[str]:
    """Promote every live skill with `PROMOTE_USES` uses in the last `PROMOTE_DAYS`; events.
    `state` is replaced in place by the state written."""
    return list(
        _call(
            _g.promote_step,
            state,
            dict(uses),
            _path(home),
            _path(cwd),
            now,
            budget,
            _opts(symlink, gathered),
        )
    )
