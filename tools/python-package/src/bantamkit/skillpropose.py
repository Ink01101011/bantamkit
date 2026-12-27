"""#206 Task 11: the `skill_propose` prompt and the skills SessionStart line.

**Generated, not hand-written (#316 G6, J94-9; the three approves that draft since J105-PT14).**
Every rule is `bantamkit/_generated/skillproposecore.py`, compiled from
`runtime-ts/src/skillproposecore.ts` by crabpot (`docs/porting.md`, *Generated modules*; do
not edit it, regenerate it). This module is the SHIM: it takes paths as `str` or `os.PathLike`,
answers `handoff_path` as a `Path`, raises a generated refusal as the Python surface's, and hands
`render`'s sampler over. `render` is `async` in TypeScript and a plain function here.

THE COMMAND (spec component 5). `/mcp__bantamkit__skill_propose` in Claude Code: a PERSON's
command, served by both MCP servers as a prompt with three optional arguments, `action`
(`list` by default, `approve`, `reject`, `undo`, `promote`, `demote`), `target` (a proposal id,
or a skill name) and `level` (`project` or `user`, X3's override on approve). `render` runs the
action server-side and answers ONE user message: the outcome, never an RPC error. Claude Code
passes a prompt's arguments space-separated in this order, so the routes this module prints
read `/mcp__bantamkit__skill_propose undo <name>`; a value typed as `action=undo` is read too.

APPROVE (X5, R11). A proposal that already holds a gated draft is installed (`auto=False`, so
not on probation, R13). One without walks the server's chain: MCP sampling when the client
declared it, the endpoint when one is configured, then the host agent. A draft that fails the
gate is discarded and logged and does NOT fall through. The host agent gets the bundle, the
drafting instructions and the exact path to write one SKILL.md to (`handoff_path`, under
`~/.bantamkit`, outside every skills root, so the gate never meets the draft twice); the second
approve finds that file, gates it, stamps it and installs it, with `references/evidence.md`
written by the installer from named fields only (X4). Without a Claude Code adapter the
stamped file is printed for the person to place, and nothing is written.

THE LINE (spec component 6). `session_line` names, once, each thing the daily run did that a
person should know (an install, a probation removal or proposal, a promotion, a rollback) and
each newly pending proposal, in at most `LINE_MAX_BYTES` UTF-8 bytes, with the undo route.
What was shown is remembered in `skills-state.json` `surfaced`; nothing new is None and no
write, so SessionStart adds 0 bytes. `BANTAMKIT_SKILL_AUDIT=off` (the miner's switch, Q2)
silences it, as it silences #205's line.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from crabpot_runtime import _JsError

from ._generated import skillproposecore as _g

SKILL_PROPOSE_NAME = _g.SKILL_PROPOSE_NAME
SKILL_PROPOSE_PROMPT_TITLE = _g.SKILL_PROPOSE_PROMPT_TITLE
SKILL_PROPOSE_PROMPT_DESCRIPTION = _g.SKILL_PROPOSE_PROMPT_DESCRIPTION
#: `(name, description)` of the prompt's arguments, all optional, in the order Claude Code
#: fills them from a space-separated command line.
ARGUMENTS = tuple((a[0], a[1]) for a in _g.ARGUMENTS)
ACTIONS = tuple(_g.ACTIONS)
COMMAND = _g.COMMAND
#: The `maxTokens` of the one `sampling/createMessage` request a draft sends.
SAMPLING_MAX_TOKENS = _g.SAMPLING_MAX_TOKENS
#: Where the host agent writes its draft: `~/.bantamkit/skill-handoff/<proposal id>/SKILL.md`.
HANDOFF_DIR = _g.HANDOFF_DIR
LINE_MAX_BYTES = _g.LINE_MAX_BYTES
EMPTY = _g.EMPTY
#: The hand-off name of a tune: never a proposal id (16 hex digits), never a skill name.
TUNE_HANDOFF = _g.TUNE_HANDOFF


def _p(x: Any) -> Any:
    return x if x is None or type(x) is str else os.fspath(x)


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    """A generated step; a generated refusal that escapes it raised as the Python surface's."""
    from bantamkit import skillpromote as _spr

    return _spr._call(fn, *args)


def handoff_path(home: str | Path, cid: str) -> Path:
    return Path(_g.handoff_path(_p(home), cid))


def render_list(home: str | Path) -> str:
    return _call(_g.render_list, _p(home))


def event_item(event: str) -> str:
    """The line's words for one daily event (the strings `skillinstall`/`skillpromote` make)."""
    return _g.event_item(event)


def render_line(items: list[str]) -> str:
    """`[bantamkit] skills: a; b; +k more — <command> lists them.`, at most `LINE_MAX_BYTES`."""
    return _g.render_line(list(items))


def session_line(home: str | Path) -> str | None:
    """One SessionStart line for what `surfaced` has not seen; None, with no write, when nothing
    is new. Never raises."""
    return _g.session_line(_p(home))


Sampler = Callable[[str, str], str]
#: Whether the request being served is cancelled.
Stopped = Callable[[], bool]


def _sent(sampler: Sampler) -> Callable[..., Any]:
    """The sampler as the generated walks call it: behind `*args`, so a default of its own is not
    filled with `undefined`; an `Exception` it raises is raised as a JS `Error`, which the walk's
    bare `catch` takes as "unreachable" (a `BaseException` such as a cancellation still escapes)."""

    def send(*args: Any) -> Any:
        try:
            return sampler(*args)
        except _JsError:
            raise
        except Exception as e:
            raise _JsError(str(e)) from e

    return send


# ------------------------------------------------------------------------------- render


def render(
    action: str | None,
    target: str | None,
    level: str | None,
    home: str | Path,
    cwd: str | None,
    now: str,
    sampler: Sampler | None = None,
    stopped: Stopped | None = None,
) -> str:
    """The text of the one user message `prompts/get skill_propose` answers. Never raises for
    anything a person typed: every refusal is a sentence in the message. `stopped` is asked each
    time a drafter has answered or failed; once it says yes, nothing more is written and
    `skilldraft.Cancelled` is raised."""
    send = None if sampler is None else _sent(sampler)
    given = [] if stopped is None else [lambda *_: stopped()]
    return _call(_g.render, action, target, level, _p(home), _p(cwd), now, send, *given)


# --------------------------------------------------------------------- the SessionStart line


__all__ = [
    "ACTIONS",
    "ARGUMENTS",
    "COMMAND",
    "EMPTY",
    "HANDOFF_DIR",
    "LINE_MAX_BYTES",
    "SAMPLING_MAX_TOKENS",
    "SKILL_PROPOSE_NAME",
    "SKILL_PROPOSE_PROMPT_DESCRIPTION",
    "SKILL_PROPOSE_PROMPT_TITLE",
    "event_item",
    "handoff_path",
    "render",
    "render_line",
    "render_list",
    "session_line",
]
