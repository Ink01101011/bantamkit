"""#257 — `touches`: one batch never holds two units that write the same file.

Pinned as literals, not only differentially: a rule that regressed on both runtimes at once
would still compare equal in `node tools/conformance/run.mjs --all`
(`differential-is-blind-to-symmetric-regression`). Spec:
`docs/superpowers/specs/2026-11-03-shiftwork-touches-design.md`.
"""

import pytest

from bantamkit.workplan import plan

# --- Layer 1: the hold rule (D2, D3) ----------------------------------------


def test_no_touches_anywhere_answers_exactly_as_before():
    nodes = [{"id": "a"}, {"id": "b"}, {"id": "c", "depends_on": ["a"]}]
    assert plan(nodes) == {"batches": [["a", "b"], ["c"]], "sequence": ["a", "b", "c"], "width": 2}


def test_two_units_sharing_a_path_are_split_and_a_disjoint_one_stays():
    nodes = [
        {"id": "a", "touches": ["src/x.py"]},
        {"id": "b", "touches": ["src/x.py"]},
        {"id": "c", "touches": ["src/y.py"]},
    ]
    assert plan(nodes) == {
        "batches": [["a", "c"], ["b"]],
        "sequence": ["a", "c", "b"],
        "width": 2,
        "held": [{"id": "b", "batch": 0, "by": "a", "path": "src/x.py"}],
    }


def test_priority_decides_which_contender_keeps_the_batch():
    nodes = [
        {"id": "a", "touches": ["f"]},
        {"id": "b", "touches": ["f"], "priority": 5},
    ]
    answer = plan(nodes)
    assert answer["batches"] == [["b"], ["a"]]
    assert answer["held"] == [{"id": "a", "batch": 0, "by": "b", "path": "f"}]


def test_a_held_units_dependents_still_wait_for_it():
    nodes = [
        {"id": "a", "touches": ["f"]},
        {"id": "b", "touches": ["f"]},
        {"id": "c", "depends_on": ["b"]},
    ]
    assert plan(nodes)["batches"] == [["a"], ["b"], ["c"]]


def test_the_path_named_is_the_first_shared_one_in_the_held_units_order():
    nodes = [
        {"id": "a", "touches": ["p", "q"]},
        {"id": "b", "touches": ["r"]},
        {"id": "c", "touches": ["r", "q"]},
    ]
    assert plan(nodes)["held"] == [{"id": "c", "batch": 0, "by": "b", "path": "r"}]


def test_an_empty_declaration_carries_an_empty_held():
    assert plan([{"id": "a", "touches": []}])["held"] == []


def test_a_null_touches_is_no_declaration():
    assert "held" not in plan([{"id": "a", "touches": None}])


# --- Layer 1: shape refusals (D5) -------------------------------------------


@pytest.mark.parametrize(
    "touches, shown",
    [
        ("src/x.py", '"src/x.py"'),
        ([""], '""'),
        (["/etc/passwd"], '"/etc/passwd"'),
        (["C:/x"], '"C:/x"'),
        (["a\\b"], '"a\\\\b"'),
        (["a/../b"], '"a/../b"'),
        (["./a"], '"./a"'),
        (["a//b"], '"a//b"'),
        (["ok", 3], "3"),
        (["ok", 3.0], "3"),
        (["ไฟล์/../x"], '"ไฟล์/../x"'),
    ],
)
def test_a_path_that_is_not_plain_is_refused_by_id(touches, shown):
    assert plan([{"id": "n1", "touches": touches}]) == {
        "result": "error",
        "reason": f"node n1 touches {shown}, which is not a plain relative path",
    }


def test_shape_is_checked_before_duplicates():
    nodes = [{"id": "a"}, {"id": "a", "touches": ["/x"]}]
    assert plan(nodes)["reason"] == 'node a touches "/x", which is not a plain relative path'
