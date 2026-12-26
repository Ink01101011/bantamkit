"""The two commands started with a standard stream closed, or with a reader that is gone.

Node opens the null device in its place, so nothing fails there. `--suite hooks` (`closed-streams`)
compares the two runtimes.
"""

import json
import os
import subprocess
import sys

import pytest

from bantamkit._generated.hookchildren import bound_ms

pytestmark = pytest.mark.skipif(os.name == "nt", reason="the streams are closed by /bin/sh")

SERVER, MEMORY = "bantamkit.mcpserver", "bantamkit.memory"
HOOK = json.dumps({"hook_event_name": "SessionStart", "session_id": "s", "source": "startup"})
COMMANDS = [
    (SERVER, ["--help"], 0),
    (SERVER, ["--statusline"], 0),
    (SERVER, ["--assets-root"], 0),
    (SERVER, ["--bogus"], 2),
    (SERVER, ["--hook"], 0),
    (SERVER, ["--store", "store"], 0),
    (MEMORY, ["--help"], 0),
    (MEMORY, ["status", "--store", "store"], 0),
    (MEMORY, ["bogus"], 2),
]


def _env(home):
    return {**os.environ, "HOME": str(home), "USERPROFILE": str(home), "BANTAMKIT_RETENTION": "off"}


@pytest.mark.parametrize("closed", ["<&-", ">&-", "2>&-", "<&- >&- 2>&-"])
@pytest.mark.parametrize(("module", "argv", "code"), COMMANDS)
def test_a_command_ends_as_it_would_with_the_null_device(tmp_path, module, argv, code, closed):
    pytest.importorskip("mcp")
    done = subprocess.run(
        ["/bin/sh", "-c", f'exec "$@" {closed}', "sh", sys.executable, "-m", module, *argv],
        input=HOOK, capture_output=True, text=True, encoding="utf-8", timeout=60, cwd=tmp_path,
        env=_env(tmp_path),
    )  # fmt: skip
    assert (done.returncode, "Traceback" in done.stderr) == (code, False), done.stderr
    assert done.stderr == "" or code == 2


@pytest.mark.parametrize("stream", ["stdout", "stderr"])
@pytest.mark.parametrize(("module", "argv", "code"), [COMMANDS[0], COMMANDS[3], *COMMANDS[6:]])
def test_a_reader_that_is_gone_is_no_failure(tmp_path, module, argv, code, stream):
    pytest.importorskip("mcp")
    read, write = os.pipe()
    os.close(read)
    other = "stderr" if stream == "stdout" else "stdout"
    try:
        done = subprocess.run(
            [sys.executable, "-m", module, *argv],
            stdin=subprocess.DEVNULL, timeout=60, cwd=tmp_path, env=_env(tmp_path),
            **{stream: write, other: subprocess.PIPE},
        )  # fmt: skip
    finally:
        os.close(write)
    assert done.returncode == code
    assert b"Traceback" not in (getattr(done, other) or b"")
    assert b"BrokenPipe" not in (getattr(done, other) or b"")


@pytest.mark.parametrize(
    ("text", "ms"),
    [
        ("1.5", 1), ("250", 250), ("1e9", 1_000_000_000), ("1e30", 2**31 - 1),
        ("Infinity", 2**31 - 1), ("0.5", 8000), ("0", 8000), ("-5", 8000), ("", 8000),
        ("text", 8000), ("NaN", 8000),
    ],
)  # fmt: skip
def test_a_time_limit_from_the_environment_is_whole_and_positive(text, ms):
    assert bound_ms(text, 8000) == ms
