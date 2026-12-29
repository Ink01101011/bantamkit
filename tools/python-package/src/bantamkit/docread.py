"""Text extraction from the documents a user hands over — addressable by part and row.

GENERATED SINCE #316 G8 (J96-4). Everything this module decides — what a file IS (`sniff`), the
xlsx / docx / html / mhtml / text rows and their omissions, `extract`, `page` and its byte cut,
every ceiling and every refusal sentence — is `bantamkit._generated.docread`, compiled from
`runtime-ts/src/docread.ts`. What is left here is the Python face over it (the frozen
`Document` / `Part` / `Omission` / `Page` / `Container`, the public names and the constants)
and the parsers the generated reader reaches through `runtime-ts/src/docseams.ts`'s
adapter rows, which are this module's own: `zipfile` / `zlib`, expat, `html.parser`
(`_parsed_rows`), `email` and CPython's codecs (`_decoded_payload`). The pdf arm is compiled from
`docpdf.ts` (`extract_pdf`), and the `.doc` / `.rtf` arm from `docread.ts` (`extract_textutil`).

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
  `docpdf.ts` chooses between one grain up.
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

import html
import re
import types
from collections.abc import Callable as _Callable
from dataclasses import dataclass
from pathlib import Path

from bantamkit.client import BantamError  # noqa: F401  (the base `DocumentReadError` extends)

from . import _htmlparser312
from . import stdlib312 as _stdlib312
from ._generated import docread as _g

__all__ = [
    "Container",
    "DEFAULT_ROW_LIMIT",
    "DUPLICATE_CELL",
    "Document",
    "DocumentReadError",
    "HTML_UNESCAPE_BOUNDED",
    "NS_R",
    "NS_S",
    "NS_W",
    "OMIT_BLANK_ROWS",
    "OMIT_DUPLICATE_CELL",
    "OMIT_MEDIA",
    "OMIT_NUMBER_FORMAT",
    "OMIT_SIZE_CAP",
    "OMIT_UNMAPPED",
    "OMIT_UNPLACED_CELL",
    "OMIT_UNREAD_PAGE",
    "OMIT_UNREAD_TAIL",
    "Omission",
    "PAGE_MAX_BYTES",
    "PAGE_MAX_ROWS",
    "Page",
    "Part",
    "SUFFIX_KINDS",
    "SUPPORTED",
    "TEXTUTIL",
    "TEXTUTIL_SUPPORTED",
    "TEXTUTIL_TIMEOUT",
    "TEXT_MAX_BYTES",
    "UNPLACED_RANGE",
    "UNPLACED_SHAPE",
    "XLSX_MAX_COLUMNS",
    "XLSX_MAX_TEXT_BYTES",
    "ZIP_MEMBER_MAX_BYTES",
    "extract",
    "extract_docx",
    "extract_html",
    "extract_mhtml",
    "extract_pdf",
    "extract_text",
    "extract_textutil",
    "extract_xlsx",
    "html_rows",
    "page",
    "sniff",
    "textutil_path",
]

NS_S = _g.NS_S
NS_W = _g.NS_W
NS_R = _g.NS_R

# Read directly, by this module, with nothing outside the standard library. Printed by
# `_unsupported_remedy`, so the sentence lists the formats in exactly this order.
SUPPORTED = tuple(_g.SUPPORTED)
# Read by converting through the host's `textutil`. Not stdlib, so named apart from SUPPORTED.
TEXTUTIL_SUPPORTED = tuple(_g.TEXTUTIL_SUPPORTED)
TEXTUTIL = _g.TEXTUTIL
TEXTUTIL_TIMEOUT = int(_g.TEXTUTIL_TIMEOUT)
DEFAULT_ROW_LIMIT = int(_g.DEFAULT_ROW_LIMIT)
# The most rows one `page` call may return, and the default byte ceiling on that window. Both
# are the MCP tool's (`mcpserver.py`), declared here so the two runtimes' readers state them.
PAGE_MAX_ROWS = int(_g.PAGE_MAX_ROWS)
PAGE_MAX_BYTES = int(_g.PAGE_MAX_BYTES)
# How much of a plain-text file (and of an `.html` / `.mhtml`'s markup) this reader reads.
TEXT_MAX_BYTES = int(_g.TEXT_MAX_BYTES)

# The subjects an `Omission` can carry. Stable tokens, because a renderer switches on them; what
# each one counts is said where they are written (`docread.ts`).
OMIT_MEDIA = _g.OMIT_MEDIA
OMIT_BLANK_ROWS = _g.OMIT_BLANK_ROWS
OMIT_NUMBER_FORMAT = _g.OMIT_NUMBER_FORMAT
OMIT_UNREAD_PAGE = _g.OMIT_UNREAD_PAGE
OMIT_UNMAPPED = _g.OMIT_UNMAPPED
OMIT_UNREAD_TAIL = _g.OMIT_UNREAD_TAIL
OMIT_SIZE_CAP = _g.OMIT_SIZE_CAP
OMIT_UNPLACED_CELL = _g.OMIT_UNPLACED_CELL
OMIT_DUPLICATE_CELL = _g.OMIT_DUPLICATE_CELL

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

        The generated `Document.part` (`docread.ts`) decides.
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
# The generated reader's own dicts: an entry a caller sets in either reaches `sniff`. A dict bound
# in their place does not (#316 R3).
SUFFIX_KINDS = _g.SUFFIX_KINDS
_WHAT = _g._WHAT

# How much ONE MEMBER of a zip this reader will decompress and parse, how wide a row may be, and
# how much text one workbook may render: measured and argued in `docread.ts`.
ZIP_MEMBER_MAX_BYTES = int(_g.ZIP_MEMBER_MAX_BYTES)
XLSX_MAX_COLUMNS = int(_g.XLSX_MAX_COLUMNS)
UNPLACED_SHAPE = _g.UNPLACED_SHAPE
UNPLACED_RANGE = _g.UNPLACED_RANGE
DUPLICATE_CELL = _g.DUPLICATE_CELL
XLSX_MAX_TEXT_BYTES = int(_g.XLSX_MAX_TEXT_BYTES)


# --------------------------------------------------------------- the generated reader, wrapped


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
    # Sheets that name one part share its lists, and share the tuples made of them.
    made: dict[int, tuple] = {}

    def once(items: list, make: _Callable[[list], tuple]) -> tuple:
        if id(items) not in made:
            made[id(items)] = make(items)
        return made[id(items)]

    def omissions(items: list) -> tuple[Omission, ...]:
        return tuple(_omission(o) for o in items)

    return Document(
        doc.kind,  # type: ignore[attr-defined]
        tuple(
            Part(p.name, _int(p.index), once(p.rows, tuple), once(p.omissions, omissions))
            for p in doc.parts  # type: ignore[attr-defined]
        ),
        tuple(_omission(o) for o in doc.omissions),  # type: ignore[attr-defined]
    )


def _container(c: object) -> Container:
    return Container(c.kind, c.what, c.named)  # type: ignore[attr-defined]


def _whole(value: object, what: str = "an int") -> int:
    """`value` as a plain `int` (a `bool` counts as 0 or 1), or a `TypeError`."""
    if isinstance(value, int):
        return int(value)
    raise TypeError(f"expected {what}, got {type(value).__name__}")


def _part_of(doc: Document, key: object) -> Part:
    """`Document.part`: the generated one decides, over the same parts in the same order."""
    asked = str(key) if isinstance(key, str) else _whole(key, "a str or an int")
    held = [_g.Part(p.name, p.index, list(p.rows)) for p in doc.parts]
    found = _g.Document(doc.kind, held).part(asked)
    return next(ours for ours, part in zip(doc.parts, held, strict=True) if part is found)


def sniff(path: str | Path) -> Container:
    """What `path` IS. Magic bytes, then a zip's member list. The suffix is never consulted.

    This is the whole of the "do not trust the suffix" rule, in one function, so that every
    caller — the extractor and the refusal alike — reads the file the same way.
    """
    path = _path(path)
    return _container(_g.sniff(path))


def _column(ref: str | None, fallback: int) -> tuple[int, str]:
    """`columnIndex` (`docread.ts`): a cell's own reference decides its column."""
    index, reason = _g.column_index(_g._JS_UNDEFINED if ref is None else ref, fallback)
    return _int(index), reason


def _letter(index: int) -> str:
    """`columnLetter` (`docread.ts`): 0 -> `A`."""
    return _g.column_letter(index)


def extract_xlsx(path: str | Path) -> Document:
    """Every declared sheet, under ONE `XLSX_MAX_TEXT_BYTES` budget for the whole workbook."""
    path = _path(path)
    return _document(_g.extract_xlsx(path))


def extract_docx(path: str | Path) -> Document:
    path = _path(path)
    return _document(_g.extract_docx(path))


# ------------------------------------------------------------------- HTML and MIME (stdlib)

# A decimal numeric character reference `html.unescape` would hand to `int()` as MORE than
# 4300 digits. Greedy over the digits and the optional `;` exactly as `html._charref` is, so
# the span replaced is the span `unescape` would have consumed.
_LONG_DECIMAL_CHARREF = re.compile(r"&#([0-9]{4301,})(;?)")


def _cap_charrefs(text: str) -> str:
    """Rewrite every decimal character reference `int()` would refuse in one TEXT chunk.

    `HTMLParser(convert_charrefs=True)` calls `html.unescape` on each run of text between
    tags, and `unescape` does `int(digits)` on a decimal reference; CPython refuses a decimal
    string over 4300 digits with a `ValueError`. Measured (job43 G1,
    `tests/data/docread/charref-4301- digits.html`): `&#` + 4301 × `1` + `;` raised out of
    `extract_html` and reached the model as an `isError` frame; the Node port, whose
    `parseInt` overflows to `Infinity`, rendered U+FFFD and read the page.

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
    `_parsed_rows` reads to fall back, and `HTML_UNESCAPE_BOUNDED` is what makes that visible.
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


# `locatetagend` with its `*` possessive, and `attrfind_tolerant` over up to a thousand attributes
# in one match that names none of them: each attribute is matched in one way only, so both end where
# the library's do. The reader reads no attribute, and a tag may hold a million of them.
_NAME = r"""(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*"""
_VALUE = r"""[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*)"""
_TAG_END = re.compile(
    rf"[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:{_NAME}(?:{_VALUE})?[\t\n\r\f /]*)*+>?"
)
_MANY_ATTRIBUTES = re.compile(
    rf"()(=)?()(?:{_NAME}(?:{_VALUE})?(?:[\t\n\r\f ]|/(?!>))*){{1,1000}}+"
)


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
    namespace = {
        **module,
        "unescape": lambda text: html.unescape(_cap_charrefs(text)),
        "attrfind_tolerant": _MANY_ATTRIBUTES,
        "locatetagend": _TAG_END,
    }
    for n in reaching - {"unescape"}:
        f = plain[n]
        rebuilt = types.FunctionType(f.__code__, namespace, n, f.__defaults__)
        rebuilt.__kwdefaults__ = f.__kwdefaults__
        namespace[n] = rebuilt
    return namespace, reaching


# The rebindings that could be built on THIS interpreter, and whether both of them could.
# `_parsed_rows` reads the flag, a test can force it, and nothing about the fallback is silent.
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
    # and `_parsed_rows` for what happens then.

    def __init__(self, tags: dict[str, list[str]]) -> None:
        super().__init__(convert_charrefs=True)
        self._block = frozenset(tags["block"])
        self._field = frozenset(tags["field"])
        self._quiet = frozenset(tags["silent"])
        self.rows: list[str] = []
        # Each field in the pieces it came in, joined once.
        self._fields: list[list[str]] = []
        self._silent = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in self._quiet:
            self._silent += 1
        elif tag in self._field:
            self._fields.append([])
        elif tag in self._block:
            self._flush()

    def handle_endtag(self, tag: str) -> None:
        if tag in self._quiet:
            self._silent = max(0, self._silent - 1)
        elif tag in self._block:
            self._flush()

    def handle_data(self, data: str) -> None:
        if self._silent:
            return
        text = " ".join(data.split())
        if not text:
            return
        if self._fields:
            self._fields[-1].append(text)
        else:
            self._fields.append([text])

    def _flush(self) -> None:
        # A piece is split and joined by blanks already, so no tab or line end is left in it.
        line = "\t".join(" ".join(field) for field in self._fields).strip("\t").strip()
        self._fields = []
        if line:
            self.rows.append(line)

    def close(self) -> None:  # noqa: A003 - HTMLParser's own name
        super().close()
        self._flush()


for _name, _bound in _BOUNDED_UNESCAPE.items():
    setattr(_HtmlText, _name, _bound)
for _name in ("check_for_whole_start_tag", "parse_endtag"):
    _own = getattr(_htmlparser312.HTMLParser, _name).__code__
    _bound = types.FunctionType(_own, {**vars(_htmlparser312), "locatetagend": _TAG_END}, _name)
    setattr(_HtmlText, _name, _bound)


def _parsed_rows(markup: str, tags: dict[str, list[str]]) -> list[str]:
    """Rendered rows of one HTML fragment, by the tag lists of `docread.ts`: the row `parsedRows`.

    When the per-chunk binding could not be built on this interpreter, the WHOLE MARKUP is
    capped first — the pre-H1 shape, kept as the fallback. It is measurably worse and it is
    measurably not a crash: H1 refused it as the default because `&#<4301 digits>;` inside
    `<xmp>` is CDATA the parser never unescapes, so this rewrite turns it into U+FFFD where
    the bounded binding keeps the digits. A reader that answers slightly differently beats a
    package that will not import, and the difference is one a test can see.
    """
    if not HTML_UNESCAPE_BOUNDED:
        markup = _cap_charrefs(markup)
    parser = _HtmlText(tags)
    parser.feed(markup)
    parser.close()
    return parser.rows


def html_rows(markup: str) -> tuple[str, ...]:
    """Rendered rows of one HTML fragment. A pure function of the string: no I/O, no host."""
    return tuple(_g.html_rows(markup))



# G8 DC3-DC5 (ruled "Node", UTF-8, by the owner on 2026-12-10, landed in J98-2): the text codecs
# a MIME label can name that are not character sets read the bytes as UTF-8, as the Node port
# does (it has no decoder for them). Until J98-2 `unicode_escape` read `\u00e9` as `é` and let an
# escaped lone surrogate raise `UnicodeEncodeError` out of `extract`, `raw_unicode_escape` read
# latin-1 plus `\uXXXX`, `charmap` read latin-1, and `punycode` decoded the digits after the last
# `-` (3.12's strict-ASCII check of J90-P8F, which this replaces).
_UTF8_READ_MODULES = frozenset({"unicode_escape", "raw_unicode_escape", "charmap", "punycode"})


def _decoded_payload(payload: bytes, charset: str) -> str:
    """`payload` as text under the `charset` label: how, never whether.

    A label with no codec raises `LookupError`, and one whose codec refuses (`undefined`, `idna`,
    which never ask the error handler) a `UnicodeError`: both are read as UTF-8.
    """
    try:
        if _stdlib312.codec_module(charset) in _UTF8_READ_MODULES:
            return payload.decode("utf-8", errors="replace")
        # J90-P8F: the label resolves through CPython 3.12's registry (`stdlib312.codec_decode`),
        # the one `charsets.ts` holds: 3.13/3.14's added aliases are unknown labels here too.
        return _stdlib312.codec_decode(payload, charset, errors="replace")
    except (LookupError, UnicodeError):
        return payload.decode("utf-8", errors="replace")


def extract_mhtml(path: str | Path) -> Document:
    """A MIME message / MHTML archive: every text part, in message order (`email` walks it)."""
    path = _path(path)
    return _document(_g.extract_mhtml(path))


def extract_html(path: str | Path) -> Document:
    """Markup to rows, up to `TEXT_MAX_BYTES` of it, saying how much it did not read."""
    path = _path(path)
    return _document(_g.extract_html(path))


def extract_text(path: str | Path) -> Document:
    """Plain UTF-8 text in no container. It is CONTENT, and refusing it was the defect."""
    path = _path(path)
    return _document(_g.extract_text(path))


# ------------------------------------------------------------ legacy `.doc` / `.rtf`, probed


def textutil_path() -> str | None:
    """`/usr/bin/textutil` if this host has it, else None. Probed at call time."""
    return _g.textutil_path(TEXTUTIL)


def extract_textutil(path: str | Path, kind: str = "doc") -> Document:
    """Convert through `textutil` and render its plain text as rows.

    The generated `extractTextutil` (`docread.ts`) decides; it is handed this module's
    `TEXTUTIL`, `TEXT_MAX_BYTES` and `TEXTUTIL_TIMEOUT` at each call.
    """
    path = _path(path)
    return _document(_g.extract_textutil(path, kind, TEXTUTIL, TEXT_MAX_BYTES, TEXTUTIL_TIMEOUT))


# ------------------------------------------------------------------ PDF, `docpdf.ts`


def extract_pdf(path: str | Path) -> Document:
    """One `Part` per page, and a page with no rows says why rather than rendering empty.

    The generated `extractPdf` (`docread.ts`, `docpdf.ts`) decides, for both runtimes.
    """
    return _document(_g.extract_pdf(_path(path)))


def extract(path: str | Path) -> Document:
    """Dispatch on what the file IS. Anything unreadable raises, naming the container.

    The suffix is not consulted. The `.doc` and `.rtf` arm (`extract_textutil`) is reached from
    the generated dispatch through `readByModule` (`docseams.ts`).
    """
    return _document(_g.extract(_path(path)))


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
    got = _g.page(
        _g.Document(doc.kind, [_g.Part(target.name, target.index, list(target.rows))]),
        0,
        _whole(offset),
        _whole(limit),
        None if max_bytes is None else _whole(max_bytes),
    )
    return Page(
        part=got.part,
        offset=_int(got.offset),
        rows=tuple(got.rows),
        total_rows=_int(got.totalRows),
        next_offset=None if got.nextOffset is None else _int(got.nextOffset),
        truncated_bytes=_int(got.truncatedBytes),
    )
