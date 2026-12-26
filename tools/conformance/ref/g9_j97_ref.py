"""Reference side of J97-1's direct calls (`tools/conformance/lib/g9_j97.mjs`, #316 G9 prep).

    {"calls": [{"fn": "compare" | "status" | "install", "args": [...]}, ...]}
        -> {"results": [{"ok": value} | {"threw": "<class name>"}, ...]}

`install` is `hostinstall.install(host, command, args, force=True)`, answered with the report; its raise
carries the message too (`{"threw": ..., "message": ...}`; J97-L, the owner's rulings on its
refusal sentences).

`compare` is `selfupdate.compare_versions(installed, latest)`; `status` is
`updatecheck.update_status(installed, key, Path(path), command)` answered as `[state, line]`.

J97-X adds five: `pair_key` (whether `mr_pair_key` of two pairs is one key), `this_command` (`hostinstall.this_command()` as `[command, args]`), `record_mode`
(`selfupdate.record_update(latest, stamp)` under the umask `args[0]` in octal, answered as `[wrote,
mode]`), `update` (`selfupdate.update("0.40.0", ...)` over an index answering `args[0]` as pip's
report and an installer printing `args[1]`, its refusal carrying the message) and `window`
(`mcpreport.build_report` over an empty host log at `args[1]` with the window `float(args[0])`,
answered as its `window-ms:` line).
A raise is DATA (its class name), never this script's failure: `run.mjs` stops the whole harness
on a reference script's non-zero exit. The checkout's own `runtime-py/src` goes first on
`sys.path` (RB-P55: a worktree has no install of its own).
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import hostinstall, mcpreport, selfupdate, updatecheck


def call(fn: str, args: list):
    if fn == "compare":
        return selfupdate.compare_versions(args[0], args[1])
    if fn == "status":
        status = updatecheck.update_status(args[0], args[1], Path(args[2]), args[3])
        return [status.state, status.line]
    if fn == "install":
        return hostinstall.install(args[0], args[1], args[2], force=True)
    if fn == "this_command":
        command, rest = hostinstall.this_command()
        return [command, list(rest)]
    if fn == "record_mode":
        path = updatecheck.record_path()
        path.parent.mkdir(exist_ok=True)
        path.unlink(missing_ok=True)
        before = os.umask(int(args[0], 8))
        try:
            wrote = selfupdate.record_update(args[1], "2026-12-11T00:00:00Z")
        finally:
            os.umask(before)
        return [wrote, format(path.stat().st_mode & 0o777, "o")]
    if fn == "update":
        payload = json.dumps({"install": [{"metadata": {"version": args[0]}}]})
        return selfupdate.update(
            "0.40.0",
            selfupdate.Origin("registry", "/x"),
            fetch=lambda command, timeout: payload,
            installer=lambda command: (0, args[1]),
            installed_version=lambda: "0.41.0",
        )
    if fn == "update_nested":
        # U7 (#316 J103-A3): pip's report nested `args[0]` levels, the document's own object counted.
        inner = "[" * (args[0] - 1) + "]" * (args[0] - 1)
        payload = '{"install": [{"metadata": {"version": "0.41.0"}}], "x": ' + inner + "}"
        return selfupdate.update(
            "0.40.0",
            selfupdate.Origin("registry", "/x"),
            fetch=lambda command, timeout: payload,
            installer=lambda command: (0, "ok"),
            installed_version=lambda: "0.41.0",
        )
    if fn == "pair_key":
        from bantamkit._generated import _crabpot_adapters as adapters

        return adapters.mr_pair_key(*args[0]) == adapters.mr_pair_key(*args[1])
    if fn == "window":
        report = mcpreport.build_report(
            {mcpreport.HOST_LOG_ROOT_ENV: args[1]}, None, float(args[0]), platform="darwin"
        )
        return [line for line in report.splitlines() if line.startswith("window-ms:")]
    raise ValueError(f"unknown fn {fn!r}")


def main() -> None:
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    results = []
    for c in payload["calls"]:
        try:
            results.append({"ok": call(c["fn"], c["args"])})
        except Exception as exc:  # noqa: BLE001 - the class is the datum
            threw = {"threw": type(exc).__name__}
            if c["fn"] in ("install", "update", "update_nested"):
                threw["message"] = str(exc)
            results.append(threw)
    sys.stdout.write(json.dumps({"results": results}) + "\n")


if __name__ == "__main__":
    main()
