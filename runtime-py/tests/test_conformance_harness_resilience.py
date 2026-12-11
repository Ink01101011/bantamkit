"""One malformed answer costs one red case, not the run.

WHAT HAPPENED. J46-13's mutation M4 made the reference stop REFUSING `git_commit` and report
a sha instead. `wire.mjs`'s ruling case reads `py.git_commit.unavailable`, which on a plain
string is `undefined`; `run.mjs`'s `toBytes` called `Uint8Array.from(undefined)`; the
`TypeError` left the comparison loop, left the `for` over suites, and ENDED THE PROCESS.

REPRODUCED 2026-09-11 against `df48b68` with that mutation applied:

    $ node tools/conformance/run.mjs --all
      ✖ wire/build_identity: the unavailable list agrees, ...
      ✖ wire/build_identity: the code-decided refusals against a literal — the reference
    TypeError: undefined is not iterable (cannot read property Symbol(Symbol.iterator))
        at Uint8Array.from (<anonymous>)
        at toBytes (.../tools/conformance/run.mjs:218:76)

No `PASS`/`FAIL` line, no case total, and the twelve suites that sort after `wire` never ran.
The operator learned that something threw and not which case was malformed. After the fix the
same mutation answers `FAIL: 7451 cases, ... 4 failures`, the fourth of them named
`wire/build_identity: git_commit says wheel on one side and npm tarball on the other —
MALFORMED CASE`, and the run reaches its own summary.

WHY THIS IS A TEST OF THE HARNESS AND NOT OF `wire`. A case reaching into a shape a
regression can delete is not unique to that one case — every suite builds its cases out of
two runtimes' live answers, so every suite can be handed `undefined`. The property belongs to
`run.mjs`: a case that cannot read what it expected reports a failure NAMING ITSELF, and a
suite that cannot build its cases at all is one red suite rather than a dead run.

THE RIG IS A COPY, deliberately. `run.mjs` discovers suites by listing `suites/`, so a
synthetic suite written into the real directory would join the next `--all` anyone ran. The
harness is copied into `tmp_path` and the synthetic suites are written there instead.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
RUN_MJS = REPO / "tools" / "conformance" / "run.mjs"
# `run.mjs` refuses to start without a reference interpreter, and none of these synthetic suites
# calls one, so the interpreter running this test is enough. It was `<repo>/.venv/bin/python`,
# which a tree without its own venv lacks: J90-RR's compiled tree had none, and all four nodes
# below went red there on "reference interpreter not found" before reaching any suite.
VENV_PYTHON = Path(sys.executable)

# A case whose `expected` is `undefined` — the M4 shape, written the short way. Compared as a
# string, so `run.mjs` reaches `toBytes` with a value that is not one.
MALFORMED = """
export const name = 'synthetic';
export const summary = 'a case that reached into a shape one side no longer has';
export async function run() {
  const answer = { git_commit: '0000000000000000000000000000000000000000' };
  return {
    cases: [
      { name: 'a case that still compares', kind: 'string',
        expected: 'same', actual: 'same' },
      { name: 'the malformed one', kind: 'string',
        expected: answer.git_commit.unavailable, actual: 'x' },
      { name: 'a case AFTER the malformed one', kind: 'string',
        expected: 'also same', actual: 'also same' },
    ],
    notes: [],
  };
}
"""

# A suite that throws while BUILDING, before any case exists — the same regression one step
# earlier, when the key is gone rather than the value.
THROWS_AT_BUILD = """
export const name = 'explodes';
export const summary = 'a suite whose case construction throws';
export async function run() {
  const answer = {};
  return { cases: [
    { name: 'never built', kind: 'string', expected: answer.identity.unavailable, actual: 'x' },
  ] };
}
"""

# The control: an ordinary suite that must still be run, and reported, after the two above.
HEALTHY = """
export const name = 'zhealthy';
export const summary = 'an ordinary suite that sorts last';
export async function run() {
  return { cases: [
    { name: 'one green case', kind: 'string', expected: 'ok', actual: 'ok' },
  ], notes: [] };
}
"""


# #316 G4, J90-RF2. A suite whose `run()` never settles and leaves NOTHING on the event loop:
# the shape `version.mjs` took when its server child died on import (J90-RR, compiled tree).
# Before J90-RF2 Node ended the whole run with exit 13 ("unsettled top-level await") and no
# PASS/FAIL line, and every suite sorting after it was skipped.
STALLS = """
export const name = 'stalls';
export const summary = 'a suite awaiting a promise nothing will ever settle';
export async function run() {
  await new Promise(() => {});
  return { cases: [] };
}
"""

# The other way not to settle: something keeps the loop alive forever (a child that never
# exits, an interval). Only a bound ends it; the test shortens the bound.
BUSY_FOREVER = """
export const name = 'busy';
export const summary = 'a suite that never settles while a timer keeps the process alive';
export async function run() {
  setInterval(() => {}, 1000);
  await new Promise(() => {});
  return { cases: [] };
}
"""

# A suite whose callback throws outside any await: the process dies with an uncaught exception.
# The run cannot carry on from that, but it must not end without a FAIL line naming the suite.
CRASHES = """
export const name = 'crashes';
export const summary = 'a suite whose timer callback throws';
export async function run() {
  await new Promise(() => { setTimeout(() => { throw new Error('boom from a callback'); }, 10); });
  return { cases: [] };
}
"""


def _node_or_skip() -> str:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not on PATH; the conformance harness cannot be exercised")
    return node


@pytest.fixture
def harness(tmp_path: Path) -> Path:
    """`run.mjs` in a scratch tree with a `suites/` of our own, and nothing else in it."""
    root = tmp_path / "tools" / "conformance"
    (root / "suites").mkdir(parents=True)
    shutil.copy2(RUN_MJS, root / "run.mjs")
    return root


def _run(
    root: Path, *args: str, env: dict[str, str] | None = None, timeout: float = 120
) -> subprocess.CompletedProcess:
    node = _node_or_skip()
    # `CI` is dropped so a CI runner's default whole-run deadline (#343) never ends a rig run;
    # the nodes that exercise the deadline set it themselves.
    base = {k: v for k, v in os.environ.items() if k != "CI"}
    return subprocess.run(
        [node, str(root / "run.mjs"), "--all", "--python", str(VENV_PYTHON), *args],
        cwd=root, capture_output=True, text=True, encoding="utf-8", check=False,
        env={**base, **(env or {})}, timeout=timeout,
    )


def test_a_suite_that_never_settles_is_one_red_suite_and_the_run_carries_on(harness: Path) -> None:
    """J90-RF2: an unsettled `run()` with an empty event loop is a red suite, not exit 13."""
    (harness / "suites" / "stalls.mjs").write_text(STALLS, encoding="utf-8")
    (harness / "suites" / "stalls2.mjs").write_text(
        STALLS.replace("'stalls'", "'stalls2'"), encoding="utf-8"
    )
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")

    done = _run(harness)
    out = done.stdout + done.stderr

    assert "Detected unsettled top-level await" not in out, (
        f"Node ended the run on the unsettled await instead of the harness reporting it\n{out}"
    )
    assert done.returncode == 1, f"a suite that never settled must be a FAILURE (exit 1)\n{out}"
    # Two in a row: each stalled suite needs its own drain to be noticed.
    for suite in ("stalls", "stalls2"):
        assert f"✖ {suite}: the suite did not settle" in out, (
            f"suite {suite} that never settled did not report itself\n{out}"
        )
    assert "✔ zhealthy" in out, f"the run stopped at the stalled suite instead of continuing\n{out}"
    assert "FAIL: 1 cases" in out, f"the run did not reach its own summary line\n{out}"


def test_a_suite_kept_busy_forever_is_ended_by_the_suite_bound(harness: Path) -> None:
    """J90-RF2: the bound ends a suite that keeps the loop alive, names it, and carries on."""
    (harness / "suites" / "busy.mjs").write_text(BUSY_FOREVER, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")

    done = _run(harness, env={"BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS": "1500"})
    out = done.stdout + done.stderr

    assert "✖ busy: the suite did not settle within 1.5s" in out, (
        f"the busy suite was not ended by the bound, or did not name itself\n{out}"
    )
    assert "✔ zhealthy" in out, f"the run did not carry on past the busy suite\n{out}"
    assert "FAIL: 1 cases" in out and done.returncode == 1, f"no FAIL summary\n{out}"


# #316 G4, J90-RF3 (J90-RR2 F4). J90-RR2's repro, in the rig: a suite hung on a child that
# sleeps 417 s, plus (POSIX) a grandchild whose parent has already exited, so it is reachable
# only through the process group, not through any parent link. Each pid goes to a file the test
# reads after the run. Before J90-RF3 the bound named the suite and the run exited 1 with both
# sleepers still alive.
HANGS_ON_A_CHILD = r"""
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export const name = 'hangs';
export const summary = 'a suite waiting forever on children that sleep 417 s';
export async function run() {
  const sleeper = ['-e', 'setTimeout(() => {}, 417000)'];
  const child = spawn(process.execPath, sleeper, { stdio: 'ignore' });
  const pids = { child: child.pid };
  if (process.platform !== 'win32') {
    const script = 'sleep 417 >/dev/null 2>&1 & echo $!';
    const sh = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' });
    pids.orphan = Number(sh.stdout.trim());
  }
  writeFileSync(process.env.HANGS_PID_FILE, JSON.stringify(pids));
  await new Promise(() => {});
  return { cases: [] };
}
"""

# The other way to leave a child behind: a suite that SETTLES, green, with a sleeper still running.
LEAVES_A_CHILD = r"""
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export const name = 'leaves';
export const summary = 'a green suite that leaves a sleeping child behind';
export async function run() {
  const sleeper = ['-e', 'setTimeout(() => {}, 417000)'];
  const child = spawn(process.execPath, sleeper, { stdio: 'ignore' });
  child.unref();
  writeFileSync(process.env.LEAVES_PID_FILE, JSON.stringify({ child: child.pid }));
  return { cases: [{ name: 'green', kind: 'string', expected: 'ok', actual: 'ok' }], notes: [] };
}
"""


def _alive(pid: int) -> bool:
    if sys.platform == "win32":
        out = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", check=False,
        ).stdout
        return str(pid) in out
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:  # pid reused by another user's process: not ours
        return False
    # A killed process may sit as a zombie until init reaps it; that is not a live sleeper.
    stat = subprocess.run(
        ["ps", "-o", "stat=", "-p", str(pid)],
        capture_output=True, text=True, encoding="utf-8", check=False,
    ).stdout.strip()
    return bool(stat) and not stat.startswith("Z")


def _still_alive_after_grace(pids: dict[str, int], grace_s: float = 10.0) -> dict[str, int]:
    deadline = time.monotonic() + grace_s
    left = dict(pids)
    while left and time.monotonic() < deadline:
        left = {k: v for k, v in left.items() if _alive(v)}
        if left:
            time.sleep(0.2)
    return left


def _reap(pids: dict[str, int]) -> None:
    for pid in pids.values():
        try:
            os.kill(pid, signal.SIGKILL if hasattr(signal, "SIGKILL") else signal.SIGTERM)
        except OSError:
            pass


def test_the_suite_bound_kills_every_child_the_hung_suite_started(
    harness: Path, tmp_path: Path
) -> None:
    """J90-RF3: when the bound fires, no child of the hung suite outlives the run."""
    (harness / "suites" / "hangs.mjs").write_text(HANGS_ON_A_CHILD, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    pid_file = tmp_path / "hangs-pids.json"

    done = _run(
        harness,
        env={"BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS": "1500", "HANGS_PID_FILE": str(pid_file)},
    )
    out = done.stdout + done.stderr
    pids = json.loads(pid_file.read_text(encoding="utf-8"))
    survivors = _still_alive_after_grace(pids)
    _reap(survivors)

    assert "✖ hangs: the suite did not settle within 1.5s" in out, out
    assert "✔ zhealthy" in out and "FAIL: 1 cases" in out and done.returncode == 1, out
    assert len(pids) == (1 if sys.platform == "win32" else 2), pids
    assert not survivors, f"children of the hung suite outlived the run: {survivors}\n{out}"


@pytest.mark.skipif(
    sys.platform == "win32",
    reason="Windows has no process group to sweep at the end of a run; run.mjs kills children "
    "there only when the bound fires (see its 'process group' comment)",
)
def test_no_child_a_settled_suite_left_behind_outlives_the_run(
    harness: Path, tmp_path: Path
) -> None:
    """J90-RF3: a green suite that leaves a sleeper running does not leave it after the run."""
    (harness / "suites" / "leaves.mjs").write_text(LEAVES_A_CHILD, encoding="utf-8")
    pid_file = tmp_path / "leaves-pids.json"

    done = _run(harness, env={"LEAVES_PID_FILE": str(pid_file)})
    out = done.stdout + done.stderr
    pids = json.loads(pid_file.read_text(encoding="utf-8"))
    survivors = _still_alive_after_grace(pids)
    _reap(survivors)

    assert "PASS: 1 cases" in out and done.returncode == 0, out
    assert not survivors, f"a child outlived the run: {survivors}\n{out}"


def test_a_run_that_dies_inside_a_suite_still_says_fail_and_names_it(harness: Path) -> None:
    """J90-RF2: a crash the harness cannot recover from still never exits silently."""
    (harness / "suites" / "crashes.mjs").write_text(CRASHES, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")

    done = _run(harness)
    out = done.stdout + done.stderr

    assert done.returncode != 0, f"a crashed run must not exit 0\n{out}"
    assert "FAIL: the run ended (exit 1) inside suite crashes, before its summary" in out, (
        f"the run died inside a suite without a FAIL line naming it\n{out}"
    )


def test_a_malformed_case_is_one_red_case_and_the_run_still_finishes(harness: Path) -> None:
    """The M4 property, in the smallest rig that can hold it."""
    (harness / "suites" / "synthetic.mjs").write_text(MALFORMED, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")

    done = _run(harness)
    out = done.stdout + done.stderr

    assert "MALFORMED CASE" in out, (
        "the harness did not name the malformed case. Before 2026-09-11 it threw out of the "
        f"comparison loop instead and the process ended.\n{out}"
    )
    assert "the malformed one" in out, f"the failure did not name the case that caused it\n{out}"
    assert "FAIL: " in out, (
        "the run did not reach its own summary line, which is exactly what M4 destroyed: a "
        f"crash is not a failure report.\n{out}"
    )
    # THE CASES AFTER IT STILL RAN. Without this the node would pass on a harness that
    # reported the malformed case and then stopped — the same defect, one line later.
    assert "synthetic: 3 cases" in out, f"the suite did not report all three of its cases\n{out}"
    assert "✔ zhealthy" in out, (
        f"a suite sorting after the malformed one never ran, so the run did not finish\n{out}"
    )
    assert done.returncode == 1, f"a malformed case must be a FAILURE, not a pass\n{out}"


def test_a_suite_that_cannot_build_its_cases_is_one_red_suite(harness: Path) -> None:
    """The same regression one step earlier — the key gone rather than the value.

    `wire.mjs` reads `py.git_commit.unavailable`. M4 left `git_commit` a string, so the read
    was `undefined`; a runtime that dropped the key entirely makes the read THROW inside
    `mod.run(ctx)`, before a single case object exists. That path never reached `toBytes` at
    all, so fixing only the comparison would leave `--all` dying in the other half.
    """
    (harness / "suites" / "explodes.mjs").write_text(THROWS_AT_BUILD, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")

    done = _run(harness)
    out = done.stdout + done.stderr

    assert "explodes: the suite could not build its cases" in out, (
        f"a suite that threw while building did not report itself\n{out}"
    )
    assert "✔ zhealthy" in out, f"the run stopped at the broken suite instead of continuing\n{out}"
    assert "FAIL: " in out, f"the run did not reach its summary line\n{out}"
    assert done.returncode == 1, f"a suite that could not build must be a FAILURE\n{out}"


def test_the_rig_would_notice_if_the_harness_stopped_comparing(harness: Path) -> None:
    """The rig's own red proof: a genuinely differing case must still be reported.

    Two nodes above assert that a BROKEN case is reported. Neither of them would fail if
    `run.mjs` had been changed to report everything as broken and compare nothing — which is
    the direction a `try/catch` makes easy, and the direction this unit is forbidden to go.
    """
    differing = HEALTHY.replace("'zhealthy'", "'zdiffers'")
    differing = differing.replace("actual: 'ok'", "actual: 'NOT ok'")
    (harness / "suites" / "zdiffers.mjs").write_text(differing, encoding="utf-8")

    done = _run(harness)
    out = done.stdout + done.stderr

    assert "MALFORMED CASE" not in out, (
        f"an ordinary differing case was reported as malformed; the catch is too wide\n{out}"
    )
    assert "one green case" in out and "first difference at byte" in out, (
        f"the harness stopped comparing bytes and only reports exceptions now\n{out}"
    )
    assert done.returncode == 1, f"a differing case must still fail\n{out}"


def test_the_case_total_is_unchanged_by_the_guard(harness: Path) -> None:
    """A malformed case is COUNTED. It was attempted; it is a case; it failed.

    Dropping it from the total would let a regression shrink the suite silently — the run
    would go green-ish and smaller, which is the shape this repository keeps finding.
    """
    (harness / "suites" / "synthetic.mjs").write_text(MALFORMED, encoding="utf-8")
    done = _run(harness)
    out = done.stdout + done.stderr
    assert "FAIL: 3 cases" in out, (
        f"the three cases the suite produced were not all counted\n{out}"
    )


def test_the_harness_under_test_is_the_repository_one(harness: Path) -> None:
    """The copy must be a copy. A stale or truncated `run.mjs` would make all of this vacuous."""
    assert (harness / "run.mjs").read_bytes() == RUN_MJS.read_bytes()
    assert b"MALFORMED CASE" in RUN_MJS.read_bytes(), (
        "the repository's harness no longer carries the guard these nodes exercise"
    )


# #343 (J100-1). THE 4-DAY HANG OF 2026-12-06: `g7_j95b.mjs`'s `bigBlob` ran `git hash-object -w
# --stdin` through `execFileSync` with a 68 MB `input:`, the child's stdin never closed, and
# `--all` sat there for four days. The per-suite bound of #316 G4 did NOT end it, because the
# bound is a `setTimeout` in the runner, and a SYNCHRONOUS child (`spawnSync`, `execFileSync`)
# blocks the runner's event loop, so the timer can never fire. The two suites below reproduce
# that shape with a child that never exits; its pid goes to a file so the test can reap it if the
# harness does not.
BLOCKED_IN_A_SYNC_CHILD = r"""
import { spawnSync } from 'node:child_process';
export const name = 'blocked';
export const summary = 'a suite blocked in a synchronous child that never exits';
export async function run() {
  const script = `echo $$ > "${process.env.BLOCKED_PID_FILE}"; exec sleep 417`;
  spawnSync('/bin/sh', ['-c', script], { stdio: 'ignore' });
  const honest = { name: 'never reached honestly', kind: 'string', expected: 'ok', actual: 'ok' };
  return { cases: [honest], notes: [] };
}
"""

_POSIX_LAUNCHER = pytest.mark.skipif(
    sys.platform == "win32",
    reason="the watchdog that ends a run blocked in a synchronous child lives in run.mjs's "
    "launcher, which exists only on POSIX (it is the process-group leader's parent); on Windows "
    "the in-process timers are all there is, and a synchronous child blocks them (run.mjs, "
    "'process group')",
)


def _pid(pid_file: Path) -> int:
    return int(pid_file.read_text(encoding="utf-8").strip())


def _run_bounded(root: Path, pid_file: Path, env: dict[str, str], limit: float = 60.0):
    """`_run` with a short limit; on expiry reap the blocked child, then fail naming the hang."""
    try:
        return _run(root, env={**env, "BLOCKED_PID_FILE": str(pid_file)}, timeout=limit)
    except subprocess.TimeoutExpired as e:
        if pid_file.exists():
            _reap({"sleeper": int(pid_file.read_text(encoding="utf-8").strip())})
        pytest.fail(f"the run was still going after {limit}s: the hung suite was never ended\n{e}")


@_POSIX_LAUNCHER
def test_a_suite_blocked_in_a_synchronous_child_is_ended_by_the_suite_bound(
    harness: Path, tmp_path: Path
) -> None:
    """#343: the bound ends a suite whose child is waited on synchronously, names it, carries on."""
    (harness / "suites" / "blocked.mjs").write_text(BLOCKED_IN_A_SYNC_CHILD, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    pid_file = tmp_path / "blocked.pid"

    started = time.monotonic()
    done = _run_bounded(harness, pid_file, {"BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS": "1500"})
    elapsed = time.monotonic() - started
    out = done.stdout + done.stderr
    survivors = _still_alive_after_grace({"sleeper": _pid(pid_file)})
    _reap(survivors)

    assert "✖ blocked: the suite did not settle within 1.5s" in out, out
    assert "never reached honestly" not in out, f"the killed suite's case was compared\n{out}"
    assert "✔ zhealthy" in out and "FAIL: 1 cases" in out and done.returncode == 1, out
    assert not survivors, f"the blocked suite's child outlived the run: {survivors}\n{out}"
    assert elapsed < 45, f"the bound took {elapsed:.1f}s to end a 1.5s suite\n{out}"


@_POSIX_LAUNCHER
def test_a_run_past_its_deadline_names_the_running_suite_and_ends_nonzero(
    harness: Path, tmp_path: Path
) -> None:
    """#343: the whole-run deadline ends the run and names the suite it was in, even blocked.

    The suite bound is left at its 15-minute default, so only the deadline can end this run; the
    suite is blocked synchronously, so only a watchdog outside the runner's event loop can.
    """
    (harness / "suites" / "ablocked.mjs").write_text(
        BLOCKED_IN_A_SYNC_CHILD.replace("'blocked'", "'ablocked'"), encoding="utf-8"
    )
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    pid_file = tmp_path / "ablocked.pid"

    started = time.monotonic()
    done = _run_bounded(harness, pid_file, {"BANTAMKIT_CONFORMANCE_RUN_DEADLINE_MS": "3000"})
    elapsed = time.monotonic() - started
    out = done.stdout + done.stderr
    survivors = _still_alive_after_grace({"sleeper": _pid(pid_file)})
    _reap(survivors)

    assert "▶ ablocked" in out, f"the suite was not announced as it started\n{out}"
    assert "FAIL: the run passed its deadline of 3s inside suite ablocked" in out, out
    assert "✔ zhealthy" not in out, f"the run went on past its deadline\n{out}"
    assert done.returncode == 1, f"a run its deadline ended must exit 1: {done.returncode}\n{out}"
    assert not survivors, f"the blocked suite's child outlived the run: {survivors}\n{out}"
    assert elapsed < 45, f"the deadline of 3s took {elapsed:.1f}s to end the run\n{out}"


def test_each_suite_is_announced_as_it_starts(harness: Path) -> None:
    """#343: `▶ <suite>` before each suite's work, so a log cut off by a job deadline names it."""
    (harness / "suites" / "synthetic.mjs").write_text(MALFORMED, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    done = _run(harness)
    out = done.stdout
    assert out.index("▶ synthetic") < out.index("synthetic: 3 cases") < out.index("▶ zhealthy"), out


# J100-X: the independent review's findings on the watchdog (J100-R, probes S2-S6b, S10, S11). Each
# rig run below sets the suite bound and the watchdog's grace short through their environment
# variables; every process a suite starts writes its pid to a file, and the test reaps what is
# left by those pids only.
_BOUND = "BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS"
_GRACE = "BANTAMKIT_CONFORMANCE_BLOCKED_GRACE_MS"
FAST = {_BOUND: "1500", _GRACE: "3000"}
# Step 2 tests: a short grace, since nothing in them can be unblocked by step 1.
FAST_STEP2 = {_BOUND: "1500", _GRACE: "1000"}

BLOCKED_IN_RUN_PYTHON = r"""
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export const name = 'runpy';
export const summary = 'a suite blocked in a reference child that never answers';
export async function run(ctx) {
  const ref = join(ctx.scratch, 'never_answers.py');
  writeFileSync(ref, [
    'import os, time',
    'open(os.environ["RUNPY_PID_FILE"], "w").write(str(os.getpid()))',
    'time.sleep(417)',
  ].join('\n'));
  ctx.runPython(ref, {});
  const honest = { name: 'never reached honestly', kind: 'string', expected: 'ok', actual: 'ok' };
  return { cases: [honest], notes: [] };
}
"""

# A runner blocked with no child at all: nothing step 1 kills can unblock it.
BLOCKED_IN_ATOMICS = r"""
import { writeFileSync } from 'node:fs';
export const name = 'atomics';
export const summary = 'a suite blocked in Atomics.wait, no child';
export async function run() {
  writeFileSync(process.env.RUNNER_PID_FILE, String(process.pid));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  return { cases: [], notes: [] };
}
"""

# A grandchild that leaves the group (`setpgrp`) while its parent waits for it: outside the group,
# still a descendant of the runner, so step 1 reaches it by its parent link.
PGRP_GRANDCHILD = r"""
import { execFileSync } from 'node:child_process';
export const name = 'pgrp';
export const summary = 'a suite blocked behind a grandchild in a process group of its own';
export async function run() {
  const py = 'import os, sys, time; os.setpgrp(); '
    + 'open(sys.argv[1], "w").write(str(os.getpid())); time.sleep(417)';
  const { PYTHON_FOR_RIG, GRAND_PID_FILE } = process.env;
  execFileSync('/bin/sh', ['-c', `"${PYTHON_FOR_RIG}" -c '${py}' "${GRAND_PID_FILE}" & wait`]);
  return { cases: [], notes: [] };
}
"""

# A double-forked daemon in a session of its own, holding the synchronous call's stdout pipe after
# its parent has exited: tied to the run by no listing, so only step 2 ends this run, and the
# daemon is what can survive it.
DAEMON_HOLDS_THE_PIPE = r"""
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export const name = 'daemon';
export const summary = 'a suite blocked on a pipe a setsid daemon holds';
export async function run() {
  writeFileSync(process.env.RUNNER_PID_FILE, String(process.pid));
  const py = [
    'import os, sys, time',
    'if os.fork(): sys.exit(0)',
    'os.setsid()',
    'open(sys.argv[1], "w").write(str(os.getpid()))',
    'time.sleep(417)',
  ].join('\n');
  execFileSync(process.env.PYTHON_FOR_RIG, ['-c', py, process.env.GRAND_PID_FILE]);
  return { cases: [], notes: [] };
}
"""


def _rig_env(tmp_path: Path, **extra: str) -> dict[str, str]:
    """A TMPDIR of the test's own (so leftovers can be listed) and the rig's pid files."""
    tmp = tmp_path / "tmpdir"
    tmp.mkdir(exist_ok=True)
    return {"TMPDIR": str(tmp), "PYTHON_FOR_RIG": sys.executable, **extra}


def _leftovers(tmp_path: Path) -> list[str]:
    names = (p.name for p in (tmp_path / "tmpdir").iterdir())
    return sorted(n for n in names if n.startswith("bk-conformance"))


def _pids_in(*files: Path) -> dict[str, int]:
    return {f.name: _pid(f) for f in files if f.exists() and f.read_text(encoding="utf-8").strip()}


def _bounded(root: Path, env: dict[str, str], reap: list[Path], limit: float = 90.0):
    started = time.monotonic()
    try:
        done = _run(root, env=env, timeout=limit)
    except subprocess.TimeoutExpired as e:
        _reap(_pids_in(*reap))
        pytest.fail(f"the run was still going after {limit}s\n{e}")
    return done, time.monotonic() - started


@_POSIX_LAUNCHER
def test_a_suite_blocked_in_run_python_is_one_red_suite_and_the_run_carries_on(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X (J100-R S5): before, the killed reference ended the run, exit 2, 'exit null'."""
    (harness / "suites" / "runpy.mjs").write_text(BLOCKED_IN_RUN_PYTHON, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    pid_file = tmp_path / "runpy.pid"
    env = _rig_env(tmp_path, RUNPY_PID_FILE=str(pid_file), **FAST)

    done, elapsed = _bounded(harness, env, [pid_file])
    out = done.stdout + done.stderr
    survivors = _still_alive_after_grace(_pids_in(pid_file))
    _reap(survivors)

    assert "reference script failed" not in out, out
    assert "✖ runpy: the suite did not settle within 1.5s" in out, out
    assert "never reached honestly" not in out, out
    assert "✔ zhealthy" in out and "FAIL: 1 cases" in out and done.returncode == 1, out
    assert pid_file.exists() and not survivors, f"the reference child outlived the run: {survivors}"
    assert not _leftovers(tmp_path), f"the run left {_leftovers(tmp_path)} in TMPDIR\n{out}"
    assert elapsed < 60, f"{elapsed:.1f}s\n{out}"


@_POSIX_LAUNCHER
@pytest.mark.parametrize("ci", [None, "true"])
def test_a_runner_blocked_with_no_child_is_ended_by_the_second_step(
    harness: Path, tmp_path: Path, ci: str | None
) -> None:
    """J100-X (J100-R S4): the watchdog fired once and the run hung; now step 2 ends the runner."""
    (harness / "suites" / "atomics.mjs").write_text(BLOCKED_IN_ATOMICS, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    runner_file = tmp_path / "runner.pid"
    env = _rig_env(tmp_path, RUNNER_PID_FILE=str(runner_file), **FAST_STEP2)
    if ci is not None:
        env["CI"] = ci
        env["BANTAMKIT_CONFORMANCE_RUN_DEADLINE_MS"] = "0"

    done, elapsed = _bounded(harness, env, [runner_file])
    out = done.stdout + done.stderr
    survivors = _still_alive_after_grace(_pids_in(runner_file))
    _reap(survivors)

    said = "FAIL: suite atomics was still blocked 1s after the watchdog killed its children"
    assert said in out, out
    assert "✔ zhealthy" not in out, out
    assert done.returncode == 1, f"{done.returncode}\n{out}"
    assert not survivors, f"the blocked runner outlived the launcher: {survivors}\n{out}"
    assert not _leftovers(tmp_path), f"the run left {_leftovers(tmp_path)} in TMPDIR\n{out}"
    assert elapsed < 60, f"{elapsed:.1f}s\n{out}"


@_POSIX_LAUNCHER
def test_a_grandchild_in_its_own_process_group_is_reached_by_its_parent_link(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X (J100-R S3): step 1 now reaches a `setpgrp` grandchild, so the run carries on."""
    (harness / "suites" / "pgrp.mjs").write_text(PGRP_GRANDCHILD, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    grand_file = tmp_path / "grand.pid"
    env = _rig_env(tmp_path, GRAND_PID_FILE=str(grand_file), **FAST)

    done, elapsed = _bounded(harness, env, [grand_file])
    out = done.stdout + done.stderr
    survivors = _still_alive_after_grace(_pids_in(grand_file))
    _reap(survivors)

    assert "✖ pgrp: the suite did not settle within 1.5s" in out, out
    assert "✔ zhealthy" in out and "FAIL: 1 cases" in out and done.returncode == 1, out
    assert grand_file.exists() and not survivors, f"the grandchild outlived the run: {survivors}"
    assert elapsed < 60, f"{elapsed:.1f}s\n{out}"


@_POSIX_LAUNCHER
def test_a_daemon_holding_the_pipe_cannot_stop_the_launcher_and_is_named_as_a_survivor(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X (J100-R S2): what can survive step 2 is said, and the launcher still ends."""
    (harness / "suites" / "daemon.mjs").write_text(DAEMON_HOLDS_THE_PIPE, encoding="utf-8")
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    runner_file, grand_file = tmp_path / "runner.pid", tmp_path / "grand.pid"
    env = _rig_env(
        tmp_path, RUNNER_PID_FILE=str(runner_file), GRAND_PID_FILE=str(grand_file), **FAST_STEP2
    )

    done, elapsed = _bounded(harness, env, [runner_file, grand_file])
    out = done.stdout + done.stderr
    runner_left = _still_alive_after_grace(_pids_in(runner_file))
    daemon = _pids_in(grand_file)
    daemon_alive = {k: v for k, v in daemon.items() if _alive(v)}
    _reap(runner_left)
    _reap(daemon)

    assert "FAIL: suite daemon was still blocked" in out, out
    assert "(a setsid daemon) cannot be found from here and may still be running" in out, out
    assert done.returncode == 1 and not runner_left, f"{runner_left}\n{out}"
    # The point of the node: this is the process the docs say can survive, and it did.
    assert daemon and daemon_alive, f"the rig did not build the shape it names: {daemon}\n{out}"
    assert elapsed < 60, f"{elapsed:.1f}s\n{out}"


@_POSIX_LAUNCHER
def test_the_watchdog_never_kills_an_unrelated_process_group(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X: steps 1 and 2 reach the runner's tree only, not the caller's group or a stranger."""
    (harness / "suites" / "atomics.mjs").write_text(BLOCKED_IN_ATOMICS, encoding="utf-8")
    runner_file = tmp_path / "runner.pid"
    env = _rig_env(tmp_path, RUNNER_PID_FILE=str(runner_file), **FAST_STEP2)
    sleeper = [sys.executable, "-c", "import time; time.sleep(417)"]
    # One in a session and group of its own, one in this test's own group (the launcher's too).
    stranger = subprocess.Popen(sleeper, start_new_session=True)
    sibling = subprocess.Popen(sleeper)
    try:
        done, _ = _bounded(harness, env, [runner_file])
        out = done.stdout + done.stderr
        time.sleep(1.0)  # past the launcher's last kill and its "still running" listing
        assert "FAIL: suite atomics was still blocked" in out, out
        assert stranger.poll() is None, f"an unrelated process group was killed\n{out}"
        assert sibling.poll() is None, f"a process in the caller's group was killed\n{out}"
    finally:
        for p in (stranger, sibling):
            p.kill()
            p.wait(timeout=30)
        _reap(_still_alive_after_grace(_pids_in(runner_file), grace_s=2.0))


# J100-R S6b: a `.killed` left in TMPDIR under the launcher's pid (the old file name) turned the
# first suite of the next run with that pid red. The shell plants it, then `exec`s node, so the
# launcher has exactly that pid.
SLOW_GREEN = """
export const name = 'slowok';
export const summary = 'a green suite that takes a moment';
export async function run() {
  await new Promise((r) => setTimeout(r, 1500));
  return { cases: [{ name: 'ok', kind: 'string', expected: 'a', actual: 'a' }], notes: [] };
}
"""


@_POSIX_LAUNCHER
def test_a_state_file_another_run_left_behind_is_never_read(harness: Path, tmp_path: Path) -> None:
    """J100-X: the state files live in a directory of this run's own and carry its identity."""
    (harness / "suites" / "slowok.mjs").write_text(SLOW_GREEN, encoding="utf-8")
    env = _rig_env(tmp_path)
    tmp = env["TMPDIR"]
    plant = (
        f'printf "slowok@1" > "{tmp}/bk-conformance-$$.state.json.killed"; '
        f"printf '{{\"suite\":\"slowok\",\"started\":1}}' "
        f"> \"{tmp}/bk-conformance-$$.state.json\"; "
        'exec "$@"'
    )
    node = _node_or_skip()
    base = {k: v for k, v in os.environ.items() if k != "CI"}
    argv = [node, str(harness / "run.mjs"), "--all", "--python", sys.executable]
    done = subprocess.run(
        ["/bin/sh", "-c", plant, "sh", *argv],
        cwd=harness, capture_output=True, text=True, encoding="utf-8", check=False,
        env={**base, **env}, timeout=120,
    )
    out = done.stdout + done.stderr
    assert "PASS: 1 cases" in out and done.returncode == 0, out
    # The planted files are the test's own; nothing of the run's is left beside them.
    planted = re.compile(r"bk-conformance-\d+\.state\.json(\.killed)?")
    assert [n for n in _leftovers(tmp_path) if not planted.fullmatch(n)] == [], _leftovers(tmp_path)


@_POSIX_LAUNCHER
def test_sigterm_to_the_launcher_leaves_no_scratch_or_state_behind(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X: the state directory and the runner's scratch dir go on SIGTERM too."""
    (harness / "suites" / "blocked.mjs").write_text(BLOCKED_IN_A_SYNC_CHILD, encoding="utf-8")
    pid_file = tmp_path / "blocked.pid"
    env = _rig_env(tmp_path, BLOCKED_PID_FILE=str(pid_file))
    node = _node_or_skip()
    base = {k: v for k, v in os.environ.items() if k != "CI"}
    launcher = subprocess.Popen(
        [node, str(harness / "run.mjs"), "--all", "--python", sys.executable],
        cwd=harness, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env={**base, **env},
    )
    try:
        deadline = time.monotonic() + 30
        while not pid_file.exists() and time.monotonic() < deadline:
            time.sleep(0.1)
        assert pid_file.exists(), "the blocked suite never started"
        # platform-checked: `_POSIX_LAUNCHER` is a `skipif` on win32, where there is no launcher
        # to signal and no SIGTERM handler would run.
        launcher.send_signal(signal.SIGTERM)
        out, _ = launcher.communicate(timeout=30)
    finally:
        if launcher.poll() is None:
            launcher.kill()
            launcher.wait(timeout=30)
        _reap(_still_alive_after_grace(_pids_in(pid_file), grace_s=5.0))
    assert launcher.returncode == -signal.SIGTERM, out
    assert not _leftovers(tmp_path), f"SIGTERM left {_leftovers(tmp_path)} in TMPDIR"


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS", "3s"),
        ("BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS", "0"),
        ("BANTAMKIT_CONFORMANCE_RUN_DEADLINE_MS", "20m"),
        ("BANTAMKIT_CONFORMANCE_RUN_DEADLINE_MS", "-1"),
        ("BANTAMKIT_CONFORMANCE_BLOCKED_GRACE_MS", "1e3"),
    ],
)
def test_a_setting_that_is_not_whole_milliseconds_is_refused(
    harness: Path, name: str, value: str
) -> None:
    """J100-X (J100-R S10): `3s` was NaN, and a NaN bound silently turned the watchdog off."""
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    done = _run(harness, env={name: value}, timeout=60)
    out = done.stdout + done.stderr
    assert done.returncode == 2, f"{done.returncode}\n{out}"
    said = f"conformance: {name}={json.dumps(value)} is not a whole number of milliseconds"
    assert said in out, out
    assert "zhealthy" not in done.stdout, f"the run went ahead\n{out}"


@pytest.mark.parametrize(
    ("ci", "armed"),
    [("false", False), ("0", False), ("", False), ("FALSE", False), ("true", True), ("1", True)],
)
def test_ci_false_zero_or_empty_does_not_arm_the_deadline(
    harness: Path, ci: str, armed: bool
) -> None:
    """J100-X (J100-R S11): `CI=false` armed the deadline; the CI default is now 25 minutes."""
    (harness / "suites" / "zhealthy.mjs").write_text(HEALTHY, encoding="utf-8")
    done = _run(harness, env={"CI": ci}, timeout=60)
    out = done.stdout + done.stderr
    assert done.returncode == 0, out
    said = "conformance: this run ends itself after 1500s (the CI default;" in done.stderr
    assert said is armed, f"CI={ci!r}: deadline armed={said}, expected {armed}\n{out}"


@_POSIX_LAUNCHER
def test_a_run_its_deadline_ended_leaves_no_scratch_dir(harness: Path, tmp_path: Path) -> None:
    """J100-X (J100-R S2d): the runner never reached its `finally`, so its scratch HOME stayed."""
    (harness / "suites" / "ablocked.mjs").write_text(
        BLOCKED_IN_A_SYNC_CHILD.replace("'blocked'", "'ablocked'"), encoding="utf-8"
    )
    pid_file = tmp_path / "ablocked.pid"
    env = _rig_env(
        tmp_path, BLOCKED_PID_FILE=str(pid_file), BANTAMKIT_CONFORMANCE_RUN_DEADLINE_MS="3000"
    )
    done, _ = _bounded(harness, env, [pid_file])
    out = done.stdout + done.stderr
    _reap(_still_alive_after_grace(_pids_in(pid_file)))
    assert "FAIL: the run passed its deadline of 3s inside suite ablocked" in out, out
    assert not _leftovers(tmp_path), f"the run left {_leftovers(tmp_path)} in TMPDIR\n{out}"


@_POSIX_LAUNCHER
def test_a_missing_ps_is_said_once_rather_than_killing_nothing_silently(
    harness: Path, tmp_path: Path
) -> None:
    """J100-X: with no `ps` on PATH every group kill was a silent no-op."""
    (harness / "suites" / "busy.mjs").write_text(BUSY_FOREVER, encoding="utf-8")
    (harness / "suites" / "busy2.mjs").write_text(
        BUSY_FOREVER.replace("'busy'", "'busy2'"), encoding="utf-8"
    )
    empty = tmp_path / "empty-path"
    empty.mkdir()
    done = _run(harness, env={"PATH": str(empty), "BANTAMKIT_CONFORMANCE_SUITE_TIMEOUT_MS": "1500"})
    out = done.stdout + done.stderr
    assert done.stderr.count("conformance: could not list processes with ps") == 1, out
    for suite in ("busy", "busy2"):
        assert f"✖ {suite}: the suite did not settle" in out, out
    assert done.returncode == 1, out
