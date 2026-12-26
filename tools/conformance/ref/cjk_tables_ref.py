"""The reference for `runtime-ts/src/cjkseams.ts` and `bytecodecseams.ts`, CPython's multi-byte
codecs written for Node.

Answers the text the generator writes for the file, and per codec a digest of the decodes,
under `errors="replace"`, of the same byte strings the suite hands the port (`cjkInputs` in
`suites/charsets.mjs`): every one- and two-byte string, and the longer sequences.
"""

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

GENERATOR = Path(__file__).resolve().parents[3] / "runtime-ts" / "scripts" / "charsets-table.py"


def inputs(codec):
    """The corpus of one codec; `cjkInputs` in the suite builds the same, in the same order."""
    for a in range(256):
        yield bytes([a])
    for a in range(256):
        for b in range(256):
            yield bytes([a, b])
    state = 48

    def rnd(n):
        nonlocal state
        state = (state * 1103515245 + 12345) % 2147483648
        return (state >> 16) % n

    # Mostly high bytes and digits, so that long sequences, cut and broken ones, are common.
    alphabet = [0x30, 0x35, 0x39, 0x41, 0x81, 0x84, 0x8E, 0x8F, 0x90, 0xA1, 0xA4, 0xB0, 0xD4, 0xE3, 0xFE, 0xFF]
    for _ in range(20000):
        yield bytes(alphabet[rnd(16)] if rnd(3) else rnd(256) for _ in range(1 + rnd(12)))
    if codec == "euc_jp" or codec.startswith("euc_jis"):
        for a in range(256):
            for b in range(256):
                yield bytes([0x8F, a, b])
    if codec == "gb18030":
        for k in range(0, 126 * 10 * 126 * 10, 7):
            a, rest = divmod(k, 10 * 126 * 10)
            b, rest = divmod(rest, 126 * 10)
            c, d = divmod(rest, 10)
            yield bytes([0x81 + a, 0x30 + b, 0x81 + c, 0x30 + d])
    if codec == "euc_kr":
        for _k in range(20000):
            x = [0xA0 + rnd(33), 0xBE + rnd(23), 0xD4 if rnd(4) == 0 else 0xA0 + rnd(33)]
            s = [0xA4, 0xD4, 0xA4, x[0], 0xA4, x[1], 0xA4, x[2]]
            if rnd(8) == 0:
                s[rnd(8)] = rnd(256)
            yield bytes(s[: 8 if rnd(8) else rnd(8)])


def main():
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    run = subprocess.run(
        [sys.executable, str(GENERATOR), "--cjk"],
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    answers = {}
    for codec in payload["codecs"]:
        digest = hashlib.sha256()
        count = 0
        for data in inputs(codec):
            digest.update(data.decode(codec, "replace").encode("utf-8", "surrogatepass") + b"\x1f")
            count += 1
        answers[codec] = [count, digest.hexdigest()]
    json.dump(
        {
            "version": sys.version.split()[0],
            "generated": run.stdout if run.returncode == 0 else None,
            "answers": answers,
        },
        sys.stdout,
    )


if __name__ == "__main__":
    main()
