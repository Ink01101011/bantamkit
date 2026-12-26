"""Measure what fraction of the exit-status contract's claims are actually PINNED.

A claim is PINNED when a mutation that makes it false turns at least one node red.
Anything else is a sentence the suite would keep green while it became a lie.

This is the instrument behind the ">80% measurable" target. It reports two numbers,
separately and on purpose:

  behaviour-pinned   the claim is about what the tool DOES, and breaking the doing
                     is caught. This is the number that matters.
  prose-pinned       the claim is a committed sentence, and deleting or reversing
                     the SENTENCE is caught. Weaker: a prose guard can be green
                     while the behaviour it describes is broken, and K4 demonstrated
                     exactly that (renaming `parser.error` silenced the epilog check).

AMENDMENT 2026-08-14 (L6), and it moved the number this file reports. Until now the
whole verdict was `pinned = rc != 0`, which relates NO claim to its mutation and NO
killer to its claim, so this harness certified claims it never checked. Two directions,
both reproduced rather than argued:

  * a mutation that breaks the tree gives `rc != 0` with ZERO `FAILED` lines, so the row
    read `PINNED` with a killed-by of `nothing`. A one-claim ledger asserting "every
    summary a run writes states the current phase of the moon, and the phase is read from
    an ephemeris" — a feature that does not exist — measured PINNED, 1/1, 100%.
  * a claim cited for one problem whose mutation lands in another's code reads PINNED
    while the OTHER problem's nodes do the killing (`ZZCROSS`: an RB-P18 claim, three
    RB-P16 nodes).

So every claim now NAMES the nodes entitled to pin it (`pins`), the names are checked
against the collected node ids before anything is believed, and there are four verdicts
rather than two: PINNED (a NAMED node went red), FALSE-PINNED (nodes went red, none of
them named), UNPINNED (nothing went red), BROKEN (the tree did not collect — a hard
error and not evidence). The number dropped when this landed. That is the counter getting
honest, and the honest number is the one that ships.

Two hazards this harness exists to avoid, both hit for real in job 10:

  1. A `git worktree` does NOT isolate this suite. `bantamkit` is installed editable
     against the MAIN repo, so pytest inside a worktree imports the MAIN tree's
     module and in-process nodes silently test unmutated source. PYTHONPATH is
     pinned to the worktree's runtime-py/src for every run, and a self-test asserts
     the pin took effect before any measurement is believed.
  2. A `.replace()` that matched nothing looks exactly like a fix that works. Every
     mutation asserts its anchor is present EXACTLY once and that the file changed.

CALIBRATE BEFORE YOU BELIEVE IT. `calibration.json` is not a measurement — it is two
mutations whose answer was already known, taken by hand at `3981efd`: one that MUST come
back red (restoring the old unqualified epilog claim, which the roster node catches) and
one that MUST come back green (K4's I7 attack, the full three-edit restoration, which
nothing caught there). An instrument that has not been shown to distinguish a pinned
claim from an unpinned one is not evidence about either, so run it on that commit first
and check both answers; if either flips, the harness is broken and nothing it says about
any other claim may be believed. (At `ff58237` CAL-GREEN comes back PINNED, and that is
the fix landing, not the calibration passing — calibrate on `3981efd`.)

`calibration.json` HAS STOPPED CALIBRATING AT HEAD, which is why there is a second file.
CAL-GREEN was consumed by the fix it was a control for and now reads PINNED there, so at
HEAD that ledger is a positive control and nothing else. `calibration-head.json` is the
pair that still works at HEAD, and it is the one to run beside the contract ledger.

A claim about the critic replay mutates the file pytest runs: since 2026-12-26 most of that
code is TypeScript compiled into `runtime-py/src/bantamkit/_generated/`, and only the host's
parts are in `criticreplay.py`. The sweep reads the COMMITTED files of `commit`.

Usage, from the repo root:
    .venv/bin/python tools/pinharness/pinned.py . 3981efd tools/pinharness/calibration.json
    .venv/bin/python tools/pinharness/pinned.py . HEAD tools/pinharness/calibration-head.json
    .venv/bin/python tools/pinharness/pinned.py . HEAD tools/pinharness/contract-ledger.json \
        --out /tmp/ledger.md
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path


class MutationError(RuntimeError):
    """Raised when a mutation did not apply. Never swallowed: a mutation that did
    not apply produces a green run that means nothing, which is worse than a crash."""


@dataclass
class Claim:
    cid: str
    kind: str  # "behaviour" | "prose"
    claim: str  # the sentence, quoted
    where: str  # human-readable source anchor
    path: str  # file to mutate, repo-relative
    pins: list | None = None  # node ids (or id substrings) ENTITLED to pin this claim
    anchor: str = ""  # text that must appear exactly once
    replacement: str = ""  # what makes the claim false
    edits: list | None = None  # [{anchor, replacement, path?}, ...] when one edit is not enough
    expect: str = ""  # "pinned" | "unpinned" for a CALIBRATION claim; "" = a measurement
    note: str = ""

    def edit_list(self) -> list[tuple[str, str, str]]:
        """(path, anchor, replacement); an edit names its own path when it is not the claim's."""
        if self.edits:
            return [(e.get("path", self.path), e["anchor"], e["replacement"]) for e in self.edits]
        return [(self.path, self.anchor, self.replacement)]

    def killed_by_its_own(self, failed: list[str]) -> list[str]:
        """The failing nodes this claim NAMED. A killer outside this set pins nothing here."""
        return [f for f in failed if any(p in f for p in (self.pins or []))]


def load_ledger(p: Path) -> list[Claim]:
    raw = json.loads(p.read_text(encoding="utf-8"))
    claims = [Claim(**c) for c in raw["claims"]]
    ids = [c.cid for c in claims]
    if len(set(ids)) != len(ids):
        dupes = sorted({i for i in ids if ids.count(i) > 1})
        raise ValueError(f"duplicate claim ids in the ledger: {dupes}")
    for c in claims:
        if c.kind not in ("behaviour", "prose"):
            raise ValueError(f"{c.cid}: kind must be behaviour or prose, got {c.kind!r}")
        for _path, anchor, replacement in c.edit_list():
            if not anchor or anchor == replacement:
                raise ValueError(f"{c.cid}: an edit mutates nothing — anchor == replacement")
        # L6, 2026-08-14. A claim that names no node cannot be checked against its killer,
        # and a harness that cannot do that certifies claims it never looked at: ZZMOON —
        # "every summary states the current phase of the moon, read from an ephemeris", a
        # feature that does not exist — measured PINNED, 1/1, 100% on the old harness.
        if not c.pins or not all(isinstance(x, str) and x.strip() for x in c.pins):
            raise ValueError(
                f"{c.cid}: `pins` must name at least one node entitled to pin this claim. "
                "Without it 'a mutation turned SOMETHING red' is reported as 'this claim "
                "is pinned', which is how a claim about a feature that does not exist "
                "reads PINNED at 100%."
            )
        if c.expect not in ("", "pinned", "unpinned"):
            raise ValueError(f"{c.cid}: expect must be pinned, unpinned or absent, got {c.expect!r}")
    return claims


def run(cmd: list[str], cwd: Path, env: dict | None = None) -> subprocess.CompletedProcess:
    import os

    e = dict(os.environ)
    if env:
        e.update(env)
    return subprocess.run(
        cmd, cwd=cwd, env=e, capture_output=True, text=True, encoding="utf-8", check=False
    )


def make_worktree(repo: Path, commit: str, dest: Path) -> None:
    r = run(["git", "worktree", "add", "-q", "--detach", str(dest), commit], repo)
    if r.returncode:
        raise RuntimeError(f"worktree add failed: {r.stderr}")


def drop_worktree(repo: Path, dest: Path) -> None:
    run(["git", "worktree", "remove", "--force", str(dest)], repo)
    run(["git", "worktree", "prune"], repo)


def apply_mutation(wt: Path, c: Claim) -> None:
    for idx, (path, anchor, replacement) in enumerate(c.edit_list()):
        f = wt / path
        text = f.read_text(encoding="utf-8")
        n = text.count(anchor)
        if n == 0:
            raise MutationError(
                f"{c.cid}: edit {idx} anchor not found in {path} — the ledger is stale"
            )
        if n > 1:
            raise MutationError(
                f"{c.cid}: edit {idx} anchor appears {n}x in {path} — ambiguous, tighten it"
            )
        after = text.replace(anchor, replacement)
        if after == text:
            raise MutationError(f"{c.cid}: edit {idx} produced identical text")
        f.write_text(after, encoding="utf-8")


def revert(wt: Path, c: Claim) -> None:
    paths = sorted({path for path, _anchor, _replacement in c.edit_list()})
    r = run(["git", "checkout", "--", *paths], wt)
    if r.returncode:
        raise RuntimeError(f"revert of {paths} failed: {r.stderr}")


def pytest_run(wt: Path) -> tuple[int, list[str], str]:
    """Run the suite with PYTHONPATH pinned to THIS worktree. Returns
    (returncode, failed node ids, tail of output)."""
    src = wt / "runtime-py" / "src"
    r = run(
        [str(VENV_PY), "-m", "pytest", "runtime-py/tests", "-q", "--no-header", "-p", "no:randomly"],
        wt,
        env={"PYTHONPATH": str(src)},
    )
    failed = [
        line.removeprefix("FAILED ").split(" ")[0].strip()
        for line in r.stdout.splitlines()
        if line.startswith("FAILED ")
    ]
    return r.returncode, failed, r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ""


def assert_anchors_apply(wt: Path, claims: list[Claim]) -> None:
    """EVERY anchor is checked before ANY suite runs. L6, 2026-08-14.

    `apply_mutation` already refuses an anchor that is not present exactly once, but it
    refuses it when the sweep REACHES that claim — so a ledger gone stale in its 27th
    entry costs a full run of the first 26 to find out, and the run that dies has measured
    nothing it can report. Reading is cheap; the whole check is one pass over one file.
    """
    stale = []
    for c in claims:
        for index, (path, anchor, _replacement) in enumerate(c.edit_list()):
            n = (wt / path).read_text(encoding="utf-8").count(anchor)
            if n != 1:
                stale.append(f"{c.cid} edit {index}: anchor appears {n}x in {path}")
    if stale:
        raise MutationError(
            "the ledger is stale before the sweep even starts:\n  " + "\n  ".join(stale)
        )


def collect_nodes(wt: Path) -> list[str]:
    """Every node id the unmutated tree collects, so a stale `pins` is a hard error.

    A `pins` entry that matches nothing is worse than no entry at all: every claim
    carrying it would report FALSE PINNED and the ledger would look like a catastrophe
    when the only thing wrong is a renamed test.
    """
    src = wt / "runtime-py" / "src"
    r = run(
        [str(VENV_PY), "-m", "pytest", "runtime-py/tests", "-q", "--collect-only",
         "--no-header", "-p", "no:randomly"],
        wt,
        env={"PYTHONPATH": str(src)},
    )
    nodes = [ln.strip() for ln in r.stdout.splitlines() if "::" in ln and not ln.startswith(" ")]
    if not nodes:
        raise RuntimeError(f"collected no nodes at all: {r.stdout[-400:]}{r.stderr[-400:]}")
    return nodes


def assert_pins_exist(claims: list[Claim], nodes: list[str]) -> None:
    stale = [
        f"{c.cid}: {pin}"
        for c in claims
        for pin in (c.pins or [])
        if not any(pin in node for node in nodes)
    ]
    if stale:
        raise ValueError(
            "these `pins` match no collected node — the ledger is stale, and every claim "
            "carrying one would report FALSE PINNED for the wrong reason:\n  "
            + "\n  ".join(stale)
        )


def assert_pin_works(wt: Path) -> None:
    """Prove the PYTHONPATH pin actually reaches the child before believing anything.

    Without this the whole harness silently measures the main repo's source and every
    mutation reads green. This is hazard 1, and it is checked, not assumed.
    """
    src = wt / "runtime-py" / "src"
    r = run(
        [str(VENV_PY), "-c", "import bantamkit.criticreplay as m; print(m.__file__)"],
        wt,
        env={"PYTHONPATH": str(src)},
    )
    resolved = Path(r.stdout.strip())
    if not str(resolved).startswith(str(wt)):
        raise RuntimeError(
            "PYTHONPATH pin did not take: the suite would import "
            f"{resolved}, not the worktree's copy. Every result would be meaningless."
        )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("repo", type=Path)
    ap.add_argument("commit")
    ap.add_argument("ledger", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--only", help="comma-separated claim ids, for iterating")
    args = ap.parse_args()

    repo = args.repo.resolve()
    global VENV_PY
    VENV_PY = repo / ".venv" / "bin" / "python"
    if not VENV_PY.exists():
        print(f"no venv python at {VENV_PY}", file=sys.stderr)
        return 2

    claims = load_ledger(args.ledger)
    if args.only:
        want = {s.strip() for s in args.only.split(",")}
        claims = [c for c in claims if c.cid in want]
        if not claims:
            print("--only matched no claim", file=sys.stderr)
            return 2

    wt = Path(tempfile.mkdtemp(prefix="pinned-")) / "wt"
    make_worktree(repo, args.commit, wt)
    try:
        assert_pin_works(wt)
        assert_pins_exist(claims, collect_nodes(wt))
        assert_anchors_apply(wt, claims)

        base_rc, _base_failed, base_tail = pytest_run(wt)
        if base_rc != 0:
            print(f"BASELINE IS NOT GREEN at {args.commit}: {base_tail}", file=sys.stderr)
            print("A red baseline makes every 'this mutation was caught' unreadable.", file=sys.stderr)
            return 1
        print(f"baseline @ {args.commit}: {base_tail}", flush=True)

        rows = []
        for c in claims:
            apply_mutation(wt, c)
            rc, failed, tail = pytest_run(wt)
            revert(wt, c)
            rows.append((c, verdict_of(c, rc, failed), failed, tail))
            print(f"  {rows[-1][1]:<12} {c.cid:<8} {c.kind:<9} {c.claim[:60]}", flush=True)

        return report(rows, args.out, args.commit, base_tail)
    finally:
        drop_worktree(repo, wt)


# The four answers this harness is allowed to give. `PINNED` is one of them and it is the
# NARROWEST: not "something went red" but "a node this claim named went red".
PINNED, UNPINNED, FALSE_PINNED, BROKEN = "PINNED", "UNPINNED", "FALSE-PINNED", "BROKEN"


def verdict_of(c: Claim, rc: int, failed: list[str]) -> str:
    """What one mutation actually established. L6, 2026-08-14 — the whole of C2.

    THE OLD RULE WAS `pinned = rc != 0`, AND IT CERTIFIED CLAIMS IT NEVER LOOKED AT.

    `BROKEN`: a non-zero status with an EMPTY `FAILED` list is a tree that did not
    collect — a broken `import`, a syntax error, a fixture that blew up at setup. The old
    rule read that as PINNED and printed `nothing` in the killed-by column of the same
    row. Reproduced by the orchestrator on 2026-08-14 with a one-claim ledger asserting
    "every summary a run writes states the current phase of the moon, and the phase is
    read from an ephemeris" — a feature that does not exist — plus a mutation that breaks
    an import: PINNED, behaviour-pinned 1/1 (100%). A mutation that stops the tree
    running is not evidence about anything, and it is a hard error here.

    `FALSE-PINNED`: nodes went red and NOT ONE of them is a node this claim named. The
    claim is not pinned; something else in the tree happened to notice the edit.
    Demonstrated by L5 with ZZCROSS, a claim cited for RB-P18 whose mutation lands in
    RB-P16's `format_table`: three RB-P16 nodes did the killing and the old harness
    printed PINNED for RB-P18. That is `P04`'s hole from the other side — there a second
    disclosure silently satisfied the first claim's node; here another claim's nodes
    silently satisfy this claim's number.
    """
    if rc != 0 and not failed:
        return BROKEN
    if not failed:
        return UNPINNED
    return PINNED if c.killed_by_its_own(failed) else FALSE_PINNED


def report(rows, out: Path | None, commit: str, baseline: str) -> int:
    beh = [r for r in rows if r[0].kind == "behaviour"]
    pro = [r for r in rows if r[0].kind == "prose"]

    def frac(rs):
        if not rs:
            return 0, 0, 0.0
        hit = sum(1 for r in rs if r[1] == PINNED)
        return hit, len(rs), 100.0 * hit / len(rs)

    bh, bt, bp = frac(beh)
    ph, pt, pp = frac(pro)
    ah, at, apct = frac(rows)

    lines = [
        f"# Contract claim ledger — what is actually pinned at `{commit}`",
        "",
        "A claim is PINNED when a mutation that makes it false turns a node THIS CLAIM",
        "NAMED red. Not 'at least one node' — that is what this harness used to mean by it,",
        "and it certified a claim about the phase of the moon at 100% (L6, 2026-08-14).",
        "Every run below used a git worktree with `PYTHONPATH` pinned to that worktree's",
        "`runtime-py/src` (the suite does not isolate itself), and every mutation asserted",
        "its anchor was present exactly once before it was believed.",
        "",
        f"Baseline: `{baseline}`",
        "",
        "PINNED here means the narrow thing and not the wide one: **a node this claim",
        "NAMED went red**. A mutation that turns some other claim's node red reads",
        "FALSE-PINNED, and a mutation that stops the tree collecting at all reads BROKEN",
        "and is not evidence about anything (L6, 2026-08-14).",
        "",
        f"- **behaviour-pinned: {bh}/{bt} ({bp:.0f}%)** — the number that matters",
        f"- prose-pinned: {ph}/{pt} ({pp:.0f}%)",
        f"- overall: {ah}/{at} ({apct:.0f}%)",
        "",
        "| id | kind | verdict | claim | killed by | of which NAMED |",
        "|---|---|---|---|---|---|",
    ]
    for c, status, failed, _tail in rows:
        killers = ", ".join(f"`{f.rsplit('::', 1)[-1]}`" for f in failed[:3]) or "**nothing**"
        if len(failed) > 3:
            killers += f" (+{len(failed) - 3})"
        own = len(c.killed_by_its_own(failed))
        mark = "yes" if status == PINNED else f"**{status}**"
        lines.append(
            f"| {c.cid} | {c.kind} | {mark} | {c.claim} | {killers} | {own}/{len(failed)} |"
        )

    for status, heading in (
        (BROKEN, "## BROKEN — the mutation stopped the tree collecting. Not evidence, not a PINNED"),
        (FALSE_PINNED, "## FALSE PINNED — nodes went red and NONE of them is a node this claim named"),
        (UNPINNED, "## Unpinned — each is a sentence the suite would keep green while it became a lie"),
    ):
        group = [(c, failed) for c, s, failed, _ in rows if s == status]
        if not group:
            continue
        lines += ["", heading, ""]
        for c, failed in group:
            lines += [f"- **{c.cid}** ({c.where}) — {c.claim}"]
            lines += [f"  - named: {', '.join(c.pins or []) or 'nothing'}"]
            if status == FALSE_PINNED:
                lines += [f"  - killed instead by: {', '.join(f.rsplit('::', 1)[-1] for f in failed)}"]
            if c.note:
                lines += [f"  - {c.note}"]

    miscalibrated = [
        (c, s) for c, s, _, _ in rows if c.expect and (s == PINNED) != (c.expect == "pinned")
    ]
    if miscalibrated:
        lines += ["", "## CALIBRATION FAILED — an instrument that reads the wrong known answer", ""]
        for c, s in miscalibrated:
            lines += [f"- **{c.cid}** expected {c.expect.upper()}, measured {s} — {c.claim}"]

    text = "\n".join(lines) + "\n"
    if out:
        out.write_text(text, encoding="utf-8")
        print(f"\nwrote {out}")
    counts = {s: sum(1 for _, st, _, _ in rows if st == s) for s in (PINNED, UNPINNED, FALSE_PINNED, BROKEN)}
    print(f"\nbehaviour-pinned {bh}/{bt} ({bp:.0f}%) · prose-pinned {ph}/{pt} ({pp:.0f}%)")
    print(" · ".join(f"{k} {v}" for k, v in counts.items()))
    # A BROKEN row is a broken mutation and the run is not a measurement of it; a failed
    # calibration means nothing this file says may be believed. Both exit non-zero, so a
    # caller that only reads `$?` cannot mistake either for a clean sweep.
    if counts[BROKEN] or miscalibrated:
        return 1
    return 0


VENV_PY = Path("python")

if __name__ == "__main__":
    raise SystemExit(main())
