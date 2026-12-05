"""CPython 3.12.13's codec registry: `encodings.aliases.aliases` and the modules `encodings` ships.

Since #316 G8 (J96-2) the registry is not a second hand-kept copy: it is
`runtime-ts/src/charsets.ts` (generated from CPython 3.12.13 by
`runtime-ts/scripts/charsets-table.py`) compiled by ts2py to `bantamkit/_generated/charsets.py`,
and these two names are its `CODEC_MODULES` and `CODEC_ALIASES` as a frozenset and a dict, the
types `stdlib312.codec_module` reads (the literal this file held was the same 121 modules and 326
aliases, compared equal before it was retired). So `stdlib312.codec_module` resolves a label
exactly as that interpreter did (J90-P8F) and as the port's `pyCodecModule` does over the same
table. 3.13 and 3.14 added aliases (`cp00858`, `windows_31j`, `iso_8859_8_i`, ...) that the port
does not know, and a label resolves here or nowhere. `runtime-py/tests/test_stdlib312.py` holds
this table to the live registry on a 3.12 interpreter. Regenerate `charsets.ts` on 3.12 (`cd
runtime-ts && ../.venv/bin/python scripts/charsets-table.py > src/charsets.ts`), then the Python
with the ts2py commands in docs/porting.md (*Generated modules*).
"""

from ._generated.charsets import CODEC_ALIASES as _CODEC_ALIASES
from ._generated.charsets import CODEC_MODULES as _CODEC_MODULES

CODEC_MODULES_312 = frozenset(_CODEC_MODULES)

CODEC_ALIASES_312 = dict(_CODEC_ALIASES)
