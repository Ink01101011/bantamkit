"""How a git starts in a folder this package did not make (`bantamkit/gitsafe.py`), over real
repositories. `runtime-ts/test/gitsafe.test.mjs` mirrors these.
"""

import os
import subprocess
import sys

import pytest

from bantamkit import criticreplay, gitsafe
from bantamkit.touch import repo as touch

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="a marker program is a sh script")

PLAIN = (["b.txt", "c.txt"], {"a.txt": "c.txt"}, "", "two\n")


def g(folder, *args):
    who = ["-c", "user.name=t", "-c", "user.email=t@t"]
    done = subprocess.run(["git", *who, "-C", str(folder), *args], check=True, capture_output=True)
    return done.stdout.decode("utf-8")


@pytest.fixture
def bed(tmp_path):
    """A repository of two commits, the second a rename with a changed line, and a program that
    leaves a mark."""

    class Bed:
        folder = tmp_path
        repo = tmp_path / "repo"
        mark = tmp_path / "ran"
        program = tmp_path / "program"

        def attributes(self, text):
            (self.repo / ".git" / "info" / "attributes").write_text(text, encoding="utf-8")

    b = Bed()
    b.repo.mkdir()
    g(b.repo, "init", "-q")
    lines = "".join(f"{i}\n" for i in range(60))
    (b.repo / "a.txt").write_text(lines, encoding="utf-8")
    (b.repo / "b.txt").write_text("x\n", encoding="utf-8")
    g(b.repo, "add", ".")
    g(b.repo, "commit", "-qm", "one")
    g(b.repo, "mv", "a.txt", "c.txt")
    (b.repo / "c.txt").write_text(lines + "60\n", encoding="utf-8")
    g(b.repo, "commit", "-qam", "two")
    b.program.write_text(f"#!/bin/sh\necho x >> '{b.mark}'\ncat\n", encoding="utf-8")
    b.program.chmod(0o755)
    return b


def ask(folder):
    """Every question the hooks put to git, the files' times moved so that contents are read."""
    for name in ("b.txt", "c.txt"):
        if (folder / name).exists():
            os.utime(folder / name, (1, 1))
    repo = touch.find_repo(str(folder))
    last = touch.git(repo, ["log", "-1", "--format=%s"])
    return touch.ls_files(repo), touch.renames(repo), touch.work_status(repo), last


def _included(b):
    b.attributes("* filter=f\n")
    text = f'[filter "f"]\n\tclean = {b.program}\n[core]\n\tfsmonitor = {b.program}\n'
    (b.repo / ".git" / "more").write_text(text, encoding="utf-8")
    g(b.repo, "config", "include.path", "more")


def _filter(b, *config):
    b.attributes("* filter=f\n")
    for args in config:
        g(b.repo, "config", *args)


def _signed(b):
    tree = g(b.repo, "rev-parse", "HEAD^{tree}").strip()
    parent = g(b.repo, "rev-parse", "HEAD~1").strip()
    who = "t <t@t> 1700000000 +0000"
    text = (
        f"tree {tree}\nparent {parent}\nauthor {who}\ncommitter {who}\n"
        "gpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\ntwo\n"
    )
    (b.repo / ".git" / "signed").write_text(text, encoding="utf-8")
    commit = g(b.repo, "hash-object", "-t", "commit", "-w", ".git/signed").strip()
    g(b.repo, "reset", "-q", "--hard", commit)
    g(b.repo, "config", "log.showSignature", "true")
    g(b.repo, "config", "gpg.program", str(b.program))


SETTINGS = {
    "fsmonitor": lambda b: g(b.repo, "config", "core.fsmonitor", str(b.program)),
    "clean": lambda b: _filter(
        b, ["filter.f.clean", str(b.program)], ["filter.f.required", "true"]
    ),
    "process": lambda b: _filter(b, ["filter.f.process", str(b.program)]),
    "included": _included,
    "work tree": lambda b: _filter(
        b,
        ["extensions.worktreeConfig", "true"],
        ["--worktree", "filter.f.clean", str(b.program)],
    ),
    "signature": _signed,
}


@pytest.mark.parametrize("name", SETTINGS)
def test_a_setting_of_a_repository_starts_nothing_and_changes_no_answer(bed, name):
    SETTINGS[name](bed)
    assert ask(bed.repo) == PLAIN
    assert not bed.mark.exists()


def test_a_diff_is_made_by_git_whatever_the_repository_names_for_it(bed, monkeypatch):
    bed.attributes("* diff=d\n")
    g(bed.repo, "config", "diff.d.textconv", str(bed.program))
    monkeypatch.chdir(bed.repo)
    assert criticreplay._git_show("HEAD", "b.txt") == "x\n"
    before, env = gitsafe.git_start(str(bed.repo))
    show = subprocess.run(["git", *before, "show", "HEAD"], env=env, capture_output=True)
    assert b"\n+60\n" in show.stdout
    g(bed.repo, "config", "diff.external", str(bed.program))
    g(bed.repo, "config", "diff.d.command", str(bed.program))
    before, env = gitsafe.git_start(str(bed.repo))
    subprocess.run(["git", *before, "diff", "HEAD~1"], env=env, capture_output=True)
    assert not bed.mark.exists()


def _submodule(b):
    inner = b.folder / "inner"
    g(b.folder, "clone", "-q", str(b.repo), str(inner))
    g(b.repo, "-c", "protocol.file.allow=always", "submodule", "-q", "add", str(inner), "s")
    g(b.repo, "commit", "-qm", "sub")
    return b.repo / "s"


def _worktree(b):
    g(b.repo, "worktree", "add", "-q", "-b", "w", str(b.folder / "tree"))
    return b.folder / "tree"


@pytest.mark.parametrize("made", [_submodule, _worktree])
def test_a_folder_whose_configuration_is_elsewhere_starts_nothing(bed, made):
    folder = made(bed)
    (bed.folder / "attributes").write_text("* filter=f\n", encoding="utf-8")
    g(folder, "config", "core.attributesFile", str(bed.folder / "attributes"))
    g(folder, "config", "core.fsmonitor", str(bed.program))
    g(folder, "config", "filter.f.clean", str(bed.program))
    assert ask(folder) == PLAIN
    assert not bed.mark.exists()


def test_a_hook_of_a_repository_does_not_start(bed):
    """platform-checked: this file is skipped on win32; the mode makes the hook a program."""
    hooks = bed.repo / ".git" / "hooks"
    hooks.mkdir(exist_ok=True)
    (hooks / "reference-transaction").write_bytes(bed.program.read_bytes())
    (hooks / "reference-transaction").chmod(0o755)
    g(bed.repo, "config", "hook.h.event", "reference-transaction")
    g(bed.repo, "config", "hook.h.command", str(bed.program))
    before, env = gitsafe.git_start(str(bed.repo))
    update = ["git", *before, "update-ref", "refs/heads/other", "HEAD~1"]
    assert subprocess.run(update, cwd=bed.repo, env=env, capture_output=True).returncode == 0
    assert not bed.mark.exists()


def test_a_submodule_is_listed_by_its_commit(bed):
    _submodule(bed)
    g(bed.repo / "s", "config", "core.fsmonitor", str(bed.program))
    g(bed.repo, "config", "submodule.s.ignore", "none")
    (bed.repo / "s" / "b.txt").write_text("changed\n", encoding="utf-8")
    repo = touch.find_repo(str(bed.repo))
    assert touch.work_status(repo) == ""
    assert not bed.mark.exists()
    g(bed.repo / "s", "commit", "-qam", "three")
    assert touch.work_status(repo) == " M s\0"


def test_a_clone_without_file_contents_answers_the_renames_of_equal_files(bed):
    g(bed.repo, "mv", "b.txt", "d.txt")
    g(bed.repo, "commit", "-qm", "three")
    g(bed.repo, "config", "uploadpack.allowFilter", "true")
    how = ["-q", "--filter=blob:none", "--no-checkout"]
    g(bed.folder, "clone", *how, f"file://{bed.repo}", "part")
    part = bed.folder / "part"
    g(part, "config", "remote.origin.uploadpack", str(bed.program))
    assert touch.renames(touch.find_repo(str(part))) == {"b.txt": "d.txt"}
    assert not bed.mark.exists()


def test_a_filter_of_the_users_own_keeps_working(bed, monkeypatch):
    own = bed.folder / "global"
    text = f'[filter "lfs"]\n\tclean = {bed.program}\n\trequired = true\n'
    own.write_text(text, encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(own))
    # a machine with Git LFS for every user has a filter of this name too
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    bed.attributes("* filter=lfs\n")
    g(bed.repo, "config", "lfs.repositoryformatversion", "0")
    assert ask(bed.repo) == PLAIN
    assert bed.mark.exists()
    bed.mark.unlink()
    g(bed.repo, "config", "lfs.extension.e.clean", "other")
    assert ask(bed.repo) == PLAIN
    assert not bed.mark.exists()


def test_the_users_values_stand_where_the_folder_has_others(bed, monkeypatch):
    own = bed.folder / "global"
    own.write_text('[filter "f"]\n\tclean = cat\n', encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(own))
    _filter(bed, ["filter.f.clean", str(bed.program)])
    before, env = gitsafe.git_start(str(bed.repo))
    show = ["git", *before, "config", "--get", "filter.f.clean"]
    assert subprocess.run(show, cwd=bed.repo, env=env, capture_output=True).stdout == b"cat\n"


def test_git_answers_for_the_git_folder_beside_it_or_not_at_all(bed):
    _filter(bed, ["core.fsmonitor", str(bed.program)], ["filter.f.clean", str(bed.program)])
    inside = bed.repo / "in"
    (inside / ".git").mkdir(parents=True)
    (inside / ".git" / "config").write_text("[core]\n", encoding="utf-8")
    assert ask(inside) == (None, None, None, None)
    assert not bed.mark.exists()


def test_a_filter_name_outside_printable_ascii_gets_no_answer(bed):
    with (bed.repo / ".git" / "config").open("ab") as f:
        f.write(b'[filter "\xff"]\n\tclean = ' + str(bed.program).encode() + b"\n")
    assert gitsafe.git_start(str(bed.repo)) is None
    assert touch.work_status(touch.find_repo(str(bed.repo))) is None


def test_of_the_git_variables_only_those_that_name_the_users_configuration_stay(bed, monkeypatch):
    monkeypatch.setenv("GIT_DIR", "/x")
    monkeypatch.setenv("GIT_SSH_COMMAND", "x")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(bed.folder / "none"))
    _, env = gitsafe.git_start(str(bed.repo))
    assert "GIT_DIR" not in env and "GIT_SSH_COMMAND" not in env
    assert env["GIT_CONFIG_GLOBAL"] == str(bed.folder / "none")
    assert gitsafe.git_start("a\0b") is None


def test_the_fixed_settings_are_arguments_which_every_git_reads(bed):
    before, _ = gitsafe.git_start(str(bed.repo))
    assert before[::2] == ["-c"] * 10
    assert before[1::2] == [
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
    ]


def test_git_reaches_no_other_repository_and_no_terminal(bed):
    _, env = gitsafe.git_start(str(bed.repo))
    want = {
        "GIT_ALLOW_PROTOCOL": "",
        "GIT_CEILING_DIRECTORIES": str(bed.repo.parent),
        "GIT_NO_LAZY_FETCH": "1",
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_PAGER": "cat",
        "GIT_TERMINAL_PROMPT": "0",
    }
    assert {k: env.get(k) for k in want} == want


@pytest.mark.parametrize(
    "text",
    [
        '[filter "f"]\n\tx = y\n',
        "[include]\n\tpath = none\n",
        "[lfs]\n\tx = y\n",
        '[diff "d"]\n\ttextconv = y\n',
        "[diff]\n\texternal = y\n",
        '[hook "h"]\n\tcommand = y\n',
        '[FILTER "f"]\n\tx = y\n',
    ],
)
def test_git_is_asked_when_the_text_of_the_configuration_is_not_plain(bed, text):
    _, env = gitsafe.git_start(str(bed.repo))
    assert "GIT_CONFIG_COUNT" not in env
    with (bed.repo / ".git" / "config").open("a", encoding="utf-8") as f:
        f.write(text)
    _, env = gitsafe.git_start(str(bed.repo))
    assert "GIT_CONFIG_COUNT" in env


def test_git_is_asked_when_the_folder_could_be_taken_for_another_repository(bed):
    (bed.repo / "HEAD").write_text("", encoding="utf-8")
    assert "GIT_CONFIG_COUNT" in gitsafe.git_start(str(bed.repo))[1]
    (bed.repo / "HEAD").unlink()
    bed.repo.rename(bed.folder / "a:b")
    assert "GIT_CONFIG_COUNT" in gitsafe.git_start(str(bed.folder / "a:b"))[1]


def test_a_git_that_does_not_read_the_settings_it_is_given_is_not_used(bed, monkeypatch):
    """platform-checked: this file is skipped on win32; the mode makes `git` a program."""
    _filter(bed, ["filter.f.clean", str(bed.program)])
    old = bed.folder / "bin" / "git"
    old.parent.mkdir()
    old.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    old.chmod(0o755)
    monkeypatch.setenv("PATH", f"{old.parent}:/usr/bin:/bin")
    assert gitsafe.git_start(str(bed.repo)) is None


@pytest.mark.parametrize("name", ["gitdir", "commondir"])
@pytest.mark.parametrize("raw", [b"g\xff", "g\ufffd".encode()])
def test_a_repository_named_in_bytes_that_are_no_text_is_not_taken_as_plain(bed, name, raw):
    """Git reads the bytes; the folder they would be read as here is another one."""
    (bed.repo / ".git").rename(bed.repo / "g\ufffd")
    if name == "gitdir":
        (bed.repo / ".git").write_bytes(b"gitdir: " + raw + b"\n")
    else:
        (bed.repo / ".git").mkdir()
        (bed.repo / ".git" / "commondir").write_bytes(b"../" + raw + b"\n")
    assert gitsafe._plain_config(str(bed.repo)) is False


def test_one_event_asks_once_per_folder_and_the_next_question_after_it_asks_again(
    bed, monkeypatch
):
    asked = []
    real = gitsafe._folders_own
    monkeypatch.setattr(
        gitsafe, "_folders_own", lambda f, env: asked.append(f) or real(f, env)
    )
    g(bed.repo, "config", "lfs.x", "y")
    with gitsafe.one_event():
        first = [gitsafe.git_start(str(bed.repo)) for _ in range(3)]
        gitsafe.git_start(str(bed.folder))
    assert first[0] == first[1] == first[2]
    assert asked == [str(bed.repo), str(bed.folder)]
    # what a server does: no event, and a setting made since is seen
    g(bed.repo, "config", "filter.f.clean", str(bed.program))
    _, env = gitsafe.git_start(str(bed.repo))
    assert "filter.f.clean" in env.values()
    with gitsafe.one_event():
        assert "filter.f.clean" in gitsafe.git_start(str(bed.repo))[1].values()
    assert gitsafe._answers is None
