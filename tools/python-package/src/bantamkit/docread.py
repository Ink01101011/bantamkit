"""Text extraction from the documents a user hands over, addressable by part and row.

Everything this module decides (what a file IS (`sniff`), the xlsx / docx / html / mhtml / text
rows and their omissions, `extract`, `page` and its byte cut, every ceiling and refusal sentence)
is `bantamkit._generated.docread`, compiled from `runtime-ts/src/docread.ts`. Here is the Python
face over it (the frozen `Document` / `Part` / `Omission` / `Page` / `Container`, the public names
and constants) and the parsers the generated reader reaches through the adapter rows of
`runtime-ts/src/docseams.ts`: `zipfile` / `zlib`, expat, `html.parser` (`_parsed_rows`), `email`
and CPython's codecs (`_decoded_payload`). The pdf arm is compiled from `docpdf.ts`
(`extract_pdf`), and the `.doc` / `.rtf` arm from `docread.ts` (`extract_textutil`).

Standard library only.

**A suffix is a hint and is never consulted for a decision.** `extract()` sniffs the container
(magic bytes plus, for a zip, its member list), and `Document.kind` reports what the file is, not
what it is called. **A file that cannot be read is refused with a reason naming what it is**:
empty text for a scanned PDF would not tell "the page held nothing" from "it could not be seen".
Every path out of `extract()` is rows or a `DocumentReadError` naming the container.

Readable containers:

- `text`: a strict UTF-8 decode. Most files a program hands over are this.
- `xlsx`, `docx`: `zipfile` + XML.
- `pdf`: `bantamkit.pdfread`, one `Part` per page. A character whose meaning the file does not
  state (a composite font with no `/ToUnicode` map) is never emitted.
- `html`, `mhtml`: `email` + CPython 3.12.13's `html.parser` (vendored). MHTML is what "Save as
  .doc" from Confluence or Word writes.
- `doc` (real OLE2) and `rtf`: `/usr/bin/textutil`, a macOS built-in, probed at every call and
  refused by name when absent (`textutil_path()`). Its bytes are the host's, so the determinism
  below does not cover these two kinds.

**Shape.** A `Document` holds `Part`s, each a tuple of rendered rows, and `page()` slices rows: a
whole extraction does not fit a worker's window, and a character range would cut a lookup's row in
half. A row is positional tab-separated fields with empty cells preserved (the cell's `r`
reference decides its column). The same file gives the same bytes: a numeric cell emits the stored
`<v>` verbatim, sheets come in `xl/workbook.xml` order through `r:id`, rows in sheet-XML order.

**Lossiness is counted, not only documented.** `Document.omissions` (the package) and
`Part.omissions` (one sheet) hold `Omission` records: each a count with the fact behind it, never
a sentence (`contract.document_manifest` renders them, and prints the count even of an `OMIT_*`
token it does not know).

- Number formats are not applied: a date cell renders as its serial number, and
  `OMIT_NUMBER_FORMAT` names the columns, the count and the file's `numFmt` code. Only date and
  time formats are reported; currency and percent change punctuation, not the value.
- Images and embedded objects are not rendered; `OMIT_MEDIA` says how many and how many bytes.
  A picture shown on two sheets counts once for the package and once per part.
- Undeclared rows are not materialised, so a row offset is an offset into the rendering, not a
  spreadsheet row number.
- A declared row with no value renders as an empty line and counts toward `row_count`, hence
  `OMIT_BLANK_ROWS`. Empty `.docx` paragraphs are dropped and not counted.
- Tabs and newlines inside a cell or paragraph become spaces: one row is one line.
- HTML markup is discarded: script and style bodies are dropped, block elements end a row,
  `<td>`/`<th>` separate fields. No CSS, no layout.
- PDF rows are glyphs grouped by baseline and ordered by x: two columns interleave and a table
  does not come back as columns. `OMIT_UNREAD_PAGE` (with four counts saying why) and
  `OMIT_UNMAPPED` keep "nothing there" apart from "not readable".
- A plain-text file is rendered line for line, unreformatted, so a row offset is a line offset.
  `OMIT_UNREAD_TAIL` counts bytes past the point it stops being text and `OMIT_SIZE_CAP` those
  past `TEXT_MAX_BYTES`; nothing is decoded with `errors="replace"`.
- A `.doc`, `.rtf`, `.html` or `.mhtml` that yields no text is a refusal. A declared but empty
  `.xlsx` sheet is a real part with no rows.

`Part.text_bytes` is the size of the extracted text, never the file size: the two differ by
orders of magnitude.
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
    """Something the file holds that the rows do not carry, as a count and the fact behind it.

    - `subject`: an `OMIT_*` token. A renderer MUST still print an unknown token's count.
    - `count`: how many, never an estimate.
    - `size`: bytes they occupy in the container, `0` when not knowable.
    - `where`: the column letters it applies to, in column order; `()` for the whole part.
    - `what`: the machine fact: the `numFmt` format code, the MIME types.
    - `facts`: named counts in a fixed order, for a subject that needs more than one
      (`unread-page`); `what` is rendered from them.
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

    `html.unescape` does `int(digits)`, and CPython refuses a decimal string over 4300 digits
    with a `ValueError`; the Node port reads it as U+FFFD. Leading zeros are stripped first
    (`&#0…065;` is `A`); what is then still too long is past U+10FFFF, so U+FFFD. Hexadecimal
    has no digit limit. It runs only on a chunk the parser is about to unescape
    (`_HtmlText.goahead`), never on a tag or CDATA content.
    """

    def cap(match: re.Match[str]) -> str:
        digits = match.group(1).lstrip("0") or "0"
        if len(digits) <= 4300:
            return f"&#{digits}{match.group(2)}"
        return "\ufffd"

    return _LONG_DECIMAL_CHARREF.sub(cap, text)


def _with_bounded_unescape(name: str):
    """`HTMLParser.<name>` with `unescape` bound to the capped one, or `None` if it cannot be.

    `goahead` and `parse_starttag` look `unescape` up in `html.parser`'s globals, so a copy of
    the code object over a changed namespace affects nothing else in the process.

    This depends on private CPython details (the name exists, `unescape` is a module global, no
    closure) and runs in a class body, where a failure would stop the MCP server from importing.
    All three are checked rather than caught, because a method resolving `unescape` another way
    would take the rebinding silently. `None` makes `_parsed_rows` fall back, and
    `HTML_UNESCAPE_BOUNDED` shows it.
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

    Every path from the method to `unescape` must reach the capped one, so each plain function of
    the module that reaches it, directly or through another, is rebuilt over this namespace. In
    the vendored `_htmlparser312` that set is empty.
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
    """HTML to rows. Block markup ends a row, `<td>`/`<th>` separate fields with a tab, so an
    HTML table arrives in the shape a worksheet row does.

    The parser is the vendored `_htmlparser312` on every interpreter, the one `docseams.ts`
    `HtmlText` ports: later CPythons answer differently on broken markup.
    """

    # The parser's own `goahead` with the `unescape` it calls (and `parse_starttag`) bounded; which
    # chunks are text, what is CDATA and how a tag is delimited stay the library's. Rewriting the
    # whole markup first would change digits inside `<xmp>`, and `convert_charrefs=False` changes
    # the chunking. Attached AFTER the class statement, so an interpreter with neither method still
    # gets a class (`_with_bounded_unescape`, `_parsed_rows`).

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

    When the per-chunk binding could not be built, the whole markup is capped first: it answers
    differently inside CDATA such as `<xmp>`, which is better than a package that will not import.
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



# The text codecs a MIME label can name that are not character sets (`unicode_escape`,
# `raw_unicode_escape`, `charmap`, `punycode`) read the bytes as UTF-8, as the Node port does. As
# codecs they would answer differently, and `unicode_escape` can raise out of `extract`.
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
    """Slice `limit` rows from `part` at `offset` (in the rendering), optionally under `max_bytes`.

    At least one row is returned so that paging cannot stall; a single row over the ceiling is
    cut and the shortfall is reported in `truncated_bytes`. The generated `page` decides.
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
