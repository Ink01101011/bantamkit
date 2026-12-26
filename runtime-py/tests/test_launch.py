"""What `bantamkit._launch` reads from an interpreter's command line."""

import pytest

from bantamkit import _launch


def test_with_the_flag_the_first_entry_stays():
    command = ["python", "-m", "bantamkit.memory"]
    assert _launch.holds_the_folder(["-m", "status"], command, False)
    assert not _launch.holds_the_folder(["-m", "status"], command, True)
    assert not _launch.holds_the_folder(["/a/__main__.py"], command, False)


@pytest.mark.parametrize(
    ("argv", "named"),
    [
        (["python", "-m", "bantamkit.memory", "-m", "x"], "bantamkit.memory"),
        (["python", "-Bm", "a.b"], "a.b"),
        (["python", "-X", "dev", "-m", "a"], "a"),
        (["python", "-m"], None),
        (["python", "x.py"], None),
    ],
)
def test_the_module_a_command_line_names(argv, named):
    assert _launch.named_by_m(argv) == named
