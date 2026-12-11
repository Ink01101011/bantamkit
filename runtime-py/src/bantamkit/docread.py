"""Text extraction from the documents a user hands over — addressable by part and row.

GENERATED SINCE #316 G8 (J96-4). Everything this module decides — what a file IS (`sniff`), the
xlsx / docx / html / mhtml / text rows and their omissions, `extract`, `page` and its byte cut,
every ceiling and every refusal sentence — is `bantamkit._generated.docread`, compiled from
`runtime-ts/src/docread.ts`. What is left here is the Python face over it (the frozen
`Document` / `Part` / `Omission` / `Page` / `Container`, the public names and the ceilings tests
set) and the parsers the generated reader reaches through `runtime-ts/src/docseams.ts`'s
adapter rows, which are this module's own: `zipfile` / `zlib`, expat, `html.parser` (`html_rows`),
`email` and CPython's codecs (`_decoded_payload`). The pdf and `.doc` / `.rtf` arms (`pdfread`,
`textutil`) are Python-only and stay hand-written here (`extract_pdf`, `extract_textutil`).

The original module notes follow.

Deterministic text extraction, addressable by part and row, dispatched on what a file IS.

Standard library only — `zipfile` and `xml.etree` — so the runtime dependency list stays at
three packages. J10-PREP measured that this is sufficient: 13 of 13 real Excel- and
Word-produced files parsed, including a 37-sheet workbook.

**A suffix is a hint, and on a real corpus it is measurably a lie.** J25-PREP ran the J10
reader over the user's `~/Downloads` (34 files, 2026-08-20) and found two files whose names
do not describe their bytes: `ข้อความ….pdf` is a **`.docx`** (`PK\x03\x04`, and the archive
holds `word/document.xml`), and the one `.doc` is not the OLE2 binary the suffix promises but
a **MIME/MHTML Confluence export** whose first bytes are `Date: Wed, 19 Aug 2026`. Under
suffix dispatch both refused, and the reasons they gave were about their names. So `extract()`
now **sniffs the container** (`sniff()`, magic bytes plus, for a zip, its member list) and the
suffix is never consulted for a decision. `Document.kind` reports what the file is, not what
it is called.

The second half of the same rule: **a file this reader cannot read must refuse with a reason
that names what it actually is.** Returning empty text for a scanned PDF is the defect, not
the fallback — a caller cannot tell "the page held nothing" from "I could not see the page".
Every path out of `extract()` is either rows or a `DocumentReadError` naming the container.

Readable containers, and what reads them:

- `text` — nothing but a strict UTF-8 decode; a plain text file has no container to open.
  It is listed FIRST because it is the bulk of the work: measured 2026-08-21 over
  `~/Documents/Claude/Projects`, 43,629 of 49,555 files (88.04%) sniff as `text`, and
  `extract` used to raise on every one of them because `text` was not a key in `_EXTRACTORS`.
  "Needs no reader" is not the same as "is not readable", and a single entry point that a
  program hands any file to must not answer a refusal for plain content.
- `xlsx`, `docx` — `zipfile` + `xml.etree`, unchanged; these are J10's committed measurements.
- `pdf` — `bantamkit.pdfread`, written for this program because J25-PREP measured every PDF
  library and every command-line converter absent from this host and the dependency list is
  fixed at three. One `Part` per page, so a page that is a picture can say so where its row
  count is stated instead of rendering as an empty page. **A character whose meaning the file
  does not state is never emitted** — a composite font with no `/ToUnicode` map addresses
  glyphs, not characters, and decoding those anyway is the mojibake class above with a
  different cause. Measured over the user's corpus at `6994f96`: 27 of 28 PDFs read, 514
  characters refused across 6 of them, 0 files returned empty.
- `html`, `mhtml` — `email` + CPython 3.12.13's `html.parser` (vendored, G8 DH1), still stdlib.
  MHTML is the format a "Save as .doc"
  from Confluence or Word actually writes, and `email` decodes its quoted-printable parts
  correctly where `/usr/bin/textutil` (measured, 2026-08-20) leaves the soft breaks in and
  splits `signature` into `s= ignature`.
- `doc` (real OLE2) and `rtf` — `/usr/bin/textutil`, a **macOS built-in**, therefore
  **probed at every call and refused by name when absent** (`textutil_path()`). A reader that
  assumes it is a reader that is broken on Linux and in CI. This is the one extraction here
  whose bytes are the host's rather than this module's, and that is declared, not hidden:
  the byte-determinism promised below covers the stdlib kinds.

**Why this shape.** The extraction returns a `Document` of `Part`s, each holding a tuple of
already-rendered rows, and `page()` slices those rows. Three constraints forced it. (1) The
corpus does not fit the worker window — J10-PREP measured 34,465–172,736 tokens of extracted
text against `WORKER_NUM_CTX = 32768` — so "return the whole thing" is not an option and the
extraction has to be sliceable; the slice unit is the **row**, because a spreadsheet lookup is
answered by a row and a character range would cut one in half. (2) A lookup needs to know which
value sat in which column, so a row renders as positional tab-separated fields with **empty
cells preserved as empty fields** (the cell's `r` reference decides its column, never its
position in the XML) — flattening that drops gaps would silently shift every value left of an
answer. (3) Every downstream measurement is noise unless the same file gives the same bytes, so
nothing here is reformatted: a numeric cell emits the stored lexical form of `<v>` **verbatim**,
with no `float()` round-trip and therefore no repr drift across platforms; sheets come in
`xl/workbook.xml` declaration order resolved through `r:id`; rows come in sheet-XML order.

**Lossiness that is counted, not just documented.** J25-PREP measured this reader over the
user's own `~/Downloads`: `step test.xlsx` is 18.62 MB and the reader reported `4 parts, 28
rows, 27 bytes` and said nothing at all about the **56 embedded images, 18,590,162 bytes**
that are the file's actual content, nor that 3 of its 4 sheets hold no cell whatsoever, nor
that 26 of those 28 rows render as empty lines. Every one of those numbers was available and
none of them was said. That is `RB-P51`'s rule with a new subject: *a check that quietly
passes on data it cannot see is not the same as one that reports it read nothing.*

So an extraction now carries `Omission` records — `Document.omissions` for the package,
`Part.omissions` for one sheet — and each is a **count** with the fact behind it, never an
adjective. They are deliberately not sentences: `contract.document_manifest` renders them,
this layer only counts. `Omission.subject` is one of the `OMIT_*` tokens below, and a renderer
that meets a token it does not know must still print the count rather than drop it.

Deliberate lossiness, stated so downstream does not have to guess, and — where a count exists
— reported as an `Omission` rather than left to the docstring:

- **Number formats are not applied.** A date cell stores a serial number and renders as that
  serial number: the timesheet's `Month / Year:` really is `46235.0` in the file. Rendering it
  as a date would require a format engine and a locale, i.e. a non-deterministic dependency on
  how the file was authored, and it would break the byte-determinism the rest of this module
  rests on. **The fix is disclosure, not conversion**: `OMIT_NUMBER_FORMAT` names the columns,
  the cell count, and the file's own `numFmt` **format code**, so a caller that wants the date
  has everything needed to compute it and this reader has guessed nothing. Detection is by
  format code alone (`_is_date_format`) — the only thing in the file that distinguishes a
  serial date from a plain number — and it is confined to **date and time** formats, where the
  rendered digits share nothing with the value a person sees. Currency, percent and accounting
  formats are not reported: they change how digits are punctuated, not what they are.
- **Images and embedded objects are not rendered at all**, and `OMIT_MEDIA` says how many and
  how many bytes. The package-level count comes from the archive's own member list so it
  cannot silently be zero; the per-part count follows the relationship graph from the sheet to
  its drawings, and a picture shown on two sheets is counted once in the package total and
  once in each part, so the part counts need not sum to it.
- **Undeclared rows are not materialised.** A sheet with data in row 1 and row 10000 renders
  two rows, not ten thousand. Consequently a row offset is an offset into the *rendering*, not
  a spreadsheet row number, and `page()` reports it as such.
- **A declared row with no cell value renders as an empty line and still counts.** That is why
  `OMIT_BLANK_ROWS` exists and dropped `.docx` paragraphs get no such record: a blank row
  inflates `row_count`, the manifest's own headline number, so a model reading "28 rows" is
  being told something false about what it can page through. A dropped blank paragraph removes
  nothing a lookup could have used and is not counted, only documented.
- **Empty paragraphs are dropped** from `.docx`; real Word documents are full of them and they
  carry nothing a lookup can use.
- **Tabs and newlines inside a cell or paragraph become spaces**, so one rendered row is
  exactly one line and row-slicing cannot cut a line in half.
- **HTML markup is discarded, not rendered.** Script and style bodies are dropped, block
  elements end a row and `<td>`/`<th>` separate fields with a tab, so an HTML table renders
  in the same tab-separated shape a worksheet row does. No CSS is applied and no layout is
  reconstructed; a `<div>` grid will not come back as columns.
- **A PDF page is not a spreadsheet row and is not claimed to be one.** A PDF holds glyphs at
  coordinates; `pdfread` groups them into rows by baseline and orders them by x so that
  `page()` has a slice unit. A two-column page interleaves and a table does not come back as
  columns. `OMIT_UNREAD_PAGE` and `OMIT_UNMAPPED` are what keep the difference between "this
  page held nothing" and "this page was not readable" from collapsing into silence, and
  `OMIT_UNREAD_PAGE` carries the four counts that say WHICH of the two it is — the same four
  `_pdf_refusal` chooses between one grain up.
- **A plain-text file is rendered LINE for line and nothing is reformatted** — indentation
  stays (77.9% of the corpus's text files carry an indented line), tabs stay (they are the same
  field separator a worksheet row renders with), and blank lines stay, so for this one
  container a row offset really is a line offset. What a text file loses is only what this
  reader could not read: `OMIT_UNREAD_TAIL` counts bytes past the point the file stops being
  text — `sniff` votes on 4,096 bytes and `extract` meets the rest — and `OMIT_SIZE_CAP`
  counts bytes past `TEXT_MAX_BYTES`. Neither is ever a silent truncation, and no character is
  ever decoded with `errors="replace"`.
- **An empty extraction from a text container is a refusal, not a document.** `.xlsx` keeps
  its existing behaviour — a declared-but-empty sheet is a real part with no rows, and J10's
  rows are committed measurements — but a `.doc`, `.rtf`, `.html` or `.mhtml` that yields no
  text at all is a file this reader failed to read, and it says so.

`Part.text_bytes` is the size of the **extracted text**, never the file size. J10-PREP measured
the ratio between the two ranging 0.0033×–5.48× across 13 real files, a spread of 1660×, so any
caller that budgets from `stat().st_size` is wrong by up to three orders of magnitude.
"""


from __future__ import annotations

import codecs  # noqa: F401  (kept importable: tests and callers reach `docread.codecs`)
import email
import email.message
import email.policy
import html
import os
import posixpath  # noqa: F401  (module names the hand-written reader exposed, kept importable)
import re
import subprocess
import types
import xml.etree.ElementTree as ET  # noqa: F401, N817
import zipfile  # noqa: F401
import zlib  # noqa: F401
from dataclasses import dataclass
from pathlib import Path

from bantamkit import pdfread
from bantamkit.client import BantamError  # noqa: F401  (the base `DocumentReadError` extends)

from . import _htmlparser312
from . import stdlib312 as _stdlib312
from ._generated import docread as _g

# J97-X (S2): the generated module's names as first imported, kept on it. `_resync` sets a name a
# caller rebinds here on the generated module (a constant, or a bridge back into this module), and
# `importlib.reload` re-runs this file against it: every capture below (`_G_*`, the constants, the
# originals `_resync` compares with) must read the generated names, not what a rebinding left there,
# or a reload calls its own bridge (`RecursionError`) and keeps the rebound values. So they are put
# back first, and a reload answers as a fresh import.
for _name, _value in vars(_g).setdefault(
    "__bantamkit_generated__", {k: v for k, v in vars(_g).items() if not k.startswith("__")}
).items():
    if vars(_g).get(_name) is not _value:
        setattr(_g, _name, _value)
del _name, _value

NS_S = _g.NS_S
NS_W = _g.NS_W
NS_R = _g.NS_R

# Read directly, by this module, with nothing outside the standard library. Printed by
# `_unsupported_remedy`, so the sentence lists the formats in exactly this order.
SUPPORTED = tuple(_g.SUPPORTED)
# Read by converting through the host's `textutil`. Not stdlib, so named apart from SUPPORTED.
TEXTUTIL_SUPPORTED = tuple(_g.TEXTUTIL_SUPPORTED)
TEXTUTIL = _g.TEXTUTIL
TEXTUTIL_TIMEOUT = 60
DEFAULT_ROW_LIMIT = int(_g.DEFAULT_ROW_LIMIT)
# The most rows one `page` call may return, and the default byte ceiling on that window. Both
# are the MCP tool's (`mcpserver.py`), declared here so the two runtimes' readers state them.
PAGE_MAX_ROWS = int(_g.PAGE_MAX_ROWS)
PAGE_MAX_BYTES = int(_g.PAGE_MAX_BYTES)
# How much of a plain-text file (and of an `.html` / `.mhtml`'s markup) this reader reads.
TEXT_MAX_BYTES = 16 * 1024 * 1024

# The subjects an `Omission` can carry. Stable tokens, because a renderer switches on them.
OMIT_MEDIA = "media"
OMIT_BLANK_ROWS = "blank-rows"
OMIT_NUMBER_FORMAT = "number-format"
# A page that produced no row at all: a scan or graphics-only page that ran no text-showing
# operator; a page whose every character came from a font with no character map; a page whose
# every character mapped and is WHITESPACE; or one whose operators placed no character either
# way. It is a page nobody could read rather than a page holding nothing, and that difference
# is the whole reason this token exists — so which of the four it is travels in `facts`.
OMIT_UNREAD_PAGE = "unread-page"
# Characters this reader met and refused to guess at: codes shown through a font that carries
# no `/ToUnicode` map, i.e. glyph indices. Dropped from the rows and counted here.
OMIT_UNMAPPED = "unmapped-text"
# Bytes of a plain-text file that lie past the point where the file stops BEING text: a
# sequence no UTF-8 continuation can complete, or a C0 code that is binary framing. `sniff`
# votes on a 4096-byte head, so `extract` routinely meets bytes that verdict never saw, and
# those bytes can contradict it. The prefix that IS text is content; the rest is COUNTED.
OMIT_UNREAD_TAIL = "unread-tail"
# What a ceiling THIS READER imposes kept out of the rows. Not a property of the file, which
# is exactly why it is declared as a count instead of applied in silence. Four ceilings carry
# it, and each one names its own number in `what`: bytes past `TEXT_MAX_BYTES` for a plain-text
# file, for the markup of an `.html`/`.mhtml`, and for what `textutil` converted a `.doc` or
# an `.rtf` into — the same constant three times, because "how much of a file this reader
# reads" is one number and not one per container — and rows past `XLSX_MAX_TEXT_BYTES` for a
# workbook, where the thing that runs away is the RENDERING rather than the file.
#
# The principle overclaimed until review round 5 (H3), and the correction is worth stating
# because the sentence is what stopped anyone looking: `.doc` and `.rtf` had NO ceiling of any
# kind — `extract_textutil` rendered every byte of the converter's stdout — and `.docx` had
# none either, measured at 40,000,000 bytes of text out of a 181,289-byte file, 2.38x
# `TEXT_MAX_BYTES`, with both omission tuples empty.
#
# The fifth ceiling is deliberately NOT one of these, and that is the honest amendment rather
# than a fifth token: `ZIP_MEMBER_MAX_BYTES` refuses instead of disclosing, because half an
# XML member is not a smaller XML member. So an OOXML container is bounded by what this reader
# will PARSE and says so by refusing; every other container is bounded by what it will READ
# and says so by counting. `.docx` needs no rendering budget on top of that: the text a
# `<w:t>` walk produces can never exceed the bytes of the part it walked.
OMIT_SIZE_CAP = "size-cap"
# A worksheet cell whose own `r` reference could not place it: not letters-then-digits, or a
# column past the last one the format has. The cell's TEXT is in the rows, at its XML
# position; what the rows do not carry is the column the file asked for. Counted per reason,
# with the columns it landed in, exactly as `number-format` is counted per format code.
OMIT_UNPLACED_CELL = "unplaced-cell"
# A worksheet cell a LATER cell in the same row and column replaced. Last-wins is what both
# runtimes do and what a writer's own second cell means, so the reading is kept; what was not
# kept was the disclosure. Counted with the columns it happened in, like every other cell this
# reader could not put in the rows.
OMIT_DUPLICATE_CELL = "duplicate-cell"

# The generated refusal class (`runtime-ts/src/docerror.ts`): a `bantamkit.client.BantamError`.
# Named as this module's (J96-X): the hand-written class was `bantamkit.docread.DocumentReadError`,
# and that is what a traceback's last line, a pickle and `__module__` still say.
DocumentReadError = _g.DocumentReadError
DocumentReadError.__module__ = __name__


@dataclass(frozen=True)
class Omission:
    """Something the file holds that the rows do not carry, as a COUNT and the fact behind it.

    Deliberately not a sentence — this is Layer 1, and `contract.document_manifest` is what
    turns it into one. Every field is a measurement:

    - `subject` — one of the `OMIT_*` tokens. A renderer switches on it and MUST still print
      an unknown token's count; silently dropping an omission is the defect this class exists
      to close.
    - `count` — how many. Never an estimate, never a flag.
    - `size` — bytes those things occupy in the container, `0` when that is not knowable.
    - `where` — the column letters it applies to, in column order; `()` for the whole part.
    - `what` — the exact machine fact: the `numFmt` format code, the MIME types.
    - `facts` — named counts, in a fixed order, for a subject that needs MORE THAN ONE number
      to say what it is (`unread-page`); `what` is rendered FROM them so the two cannot
      disagree.
    """

    subject: str
    count: int
    size: int = 0
    where: tuple[str, ...] = ()
    what: str = ""
    facts: tuple[tuple[str, int], ...] = ()

    def as_dict(self) -> dict:
        """The primitive form the contract layer takes. `contract.py` may not import this."""
        return {
            "subject": self.subject,
            "count": self.count,
            "size": self.size,
            "where": list(self.where),
            "what": self.what,
            "facts": dict(self.facts),
        }


@dataclass(frozen=True)
class Part:
    """One addressable unit: a worksheet, or a `.docx` body. `rows` are rendered lines."""

    name: str
    index: int
    rows: tuple[str, ...]
    omissions: tuple[Omission, ...] = ()

    @property
    def row_count(self) -> int:
        return len(self.rows)

    @property
    def text_bytes(self) -> int:
        """UTF-8 bytes of this part's full rendering. EXTRACTED size, not file size."""
        return len("\n".join(self.rows).encode())


@dataclass(frozen=True)
class Document:
    kind: str
    parts: tuple[Part, ...]
    omissions: tuple[Omission, ...] = ()

    @property
    def text_bytes(self) -> int:
        return sum(p.text_bytes for p in self.parts)

    def part(self, key: str | int) -> Part:
        """Resolve by exact sheet name, else by 0-based index. Names win over numeric keys.

        The generated `Document.part` (`docread.ts`) decides; a key that is neither a `str` nor
        an `int` is answered here, as the hand-written reader answered it (`no part <repr>`),
        because the generated code reads every non-number as a string.
        """
        return _part_of(self, key)


@dataclass(frozen=True)
class Page:
    """A row slice of one part. `next_offset` is None exactly when the part is exhausted."""

    part: str
    offset: int
    rows: tuple[str, ...]
    total_rows: int
    next_offset: int | None
    truncated_bytes: int = 0

    @property
    def text(self) -> str:
        return "\n".join(self.rows)


def _clean(text: str) -> str:
    """One rendered row is one line: no embedded newline or tab may survive a cell value."""
    return text.replace("\t", " ").replace("\r", " ").replace("\n", " ")


@dataclass(frozen=True)
class Container:
    """The container a file's own bytes declare it to be. `kind` decides; `what` explains.

    `named` is the suffix, carried only so a refusal can say the two disagree. Nothing
    dispatches on it.
    """

    kind: str
    what: str
    named: str

    @property
    def suffix_lies(self) -> bool:
        """True when the name promises a container the bytes do not deliver.

        A suffix this reader has no expectation for (`.bin`, none at all) is not a lie.
        """
        expected = SUFFIX_KINDS.get(self.named)
        return expected is not None and expected != self.kind


# The canonical suffixes of each sniffable container. Used ONLY to detect disagreement.
# The generated reader's own dicts (J96-X): an entry a caller sets in either reaches `sniff`, as it
# reached the hand-written one; a dict a caller binds in their place reaches it through `_sync`.
SUFFIX_KINDS = _g.SUFFIX_KINDS
_WHAT = _g._WHAT

# How many bytes `sniff` reads to cast its verdict. Tests set it (`monkeypatch.setattr`); every
# call below hands the current value to the generated reader (`_sync`).
_HEAD_BYTES = int(_g.HEAD_BYTES)
# The HTML head `sniff` looks for, the Python half of `htmlHead` (`docseams.ts`).
_HTML_HEAD = re.compile(r"<(?:!doctype\s+html|html\b|head\b|body\b)", re.IGNORECASE)

# The C0 codes a plain-text document legitimately carries: tab, the newline family, and ESC.
# Every other C0 code is binary framing. Read at call time, as the hand-written reader read them
# (J96-X): `sniff`'s text test asks `_is_binary_control` (which reads `_TEXT_CONTROLS`) through
# `hasBinaryControl`, and `extract_text` searches `_BINARY_CONTROL` through `binaryControl`
# (`docseams.ts`); a caller that rebinds one of them here is read there.
_TEXT_CONTROLS = frozenset({0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x1B})


def _is_binary_control(ch: str) -> bool:
    code = ord(ch)
    return code < 0x20 and code not in _TEXT_CONTROLS


# The same set as a regex character class, so the scan runs in C rather than per character.
_BINARY_CONTROL = re.compile(
    "[" + "".join(re.escape(chr(code)) for code in range(0x20) if code not in _TEXT_CONTROLS) + "]"
)


# How much ONE MEMBER of a zip this reader will decompress and parse. The ceiling on the
# PARSE, which is a different door from `XLSX_MAX_TEXT_BYTES`: that one bounds the text a
# workbook renders, and it never stands in front of this, because `_read` decompresses the
# member whole and `_parse` builds a tree from it before the first row is rendered.
#
# MEASURED 2026-09-06 on this machine, through `docread.extract` at the shipped constants,
# on a sheet of N `<row><c t="inlineStr"><is><t>x</t></is></c></row>` deflated at level 9:
# 400,000 rows are 58,097 bytes on disk and peaked at 342.2 MB (5,890x) with NO omission;
# 1,000,000 rows are 143,658 bytes and peaked at 838.8 MB (5,839x). Linear and unbounded —
# the memory is the `Element` tree, not the text, so a budget over the rendering could not
# see it. At this ceiling the same shape parses in 0.74 s and peaks at 264.3 MB, which is a
# worst case rather than no case at all.
#
# 16 MiB, the number `TEXT_MAX_BYTES` states, because "how much of a file this reader reads"
# is one number — but under its OWN NAME, because it bounds a member of a container and not a
# file on a disk, and a bar that varies one must not be varying the other. MEASURED the same
# day over `~/Downloads`, `~/Documents/Claude/Projects` and `~/Documents` (pruned as J25
# prunes them): 25 OOXML/ODF packages, the largest single XML member among them 4,283,286
# bytes — 3.9x under this — and the largest `word/document.xml` 159,976 bytes, 105x under it.
#
# A REFUSAL and not a truncation, which is the one place this module departs from
# "disclose, never truncate": half an XML document is not a smaller XML document, and a tree
# built from a severed member would carry text that is not what the file says. So the reader
# stops and names the member, the number the file declares and its own ceiling.
ZIP_MEMBER_MAX_BYTES = 16 * 1024 * 1024
XLSX_MAX_COLUMNS = int(_g.XLSX_MAX_COLUMNS)
UNPLACED_SHAPE = _g.UNPLACED_SHAPE
UNPLACED_RANGE = _g.UNPLACED_RANGE
DUPLICATE_CELL = _g.DUPLICATE_CELL
# How much text ONE WORKBOOK may materialise, all sheets together. `XLSX_MAX_COLUMNS` bounds
# a ROW and nothing bounded the document, which is a ceiling with a hole in it: the width is
# bought a row at a time. MEASURED 2026-09-06 on both runtimes: 20,000 rows each holding one
# `XFD1` cell deflate to 53,967 bytes and materialise 327,680,000 bytes in 9.02 s — 6,072x,
# out of a file small enough to mail.
#
# 16 MiB, the same figure `TEXT_MAX_BYTES` carries and for the same kind of reason, but under
# its OWN NAME because the two bound different things: bytes read off a disk there, bytes
# rendered out of a container here, and a bar that varies one must not be varying the other.
# MEASURED 2026-09-06 over `~/Downloads`, `~/Documents/Claude/Projects` and `~/Documents`
# (pruned as J25 prunes them): 15 `.xlsx`, the largest 8,664,227 bytes on disk, and the
# largest RENDERING among them 754,520 bytes — 22x under this budget, so no real workbook on
# this machine meets it.
#
# It bounds the RENDERING and nothing else. The sentence that stood here said it bounded the
# rendering "because the file is already bounded", and that was FALSE for the whole life of
# this constant: `_read` decompressed a member whole and `_parse` built a tree from it, both
# before the first row was rendered and both outside this budget, so 58,097 bytes on disk
# peaked at 342.2 MB with no omission and this ceiling never saw it (review round 5, H1).
# What bounds the file is `ZIP_MEMBER_MAX_BYTES`, one door earlier; this bounds what comes out
# of it. The shortfall is disclosed as `OMIT_SIZE_CAP` counting the rows no sheet rendered: a
# row is what a caller addresses, and a byte count of text that was never built would be a
# number this reader cannot honestly produce.
XLSX_MAX_TEXT_BYTES = 16 * 1024 * 1024

# The generated reader states every one of these too (`docread.ts`); this module keeps them as
# literals because they are its documented, monkeypatchable surface, and holds them equal here.
for _name, _ours in (
    ("TEXT_MAX_BYTES", TEXT_MAX_BYTES),
    ("ZIP_MEMBER_MAX_BYTES", ZIP_MEMBER_MAX_BYTES),
    ("XLSX_MAX_TEXT_BYTES", XLSX_MAX_TEXT_BYTES),
    ("OMIT_MEDIA", OMIT_MEDIA),
    ("OMIT_BLANK_ROWS", OMIT_BLANK_ROWS),
    ("OMIT_NUMBER_FORMAT", OMIT_NUMBER_FORMAT),
    ("OMIT_UNREAD_PAGE", OMIT_UNREAD_PAGE),
    ("OMIT_UNMAPPED", OMIT_UNMAPPED),
    ("OMIT_UNREAD_TAIL", OMIT_UNREAD_TAIL),
    ("OMIT_SIZE_CAP", OMIT_SIZE_CAP),
    ("OMIT_UNPLACED_CELL", OMIT_UNPLACED_CELL),
    ("OMIT_DUPLICATE_CELL", OMIT_DUPLICATE_CELL),
):
    if getattr(_g, _name) != _ours:
        raise ImportError(f"bantamkit.docread.{_name} disagrees with the generated reader")
del _name, _ours


# --------------------------------------------------------------- the generated reader, wrapped


def _sync() -> None:
    """Hand the generated reader every name of this module the hand-written reader read at call
    time, which callers and tests may have set (`monkeypatch.setattr(docread, ...)`).

    The generated functions read their module's globals at call time (interpreted and compiled
    alike, none of them is `Final`; a function the generated code calls by a name a caller can
    rebind here is a `[[rebound]]` row, so the compiled module reads it too), so a value set on
    `bantamkit.docread` reaches them here: each name in `_SYNCED`, converted to the shape the
    generated code holds, and each function in `_BRIDGED` through a bridge that hands the caller's
    function the arguments the hand-written reader handed it (J96-X). A name set back to this
    module's own value hands the generated module its own value back.
    """
    _g.TEXT_MAX_BYTES = TEXT_MAX_BYTES
    _g.XLSX_MAX_TEXT_BYTES = XLSX_MAX_TEXT_BYTES
    _g.ZIP_MEMBER_MAX_BYTES = ZIP_MEMBER_MAX_BYTES
    _g.HEAD_BYTES = _HEAD_BYTES
    _g.TEXTUTIL = TEXTUTIL
    names = globals()
    original = _ORIGINAL
    for name, convert in _SYNCED:
        value = names[name]
        setattr(_g, name, _GENERATED[name] if value is original[name] else convert(value))
    for watched, target, bridge in _BRIDGED:
        if all(names[name] is original[name] for name in watched):
            setattr(_g, target, _GENERATED[target])
        else:
            setattr(_g, target, bridge)


def _path(path: str | Path) -> str:
    """`str(Path(path))`: what the hand-written reader handed every call (and its TypeError)."""
    return str(Path(path))


def _int(value: object) -> int:
    return value if type(value) is int else int(value)  # type: ignore[call-overload]


def _omission(o: object) -> Omission:
    if isinstance(o, Omission):
        return o
    return Omission(
        o.subject,  # type: ignore[attr-defined]
        _int(o.count),  # type: ignore[attr-defined]
        _int(o.size),  # type: ignore[attr-defined]
        tuple(o.where),  # type: ignore[attr-defined]
        o.what,  # type: ignore[attr-defined]
        tuple((name, _int(value)) for name, value in o.facts),  # type: ignore[attr-defined]
    )


def _document(doc: object) -> Document:
    """The generated `Document` as this module's frozen one (the pdf/doc/rtf arms build that)."""
    if isinstance(doc, Document):
        return doc
    return Document(
        doc.kind,  # type: ignore[attr-defined]
        tuple(
            Part(p.name, _int(p.index), tuple(p.rows), tuple(_omission(o) for o in p.omissions))
            for p in doc.parts  # type: ignore[attr-defined]
        ),
        tuple(_omission(o) for o in doc.omissions),  # type: ignore[attr-defined]
    )


def _container(c: object) -> Container:
    return Container(c.kind, c.what, c.named)  # type: ignore[attr-defined]


_SAFE = 2**53


def _safe_int(value: object) -> bool:
    """An `int` (not a `bool`) the generated code reads as the same JS number."""
    return type(value) is int and -_SAFE < value < _SAFE


# What the hand-written `Document.part` read as an index key.
_INDEX_KEY = re.compile(r"-?[0-9]+")


def _part_of(doc: Document, key: object) -> Part:
    """`Document.part`: the generated one decides for a `str` key or a safe `int` key over parts
    whose names are all `str`, the only shapes a document this reader builds has.

    Anything else (a `bool` key, an `int` past JS's safe range, a float, `None`; a hand-built
    `Document` with a part named `None` or `0`) never reached the generated code's types; the
    hand-written reader answered it, and still does, with its own loop (J96-X): a part whose
    name `==` the key, then an `int` key or an index-shaped `str` in range, else `no part <repr>`.
    """
    parts = doc.parts
    if (type(key) is str or _safe_int(key)) and all(type(p.name) is str for p in parts):
        _sync()
        held = [_g.Part(p.name, p.index, list(p.rows)) for p in parts]
        found = _g.Document(doc.kind, held).part(key)
        for at, candidate in enumerate(held):
            if candidate is found:
                return parts[at]
        raise AssertionError("the generated Document.part answered a part it was not given")
    for p in parts:
        if p.name == key:
            return p
    if isinstance(key, int) or (isinstance(key, str) and _INDEX_KEY.fullmatch(key)):
        try:
            index = int(key)
        except ValueError:
            index = -1
        if 0 <= index < len(parts):
            return parts[index]
    names = ", ".join(repr(p.name) for p in parts)
    raise DocumentReadError(f"no part {key!r}; this document has {len(parts)}: {names}")


def sniff(path: str | Path) -> Container:
    """What `path` IS. Magic bytes, then a zip's member list. The suffix is never consulted.

    This is the whole of the "do not trust the suffix" rule, in one function, so that every
    caller — the extractor and the refusal alike — reads the file the same way.
    """
    path = _path(path)
    _sync()
    return _container(_GENERATED["sniff"](path))


def _refuse(path: Path, container: Container, remedy: str) -> DocumentReadError:
    """The one refusal sentence, and it names the CONTENT before it names anything else.

    The pdf and textutil arms' (hand-written, Python-only); the generated reader has its own.
    """
    size = path.stat().st_size
    lie = ""
    if container.suffix_lies:
        lie = f"; its name says .{container.named}, which its bytes do not"
    return DocumentReadError(
        f"cannot read {path.name}: it is {container.what}, {size} bytes on disk{lie}. {remedy}"
    )


def _column(ref: str | None, fallback: int) -> tuple[int, str]:
    """`columnIndex` (`docread.ts`): a cell's own reference decides its column."""
    _sync()
    index, reason = _g.column_index(_g._JS_UNDEFINED if ref is None else ref, fallback)
    return _int(index), reason


def _letter(index: int) -> str:
    """`columnLetter` (`docread.ts`): 0 -> `A`."""
    return _GENERATED["column_letter"](index)


def extract_xlsx(path: str | Path) -> Document:
    """Every declared sheet, under ONE `XLSX_MAX_TEXT_BYTES` budget for the whole workbook."""
    path = _path(path)
    _sync()
    return _document(_g.extract_xlsx(path))


def extract_docx(path: str | Path) -> Document:
    path = _path(path)
    _sync()
    return _document(_g.extract_docx(path))


# ------------------------------------------------------------------- HTML and MIME (stdlib)

# Markup that ends a row, and markup whose text is not the document's text.
_BLOCK_TAGS = frozenset(
    "p div br hr li tr h1 h2 h3 h4 h5 h6 table tbody thead blockquote pre section article "
    "header footer nav aside figure figcaption dt dd ul ol form fieldset title".split()
)
_FIELD_TAGS = frozenset({"td", "th"})
_SILENT_TAGS = frozenset({"script", "style", "template", "noscript"})


# A decimal numeric character reference `html.unescape` would hand to `int()` as MORE than
# 4300 digits. Greedy over the digits and the optional `;` exactly as `html._charref` is, so
# the span replaced is the span `unescape` would have consumed.
_LONG_DECIMAL_CHARREF = re.compile(r"&#([0-9]{4301,})(;?)")


def _cap_charrefs(text: str) -> str:
    """Rewrite every decimal character reference `int()` would refuse in one TEXT chunk.

    `HTMLParser(convert_charrefs=True)` calls `html.unescape` on each run of text between
    tags, and `unescape` does `int(digits)` on a decimal reference; CPython refuses a decimal
    string over 4300 digits with a `ValueError` — the same cap `mcpserver._ArgMetadata`
    documents for a `part` key. Measured (job43 G1, `tests/data/docread/charref-4301-
    digits.html`): `&#` + 4301 × `1` + `;` raised out of `extract_html` and reached the
    model as an `isError` frame; the Node port, whose `parseInt` overflows to `Infinity`,
    rendered U+FFFD and read the page.

    The rewrite reproduces what `unescape` computes for a number it CAN parse. Leading zeros
    are stripped first, because `&#0…065;` is `A` to both `unescape` and `parseInt` however
    many zeros precede it; what is left is either short enough to hand back to `unescape`
    unchanged, or a number past U+10FFFF, for which `unescape` — and `parseInt`'s `Infinity`
    — is U+FFFD. Hexadecimal references are not capped: `int(s, 16)` has no digit limit.
    It runs on the chunk the parser is about to unescape and on nothing else — see
    `_HtmlText.goahead` — so a tag, an attribute or the content of a CDATA element never
    sees it.
    """

    def cap(match: re.Match[str]) -> str:
        digits = match.group(1).lstrip("0") or "0"
        if len(digits) <= 4300:
            return f"&#{digits}{match.group(2)}"
        return "\ufffd"

    return _LONG_DECIMAL_CHARREF.sub(cap, text)


def _with_bounded_unescape(name: str):
    """`HTMLParser.<name>` with `unescape` bound to the capped one, or `None` if it cannot be.

    The two methods that call `unescape` (`goahead` on text, `parse_starttag` on attribute
    values) look it up in `html.parser`'s globals; a copy of the code object with one entry
    of that namespace replaced is the same loop calling the same helpers, and nothing else
    in the process — no other parser, not `html.unescape` itself — sees the change.

    CONTAINED, `docs/roadmap-toolbox.md` row 8 entry (u). This depends on three properties of
    a CPython private method at once — the name existing, `unescape` resolving as a MODULE
    GLOBAL, and no closure — and it is called in a class body, so before this guard a single
    changed property raised `AttributeError` (or `TypeError`) at MODULE IMPORT and the MCP
    server did not start. `pyproject.toml` declares `requires-python = ">=3.11"` and CI
    measures 3.11 and 3.12, so every interpreter from 3.13 up is permitted and none is
    measured; an interpreter this package says it supports may not be able to make it fail
    to import. Measured on this machine's CPython 3.12.13: `goahead` has `'unescape' in
    co_names` True and `co_freevars ()`, `parse_starttag` the same.

    All three are checked rather than caught, because the failure that is NOT an exception is
    the dangerous one: a method that resolves `unescape` some other way would take this
    rebinding silently and go on calling the uncapped `html.unescape`. `None` here is what
    `html_rows` reads to fall back, and `HTML_UNESCAPE_BOUNDED` is what makes that visible.
    """
    method = getattr(_htmlparser312.HTMLParser, name, None)
    code = getattr(method, "__code__", None)
    if code is None or code.co_freevars:
        return None
    namespace, reaching = _bounded_namespace()
    if not _code_names(code) & reaching:
        return None
    return types.FunctionType(code, namespace, name, method.__defaults__)


def _code_names(code: types.CodeType) -> set[str]:
    """The global names `code` and every code object nested in it (a lambda, a genexp) load."""
    names = set(code.co_names)
    for const in code.co_consts:
        if isinstance(const, types.CodeType):
            names |= _code_names(const)
    return names


def _bounded_namespace() -> tuple[dict, set[str]]:
    """The parser module's globals with `unescape` capped, and each module function reaching it.

    J90-P8F: CPython 3.13.x/3.14.x (the HTML5 attribute-value fix, `_unescape_attrvalue`) moved
    `parse_starttag`'s call to `unescape` one helper down — `_unescape_attrvalue` ->
    `_replace_attr_charref` -> `unescape` — so `unescape` left `parse_starttag`'s own names and
    the binding was refused there (`HTML_UNESCAPE_BOUNDED` False, the whole-markup fallback in
    use on every 3.13 and 3.14). Rebinding ONE name was never the property; the property is that
    every path from the method to `unescape` reaches the capped one. So each plain function of
    the module that reaches `unescape`, directly or through another such function, is rebuilt
    over this one namespace, and the chain resolves through it. On 3.12 that set is empty and the
    namespace is exactly the one the single rebinding built. Since J98-2 (G8 DH1) the module is
    `_htmlparser312`, CPython 3.12.13's own on every interpreter, so that set is empty everywhere.
    """
    module = vars(_htmlparser312)
    plain = {
        n: f for n, f in module.items()
        if isinstance(f, types.FunctionType)
        and f.__module__ == _htmlparser312.__name__
        and not f.__code__.co_freevars
    }
    reaching = {"unescape"}
    grew = True
    while grew:
        grew = False
        for n, f in plain.items():
            if n not in reaching and _code_names(f.__code__) & reaching:
                reaching.add(n)
                grew = True
    namespace = {**module, "unescape": lambda text: html.unescape(_cap_charrefs(text))}
    for n in reaching - {"unescape"}:
        f = plain[n]
        rebuilt = types.FunctionType(f.__code__, namespace, n, f.__defaults__)
        rebuilt.__kwdefaults__ = f.__kwdefaults__
        namespace[n] = rebuilt
    return namespace, reaching


# The rebindings that could be built on THIS interpreter, and whether both of them could.
# `html_rows` reads the flag, a test can force it, and nothing about the fallback is silent.
_BOUNDED_UNESCAPE = {
    name: bound
    for name in ("goahead", "parse_starttag")
    if (bound := _with_bounded_unescape(name)) is not None
}
HTML_UNESCAPE_BOUNDED = len(_BOUNDED_UNESCAPE) == 2


class _HtmlText(_htmlparser312.HTMLParser):
    """HTML to rows. Block markup ends a row, `<td>`/`<th>` separate fields with a tab.

    G8 DH1 (owner ruling of 2026-12-10, landed in J98-2): the parser is CPython 3.12.13's
    `HTMLParser`, vendored as `_htmlparser312`, on every interpreter -- the parser
    `docseams.ts` `HtmlText` ports. Until J98-2 it was the interpreter's own, and 3.13.x / 3.14.x
    answer differently on abrupt comments (`<!-->`), `--!>`, script and style content, `</`
    followed by junk and markup cut off at the end.

    The tab is the point: the rest of this module renders a row as tab-separated fields, so
    an HTML table arrives in the same shape a worksheet row does and a caller does not need
    to know which container a row came from.
    """

    # The parser's own `goahead` loop with ONE name rebound: the `unescape` it calls on each
    # text chunk (and `parse_starttag` on each attribute value) is bounded. Everything
    # else — which chunks are text, that the content of `xmp`/`iframe`/`noembed`/
    # `noframes`/`script`/`style` is CDATA and never unescaped, how a tag is delimited —
    # stays the library's. Two alternatives were
    # measured and refused (H1): rewriting long references over the whole markup before
    # parsing turned `&#<4301 digits>;` inside `<xmp>` into U+FFFD where the parser keeps
    # the digits (review round 3); `convert_charrefs=False` with bounded `handle_charref`/
    # `handle_entityref` changes the library's chunking — `&#65b` is handed over as `&#`
    # and `65b`, and an `&#` with no `;` anywhere after it makes the parser emit the rest
    # of the document, tags included, as data at `close()`.
    # The rebindings are attached AFTER the class statement, from `_BOUNDED_UNESCAPE`, so an
    # interpreter that has neither method still produces a class — see `_with_bounded_unescape`
    # and `html_rows` for what happens then.

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[str] = []
        self._fields: list[str] = []
        self._silent = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in _SILENT_TAGS:
            self._silent += 1
        elif tag in _FIELD_TAGS:
            self._fields.append("")
        elif tag in _BLOCK_TAGS:
            self._flush()

    def handle_endtag(self, tag: str) -> None:
        if tag in _SILENT_TAGS:
            self._silent = max(0, self._silent - 1)
        elif tag in _BLOCK_TAGS:
            self._flush()

    def handle_data(self, data: str) -> None:
        if self._silent:
            return
        text = " ".join(data.split())
        if not text:
            return
        if self._fields:
            self._fields[-1] = f"{self._fields[-1]} {text}".strip()
        else:
            self._fields.append(text)

    def _flush(self) -> None:
        # Each field is cleaned BEFORE the join, never after: `_clean` maps a tab to a space,
        # so cleaning the joined line would erase the field separator this row is built from.
        line = "\t".join(_clean(field).strip() for field in self._fields).strip("\t").strip()
        self._fields = []
        if line:
            self.rows.append(line)

    def close(self) -> None:  # noqa: A003 - HTMLParser's own name
        super().close()
        self._flush()


for _name, _bound in _BOUNDED_UNESCAPE.items():
    setattr(_HtmlText, _name, _bound)


def html_rows(markup: str) -> tuple[str, ...]:
    """Rendered rows of one HTML fragment. A pure function of the string: no I/O, no host.

    When the per-chunk binding could not be built on this interpreter, the WHOLE MARKUP is
    capped first — the pre-H1 shape, kept as the fallback. It is measurably worse and it is
    measurably not a crash: H1 refused it as the default because `&#<4301 digits>;` inside
    `<xmp>` is CDATA the parser never unescapes, so this rewrite turns it into U+FFFD where
    the bounded binding keeps the digits. A reader that answers slightly differently beats a
    package that will not import, and the difference is one a test can see.
    """
    if not HTML_UNESCAPE_BOUNDED:
        markup = _cap_charrefs(markup)
    parser = _HtmlText()
    parser.feed(markup)
    parser.close()
    return tuple(parser.rows)



# G8 DC3-DC5 (ruled "Node", UTF-8, by the owner on 2026-12-10, landed in J98-2): the text codecs
# a MIME label can name that are not character sets read the bytes as UTF-8, as the Node port
# does (it has no decoder for them). Until J98-2 `unicode_escape` read `\u00e9` as `é` and let an
# escaped lone surrogate raise `UnicodeEncodeError` out of `extract`, `raw_unicode_escape` read
# latin-1 plus `\uXXXX`, `charmap` read latin-1, and `punycode` decoded the digits after the last
# `-` (3.12's strict-ASCII check of J90-P8F, which this replaces).
_UTF8_READ_MODULES = frozenset({"unicode_escape", "raw_unicode_escape", "charmap", "punycode"})


def _decoded_payload(payload: bytes, charset: str) -> str:
    """`payload` as text under the `charset` label: how, never whether (`_decoded_body`)."""
    try:
        if _stdlib312.codec_module(charset) in _UTF8_READ_MODULES:
            return payload.decode("utf-8", errors="replace")
        # J90-P8F: the label resolves through CPython 3.12's registry (`stdlib312.codec_decode`),
        # the one `charsets.ts` holds: 3.13/3.14's added aliases are unknown labels here too.
        return _stdlib312.codec_decode(payload, charset, errors="replace")
    except (LookupError, UnicodeError):
        return payload.decode("utf-8", errors="replace")


def _decoded_body(part: email.message.Message) -> str:
    """A part's bytes as text. A `charset` label decides HOW they are read, never WHETHER.

    `LookupError` alone was not the class. Review round 4 (M4) swept every alias in
    `encodings.aliases` through this function: 22 labels raise `LookupError` (`base64`,
    `bz2`, `hex`, `mbcs` off Windows — bytes-to-bytes codecs and absent ones), and THREE
    raise a `UnicodeError` instead — `undefined`, `idna` and `punycode`, codecs that exist,
    are reached, and refuse. `errors="replace"` does not save them: those three never consult
    the handler, `idna` raises `UnicodeError("Unsupported error handling replace")` on being
    handed one at all. Before this, each escaped `extract` uncaught and crossed the MCP wire
    as `isError` while the Node port read the same archive.

    Both are caught, and the fallback is the one an unknown label already took, so a label
    whose codec raises and a label with no codec give the same answer rather than two.
    """
    payload = part.get_payload(decode=True)
    if payload is None:
        return ""
    return _decoded_payload(payload, part.get_content_charset() or "utf-8")



def extract_mhtml(path: str | Path) -> Document:
    """A MIME message / MHTML archive: every text part, in message order (`email` walks it)."""
    path = _path(path)
    _sync()
    return _document(_g.extract_mhtml(path))


def extract_html(path: str | Path) -> Document:
    """Markup to rows, up to `TEXT_MAX_BYTES` of it, saying how much it did not read."""
    path = _path(path)
    _sync()
    return _document(_g.extract_html(path))


def _plain_rows(text: str) -> tuple[str, ...]:
    return tuple(line for line in (_clean(raw).strip() for raw in text.splitlines()) if line)



def _nonempty(doc: Document, path: Path, why: str) -> Document:
    """Empty text from a text container is a failure to read, and it must say so.

    `.xlsx` is deliberately exempt: a declared-but-empty sheet is a real part with no rows and
    J10's row counts are committed measurements. Here there is no such thing — a `.doc` that
    renders nothing is a `.doc` this reader did not read.

    THE REFUSAL CARRIES THE OMISSIONS, review round 5 (H2). `extract_html` and `extract_mhtml`
    build the `Document` with `capped` in `omissions` and hand it here, and here it raises: the
    refusal kept the reader's verdict about the content and threw away the ceiling that
    produced that verdict. MEASURED on a 16,777,291-byte `.html` whose 16 MiB `<script>`
    comment is followed by one visible sentence — `its markup carried no text outside script
    and style ... it is not an empty document`, about a document that carries text, from a
    read that stopped 75 bytes short of it. The same on a `.mht` past the ceiling, where the
    media tally went with it.

    A reader is allowed to refuse. It is not allowed to state a false fact about a file, and
    `why` is a fact about the file only when the whole file was read. Under a cap it is scoped
    to the part that was read and the unread bytes are named, so a caller who would have
    stopped looking has the one number that tells it not to.
    """
    if any(part.rows for part in doc.parts):
        return doc
    capped = next((o for o in doc.omissions if o.subject == OMIT_SIZE_CAP), None)
    media = next((o for o in doc.omissions if o.subject == OMIT_MEDIA), None)
    if capped is None:
        said = (
            f"cannot read {path.name}: it is a {doc.kind} container but {why}, so this reader "
            "has no text for it — it is not an empty document"
        )
    else:
        # The cap's own `what` is quoted rather than rebuilt, so the sentence and the omission
        # can never state different numbers, and so the clause says whose bytes were counted:
        # a file's on disk here, `textutil`'s output there.
        said = (
            f"cannot read {path.name}: it is a {doc.kind} container but {why} in the part "
            f"this reader read ({capped.what}) — the {capped.count} bytes it did not read "
            "may carry text"
        )
    if media is not None:
        said += (
            f", and it holds {media.count} embedded part(s) ({media.what}) this reader "
            "renders no text for"
        )
    raise DocumentReadError(said)



def extract_text(path: str | Path) -> Document:
    """Plain UTF-8 text in no container. It is CONTENT, and refusing it was the defect."""
    path = _path(path)
    _sync()
    return _document(_g.extract_text(path))


# ------------------------------------------------------------ legacy `.doc` / `.rtf`, probed


def textutil_path() -> str | None:
    """`/usr/bin/textutil` if this host has it, else None. Probed at call time.

    It is a macOS built-in and nothing else ships it, so assuming it would make this module
    silently wrong on Linux and in CI. J25-PREP measured every other converter absent on this
    machine (`pypdf`, `pdftotext`, `mutool`, `qpdf`, `ffmpeg`, ...), which is why the one that
    IS present gets a probe rather than a dependency.
    """
    return TEXTUTIL if os.path.isfile(TEXTUTIL) and os.access(TEXTUTIL, os.X_OK) else None


def _textutil_run(exe: str, path: Path, *args: str) -> subprocess.CompletedProcess[bytes]:
    try:
        done = subprocess.run(  # noqa: S603 - absolute path, argument list, no shell
            [exe, *args, str(path)],
            capture_output=True,
            timeout=TEXTUTIL_TIMEOUT,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise DocumentReadError(
            f"cannot read {path.name}: {TEXTUTIL} failed to run: {exc}"
        ) from None
    if done.returncode != 0:
        said = done.stderr.decode(errors="replace").strip().splitlines()
        detail = said[-1] if said else f"exit status {done.returncode}"
        raise DocumentReadError(f"cannot read {path.name}: {TEXTUTIL} refused it: {detail}")
    return done


def _textutil_type(exe: str, path: Path) -> str:
    """What `textutil` itself says the file is. `plain text` means it recognised nothing."""
    text = _textutil_run(exe, path, "-info").stdout.decode(errors="replace")
    for line in text.splitlines():
        label, _, value = line.partition(":")
        if label.strip() == "Type":
            return value.strip()
    return ""


def _cap_converted(stdout: bytes) -> tuple[bytes, tuple[Omission, ...]]:
    """`textutil`'s output up to `TEXT_MAX_BYTES`, and the `OMIT_SIZE_CAP` for what is past it.

    THE FOURTH CEILING, review round 5 (H3). `.doc` and `.rtf` had none at all: every byte the
    converter wrote was rendered, so the principle stated at `OMIT_SIZE_CAP` — "how much of a
    file this reader reads" is one number and not one per container — was contradicted two
    containers over by the same module.

    The number is `TEXT_MAX_BYTES`, and `what` names WHOSE bytes were counted rather than
    borrowing `_read_to_ceiling`'s sentence: these are the converter's, not the file's, and a
    caller must not read this omission as a statement about the `.rtf` on disk. What is NOT
    bounded here is the memory: `_textutil_run` captures the whole of a subprocess's stdout
    before this sees a byte of it, so this bounds what the reader RENDERS and the host process
    still decides how much it wrote. Saying so is the point — a comment that claimed otherwise
    is exactly what (v) shipped.
    """
    if len(stdout) <= TEXT_MAX_BYTES:
        return stdout, ()
    dropped = len(stdout) - TEXT_MAX_BYTES
    what = f"{len(stdout)} bytes {TEXTUTIL} produced; this reader reads {TEXT_MAX_BYTES}"
    return stdout[:TEXT_MAX_BYTES], (Omission(OMIT_SIZE_CAP, dropped, size=dropped, what=what),)


def extract_textutil(path: str | Path, kind: str = "doc") -> Document:
    """Convert through `textutil` and render its plain text as rows.

    The bytes of this extraction are the HOST's, not this module's, which is the one place
    where the byte-determinism the module docstring promises does not hold. It is confined to
    the two containers that have no stdlib reader.
    """
    path = Path(path)
    exe = textutil_path()
    if exe is None:
        raise DocumentReadError(
            f"cannot read {path.name}: it is {_WHAT[kind]}, which this reader converts with "
            f"{TEXTUTIL} — and {TEXTUTIL} is not on this host"
        )
    reported = _textutil_type(exe, path)
    if reported == "plain text":
        # MEASURED, 2026-08-20. Handed an OLE2 file it cannot parse, `textutil -convert txt`
        # exits 0 and echoes the raw bytes decoded as Mac Roman — mojibake, not text, and a
        # caller cannot tell it from a document. `sniff` has already established these bytes
        # are an OLE2 or RTF signature, so `Type: plain text` is textutil saying it did not
        # recognise the container. That disagreement is the refusal.
        raise DocumentReadError(
            f"cannot read {path.name}: its bytes are a {kind} container, but {TEXTUTIL} does "
            "not recognise it and reports 'Type: plain text' — converting it would return the "
            "raw bytes re-encoded, not the document's text"
        )
    done = _textutil_run(exe, path, "-convert", "txt", "-stdout")
    produced, capped = _cap_converted(done.stdout)
    rows = _plain_rows(produced.decode("utf-8", errors="replace"))
    doc = Document(
        kind=kind, parts=(Part(name="document", index=0, rows=rows),), omissions=capped
    )
    return _nonempty(doc, path, f"{TEXTUTIL} converted it to no text at all")


# ------------------------------------------------------------------ PDF, stdlib, `pdfread`


def _pdf_refusal(text: pdfread.PdfText) -> str:
    """The one sentence for a PDF that yielded no text, and it says WHICH of the reasons."""
    pages = len(text.pages)
    if text.show_ops == 0:
        return (
            f"its {pages} page(s) carry no text-showing operator at all and draw "
            f"{text.images} image(s): it is a scan. This reader extracts text and does no OCR, "
            "so there is nothing here it can read — the pages are pictures"
        )
    if text.vouched == 0 and text.unmapped:
        return (
            f"its {pages} page(s) show {text.unmapped} character code(s) through font(s) with "
            f"no /ToUnicode map ({', '.join(text.unmapped_fonts)}) — the codes are indices into "
            "a subset font's glyphs, not characters, and nothing in the file says which "
            "character each glyph draws. Decoding them anyway would return text that is "
            "indistinguishable from content and is not content"
        )
    if text.vouched:
        # MEASURED on the user's corpus: pages that run text-showing operators whose every
        # character is a space. Saying "no character" there would be false — the characters
        # were recovered and they carry nothing — so the count is given and named for what
        # it is.
        return (
            f"its {pages} page(s) ran {text.show_ops} text-showing operator(s) and produced "
            f"{text.vouched} character(s), every one of them whitespace — the file draws "
            f"{text.images} image(s) and no text"
        )
    return (
        f"its {pages} page(s) ran {text.show_ops} text-showing operator(s) and produced no "
        "character at all"
    )


def extract_pdf(path: str | Path) -> Document:
    """One `Part` per page, and a page with no rows says why rather than rendering empty.

    The page is the part because the disclosure has to be per page: a 40-page report with two
    scanned pages in the middle is readable, and the two pages that are pictures have to say
    so where their row count is stated. A document whose every page is like that is not a
    document with no text — it is a document this reader could not read, and it refuses.
    """
    path = Path(path)
    container = sniff(path)
    try:
        text = pdfread.read_pdf(path)
    except pdfread.PdfError as exc:
        # Through `_refuse`, so a PDF refusal carries what every other refusal carries: the
        # container, its size, and — D1's rule — the disagreement when the name lies.
        raise _refuse(path, container, str(exc)) from None
    except Exception as exc:  # noqa: BLE001 - see below; the type is NAMED, not swallowed
        # A PDF is a container of arbitrary bytes and this reader parses it by hand, so a
        # malformed one can reach code that expected a different shape. The property this
        # module promises is that every path out of `extract` is rows or a refusal WITH A
        # REASON — a traceback is neither. So an unexpected failure becomes a refusal that
        # names the exception type and message verbatim: the defect stays visible (it is in
        # the sentence the caller reads) while the contract holds.
        raise _refuse(
            path,
            container,
            f"its PDF structure broke this reader — {type(exc).__name__}: {exc}. That is a "
            "defect in the reader, not a property of the file, and the type above is what to "
            "report",
        ) from None
    parts = []
    for page in text.pages:
        omissions: list[Omission] = []
        if page.images and page.rows:
            omissions.append(
                Omission(
                    OMIT_MEDIA,
                    page.images,
                    size=page.image_bytes,
                    what=", ".join(page.image_kinds) or "?",
                )
            )
        if page.unmapped:
            omissions.append(
                Omission(OMIT_UNMAPPED, page.unmapped, what=", ".join(page.unmapped_fonts))
            )
        if not page.rows:
            # Counts only. WHY a page rendered nothing is FOUR machine facts, and this record
            # used to carry three of them.
            #
            # `_pdf_refusal`, thirty lines up in this same module, has named four since J25-D3:
            # no text-showing operator at all; every character shown through a font with no
            # map; every character MAPPED AND WHITESPACE; and operators that placed no
            # character either way. The page-grain record named the first two and left the
            # third indistinguishable from the fourth — so the case the real corpus has most of
            # arrived at the model as "operators ran, nothing was dropped, no rows", which
            # reads as a defect in this reader and is not one. MEASURED 2026-08-21 over the 29
            # readable PDFs under `~/Downloads` and `~/Documents/Claude/Projects`: 10 pages
            # rendered no row, 3 of them no-operator and 7 of them mapped-and-whitespace.
            #
            # `vouched` is the discriminator, and deliberately not a new counter. On a page
            # with no rows every vouched character is by construction inside a run that
            # `pdfread.show` dropped for stripping to nothing, so `vouched > 0` IS "the text
            # was recovered and it is whitespace" — and it is the same discriminator
            # `_pdf_refusal` already uses for the same distinction one grain up. Two different
            # tests for one distinction would be the defect, not the fix.
            #
            # The numbers travel under their own names because the two slots they used to
            # travel in were misread the first time anyone read them: `count` was the image
            # count, and on a subject named `unread-page` a count reads as a number of PAGES.
            # It is one page, so `count` is 1, and the fallback renderer's "1 unread-page" is
            # now true. The sentence that turns these four into a reason stays in `contract`.
            facts = (
                ("show_ops", page.show_ops),
                ("vouched", page.vouched),
                ("unmapped", page.unmapped),
                ("images", page.images),
                ("image_bytes", page.image_bytes),
            )
            omissions.append(
                Omission(
                    OMIT_UNREAD_PAGE,
                    1,
                    what=" ".join(f"{name}={value}" for name, value in facts),
                    facts=facts,
                )
            )
        parts.append(
            Part(
                name=f"page {page.number}",
                index=page.number - 1,
                rows=page.rows,
                omissions=tuple(omissions),
            )
        )
    doc = Document(kind="pdf", parts=tuple(parts))
    # CHARACTERS, not bytes. D2 measured a document of 28 rows and `text_bytes=27` whose
    # every character count is zero: the bytes were the newlines between empty rows, and a
    # `text_bytes == 0` test passes on exactly the file that has to be refused.
    #
    # MEASURED, and stated because it is not what it looks like: on the PDF path the two forms
    # are today EQUIVALENT — a mutation to `doc.text_bytes != 0` leaves the suite green —
    # because `pdfread._rows_from_runs` drops any row that strips to nothing. The character
    # form is kept anyway: that equivalence is a property of the renderer, one layer down,
    # and `test_a_row_is_never_whitespace_only` is what holds it rather than this line.
    if any(row.strip() for part in doc.parts for row in part.rows):
        return doc
    raise _refuse(path, container, _pdf_refusal(text))


def extract(path: str | Path) -> Document:
    """Dispatch on what the file IS. Anything unreadable raises, naming the container.

    The suffix is not consulted. The pdf, `.doc` and `.rtf` arms are this module's own
    (`extract_pdf`, `extract_textutil`), reached from the generated dispatch through
    `readPythonOnly` (`docseams.ts`).
    """
    path = _path(path)
    _sync()
    if sniff is not _ORIGINAL["sniff"] or _EXTRACTORS != _EXTRACTORS_AS_BUILT:
        # A caller rebound `sniff`, or `_EXTRACTORS` or an entry of it (J96-X): the hand-written
        # dispatch, which asked `sniff` and `_EXTRACTORS` by name.
        return _extract_by_name(Path(path))
    return _document(_g.extract(path))


def _extract_by_name(path: Path) -> Document:
    container = sniff(path)
    reader = _EXTRACTORS.get(container.kind)
    if reader is not None:
        return reader(path)
    raise _refuse(path, container, _g._unsupported_remedy())


def page(
    doc: Document,
    part: str | int = 0,
    offset: int = 0,
    limit: int = DEFAULT_ROW_LIMIT,
    max_bytes: int | None = None,
) -> Page:
    """Slice `limit` rows from `part` starting at `offset`, optionally under a byte ceiling.

    `offset` indexes the RENDERING, not spreadsheet row numbers. `max_bytes` is what actually
    bounds a window; at least one row is always returned so that paging cannot stall, and if
    that single row is over the ceiling it is cut to fit and the shortfall is reported in
    `truncated_bytes`. The generated `page` (`docread.ts`) decides.
    """
    target = doc.part(part)
    _sync()
    if not (_safe_int(offset) and _safe_int(limit) and (max_bytes is None or _safe_int(max_bytes))):
        return _page_by_python(target, offset, limit, max_bytes)
    got = _g.page(
        _g.Document(doc.kind, [_g.Part(target.name, target.index, list(target.rows))]),
        0,
        offset,
        limit,
        max_bytes,
    )
    return Page(
        part=got.part,
        offset=got.offset,
        rows=tuple(got.rows),
        total_rows=_int(got.totalRows),
        next_offset=None if got.nextOffset is None else _int(got.nextOffset),
        truncated_bytes=_int(got.truncatedBytes),
    )


def _page_by_python(target: Part, offset, limit, max_bytes) -> Page:  # type: ignore[no-untyped-def]
    """`page` for an `offset` / `limit` / `max_bytes` that is not a plain `int` the generated code
    reads as the same JS number (a `bool`, a float, a string an MCP caller sent): the
    hand-written reader's own loop, so what it raised (`TypeError` and its message) is what this
    raises, and a `bool` still counts as 0 or 1."""
    if offset < 0 or limit < 1:
        raise DocumentReadError(f"offset must be >= 0 and limit >= 1, got {offset} and {limit}")
    rows: list[str] = []
    used, dropped = 0, 0
    for row in target.rows[offset : offset + limit]:
        size = len(row.encode()) + (1 if rows else 0)
        if max_bytes is not None and rows and used + size > max_bytes:
            break
        if max_bytes is not None and not rows and size > max_bytes:
            cut = row.encode()[:max_bytes].decode(errors="ignore")
            dropped = len(row.encode()) - len(cut.encode())
            rows.append(cut)
            used = len(cut.encode())
            break
        rows.append(row)
        used += size
    nxt = offset + len(rows)
    return Page(
        part=target.name,
        offset=offset,
        rows=tuple(rows),
        total_rows=target.row_count,
        next_offset=nxt if nxt < target.row_count else None,
        truncated_bytes=dropped,
    )


# --------------------------------------------------------------- what a caller may rebind (J96-X)
#
# Every module-level name of the hand-written reader that one of its functions read at call
# time, and that this module still defines, reaches the generated reader as it reached the
# hand-written one (`_sync`). Measured at f32caa4a (`docs/porting.md`, "G8 as it stands", J96-X).


def _sniff_bridge(path: object) -> object:
    """`sniff` as the generated reader calls it, for a caller's `sniff`: a `Path` in, as the
    hand-written `extract` and `extract_text` handed it, and the generated `Container` out."""
    found = sniff(Path(path))  # type: ignore[arg-type]
    return _g.Container(found.kind, found.what, found.named)


def _refuse_bridge(path: object, container: object, remedy: object) -> object:
    return _refuse(Path(path), _container(container), remedy)  # type: ignore[arg-type]


def _nonempty_bridge(doc: object, path: object, why: object) -> object:
    return _nonempty(_document(doc), Path(path), why)  # type: ignore[arg-type]


def _plain_rows_bridge(text: object) -> object:
    return list(_plain_rows(text))  # type: ignore[arg-type]


def _letter_bridge(index: object) -> object:
    return _letter(_int(index))


# The hand-written dispatch table, as it was: `extract` reads it by name, so an entry a caller
# sets (or a table it binds) is the reader for that kind. Each reader is the function as bound
# when the module was imported, but doc / rtf ask `extract_textutil` by name.
_EXTRACTORS = {
    "text": extract_text,
    "xlsx": extract_xlsx,
    "docx": extract_docx,
    "pdf": extract_pdf,
    "mhtml": extract_mhtml,
    "html": extract_html,
    "doc": lambda path: extract_textutil(path, "doc"),
    "rtf": lambda path: extract_textutil(path, "rtf"),
}
_EXTRACTORS_AS_BUILT = dict(_EXTRACTORS)
# The generated dispatch reaches pdf through `readPythonOnly` (`doc_read_python_only`): this.
_EXTRACT_PDF = extract_pdf

# The generated module's own value of every name `_sync` may hand it something else for.
_GENERATED = {
    name: getattr(_g, name)
    for name in (
        "NS_S",
        "NS_W",
        "NS_R",
        "SUPPORTED",
        "TEXTUTIL_SUPPORTED",
        "XLSX_MAX_COLUMNS",
        "UNPLACED_SHAPE",
        "UNPLACED_RANGE",
        "DUPLICATE_CELL",
        "OMIT_MEDIA",
        "OMIT_BLANK_ROWS",
        "OMIT_NUMBER_FORMAT",
        "OMIT_UNREAD_PAGE",
        "OMIT_UNMAPPED",
        "OMIT_UNREAD_TAIL",
        "OMIT_SIZE_CAP",
        "OMIT_UNPLACED_CELL",
        "OMIT_DUPLICATE_CELL",
        "SUFFIX_KINDS",
        "_WHAT",
        "DocumentReadError",
        "sniff",
        "_refuse",
        "_nonempty",
        "_plain_rows",
        "column_letter",
    )
}


def _same(value: object) -> object:
    return value


# `(name, convert)`: the generated module holds this module's value of `name`, converted.
_SYNCED = (
    ("NS_S", _same),
    ("NS_W", _same),
    ("NS_R", _same),
    ("SUPPORTED", list),
    ("TEXTUTIL_SUPPORTED", list),
    ("XLSX_MAX_COLUMNS", _same),
    ("UNPLACED_SHAPE", _same),
    ("UNPLACED_RANGE", _same),
    ("DUPLICATE_CELL", _same),
    ("OMIT_MEDIA", _same),
    ("OMIT_BLANK_ROWS", _same),
    ("OMIT_NUMBER_FORMAT", _same),
    ("OMIT_UNREAD_PAGE", _same),
    ("OMIT_UNMAPPED", _same),
    ("OMIT_UNREAD_TAIL", _same),
    ("OMIT_SIZE_CAP", _same),
    ("OMIT_UNPLACED_CELL", _same),
    ("OMIT_DUPLICATE_CELL", _same),
    ("SUFFIX_KINDS", _same),
    ("_WHAT", _same),
    ("DocumentReadError", _same),
)

# `(names, generated name, bridge)`: while any of `names` is not this module's own, the
# generated module calls `bridge` by that name (a `[[rebound]]` row each).
_BRIDGED = (
    (("sniff",), "sniff", _sniff_bridge),
    (("_refuse",), "_refuse", _refuse_bridge),
    (("_nonempty",), "_nonempty", _nonempty_bridge),
    (("_plain_rows", "_clean"), "_plain_rows", _plain_rows_bridge),
    (("_letter",), "column_letter", _letter_bridge),
)

# This module's own value of every name above, and of those the adapters read through it.
_ORIGINAL = {
    name: globals()[name]
    for name in (
        *(name for name, _ in _SYNCED),
        *(name for watched, _, _ in _BRIDGED for name in watched),
        "_column",
        "_decoded_body",
        "_is_binary_control",
        "_TEXT_CONTROLS",
    )
}
