"""Reference side of the `charsets` suite's J96-1 sweep: every codec module, through the reader.

J96-1 (#316 G8 prep). The suite's other comparisons pin the port's TABLES (the single-byte
codecs) and ICU's CJK residual (ten modules). Neither one asks the question a MIME part asks:
handed bytes and a `charset` label, what text does the reader produce? This answers it for
EVERY module `encodings` ships, through the reader's own `decodeBody` — the function the
reference reads a `text/*` part with, fallback and all — so a module the port has no decoder
for and quietly reads as UTF-8 is a case and not a docstring.

Protocol: one JSON request on stdin, one JSON response on stdout.

    {"modules": [<module>, ...], "inputs": [<hex>, ...]}
      -> {"version": str,
          "samples": {<module>: <hex>|null},       the sample text encoded by the module
          "answers": {<module>: [str, ...]}}       one answer per input, sample last

Each answer is the decoded text, or `{"raise": <class name>}` when it raises.
Strings travel as JSON with `ensure_ascii`, so a lone surrogate (which `unicode_escape` can
produce) survives the pipe as `\\udxxx` on both sides.
"""

from __future__ import annotations

import base64
import email.message
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit._generated import docread

# Every script family the reader meets, one short run each, so a codec that can encode ANY of
# it yields a sample the decoder must give back.
SAMPLE = "ASCII é ß € Ä Ğ ş Ж ж Ω λ ไทย 日本語 カナ ｶﾅ 中文 測試 한국어 ℃ ① 😀"


def _sample(module: str) -> bytes | None:
    try:
        raw = SAMPLE.encode(module, errors="ignore")
    except (LookupError, TypeError, UnicodeError, ValueError):
        return None
    return raw if isinstance(raw, bytes) and raw else None


def _read(raw: bytes, label: str) -> object:
    part = email.message.Message()
    part["Content-Type"] = f'text/plain; charset="{label}"'
    part["Content-Transfer-Encoding"] = "base64"
    part.set_payload(base64.b64encode(raw).decode("ascii"))
    try:
        return docread.decode_body(part.get_payload(decode=True), part.get_content_charset())
    except Exception as exc:  # noqa: BLE001 - every exception is a comparable answer here
        return {"raise": type(exc).__name__}


def main() -> None:
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    inputs = [bytes.fromhex(h) for h in request["inputs"]]
    samples: dict[str, str | None] = {}
    answers: dict[str, list[object]] = {}
    for module in request["modules"]:
        sample = _sample(module)
        samples[module] = None if sample is None else sample.hex()
        corpus = inputs + ([sample] if sample is not None else [])
        answers[module] = [_read(raw, module) for raw in corpus]
    json.dump(
        {"version": sys.version.split()[0], "samples": samples, "answers": answers},
        sys.stdout,
        ensure_ascii=True,
    )


if __name__ == "__main__":
    main()
