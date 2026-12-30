"""The end of stdin right behind the requests, on the real server over stdio.

What was read is carried out and answered (`mcpstdio._Taken`). `--suite wire` (`ends: ...`) asks
both servers the same; `runtime-ts/test/transport.test.mjs` has the port's half of the waits.
"""

import asyncio
import json
import os
import subprocess
import sys
import time

import pytest

pytest.importorskip("mcp")

from mcp.types import ErrorData, JSONRPCError, JSONRPCRequest, JSONRPCResponse  # noqa: E402

from bantamkit import mcpstdio  # noqa: E402

INIT = {
    "id": 0,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-11-25",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}


def _save(at: int, word: str) -> dict:
    arguments = {"type": "user", "name": word, "description": word, "body": f"the {word}"}
    params = {"name": "memory_save", "arguments": arguments}
    return {"id": at, "method": "tools/call", "params": params}


def _lines(*messages: dict) -> bytes:
    every = [INIT, {"method": "notifications/initialized"}, *messages]
    return b"".join(json.dumps({"jsonrpc": "2.0", **m}).encode() + b"\n" for m in every)


def _serve(home, stdout):
    return subprocess.Popen(
        [sys.executable, "-m", "bantamkit.mcpserver", "--store", str(home / "store")],
        stdin=subprocess.PIPE, stdout=stdout, stderr=subprocess.PIPE, cwd=home,
        env={**os.environ, "HOME": str(home), "USERPROFILE": str(home)},
    )  # fmt: skip


def _facts(home) -> list[str]:
    return sorted(p.stem for p in (home / "store" / "facts").glob("*.md"))


def test_the_calls_before_the_end_are_carried_out_and_answered(tmp_path):
    words = ["amber", "birch", "cedar", "dune", "elm"]
    data = _lines(*(_save(i + 1, word) for i, word in enumerate(words)))
    server = _serve(tmp_path, subprocess.PIPE)
    out, err = server.communicate(data[:-1], timeout=30)  # the last line has no line end
    answers = {f["id"]: f for f in map(json.loads, out.splitlines())}
    assert (server.returncode, err) == (0, b"")
    assert sorted(answers) == [0, 1, 2, 3, 4, 5]
    assert not any(answers[i + 1]["result"]["isError"] for i in range(5))
    assert _facts(tmp_path) == words


@pytest.mark.parametrize("ends", [True, False])
def test_a_client_that_reads_nothing_still_has_its_calls_carried_out(tmp_path, ends):
    read, write = os.pipe()
    server = _serve(tmp_path, write)
    os.close(write)
    os.close(read)
    server.stdin.write(_lines(_save(1, "amber"), _save(2, "birch")))
    server.stdin.flush()
    if ends:
        server.stdin.close()
    assert server.wait(timeout=30) == 0  # with stdin still open too
    assert server.stderr.read() == b""
    server.stderr.close()
    if not ends:
        server.stdin.close()
    assert _facts(tmp_path) == ["amber", "birch"]


def test_a_cancelled_call_is_not_waited_for(tmp_path):
    cancel = {"method": "notifications/cancelled", "params": {"requestId": 1}}
    server = _serve(tmp_path, subprocess.PIPE)
    began = time.monotonic()
    out, err = server.communicate(_lines(_save(1, "amber"), cancel, _save(2, "birch")), timeout=60)
    took = time.monotonic() - began
    assert (server.returncode, err) == (0, b"")
    assert 2 in [json.loads(line)["id"] for line in out.splitlines()]
    assert took < mcpstdio.END_WAIT_S


class _Inner:
    async def send(self, item):
        pass


def _message(message):
    return mcpstdio.SessionMessage(message)


def _finish(steps, monkeypatch, wait=0.1):
    """Whether everything was finished, once `steps(taken, writes)` ran for one request in hand."""
    monkeypatch.setattr(mcpstdio, "END_WAIT_S", wait)

    async def run():
        taken = mcpstdio._Taken()
        writes = mcpstdio._Writes(_Inner(), taken)
        mcpstdio._WORKS_FOR.set(request := taken.take())
        await steps(taken, writes, request)
        return await asyncio.wait_for(taken.finish(), 20)

    return asyncio.run(run())


def test_a_request_nobody_finishes_is_given_up(monkeypatch):
    async def nothing(taken, writes, request):
        pass

    assert _finish(nothing, monkeypatch) is False


def test_an_answer_counts_once_it_is_written(monkeypatch):
    async def answer(taken, writes, request):
        await writes.send(_message(JSONRPCResponse(jsonrpc="2.0", id=1, result={})))

    async def answer_written(taken, writes, request):
        await answer(taken, writes, request)
        taken.written()

    assert _finish(answer, monkeypatch) is False
    assert _finish(answer_written, monkeypatch) is True


def test_a_request_that_asks_the_client_is_waited_for_only_once_it_is_answered(monkeypatch):
    async def ask(taken, writes, request):
        await writes.send(
            _message(JSONRPCRequest(jsonrpc="2.0", id=7, method="sampling/createMessage"))
        )
        taken.written()

    async def ask_and_hear(taken, writes, request):
        await ask(taken, writes, request)
        taken.answered(7)

    assert _finish(ask, monkeypatch) is True
    assert _finish(ask_and_hear, monkeypatch) is False


def test_a_tool_that_runs_is_waited_for_past_the_limit(monkeypatch):
    async def tool(taken, writes, request):
        request.runs = True

        def end():
            request.runs = False
            taken.settle(request)

        asyncio.get_running_loop().call_later(0.5, end)

    assert _finish(tool, monkeypatch) is True


def test_the_reader_takes_what_is_there_once_nobody_reads_the_answers():
    """Two lines after `stop`, and then the end of the silence: stdin itself stays open."""
    read, write = os.pipe()

    async def run():
        lines = mcpstdio._DaemonLines(os.fdopen(read, encoding="utf-8"))
        got = []
        os.write(write, b"a\n")
        async for line in lines:
            got.append(line)
            if line == "a\n":
                lines.stop()
                os.write(write, b"b\nc\n")
        return got

    try:
        assert asyncio.run(asyncio.wait_for(run(), 20)) == ["a\n", "b\n", "c\n"]
    finally:
        os.close(write)


def test_the_waits_are_those_of_the_compiled_module() -> None:
    from bantamkit._generated import frames

    assert mcpstdio.END_WAIT_S * 1000 == frames.END_WAIT_MS
    assert mcpstdio.LAST_LINES_S * 1000 == frames.LAST_LINES_MS


def test_no_request_is_taken_while_the_client_is_owed_too_much():
    """It goes on when an answer is written, and a cancelled request is owed nothing."""
    from bantamkit._generated import frames

    most = int(frames.OWED_MAX_BYTES)

    async def waits(taken) -> bool:
        try:
            await asyncio.wait_for(taken.room(), 0.05)
        except TimeoutError:
            return True
        return False

    async def run():
        taken = mcpstdio._Taken()
        writes = mcpstdio._Writes(_Inner(), taken)
        text = "x" * (most // 2)
        for at in (1, 2):
            assert not await waits(taken)
            mcpstdio._WORKS_FOR.set(taken.take())
            result = {"content": [{"type": "text", "text": text}]}
            await writes.send(_message(JSONRPCResponse(jsonrpc="2.0", id=at, result=result)))
        assert await waits(taken)
        taken.written()
        assert not await waits(taken)
        taken.written()
        many = [taken.take() for _ in range(most // int(frames.OWED_EACH_BYTES) + 1)]
        assert await waits(taken)
        waiting = asyncio.ensure_future(taken.room())
        await asyncio.sleep(0)
        taken.settle(many[0])
        await asyncio.wait_for(waiting, 5)

    asyncio.run(run())


def test_ten_thousand_requests_before_the_first_read_are_all_answered(tmp_path):
    many = 10_000
    server = _serve(tmp_path, subprocess.PIPE)
    server.stdin.write(_lines(*({"id": at + 1, "method": "ping"} for at in range(many))))
    server.stdin.close()
    seen = {json.loads(line)["id"] for line in server.stdout}
    assert server.wait(timeout=60) == 0
    server.stdout.close()
    server.stderr.close()
    assert seen == set(range(many + 1))


def test_every_part_of_an_answer_counts_and_its_request_no_more():
    """A list of tools, an error that repeats what it was given, a long id: the frame's length."""
    from bantamkit._generated import frames

    text = "x" * 10_000
    error = ErrorData(code=-32602, message=text)

    async def run():
        for message in (
            JSONRPCResponse(jsonrpc="2.0", id=1, result={"tools": [{"description": text}]}),
            JSONRPCResponse(jsonrpc="2.0", id=text, result={}),
            JSONRPCError(jsonrpc="2.0", id=1, error=error),
        ):
            taken = mcpstdio._Taken()
            mcpstdio._WORKS_FOR.set(taken.take())
            await mcpstdio._Writes(_Inner(), taken).send(_message(message))
            assert len(text) < taken._bytes < len(text) + 200
            assert (len(taken._requests), taken._frames) == (0, 1)
        assert int(frames.OWED_EACH_BYTES) > 200

    asyncio.run(run())


def test_the_end_of_stdin_is_seen_while_the_client_is_owed_too_much(monkeypatch):
    """The lines read ahead are given up when nobody reads, and carried out when somebody does."""
    from bantamkit._generated import frames

    monkeypatch.setattr(mcpstdio, "END_WAIT_S", 0.3)
    ping = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}) + "\n"

    async def run(reads):
        read, write = os.pipe()
        os.write(write, (ping * 3).encode())
        os.close(write)
        taken, left, got = mcpstdio._Taken(), [], []
        reader = mcpstdio._DaemonLines(os.fdopen(read, encoding="utf-8"), taken.end)
        lines = mcpstdio._Lines(reader, frozenset(), taken, lambda: left.append(True))
        lines.write_stream = _Inner()
        taken.sent(int(frames.OWED_MAX_BYTES))
        if reads:
            asyncio.get_running_loop().call_later(0.1, taken.written)
        async for line in lines:
            got.append(line)
            taken.settle(mcpstdio._WORKS_FOR.get())
        return got, left

    began = time.monotonic()
    assert asyncio.run(asyncio.wait_for(run(False), 20)) == ([], [True])
    assert time.monotonic() - began < 2 * 0.3  # one wait, not one here and one in `finish`
    assert asyncio.run(asyncio.wait_for(run(True), 20)) == ([ping] * 3, [])


def test_no_more_than_the_limit_is_read_ahead():
    from bantamkit._generated import frames

    line = "x" * 99_999 + "\n"
    taken = []

    def text():
        for at in range(40):
            taken.append(at)
            yield line

    async def run():
        ended = []
        lines = aiter(mcpstdio._DaemonLines(text(), lambda: ended.append(True)))
        assert await anext(lines) == line
        await asyncio.sleep(0.3)
        assert len(taken) == int(frames.AHEAD_MAX_BYTES) // len(line) + 2
        assert ended == []
        assert [got async for got in lines] == [line] * 39
        assert ended == [True]

    asyncio.run(asyncio.wait_for(run(), 20))
