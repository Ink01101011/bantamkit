"""The Python side of `lib/g11_j99_proxy.mjs` and `lib/clientpeers.mjs`: one client
per case, made under the case's proxy variables.

stdin: `{"secret": str, "cases": [{"env": {...}, "base": str, "chats": int, "pause": ms,
"limits": {...}}, ...]}`. stdout: per case
`{"answers": [...], "leak": bool}`, where an answer is `ok`, a content nobody asked for or `<class>: <message>` and `leak` says that
the secret stood in an error, its chain, its traceback or a DEBUG log record.
"""

import io
import json
import logging
import os
import sys
import time
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import client


def run(case: dict, secret: str, log: io.StringIO) -> dict:
    os.environ.update(case["env"])
    log.seek(0)
    log.truncate()
    answers = []
    leak = False

    def refused(error: BaseException) -> str:
        nonlocal leak
        seen = error
        while seen is not None:
            leak = leak or secret in f"{seen!s} {seen!r} {seen.args!r} {vars(seen)!r}"
            seen = seen.__cause__ or seen.__context__
        leak = leak or secret in "".join(traceback.format_exception(error))
        return f"{type(error).__name__}: {error}"

    try:
        most = case.get("limits", {"attempts": 1})
        c = client.OpenAICompatible(
            case["base"],
            "m",
            max_retries=most.get("attempts", 2),
            timeout=5,
            max_answer_bytes=most.get("answer"),
            max_header_bytes=most.get("headers"),
            deadline=most.get("deadline"),
        )
        for _ in range(case["chats"]):
            try:
                said = c.chat([client.Message("user", "x")]).message.content
                answers.append("ok" if said in ("x", "good") else said)
            except Exception as error:  # noqa: BLE001
                answers.append(refused(error))
            time.sleep(case.get("pause", 0) / 1000)
        c.close()
    except Exception as error:  # noqa: BLE001
        answers.append(refused(error))
    finally:
        for name in case["env"]:
            del os.environ[name]
    return {"answers": answers, "leak": leak or secret in log.getvalue()}


def main() -> None:
    given = json.load(sys.stdin)
    log = io.StringIO()
    logging.basicConfig(level=logging.DEBUG, stream=log)
    json.dump([run(case, given["secret"], log) for case in given["cases"]], sys.stdout)


if __name__ == "__main__":
    main()
