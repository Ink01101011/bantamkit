"""J105-BA10A (#375): `runtime-ts/src/workflow/host.ts` and its Python bodies give the same answers.

Each test asks Node's function and Python's about the same real files, links, repositories and
processes, and compares. The code deletes files: every test works in a temp folder of its own.

The Python half is read from `tools/crabpot-bantamkit/adapters.py`, the hand-written file;
`test_crabpot_fresh.py` holds the generated copy to it. The Linux branches also run elsewhere, on a
made-up `/proc`. What libuv and CPython do on Windows is compared by no test here.
"""

import itertools
import json
import os
import shutil
import subprocess
import sys
import time
import tomllib
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
HOST_FOLDER = HERE.parent.parent / "tools" / "crabpot-bantamkit"
NODE = shutil.which("node")
POSIX = os.name == "posix"
MAC = sys.platform == "darwin"
posix_only = pytest.mark.skipif(not POSIX, reason="POSIX files and links")


def _load():
    source = (HOST_FOLDER / "adapters.py").read_text(encoding="utf-8")
    module = types.ModuleType("bantamkit._generated._workflow_host_adapters")
    module.__package__ = "bantamkit._generated"
    path = str(HOST_FOLDER / "adapters.py")
    exec(compile(source.replace("__RUNTIME__", "crabpot_runtime"), path, "exec"), module.__dict__)
    return module


A = _load()
ROWS = {
    row["name"]: row["py_name"]
    for row in tomllib.loads((HOST_FOLDER / "crabpot.toml").read_text(encoding="utf-8"))["adapter"]
    if row.get("module") == "runtime-ts/src/workflow/host.ts"
}


class Node:
    """The partner process; `ask` answers `(value, commands)`."""

    def __init__(self, **setup):
        self.process = subprocess.Popen(
            [NODE, str(HERE / "workflow_host_node.mjs"), json.dumps(setup)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
        )
        first = self.process.stdout.readline()
        if not first:
            said = self.process.communicate()[1]
            if "ERR_UNKNOWN_FILE_EXTENSION" in said:
                pytest.skip("this node does not read TypeScript (22.18 or later does)")
            pytest.fail(said)
        self.names = json.loads(first)["ready"]

    def ask(self, fn, *args, **more):
        self.process.stdin.write(json.dumps({"fn": fn, "args": args, **more}) + "\n")
        self.process.stdin.flush()
        return json.loads(self.process.stdout.readline())

    def close(self):
        self.process.communicate()


def _node(**setup):
    if NODE is None:
        pytest.skip("needs node")
    partner = Node(**setup)
    yield partner
    partner.close()


@pytest.fixture(scope="module")
def node():
    yield from _node()


def py(fn, *args):
    return getattr(A, ROWS[fn])(*args)


@pytest.fixture
def both(node):
    """Asks both halves, holds them equal, and answers what they said."""

    def ask(fn, *args):
        theirs = node.ask(fn, *args)
        assert "threw" not in theirs, theirs
        mine = py(fn, *args)
        assert (type(mine), mine) == (type(theirs["value"]), theirs["value"]), (fn, args)
        return mine

    return ask


def git(cwd, *args):
    who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"]
    more = ["-c", "protocol.file.allow=always", "-c", "core.autocrlf=false"]
    done = subprocess.run(
        ["git", "-C", str(cwd), *who, *more, *args], capture_output=True, encoding="utf-8"
    )
    assert done.returncode == 0, done.stderr
    return done.stdout.strip()


def put(path, text="x"):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


@pytest.fixture
def top(tmp_path):
    """The temp folder by its real name, with `/`."""
    return os.path.realpath(tmp_path).replace("\\", "/")


def repository(top, name="repo"):
    repo = f"{top}/{name}"
    put(f"{repo}/kept.txt")
    git(top, "init", "-q", "-b", "main", repo)
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "one")
    return repo


def commit(folder, name, text="x"):
    put(f"{folder}/{name}", text)
    git(folder, "add", ".")
    git(folder, "commit", "-q", "-m", name)


def test_every_function_has_a_row_and_a_body(node):
    assert node.names == sorted(ROWS)
    assert all(callable(getattr(A, name)) for name in ROWS.values())


# ------------------------------------------------------------------------------ files and links


def test_files_and_folders(both, top):
    put(f"{top}/a/b/f", "12345")
    put(f"{top}/a/งาน/é", "123")
    put(f"{top}/f")
    for p, kind in {
        f"{top}/a": "folder",
        f"{top}/a/b/f": "file",
        f"{top}/none": "missing",
        f"{top}/f/below": "missing",
        f"{top}/a/../f": "file",
        f"{top}/a/งาน": "folder",
        "": "missing",
        f"{top}/nul\0": None,
        f"{top}/{'n' * 300}": None if POSIX else "missing",
    }.items():
        assert both("pathKind", p) == kind
        both("realPath", p)
        both("mountIn", p)
        both("lookInto", p)
        if POSIX:
            both("fileId", p)
            both("deviceOf", p)
    assert both("lookInto", f"{top}/a")["bytes"] == 8
    assert both("lookInto", f"{top}/f")["bytes"] == 1


@posix_only
def test_links(both, top):
    put(f"{top}/real/x/f")
    for name, to in {"link": "real", "gone": "no-such", "loop": "loop", "up": "../"}.items():
        os.symlink(to, f"{top}/{name}")
    os.symlink(f"{top}/real/x/f", f"{top}/real/to-file")
    os.mkfifo(f"{top}/real/pipe")
    for p in ("link", "link/", "link/x", "gone", "gone/x", "loop", "loop/x", "up", "real/to-file"):
        for fn in ("pathKind", "fileId", "deviceOf", "realPath", "lookInto"):
            both(fn, f"{top}/{p}")
    assert both("pathKind", f"{top}/loop/x") is None
    assert both("realPath", f"{top}/link/x") == f"{top}/real/x"
    assert both("fileId", f"{top}/link") == both("fileId", f"{top}/real")
    assert both("lookInto", f"{top}/real")["bytes"] == 1 + len(f"{top}/real/x/f")


def test_a_second_spelling_of_a_name(both, top):
    put(f"{top}/Folder/Sub/é")
    same = os.path.exists(f"{top}/folder")  # the disk folds the case
    want = f"{top}/Folder/Sub" if same else None
    assert both("realPath", f"{top}/folder/SUB") == want
    both("realPath", f"{top}/folder/sub/e\u0301")
    both("realPath", f"{top}/folder/sub/É")
    if MAC and os.path.exists(f"/System/Volumes/Data{top}"):
        assert both("realPath", f"/System/Volumes/Data{top}/folder") == f"{top}/Folder"
        assert both("realPath", "/System/Volumes/Data") == "/System/Volumes/Data"


@pytest.mark.skipif(not MAC, reason="os.path.realpath keeps the case on macOS only")
def test_without_ctypes_the_name_cannot_be_told(top, monkeypatch):
    monkeypatch.setattr(A, "_libc_realpath", lambda: None)
    assert py("realPath", top) is None


@pytest.mark.skipif(not POSIX or os.geteuid() == 0, reason="needs a folder this user cannot read")
def test_what_cannot_be_read(both, top):
    put(f"{top}/a/shut/f")
    os.chmod(f"{top}/a/shut", 0)
    try:
        assert both("lookInto", f"{top}/a") is None
        assert both("pathKind", f"{top}/a/shut/f") is None
        assert both("fileId", f"{top}/a/shut/f") is None
        assert both("realPath", f"{top}/a/shut/f") is None
        assert both("freeDisk", f"{top}/a/shut/f") is None
    finally:
        os.chmod(f"{top}/a/shut", 0o700)


def test_what_a_folder_holds(both, top):
    put(f"{top}/a/.WorkFlow/jobs/j.json")
    put(f"{top}/a/z/.shiftwork/c")
    put(f"{top}/a/sub/.git", "gitdir: x")
    repo = repository(f"{top}/a", "inner")
    git(f"{top}/a", "clone", "-q", "--bare", repo, f"{top}/a/bare")
    put(f"{repo}/.git/.workflow/not-counted")
    put(f"{top}/b/c/.Workflow-Jobs/x")
    put(f"{top}/b/.bantamkit/memory/f")
    put(f"{top}/b/d/.Bantamkit/f")
    memories = both("lookInto", f"{top}/b")["memories"]
    assert sorted(memories) == [f"{top}/b/.bantamkit", f"{top}/b/d/.Bantamkit"]
    assert both("lookInto", f"{top}/b")["state"] == f"{top}/b/c/.Workflow-Jobs"
    # one name before and one after U+E000: UTF-16 order is not code point order
    put(f"{top}/a/\U0001f600/.git", "gitdir: x")
    put(f"{top}/a/\ue000/.git", "gitdir: x")
    found = both("lookInto", f"{top}/a")
    assert found["state"] == f"{top}/a/.WorkFlow"
    assert sorted(found["repos"]) == [f"{top}/a/bare", repo]
    assert found["worktrees"] == [f"{top}/a/\ue000", f"{top}/a/\U0001f600", f"{top}/a/sub"]


@pytest.mark.skipif(not MAC, reason="a user can mount a disk image on macOS only")
def test_a_mount(both, top):
    os.makedirs(f"{top}/a/m")
    image, at = f"{top}/disk.dmg", f"{top}/a/m"
    made = ["hdiutil", "create", "-quiet", "-size", "2m", "-fs", "HFS+", "-volname", "bk", image]
    attach = ["hdiutil", "attach", "-quiet", "-nobrowse", "-mountpoint", at, image]
    if any(subprocess.run(c, capture_output=True).returncode for c in (made, attach)):
        pytest.skip("hdiutil made no disk")
    try:
        put(f"{at}/inside", "not counted")
        assert both("lookInto", f"{top}/a") == {
            "bytes": 0, "state": "", "memories": [], "worktrees": [], "repos": [], "mount": at,
        }  # fmt: skip
        assert both("deviceOf", at) != both("deviceOf", f"{top}/a")
        assert both("rename", at, f"{top}/moved") in ("busy", None)
        assert both("removeTree", at) is False
    finally:
        subprocess.run(["hdiutil", "detach", "-quiet", "-force", at], check=True)


# --------------------------------------------------------------------------------- the machine


def test_the_disk_and_the_memory(node, both, top):
    for p in (top, f"{top}/not/yet"):
        theirs, mine = node.ask("freeDisk", p)["value"], py("freeDisk", p)
        assert abs(theirs - mine) < 2**30 and mine > 0
    put(f"{top}/f")
    if POSIX:
        assert both("freeDisk", f"{top}/f/below") is None
    both("freeDisk", f"{top}/nul\0")
    total = both("totalMemory")
    for free in (node.ask("freeMemory")["value"], py("freeMemory")):
        assert 0 < free <= total
    if POSIX:
        assert 0 <= py("idleCpu") <= 100
    else:
        assert both("idleCpu") is None


@posix_only
def test_the_idle_cpu(node, monkeypatch):
    monkeypatch.setenv("PYTHON_CPU_COUNT", "1")
    for cpus in (0, 1, 3, 10):
        for load in (0, 0.07, 0.29, 0.57, 1, 2.9999, 3, 9.93, 500):
            with monkeypatch.context() as m:
                m.setattr(A._os, "sysconf", lambda _, n=cpus: n)
                m.setattr(A._os, "getloadavg", lambda x=load: (x, 0, 0))
                mine = py("idleCpu")
            assert mine == node.ask("idleCpu", load=[cpus, load])["value"], (cpus, load)


# ---------------------------------------------------------------- the commands, with made answers


@pytest.fixture
def scripted(monkeypatch):
    """Both halves with the same made-up answers to their commands: the same answer in the end, and
    the same commands with the same limits and the same `GIT_*` environment."""
    monkeypatch.setenv("GIT_DIR", "/elsewhere")

    def ask(node, script, fn, *args):
        log, left = [], list(script)

        def spawn(argv, _cwd, env, timeout, cap):
            seen = sorted(k for k in env if k.startswith("GIT_") or k == "LC_ALL")
            log.append([argv, timeout, cap, [f"{k}={env[k]}" for k in seen]])
            answer = left.pop(0) if left else None
            if answer is None:
                return {"status": None, "error": OSError(), "stdout": None}
            out = answer[1].replace("{self}", str(os.getpid())).encode()
            return {
                "status": answer[0],
                "error": A._JS_UNDEFINED,
                "stdout": out,
                "stderr": answer[2].encode(),
            }

        theirs = node.ask(fn, *args, script=script, git={"GIT_DIR": "/elsewhere"})
        with monkeypatch.context() as m:
            m.setattr(A, "_spawn_capped", spawn)
            mine = py(fn, *args)
        assert {"value": mine, "log": log} == theirs, (fn, script)
        return mine

    return ask


NO_REPO = "fatal: not a git repository (or any of the parent directories): .git\n"
SAID = [
    None,
    [0, "", ""],
    [0, "abc\n", ""],
    [0, "/\r\n", ""],
    [1, "", "\ufeff\x1f error: one\ntwo\n"],
    [128, "", NO_REPO],
]


@pytest.fixture(scope="module")
def plain(tmp_path_factory):
    """Two folders with a configuration that `gitStart` reads without asking git."""
    base = os.path.realpath(tmp_path_factory.mktemp("plain")).replace("\\", "/")
    for name in ("r", "w"):
        put(f"{base}/{name}/.git/config", "[core]\n\tbare = false\n")
    return base


@pytest.mark.parametrize(
    ("fn", "args", "most"),
    [
        ("isMerged", ["/r", "/w", "refs/heads/x"], 4),
        ("gitPlace", ["/r"], 2),
        ("hasOwnCommits", ["/r"], 1),
        ("removeWorktree", ["/r", "/w"], 1),
        ("treeOf", ["/r"], 4),
        ("trackedIn", ["/r/a"], 1),
        ("ignoredIn", ["/r", "/r/a"], 1),
        ("changedFiles", ["/r", True], 3),
        ("changedFiles", ["/r/none", False], 3),
    ],
)
def test_every_way_git_may_answer(node, scripted, plain, fn, args, most):
    args = [f"{plain}{a}" if str(a).startswith("/") else a for a in args]
    scripts = itertools.product(SAID, repeat=most)
    seen = {json.dumps(scripted(node, list(s), fn, *args)) for s in scripts}
    assert len(seen) > 1


def test_every_way_the_merge_may_answer(node, scripted, plain):
    before = [[0, "abc\n", ""], [1, "", ""], [0, "refs/heads/w\n", ""]]
    seen = set()
    for rest in itertools.product(SAID, repeat=4):
        seen.add(scripted(node, [*before, *rest], "isMerged", f"{plain}/r", f"{plain}/w", "HEAD"))
    assert seen == {True, False, None}


def test_the_records_of_git_status(node, scripted, plain):
    repo, none = f"{plain}/r", [0, "", ""]
    paths = [" M a", "?? .workflow/", "?? sub/.workflow/j", "?? x/.workflow/", "A  .workflow/t"]
    out = [f"{p}\0" for p in paths]
    prefixes = [None, [1, "", ""], [0, "\n", ""], [0, "sub/\n", ""], [0, "n\n\n", ""]]
    for size in range(len(out) + 1):
        for records in itertools.combinations(out, size):
            status = [0, "".join(records), ""]
            scripted(node, [status, none], "changedFiles", repo, True)
            for prefix in prefixes:
                scripted(node, [[0, "abc\n", ""], status, prefix, none], "treeOf", repo)
    spaces = [[0, "abc\n", ""], [0, "??  sub/.workflow/\0", ""], [0, " sub/\n", ""], none]
    assert scripted(node, spaces, "treeOf", repo) == {"tree": "abc", "clean": True}
    bare = [128, "", "fatal: this operation must be run in a work tree\n"]
    assert scripted(node, [bare], "changedFiles", repo, True) == []


def test_a_git_folder_that_git_takes_for_none(both, top):
    """The files belong to the repository above, which is not asked: it cannot be told."""
    repo = repository(top)
    commit(repo, "in/f")
    put(f"{repo}/in/f", "changed")
    os.makedirs(f"{repo}/in/.git")
    assert both("changedFiles", f"{repo}/in", False) is None
    assert both("gitPlace", f"{repo}/in") is None
    assert both("trackedIn", f"{repo}/in/f") is None


def test_the_submodules_are_asked_one_by_one(both, top):
    inner, middle, repo = (repository(top, n) for n in ("inner", "middle", "repo"))
    git(middle, "submodule", "--quiet", "add", inner, "deep")
    git(middle, "commit", "-q", "-m", "deep")
    git(repo, "submodule", "--quiet", "add", middle, "a/mid")
    git(repo, "submodule", "--quiet", "add", inner, "off")
    git(repo, "commit", "-q", "-m", "mid")
    git(repo, "submodule", "--quiet", "deinit", "-f", "off")
    git(repo, "submodule", "--quiet", "update", "--init", "--recursive", "a/mid")
    git(repo, "config", "submodule.a/mid.ignore", "all")
    deep = f"{repo}/a/mid/deep"

    def all_of(p=repo):
        clean = both("treeOf", p)["clean"]
        return clean, both("changedFiles", p, True), both("changedFiles", p, False)

    mid = ["a/mid"]
    assert all_of() == (True, [], [])
    put(f"{deep}/new")
    assert all_of() == (False, mid, [])
    os.remove(f"{deep}/new")
    put(f"{deep}/kept.txt", "changed")
    assert all_of() == (False, mid, mid)
    # the tree is the whole repository's, the files those of the path
    assert all_of(f"{repo}/a") == (False, mid, mid)
    assert both("changedFiles", f"{repo}/off", True) == []
    git(deep, "commit", "-q", "-a", "-m", "more")
    assert all_of() == (False, mid, mid)
    git(f"{repo}/a/mid", "commit", "-q", "-a", "-m", "more")
    assert all_of() == (False, mid, mid)
    now = git(f"{repo}/a/mid", "rev-parse", "HEAD")
    git(repo, "update-index", "--cacheinfo", f"160000,{now},a/mid")
    git(repo, "commit", "-q", "-m", "mid")
    assert all_of() == (True, [], [])
    put(f"{repo}/a/mid/.git", "gitdir: /no/such/place")
    assert both("treeOf", repo) is None
    assert both("changedFiles", repo, True) is None


def test_a_filter_of_the_user_keeps_the_users_values(node, top, monkeypatch):
    home = f"{top}/home"
    put(f"{home}/.gitconfig", '[filter "up"]\n\tclean = tr a-z A-Z\n\trequired\n')
    monkeypatch.setenv("HOME", home)
    partner = Node()
    repo = repository(top)
    put(f"{repo}/.gitattributes", "*.u filter=up\n")
    commit(repo, "a.u", "text")
    git(repo, "config", "filter.up.clean", "false")
    later = os.stat(f"{repo}/a.u").st_mtime + 5
    os.utime(f"{repo}/a.u", (later, later))
    assert py("changedFiles", repo, True) == partner.ask("changedFiles", repo, True)["value"] == []
    partner.close()


def test_git_enters_no_bare_repository_by_itself(both, top):
    repo = repository(top)
    git(repo, "init", "-q", "--bare", "docs/e")
    git(f"{repo}/docs/e", "config", "core.bare", "false")
    git(f"{repo}/docs/e", "config", "core.worktree", repo)
    assert both("treeOf", f"{repo}/docs/e") is None
    assert both("changedFiles", f"{repo}/docs/e", True) == []


@posix_only
def test_no_program_of_the_repositorys_config_starts(node, top, monkeypatch):
    """Every setting that names a program, in a repository, its submodule and its worktree."""
    home = f"{top}/home"
    put(f"{home}/.gitconfig", '[filter "mine"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n')
    monkeypatch.setenv("HOME", home)
    partner = Node()  # with that home folder

    def both(fn, *args):
        mine = py(fn, *args)
        assert mine == partner.ask(fn, *args)["value"], (fn, args)
        return mine

    ran = f"{top}/ran"
    repo, inner = repository(top), repository(top, "inner")
    git(repo, "submodule", "--quiet", "add", f"{top}/inner", "sub")
    put(f"{repo}/own.txt", "text")
    put(f"{repo}/.gitattributes", "own.txt filter=mine\n*.x filter=bad\n")
    put(f"{repo}/f.x")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "two")
    work = f"{top}/work"
    git(repo, "worktree", "add", "-q", "-b", "side", work)
    commit(work, "g.x")
    git(f"{repo}/sub", "config", "user.name", "t")
    put(f"{repo}/.git/modules/sub/info/attributes", "* filter=inner\n")
    put(f"{repo}/.git/info/attributes", "*.x filter=bad\nkept.txt filter=side\n")
    git(repo, "config", "extensions.worktreeConfig", "true")
    git(work, "config", "--worktree", "filter.side.clean", f"echo side >> {ran}; cat")
    for at, name in ((repo, "bad"), (f"{repo}/sub", "inner")):
        for word in ("clean", "smudge", "process"):
            git(at, "config", f"filter.{name}.{word}", f"echo {word} >> {ran}; cat")
        git(at, "config", f"filter.{name}.required", "true")
        for key in ("core.fsmonitor", "gpg.program", "diff.external", "core.sshCommand"):
            git(at, "config", key, f"echo {key} >> {ran}; false")
        git(at, "config", "log.showSignature", "true")
        git(at, "config", "merge.renormalize", "true")
        # the names git gives its own merge, and the one that has no driver
        for name in ("text", "union", "bantamkit-none"):
            git(at, "config", f"merge.{name}.driver", f"echo merge >> {ran}")
        for event in ("post-index-change", "reference-transaction", "post-checkout"):
            git(at, "config", f"hook.h-{event}.event", event)
            git(at, "config", f"hook.h-{event}.command", f"echo hook-{event} >> {ran}")
        hooks = f"{at if at == repo else inner}/.git/hooks"
        for hook in ("post-index-change", "reference-transaction", "post-checkout"):
            put(f"{hooks}/{hook}", f"#!/bin/sh\necho {hook} >> {ran}\n")
            os.chmod(f"{hooks}/{hook}", 0o755)
    if os.path.exists(ran):
        os.remove(ran)
    # another time stamp, the same bytes: git has to read the files
    later = os.stat(f"{repo}/f.x").st_mtime + 5
    here = [f"{repo}/{n}" for n in ("f.x", "own.txt", "sub/kept.txt")]
    for p in (*here, f"{work}/g.x", f"{work}/kept.txt"):
        os.utime(p, (later, later))
    assert both("treeOf", repo)["clean"] is True
    assert both("changedFiles", repo, True) == []
    assert both("changedFiles", work, False) == []
    assert both("isMerged", repo, work, "HEAD") is False
    assert both("hasOwnCommits", repo) is True
    assert both("trackedIn", f"{repo}/f.x") == "f.x"
    assert both("gitPlace", work)["top"] == work
    put(f"{repo}/own.txt", "other")
    put(f"{repo}/sub/kept.txt", "new")
    assert both("changedFiles", repo, True) == ["own.txt", "sub"]
    put(f"{work}/new")
    assert "untracked files" in both("removeWorktree", repo, work)
    os.remove(f"{work}/new")
    assert py("removeWorktree", repo, work) == ""
    partner.close()
    assert not os.path.exists(ran), Path(ran).read_text(encoding="utf-8")


VM = "Mach (page size of 16384 bytes)\nPages free:   10.\nPages active: 7.\nPages inactive: 20.\n"


@pytest.mark.skipif(not MAC, reason="vm_stat and lsof are asked on macOS")
def test_what_vm_stat_and_lsof_say(node, scripted, top):
    whole = f"{VM}Pages purgeable:  3.\n"
    assert scripted(node, [[0, whole, ""]], "freeMemory") == 33 * 16384
    for answer in (None, [0, VM, ""], [1, whole, ""], [0, whole.replace("page size", ""), ""]):
        assert scripted(node, [answer], "freeMemory") is None
    held = "p7\nfcwd\nn/a/b\np5\nn/a/b/c\nn/a/bc\np9\nn/a/bc\np7\nn/a/b/d\np11\nn/a/\\xc3\\xa9/x\n"
    held = held.replace("n/", f"n{top}/")
    a = f"{top}/a"
    os.makedirs(f"{a}/b")
    os.makedirs(f"{a}/é")
    assert scripted(node, [[1, f"p{{self}}\nn/\n{held}", ""]], "usersOf", f"{a}/b") == [5, 7]
    assert scripted(node, [[0, f"{held}p{{self}}\n", ""]], "usersOf", f"{a}/é") == [11]
    assert scripted(node, [[0, "p{self}\n", ""]], "usersOf", f"{a}/b") == []
    for answer in (None, [0, held, ""], [1, "", ""]):
        assert scripted(node, [answer], "usersOf", f"{a}/b") is None


@posix_only
def test_a_command_that_does_not_end_is_stopped(top, monkeypatch):
    put(f"{top}/bin/git", "#!/bin/sh\nexec sleep 60\n")
    os.chmod(f"{top}/bin/git", 0o755)
    monkeypatch.setenv("PATH", f"{top}/bin", prepend=os.pathsep)
    monkeypatch.setattr(A, "_WF_COMMAND_MS", 200)
    assert py("changedFiles", top, True) is None


def test_without_git_nothing_can_be_told(top, monkeypatch):
    monkeypatch.setenv("PATH", top)
    if not POSIX and shutil.which("git"):
        pytest.skip("Windows finds git without PATH")
    for fn in ("treeOf", "gitPlace", "hasOwnCommits"):
        assert py(fn, top) is None
    assert py("changedFiles", top, True) is None
    assert py("isMerged", top, top, "HEAD") is None
    assert py("removeWorktree", top, top) == "git did not run, or took too long"


# ------------------------------------------------------------------------------ Linux's branches


def test_linux_on_a_made_up_proc(top, monkeypatch):
    if not POSIX:
        pytest.skip("the made-up /proc is made of links")
    proc = f"{top}/proc"
    mounts = [
        "36 35 98:0 / / rw - ext4 /dev/root rw",
        r"37 36 98:0 /x /w/a\040b/m rw - ext4 /dev/root rw",
        r"38 36 98:0 /x /w/t\134\011 rw - ext4 /dev/root rw",
        "39 36 98:0 /x /w/งาน rw - ext4 /dev/root rw",
        "short line",
    ]
    put(f"{proc}/self/mountinfo", "\n".join(mounts) + "\n")
    put(f"{proc}/meminfo", "MemTotal:  2000 kB\nMemFree: 1 kB\nMemAvailable:    1234 kB\n")
    os.symlink("/", f"{proc}/self/cwd")
    w = f"{top}/w"
    odd = f"{w}/l\n\\\té (deleted)"
    for folder in (f"{w}/a", f"{w}/none", odd):
        os.makedirs(folder)
    put(f"{w}/a/f")
    links = {
        "10/cwd": f"{w}/a", "11/exe": f"{w}/a/bin/x", "12/root": f"{w}/a", "13/fd/4": f"{w}/a/f",
        "14/cwd": f"{w}/ab", "14/fd/0": "pipe:[7]", "9/fd/1": f"{w}/a/f (deleted)",
        "x1/cwd": f"{w}/a", "20/cwd": f"{odd}/x", "21/fd/3": odd, "22/cwd": f"{w}/l",
    }  # fmt: skip
    for name, to in links.items():
        os.makedirs(os.path.dirname(f"{proc}/{name}"), exist_ok=True)
        os.symlink(to, f"{proc}/{name}")
    heap = "7f-80 rw-p 0 00:00 0 [heap]\n"
    put(f"{proc}/100/maps", f"7f-80 r-xp 0 08:01 5    {w}/a/lib so.so\n{heap}")
    in_maps = odd.replace("\n", "\\012")
    put(f"{proc}/101/maps", f"{heap}7f-80 r-xp 0 08:01 5    {in_maps}/lib.so (deleted)\n")
    monkeypatch.setattr(A, "_WF_PROC", proc)
    monkeypatch.setattr(A._sys, "platform", "linux")
    for partner in _node(platform="linux", proc=proc):

        def both(fn, *args, partner=partner):
            mine = py(fn, *args)
            assert partner.ask(fn, *args) == {"value": mine, "log": []}, (fn, args)
            return mine

        assert both("usersOf", f"{w}/a") == [9, 10, 11, 12, 13, 100]
        assert both("usersOf", f"{w}/a/f") == [13]
        assert both("usersOf", f"{w}/none") == []
        assert both("usersOf", odd) == [20, 21, 101]
        assert both("usersOf", f"{w}/a/../a") is None
        assert both("usersOf", f"{w}/no-such") is None
        assert both("mountIn", "/w/a\0") is None
        assert both("mountIn", "/w/a b") == "/w/a b/m"
        assert both("mountIn", "/w/a b/m") == "/w/a b/m"
        assert both("mountIn", "/w/a") == ""
        assert both("mountIn", "/w/t\\\t") == "/w/t\\\t"
        assert both("mountIn", "/w/งาน") == "/w/งาน"
        assert both("freeMemory") == 1234 * 1024
        assert py("totalMemory") == 2000 * 1024
        # f_bsize is the size of a transfer, not the unit of f_bavail
        disk = types.SimpleNamespace(f_bavail=10, f_bsize=2048, f_frsize=1024)
        with monkeypatch.context() as m:
            m.setattr(A._os, "statvfs", lambda _, d=disk: d)
            assert py("freeDisk", "/") == 10 * 1024
        put(f"{proc}/meminfo", "MemTotal: 5 kB\n")
        assert both("freeMemory") is None
        for name in ("meminfo", "self/mountinfo", "self/cwd"):
            os.remove(f"{proc}/{name}")
        assert both("freeMemory") is None
        assert both("mountIn", "/w") is None
        assert both("usersOf", f"{w}/a") is None


def test_windows_answers_that_ask_nothing(top, monkeypatch):
    monkeypatch.setattr(A._sys, "platform", "win32")
    for partner in _node(platform="win32"):
        cases = [("idleCpu", [], None), ("usersOf", [top], []), ("mountIn", ["/a"], "")]
        for fn, args, want in cases:
            assert py(fn, *args) == partner.ask(fn, *args)["value"] == want


# ------------------------------------------------------------------------------------ processes


HOLD = """import sys, time
files = [open(a) for a in sys.argv[1:]]
print("on", flush=True)
time.sleep(99)"""


@posix_only
def test_a_process_that_works_in_the_folder_or_holds_a_file(both, top):
    if not MAC and not sys.platform.startswith("linux") and shutil.which("lsof") is None:
        pytest.skip("needs lsof")
    folder = f"{top}/งาน"
    put(f"{folder}/deep/f")
    put(f"{top}/งานx/f")
    assert both("usersOf", folder) == []
    held = [
        subprocess.Popen([sys.executable, "-c", HOLD, *files], cwd=cwd, stdout=subprocess.PIPE)
        for cwd, files in ((f"{folder}/deep", []), (top, [f"{folder}/deep/f"]))
    ]
    try:
        for p in held:
            assert p.stdout.readline() == b"on\n"
        assert both("usersOf", folder) == sorted(p.pid for p in held)
        assert both("usersOf", f"{folder}/deep/f") == [held[1].pid]
        assert both("usersOf", f"{top}/งานx") == []
    finally:
        for p in held:
            p.kill()
            p.communicate()


@pytest.mark.skipif(not MAC, reason="how macOS's lsof writes a name; Linux has a made-up /proc")
def test_a_folder_in_use_never_looks_free(both, top):
    control = "".join(chr(c) for c in range(1, 0x20)) + "\x7f"
    names = ["a\\b", "c\td", "l\nl", control, "^A", "\\t", "end "]
    names += ["\u00e9", "e\u0301", "งาน 😀 \u0085"]
    made = []
    for i, name in enumerate(names):
        # a folder of its own: the disk takes the two spellings of é for one name
        os.makedirs(f"{top}/{i}/{name}/in")
        put(f"{top}/{i}/{name}/f")
        made.append(f"{top}/{i}/{name}")
    file = os.open(f"{made[3]}/f", os.O_RDONLY)
    held = [
        subprocess.Popen([sys.executable, "-c", HOLD], cwd=f"{p}/in", stdout=subprocess.PIPE)
        for p in made
    ]
    try:
        for p in held:
            assert p.stdout.readline() == b"on\n"
        for path, p in zip(made, held, strict=True):
            mine = [os.getpid()] if path == made[3] else []
            assert both("usersOf", path) == sorted([p.pid, *mine]), path
    finally:
        os.close(file)
        for p in held:
            p.kill()
            p.communicate()
    for path in made:
        assert both("usersOf", path) == []


def test_a_path_that_is_not_a_real_one_is_not_free(both, top):
    put(f"{top}/Folder/f")
    if POSIX:
        os.symlink("Folder", f"{top}/link")
        assert both("usersOf", f"{top}/link") is None
    for p in (f"{top}/folder", f"{top}/none", f"{top}/Folder/", f"{top}/Folder/../Folder", ""):
        assert both("usersOf", p) is None


def test_a_nul_in_a_path_is_answered(both, top):
    nul, no = f"{top}/a\0b", None
    one = ["realPath", "fileId", "deviceOf", "pathKind", "mountIn", "usersOf", "lookInto"]
    for fn in [*one, "freeDisk", "treeOf", "hasOwnCommits", "gitPlace"]:
        assert both(fn, nul) is no, fn
    assert both("changedFiles", nul, True) is no
    assert both("trackedIn", nul) is no
    repo = repository(top)
    assert both("ignoredIn", repo, nul) is no
    for args in ([nul, repo, "HEAD"], [repo, nul, "HEAD"], [repo, repo, "HE\0AD"]):
        assert both("isMerged", *args) is no
    assert both("removeWorktree", repo, nul).startswith("git cannot tell")
    assert both("rename", nul, f"{top}/x") is no
    assert both("rename", repo, nul) is no
    assert both("makeFolder", nul) is False
    assert both("removeTree", nul) is False
    assert both("removeEmpty", nul) is False


# ------------------------------------------------------------------------------------------ git


def test_the_tree_and_the_changes(both, top):
    repo = repository(top)
    commit(repo, "sub/t.txt")
    commit(repo, ".workflow/tracked")
    tree = git(repo, "rev-parse", "HEAD^{tree}")
    asked = [repo, f"{repo}/sub", f"{repo}/kept.txt", f"{repo}/none", f"{repo}/.workflow", top]

    def all_of():
        for p in asked:
            both("treeOf", p)
            for untracked in (True, False):
                both("changedFiles", p, untracked)
        return both("treeOf", repo)["clean"], both("treeOf", f"{repo}/sub")["clean"]

    assert all_of() == (True, True)
    assert both("treeOf", repo) == {"tree": tree, "clean": True}
    put(f"{repo}/.workflow/jobs/j.json")
    assert all_of() == (True, False)  # the state of the top folder is not the state of `sub`
    shutil.rmtree(f"{repo}/.workflow/jobs")
    put(f"{repo}/sub/.workflow/jobs/j.json")
    assert all_of() == (False, True)
    put(f"{repo}/sub/.workflowx/j.json")
    assert all_of() == (False, False)
    shutil.rmtree(f"{repo}/sub/.workflowx")
    put(f"{repo}/.workflow/tracked", "changed")
    assert all_of() == (False, False)
    put(f"{repo}/งาน \"q\".txt")
    git(repo, "mv", "sub/t.txt", "sub/u.txt")
    assert all_of() == (False, False)
    assert 'งาน "q".txt' in both("changedFiles", repo, True)
    os.makedirs(f"{top}/empty")
    git(f"{top}/empty", "init", "-q")
    assert both("treeOf", f"{top}/empty") is None
    assert both("changedFiles", f"{top}/empty", True) == []
    put(f"{top}/broken/.git", "gitdir: /no/such/place")
    assert both("changedFiles", f"{top}/broken", True) is None
    assert both("gitPlace", f"{top}/broken") is None


def test_changes_that_git_was_told_not_to_see(both, top):
    repo = repository(top)
    names = ["assumed.txt", "skipped.txt", "both.txt", "same.txt", "งาน x.txt", "gone.txt", "l"]
    for name in names[:-1]:
        put(f"{repo}/{name}", f"{name}\n")
    put(f"{repo}/sparse.txt")
    os.symlink("kept.txt", f"{repo}/l")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "two")
    see = lambda: (both("treeOf", repo)["clean"], both("changedFiles", repo, False))  # noqa: E731
    git(repo, "update-index", "--assume-unchanged", *names[:1], *names[2:-1])
    git(repo, "update-index", "--skip-worktree", "skipped.txt", "both.txt", "sparse.txt")
    # a file that is as the index has it is no change, nor is one that a sparse checkout left out
    os.remove(f"{repo}/sparse.txt")
    assert see() == (True, [])
    for name in ("assumed.txt", "skipped.txt", "both.txt", "งาน x.txt"):
        put(f"{repo}/{name}", "work of a person")
        assert see() == (False, [name])
        assert both("changedFiles", f"{repo}/{name}", False) == [name]
        assert both("changedFiles", f"{repo}/same.txt", False) == []
        put(f"{repo}/{name}", f"{name}\n")
    assert see() == (True, [])
    os.remove(f"{repo}/gone.txt")
    assert both("treeOf", repo)["clean"] is False
    assert "gone.txt" in both("changedFiles", repo, False)
    # git shows none of it
    assert git(repo, "status", "--porcelain") == ""


@posix_only
def test_a_hidden_file_that_git_must_not_read(both, top):
    repo = repository(top)
    put(f"{repo}/f.txt")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "two")
    git(repo, "update-index", "--skip-worktree", "f.txt")

    def large():
        with open(f"{repo}/f.txt", "wb") as file:
            file.truncate(64_000_001)

    makes = {
        "a device": lambda: os.symlink("/dev/zero", f"{repo}/f.txt"),
        "a pipe": lambda: os.mkfifo(f"{repo}/f.txt"),
        "a link to the same text": lambda: os.symlink("same", f"{repo}/f.txt"),
        "a file over the limit": large,
    }
    put(f"{repo}/same")
    for what, make in makes.items():
        os.remove(f"{repo}/f.txt")
        make()
        began = time.monotonic()
        assert both("changedFiles", repo, False) == ["f.txt"], what
        assert both("treeOf", repo)["clean"] is False, what
        assert time.monotonic() - began < 20, what


def test_what_was_made_after_a_time(both, top):
    before = int(time.time() * 1000) - 1
    time.sleep(0.02)
    put(f"{top}/new/f")
    after = int(time.time() * 1000) + 1
    # not every disk of Linux keeps the time
    assert both("bornAfter", f"{top}/new", before) is True or not MAC
    assert both("bornAfter", f"{top}/new", after) is False
    assert both("bornAfter", f"{top}/none", 0) is False
    assert both("bornAfter", f"{top}/n\0", 0) is False
    if MAC:
        # a time that was set, in whole seconds
        os.utime(f"{top}/new", (before // 1000 - 5, before // 1000 - 5))
        assert both("bornAfter", f"{top}/new", before - 60_000) is False
        os.symlink("new", f"{top}/link")
        assert both("bornAfter", f"{top}/link", before) is True


def test_a_disk_of_linux_without_birth_times(top, monkeypatch):
    put(f"{top}/new/f")
    monkeypatch.setattr(A, "_sys", types.SimpleNamespace(platform="linux"))
    with monkeypatch.context() as patch:
        patch.setattr(A, "_wf_statx_born", lambda p: 0)
        assert py("bornAfter", f"{top}/new", 0) is None
        assert py("bornAfter", f"{top}/none", 0) is False
    # a C library without statx, then a Python without ctypes
    with monkeypatch.context() as patch:
        patch.setattr("ctypes.CDLL", lambda name: types.SimpleNamespace())
        assert py("bornAfter", f"{top}/new", 0) is None
    with monkeypatch.context() as patch:
        patch.setitem(sys.modules, "ctypes", None)
        assert py("bornAfter", f"{top}/new", 0) is None
        assert py("bornAfter", f"{top}/none", 0) is False


def test_places_and_commits(both, top):
    repo = repository(top)
    git(top, "clone", "-q", repo, f"{top}/clone")
    git(top, "clone", "-q", "--bare", repo, f"{top}/bare")
    git(repo, "worktree", "add", "-q", "-b", "one", f"{top}/wt")
    commit(f"{top}/wt", "deep/f")
    git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", f"{top}/clone", "mod")
    assert both("gitPlace", f"{top}/wt/deep") == {"top": f"{top}/wt", "common": f"{repo}/.git"}
    assert both("gitPlace", f"{repo}/mod")["common"] == f"{repo}/.git/modules/mod"
    assert both("gitPlace", top) == {"top": "", "common": ""}
    assert both("gitPlace", f"{top}/bare") is None
    assert both("gitPlace", f"{top}/none") is None
    assert both("changedFiles", f"{top}/bare", False) == []
    assert both("hasOwnCommits", f"{top}/clone") is False
    assert both("hasOwnCommits", f"{top}/bare") is True
    assert both("hasOwnCommits", top) is None
    put(f"{top}/clone/kept.txt", "stashed")
    git(f"{top}/clone", "stash", "-q")
    assert both("hasOwnCommits", f"{top}/clone") is True


def test_the_variables_of_a_git_hook_change_nothing(node, top, monkeypatch):
    repo, other = repository(top), repository(top, "other")
    put(f"{repo}/kept.txt", "changed")
    hook = {"GIT_DIR": f"{other}/.git", "GIT_WORK_TREE": other}
    for k, v in hook.items():
        monkeypatch.setenv(k, v)
    assert py("changedFiles", repo, False) == ["kept.txt"]
    assert node.ask("changedFiles", repo, False, git=hook)["value"] == ["kept.txt"]


def test_the_first_file_git_tracks(both, top):
    repo = repository(top)
    commit(repo, "Src/a.ts")
    commit(repo, "it*s/b [1].ts")
    git(top, "clone", "-q", repo, f"{repo}/new/clone")
    put(f"{repo}/out/f")
    put(f"{repo}/itXs/f")
    assert both("trackedIn", f"{repo}/Src") == "Src/a.ts"
    assert both("trackedIn", f"{repo}/src") == "Src/a.ts"
    assert both("trackedIn", f"{repo}/Src/a.ts") == "Src/a.ts"
    assert both("trackedIn", f"{repo}/it*s") == "it*s/b [1].ts"
    for p in ("out", "new", "new/clone", "itXs", "none"):
        assert both("trackedIn", f"{repo}/{p}") == "", p
    assert both("trackedIn", repo) == ""
    assert both("trackedIn", f"{repo}/none/none") is None
    git(repo, "rm", "-q", "-r", "--cached", "Src")
    assert both("trackedIn", f"{repo}/Src") == ""


def test_the_first_file_git_ignores(both, top):
    repo = repository(top)
    commit(repo, ".gitignore", "out/\n*.html\n")
    commit(repo, "docs/a.md")
    git(repo, "worktree", "add", "-q", "-b", "one", f"{top}/wt")
    for name in ("out/deep/f", "docs/b.html", "docs/new", "[o]ut"):
        put(f"{top}/wt/{name}")
    git(repo, "clone", "-q", repo, f"{top}/wt/out/a-clone")
    for name, want in {
        "out/deep/f": "out/deep/f",
        "out": "out/a-clone/",
        "docs": "docs/b.html",
        "docs/new": "",
        "docs/a.md": "",
        "[o]ut": "",
        "none": "",
    }.items():
        assert both("ignoredIn", f"{top}/wt", f"{top}/wt/{name}") == want
    assert both("ignoredIn", f"{top}/wt", f"{top}/elsewhere") is None
    assert both("ignoredIn", top, f"{top}/wt") is None


def test_what_is_merged(both, top):
    repo = repository(top)

    def branch(name):
        git(repo, "worktree", "add", "-q", "-b", name, f"{top}/{name}")
        commit(f"{top}/{name}", f"{name}.txt")
        commit(f"{top}/{name}", f"{name}.txt", "more")
        return f"{top}/{name}"

    squashed, open_, clash = branch("squashed"), branch("open"), branch("clash")
    git(repo, "merge", "-q", "--squash", "squashed")
    git(repo, "commit", "-q", "-m", "squash")
    commit(repo, "clash.txt", "theirs")
    git(repo, "branch", "side", "open")
    assert both("isMerged", repo, squashed, "HEAD") is True
    assert both("isMerged", repo, open_, "HEAD") is False
    assert both("isMerged", repo, open_, "refs/heads/side") is True
    assert both("isMerged", repo, clash, "HEAD") is False
    # the branch that the worktree has checked out is no place where it was merged
    assert both("isMerged", repo, open_, "refs/heads/open") is False
    assert both("isMerged", repo, open_, "refs/heads/none") is None
    for other in ("open@{0}", "open~0", "open^{commit}", "x-g" + git(open_, "rev-parse", "HEAD")):
        assert both("isMerged", repo, open_, f"refs/heads/{other}") is None
    assert both("isMerged", repo, top, "HEAD") is None
    # a merge driver that always takes "ours" has no say, wherever it is named
    git(repo, "config", "merge.mine.driver", "true")
    git(repo, "config", "merge.default", "mine")
    put(f"{top}/attributes", "* merge=mine\n")
    git(repo, "config", "core.attributesFile", f"{top}/attributes")
    assert both("isMerged", repo, clash, "HEAD") is False
    assert both("isMerged", repo, squashed, "HEAD") is True
    # both sides changed the same file, and git's own merge puts them together
    commit(repo, "both.txt", "".join(f"{i}\n" for i in range(60)))
    git(repo, "worktree", "add", "-q", "-b", "lines", f"{top}/lines")
    one = "".join(f"{'new ' if i == 5 else ''}{i}\n" for i in range(60))
    commit(f"{top}/lines", "both.txt", one)
    commit(repo, "both.txt", one.replace("\n50\n", "\nnew 50\n"))
    # nor under the name of git's own merge
    git(repo, "config", "merge.text.driver", f"echo x >> {top}/ran")
    git(repo, "config", "merge.default", "text")
    assert both("isMerged", repo, clash, "HEAD") is False
    assert both("isMerged", repo, squashed, "HEAD") is True
    assert both("isMerged", repo, f"{top}/lines", "HEAD") is True
    # and one with the name that has no driver makes a conflict
    git(repo, "config", "merge.bantamkit-none.driver", f"echo x >> {top}/ran")
    assert both("isMerged", repo, f"{top}/lines", "HEAD") is False
    git(repo, "config", "--unset", "merge.bantamkit-none.driver")
    assert not os.path.exists(f"{top}/ran")
    put(f"{repo}/.git/info/attributes", "* merge=mine\n")
    assert both("isMerged", repo, clash, "HEAD") is False
    assert both("isMerged", repo, squashed, "HEAD") is False
    # one that is too large to be anybody's names no merge that can be ruled out
    with open(f"{repo}/.git/info/attributes", "wb") as file:
        file.truncate(1_000_001)
    assert both("isMerged", repo, squashed, "HEAD") is None
    os.remove(f"{repo}/.git/info/attributes")
    # without a branch nothing would keep the commits
    git(squashed, "checkout", "-q", "--detach")
    assert both("isMerged", repo, squashed, "HEAD") is False


# ---------------------------------------------------------------------------- move and delete


def snapshot(folder):
    """Every path below the folder: its kind, and what a file holds."""
    found = {}
    for at, folders, files in os.walk(folder):
        for name in folders + files:
            p = os.path.join(at, name)
            kind = "link" if os.path.islink(p) else "folder" if os.path.isdir(p) else "file"
            text = Path(p).read_text(encoding="utf-8") if kind == "file" else ""
            found[os.path.relpath(p, folder).replace("\\", "/")] = (kind, text)
    return found


@pytest.fixture
def twice(node, top):
    """The same folder made twice, one for each half: the same answer and the same files after."""

    def ask(make, fn, *args):
        answers, after = [], []
        for name in ("n", "p"):
            base = f"{top}/{len(os.listdir(top))}-{name}"
            os.makedirs(base)
            make(base)
            full = [f"{base}/{a}" for a in args]
            mine = py(fn, *full) if name == "p" else node.ask(fn, *full)["value"]
            answers.append(mine.replace(base, "") if isinstance(mine, str) else mine)
            after.append(snapshot(base))
        assert answers[0] == answers[1], (fn, args)
        assert after[0] == after[1], (fn, args)
        return answers[1], after[1]

    return ask


def test_a_folder_is_made(twice):
    def make(base):
        put(f"{base}/f")
        os.makedirs(f"{base}/there")
        if POSIX:
            os.symlink("there", f"{base}/link")
            os.symlink("none", f"{base}/gone")

    for p, want in {"a/b/c": True, "there": True, "f": False, "f/x": False}.items():
        assert twice(make, "makeFolder", p)[0] is want
    if POSIX:
        assert twice(make, "makeFolder", "link/x")[0] is True
        assert twice(make, "makeFolder", "gone")[0] is False
    assert py("makeFolder", "nul\0") is False


def test_the_size_of_a_file(both, top):
    put(f"{top}/f", "12345")
    sizes = {"f": 5, "none": None, "": None, "nul\0": None}
    if POSIX:
        os.symlink("f", f"{top}/link")
        os.symlink("none", f"{top}/gone")
        os.mkfifo(f"{top}/pipe")
        sizes |= {"link": 5, "gone": None, "pipe": -1}
        assert both("fileSize", "/dev/null") == -1
    for name, size in sizes.items():
        assert both("fileSize", f"{top}/{name}") == size, name


def test_a_private_folder(twice):
    def make(base):
        put(f"{base}/file")
        os.makedirs(f"{base}/open")
        if POSIX:
            os.symlink("open", f"{base}/link")

    want = {"a/b": True, "open": True, "file": False, "file/x": False}
    if POSIX:
        want["link"] = False
    for name, answer in want.items():
        assert twice(make, "privateFolder", name)[0] is answer, name
    assert py("privateFolder", "nul\0") is False


@posix_only
def test_a_private_file_and_its_folder_are_the_users_alone(node, top):
    def mode(p):
        return os.stat(p).st_mode & 0o777

    for name, ask in {"n": lambda *a: node.ask(*a)["value"], "p": py}.items():
        folder = f"{top}/{name}/deep"
        os.makedirs(folder)
        os.chmod(folder, 0o755)
        assert ask("privateFolder", folder) is True
        put(f"{top}/{name}/other")
        os.symlink(f"{top}/{name}/other", f"{folder}/link")
        for file in ("new", "link"):
            assert ask("savePrivate", f"{folder}/{file}", "é\n") is True
            assert Path(f"{folder}/{file}").read_bytes() == b"\xc3\xa9\n"
            assert not os.path.islink(f"{folder}/{file}")
            assert mode(f"{folder}/{file}") == 0o600
        assert mode(folder) == 0o700
        # a link is replaced, what it points to stays
        assert Path(f"{top}/{name}/other").read_text(encoding="utf-8") == "x"
        os.mkdir(f"{folder}/taken")
        assert ask("savePrivate", f"{folder}/taken", "x") is False
        assert ask("savePrivate", f"{top}/none/f", "x") is False
        assert sorted(os.listdir(folder)) == ["link", "new", "taken"]


def test_an_empty_folder_is_removed(twice):
    def make(base):
        put(f"{base}/full/f")
        put(f"{base}/file")
        os.makedirs(f"{base}/empty")
        if POSIX:
            os.symlink(f"{base}/empty", f"{base}/link")

    assert "empty" not in twice(make, "removeEmpty", "empty")[1]
    for name in ("full", "file", "none", *(["link"] if POSIX else [])):
        answer, after = twice(make, "removeEmpty", name)
        assert answer is False and name in [*after, "none"], name


def test_a_rename(twice):
    def make(base):
        put(f"{base}/a/f", "a")
        put(f"{base}/full/f", "full")
        put(f"{base}/file")
        os.makedirs(f"{base}/empty")

    pairs = [("a", "b"), ("a", "full"), ("none", "b"), ("a", "no/b"), ("a", "a/b")]
    pairs += [("file", "full/f")]
    if POSIX:
        pairs += [("a", "empty"), ("a", "file"), ("file", "empty")]
    answers = [twice(make, "rename", *pair)[0] for pair in pairs]
    assert answers[0] == "moved" and None in answers


def test_a_tree_is_deleted_and_no_link_is_followed(twice):
    def make(base):
        put(f"{base}/outside/f")
        put(f"{base}/t/a/b/f")
        put(f"{base}/t/a/ro")
        put(f"{base}/file")
        if POSIX:
            os.symlink("../outside", f"{base}/t/link")
            os.symlink("outside", f"{base}/top-link")
            # platform-checked: under `POSIX` only; a mode binds nobody on Windows
            os.chmod(f"{base}/t/a", 0o500)

    left = twice(make, "removeTree", "t")
    assert left[0] is True and "t" not in left[1] and "outside/f" in left[1]
    assert twice(make, "removeTree", "none")[0] is True
    assert twice(make, "removeTree", "file")[0] is True
    if POSIX:
        answer, after = twice(make, "removeTree", "top-link")
        assert answer is True and "top-link" not in after and "outside/f" in after
    assert py("removeTree", "nul\0") is False


@pytest.mark.skipif(not POSIX or os.geteuid() == 0, reason="needs a folder this user cannot change")
def test_what_cannot_be_deleted_stays(node, top):
    """Both halves say so and the folder is there. Whether it was emptied first is not held: Node
    20 and 22 ask Linux to remove the folder before they look inside it, and stop at that answer."""
    asks = {
        "n": lambda p: node.ask("removeTree", p)["value"],
        "p": lambda p: py("removeTree", p),
    }
    for half, ask in asks.items():
        put(f"{top}/{half}/shut/t/f")
        os.chmod(f"{top}/{half}/shut", 0o500)  # `t` cannot go
        try:
            assert ask(f"{top}/{half}/shut/t") is False
            assert os.path.isdir(f"{top}/{half}/shut/t")
        finally:
            os.chmod(f"{top}/{half}/shut", 0o700)


def test_a_tree_too_deep_for_python_stays(top, monkeypatch):
    def deep(_):
        raise RecursionError

    monkeypatch.setattr(A, "_remove_all", deep)
    assert py("removeTree", top) is False


def test_node_waits_before_it_tries_again(top, monkeypatch):
    waits, left = [], [A._errno.EBUSY, A._errno.ENOTEMPTY]
    monkeypatch.setattr(A._time, "sleep", waits.append)
    monkeypatch.setattr(A, "_remove_all", lambda _: OSError(left.pop(0), "") if left else None)
    assert py("removeTree", top) is True
    assert waits == [0.1, 0.2]


def test_a_worktree_is_removed_by_git(node, top):
    for state in ("clean", "dirty", "locked", "gone"):
        said = []
        for half in ("n", "p"):
            repo, wt = repository(top, f"{state}-{half}"), f"{top}/wt-{state}-{half}"
            git(repo, "worktree", "add", "-q", "-b", "one", wt)
            if state == "dirty":
                put(f"{wt}/new")
            if state == "locked":
                git(repo, "worktree", "lock", wt)
            if state == "gone":
                wt = f"{top}/none-{half}"
            mine = (
                py("removeWorktree", repo, wt)
                if half == "p"
                else node.ask("removeWorktree", repo, wt)["value"]
            )
            said.append((mine.replace(wt, "<wt>"), os.path.exists(wt)))
        assert said[0] == said[1]
        assert (said[0][0] == "") is (state == "clean"), said
        assert said[0][1] is (state in ("dirty", "locked"))


def test_new_names(node):
    names = [py("newName"), py("newName"), node.ask("newName")["value"]]
    assert len(set(names)) == 3
    assert all(len(n) == 16 and int(n, 16) >= 0 for n in names)
