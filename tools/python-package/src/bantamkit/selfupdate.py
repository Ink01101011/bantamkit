"""Ask the package index what the latest version is, and update when it differs — `--update`.

WHAT THIS OVERTURNS, AND WHAT SURVIVES THE OVERTURNING. `docs/roadmap-agent-stack.md` AS-7
is headed "Tell the operator they are stale; do NOT build `--update`", and `6e506ca` wrote
that down along with `runtime-ts/README.md#updating`'s "There is no `bantamkit-mcp --update`,
deliberately". The user asked for the flag on 2026-09-11 — "เพิ่ม task add update option
เมื่อพิมพ์ให้ไปเช็ค latest version ถ้า mismatch ให้ update auto ถ้า match ให้แสดงคำ uptodate" — so the
flag is built. That is not relitigated here.

But three of AS-7's four reasons were measured facts, not opinions, and a fact does not stop
being true because the decision above it changed. They do not refuse the flag; they decide
what it prints:

1. **A running server keeps serving the code it loaded at startup.** Measured 2026-09-07:
   `runtime-ts/dist/` was rebuilt at 0.30.0 at 08:58 and `bantamkit_status` kept answering
   `version 0.29.1` until the host reconnected at 09:03. So `RESTART` below is not advice
   appended for politeness — it is the only reason a successful update is not a lie. An
   `--update` that printed success and let the caller go on talking to the old process
   would be the confusion AS-7 predicted, and shipping it would have proved AS-7 right.
2. **Most install shapes have nothing to update from a registry.** `ROUTES` below answers
   per shape and NEVER runs an installer for a shape that did not come from the index —
   writing a registry install into a tree the operator manages with `git` is worse than
   doing nothing, and doing nothing while exiting 0 is the J46-4 defect.
3. **It needs the network**, which nothing else in this toolbox does. So: only on this
   flag's own path, never on `bantamkit_status`, never at startup; an explicit timeout; and
   an offline failure is a NAMED refusal on stderr with a non-zero exit, never a traceback.

The fourth reason — that the two-runtime rule makes this expensive, because npm and PyPI are
different registries — is a cost, and J46-31 pays it with a `docs/porting.md` divergence row,
a `ruling:` conformance case, and the non-ruled companion that compares the refusal bit.

## THIS MODULE IS PYTHON'S EDGE (#316 J105-PT26)

The walk, every sentence, the record writer and the exit code are written once in
`runtime-ts/src/selfupdatecore.ts` and compiled by crabpot (`_generated/selfupdatecore.py`). What
stays here is what pip forces, handed to the walk as arguments:

* the question asked of the index (`index_command`, `fetch_index`) and the path of the version in
  the answer: `install[0].metadata.version` of pip's report, `version` at the top of npm's (#135);
* the command an update runs (`upgrade_command`, `run_installer`) and the install read back after it
  (`installed_version`), before `UPDATED` is printed (#128);
* the per-shape sentences in `ROUTES`, which name those commands;
* the distribution's name, and the record's word for it.

The shared sentences say `bantamkit-mcp`, never `bantamkit`: it is the command the operator typed,
the one word that is the same on PyPI and npm.

Assigning a name on this module does not reach the compiled walk (ruling R3): pass `fetch`,
`installer`, `installed_version` or `timeout` to `update`.

Layer 5 (Composition): this module reaches the network and shells out to an installer.
Nothing in the runtime imports it — `mcpserver.py` calls it from the flag and returns before
a store or a transport exists, the same shape `--assets-root` and `--install` use.
"""

from __future__ import annotations

import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from crabpot_runtime import _JS_UNDEFINED

from . import updatecheck
from ._generated import gitsafe as _gitsafe
from ._generated import selfupdatecore as _g
from ._generated import updatesignal as _updatesignal
from ._generated.updatecheck import PROGRAM  # noqa: F401 - public, and the sentences' word
from ._generated.versioncmp import compare_versions  # noqa: F401 - public re-export

__all__ = [
    "AHEAD",
    "COMMAND_FAILED",
    "COMPARISON",
    "DEFAULT_TIMEOUT_SECONDS",
    "DISTRIBUTION",
    "NOT_A_VERSION",
    "NOT_INSTALLED",
    "NOT_JSON",
    "NO_INSTALLED_VERSION",
    "NO_OUTPUT",
    "NO_RECORDED_ROUTE",
    "NO_ROUTE",
    "NO_VERSION_FIELD",
    "Origin",
    "PRINTED",
    "PROGRAM",
    "RESTART",
    "ROUTES",
    "SHAPE_UNKNOWN",
    "STAMP",
    "TIMED_OUT",
    "UNREACHABLE",
    "UPDATED",
    "UPDATING",
    "UP_TO_DATE",
    "UpdateRefused",
    "compare_versions",
    "fetch_index",
    "index_command",
    "installed_version",
    "latest_from_index_payload",
    "record_update",
    "run_installer",
    "run_update",
    "update",
    "upgrade_command",
]

#: The PyPI distribution this interpreter would upgrade. Divergent by construction.
DISTRIBUTION = "bantamkit"

#: What the record and the routes call this distribution.
_PUBLISHED = {"field": "distribution", "name": DISTRIBUTION}

#: Where pip's installation report carries the version (format 1, pip >= 22.2).
_VERSION_PATH = ["install", 0, "metadata", "version"]

#: Explicit, and short enough that a person who typed the flag does not think it hung.
#: AS-7(3): the network is not on any other path here, so nothing else inherits this.
DEFAULT_TIMEOUT_SECONDS = 10.0

#: The shape of the record's `checked_at`, which the compiled writer renders on both runtimes.
STAMP = "%Y-%m-%dT%H:%M:%SZ"

# The sentences; `selfupdatecore.ts` says what each is for.
NO_OUTPUT: str = _g.NO_OUTPUT
COMPARISON: str = _g.COMPARISON
UP_TO_DATE: str = _g.UP_TO_DATE
AHEAD: str = _g.AHEAD
UPDATING: str = _g.UPDATING
PRINTED: str = _g.PRINTED
UPDATED: str = _g.UPDATED
RESTART: str = _g.RESTART
NO_ROUTE: str = _g.NO_ROUTE
TIMED_OUT: str = _g.TIMED_OUT
UNREACHABLE: str = _g.UNREACHABLE
NOT_A_VERSION: str = _g.NOT_A_VERSION
COMMAND_FAILED: str = _g.COMMAND_FAILED
NOT_INSTALLED: str = _g.NOT_INSTALLED
NO_INSTALLED_VERSION: str = _g.NO_INSTALLED_VERSION
NO_RECORDED_ROUTE: str = _g.NO_RECORDED_ROUTE
SHAPE_UNKNOWN: str = _g.SHAPE_UNKNOWN
NOT_JSON: str = _g.NOT_JSON
NO_VERSION_FIELD: str = _g.NO_VERSION_FIELD

#: Per shape, what the real update route is — the answer to "then how DO I update this?".
#: DIVERGENT BY CONSTRUCTION (`docs/porting.md`, J46-31): these name pip and a Python tree; Node's
#: name npm and a built one.
#:
#: `registry` is absent on purpose. It is the one shape that HAS a route through this flag, so a
#: sentence telling its operator to go do it by hand would never be reachable.
#:
#: `ephemeral` is here even though `mcpserver._derive_install` never answers it — a `pipx
#: run` / `uvx` environment is not distinguishable from an ordinary venv without
#: pattern-matching cache directory names, which is a guess this surface does not make. The word
#: is in `INSTALL_SHAPES` on both sides, so the table answers all of it.
ROUTES = {
    "local-file": (
        "It was installed from the file {source}, which is not the package index: reinstall "
        "it from that path, or run pip install --upgrade {distribution} to move it onto the "
        "index."
    ),
    "linked": (
        "It is an editable install of the tree at {source}: update that tree where it was "
        "cloned, with git pull."
    ),
    "checkout": (
        "It is running out of a source tree at {source} that no installer recorded: update "
        "that tree where it was cloned, with git pull."
    ),
    "ephemeral": (
        "It is running from an environment that is discarded after the run, so there is "
        "nothing here to update: the next run fetches {latest} by itself."
    ),
}


#: A refusal carrying the sentence the operator should read. Never a traceback.
UpdateRefused = _g.UpdateRefused


@dataclass(frozen=True)
class Origin:
    """The install shape and the path it can be pointed at, as `--update` needs them.

    DELIBERATELY NOT `mcpserver.Install`. `mcpserver` imports this module for the flag, so
    importing `Install` back would be a cycle; and this keeps the whole decision table
    testable by constructing a shape directly, including the `ephemeral` one this runtime
    never derives. `mcpserver._run_update` hands the shape in.

    `source` is what `ROUTES` interpolates: the recorded origin for `local-file`/`linked`,
    and the running package directory for `checkout` — which has no recorded origin at all,
    because no installer wrote one, and whose tree IS the thing to update.
    """

    shape: str
    source: str


def latest_from_index_payload(text: str) -> str:
    """The version string out of pip's installation report, or a named refusal. Pure."""
    return _g.latest_at(text, _VERSION_PATH)


def index_command() -> list[str]:
    """The command that asks the index what pip would install — pip itself, never a URL.

    WHY pip AND NOT `urlopen` (J65-19, #135). The version check and the `pip install` that
    follows it must agree about WHICH index they mean, and only pip knows: `PIP_INDEX_URL`,
    `pip.conf`'s `index-url` and `extra-index-url`, `trusted-host`, `cert`, the
    `HTTPS_PROXY` environment and its own `proxy` setting, keyring auth for a private
    mirror. The old `fetch_index` hard-coded `https://pypi.org/pypi/bantamkit/json` — the
    JSON API only Warehouse serves — so behind a mirror it compared against an index the
    install never used, or failed where the install would have worked.

    `--dry-run --report -` is pip's INSTALLATION REPORT (format 1, pip >= 22.2, not the
    experimental `pip index` command): the version at `install[0].metadata.version` is the
    one candidate pip resolved under its own config, which is exactly the version
    `upgrade_command` then names. `--ignore-installed` because without it an index at the
    installed version reports "already satisfied" and an EMPTY `install` list; `--no-deps`
    because the question is one package and resolving the tree costs a request per
    dependency; `-q` because pip's progress lines go to stdout and would sit in front of the
    JSON; `--retries 0` because a refused index takes pip 7.7 s under its default schedule
    (measured) and the truth — `No matching distribution found` — is what `UNREACHABLE`
    should carry, not a 10-second silence; `--disable-pip-version-check` so the one request
    stays one. Measured against a loopback simple index in `test_selfupdate.py`: 0.15 s.

    `--only-binary` because pip builds an sdist to learn its version, which runs the code in it,
    and a question must run none. Every release has a wheel for every platform.

    `sys.executable -P -m pip` for the reason `upgrade_command` gives: the pip that answers
    must be the pip that installs.
    """
    return [
        sys.executable,
        "-P",
        "-m",
        "pip",
        "install",
        "--dry-run",
        "--no-deps",
        "--ignore-installed",
        "--only-binary",
        DISTRIBUTION,
        "--retries",
        "0",
        "--disable-pip-version-check",
        "-q",
        "--report",
        "-",
        DISTRIBUTION,
    ]


def fetch_index(command: list[str], timeout: float = DEFAULT_TIMEOUT_SECONDS) -> str:
    """The ONLY path to the network in this codebase, and it goes through pip (J65-19, #135).

    No `urllib` any more: the question is asked of `index_command` as a subprocess, with
    `subprocess.run`'s own `timeout` as the deadline — pip is killed when it passes, which is
    the one fact that becomes `TimeoutError`. The no-network gate in
    `runtime-py/tests/test_install_shape.py` guards eleven named functions in
    `mcpserver.py`, and this function is in neither that module nor that set, which is the
    point: the network lives behind exactly one function that the gate's eleven cannot reach.

    THE CONTRACT WITH `update` IS THE EXCEPTION TYPE, because that is what decides which
    sentence the operator reads. `TimeoutError` means the clock ran out; any other `OSError`
    means it could not be reached, and its `str()` is what `UNREACHABLE` interpolates — the
    last `ERROR:` line pip wrote (`No matching distribution found for bantamkit` for a dead
    or empty index, measured), else the last line it wrote at all, else the bare exit
    status. A pip that could not even be spawned is the spawn's own `OSError`.

    Nothing here parses a version: a body that is not the report is not a version either and
    is refused BY NAME in `latest_from_index_payload`, through the real parser.
    """
    try:
        done = subprocess.run(  # noqa: S603 - argv list built here, never a shell string
            command,
            env=_gitsafe.program_env(),
            capture_output=True,
            check=False,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError(
            f"{command[-1]} did not answer within {_g.seconds(timeout)} seconds"
        ) from exc
    if done.returncode != 0:
        stderr = done.stderr.decode("utf-8", "replace")
        raise OSError(_pip_failure_reason(done.returncode, stderr))
    return done.stdout.decode("utf-8", "replace")


def _pip_failure_reason(code: int, stderr: str) -> str:
    """The one line of a pip failure worth printing, in the order `fetch_index` gives."""
    lines = [line.strip() for line in stderr.splitlines() if line.strip()]
    for line in reversed(lines):
        if line.startswith("ERROR:"):
            return line[len("ERROR:") :].strip() or line
    return lines[-1] if lines else f"exit {code}"


def installed_version() -> str | None:
    """The version THIS interpreter's install of `bantamkit` reports now, read off the disk.

    The default `installed_version` seam of `update` (J65-19, #128): what the success line is
    allowed to say is what the dist-info reports after pip ran, never what the index said.
    `metadata.version` reads `METADATA` afresh on each call, so it sees the file pip just
    wrote; `None` when no distribution answers, which is what a tree that took nothing
    looks like from here.
    """
    from importlib import metadata

    try:
        found = metadata.version(DISTRIBUTION)
    except metadata.PackageNotFoundError:
        return None
    return found.strip() or None


def upgrade_command(latest: str) -> list[str]:
    """What a `registry` install upgrades with, on THIS interpreter, to THIS version.

    `sys.executable -P -m pip` and never a bare `pip`: the server may be running from a venv
    whose `pip` is not the one first on `PATH`, and upgrading the wrong environment is a
    failure that reports success. The same reason `hostinstall.this_command()` records an
    absolute console-script path rather than a name to look up.

    `==<latest>` AND NOT A BARE NAME (J65-19, #128): `pip install --upgrade bantamkit` lets
    pip resolve "latest" a second time, against whatever index it is configured for, so a
    mirror behind the one that answered the check, or a release landing between the two
    calls, installs something other than the version line 1 of the report compared — and
    the success line was printed from the compared number regardless. The spec names the
    version this flag compared, and `update` reads the install back before it says
    `updated`.
    """
    pip = [sys.executable, "-P", "-m", "pip"]
    return [*pip, "install", "--upgrade", f"{DISTRIBUTION}=={latest}"]


def run_installer(command: list[str]) -> tuple[int, str]:
    """Run the installer, capture what it said, return both. The only side effect here.

    CAPTURED RATHER THAN INHERITED so that the report has one shape whether or not anybody
    is watching, and so that a test can inject a substitute and assert on the command
    WITHOUT a real install ever running. `stderr` is folded into `stdout` because pip
    writes its resolution notes to one and its warnings to the other, and an operator
    reading a failure needs them interleaved in the order they happened.
    """
    done = subprocess.run(  # noqa: S603 - argv list built here, never a shell string
        command,
        env=_gitsafe.program_env(),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    return done.returncode, done.stdout.decode("utf-8", "replace")


def record_update(latest: str, now: str | None = None) -> bool:
    """Write PyPI's entry of the record `bantamkit_status` reads; whether it was written.

    The compiled `writeRecord`, whose doc comment says what it leaves alone and why. It raises for
    nothing the disk does: a record that could not be written must not fail an update that worked.
    """
    return _g.write_record(latest, _PUBLISHED, str(updatecheck.record_path()), now or _JS_UNDEFINED)


def update(
    installed: str,
    origin: Origin,
    *,
    fetch: Callable[[list[str], float], str] = fetch_index,
    installer: Callable[[list[str]], tuple[int, str]] = run_installer,
    installed_version: Callable[[], str | None] = installed_version,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> str:
    """The whole flag: ask the index, compare, and act — or refuse, by name.

    The compiled `updateWalk` over pip. THE THREE SEAMS ARE `fetch`, `installer` AND
    `installed_version`, keyword arguments with real defaults. A test that reaches PyPI fails on
    a plane and passes for the wrong reason off a cache; a test that ran a real installer would
    rewrite the developer's own environment. So every arm is reachable offline and the installer
    command is CAPTURED, never run. `fetch` is handed `index_command()` and the timeout, and says
    how it failed by the exception: `TimeoutError`, or any other `OSError`.
    """

    def install(command: list[str], *_: object) -> list[object]:
        code, output = installer(command)
        return [int(code), output]

    host = {
        "published": _PUBLISHED,
        "versionPath": _VERSION_PATH,
        "routes": ROUTES,
        "indexCommand": lambda *_: index_command(),
        "ask": lambda command, seconds, *_: fetch(command, seconds),
        "failure": _index_failure,
        "upgradeCommand": lambda latest, *_: upgrade_command(latest),
        "installer": install,
        "installedVersion": lambda *_: installed_version(),
        "recordPath": lambda *_: str(updatecheck.record_path()),
    }
    where = {"shape": origin.shape, "source": str(origin.source)}
    return _g.update_walk(installed, where, timeout, host)


def _index_failure(error: BaseException, *_: object) -> dict[str, object] | None:
    """`fetch_index`'s contract: the clock ran out, or the index could not be reached."""
    if not isinstance(error, OSError):
        return None
    return {"timedOut": isinstance(error, TimeoutError), "reason": str(error)}


def run_update(
    out: Callable[[str], object],
    err: Callable[[str], object],
    installed: str,
    package_root: Callable[[], str],
    install: Callable[[], tuple[str, str | None] | str],
) -> int:
    """`--update` on the command line, by the compiled `runUpdateWalk`: the exit code.

    `install` answers the running install's shape and recorded origin, or, as a string, why the
    shape could not be derived. `package_root` is the tree a shape without an origin stands for.
    """

    def running(*_: object) -> dict[str, object] | str:
        found = install()
        if isinstance(found, str):
            return found
        shape, source = found
        return {"shape": shape, "source": source or None}

    host = {
        "install": running,
        "packageRoot": lambda *_: package_root(),
        "kept": lambda *_: None,  # npm's alone: Python keeps no second install
        "updateInstall": lambda version, origin, *_: update(version, Origin(**origin)),
        "olderHooks": lambda *_: _updatesignal.older_hooks(str(Path.home())),
    }
    return _g.run_update_walk(out, err, installed, host)
