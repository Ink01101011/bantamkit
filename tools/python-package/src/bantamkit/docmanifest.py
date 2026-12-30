"""One rendering of a `docread.Document` as a manifest — for every caller that has one.

#316 J105-PT52: compiled from `runtime-ts/src/docmanifest.ts` by crabpot
(`_generated/docmanifest.py`), which says why this is its own module and what an entry holds.
Compiled code may not read a Python object, so this shim hands it a document's fields under their
names there, and keeps the public names. It imports `docread` for nothing: it reads attributes off
whatever it is handed.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from ._generated import docmanifest as _g
from .contract import _decoded

__all__ = [
    "document_no_rows",
    "manifest_entries",
    "package_entries",
    "render_manifest",
]


def _omissions(held: Any) -> dict:
    return {"omissions": [{"asDict": omission.as_dict} for omission in held.omissions]}


def _parts(doc: Any) -> dict:
    # Parts that share their omissions share the list handed over: the renderer goes by the list.
    held = [part.omissions for part in doc.parts]
    lists = {id(omissions): omissions for omissions in held}
    made = {key: [{"asDict": o.as_dict} for o in lists[key]] for key in lists}
    parts = [
        {
            "index": part.index,
            "name": part.name,
            "rowCount": part.row_count,
            "rows": part.rows,
            "omissions": made[id(omissions)],
        }
        for part, omissions in zip(doc.parts, held, strict=True)
    ]
    return {"kind": doc.kind, "parts": parts}


def manifest_entries(document: str, doc: Any) -> list[dict]:
    """The PART-grain entries for one document, keyed by the label the caller uses."""
    return _g.manifest_entries(document, _parts(doc))


def package_entries(document: str, doc: Any) -> list[dict]:
    """The DOCUMENT-grain entries: what the container holds that belongs to no part, if anything."""
    return _g.package_entries(document, _omissions(doc))


@_decoded
def render_manifest(documents: Iterable[tuple[str, Any]]) -> str:
    """The manifest for one or many (label, `Document`) pairs, as one observation."""
    return _g.render_manifest([[label, _parts(doc) | _omissions(doc)] for label, doc in documents])


#: The refusal for a part that has no rows at all, NOT an offset past the end.
document_no_rows = _decoded(_g.document_no_rows)
