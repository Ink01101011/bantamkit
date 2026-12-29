"""The stdio transport, with the frames the SDK drops answered (#148, #160).

WHY THIS EXISTS. The SDK's stdin reader hands a line it cannot read to the session as an exception
and nothing is ever sent back, so the client waits for ever: a lone surrogate in a tool argument
(#160), a line that is not JSON, JSON that is no JSON-RPC message (#148). So every line is decided
first, by `runtime-ts/src/mcp/frames.ts` (compiled to `_generated.frames`), which the port's
transport runs too: the line goes to the SDK byte for byte, or is answered here, or is dropped.

WHAT WAS READ IS CARRIED OUT AND ANSWERED (#316). The SDK cancels every request in hand when stdin
ends, so a `memory_save` followed at once by the end of stdin saved nothing. The end is therefore
held back from the SDK until the requests are answered (`_Taken`). The port does the same, by the
same rules (`runtime-ts/src/mcp/transport.ts`, `finish`): a request that waits for the client's own
answer is given up at once, and a wait in which nothing is finished ends after `END_WAIT_S`.

A CLIENT THAT READS NO ANSWERS IS NOT READ EITHER: above `OWED_MAX_BYTES` no line is carried out
until some answers are written (`_Taken.room`), by the same count as in the port. `AHEAD_MAX_BYTES`
are read ahead, so that the end of stdin is seen; an end behind more than that is not.

A HOST THAT CLOSED ITS READ END ENDS THE SESSION QUIETLY (job66/#181): exit 0, nothing on stderr,
the same as the port and the same as stdin EOF. Stdin is read on a DAEMON thread, because a blocking
`readline` on an anyio worker thread is one a cancelled task group must wait for.

PRIVATE SDK NAMES, ON PURPOSE. `_claim_fd`, `_open_stdin_diversion`, `_UnownedTextWrapper`
and `MCPServer._lowlevel_server` are not public API. They are what `stdio_server()` and
`run_stdio_async()` themselves use, the SDK is upper-capped in `runtime-py/pyproject.toml`
(CLAUDE.md), and passing our own stdin without the claim would leave fd 0 readable by every
child a handler spawns. A rename inside the cap fails at import or at first use, loudly.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import contextvars
import os
import sys
import threading
from collections import deque
from collections.abc import AsyncIterator, Callable, Mapping
from dataclasses import replace
from typing import Any

import anyio
import mcp_types as types
from mcp.server import stdio as _sdk_stdio
from mcp.shared.exceptions import MCPError
from mcp.shared.message import SessionMessage
from mcp_types.version import MODERN_PROTOCOL_VERSIONS

from ._generated import frames as _frames
from ._generated import lineage as _lineage
from ._generated._crabpot_adapters import from_js as _from_js

__all__ = [
    "lone_surrogate_argument",
    "serve_stdio",
]


#: The waits of `frames.ts`, in seconds: after the end of stdin, after the reader of stdout left,
#: and between two looks.
END_WAIT_S = _frames.END_WAIT_MS / 1000
LAST_LINES_S = _frames.LAST_LINES_MS / 1000
_POLL_S = _frames.POLL_MS / 1000


def lone_surrogate_argument(arguments: Any) -> str | None:
    """The refusal sentence for the first lone surrogate in `arguments`, or `None`."""
    return _frames.lone_surrogate_argument(_from_js(arguments))


class _Answer:
    """A frame `frames.ts` wrote, in the one place the SDK's writer asks a message for its JSON."""

    def __init__(self, text: str) -> None:
        self._text = text

    def model_dump_json(self, **_options: Any) -> str:
        return self._text


class _DaemonLines:
    """The lines of a text stream, read on a DAEMON thread (#181).

    `anyio.wrap_file` reads on a worker thread the task group has to wait for, so a session
    whose stdout broke could not end until stdin did. A daemon thread is abandoned instead.
    The thread blocks while more than `AHEAD_MAX_BYTES` wait for the loop. `on_end` is called when
    the stream has ended, which may be long before the last line is taken.
    """

    def __init__(self, text: Any, on_end: Callable[[], None] | None = None) -> None:
        self._text = text
        self._on_end = on_end
        self._stop: Callable[[], None] | None = None

    def stop(self) -> None:
        """Nobody reads the answers any more: take the lines that are there already, and end."""
        if self._stop is not None:
            self._stop()

    def __aiter__(self) -> AsyncIterator[str]:
        return self._lines()

    async def _lines(self) -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[str | None] = asyncio.Queue()
        ahead, room = 0, asyncio.Event()

        async def keep(line: str | None) -> None:
            nonlocal ahead
            queue.put_nowait(line)
            if line is None:
                if self._on_end is not None:
                    self._on_end()
                return
            ahead += len(line)
            while ahead > _frames.AHEAD_MAX_BYTES:
                room.clear()
                await room.wait()

        def hand(line: str | None) -> concurrent.futures.Future[None]:
            put = keep(line)
            try:
                return asyncio.run_coroutine_threadsafe(put, loop)
            except RuntimeError:  # the loop is closed, and an unused coroutine warns on stderr
                put.close()
                raise

        def pump() -> None:
            try:
                for line in self._text:
                    hand(line).result()
            except (OSError, ValueError, RuntimeError, concurrent.futures.CancelledError):
                pass  # the fd was released or the loop is gone: nobody is reading any more
            finally:
                try:
                    hand(None)
                except RuntimeError:
                    pass

        silence: asyncio.TimerHandle | None = None
        until = 0.0

        def close() -> None:
            if queue.empty():
                queue.put_nowait(None)
            else:
                wait()  # a line is there, and the loop has not taken it yet

        def wait() -> None:
            nonlocal silence
            if silence is not None:
                silence.cancel()
            silence = loop.call_later(LAST_LINES_S, close)

        def stop() -> None:
            nonlocal until
            until = loop.time() + END_WAIT_S
            wait()

        self._stop = stop
        threading.Thread(target=pump, name="bantamkit-stdin", daemon=True).start()
        try:
            while (line := await queue.get()) is not None:
                ahead -= len(line)
                room.set()
                if silence is not None:
                    if loop.time() > until:
                        return
                    wait()
                yield line
        finally:
            self._stop = None
            if silence is not None:
                silence.cancel()


class _Request:
    """One request that was handed to the SDK and is not answered yet."""

    __slots__ = ("asked", "runs")

    def __init__(self) -> None:
        #: The id of the question it put to the client (`sampling/createMessage`), while it waits.
        self.asked: Any = None
        #: Whether it runs a tool or reads a resource: work of this process, which ends by itself
        #: and which neither runtime can stop.
        self.runs = False


#: The request a task works for. The SDK starts a handler in the context its message was sent in, so
#: what `_Lines` sets for a line is what `_guard` and `_Writes` read for its request.
_WORKS_FOR: contextvars.ContextVar[_Request | None] = contextvars.ContextVar(
    "bantamkit_request", default=None
)
_OWN_WORK = frozenset({"tools/call", "resources/read"})


class _Taken:
    """What the client is still owed: the requests in hand, and the frames not yet written."""

    def __init__(self) -> None:
        self._requests: set[_Request] = set()
        self._frames = 0
        self._bytes = 0
        self._sizes: deque[int] = deque()
        self._finished = 0
        self._eased = anyio.Event()
        self._ended = False

    def take(self) -> _Request:
        request = _Request()
        self._requests.add(request)
        return request

    def settle(self, request: _Request | None) -> None:
        """`request` is answered, or was cancelled and never will be."""
        if request in self._requests:
            self._requests.discard(request)
            self._finished += 1
            self._ease()

    def answered(self, asked: Any) -> None:
        """The client answered the question `asked`: the request that put it goes on."""
        for request in self._requests:
            if request.asked == asked:
                request.asked = None

    def sent(self, size: int = 0) -> None:
        self._frames += 1
        self._bytes += size
        self._sizes.append(size)

    def written(self, *, never: bool = False) -> None:
        """The oldest frame is written; with `never` the newest one, which will not be."""
        self._frames -= 1
        if self._sizes:
            self._bytes -= self._sizes.pop() if never else self._sizes.popleft()
        self._finished += 1
        self._ease()

    def _crowded(self) -> bool:
        each = (len(self._requests) + self._frames) * _frames.OWED_EACH_BYTES
        return self._bytes + each > _frames.OWED_MAX_BYTES

    def _ease(self) -> None:
        if not self._eased.is_set() and not self._crowded():
            self._eased.set()

    def end(self) -> None:
        """Stdin has ended: from now on nobody is waited for without a limit."""
        self._ended = True
        self._eased.set()

    async def room(self) -> bool:
        """Wait while the client is owed too much to carry out another request. False: stdin has
        ended, and nothing was finished for `END_WAIT_S`."""
        while self._crowded():
            if self._ended:
                return await self._until(lambda owed: not self._crowded())
            self._eased = anyio.Event()
            await self._eased.wait()
        return True

    async def finish(self) -> bool:
        """Wait until the client is owed nothing. False: nothing was finished for `END_WAIT_S`."""
        return await self._until(lambda owed: not owed and self._frames <= 0)

    async def _until(self, done: Callable[[list[_Request]], bool]) -> bool:
        finished, since = self._finished, anyio.current_time()
        while True:
            owed = [r for r in self._requests if r.asked is None]
            if done(owed):
                return True
            if self._finished != finished or any(r.runs for r in owed):
                finished, since = self._finished, anyio.current_time()
            elif anyio.current_time() - since > END_WAIT_S:
                return False
            await anyio.sleep(_POLL_S)


class _Lines:
    """The SDK's stdin, less the lines `frames.ts` answers or drops (#148, #160)."""

    def __init__(
        self, inner: Any, tools: frozenset[str], taken: _Taken | None = None, leave: Any = None
    ) -> None:
        self._inner = inner
        self._serves = lambda name, *_: name in tools
        self._taken = _Taken() if taken is None else taken
        self._waits = taken is not None  # else nobody answers what these lines hold
        self._leave = leave
        self.write_stream: Any = None

    def __aiter__(self) -> AsyncIterator[str]:
        return self._lines()

    async def _lines(self) -> AsyncIterator[str]:
        waited = True
        async for line in self._inner:
            if self.write_stream is None:
                yield line
                continue
            waited = await self._taken.room()
            if not waited:  # that was the wait of `finish` already
                break
            decision = _frames.decide_frame(line, self._serves)
            if decision["act"] == "pass":
                kind = decision["kind"]
                _WORKS_FOR.set(self._taken.take() if kind == "request" else None)
                if kind in ("response", "error"):
                    self._taken.answered(decision["members"]["id"])
                yield line
            elif decision["act"] == "answer":
                await self.write_stream.send(SessionMessage(_Answer(decision["frame"])))  # type: ignore[arg-type]
        finished = waited and (not self._waits or await self._taken.finish())
        if not finished and self._leave is not None:
            self._leave()


def _guard(arguments_of: dict[str, list[str]], taken: _Taken) -> Any:
    """The middleware that asks `runtime-ts/src/mcp/lineage.ts` about each request first (F23).

    The port asks the same code, so the version negotiated, the refusals and the order of the keys
    are one answer whatever the two SDKs do. One guard serves one connection. A connection of the
    2026-07-28 protocol, which only this SDK speaks, is left to the SDK, and so is a notification.
    """
    session = {"opened": False, "accepted": False}

    async def guard(ctx: Any, call_next: Any) -> Any:
        request = _WORKS_FOR.get()
        if request is None:
            return await decided(ctx, call_next)
        request.runs = ctx.method in _OWN_WORK
        try:
            return await decided(ctx, call_next)
        finally:
            request.runs = False
            # The client cancelled it, and a cancelled request is not answered. The tool that ran to
            # its end in a worker thread returns here as if nothing had happened.
            if anyio.current_effective_deadline() == float("-inf"):
                taken.settle(request)

    async def decided(ctx: Any, call_next: Any) -> Any:
        if ctx.request_id is None or ctx.protocol_version in MODERN_PROTOCOL_VERSIONS:
            return await call_next(ctx)
        params = None if ctx.params is None else dict(ctx.params)
        decision = _lineage.decide_request(ctx.method, params, False, arguments_of, session)
        if decision["act"] == "refuse":
            refused = decision["error"]
            answer = MCPError(refused["code"], refused["message"])
            if refused["hasData"]:
                # Set, even to `None`: the frame then carries the `data` member the port's has.
                answer.error = types.ErrorData(
                    code=refused["code"], message=refused["message"], data=refused["data"]
                )
            raise answer
        result = await call_next(replace(ctx, params=decision["params"]))
        if not isinstance(result, Mapping):
            return result
        return _lineage.ordered_result(ctx.method, result)

    return guard


class _Writes:
    """The SDK's write stream, with `"_meta": {}` kept on `sampling/createMessage` (#268).

    `mcp` 2.0.x set `params["_meta"]` on every request it sent (`mcp/shared/
    jsonrpc_dispatcher.py`, ~line 362), so the 0.37.2 server's one server-to-client request,
    `sampling/createMessage` (`mcpserver._sample`), carried `"_meta": {}`. 2.3.0 writes it only
    when non-empty and otherwise pops it (`jsonrpc_dispatcher.py:394-397`), so passing
    `_meta={}` from the caller cannot keep it. The port sends it on purpose
    (`runtime-ts/src/mcp/sampling.ts`) and `--suite skill-propose` (`wire sampled`)
    compares the request. Here, after the dispatcher, a `sampling/createMessage` request whose
    params lack `_meta` gets `"_meta": {}` as the first key, where the port puts it; every other
    frame passes through untouched.

    Dropping the empty `_meta`, as the SDK now does, is a wire change that has to land in BOTH
    runtimes together with the conformance case; it is a deliberate follow-up to #268, not a
    bug in this class.

    Every frame passes here, so it is also counted here for `_Taken`: an answer settles its request,
    and a question to the client makes its request one that waits.
    """

    def __init__(self, inner: Any, taken: _Taken) -> None:
        self._inner = inner
        self._taken = taken

    async def send(self, item: SessionMessage) -> None:
        msg = item.message
        request = _WORKS_FOR.get()
        if request is not None and isinstance(msg, types.JSONRPCRequest):
            request.asked = msg.id
        if (
            isinstance(msg, types.JSONRPCRequest)
            and msg.method == "sampling/createMessage"
            and isinstance(msg.params, dict)
            and "_meta" not in msg.params
        ):
            msg.params = {"_meta": {}, **msg.params}
        answers = isinstance(msg, types.JSONRPCResponse | types.JSONRPCError)
        try:
            # What the SDK's writer would do, done here: the length counts while the frame waits.
            text = msg.model_dump_json(by_alias=True, exclude_unset=True)
            self._taken.sent(len(text))
        finally:
            if answers:  # its frame counts now, and not the request too
                self._taken.settle(request)
        try:
            await self._inner.send(replace(item, message=_Answer(text)))  # type: ignore[arg-type]
        except BaseException:
            self._taken.written(never=True)
            raise

    async def aclose(self) -> None:
        await self._inner.aclose()

    async def __aenter__(self) -> _Writes:
        await self._inner.__aenter__()
        return self

    async def __aexit__(self, *exc: Any) -> bool | None:
        return await self._inner.__aexit__(*exc)


def _frames_out(buffer: Any) -> Any:
    """The text layer frames are written through. LF on every platform, as the port writes and as
    MCP's stdio transport delimits messages; the default would be CRLF on Windows."""
    return _sdk_stdio._UnownedTextWrapper(buffer, encoding="utf-8", newline="\n")


class _Stdout:
    """`text`, the frames' stream, once its reader may leave (#181): the session then ends, and what
    is still written goes nowhere. `flush` ends each frame, as the SDK's writer calls it."""

    def __init__(self, text: Any, written: Callable[[], None], left: Callable[[], None]) -> None:
        self._text = text
        self._written = written
        self._left = left

    def write(self, frame: str) -> int:
        with self._reader():
            return int(self._text.write(frame))
        return len(frame)

    def flush(self) -> None:
        with self._reader():
            self._text.flush()
        self._written()

    @contextlib.contextmanager
    def _reader(self) -> Any:
        try:
            yield
        except (BrokenPipeError, ConnectionResetError):
            _quiet_dead_pipe(self._text)
            self._left()


async def serve_stdio(server: Any, *, leave: Callable[[], None] | None = None) -> None:
    """`server.run_stdio_async()`, with the reader wrapped (see the module docstring) and the
    writer wrapped (`_Writes`).

    `leave` is called when stdin has ended and the requests still in hand did not finish within
    `END_WAIT_S`. Without it they are cancelled, and a worker thread of theirs is waited for.
    """
    tools = frozenset(tool.name for tool in await server.list_tools())
    buffer, release = _sdk_stdio._claim_fd(0, sys.stdin, "rb", _sdk_stdio._open_stdin_diversion)
    out_buffer, out_release = None, None
    try:
        text = _sdk_stdio._UnownedTextWrapper(buffer, encoding="utf-8", errors="replace")
        loop = asyncio.get_running_loop()
        taken = _Taken()
        reader = _DaemonLines(text, taken.end)
        lines = _Lines(reader, tools, taken, leave)
        # fd 1 is claimed HERE, exactly as `stdio_server()` claims it when handed no stdout, so
        # the buffer the frames go through is one this function can reach afterwards (#181,
        # J90-P8F: `_quiet_dead_pipe`).
        out_buffer, out_release = _sdk_stdio._claim_fd(1, sys.stdout, "wb", _stdout_diversion)
        frames = _Stdout(
            _frames_out(out_buffer),
            lambda: loop.call_soon_threadsafe(taken.written),
            lambda: loop.call_soon_threadsafe(reader.stop),
        )
        stdout: Any = anyio.wrap_file(frames)  # type: ignore[call-overload]
        async with _sdk_stdio.stdio_server(stdin=lines, stdout=stdout) as (  # type: ignore[arg-type]
            read_stream,
            write_stream,
        ):
            writes = _Writes(write_stream, taken)
            lines.write_stream = writes
            lowlevel = server._lowlevel_server
            # `experimental: {}` is advertised on purpose; the port declares it too
            # (runtime-ts/src/mcp/server.ts). `mcp` 2.0.x defaulted a missing argument to `{}`;
            # 2.3.0 passes `None` through and the key vanishes from `initialize` (#268).
            options = lowlevel.create_initialization_options(experimental_capabilities={})
            prompts = {
                p.name: [a.name for a in p.arguments or []] for p in await server.list_prompts()
            }
            # Behind the SDK's telemetry, before its other middleware: that one refuses a
            # `requestState`, a member of a protocol this connection does not speak.
            lowlevel.middleware.insert(1, _guard(prompts, taken))
            await lowlevel.run(read_stream, writes, options)
    finally:
        if out_release is not None:
            out_release()
        if release is not None:
            release()


def _stdout_diversion() -> int:
    """Where fd 1 points while the wire is served: stderr, else the null device (the SDK's rule)."""
    try:
        return os.dup(2)
    except OSError:
        return os.open(os.devnull, os.O_WRONLY)


def _quiet_dead_pipe(out_buffer: Any) -> None:
    """Let the frame a closed pipe refused die with the session, silently, on every CPython.

    The write that raised `BrokenPipeError` left its bytes in `out_buffer`, and the interpreter
    flushes that buffer once more when it finalizes the object, which fails the same way. 3.12
    ignored a failed `close()` in the `IOBase` finalizer; 3.13 reports it through
    `sys.unraisablehook` (gh-62948), so the server left with `Exception ignored in:
    <_io.BufferedWriter name=7>` / `BrokenPipeError: [Errno 32] Broken pipe` on stderr where the
    port, and 3.12, leave nothing (`--suite wire`, `j66-3`). The pipe is gone and no reader can
    ever have these bytes, so the descriptor under the buffer is pointed at the null device and
    the buffer flushed into it: nothing is left for the finalizer to fail on.
    """
    if out_buffer is None:
        return
    try:
        fd = out_buffer.fileno()
        null = os.open(os.devnull, os.O_WRONLY)
    except (OSError, ValueError):
        return
    try:
        os.dup2(null, fd)
    except OSError:
        return
    finally:
        os.close(null)
    with contextlib.suppress(OSError, ValueError):
        out_buffer.flush()
