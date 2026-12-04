"""The git repository a hook or a recall runs in (#200). Finding it costs stats, never a subprocess.

Generated since #316 G7 (J95-4): the body is `bantamkit._generated.repo`, compiled by
`tools/ts2py` from `runtime-ts/src/touch/repo.ts`, whose header holds the rules. This module is
the Python surface the hand-written callers (hookadapter, skillmine, touch/graph,
touch/recallfile, touch/bashturn, the tests and tools) import: `Repo` stays the frozen dataclass
it was (the generated functions take and answer the plain object `{top, gitdir, id}`, converted
at the crossing), `renames` answers a `dict`, the constants are Python ints and strings.

`find_repo` walks up from a directory for `.git`: a directory (a plain checkout) or a file
`gitdir: <path>` (a linked worktree or a submodule). `relpath` makes a path repo-relative with
`/` separators on every OS, or `None` outside the toplevel. `git` is the one way this package
runs git: an argv list, no shell, `GIT_OPTIONAL_LOCKS=0` so a `git status` never takes
`index.lock` beside the user's own git, `LC_ALL=C`, no terminal prompt, `core.quotepath=off`,
a `GIT_TIMEOUT_MS` bound, at most `GIT_MAX_BUFFER` bytes of output, and `None` for every
failure (no git on PATH included). `git_on_path` answers whether a `git` on PATH can actually
run: a stat walk finds it, then `git --version` runs it once and the answer is kept on disk for
`GIT_PROBE_TTL_S` (a probe that timed out, for `GIT_PROBE_TIMEOUT_TTL_S`). `repo_id` hashes the
toplevel with its drive letter upper-cased, so the two runtimes name one repository the same on
Windows whatever case each one's realpath gives.

Owner rulings 2026-12-04 that moved this module's answers against v0.40.0 (Q1, Q7, Q13-Q15;
docs/python-1.0.0-migration.md): the on-disk letter case (the native realpath) for `find_repo`
and `relpath`, `relpath` NFC-normalised and `None` for a path holding a lone surrogate, a `.git`
file's BOM stripped, a timed-out probe kept a minute, `head_print` reading `HEAD` raw, `git`
bounded to 64 MiB.

`touch-log`, `touch-bound`, `touch-probe-retry`, `touch-refs` and `hooks` compare the two
runtimes.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from bantamkit._generated import repo as _generated

GIT_TIMEOUT_MS = int(_generated.GIT_TIMEOUT_MS)
GIT_PATHEXT_DEFAULT: str = _generated.GIT_PATHEXT_DEFAULT
GIT_PROBE_TTL_S = int(_generated.GIT_PROBE_TTL_S)
GIT_PROBE_TIMEOUT_TTL_S = int(_generated.GIT_PROBE_TIMEOUT_TTL_S)
GIT_PROBE_FILE: str = _generated.GIT_PROBE_FILE
GIT_MAX_BUFFER = int(_generated.GIT_MAX_BUFFER)


@dataclass(frozen=True)
class Repo:
    top: str  # realpath of the toplevel (the on-disk spelling)
    gitdir: str  # the repository's git directory (a worktree's own, for a linked worktree)
    id: str  # repo_id(top)


def _plain(repo: Repo) -> dict[str, str]:
    return {"top": repo.top, "gitdir": repo.gitdir, "id": repo.id}


def repo_id(top: str) -> str:
    """The `<repo-id>`: sha256 of the realpath'd toplevel, drive letter upper-cased, 16 hex."""
    return _generated.repo_id(top)


# J95-4 three-way sweep finding F1, pinned UNRULED in `touch-log` (`lib/g7_j95b.mjs`) and kept
# as the hand-written module answered until the owner rules: a cwd or a path holding a NUL, or a
# cwd this OS cannot encode (a lone surrogate outside surrogateescape's U+DC80-U+DCFF), is no
# repository and outside every one (`os.path.realpath` raised, the hand-written code answered
# None). Node (and the generated module) realpaths the part above it, so it answers the
# repository there, and `relPath` a repo-relative path holding the NUL.


def _unspellable(path: str) -> bool:
    if "\0" in path:
        return True
    try:
        os.fsencode(path)
    except UnicodeEncodeError:
        return True
    return False


def find_repo(cwd: str) -> Repo | None:
    if isinstance(cwd, str) and _unspellable(cwd):
        return None
    found = _generated.find_repo(cwd)
    return None if found is None else Repo(found["top"], found["gitdir"], found["id"])


def relpath(repo: Repo, path: str) -> str | None:
    if isinstance(path, str) and "\0" in path:
        return None
    return _generated.rel_path(_plain(repo), path)


def git(repo: Repo, args: list[str], timeout_ms: int = GIT_TIMEOUT_MS) -> str | None:
    return _generated.git(_plain(repo), list(args), timeout_ms)


def git_on_path(
    path: str | None = None,
    pathext: str | None = None,
    windows: bool | None = None,
    state_dir: str | None = None,
) -> bool:
    """Whether a `git` on PATH can run: found by a stat walk, then run once (#200 B2, #208)."""
    return _generated.git_on_path(path, pathext, windows, state_dir)


def _forget_probes() -> None:
    """Empty this process's two probe caches (the answers and the timed-out keys): tests only."""
    for held in (_generated._GIT_FOUND, _generated._GIT_TIMED_OUT):
        for key in [k for k, _ in held]:
            held.delete(key)


def ls_files(repo: Repo) -> list[str] | None:
    """The tracked files, repo-relative (`git ls-files -z`); `None` when git fails."""
    return _generated.ls_files(_plain(repo))


def renames(repo: Repo) -> dict[str, str] | None:
    """old -> new for every rename in HEAD's history, the newest rename of a path winning."""
    found = _generated.renames(_plain(repo))
    return None if found is None else {old: new for old, new in found}


def head_print(repo: Repo) -> str:
    """sha16 of what moves when HEAD or the index does, read from files, never a subprocess."""
    return _generated.head_print(_plain(repo))
