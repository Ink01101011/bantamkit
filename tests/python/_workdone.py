"""Writes down in `home` that the units under `root` ended a run on this machine, as
`workflow_complete` does (`runtime-ts/test/_workdone.mjs` is the same helper)."""

from __future__ import annotations

import json
from pathlib import Path

from bantamkit._generated import skillminecore as _g


def done_here(home: Path, root: Path) -> None:
    lines = []
    for piece in _g.shiftwork_pieces(str(root)):
        work, title = _g.work_marks(piece)
        lines.append(json.dumps({"ts": "2026-10-10T00:00:00Z", "work": work, "title": title}))
    log = home / ".bantamkit" / _g.WORK_LOG
    log.parent.mkdir(parents=True, exist_ok=True)
    log.write_text("".join(line + "\n" for line in lines), encoding="utf-8")
