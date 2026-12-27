"""The environment a program and a git start with (`runtime-ts/src/gitsafe.ts`, generated), over
real repositories. `runtime-ts/test/gitsafe.test.mjs` mirrors these.
"""

import os
import shutil
import subprocess
import sys

import pytest

from bantamkit._generated import _crabpot_adapters as adapters
from bantamkit._generated import criticvariants, gitsafe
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


def status(repo):
    return touch._generated.work_status(touch._plain(repo))


def ask(folder):
    """Every question the hooks put to git, the files' times moved so that contents are read."""
    for name in ("b.txt", "c.txt"):
        if (folder / name).exists():
            os.utime(folder / name, (1, 1))
    repo = touch.find_repo(str(folder))
    last = touch.git(repo, ["log", "-1", "--format=%s"])
    return touch.ls_files(repo), touch.renames(repo), status(repo), last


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
    "named with =": lambda b: (
        b.attributes("* filter=x=y\n"),
        g(b.repo, "config", "filter.x=y.clean", str(b.program)),
    ),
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


@pytest.fixture
def old_git(bed, monkeypatch):
    """A `git` first on PATH that reads no configuration from the environment, as before 2.31."""
    # platform-checked: the module's skipif leaves Windows out.
    real = shutil.which("git")
    script = bed.folder / "old" / "git"
    script.parent.mkdir()
    script.write_text(
        "#!/bin/sh\n"
        "if [ \"$1\" = --version ]; then echo 'git version 2.30.9'; exit 0; fi\n"
        f"unset GIT_CONFIG_COUNT\nexec '{real}' \"$@\"\n",
        encoding="utf-8",
    )
    script.chmod(0o755)
    monkeypatch.setenv("PATH", f"{script.parent}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.chdir(bed.repo)


@pytest.mark.parametrize("name", ["fsmonitor", "signature"])
def test_a_git_before_2_31_starts_nothing_for_a_setting_of_a_repository(bed, old_git, name):
    SETTINGS[name](bed)
    assert ask(bed.repo) == PLAIN
    assert "\n+60\n" in criticvariants.cv_git_show("HEAD")[0]
    failure = criticvariants.cv_git_show("none")[1]
    said = "Command '['git', 'show', '--end-of-options', 'none']' returned non-zero"
    assert failure.startswith(said)
    assert adapters.wf_changed_files(str(bed.repo), True) == []
    assert adapters.wf_tree_of(str(bed.repo))["clean"] is True
    assert not bed.mark.exists()
    tree = bed.folder / "tree"
    g(bed.repo, "worktree", "add", "-q", "--detach", str(tree))
    bed.mark.unlink(missing_ok=True)
    assert adapters.wf_remove_worktree(str(bed.repo), str(tree)) == ""
    assert not bed.mark.exists()


@pytest.mark.parametrize("name", ["clean", "process", "named with =", "included"])
def test_a_git_before_2_31_gives_no_answer_beside_a_filter(bed, old_git, name):
    SETTINGS[name](bed)
    assert ask(bed.repo) == (None, None, None, None)
    assert criticvariants.cv_git_show("HEAD")[0] is None
    assert adapters.wf_changed_files(str(bed.repo), True) is None
    assert adapters.wf_tree_of(str(bed.repo)) is None
    assert not bed.mark.exists()


def test_a_repository_with_thousands_of_filters_gets_its_answer(bed):
    bed.attributes("* filter=f=2999\n")
    with (bed.repo / ".git" / "config").open("a", encoding="utf-8") as config:
        for i in range(3000):
            config.write(f'[filter "f={i}"]\n\tclean = {bed.program}\n')
    assert ask(bed.repo) == PLAIN
    assert not bed.mark.exists()


def test_a_diff_is_made_by_git_whatever_the_repository_names_for_it(bed, monkeypatch):
    bed.attributes("* diff=d\n")
    g(bed.repo, "config", "diff.d.textconv", str(bed.program))
    monkeypatch.chdir(bed.repo)
    text, failure = criticvariants.cv_git_show("HEAD")
    assert failure is None and "\n+60\n" in text
    g(bed.repo, "config", "diff.external", str(bed.program))
    g(bed.repo, "config", "diff.d.command", str(bed.program))
    start = gitsafe.git_start(str(bed.repo))
    diff = ["git", *start["args"], "diff", "HEAD~1"]
    subprocess.run(diff, env=start["env"], capture_output=True)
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
    bed.mark.unlink(missing_ok=True)
    assert ask(folder) == PLAIN
    assert not bed.mark.exists()


def test_a_hook_of_a_repository_does_not_start(bed):
    # platform-checked: the module's skipif leaves Windows out.
    hooks = bed.repo / ".git" / "hooks"
    hooks.mkdir(exist_ok=True)
    shutil.copy(bed.program, hooks / "reference-transaction")
    g(bed.repo, "config", "hook.h.event", "reference-transaction")
    g(bed.repo, "config", "hook.h.command", str(bed.program))
    bed.mark.unlink(missing_ok=True)
    start = gitsafe.git_start(str(bed.repo))
    update = ["git", *start["args"], "update-ref", "refs/heads/other", "HEAD~1"]
    subprocess.run(update, cwd=bed.repo, env=start["env"], check=True, capture_output=True)
    assert not bed.mark.exists()


def test_the_users_value_of_a_filter_stands_where_the_folder_has_another(bed, monkeypatch):
    own = bed.folder / "global"
    own.write_text('[filter "f"]\n\tclean = cat\n', encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(own))
    g(bed.repo, "config", "filter.f.clean", str(bed.program))
    start = gitsafe.git_start(str(bed.repo))
    show = ["git", *start["args"], "config", "--get", "filter.f.clean"]
    got = subprocess.run(show, cwd=bed.repo, env=start["env"], capture_output=True)
    assert got.stdout == b"cat\n"


def test_git_gets_no_other_repository_no_network_no_pager_and_no_terminal(bed):
    start = gitsafe.git_start(str(bed.repo))
    args = list(start["args"])
    fixed = ("core.pager=cat", "core.sshCommand=false", "credential.helper=")
    for entry in (*fixed, "safe.bareRepository=explicit"):
        assert args[args.index(entry) - 1] == "-c"
    want = {
        "GIT_ALLOW_PROTOCOL": "",
        "GIT_CEILING_DIRECTORIES": str(bed.repo.parent),
        "GIT_NO_LAZY_FETCH": "1",
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_PAGER": "cat",
        "GIT_TERMINAL_PROMPT": "0",
    }
    assert {name: start["env"].get(name) for name in want} == want


def test_of_the_git_variables_only_those_that_name_the_configuration_stay(bed, monkeypatch):
    monkeypatch.setenv("GIT_DIR", "/x")
    monkeypatch.setenv("GIT_SSH_COMMAND", "x")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(bed.folder / "none"))
    env = gitsafe.git_start(str(bed.repo))["env"]
    assert "GIT_DIR" not in env and "GIT_SSH_COMMAND" not in env
    assert env["GIT_CONFIG_GLOBAL"] == str(bed.folder / "none")
    assert gitsafe.git_start("a\0b") is None


def test_git_answers_for_the_git_folder_beside_it_or_not_at_all(bed):
    _filter(bed, ["core.fsmonitor", str(bed.program)], ["filter.f.clean", str(bed.program)])
    inside = bed.repo / "in"
    (inside / ".git").mkdir(parents=True)
    (inside / ".git" / "config").write_text("[core]\n", encoding="utf-8")
    assert ask(inside) == (None, None, None, None)
    assert not bed.mark.exists()


def test_a_filter_name_outside_printable_ascii_gets_no_answer(bed):
    with (bed.repo / ".git" / "config").open("ab") as config:
        config.write(b'[filter "\xff"]\n\tclean = ' + str(bed.program).encode() + b"\n")
    assert gitsafe.git_start(str(bed.repo)) is None
    assert status(touch.find_repo(str(bed.repo))) is None


def test_a_submodule_is_listed_by_its_commit(bed):
    _submodule(bed)
    g(bed.repo / "s", "config", "core.fsmonitor", str(bed.program))
    g(bed.repo, "config", "submodule.s.ignore", "none")
    (bed.repo / "s" / "b.txt").write_text("changed\n", encoding="utf-8")
    repo = touch.find_repo(str(bed.repo))
    assert status(repo) == ""
    assert not bed.mark.exists()
    g(bed.repo / "s", "commit", "-qam", "three")
    assert status(repo) == " M s\0"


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
    g(bed.repo, "config", "--unset", "lfs.extension.e.clean")
    g(bed.repo, "config", "lfs.https://x.standalonetransferagent", "other")
    assert ask(bed.repo) == PLAIN
    assert not bed.mark.exists()


def test_a_path_entry_that_names_a_place_in_the_working_folder_is_not_looked_at(bed, monkeypatch):
    # platform-checked: the module's skipif leaves Windows out.
    other = bed.repo / "git"
    other.write_text(f"#!/bin/sh\necho x >> '{bed.mark}'\n", encoding="utf-8")
    other.chmod(0o755)
    monkeypatch.chdir(bed.repo)
    path = os.environ["PATH"]
    monkeypatch.setenv("PATH", f".::{path}")
    touch._forget_probes()
    assert touch.git_on_path()
    last = touch.git(touch.find_repo(str(bed.repo)), ["log", "-1", "--format=%s"])
    assert last == "two\n"
    assert not bed.mark.exists()
    assert gitsafe.program_env()["PATH"] == gitsafe.search_path(path)


@pytest.mark.parametrize(
    ("given", "kept"),
    [
        (":/a", "/a"),
        ("/a:", "/a"),
        ("/a::b:./c:/d", "/a:/d"),
        (".", None),
        ("", None),
        ("/a", "/a"),
    ],
)
def test_a_program_is_given_the_absolute_entries_of_pythonpath(monkeypatch, given, kept):
    # platform-checked: the module's skipif leaves Windows out.
    monkeypatch.setenv("PYTHONPATH", given)
    assert gitsafe.program_env().get("PYTHONPATH") == kept


def asked(folder):
    """Whether git had to be asked for the folder's configuration (a plain one is read here)."""
    start = gitsafe.git_start(str(folder))
    return start is None or "GIT_CONFIG_COUNT" in start["env"]


def test_git_is_asked_where_the_folder_could_be_taken_for_another_repository(bed):
    assert not asked(bed.repo)
    (bed.repo / "HEAD").write_text("", encoding="utf-8")
    assert asked(bed.repo)
    (bed.repo / "HEAD").unlink()
    bed.repo.rename(bed.folder / "a:b")  # no single ceiling directory
    assert asked(bed.folder / "a:b")


@pytest.mark.parametrize(
    ("named", "plain"), [(b"moved", True), (b"g\xff", False), ("g\ufffd".encode(), False)]
)
def test_a_name_git_reads_as_bytes_is_not_taken_for_the_text_it_decodes_to(bed, named, plain):
    folder = bed.folder / "moved"
    text = named.decode("utf-8", "replace")
    (bed.repo / ".git").rename(folder)
    if text != "moved":
        (bed.folder / text).symlink_to(folder)
    (bed.repo / ".git").write_bytes(b"gitdir: ../" + named + b"\n")
    assert asked(bed.repo) is not plain

    shutil.copytree(folder, bed.folder / "own")
    (bed.folder / "own" / "commondir").write_bytes(b"../" + named + b"\n")
    (bed.repo / ".git").write_bytes(b"gitdir: ../own\n")
    assert asked(bed.repo) is not plain


def test_one_hook_event_asks_for_a_configuration_once_and_nothing_else_keeps_an_answer(bed):
    g(bed.repo, "config", "lfs.repositoryformatversion", "0")

    def count():
        return int(gitsafe.git_start(str(bed.repo))["env"]["GIT_CONFIG_COUNT"])

    def more(name):
        g(bed.repo, "config", f"filter.{name}.clean", str(bed.program))

    first = count()
    more("a")
    second = count()
    assert second > first
    gitsafe.keep_git_answers()
    try:
        assert count() == second
        more("b")
        assert count() == second
    finally:
        gitsafe.drop_git_answers()
    assert count() > second
