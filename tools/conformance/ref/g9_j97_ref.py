"""Reference side of J97-1's direct calls (`tools/conformance/lib/g9_j97.mjs`, #316 G9 prep).

    {"calls": [{"fn": "compare" | "status" | "install", "args": [...]}, ...]}
        -> {"results": [{"ok": value} | {"threw": "<class name>"}, ...]}

`install` is `hostinstall.install(host, command, args, force=True)`, answered with the report; its raise
carries the message too (`{"threw": ..., "message": ...}`; J97-L, the owner's rulings on its
refusal sentences).

`compare` is `selfupdate.compare_versions(installed, latest)`; `status` is
`updatecheck.update_status(installed, key, Path(path), command)` answered as `[state, line]`.
A raise is DATA (its class name), never this script's failure: `run.mjs` stops the whole harness
on a reference script's non-zero exit. The checkout's own `runtime-py/src` goes first on
`sys.path` (RB-P55: a worktree has no install of its own).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import hostinstall, selfupdate, updatecheck


def call(fn: str, args: list):
    if fn == "compare":
        return selfupdate.compare_versions(args[0], args[1])
    if fn == "status":
        status = updatecheck.update_status(args[0], args[1], Path(args[2]), args[3])
        return [status.state, status.line]
    if fn == "install":
        return hostinstall.install(args[0], args[1], args[2], force=True)
    raise ValueError(f"unknown fn {fn!r}")


def main() -> None:
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    results = []
    for c in payload["calls"]:
        try:
            results.append({"ok": call(c["fn"], c["args"])})
        except Exception as exc:  # noqa: BLE001 - the class is the datum
            threw = {"threw": type(exc).__name__}
            if c["fn"] == "install":
                threw["message"] = str(exc)
            results.append(threw)
    sys.stdout.write(json.dumps({"results": results}) + "\n")


if __name__ == "__main__":
    main()
