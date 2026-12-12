"""The layer boundary, made executable: byte-identity, core purity, import direction."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bantamkit.client import BantamError, Message, ToolCall
from bantamkit.contract import (
    critique_feedback,
    document_error,
    document_manifest,
    document_offset_past_end,
    document_page,
    document_paste,
    document_unknown,
    json_answer_retry,
    load_contract,
    loop_note,
    loop_warn,
    render_evidence,
    schema_error,
    schema_instruction,
    schema_retry_feedback,
    tool_argument_types,
    tool_arguments,
    tool_failed,
)
from bantamkit.profile import default as profile_default
from bantamkit.profile import default_float as profile_default_float
from bantamkit.profile import load_profile

SRC = Path(__file__).resolve().parents[1] / "src" / "bantamkit"

# The exact pre-split literals. If any golden test below fails, the refactor
# changed prompt bytes — that is a defect in the refactor, never in this file.
GOLDEN_SCHEMA_INSTRUCTION = "Return ONLY a JSON object matching this JSON Schema. No prose.\n"
GOLDEN_SCHEMA_RETRY = "boom\nReturn ONLY a JSON object matching the schema."
# Updated deliberately in the RB-P5 cycle (RP4d): the retry verb was the defect.
# "Revise and answer again." points the answerer at its own previous string, so a
# 4b told "the version is not present in the evidence" edited `imgproc-cli-0.1.0`
# into `imgproc-cli-<version>` instead of reading the VERSION file it had never
# opened. The replacement names the missing-evidence case and its remedy.
GOLDEN_CRITIQUE = (
    "A reviewer scored your answer 2/10 (needs >= 7). Feedback: too short\n"
    "If the feedback says a value is missing, unverified, or absent from your "
    "evidence, that is a fact you never looked up: call your tools and read the "
    "source that has it. Do not reword, generalise, or hedge the previous answer "
    "to work around the gap. Then answer again."
)
GOLDEN_EVIDENCE_EMPTY = "(no tool calls were made)"
# New in the contract-robustness cycle (P4), so not a "pre-split" literal — but it is
# model-facing wording and pinned here for the same reason all the others are.
GOLDEN_JSON_ANSWER_RETRY = (
    "Your answer contains no JSON. Restate your final answer as ONLY the JSON "
    "requested by the task, with no prose around it."
)
# The LoopGuard injection wording (spec §2), pinned before the component exists:
# the words are the contract, the streak mechanics are not.
GOLDEN_LOOP_NOTE = (
    "(you have now received this exact result 4 times; it will not change. "
    "Do something different or give your final answer now)"
)
GOLDEN_LOOP_WARN = (
    "(STOP calling tools. Give your final answer now, in exactly the format the task asked for.)"
)
# New in the document-reader cycle (J10 X3), so not a "pre-split" literal — pinned here for
# the same reason all the others are: these are the ONLY sentences the reader pair puts in
# front of the model, and the layer rule exists because model-facing wording is exactly what
# did not transfer cross-model. A golden here changing is a contract change, never a refactor.
GOLDEN_DOCUMENT_MANIFEST = (
    'inventory.xlsx (xlsx) part 0 "stock": 3 rows, numbered 0 to 2\n'
    "  row 0 is the header: sku\tunits\n"
    "  row 1 is the first data row: SKU-000001\t7\n"
    "  row 2 is the last data row: SKU-000002\t9"
)
GOLDEN_DOCUMENT_MANIFEST_EMPTY = "no documents are attached to this task"
# J25-D2. The disclosure lines, pinned for the same reason and one more: they are the ONLY
# place the model is told that a row count it is about to plan against describes empty lines,
# or that a number it is about to read back is a serial date. The numbers below are the real
# ones re-derived from `~/Downloads/step test.xlsx` and the timesheet, not invented shapes.
GOLDEN_DOCUMENT_MANIFEST_OMISSIONS = (
    "step test.xlsx: the file also holds 56 embedded file(s) (png) totalling 18590162 bytes, "
    "which no row can carry \u2014 this reader renders no image or embedded object\n"
    'step test.xlsx (xlsx) part 2 "Result Ma 2": 28 rows, numbered 0 to 27\n'
    "  row 0 is the header: \n"
    "  row 1 is the first data row: \n"
    "  row 27 is the last data row: \n"
    "  NOT in those rows: 15 embedded file(s), 4534145 bytes, anchored to this part\n"
    "  28 of those 28 rows carry no cell value at all and render as an empty line\n"
    "  column(s) A: 31 cell(s) store a NUMBER under the date/time format "
    "[$-409]dd\\-mmm\\-yy \u2014 this reader renders the stored serial number verbatim and "
    "does not convert it to a date; convert it with that format code if you need one"
)
# An omission whose subject this layer has no template for is still PRINTED. The count is
# what must never vanish; a slightly generic line is the acceptable cost of the lag.
GOLDEN_DOCUMENT_MANIFEST_UNKNOWN_SUBJECT = (
    'x.xlsx (xlsx) part 0 "s": 1 rows, numbered 0 to 0\n'
    "  row 0 is the header: a\n"
    "  NOT in those rows: 7 chart-series (bar, line)"
)
GOLDEN_DOCUMENT_PAGE = (
    'inventory.xlsx "stock" rows 4-5 of 12001; each line below begins with its own row number\n'
    "4\tSKU-000004\n"
    "5\tSKU-000005\n"
    "more rows follow: call document_read again with offset=6"
)
GOLDEN_DOCUMENT_PAGE_END = (
    'inventory.xlsx "stock" rows 11999-12000 of 12001; each line below begins with its own '
    "row number\n"
    "11999\tSKU-011999\n"
    "12000\tSKU-012000\n"
    'that was the last row of "stock"'
)
GOLDEN_DOCUMENT_PAGE_TRUNCATED = (
    'wide.xlsx "wide" rows 3-3 of 10; each line below begins with its own row number\n'
    "3\tXXX\n"
    "row 3 was too long for one page and was cut: 400 bytes dropped\n"
    "more rows follow: call document_read again with offset=4"
)
GOLDEN_DOCUMENT_UNKNOWN = (
    "error: no document named sales.xlsx; this task has: inventory.xlsx, notes.docx"
)
GOLDEN_DOCUMENT_OFFSET_PAST_END = (
    'error: offset 99999 is past the end of "stock", which has 12001 rows numbered 0 to 12000'
)
GOLDEN_DOCUMENT_ERROR = "error: no part 'sales'; this document has 1: 'stock'"
# New in the document-reader cycle (J10 X5): the `paste` arm's system message. Pinned for a
# reason the reader pair's goldens do not have — `paste` registers NO tool, so these lines are
# the only thing standing between the model and reading a 4.76% head as the whole sheet. The
# completeness sentence is the arm's honesty, and the bar's §10.2 clause 4 makes changing it a
# change of ARM, not a change of wording.
GOLDEN_DOCUMENT_PASTE_COMPLETE = (
    "The following document content is attached to this task. Fields in a row are separated "
    "by tabs, rows are given in order, and row 0 of each part is its header.\n"
    'inventory-small.xlsx (xlsx) part 0 "stock": 3 rows, numbered 0 to 2; 3 of them are '
    "shown below.\n"
    '  rows 0 to 2 are shown, which is every row of "stock": this copy is COMPLETE.\n'
    "sku\tunits\n"
    "SKU-000001\t7\n"
    "SKU-000002\t9"
)
GOLDEN_DOCUMENT_PASTE_TRUNCATED = (
    "The following document content is attached to this task. Fields in a row are separated "
    "by tabs, rows are given in order, and row 0 of each part is its header.\n"
    'inventory.xlsx (xlsx) part 0 "stock": 12001 rows, numbered 0 to 12000; 2 of them are '
    "shown below.\n"
    '  rows 0 to 1 are shown; rows 2 to 12000 of "stock" are NOT shown and no tool is '
    "attached that can fetch them. This copy is PARTIAL.\n"
    "sku\tunits\n"
    "SKU-000001\t7"
)
GOLDEN_DOCUMENT_PASTE_NONE = (
    "The following document content is attached to this task. Fields in a row are separated "
    "by tabs, rows are given in order, and row 0 of each part is its header.\n"
    'second.xlsx (xlsx) part 0 "notes": 9 rows, numbered 0 to 8; 0 of them are shown below.\n'
    '  no rows of "notes" are shown and no tool is attached that can fetch them.'
)

# Fragments that must never reappear in core sources.
MOVED_FRAGMENTS = (
    "Return ONLY",
    "A reviewer scored",
    "(no tool calls",
    "not parseable JSON",
    "contains no JSON",
    "you have now received",
    "STOP calling tools",
    "rows, numbered 0 to",
    "is the first data row",
    "begins with its own row number",
    "more rows follow",
    "no document named",
    "is past the end of",
    "The following document content",
    "of them are shown below",
    "this copy is COMPLETE",
    "This copy is PARTIAL",
    "no tool is attached that can fetch them",
    # 2026-08-20. `Agent._dispatch` formatted these itself and interpolated the exception,
    # so a model that sent one undeclared argument was handed a Python qualname.
    "fix the arguments and retry",
    "does not take the arguments",
    "takes no arguments at all",
    # 2026-08-20, RB-P86. The same leak one layer in: a DECLARED argument of the wrong type
    # reached a handler and the model read `unhashable type: 'dict'`.
    "was called with the wrong type of argument",
    "must be type",
    # 2026-08-20, J25-D2. The disclosure lines. `docread` counts what it left out and hands
    # the counts over as primitives; the sentences that carry them are this layer's.
    "which no row can carry",
    "NOT in those rows",
    "carry no cell value at all",
    "renders the stored serial number verbatim",
    # 2026-08-20, J25-D3. The PDF reader's two page-level silences. `pdfread` counts show-ops,
    # images and unmapped characters; the sentence that turns those counts into "could not
    # read, NOT empty" is this layer's and must not drift back into the reader.
    #
    # Only the MANIFEST's own phrasing is guarded here. `/ToUnicode` and "glyph" are the
    # format's vocabulary and a REFUSAL in core names them too (`docread._pdf_refusal`, which
    # raises an exception rather than rendering an observation) — guarding a shared noun would
    # be guarding the subject rather than the wording.
    "rendered NO row",
    "NOT the same as the page being empty",
)
CORE_MODULES = (
    "agent.py",
    "budget.py",
    "docread.py",
    "pdfread.py",
    "skillaudit.py",
    "loopguard.py",
    "structured.py",
    "critique.py",
    "evalrun.py",
    "mcpserver.py",
    # 2026-09-18, W3. `workplan.py` landed as a Layer 1 core module in W1 and its purity
    # was asserted by its own docstring and nothing mechanical. MEASURED before adding it:
    # a contract literal pasted into it left this file at `44 passed`.
    "workplan.py",
)
LAYER_MODULES = ("contract.py", "profile.py")
FORBIDDEN_IMPORTS = (
    "agent",
    "docread",
    "structured",
    "critique",
    "evalrun",
    "filegraph",
    "loopguard",
    "memory",
    # #200 (job70 T200-9): the touch graph is core; contract/profile must not reach it.
    "touch",
)

PRE_SPLIT_DEFAULTS = {
    ("agent", "max_turns"): 10,
    ("agent", "observation_budget"): 4096,
    ("structured", "max_retries"): 3,
    ("schema_gate", "max_attempts"): 3,
    ("critique", "max_rounds"): 3,
    ("critique", "evidence_budget"): 4096,
}


def test_schema_instruction_bytes():
    schema = {"type": "object", "properties": {"a": {"type": "integer"}}}
    assert schema_instruction(schema) == GOLDEN_SCHEMA_INSTRUCTION + json.dumps(schema)


def test_schema_retry_bytes():
    assert schema_retry_feedback("boom") == GOLDEN_SCHEMA_RETRY


def test_critique_feedback_bytes():
    assert critique_feedback(score=2, threshold=7, feedback="too short") == GOLDEN_CRITIQUE


def test_render_evidence_bytes():
    messages = [
        Message(
            role="assistant",
            content="",
            tool_calls=[ToolCall(id="t1", name="lookup", arguments={"key": "port"})],
        ),
        Message(role="tool", content="5432", tool_call_id="t1"),
    ]
    assert render_evidence(messages) == 'lookup({"key": "port"}) -> 5432'
    assert render_evidence([]) == GOLDEN_EVIDENCE_EMPTY


def test_json_answer_retry_bytes():
    assert json_answer_retry() == GOLDEN_JSON_ANSWER_RETRY


def test_loop_note_bytes():
    assert loop_note(4) == GOLDEN_LOOP_NOTE


def test_loop_warn_bytes():
    assert loop_warn() == GOLDEN_LOOP_WARN


def test_document_manifest_bytes():
    assert (
        document_manifest(
            [
                {
                    "document": "inventory.xlsx",
                    "kind": "xlsx",
                    "index": 0,
                    "part": "stock",
                    "row_count": 3,
                    "rows": ["sku\tunits", "SKU-000001\t7", "SKU-000002\t9"],
                }
            ]
        )
        == GOLDEN_DOCUMENT_MANIFEST
    )
    assert document_manifest([]) == GOLDEN_DOCUMENT_MANIFEST_EMPTY


# The part entry J25-D2 measured out of `~/Downloads/step test.xlsx`, plus the timesheet's
# real date column, so one golden covers all four disclosure lines.
OMITTING_PART = {
    "document": "step test.xlsx",
    "kind": "xlsx",
    "index": 2,
    "part": "Result Ma 2",
    "row_count": 28,
    "rows": [""] * 28,
    "omissions": [
        {"subject": "media", "count": 15, "size": 4534145, "where": [], "what": "png"},
        {"subject": "blank-rows", "count": 28, "size": 0, "where": [], "what": ""},
        {
            "subject": "number-format",
            "count": 31,
            "size": 0,
            "where": ["A"],
            "what": r"[$-409]dd\-mmm\-yy",
        },
    ],
}
OMITTING_PACKAGE = [
    {
        "document": "step test.xlsx",
        "omissions": [
            {"subject": "media", "count": 56, "size": 18590162, "where": [], "what": "png"}
        ],
    }
]


def test_document_manifest_omission_bytes():
    got = document_manifest([OMITTING_PART], OMITTING_PACKAGE)
    assert got == GOLDEN_DOCUMENT_MANIFEST_OMISSIONS


# J25-D3, corrected 2026-08-22. The two page-level omissions the PDF reader produces. The
# entries below are the shape `docread.extract_pdf` builds for a page that rendered nothing:
# `count` is 1 because it is ONE page, and the four machine facts that say WHY travel in
# `facts` under their own names. They used to travel in `count` (the images) and `what` (the
# operators), and the first reader to consult one read `count` as a page count and published a
# coverage figure that was wrong — which is the argument for the named form and the reason it
# is written down here.
#
# FOUR cases, not three. `docread._pdf_refusal` has chosen between four since J25-D3; the
# page-grain sentence chose between three, so a page whose every character MAPPED and is
# whitespace was rendered by the branch that blames the reader. MEASURED 2026-08-21 over the
# user's 29 readable PDFs: 10 pages rendered no row, 3 no-operator and 7 mapped-and-whitespace.
UNREAD_PAGE_ENTRY = {
    "document": "scan.pdf",
    "kind": "pdf",
    "index": 4,
    "part": "page 5",
    "row_count": 0,
    "rows": [],
}
GOLDEN_DOCUMENT_MANIFEST_PDF_PAGE = (
    'scan.pdf (pdf) part 4 "page 5": 0 rows, numbered 0 to -1\n'
    "  812 character(s) shown on this part are NOT in those rows: their codes came from "
    "font(s) with no /ToUnicode map (ABCDEF+Loma), so the file stores indices into a font's "
    "own glyphs and says nowhere which character each glyph draws \u2014 this reader drops "
    "them rather than guess, because a guess here is indistinguishable from content\n"
    "  this part rendered NO row: the page ran 46 text-showing operator(s) and every one of "
    "the 812 character(s) they showed came through a font that declares no character map, so "
    "this reader dropped them rather than guess at them. It draws 3 image(s), 91234 bytes, "
    "that no row can carry \u2014 no row means this reader recovered no text from the page, "
    "which is NOT the same as the page being empty, and there is no OCR here"
)


def test_document_manifest_pdf_page_omission_bytes():
    entry = dict(
        UNREAD_PAGE_ENTRY,
        omissions=[
            {
                "subject": "unmapped-text",
                "count": 812,
                "size": 0,
                "where": [],
                "what": "ABCDEF+Loma",
                "facts": {},
            },
            {
                "subject": "unread-page",
                "count": 1,
                "size": 0,
                "where": [],
                "what": "show_ops=46 vouched=0 unmapped=812 images=3 image_bytes=91234",
                "facts": {
                    "show_ops": 46,
                    "vouched": 0,
                    "unmapped": 812,
                    "images": 3,
                    "image_bytes": 91234,
                },
            },
        ],
    )
    assert document_manifest([entry]) == GOLDEN_DOCUMENT_MANIFEST_PDF_PAGE


def _unread_page_entry(**facts):
    what = " ".join(f"{name}={value}" for name, value in facts.items())
    return dict(
        UNREAD_PAGE_ENTRY,
        omissions=[
            {
                "subject": "unread-page",
                "count": 1,
                "size": 0,
                "where": [],
                "what": what,
                "facts": dict(facts),
            }
        ],
    )


GOLDEN_UNREAD_PAGE_NO_OPERATOR = (
    'scan.pdf (pdf) part 4 "page 5": 0 rows, numbered 0 to -1\n'
    "  this part rendered NO row: the page ran no text-showing operator at all, so nothing "
    "on it was ever text. It draws 3 image(s), 91234 bytes, that no row can carry \u2014 no "
    "row means this reader recovered no text from the page, which is NOT the same as the "
    "page being empty, and there is no OCR here"
)


def test_document_manifest_pdf_page_no_text_operator_bytes():
    """Case 1 of 4: a scan. Nothing on the page was ever text."""
    entry = _unread_page_entry(
        show_ops=0, vouched=0, unmapped=0, images=3, image_bytes=91234
    )
    assert document_manifest([entry]) == GOLDEN_UNREAD_PAGE_NO_OPERATOR


GOLDEN_UNREAD_PAGE_WHITESPACE = (
    'scan.pdf (pdf) part 4 "page 5": 0 rows, numbered 0 to -1\n'
    "  this part rendered NO row: the page ran 15 text-showing operator(s) and this reader "
    "mapped every one of the 15 character(s) they showed, and every one of those characters "
    "is WHITESPACE \u2014 the text was recovered and it carries nothing, which is a fact "
    "about the page and not a failure of this reader. It draws 0 image(s), 0 bytes, that no "
    "row can carry \u2014 no row means this reader recovered no text from the page, which is "
    "NOT the same as the page being empty, and there is no OCR here"
)


def test_document_manifest_pdf_page_whitespace_only_bytes():
    """Case 3 of 4, and the one this sentence was missing. The numbers are a real page of the
    user's corpus: fifteen operators, every character mapped, no image to blame. Under the
    three-case sentence it rendered as the reader's fault; it is the page's property."""
    entry = _unread_page_entry(
        show_ops=15, vouched=15, unmapped=0, images=0, image_bytes=0
    )
    assert document_manifest([entry]) == GOLDEN_UNREAD_PAGE_WHITESPACE


GOLDEN_UNREAD_PAGE_NO_CHARACTER = (
    'scan.pdf (pdf) part 4 "page 5": 0 rows, numbered 0 to -1\n'
    "  this part rendered NO row: the page ran 2 text-showing operator(s) that put no "
    "character on the page at all, neither one this reader could map nor one it had to drop. "
    "It draws 0 image(s), 0 bytes, that no row can carry \u2014 no row means this reader "
    "recovered no text from the page, which is NOT the same as the page being empty, and "
    "there is no OCR here"
)


def test_document_manifest_pdf_page_no_character_at_all_bytes():
    """Case 4 of 4: the residual. It is the branch the whitespace case used to land in, and
    keeping it separate is what stops the new sentence from claiming more than it knows."""
    entry = _unread_page_entry(show_ops=2, vouched=0, unmapped=0, images=0, image_bytes=0)
    assert document_manifest([entry]) == GOLDEN_UNREAD_PAGE_NO_CHARACTER


def test_document_manifest_prints_a_subject_it_has_no_template_for():
    entry = {
        "document": "x.xlsx",
        "kind": "xlsx",
        "index": 0,
        "part": "s",
        "row_count": 1,
        "rows": ["a"],
        "omissions": [
            {"subject": "chart-series", "count": 7, "size": 0, "where": [], "what": "bar, line"}
        ],
    }
    assert document_manifest([entry]) == GOLDEN_DOCUMENT_MANIFEST_UNKNOWN_SUBJECT


def test_a_package_omission_that_matches_no_part_is_still_said():
    """The `pop` leftover branch. Silence one level up is the same defect one level up."""
    entry = {
        "document": "a.xlsx",
        "kind": "xlsx",
        "index": 0,
        "part": "s",
        "row_count": 1,
        "rows": ["a"],
    }
    got = document_manifest([entry], OMITTING_PACKAGE)
    assert got.splitlines()[-1].startswith("step test.xlsx: the file also holds 56 ")


def test_document_page_bytes():
    assert (
        document_page(
            document="inventory.xlsx",
            part="stock",
            offset=4,
            rows=["SKU-000004", "SKU-000005"],
            row_count=12001,
            next_offset=6,
        )
        == GOLDEN_DOCUMENT_PAGE
    )
    assert (
        document_page(
            document="inventory.xlsx",
            part="stock",
            offset=11999,
            rows=["SKU-011999", "SKU-012000"],
            row_count=12001,
            next_offset=None,
        )
        == GOLDEN_DOCUMENT_PAGE_END
    )
    assert (
        document_page(
            document="wide.xlsx",
            part="wide",
            offset=3,
            rows=["XXX"],
            row_count=10,
            next_offset=4,
            truncated_bytes=400,
        )
        == GOLDEN_DOCUMENT_PAGE_TRUNCATED
    )


def test_document_error_bytes():
    assert (
        document_unknown("sales.xlsx", ["inventory.xlsx", "notes.docx"])
        == GOLDEN_DOCUMENT_UNKNOWN
    )
    assert document_offset_past_end("stock", 99999, 12001) == GOLDEN_DOCUMENT_OFFSET_PAST_END
    assert (
        document_error("no part 'sales'; this document has 1: 'stock'") == GOLDEN_DOCUMENT_ERROR
    )


def test_document_paste_bytes():
    """All three completeness cases, because they are three different claims to the model."""
    complete = [
        {
            "document": "inventory-small.xlsx",
            "kind": "xlsx",
            "index": 0,
            "part": "stock",
            "row_count": 3,
            "rows": ["sku\tunits", "SKU-000001\t7", "SKU-000002\t9"],
        }
    ]
    assert document_paste(complete) == GOLDEN_DOCUMENT_PASTE_COMPLETE
    truncated = [
        {
            "document": "inventory.xlsx",
            "kind": "xlsx",
            "index": 0,
            "part": "stock",
            "row_count": 12001,
            "rows": ["sku\tunits", "SKU-000001\t7"],
        }
    ]
    assert document_paste(truncated) == GOLDEN_DOCUMENT_PASTE_TRUNCATED
    nothing = [
        {
            "document": "second.xlsx",
            "kind": "xlsx",
            "index": 0,
            "part": "notes",
            "row_count": 9,
            "rows": [],
        }
    ]
    assert document_paste(nothing) == GOLDEN_DOCUMENT_PASTE_NONE


def test_schema_error_bytes():
    err = schema_error("not json at all", {"type": "object"})
    assert err is not None and err.startswith("output was not parseable JSON: ")
    err = schema_error(
        '{"a": "x"}',
        {"type": "object", "properties": {"a": {"type": "integer"}}, "required": ["a"]},
    )
    assert err == "JSON does not match schema at 'a': 'x' is not of type 'integer'"
    assert schema_error('{"a": 1}', {"type": "object"}) is None


# The dispatcher's own sentences, 2026-08-20. `tool_failed` is BYTE-IDENTICAL to the literal
# `Agent._dispatch` used to format inline: this move is a refactor of ownership, not a contract
# change, and a golden is what makes that claim falsifiable rather than asserted.
GOLDEN_TOOL_FAILED = "error: lookup failed: boom. fix the arguments and retry."
GOLDEN_TOOL_ARGUMENTS = (
    "error: lookup does not take the arguments it was given. it takes: item, limit. "
    "fix the arguments and retry."
)
GOLDEN_TOOL_ARGUMENTS_NONE = (
    "error: document_list takes no arguments at all. call it with none and retry."
)


def test_tool_failed_bytes():
    assert tool_failed("lookup", ValueError("boom")) == GOLDEN_TOOL_FAILED


def test_tool_arguments_bytes():
    assert tool_arguments("lookup", ["item", "limit"]) == GOLDEN_TOOL_ARGUMENTS
    assert tool_arguments("document_list", []) == GOLDEN_TOOL_ARGUMENTS_NONE


GOLDEN_TOOL_ARGUMENT_TYPE = (
    "error: document_read was called with the wrong type of argument. "
    "document must be type string, not type object. fix the arguments and retry."
)
GOLDEN_TOOL_ARGUMENT_TYPES = (
    "error: document_read was called with the wrong type of argument. "
    "document must be type string, not type object; "
    "offset must be type integer, not type object. fix the arguments and retry."
)


def test_tool_argument_types_bytes():
    """RB-P86. One frame for one problem and for many: the count is not what the model has to
    act on, so this is one contract string and one item string rather than a singular and a
    plural. The one-problem golden is byte-for-byte what the 13 measured `document_read` calls
    now produce."""
    assert tool_argument_types(
        "document_read", [("document", "string", "object")]
    ) == GOLDEN_TOOL_ARGUMENT_TYPE
    assert tool_argument_types(
        "document_read", [("document", "string", "object"), ("offset", "integer", "object")]
    ) == GOLDEN_TOOL_ARGUMENT_TYPES


@pytest.mark.parametrize("module", CORE_MODULES)
def test_core_purity(module):
    source = (SRC / module).read_text(encoding="utf-8")
    for fragment in MOVED_FRAGMENTS:
        assert fragment not in source, f"contract literal {fragment!r} leaked back into {module}"


@pytest.mark.parametrize("module", LAYER_MODULES)
def test_import_direction(module):
    source = (SRC / module).read_text(encoding="utf-8")
    for target in FORBIDDEN_IMPORTS:
        imported = (
            f"from bantamkit.{target}" in source or f"import bantamkit.{target}" in source
        )
        assert not imported, (
            f"{module} imports core module '{target}' — contract/profile must not depend on core"
        )


def test_profile_values_match_pre_split_defaults():
    for (section, key), expected in PRE_SPLIT_DEFAULTS.items():
        assert profile_default(section, key) == expected, (
            f"profile {section}.{key} changed from the pre-split default {expected} — "
            "recalibration must be an explicit, measured decision, not a refactor side effect"
        )


def test_json_answer_default_is_one_attempt():
    """New in this cycle, so not a pre-split default — pinned separately, same intent."""
    assert profile_default("json_answer", "max_attempts") == 1


def test_token_budget_ceiling_default():
    """New in the policy/budget cycle — pinned separately, same intent as the pre-split guard."""
    assert profile_default("token_budget", "ceiling") == 6000


def test_token_budget_optional_cutoff_default():
    assert profile_default_float("token_budget", "optional_cutoff") == 0.75


def test_loop_guard_defaults():
    """New in the loop-guard cycle — pinned separately, same intent as the pre-split guard."""
    assert profile_default("loop_guard", "inject_at") == 3
    assert profile_default("loop_guard", "warn_at") == 5


def test_patient_profile_differs_from_default_only_in_max_turns():
    """`patient` is a turn-budget hypothesis, not a second set of policy numbers."""
    patient = load_profile("patient")
    baseline = load_profile("default")
    assert patient["name"] == "patient"
    assert patient["agent"]["max_turns"] == 16
    patient["name"], patient["agent"]["max_turns"] = "default", baseline["agent"]["max_turns"]
    assert patient == baseline


def test_load_contract_missing_asset(tmp_path, monkeypatch):
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    from bantamkit.assets import AssetNotFound

    with pytest.raises(AssetNotFound):
        load_contract()


def test_load_contract_missing_key(tmp_path, monkeypatch):
    (tmp_path / "contracts").mkdir(parents=True)
    (tmp_path / "contracts" / "default.yaml").write_text(
        'name: default\nschema_instruction: "x"\n', encoding="utf-8"
    )
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    with pytest.raises(BantamError, match="missing key"):
        load_contract()


def test_load_contract_reads_the_generated_subset(tmp_path, monkeypatch):
    # J103-D4 (#316 G11 C1-C5): the contract is read by the subset reader generated from
    # runtime-ts/src/contractdoc.ts, as Node reads it; `ContractParseError` is a `BantamError`.
    from bantamkit.contract import ContractParseError

    repo = Path(__file__).resolve().parents[2]
    shipped = (repo / "assets" / "contracts" / "default.yaml").read_text(encoding="utf-8")
    (tmp_path / "contracts").mkdir(parents=True)
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    target = tmp_path / "contracts" / "default.yaml"
    target.write_text(shipped + "extra: |\n  block\n", encoding="utf-8")
    with pytest.raises(ContractParseError) as caught:
        load_contract()
    assert str(caught.value) == (
        "line 91 opens a block scalar or an empty value, which is outside this reader"
    )
    assert isinstance(caught.value, BantamError)
    target.write_text(shipped + 'yes: "a\u0085b"\n', encoding="utf-8")
    assert load_contract()["yes"] == "a\u0085b"
    target.write_text("", encoding="utf-8")
    with pytest.raises(BantamError, match="missing key"):
        load_contract()


def test_load_profile_missing_asset(tmp_path, monkeypatch):
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    from bantamkit.assets import AssetNotFound

    with pytest.raises(AssetNotFound):
        load_profile()


def test_load_profile_missing_key(tmp_path, monkeypatch):
    (tmp_path / "profiles").mkdir(parents=True)
    (tmp_path / "profiles" / "default.yaml").write_text(
        "name: default\nagent:\n  max_turns: 10\n", encoding="utf-8"
    )
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    with pytest.raises(BantamError, match="missing key"):
        load_profile()


def test_contract_templates_are_generated(tmp_path, monkeypatch):
    # J103-D5 (#316 G11 C6-C8): the renderers are generated from runtime-ts/src/contractrender.ts,
    # as Node renders: `{name}` fields only, one `BantamError` naming the template; a contract
    # without a key a renderer reads is `contract missing key: <key>`.
    from bantamkit import contract

    repo = Path(__file__).resolve().parents[2]
    shipped = (repo / "assets" / "contracts" / "default.yaml").read_text(encoding="utf-8")
    (tmp_path / "contracts").mkdir(parents=True)
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    target = tmp_path / "contracts" / "default.yaml"

    def with_template(line):
        lines = [line if x.startswith("parse_error:") else x for x in shipped.split("\n")]
        target.write_text("\n".join(lines), encoding="utf-8")

    for template, sentence in [
        ("got {detail!r}", "contract template 'parse_error' wants field 'detail!r'"),
        ("got {detail:>12}", "contract template 'parse_error' wants field 'detail:>12'"),
        ("got } {detail}", "contract template 'parse_error' has an unmatched '}'"),
        ("got {detail} {", "contract template 'parse_error' has an unmatched '{'"),
    ]:
        with_template(f'parse_error: "{template}"')
        with pytest.raises(BantamError) as caught:
            contract.parse_error_message("D")
        assert str(caught.value) == sentence
    with_template('parse_error: "{{{detail}}}"')
    assert contract.parse_error_message("D") == "{D}"
    monkeypatch.delenv("BANTAMKIT_ASSETS")
    assert contract.document_error(None) == "error: None"
    with pytest.raises(BantamError) as caught:
        contract.document_page("d", "p", 0, ["a"], 3, 1, next_key="nope")
    assert str(caught.value) == "contract missing key: nope"


def test_schema_error_is_generated():
    # J103-D6 (#316 G11, F18, C10): `extract_json` and `schema_error` are generated from
    # runtime-ts/src/contract.ts and the schema check from runtime-ts/src/schemacheck.ts, as Node
    # runs them; the engine (`jsonschema`) and `re` stay Python's own.
    from bantamkit import contract
    from bantamkit._generated import contract as generated

    assert contract.schema_error.__module__ == "bantamkit.contract"
    assert generated.schema_error.__module__ == "bantamkit._generated.contract"
    with pytest.raises(ValueError) as caught:
        contract.extract_json("")
    assert type(caught.value) is ValueError
    assert str(caught.value) == "no JSON object found in output"
    with pytest.raises(Exception) as caught:
        contract.schema_error('{"a": 1}', {"required": "a"})
    assert type(caught.value).__name__ == "PyJsonSchemaUnsupported"
    assert str(caught.value) == "jsonschema seam: the schema: required must be an array, got str"
    # J103-DX (F4 (ii)): a shape only the metaschema typed (`title`) is the compiled check's too,
    # where it stayed `jsonschema`'s `SchemaError`.
    with pytest.raises(Exception) as caught:
        contract.schema_error('{"a": 1}', {"title": 3})
    assert type(caught.value).__name__ == "PyJsonSchemaUnsupported"
    assert str(caught.value) == "jsonschema seam: the schema: title must be a string, got int"
    assert contract.schema_error('{"a": 1}', {"properties": {"a": {"type": "string"}}}) == (
        "JSON does not match schema at 'a': 1 is not of type 'string'"
    )
    # A sentence quoting a schema value spells a non-ASCII character as itself (JSON.stringify).
    assert contract.schema_error("true", {"$ref": "\u00e9"}) == (
        'the reference "\u00e9" cannot be resolved: only references into this schema '
        '("#", "#/..." and "#name") are supported'
    )
    # An int past 4,300 digits is CPython's `ValueError`, answered as unparseable (on Node too
    # since J103-DX, F3).
    assert contract.schema_error("[" + "1" * 5000 + "]", {}).startswith(
        "output was not parseable JSON: Exceeds the limit (4300 digits)"
    )

