"""An approve that fails or is killed on its way (`runtime-ts/src/skillproposecore.ts`, the three
approves; #316 J105-PT87, PT88). The Node half is `runtime-ts/test/skillpropose-backout.test.mjs`.

Every rename of an approve is a step (in the PT88 tests, every call that changes the disk): each
test fails, or kills, the first, the second, ... in turn, until the approve gets through without
reaching it.
"""

from __future__ import annotations

import errno
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
from pathlib import Path

import pytest
from test_skillinstall import NOW, draft, record
from test_skillpropose import _doc, _home, _render, _write

from bantamkit import skillfile as sf
from bantamkit import skillinstall as si
from bantamkit import skillpromote as spr
from bantamkit import skillpropose as sp

SRC = Path(sp.__file__).resolve().parent.parent
RENAMES = {name: getattr(os, name) for name in ("replace", "rename")}
WALKS = ("proposal", "split", "tune")


def _bed(tmp_path: Path, walk: str) -> tuple[Path, str]:
    """A home where `approve <target>` runs `walk` to its end: the home and the target. The skill
    split or tuned is installed and promoted."""
    home = _home(tmp_path)
    if walk == "proposal":
        _write(home, record("half-a"))
        return home, _doc(home)["clusters"][0]["id"]
    _write(home, record("wide-x"))
    said = _render(home, "approve", _doc(home)["clusters"][0]["id"])
    assert "promoted skill wide-x" in said
    path = home / ".bantamkit" / "skills-state.json"
    state = json.loads(path.read_text(encoding="utf-8"))
    entry = state["skills"]["wide-x"]
    if walk == "split":
        _write(home, record("half-a"), record("half-b"))
        into = [c["id"] for c in _doc(home)["clusters"]]
        entry["proposal"] = {
            "at": NOW, "into": into, "kind": "split", "status": "pending", "successes": 12,
        }  # fmt: skip
    else:
        entry["tune"] = {"at": NOW, "kinds": ["widen"]}
        staged = sp.handoff_path(home, "tune-wide-x")
        staged.parent.mkdir(parents=True)
        text = draft("wide-x").replace("Does wide-x.", "Does wide-x well.")
        staged.write_text(text, encoding="utf-8")
    path.write_text(json.dumps(state), encoding="utf-8")
    return home, "wide-x"


def _standing(home: Path) -> dict:
    """What an approve changes: the skills, their links, the state's skills and the proposals."""
    out: dict = {}
    for root in (home / ".bantamkit" / "skills", home / ".claude" / "skills"):
        for p in sorted(root.rglob("*")) if root.is_dir() else ():
            link = p.is_symlink()
            data = os.readlink(p) if link else p.read_bytes() if p.is_file() else None
            out[str(p.relative_to(home))] = data
    skills = sf.read_state(home)["skills"]
    out["state"] = {
        n: {k: v for k, v in e.items() if k not in ("versions", "counted_to", "promoted")}
        | {"promoted": "promoted" in e}
        for n, e in skills.items()
    }
    out["clusters"] = [(c["id"], c["status"], "draft" in c) for c in _doc(home)["clusters"]]
    return out


def _renames(at: int, then, keep_on: bool = False) -> list[int]:
    """`os`'s renames replaced: the `at`-th (and, with `keep_on`, each after it) is `then(path)`."""
    seen = [0]

    def step(real):
        def rename(src, dst, **kw):
            seen[0] += 1
            if seen[0] == at or (keep_on and seen[0] > at):
                then(src)
            return real(src, dst, **kw)

        return rename

    for name, real in RENAMES.items():
        setattr(os, name, step(real))
    return seen


def _back() -> None:
    for name, real in RENAMES.items():
        setattr(os, name, real)


def _full(path: object) -> None:
    raise OSError(errno.ENOSPC, "No space left on device", str(path))


@pytest.mark.parametrize("walk", WALKS)
def test_an_error_at_any_step_leaves_everything_as_it_was(tmp_path: Path, walk: str) -> None:
    failed = 0
    for at in range(1, 40):
        home, target = _bed(tmp_path / str(at), walk)
        before = _standing(home)
        seen = _renames(at, _full)
        try:
            said = _render(home, "approve", target)
        except OSError as error:
            assert error.errno == errno.ENOSPC
            assert _standing(home) == before, f"step {at}"
            failed += 1
        else:
            if seen[0] < at:
                break
            # only the promotion of an installed skill may fail without failing the approve
            assert said.startswith("installed skill half-a "), said
            assert "\nnot promoted: could not link " in said
        finally:
            _back()
    assert failed >= 4


def test_a_back_out_that_fails_too_says_what_is_left_and_where(tmp_path: Path) -> None:
    """The disk stays full from the rename of the second half's backup on."""
    home, target = _bed(tmp_path, "split")
    _renames(4, _full, keep_on=True)
    try:
        said = _render(home, "approve", target)
    finally:
        _back()
    half = home / ".bantamkit" / "skills" / "half-a"
    assert said == f"could not split wide-x: ENOSPC\n- half-a is still installed at {half}: ENOSPC"
    assert half.is_dir()
    assert _render(home, "approve", target) == (
        f"could not split wide-x: cluster c-half-a already has the skill half-a at {half} "
        f"({sp.COMMAND} undo half-a removes it); "
        f"remove that, then run {sp.COMMAND} approve wide-x again"
    )


ENDS = {
    "proposal": ("installed skill half-a ", "proposal c-half-a is already installed"),
    "split": ("split skill wide-x into half-a and half-b.",),
    "tune": ("improved skill wide-x to v", "wide-x was edited by hand, so its tuned"),
}


def killed(home: str, target: str, at: int) -> None:
    """Run in a child: the approve, dead at its `at`-th rename; exit 0 when there is none."""
    _renames(at, lambda _path: os._exit(9))
    _render(Path(home), "approve", target)


def _kill(home: Path, target: str, at: int) -> bool:
    env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(SRC), str(Path(__file__).parent)])}
    code = "import sys; import test_skillpropose_backout as t; "
    code += "t.killed(sys.argv[1], sys.argv[2], int(sys.argv[3]))"
    argv = [sys.executable, "-c", code, str(home), target, str(at)]
    done = subprocess.run(argv, env=env, check=False, capture_output=True, encoding="utf-8")
    assert done.returncode in (0, 9), done.stderr
    for lock in home.rglob("*.lock"):  # its age frees a dead writer's lock; not waited for here
        shutil.rmtree(lock) if lock.is_dir() else lock.unlink()
    return done.returncode == 9


@pytest.mark.parametrize("walk", WALKS)
def test_after_a_kill_the_next_approve_works_or_says_what_to_remove(
    tmp_path: Path, walk: str
) -> None:
    ends = ENDS[walk]
    told = 0
    for at in range(1, 40):
        home, target = _bed(tmp_path / str(at), walk)
        if not _kill(home, target, at):
            break
        for _ in range(4):
            said = _render(home, "approve", target)
            undo = re.findall(re.escape(sp.COMMAND) + r" undo ([a-z-]+) ", said)
            delete = re.findall(r"(?:: | and )(\S+) holds a skill of cluster ", said)
            if said.startswith(ends) or said.startswith("no pending proposal or change"):
                break
            told += 1
            assert "\n" not in said
            assert undo or delete, f"step {at}: {said}"
            for name in undo:
                assert _render(home, "undo", name).startswith(("removed ", "restored ", "demoted "))
            for path in delete:
                shutil.rmtree(path)
        else:
            pytest.fail(f"step {at}: {said}")
        live = {"proposal": ["half-a"], "split": ["half-a", "half-b"], "tune": ["wide-x"]}[walk]
        assert sorted(sf.read_state(home)["skills"]) == live
        assert all((home / ".bantamkit" / "skills" / n / "SKILL.md").is_file() for n in live)
    assert told >= 1


def test_the_staged_file_of_a_tune_is_removed_once_it_is_used(tmp_path: Path) -> None:
    """Left behind, it would be taken as the answer to the next tune."""
    home, target = _bed(tmp_path, "tune")
    assert _render(home, "approve", target).startswith("improved skill wide-x to v2")
    assert not sp.handoff_path(home, "tune-wide-x").parent.exists()


# ---------------------------------------------------------- what is left behind (#316 J105-PT88)

#: Every call that changes the disk; `open` counts when it may create a file.
CHANGES = ("mkdir", "open", "replace", "rmdir", "symlink", "unlink", "write")
#: What a clean-up does last: refused, it leaves its folder, and no error is raised.
CLEANUPS = ("rmdir", "unlink")
posix = pytest.mark.skipif(sys.platform == "win32", reason="there a pid answers nothing")


class _Steps:
    """While entered, `then(name, path, count)` runs before every call that changes the disk."""

    def __init__(self, then, names=CHANGES) -> None:
        self.then, self.names, self.seen = then, names, 0
        self.real = {name: getattr(os, name) for name in names}

    def __enter__(self) -> _Steps:
        for name in self.names:
            setattr(os, name, self._step(name))
        return self

    def __exit__(self, *_: object) -> None:
        for name, real in self.real.items():
            setattr(os, name, real)

    def _step(self, name: str):
        real = self.real[name]

        def call(path, *args, **kw):
            if name != "open" or (args and args[0] & os.O_CREAT):
                self.seen += 1
                self.then(name, path, self.seen)
            return real(path, *args, **kw)

        return call


def _refuse(code: int) -> None:
    raise OSError(code, os.strerror(code))


def _litter(home: Path) -> list[str]:
    """The temp folders and the empty backup folders of `home`."""
    return sorted(
        str(p.relative_to(home))
        for p in home.rglob("*")
        if p.is_dir()
        and not p.is_symlink()
        and (
            re.search(r"\.(?:tmp|old)-[0-9]+-[0-9]+$", p.name)
            or (p.parent == sf.backup_root(home) and not any(p.iterdir()))
        )
    )


@pytest.mark.parametrize("walk", WALKS)
def test_a_clean_back_out_leaves_nothing_behind_whatever_step_fails(
    tmp_path: Path, walk: str
) -> None:
    failed = 0
    for at in range(1, 400):
        home, target = _bed(tmp_path / str(at), walk)
        before = _standing(home)
        hit = [""]

        def then(name: str, _path: object, n: int, at: int = at, hit: list = hit) -> None:
            if n == at:
                hit[0] = name
                _refuse(errno.ENOSPC)

        error = None
        with _Steps(then) as steps:
            try:
                _render(home, "approve", target)
            except OSError as e:
                error = e
        if steps.seen < at:
            break
        if hit[0] in CLEANUPS:
            continue
        assert _litter(home) == [], f"step {at} {hit[0]}"
        if error is not None:
            assert error.errno == errno.ENOSPC
            assert _standing(home) == before, f"step {at} {hit[0]}"
            failed += 1
    assert failed >= 8


def _stuck(home: Path):
    """The state cannot be written, then nothing can be renamed: the new files stay."""
    down = [False]

    def then(name: str, path: object, _n: int) -> None:
        if name != "replace":
            return
        if down[0]:
            _refuse(errno.EACCES)
        if str(path).startswith(str(sf.state_path(home))):
            down[0] = True
            _refuse(errno.ENOSPC)

    return then


def test_the_first_error_is_what_the_user_reads_the_back_outs_is_added(tmp_path: Path) -> None:
    home, target = _bed(tmp_path / "a", "proposal")
    half = sf.skills_root(home) / "half-a"
    with _Steps(_stuck(home)):
        said = _render(home, "approve", target)
    assert said == (
        f"could not install proposal c-half-a: ENOSPC; {half} could not be removed again: EACCES\n"
        f"- {half} holds a skill of cluster c-half-a that is not installed (delete that directory)"
    )
    home, name = _bed(tmp_path / "b", "tune")
    wide = sf.skills_root(home) / name
    text = (wide / "SKILL.md").read_text(encoding="utf-8")
    text = re.sub(r"(?m)^ {2}bantamkit-sha256.*\n", "", text)
    with _Steps(_stuck(home)), pytest.raises(sf.SkillFileError) as e:
        si.new_version(name, text, home, NOW, "approved")
    kept = max((sf.backup_root(home) / name).iterdir())
    assert str(e.value) == (
        f"ENOSPC; wide-x could not be put back at {wide} from its backup {kept}: EACCES"
    )


@pytest.mark.parametrize("stays", [False, True])
@pytest.mark.parametrize("right", [True, False])
def test_a_promotion_that_cannot_be_listed_takes_its_link_or_its_copy_back(
    tmp_path: Path, right: bool, stays: bool
) -> None:
    home, _ = _bed(tmp_path, "tune")
    _render(home, "demote", "wide-x")
    link = home / ".claude" / "skills" / "wide-x"
    down = [False]

    def then(name: str, path: object, _n: int) -> None:
        if down[0] and stays and name in ("unlink", "replace") and str(path) == str(link):
            _refuse(errno.EACCES)
        if name == "replace" and str(path).startswith(str(sf.state_path(home))):
            down[0] = True
            _refuse(errno.ENOSPC)

    def no_right(_target: str, _link: str) -> None:
        _refuse(errno.EPERM)

    kind = OSError if not stays else sf.SkillFileError
    with _Steps(then), pytest.raises(kind) as e:
        spr.promote("wide-x", home, None, NOW, symlink=None if right else no_right)
    if stays:
        what = "link" if right else "copy"
        assert str(e.value) == f"ENOSPC; the {what} at {link} is still there: EACCES"
    else:
        assert e.value.errno == errno.ENOSPC
        assert _litter(home) == []
    assert os.path.lexists(link) is stays


def test_a_skill_removed_while_it_is_promoted_gets_no_link(tmp_path: Path) -> None:
    home, _ = _bed(tmp_path, "tune")
    _render(home, "demote", "wide-x")

    def symlink(target: str, link: str) -> None:
        os.symlink(target, link)
        sf.update_state(home, lambda state: state["skills"].pop("wide-x") and None)

    got = spr.promote("wide-x", home, None, NOW, symlink=symlink)
    assert (got.ok, got.mode, got.reason) == (False, None, "no skill named 'wide-x' is installed")
    assert list((home / ".claude" / "skills").iterdir()) == []


def killed_at(home: str, action: str, target: str, at: int, names: str) -> None:
    """Run in a child: `action target`, killed before its `at`-th change of the disk."""

    def then(_name: str, _path: object, n: int) -> None:
        if n == at:
            # platform-checked: only tests marked `posix` (a `skipif` on win32) come here.
            os.kill(os.getpid(), signal.SIGKILL)

    with _Steps(then, names.split(",")):
        _render(Path(home), action, target)


def _kill_at(home: Path, action: str, target: str, at: int, names: tuple = CHANGES) -> bool:
    env = {**os.environ, "PYTHONPATH": os.pathsep.join([str(SRC), str(Path(__file__).parent)])}
    code = "import sys; import test_skillpropose_backout as t; a = sys.argv; "
    code += "t.killed_at(a[1], a[2], a[3], int(a[4]), a[5])"
    argv = [sys.executable, "-c", code, str(home), action, target, str(at), ",".join(names)]
    done = subprocess.run(argv, env=env, check=False, capture_output=True, encoding="utf-8")
    assert done.returncode in (0, -signal.SIGKILL), done.stderr
    for lock in home.rglob("*.lock"):
        shutil.rmtree(lock) if lock.is_dir() else lock.unlink()
    return done.returncode != 0


EVERY = int(os.environ.get("BANTAMKIT_KILL_EVERY", "7"))


@posix
@pytest.mark.parametrize("walk", WALKS)
def test_the_approve_after_a_kill_removes_the_dead_processs_folders(
    tmp_path: Path, walk: str
) -> None:
    left = 0
    for at in range(1, 400, EVERY):
        home, target = _bed(tmp_path / str(at), walk)
        if not _kill_at(home, "approve", target, at):
            break
        left += bool(_litter(home))
        for _ in range(4):
            said = _render(home, "approve", target)
            if said.startswith(ENDS[walk]) or said.startswith("no pending proposal or change"):
                break
            for name in re.findall(re.escape(sp.COMMAND) + r" undo ([a-z-]+) ", said):
                _render(home, "undo", name)
            for path in re.findall(r"(?:: | and )(\S+) holds a skill of cluster ", said):
                shutil.rmtree(path)
        else:
            pytest.fail(f"step {at}: {said}")
        assert _litter(home) == [], f"step {at}"
    assert left >= 2


def _left_by(base: Path, pid: int, host: str) -> tuple[Path, str, Path]:
    """A home with the note and the folders a write of `half-a` by process `pid` leaves."""
    home, target = _bed(base, "proposal")
    root = sf.skills_root(home)
    for name in (f"half-a.tmp-{pid}-1", f"half-a.old-{pid}-2"):
        (root / name).mkdir(parents=True)
    note = home / ".bantamkit" / "skill-writes" / f"half-a.{pid}"
    note.parent.mkdir()
    note.write_text(f"{host}\n{root / 'half-a'}", encoding="utf-8")
    return home, target, note


@posix
def test_a_live_processs_folders_another_machines_and_the_users_stay(tmp_path: Path) -> None:
    ended = subprocess.Popen([sys.executable, "-c", ""])
    ended.wait()
    dead, here = ended.pid, socket.gethostname()
    for n, (pid, host) in enumerate([(os.getppid(), here), (dead, "elsewhere")]):
        home, target, note = _left_by(tmp_path / str(n), pid, host)
        _render(home, "approve", target)
        assert len(_litter(home)) == 2
        assert note.exists()
    home, target, note = _left_by(tmp_path / "dead", dead, here)
    root = sf.skills_root(home)
    mine = [f"half-a.old-{dead + 1}-1", "half-a.old-2026-12", f"half-a.tmp-{dead}-1-mine"]
    mine.append(f"half-b.old-{dead}-1")
    for name in mine:
        (root / name).mkdir()
    _render(home, "approve", target)
    assert sorted(p.name for p in root.iterdir()) == sorted(["half-a", *mine])
    assert not note.exists()


@posix
def test_a_set_aside_skill_stays_while_nothing_is_in_its_place(tmp_path: Path) -> None:
    home, target = _bed(tmp_path, "tune")
    live = sf.skills_root(home) / target / "SKILL.md"
    with live.open("a", encoding="utf-8") as f:
        f.write("mine\n")
    mine = live.read_text(encoding="utf-8")
    sf.backup_dir(sf.backup_root(home), live.parent, NOW)
    _render(home, "demote", target)
    # the undo sets the skill aside with its first rename and dies at the second
    assert _kill_at(home, "undo", target, 2, ("replace",))
    (aside,) = [n for n in _litter(home) if ".old-" in n]
    assert not live.exists()
    spr.promote(target, home, None, NOW)
    _render(home, "approve", target)
    assert (home / aside / target / "SKILL.md").read_text(encoding="utf-8") == mine


@posix
@pytest.mark.parametrize("then", ["promote", "undo"])
def test_a_link_a_killed_promotion_left_is_listed_by_the_next_or_goes_with_its_skill(
    tmp_path: Path, then: str
) -> None:
    home, _ = _bed(tmp_path, "tune")
    _render(home, "demote", "wide-x")
    link = home / ".claude" / "skills" / "wide-x"
    # the state's rename is the only one of a promotion
    assert _kill_at(home, "promote", "wide-x", 1, ("replace",))
    assert link.is_symlink()
    assert "promoted" not in sf.read_state(home)["skills"]["wide-x"]
    _render(home, then, "wide-x")
    if then == "promote":
        assert sf.read_state(home)["skills"]["wide-x"]["promoted"]["link"] == str(link)
        assert _render(home, "demote", "wide-x") == "demoted skill wide-x"
    assert list(link.parent.iterdir()) == []
