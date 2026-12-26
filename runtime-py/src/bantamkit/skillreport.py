"""The skill audit as a record and a rendered report, with its disable proposals (#205).

**Generated, not hand-written (#316 G6, J94-9).** Every rule is
`bantamkit/_generated/skillreport.py`, compiled from `runtime-ts/src/skillreport.ts` by
crabpot (`docs/porting.md`, *Generated modules*; do not edit it, regenerate it); the
TypeScript is the documentation. This module is the SHIM: it keeps the Python surface the
hand-written module had, converted at every crossing (paths taken as `str` or `os.PathLike`,
`state_path` a `Path`, `own_roots` a list of tuples, `skillaudit`'s scanned skills and a
`skillhost.Gathered` handed over as the generated ones, whole JS numbers as `int`). The gather
goes through `select_adapter` here, which a test patches (`run_live` hands it in).

`skillhost` gathers, `skillaudit` measures, this decides what to say and what to propose.
K2: it REPORTS and PROPOSES a `settings.json` diff; it never edits the file — nothing in this
module opens a file for writing. A plugin is proposed only when ALL of these hold (spec, "When a
diff is proposed"):

- usage is present (`None` is no measurement, never "nothing was called");
- the transcripts span at least `USAGE_DAYS` days;
- every one of the plugin's counted skills had zero calls in that span.

Skills outside a plugin (`~/.claude/skills`, `<project>/.claude/skills`) cannot be switched off
in settings, so they are reported and never proposed: the grouping takes plugin skills only,
and a proposal needs the settings file that switched its plugin on.

THE DAILY RUN (Task 4). `daily` is what the Retention child calls once a day (K1): it runs
`run_live` and writes `~/.bantamkit/skill-audit.json` as `dumps(record) + "\n"`, temp-then-rename
under `exclusive`, keeping the previous `surfaced` keys that are still findings. `status_line` is
the `skill audit:` line `bantamkit_status` prints. Its `off; ` prefix reads the AUDIT switch
(`BANTAMKIT_SKILL_AUDIT`, Amendment A3), not retention's. Its skill count includes the `layer`
skills and its catalogue bytes do not, so with a layer it says so: `6 skills (3 in bantamkit's
[skill] layer only, not in the bytes), 96 catalogue bytes` (#245, #234 C15).

`runtime-ts/src/skillreport.ts` is the port; `tools/conformance/suites/skill-host.mjs`
compares the two (ops `record`, `render`, `propose`, `daily`, `status`, `child`, `line`).

THE SESSIONSTART LINE (Task 5). `session_line` reads the record and names, in one line of at most
`LINE_MAX_BYTES` bytes, the surfaceable findings whose `surface_key` is not yet in `surfaced`,
then adds those keys, so nothing repeats; with nothing new it returns None and writes nothing.
With `BANTAMKIT_SKILL_AUDIT=off` it returns None and writes nothing, even over an older record that
still holds unseen findings: the switch silences the line too (orchestrator ruling, job73 A6).

THE PROMPT (Task 6). `skill_audit` is the second MCP prompt on both servers: `prompts/get` returns
`render_report(run_live(home, cwd, now)) + "\n\n" + SKILL_AUDIT_PROMPT_TAIL` as one user message.

#206'S SKILLS (spec Component 7: "#205's audit tracks generated skills through
`bantamkit-generated-by`"; job73 C15). `run_live` audits bantamkit's own skills roots too —
`<cwd>/.bantamkit/skills` (`bantamkit-project`) and `~/.bantamkit/skills` (`bantamkit-user`),
those that exist, one root once by real path — placed after `plugins` and before the host's
`project` and `user`, so the dedupe (the later root wins a bare name) keeps the copy the host
loads: a skill promoted by COPY is counted once, at `~/.claude/skills`, and its source is a
`duplicate-skill` omission; a skill promoted by SYMLINK is counted once at its source, because
the audit counts one skill per real directory and bantamkit's roots come first (#245: it follows
any other symlinked skill directory, and counts that one under the link's name). Two lists join
the record:

- `generated`: every counted skill outside a plugin whose `SKILL.md` metadata carries a
  `bantamkit-generated-by` string — bantamkit wrote it — wherever it lives;
- `layer`: every counted skill in a bantamkit root that no host root links to. It is in
  bantamkit's `[skill]` recall layer only, so the host loads none of it: its bytes are NOT in
  `catalogue_bytes`, and no `never-invoked` finding is made for it (its uses are recalls in
  the usage ledger, not the transcripts' `Skill` calls). Its phrases still collide: a trigger
  shared with a host skill is the same ambiguity either way.

The report names both, and marks a generated skill `(generated)` in each finding line. A record
written before this (no `generated` key) renders as it did.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsError, _JsMap

from bantamkit import skillhost as _sh
from bantamkit._generated import skillreport as _g
from bantamkit.skillhost import Gathered, select_adapter  # noqa: F401 - a test reaches it

__all__ = [
    "COMMAND",
    "GATHER_FAILED",
    "GENERATED_KEY",
    "LINE_MAX_BYTES",
    "NOT_APPLIED",
    "NO_ROOTS",
    "OWN_PROJECT",
    "OWN_USER",
    "SKILL_AUDIT_PROMPT_TAIL",
    "STATE_NAME",
    "STATE_VERSION",
    "build_record",
    "daily",
    "own_roots",
    "propose",
    "read_state",
    "render_line",
    "render_report",
    "run_live",
    "session_line",
    "state_path",
    "status_line",
    "surface_key",
    "surfaceable",
]

STATE_NAME = _g.STATE_NAME
STATE_VERSION = _g.STATE_VERSION
NO_ROOTS = _g.NO_ROOTS
GATHER_FAILED = _g.GATHER_FAILED
NOT_APPLIED = _g.NOT_APPLIED
#: Component 7 (#206): the labels of bantamkit's own skills roots, and the stamp that marks a
#: skill bantamkit wrote (`skillinstall.GENERATED_BY` is its value).
OWN_PROJECT = _g.OWN_PROJECT
OWN_USER = _g.OWN_USER
GENERATED_KEY = _g.GENERATED_KEY
_HOST_LOCAL = ("project", "user")

#: The `skill_audit` MCP prompt (#205 Task 6). A PERSON's command (`/mcp__bantamkit__skill_audit`
#: in Claude Code); both servers serve these bytes.
SKILL_AUDIT_PROMPT_TAIL = _g.SKILL_AUDIT_PROMPT_TAIL

LINE_MAX_BYTES = _g.LINE_MAX_BYTES
COMMAND = _g.COMMAND


def _py(v: Any) -> Any:
    """A generated answer as the hand-written module's: a whole float an `int`, a JS Map or a
    plain object a dict, an array a list."""
    if type(v) is float:
        return int(v) if v.is_integer() else v
    if isinstance(v, dict):
        return {k: _py(x) for k, x in v.items()}
    if isinstance(v, _JsMap):
        return {k: _py(x) for k, x in v}
    if isinstance(v, (list, tuple)):
        return [_py(x) for x in v]
    return v


def _path(p: Any) -> Any:
    return p if p is None or type(p) is str else os.fspath(p)


def _gathered_in(g: Gathered) -> Any:
    """A `skillhost.Gathered` as the generated one."""
    return _sh._g.Gathered(
        g.host,
        [[label, os.fspath(p)] for label, p in g.roots],
        list(g.enabled),
        None if g.versions is None else dict(g.versions),
        dict(g.sources),
        None if g.usage is None else g.usage._js(),
    )


def _scanned(s: Any) -> dict[str, Any]:
    """`skillaudit`'s scanned skill as the generated `ScannedSkill` record."""
    return {
        "id": s.id,
        "relpath": s.relpath,
        "directory": s.directory,
        "marketplace": s.marketplace,
        "plugin": s.plugin,
        "version": s.version,
        "description": s.description,
        "name": s.name,
        "router": s.router,
        "omitted": s.omitted,
        "malformed": s.malformed,
        "phrases": list(s.phrases),
        "bytes": s.bytes,
    }


def _thrown(fn: Callable[..., Any], *args: Any) -> Any:
    """A replaced adapter's call; any Python exception it raises is thrown as a JS `Error`, as
    Node's `catch {}` takes whatever is thrown (the hand-written module caught `Exception`)."""
    try:
        return fn(*args)
    except _JsError:
        raise
    except Exception as e:  # noqa: BLE001 - a test's adapter may raise anything
        raise _JsError(str(e)) from e


class _Adapter:
    """A patched `select_adapter`'s answer as the generated module calls it."""

    def __init__(self, adapter: Any) -> None:
        self.host = adapter.host
        self._adapter = adapter

    def gather(self, home: str, cwd: str | None, now_ms: Any) -> Any:
        return _gathered_in(_thrown(self._adapter.gather, home, cwd, now_ms))


def _select_seam(home: str, *_: Any) -> Any:
    """What `run_live` selects the usage adapter with: the generated host adapter unless a caller
    replaced this module's `select_adapter`."""
    fn: Callable[[Any], Any] = globals()["select_adapter"]
    if fn is _sh.select_adapter:
        return _sh._g.select_adapter(home)
    return _Adapter(_thrown(fn, home))


def propose(
    found: list[Any],
    usage: dict[str, int] | None,
    span_days: int,
    sources: dict[str, str],
) -> list[dict[str, Any]]:
    """The plugins to switch off, each with the settings line that would do it.

    `found` is `skillaudit.scan_roots`' answer; `sources` maps an enabled plugin id to the
    settings file its `true` won in (`Gathered.sources`).
    """
    counts = None if usage is None else _JsMap([[k, v] for k, v in usage.items()])
    return _py(_g.propose([_scanned(s) for s in found], counts, span_days, dict(sources)))


def own_roots(home: Path | str, cwd: str | None) -> list[tuple[str, str]]:
    """bantamkit's skills roots that exist: `<cwd>/.bantamkit/skills`, then `~/.bantamkit/skills`;
    a root whose real path was already listed is left out (a cwd at the home)."""
    return [(label, p) for label, p in _g.own_roots(_path(home), _path(cwd))]


def build_record(g: Gathered, now: str, own: list[tuple[str, str]] | None = None) -> dict[str, Any]:
    """The stored record (`skill-audit.json`, written by the daily run), or its error form."""
    mine = [[label, os.fspath(p)] for label, p in (own or [])]
    return _py(_g.build_record(_gathered_in(g), now, mine))


def run_live(home: Path | str, cwd: str | None, now: str) -> dict[str, Any]:
    """Gather and audit now. Never raises: a failure is the error record (spec, "Gather fails")."""
    return _py(_g.run_live(_path(home), _path(cwd), now, _select_seam))


def render_report(record: dict[str, Any]) -> str:
    """The report a person reads: the prompt's body, byte-identical across runtimes."""
    return _g.render_report(record)


def state_path(home: Path | str) -> Path:
    return Path(_g.state_path(_path(home)))


def read_state(home: Path | str) -> dict[str, Any] | None:
    """The stored record, or None: missing, unreadable, not JSON, `version != 1`, or a shape
    the status line cannot print. A None is recomputed by the next day's run."""
    return _py(_g.read_state(_path(home)))


def surface_key(finding: dict[str, Any]) -> str:
    """`kind<TAB>skills,joined<TAB>detail`: what `surfaced` remembers was already shown."""
    return _g.surface_key(finding)


def daily(home: Path | str, cwd: str | None, now: str) -> None:
    """The once-a-day run the Retention child makes (K1). Silent; never raises."""
    _g.daily(_path(home), _path(cwd), now)


def status_line(home: Path | str) -> str:
    """The `skill audit:` line of `bantamkit_status`. Never raises."""
    return _g.status_line(_path(home))


def surfaceable(record: dict[str, Any]) -> list[dict[str, Any]]:
    """Every `high` finding, and `never-invoked` only once usage spans `USAGE_DAYS` days."""
    return list(_g.surfaceable(record))


def render_line(items: list[str]) -> str:
    """Whole items while they fit; a first item that cannot is clipped."""
    return _g.render_line(list(items))


def session_line(home: Path | str) -> str | None:
    """One line for SessionStart, only for what `surfaced` has not seen (K1). Never raises."""
    return _g.session_line(_path(home))
