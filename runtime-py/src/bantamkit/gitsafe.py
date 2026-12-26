"""How this package starts `git` in a folder it did not make.

`git_start(folder)` answers the arguments that stand before the git command and the environment,
or `None` when neither can be made, and then git is not to be run. What the USER configured (the
system and the global file) counts as it always did. What the FOLDER configures cannot name a
program: git answers from its own code and the files alone, and it reaches no other repository,
no pager and no network.

One thing the caller's own arguments must say: `git status` and `git diff` need
`--ignore-submodules=dirty`, since git otherwise starts itself in each submodule under that
submodule's configuration.

`runtime-ts/src/gitsafe.ts` is the port.
"""

from __future__ import annotations

import os
import re
import stat
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager

_ASK_S = 2.0
_ASK_BYTES = 1024 * 1024

# Where the user's own configuration and git's own programs are: the `GIT_*` names that stay.
_KEPT = ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_EXEC_PATH")

# Set over whatever the folder says, as `-c` arguments: a git before 2.31 reads no configuration
# from the environment, and would read these.
_FIXED = [
    part
    for entry in (
        "core.fsmonitor=false",
        "core.hooksPath=/dev/null",
        "core.pager=cat",
        "core.sshCommand=false",
        "credential.helper=",
        "gpg.program=false",
        "gpg.ssh.program=false",
        "gpg.x509.program=false",
        "log.showSignature=false",
        "safe.bareRepository=explicit",
    )
    for part in ("-c", entry)
]

# The key that shows, in git's own answer, that it reads the environment's entries (2.31 on).
_ASKED = "bantamkit.asked"

# Win32 `CREATE_NO_WINDOW`: what Node's `windowsHide: true` sets for a console child.
_CREATE_NO_WINDOW = 0x08000000


def no_window() -> dict[str, int]:
    """The spawn kwargs that keep a git child from flashing a console window (#208 N3).

    platform-checked: `creationflags` is a Windows-only argument, so it is passed only when
    `sys.platform` is win32; on POSIX the kwargs are empty and the spawn is unchanged. Node
    passes `windowsHide: true` to its git spawns, which is this flag on Windows and nothing
    elsewhere.
    """
    if sys.platform == "win32":
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", _CREATE_NO_WINDOW)}
    return {}


def _base_env(folder: str) -> dict[str, str]:
    """This process's environment for a git in `folder`, before the folder's config is read."""
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_") or k in _KEPT}
    env["LC_ALL"] = "C"
    env["GIT_OPTIONAL_LOCKS"] = "0"
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_PAGER"] = "cat"
    # No transport: a clone with objects left out would fetch them in the middle of a question.
    env["GIT_ALLOW_PROTOCOL"] = ""
    env["GIT_NO_LAZY_FETCH"] = "1"
    # A `.git` here that git does not accept is no answer, not the repository above it.
    if os.path.exists(os.path.join(folder, ".git")):
        env["GIT_CEILING_DIRECTORIES"] = os.path.dirname(os.path.abspath(folder))
    return env


def _with_config(env: dict[str, str], entries: list[tuple[str, str]]) -> dict[str, str]:
    """`env` with `entries` as git's highest configuration."""
    out = {**env, "GIT_CONFIG_COUNT": str(len(entries))}
    for n, (key, value) in enumerate(entries):
        out[f"GIT_CONFIG_KEY_{n}"] = key
        out[f"GIT_CONFIG_VALUE_{n}"] = value
    return out


def _small_text(p: str) -> str | None:
    """A small regular file's text, `""` when nothing is there, None when it is anything else."""
    try:
        st = os.stat(p)
        if not stat.S_ISREG(st.st_mode) or st.st_size > _ASK_BYTES:
            return None
        with open(p, "rb") as f:
            return f.read().decode("utf-8", errors="replace")
    except FileNotFoundError:
        return ""
    except (OSError, ValueError):
        return None


def _named(p: str, form: re.Pattern[str]) -> str | None:
    """The path the file `p` names in the form `form`, or None. Bytes that are no UTF-8 are a
    path to git and none here, and U+FFFD is what they are read as: either is None.
    """
    text = _small_text(p) or ""
    named = form.fullmatch(text)
    return None if named is None or "\ufffd" in text else named[1]


def _below(folder: str, named: str) -> str:
    """`named` from `folder`, left as written: `a/..` is the system's to follow."""
    return named if os.path.isabs(named) else f"{folder}/{named}"


# A section or key that names a program under a name of its own, or brings another file in.
_SPEAKS = re.compile(r"filter|include|lfs|textconv|external|\bcommand", re.I | re.A)
_GITDIR = re.compile(r"gitdir: ([^\r\n]+)\r?\n?")
_ONE_LINE = re.compile(r"([^\r\n]+)\r?\n?")


def _plain_config(folder: str) -> bool:
    """Whether the config files of the repository at `folder` are seen, as text, to hold nothing
    of the kind: then git need not be asked, which is a process per question. False when in doubt.
    A section's name is written out in the file; git has no escape for it.
    """
    # `HEAD` beside `.git`: git could take the folder itself for a bare repository, with its own
    # config. A path that holds the list separator is not one ceiling directory.
    if os.pathsep in os.path.abspath(folder) or os.path.lexists(os.path.join(folder, "HEAD")):
        return False
    own = os.path.join(folder, ".git")
    try:
        if not stat.S_ISDIR(os.stat(own).st_mode):
            named = _named(own, _GITDIR)
            if named is None:
                return False
            own = _below(folder, named)
    except (OSError, ValueError):
        return False
    shared = own
    if _small_text(f"{own}/commondir") != "":
        named = _named(f"{own}/commondir", _ONE_LINE)
        if named is None:
            return False
        shared = _below(own, named)
    text = _small_text(f"{shared}/config")
    more = _small_text(f"{own}/config.worktree")
    return bool(text) and more is not None and not _SPEAKS.search(text) and not _SPEAKS.search(more)


_ASK = ["config", "--null", "--show-scope", "--get-regexp"]
_ASK_KEYS = r"^(filter|diff|hook|lfs|bantamkit)\."
_PRINTABLE = re.compile(r"[ -~]+")
_LFS_STARTS = re.compile(r"lfs\.(?:extension|customtransfer|.*standalonetransferagent)", re.I)
_DIFF_PROGRAM = re.compile(r"diff\.external|diff\..*\.command")
_TEXTCONV = re.compile(r"diff\..*\.textconv")


def _folders_own(folder: str, env: dict[str, str]) -> list[tuple[str, str]] | None:
    """What the folder's configuration names by a name of its own, turned off: `(key, value)`
    pairs, or None when git gave no answer.

    A filter of the user's own (Git LFS, as `git lfs install` sets it up) stays, with the user's
    values where the folder has others, unless the folder tells that program what to start
    (`lfs.extension.*`, `lfs.customtransfer.*`): then every filter is off, and a file whose time
    changed and whose content did not is listed as changed.
    """
    try:
        done = subprocess.run(  # noqa: S603 - argv list, no shell
            ["git", *_FIXED, *_ASK, _ASK_KEYS],
            cwd=folder,
            capture_output=True,
            timeout=_ASK_S,
            env=_with_config(env, [(_ASKED, "yes")]),
            **no_window(),
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if done.returncode != 0 or len(done.stdout) > _ASK_BYTES:
        return None
    # scope NUL key [LF value] NUL ...
    fields = done.stdout.decode("utf-8", errors="replace").split("\0")
    asked = every = False
    users: dict[str, str] = {}
    # The folder's own keys. One it does not set is left alone: an empty `process` stops `clean`
    # too. A dict for its order.
    folders: dict[str, None] = {}
    others: list[tuple[str, str]] = []
    for scope, entry in zip(fields[::2], fields[1::2], strict=False):
        key, line, value = entry.partition("\n")
        if key == _ASKED:
            asked = True
            continue
        if scope in ("system", "global"):
            if key.startswith("filter."):
                users[key] = value if line else "true"
            continue
        # A name the environment might carry in other bytes than the file holds is not guessed at.
        if not _PRINTABLE.fullmatch(key):
            return None
        if _LFS_STARTS.match(key):
            every = True
        named = key.rpartition(".")[0]
        if key.startswith("filter."):
            folders[key] = None
        # Nothing that a diff could start in its place says the same: such a diff fails.
        elif _DIFF_PROGRAM.fullmatch(key):
            others.append((key, "false"))
        elif key.startswith("hook."):
            others.append((f"{named}.enabled", "false"))
        elif _TEXTCONV.fullmatch(key):
            others.append((key, "cat"))
    if not asked:
        return None
    if every:
        folders.update(dict.fromkeys(users))
        users = {}
    out: list[tuple[str, str]] = []
    for key in folders:
        required = f"{key.rpartition('.')[0]}.required"
        if key != required:
            out.append((key, users.get(key, "")))
        # a required filter without a program is an error
        out.append((required, users.get(required, "false")))
    return out + others


# What `_folders_own` answered, by folder, inside `one_event`; None outside it: ask each time.
_answers: dict[str, list[tuple[str, str]] | None] | None = None


@contextmanager
def one_event() -> Iterator[None]:
    """One hook event: git is asked once per folder for its configuration, however many git
    commands follow. The answers go with the event. A server runs in no event, so it asks each
    time and never holds an answer that has changed since.
    """
    global _answers
    _answers = {}
    try:
        yield
    finally:
        _answers = None


def git_start(folder: str) -> tuple[list[str], dict[str, str]] | None:
    """`(args, env)` to start a `git` in `folder`; None: do not start it."""
    env = _base_env(folder)
    if _plain_config(folder):
        return _FIXED, env
    if _answers is None:
        own = _folders_own(folder, env)
    else:
        if folder not in _answers:
            _answers[folder] = _folders_own(folder, env)
        own = _answers[folder]
    return None if own is None else (_FIXED, _with_config(env, own))
