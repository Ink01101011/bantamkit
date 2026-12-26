"""The compiled stale-install policy (`bantamkit._generated.updatesignal`) over a made-up platform.

Reads `{"rows": [{home, switch, install, probeKeys, outcome}]}` on stdin and answers what each row
came to. Nothing is spawned: `startProbe` counts, or raises for the outcome `throws`. The Node half
is `updateSignalRows` in `tools/conformance/suites/hooks.mjs`.
"""

import json
import os
import sys

from bantamkit._generated import updatesignal


def answer(row: dict) -> dict:
    if row["switch"] is None:
        os.environ.pop("BANTAMKIT_UPDATE_CHECK", None)
    else:
        os.environ["BANTAMKIT_UPDATE_CHECK"] = row["switch"]
    started: list[object] = []
    warned: list[str] = []

    def start(argv, *_):
        if row["outcome"] == "throws":
            raise OSError("no such program")
        started.append(argv)

    platform = {
        "install": lambda home, *_: row["install"],
        "probeKeys": row["probeKeys"],
        "probeCommand": lambda *_: None if row["outcome"] == "absent" else ["probe"],
        "startProbe": start,
    }
    said = updatesignal.update_signal(platform, row["home"], lambda text, *_: warned.append(text))
    return {**said, "started": len(started), "warned": warned}


def main() -> None:
    rows = json.loads(sys.stdin.buffer.read().decode("utf-8"))["rows"]
    out = json.dumps([answer(row) for row in rows]).encode("utf-8")
    sys.stdout.buffer.write(out)


if __name__ == "__main__":
    main()
