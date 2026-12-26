"""Reply-native (#292): think in English, reply in the user's language.

Generated since #316 G7 (J95-1C): the body is `bantamkit._generated.replynative`, compiled by
crabpot from `runtime-ts/src/replynative.ts`, whose comments hold the rules (every regex
means the same thing in both engines; the tag rule as a scan; a quoted span of two or more
characters). This module is the Python surface its Python callers (mcpserver, the tests and tools;
the generated hook dispatch calls the generated module directly since J95-7B) import: `Mode` and
`Plan` as frozen dataclasses, the functions over them. Spec:
docs/superpowers/specs/2026-11-07-reply-native-design.md.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from pathlib import Path

from bantamkit._generated import replynative as _generated

__all__ = [
    "CORE_MAX",
    "INJECT_MAX",
    "LANG_ENV",
    "Mode",
    "NATIVE_ENV",
    "PACK_MAX",
    "Plan",
    "RAW_LANG_MAX",
    "STATE_FILE",
    "classify",
    "frame",
    "mode",
    "plan",
    "status_line",
]

NATIVE_ENV = str(_generated.NATIVE_ENV)
LANG_ENV = str(_generated.LANG_ENV)
CORE_MAX = int(_generated.CORE_MAX)
PACK_MAX = int(_generated.PACK_MAX)
INJECT_MAX = int(_generated.INJECT_MAX)
RAW_LANG_MAX = int(_generated.RAW_LANG_MAX)
STATE_FILE = str(_generated.STATE_FILE)
_LONE = re.compile("[\ud800-\udfff]")


@dataclass(frozen=True)
class Mode:
    kind: str  # off | latest | fixed
    lang: str | None = None
    raw_lang: str | None = None
    reason: str | None = None

    def as_json(self) -> dict:
        return {
            "kind": self.kind,
            "lang": self.lang,
            "rawLang": self.raw_lang,
            "reason": self.reason,
        }

    @staticmethod
    def from_json(d: Mapping) -> Mode:
        return Mode(d["kind"], d.get("lang"), d.get("rawLang"), d.get("reason"))


@dataclass(frozen=True)
class Plan:
    parts: tuple[str, ...]
    text: str
    reason: str | None = None

    def as_json(self) -> dict:
        return {"parts": list(self.parts), "text": self.text, "reason": self.reason}


def mode(env: Mapping[str, str]) -> Mode:
    """The mode the two variables name. Only those two keys are read.

    An env value that is not valid UTF-8 reaches `os.environ` as lone surrogates
    (surrogateescape), which cannot be written to a UTF-8 file; Node decodes the same bytes to
    U+FFFD, one per byte. So does this, before the generated `mode` sees the value: the record is
    writable and the same on both sides (the `mode/non-UTF-8 REPLY_LANG` golden). A lone
    surrogate and U+FFFD are alike to every test `mode` makes (neither is blank, lower-case or
    ASCII), so only `rawLang` can tell them apart."""
    picked: dict[str, str] = {}
    for key in (NATIVE_ENV, LANG_ENV):
        value = env.get(key)
        if value is not None:
            picked[key] = _LONE.sub("�", value) if isinstance(value, str) else value
    return Mode.from_json(_generated.mode(picked))


frame = _generated.frame
classify = _generated.classify


def plan(m: Mode, lang: str | None, seen: Collection[str]) -> Plan:
    got = _generated.plan(m.as_json(), lang, list(seen))
    return Plan(tuple(got["parts"]), got["text"], got["reason"])


def status_line(home: Path | str) -> str:
    """The `reply-native:` line of `bantamkit_status`. Never raises.

    The generated `statusLine`'s `catch {}` takes what a compiled catch takes (a JS error, an
    `OSError`); Node's bare `catch` takes any throw, and the hand-written line answered unreadable
    for every refusal, so a Python exception of another class answers the same here (as
    `statusline.status_line` does, J95-2)."""
    try:
        return _generated.status_line(str(home))
    except Exception:  # noqa: BLE001 - the status line never raises
        return _UNREADABLE


_UNREADABLE = str(_generated._UNREADABLE)
