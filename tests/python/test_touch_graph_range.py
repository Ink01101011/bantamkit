"""`build_weak` looks a touch's uses up as a range of the session's uses ordered by `seq`.

Here it runs beside the pairing loop of release 1.0.0 (every touch against every use), and the two
maps are compared entry by entry, insertion order included. The same cases as
runtime-ts/test/touch-graph-range.test.mjs.
"""

from __future__ import annotations

import os
import random
from typing import Any

from bantamkit.touch.graph import WEAK_SPAN, WEAK_TS_MAX, build_weak
from bantamkit.touch.log import TouchLog


def _integral(v: Any) -> bool:
    return type(v) is int or (type(v) is float and v.is_integer())


def every_pair(rows: list[dict[str, Any]]) -> dict[str, dict[str, list[str]]]:
    """The pairing of 1.0.0."""
    sessions: dict[str, tuple[list[Any], list[Any]]] = {}
    for r in rows:
        if not isinstance(r.get("session"), str) or not _integral(r.get("seq")):
            continue
        if not isinstance(r.get("ts"), str):
            continue
        touches, uses = sessions.setdefault(r["session"], ([], []))
        if r.get("op") == "use" and isinstance(r.get("fact"), str):
            uses.append(r)
        elif r.get("op") in ("read", "edit", "write") and isinstance(r.get("path"), str):
            touches.append(r)
    out: dict[str, dict[str, list[str]]] = {}
    for touches, uses in sessions.values():
        for t in touches:
            frm = t.get("from")
            turn = t.get("via") == "bash-turn" and _integral(frm)
            for u in uses:
                # the ordinals are JavaScript numbers: the difference is taken in floating point
                if turn:
                    hit = frm < u["seq"] <= t["seq"]
                else:
                    hit = abs(float(u["seq"]) - float(t["seq"])) <= WEAK_SPAN
                if hit:
                    out.setdefault(t["path"], {}).setdefault(u["fact"], []).append(u["ts"])
    for facts in out.values():
        for f, stamps in facts.items():
            facts[f] = sorted(set(stamps))[-WEAK_TS_MAX:]
    return out


def _entries(m: dict[str, dict[str, list[str]]]) -> list[Any]:
    return [(p, list(facts.items())) for p, facts in m.items()]


def same(rows: list[dict[str, Any]]) -> list[Any]:
    want = _entries(every_pair(rows))
    assert _entries(build_weak(rows)) == want
    return want


def ts(n: int) -> str:
    return f"2026-10-16T00:{n // 60 % 60:02d}:{n % 60:02d}Z"


def t(seq: Any, path: str, **extra: Any) -> dict[str, Any]:
    return {"ts": ts(0), "session": "s", "seq": seq, "op": "edit", "path": path, **extra}


def turn(seq: int, frm: Any, path: str) -> dict[str, Any]:
    return t(seq, path, op="write", via="bash-turn", **{"from": frm})


def u(seq: Any, fact: str, **extra: Any) -> dict[str, Any]:
    at = ts(int(abs(seq)) % 3600) if isinstance(seq, int) else ts(0)
    return {"ts": at, "session": "s", "seq": seq, "op": "use", "fact": fact, **extra}


SAFE = 2**53 - 1

CASES: dict[str, list[dict[str, Any]]] = {
    "both ends of the span": [t(50, "p"), u(29, "out"), u(30, "low"), u(70, "high"), u(71, "out")],
    "no seq": [
        t(1, "p"),
        u(2, "f"),
        {"ts": ts(1), "session": "s", "op": "use", "fact": "g"},
        {"ts": ts(1), "session": "s", "op": "edit", "path": "q"},
        t("3", "r"),
        u(None, "h"),
    ],
    "equal seq": [u(5, "b"), t(5, "p"), u(5, "a"), t(5, "q"), u(5, "b", ts=ts(9))],
    "uses out of seq order": [
        t(10, "p"), u(30, "late"), u(1, "early"), u(11, "mid"), u(2, "late"), t(2, "q"),
    ],
    "negative": [
        t(-30, "p"), u(-50, "low"), u(-51, "out"), u(-10, "high"), u(-9, "out"),
        turn(-10, -51, "w"),
    ],
    "integral floats": [t(1.0, "p"), u(2.0, "f"), u(3.5, "g"), turn(4, 1.0, "w")],
    "at 2^53": [
        t(2**53, "p"), u(2**53 - 20, "a"), u(2**53 + 20, "b"), u(2**53 + 22, "c"),
        u(2**53 - 22, "d"), turn(2**53 + 2, 2**53, "w"),
    ],
    "the last safe integer": [
        t(SAFE, "p"), u(SAFE, "a"), u(SAFE - 20, "b"), u(SAFE - 21, "c"), t(-SAFE, "q"),
        u(-SAFE, "d"),
    ],
    "an unsafe from only": [turn(9, -(2**60), "w"), u(-500, "a"), u(9, "b")],
    "from after the touch": [turn(9, 30, "w"), u(9, "a"), u(20, "b"), turn(9, 9, "x")],
    "from that is no integer": [
        turn(9, 1.5, "w"), turn(9, "3", "x"), u(1, "a"), u(29, "b"), u(30, "c"),
    ],
    "more stamps than are kept": [
        t(50, "p"), *(u(70 - i, "f", ts=ts(i * 17 % 101)) for i in range(45)),
    ],
    "two sessions": [
        t(5, "p"), u(6, "f", session="z"), t(6, "q", session="z"), u(7, "g"),
        t(2**60, "r", session="big"), u(2**60, "h", session="big"),
    ],
    "missing ts": [
        t(1, "p"), {"session": "s", "seq": 2, "op": "use", "fact": "f"}, u(2, "g", ts=None),
        t(2, "q", ts=5), u(3, "h"),
    ],
    "Thai paths and facts": [
        u(3, "ข้อเท็จจริง"), t(1, "เอกสาร/บันทึก.md"), u(2, "__proto__"), t(2, "__proto__"),
    ],
    "no uses": [t(1, "p"), turn(2, 1, "q")],
}


def padded(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """`rows` with 40 more uses in each of its sessions, far from every touch: enough for the
    session to be looked up by range. Half of them stand before the rows, so its uses are also
    out of order."""
    sessions = list(dict.fromkeys(r["session"] for r in rows))
    far = [u(1_000_000 + i, "far", session=s) for s in sessions for i in range(40)]
    return far[: len(far) // 2] + rows + far[len(far) // 2 :]


def test_as_every_pair_over_the_cases() -> None:
    for name, rows in CASES.items():
        assert same(padded(rows)) == same(rows), name


def test_the_cases_that_must_pair_do() -> None:
    ends = same(CASES["both ends of the span"])
    assert [(p, [n for n, _ in f]) for p, f in ends] == [("p", ["low", "high"])]
    order = same(CASES["uses out of seq order"])
    assert [n for n, _ in order[0][1]] == ["late", "early", "mid"]
    assert len(same(CASES["more stamps than are kept"])[0][1][0][1]) == WEAK_TS_MAX


def _double(n: int) -> int:
    """`n` as a log line gives it to either runtime: the nearest JavaScript number."""
    return int(float(n))


def test_as_every_pair_over_random_logs() -> None:
    names = ["a", "é", "ก", "__proto__", "\U0001f600", "\uffff", ""]
    paired = 0
    for n in range(1, 101):
        r = random.Random(n)
        top = r.choice([30, 200, 2000])
        at = 0

        def seq(r: random.Random = r, n: int = n, top: int = top) -> Any:
            nonlocal at
            q = r.randrange(100)
            if q < 3:
                return r.choice([None, "7", 1.5, True])
            if q < 5:
                return -r.randrange(50)
            if n % 10 == 0 and q < 30:
                return _double(2**53 - 20 + r.randrange(60))
            if n % 2 == 0:  # half of the logs count up, as a written log mostly does
                at += r.randrange(3)
                return at
            return r.randrange(top)

        rows = []
        for _ in range(20 + r.randrange(300)):
            s = seq()
            row = {"session": f"s{r.randrange(1 + n % 5)}", "seq": s,
                   "ts": None if r.randrange(50) == 0 else ts(r.randrange(90))}
            if r.randrange(3) == 0:
                row.update(op="use", fact=f"{r.choice(names)}{r.randrange(6)}")
            else:
                row.update(op=r.choice(["read", "edit", "write", "other"]),
                           path=f"{r.choice(names)}/{r.randrange(12)}")
                if r.randrange(5) < 2:
                    frm = _double(s - r.randrange(120) + 10) if type(s) is int else seq()
                    row.update({"via": "bash-turn", "from": frm})
            rows.append(row)
        paired += len(same(rows))
    assert paired > 300


def test_a_log_cut_in_the_middle_of_a_line(tmp_path) -> None:
    log = TouchLog(tmp_path, "repo")
    log.append_touch("s", 1, "edit", "src/a.py", None, None, ts(1))
    log.append_use("s", 2, "kept", "recall_hit", ts(2))
    log.append_use("s", 3, "cut", "recall_hit", ts(3))
    os.truncate(log.path, os.path.getsize(log.path) - 12)
    assert same(log.read()) == [("src/a.py", [("kept", [ts(2)])])]
