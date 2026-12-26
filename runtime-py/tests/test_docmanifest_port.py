"""#316 J105-PT52: `docmanifest`, compiled from `runtime-ts/src/docmanifest.ts`, against the entries
as the hand-written module built them."""

from __future__ import annotations

import random

import pytest

from bantamkit.contract import document_manifest
from bantamkit.docmanifest import (
    document_no_rows,
    manifest_entries,
    package_entries,
    render_manifest,
)
from bantamkit.docread import Document, Omission, Part

MEDIA = Omission("media", 2, 70, (), "image/png")
BLANK = Omission("blank-rows", 3, where=("A", "C"), what="x")
UNREAD = Omission("unread-page", 1, facts=(("show_ops", 4), ("vouched", 0), ("unmapped", 2)))


def entries_by_hand(label, doc):
    return [
        {
            "document": label,
            "kind": doc.kind,
            "index": part.index,
            "part": part.name,
            "row_count": part.row_count,
            "rows": part.rows,
            "omissions": [omission.as_dict() for omission in part.omissions],
        }
        for part in doc.parts
    ]


def packages_by_hand(label, doc):
    held = [omission.as_dict() for omission in doc.omissions]
    return [{"document": label, "omissions": held}] if held else []


def document(rng: random.Random) -> Document:
    def omissions():
        return tuple(rng.sample([MEDIA, BLANK, UNREAD], rng.choice([0, 0, 1, 3])))

    def text():
        return "".join(rng.choices(["a", "\t", " ", "é", "ไ", "😀", "{x}", "}", '"', "\n"], k=5))

    parts = tuple(
        Part(text(), at, tuple(text() for _ in range(rng.randint(0, 4))), omissions())
        for at in range(rng.randint(0, 3))
    )
    return Document(rng.choice(["xlsx", "pdf"]), parts, omissions())


def test_200_seeded_manifests_are_the_entries_built_by_hand():
    rng = random.Random(52)
    for _ in range(200):
        held = [(rng.choice(["a", "b", "c"]), document(rng)) for _ in range(rng.randint(0, 3))]
        parts, packages = [], []
        for label, doc in held:
            assert manifest_entries(label, doc) == entries_by_hand(label, doc)
            assert package_entries(label, doc) == packages_by_hand(label, doc)
            parts += entries_by_hand(label, doc)
            packages += packages_by_hand(label, doc)
        assert render_manifest(iter(held)) == document_manifest(parts, packages)


def test_an_entry_keeps_the_types_and_the_order_of_its_fields():
    doc = Document("xlsx", (Part("S", 0, ("h", "x"), (BLANK,)),), (MEDIA,))
    (entry,) = manifest_entries("a.xlsx", doc)
    assert list(entry) == ["document", "kind", "index", "part", "row_count", "rows", "omissions"]
    assert entry["rows"] is doc.parts[0].rows
    assert entry["omissions"][0] == BLANK.as_dict()
    assert list(entry["omissions"][0]) == ["subject", "count", "size", "where", "what", "facts"]
    assert package_entries("a.xlsx", Document("xlsx", doc.parts)) == []


@pytest.mark.parametrize("part", ["Empty", 'q"{x}', ""])
def test_a_part_with_no_rows_is_refused_as_such(part):
    assert document_no_rows(part, "/d/a.xlsx") == f'error: "{part}" in /d/a.xlsx has no rows'
