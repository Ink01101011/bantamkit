"""The generated Python tables, as JS would enumerate them (#316 G8, J96-2).

`runtime-ts/src/charsets.ts` and `runtime-ts/src/htmlentities.ts` are compiled by ts2py to
`bantamkit/_generated/charsets.py` and `htmlentities.py`. The `charsets` suite compares each export
here with the same export of the port's `dist/`, in the order JS enumerates it, so a generated
table that lost, gained, reordered or changed one entry is red. It also hands back what the
product reads (`_codecs312`'s two names, a literal held equal to the generated module) and the live
`html.entities.html5`, the table CPython's `html.unescape` reads, for the entity map.

Protocol: one JSON request on stdin (ignored), one JSON response on stdout.
"""

from __future__ import annotations

import html.entities
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "runtime-py" / "src"))

from bantamkit import _codecs312  # noqa: E402
from bantamkit._generated import charsets, htmlentities  # noqa: E402
from bantamkit._generated._ts2py_runtime import _js_m_entries, _js_object_keys  # noqa: E402


def _entries(obj):
    """`Object.entries(obj)`, nested plain objects as their own entries, in JS key order."""
    if isinstance(obj, dict):
        return [[key, _entries(obj[key])] for key in _js_object_keys(obj)]
    return obj


def main() -> None:
    sys.stdin.buffer.read()
    out = {
        "version": sys.version.split()[0],
        "codec_modules": list(charsets.CODEC_MODULES),
        "codec_aliases": _entries(charsets.CODEC_ALIASES),
        "single_byte_tables": _entries(charsets.SINGLE_BYTE_TABLES),
        "multi_byte_singles": _entries(charsets.MULTI_BYTE_SINGLES),
        "xml_expat_codecs": list(charsets.XML_EXPAT_CODECS),
        "html5_entities": [list(pair) for pair in _js_m_entries(htmlentities.HTML5_ENTITIES)],
        "product": {
            "modules": sorted(_codecs312.CODEC_MODULES_312),
            "aliases": sorted(_codecs312.CODEC_ALIASES_312.items()),
            "modules_type": type(_codecs312.CODEC_MODULES_312).__name__,
            "aliases_type": type(_codecs312.CODEC_ALIASES_312).__name__,
        },
        "live_html5": sorted(html.entities.html5.items()),
    }
    json.dump(out, sys.stdout, ensure_ascii=True)


if __name__ == "__main__":
    main()
