"""PDF text extraction without a PDF library, and a reason for every refusal.

#316 J105-PT70: the reader is compiled from TypeScript by crabpot, so both runtimes have one:
`runtime-ts/src/pdfread.ts` (content streams, rows, counts) over `pdflex.ts` (objects and tokens),
`pdffilters.ts` (stream filters), `pdfdoc.ts` (the object graph) and `pdffonts.ts` (which character
a code means). This module keeps the public names, the dataclasses and the exceptions.

**The one rule the reader is built around: a PDF string's bytes are not characters.** They are
indices into a font's encoding, and for a subset font they are glyph indices that nothing in the
file need explain. Decoding them anyway gives text that reads as plausible noise and that no caller
can tell from content. So a character comes from the file's own statement, a `/ToUnicode` map, a
named encoding or a `/Differences` glyph name that names a character, or it is **counted, not
rendered**: `PdfPage.unmapped` and `PdfPage.unmapped_fonts`.

Rows are glyph runs grouped by baseline and ordered by x: a slice unit for `docread.page()`, not a
claim about structure. A two-column page interleaves; a table does not come back as columns.

The cross-reference table is not read, because it is the part of a real file most likely to be
stale: every object is found by a scan. An encrypted file is refused by name.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from crabpot_runtime import _JsRangeError

from ._generated import pdffonts as _fonts
from ._generated import pdflex as _lex
from ._generated import pdfread as _g

__all__ = ["PdfError", "PdfPage", "PdfText", "read_pdf"]


class PdfError(Exception):
    """The PDF could not be read. The message names what was seen, never a bare traceback."""


@dataclass(frozen=True)
class PdfPage:
    """One page: its rows, and the counts behind everything the rows do not carry."""

    number: int
    rows: tuple[str, ...]
    show_ops: int
    vouched: int
    unmapped: int
    unmapped_fonts: tuple[str, ...]
    images: int
    image_bytes: int
    image_kinds: tuple[str, ...]

    @property
    def characters(self) -> int:
        return sum(len(row.strip()) for row in self.rows)


@dataclass(frozen=True)
class PdfText:
    version: str
    pages: tuple[PdfPage, ...]

    @property
    def vouched(self) -> int:
        return sum(page.vouched for page in self.pages)

    @property
    def unmapped(self) -> int:
        return sum(page.unmapped for page in self.pages)

    @property
    def show_ops(self) -> int:
        return sum(page.show_ops for page in self.pages)

    @property
    def images(self) -> int:
        return sum(page.images for page in self.pages)

    @property
    def unmapped_fonts(self) -> tuple[str, ...]:
        out: set[str] = set()
        for page in self.pages:
            out.update(page.unmapped_fonts)
        return tuple(sorted(out))


def glyph_to_unicode(name: str) -> str | None:
    """A `/Differences` glyph name as text, or None when nothing in the file says (`g23`)."""
    return _fonts.glyph_to_unicode(name)


def _page(page: dict) -> PdfPage:
    return PdfPage(
        number=int(page["number"]),
        rows=tuple(page["rows"]),
        show_ops=int(page["showOps"]),
        vouched=int(page["vouched"]),
        unmapped=int(page["unmapped"]),
        unmapped_fonts=tuple(page["unmappedFonts"]),
        images=int(page["images"]),
        image_bytes=int(page["imageBytes"]),
        image_kinds=tuple(page["imageKinds"]),
    )


def read_pdf(path: str | Path, vouch: bool = True) -> PdfText:
    """Every page of `path`, as rows this reader can vouch for.

    `vouch=False` renders the characters it CANNOT vouch for as well, mapping an unmapped code
    to the character its raw value would suggest. That output is mojibake by construction: it
    exists so that an audit can demonstrate what the guard suppresses. Nothing in the runtime
    calls it with `vouch=False`.
    """
    raw = Path(path).read_bytes()
    try:
        text = _g.read_pdf(raw, bool(vouch))
    except _lex.PdfLexError as error:
        raise PdfError(error.message) from None
    except _JsRangeError as error:
        # A number of the file that `int()` has no answer for, in CPython's words and class.
        kind = OverflowError if "infinity" in error.message else ValueError
        raise kind(error.message) from None
    return PdfText(version=text["version"], pages=tuple(_page(page) for page in text["pages"]))
