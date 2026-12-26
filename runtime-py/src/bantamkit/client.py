"""The wire types, the `ModelClient` protocol and the OpenAI-compatible adapter.

#316 J105-PT30: every decision (what is sent, what is retried, when `response_format` is dropped,
what an answer means, each sentence) is `runtime-ts/src/client.ts`, compiled by crabpot
(`_generated/client.py`). This module is its Python surface: the wire types are the generated
classes with the dataclass protocol, `OpenAICompatible` takes Python's arguments, and one request is
httpx.
"""

from __future__ import annotations

import base64
import errno
import functools
import math
import re
import socket
import ssl
import threading
import time
import zlib
from dataclasses import dataclass, field
from typing import Any, Protocol
from urllib.request import getproxies

import httpx

from ._generated import client as _g
from ._generated.clientaddress import usable_address as _usable_address
from ._generated.errors import BantamError

__all__ = [
    "ADDRESS_REFUSAL",
    "API_KEY_REFUSAL",
    "BASE_URL_REFUSAL",
    "BODY_SNIPPET",
    "MEASURED",
    "PROXY_REFUSALS",
    "TRUNCATING_FINISH_REASONS",
    "UNCHECKED",
    "UNREPORTED",
    "VOID",
    "APIError",
    "BantamError",
    "Message",
    "ModelClient",
    "OpenAICompatible",
    "Response",
    "Tool",
    "ToolCall",
    "TransportError",
    "Usage",
]

# Through `_generated`, which says what to install where the runtime package is missing.
_JsObject = _g._JsObject

BODY_SNIPPET = _g.BODY_SNIPPET
API_KEY_REFUSAL = _g.API_KEY_REFUSAL
PROXY_REFUSALS = _g.PROXY_REFUSALS
BASE_URL_REFUSAL = _g.BASE_URL_REFUSAL
ADDRESS_REFUSAL = _g.ADDRESS_REFUSAL

TransportError = _g.TransportError
TransportError.__module__ = __name__
TransportError.__doc__ = (
    "HTTP-level failure after bounded retries; `__cause__` is httpx's error where there is one."
)
APIError = _g.APIError
APIError.__module__ = __name__
APIError.__doc__ = "Non-retryable, non-success response from the model endpoint."

# The four states of `Usage.prompt_tokens_verdict`; client.ts says what each one means.
MEASURED = _g.MEASURED
UNREPORTED = _g.UNREPORTED
VOID = _g.VOID
UNCHECKED = _g.UNCHECKED
TRUNCATING_FINISH_REASONS = frozenset(_g.TRUNCATING_FINISH_REASONS)


def _wire_type(generated: type, declared: type) -> Any:
    """`generated` itself, with the fields and defaults `declared` spells and the dataclass protocol
    (keyword arguments, `==`, `repr`, `dataclasses.replace`). The same class, not a subclass: what
    compiled code builds is then what a Python caller builds."""
    names = declared.__dict__.get("__annotations__") or declared.__annotations__
    for name in names:
        if name in declared.__dict__:
            setattr(generated, name, declared.__dict__[name])
    generated.__annotations__ = dict(names)
    generated.__doc__ = declared.__doc__
    generated.__module__ = __name__
    del generated.__init__  # `dataclass` keeps an `__init__` that is there
    return dataclass(generated)


class _ToolCall:
    """One tool call of an assistant message."""

    id: str
    name: str
    arguments: dict


class _Message:
    """One message of a transcript; `role` is "system", "user", "assistant" or "tool"."""

    role: str
    content: str | None = None
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_call_id: str | None = None


class _Tool:
    """A tool as a model is shown it; `parameters` is a JSON Schema."""

    name: str
    description: str
    parameters: dict


class _Usage:
    """The tokens of a call or of a sum of calls, and what may be concluded from them."""

    prompt_tokens: int = 0
    completion_tokens: int = 0
    #: What the endpoint said stopped the generation, verbatim, or `None` when it said nothing.
    finish_reason: str | None = None
    #: `MEASURED`, `VOID`, `UNCHECKED` or `UNREPORTED`; `None` where no response produced this.
    prompt_tokens_verdict: str | None = None


class _Response:
    """What a `chat` answers."""

    message: Message
    usage: Usage


ToolCall = _wire_type(_g.ToolCall, _ToolCall)
Message = _wire_type(_g.Message, _Message)
Tool = _wire_type(_g.Tool, _Tool)
Usage = _wire_type(_g.Usage, _Usage)
Response = _wire_type(_g.Response, _Response)

Usage.__add__ = lambda self, other: self.plus(other)


class ModelClient(Protocol):
    def chat(self, messages: list[Message], tools: list[Tool] | None = None) -> Response: ...


_NO_TIME = {errno.EINPROGRESS, errno.EAGAIN, errno.EWOULDBLOCK, errno.ETIMEDOUT, 10035, 10060}


def _failure_kind(error: httpx.RequestError) -> str:
    """Which of client.ts's kinds an httpx error is, by its class and the OS errors under it."""
    if isinstance(error, httpx.TimeoutException):
        return "timed-out"
    if isinstance(error, httpx.DecodingError):
        return "undecodable"
    under: BaseException | None = error
    while under is not None:
        if isinstance(under, (ssl.SSLEOFError, ssl.SSLZeroReturnError)):
            return "lost"
        if isinstance(under, ssl.SSLError):
            return "tls"
        if isinstance(under, socket.gaierror):
            return "unknown-host"
        if isinstance(under, ConnectionRefusedError):
            return "refused"
        if isinstance(under, ConnectionError):
            return "lost"
        if isinstance(under, OSError) and under.errno in _NO_TIME:
            return "timed-out"
        under = under.__cause__ or under.__context__
    if isinstance(error, (httpx.ReadError, httpx.WriteError, httpx.CloseError)):
        return "lost"
    # h11's two sentences for a peer that hung up; any other protocol error is a malformed answer.
    hung_up = ("Server disconnected", "peer closed connection")
    if isinstance(error, httpx.RemoteProtocolError) and str(error).startswith(hung_up):
        return "lost"
    return "other"


def _proxies_can_be_asked() -> bool:
    """The proxy variables as httpx reads them name addresses a request can be sent to: httpx itself
    takes a port out of range or a missing host, and fails at the first request."""
    found = getproxies()
    if "*" in (name.strip() for name in found.get("no", "").split(",")):
        return True
    named = [found[scheme] for scheme in ("http", "https", "all") if found.get(scheme)]
    return all(_usable_address(url if "://" in url else f"http://{url}") for url in named)


def _client(seconds: float, transport: httpx.BaseTransport | None = None) -> httpx.Client:
    """An `httpx.Client` that sends the headers Node's client sends. A proxy variable httpx cannot
    use is refused in client.ts's words, raised outside the `except`: httpx's own sentence, which
    would be its `__context__`, can quote a password."""
    fault = "address"
    try:
        client = httpx.Client(timeout=seconds, transport=transport)
    except ImportError:  # httpx without its `socks` extra
        fault = "socks"
    except (httpx.InvalidURL, ValueError):
        pass
    else:
        if transport is not None or _proxies_can_be_asked():
            for name in ("Accept", "Accept-Encoding", "User-Agent"):
                del client.headers[name]
            return client
        client.close()
    raise BantamError(PROXY_REFUSALS[fault])


class _Reached(Exception):
    """A limit of client.ts's `HttpLimits` was reached; `args[0]` is its `FailureKind`."""


# The most bytes given to a socket at once: the deadline is looked at in between.
_PIECE = 4096
_BLANK_LINE = re.compile(rb"\n\r?\n")
_CHUNK = re.compile(rb"([0-9A-Fa-f]+)[^\n]*\n")

# The `_Trace` of the request this thread waits for.
_waiting = threading.local()


@functools.cache
def _recording(kind: type) -> type:
    """httpcore's stream class `kind`, telling the waiting request what it reads and held to its
    limits."""

    def read(self: Any, max_bytes: int, timeout: float | None = None) -> bytes:
        trace = getattr(_waiting, "trace", None)
        if trace is None:
            return kind.read(self, max_bytes, timeout)
        data = kind.read(self, max_bytes, trace.left(timeout))
        trace.took(data)
        return data

    def write(self: Any, buffer: bytes, timeout: float | None = None) -> None:
        trace = getattr(_waiting, "trace", None)
        if trace is None:
            return kind.write(self, buffer, timeout)
        for at in range(0, len(buffer), _PIECE):
            kind.write(self, buffer[at : at + _PIECE], trace.left(timeout))

    return type(kind.__name__, (kind,), {"read": read, "write": write})


class _Trace(set):
    """The names of httpcore's events of one request (httpx's `trace` extension), the bytes that
    came for it, and what may still come: `most` bytes in all, until `until`."""

    def __init__(self, most: int, until: float) -> None:
        super().__init__()
        self.raw = bytearray()
        self.most = most
        self.until = until

    def __call__(self, name: str, info: dict) -> None:
        self.add(name)
        if name.endswith((".connect_tcp.complete", ".start_tls.complete")):
            # A new connection, or TLS on it: what a proxy answered to CONNECT is no answer.
            self.raw.clear()
            stream = info["return_value"]
            stream.__class__ = _recording(type(stream))

    def left(self, timeout: float | None) -> float | None:
        """How long the next step may take."""
        left = self.until - time.monotonic()
        if left <= 0:
            raise _Reached("deadline")
        if left == math.inf:
            return timeout
        return left if timeout is None else min(timeout, left)

    def took(self, data: bytes) -> None:
        self.raw += data
        if len(self.raw) > self.most:
            raise _Reached("too-large")

    def stale(self) -> bool:
        """The request went out on a kept connection, and not one byte of an answer came."""
        return (
            "http11.send_request_headers.started" in self
            and "connection.connect_tcp.started" not in self
            and not self.raw
        )


def _head(raw: bytearray) -> tuple[int, int]:
    """Where the head of the answer starts and ends, the interim (1xx) ones before it left out."""
    start = 0
    while (blank := _BLANK_LINE.search(raw, start)) is not None:
        if raw[start + 9 : start + 10] != b"1":
            return start, blank.end()
        start = blank.end()
    return start, len(raw)


def _heads_over(raw: bytearray, most: int) -> bool:
    """The status line and headers of the answer, as far as they came, take more than `most`."""
    start, end = _head(raw)
    return end - start > most


def _chunked_end(raw: bytearray, at: int) -> int:
    """Where a chunked body that starts at `at`, and that httpcore has read, ends: after the blank
    line of its trailers. -1 where that cannot be told."""
    while (size := _CHUNK.match(raw, at)) is not None:
        length = int(size[1], 16)
        at = size.end()
        if length == 0:
            while (line := raw.find(b"\n", at)) >= 0:
                blank = raw[at:line] in (b"", b"\r")
                at = line + 1
                if blank:
                    return at
            return -1
        at += length + 2
    return -1


def _settled(r: httpx.Response, seen: _Trace) -> None:
    """Closes the connection where the next answer read from it could be one nobody asked for: bytes
    came after the body, or the answer said its length in two ways (RFC 9112, 6.3)."""
    raw = seen.raw
    if not raw:  # a caller's own transport
        return
    end = _head(raw)[1]
    length = r.headers.get("content-length")
    coded = "transfer-encoding" in r.headers
    if r.status_code in (204, 304):  # no body, whatever it says
        clean = len(raw) == end
    elif coded:
        clean = length is None and _chunked_end(raw, end) == len(raw)
    else:
        clean = length is not None and length.isdecimal() and len(raw) == end + int(length)
    if not clean:
        _drop(r)


def _drop(r: httpx.Response) -> None:
    """Close the connection `r` came on."""
    stream = r.extensions.get("network_stream")
    if stream is not None:
        stream.close()


# More codings than this on one body are no answer (curl's number).
_MAX_CODINGS = 5


def _inflated(body: bytes, coding: str, most: int) -> bytes:
    """`body` without gzip or deflate, one byte over `most` at the most; what there is of one cut
    short."""
    if coding == "gzip":
        return zlib.decompressobj(zlib.MAX_WBITS | 16).decompress(body, most + 1)
    try:
        return zlib.decompressobj().decompress(body, most + 1)
    except zlib.error:  # deflate without its zlib header
        return zlib.decompressobj(-zlib.MAX_WBITS).decompress(body, most + 1)


def _decoded(body: bytes, coding: str, most: int, request: httpx.Request) -> bytes:
    """`body` without a coding httpx reads where its library is installed (Brotli, Zstandard), or as
    it is. Both make megabytes of a few bytes, so httpx is given few at a time."""
    pieces = (body[at : at + 64] for at in range(0, len(body), 64))
    headers = {"Content-Encoding": coding}
    layer = httpx.Response(200, headers=headers, content=pieces, request=request)
    out = bytearray()
    for piece in layer.iter_bytes():
        out += piece
        if len(out) > most:
            break
    return bytes(out)


def _unpacked(r: httpx.Response, body: bytes, most: int) -> bytes:
    """The body without its `Content-Encoding`; `_Reached` where a step makes more than `most`."""
    codings = r.headers.get("content-encoding", "").split(",")
    if len(codings) > _MAX_CODINGS:
        raise httpx.DecodingError("too many content codings", request=r.request)
    for coding in reversed(codings):
        name = coding.strip().lower()
        if name in ("gzip", "deflate"):
            try:
                body = _inflated(body, name, most)
            except zlib.error as error:
                raise httpx.DecodingError(str(error), request=r.request) from error
        elif name in ("br", "zstd"):
            body = _decoded(body, name, most, r.request)
        if len(body) > most:
            raise _Reached("too-large")
    return body


def _addressed(url: str, key: str) -> tuple[httpx.URL, str] | None:
    """The URL without its credentials, and the `Authorization` they or the key make. httpx would
    make the same header, but quotes the URL it is given in its log and in its errors' `request`.
    None where httpx cannot read the URL."""
    try:
        parsed = httpx.URL(url)
        user, password = parsed.username, parsed.password
        if not user and not password:
            return parsed, f"Bearer {key}"
        plain = f"{user}:{password}".encode()
        bare = parsed.copy_with(userinfo=b"")
    except (httpx.InvalidURL, UnicodeError):
        return None
    return bare, f"Basic {base64.b64encode(plain).decode()}"


class _HttpxTransport(_JsObject):
    """`clienthttp.ts`'s `HttpTransport` over an `httpx.Client`, whose pool lives between calls."""

    _js_own = _js_own_methods = frozenset({"send", "close"})

    def __init__(self, client: httpx.Client) -> None:
        self.client = client

    def send(self, url: str, key: str, payload: dict, limits: dict) -> dict[str, Any]:
        nothing = {"status": 0, "text": "", "content": b""}
        addressed = _addressed(url, key)
        if addressed is None:
            return {"failure": "address", "cause": None, **nothing}
        address, authorization = addressed
        headers = {"Authorization": authorization}
        until = time.monotonic() + limits["deadlineMs"] / 1000
        while True:
            seen = _waiting.trace = _Trace(limits["answerBytes"], until)
            try:
                r, content = self._answer(address, headers, payload, seen, limits)
                break
            except _Reached as reached:
                return {"failure": reached.args[0], "cause": None, **nothing}
            except (httpx.TransportError, httpx.DecodingError) as error:
                kind = _failure_kind(error)
                if kind == "timed-out" and time.monotonic() >= until:
                    return {"failure": "deadline", "cause": None, **nothing}
                # h11's sentence for a head, a trailer or a chunk's extension over its own limit.
                if kind == "other" and (
                    str(error) == "Receive buffer too long"
                    or _heads_over(seen.raw, limits["headerBytes"])
                ):
                    return {"failure": "headers", "cause": error, **nothing}
                # Each lap used up one kept connection the server had closed.
                if kind != "lost" or not seen.stale():
                    if len(str(key)) >= 8 and str(key) in str(error):
                        # h11 quotes the line it cannot read, and a server can send the key back.
                        error = httpx.RemoteProtocolError("the answer cannot be read")
                    return {"failure": kind, "cause": error, **nothing}
            except UnicodeError as error:
                # The payload's own is a subclass; this one is a host name's (idna).
                if isinstance(error, UnicodeEncodeError):
                    raise
                return {"failure": "address", "cause": None, **nothing}
            finally:
                _waiting.trace = None
        typed = {name: r.headers[name] for name in ("Content-Type",) if name in r.headers}
        encoding = r.default_encoding
        text = httpx.Response(200, headers=typed, content=content, default_encoding=encoding).text
        body = {"status": r.status_code, "text": text, "content": content}
        return {"failure": None, "cause": None, **body}

    def _answer(
        self, address: httpx.URL, headers: dict, payload: dict, seen: _Trace, limits: dict
    ) -> tuple[httpx.Response, bytes]:
        """One request and its whole answer, unpacked; `_Reached` at a limit, the connection
        closed."""
        most = limits["answerBytes"]
        steps = self.client.timeout
        timeout = httpx.Timeout(
            connect=seen.left(steps.connect),
            read=steps.read,
            write=steps.write,
            pool=seen.left(steps.pool),
        )
        with self.client.stream(
            "POST",
            address,
            headers=headers,
            json=payload,
            extensions={"trace": seen},
            timeout=timeout,
        ) as r:
            if r.is_stream_consumed:  # a caller's own transport gave the body with the answer
                content = r.read()
                if len(content) > most:
                    raise _Reached("too-large")
                return r, content
            packed = bytearray()
            for piece in r.iter_raw():
                packed += piece
                if len(packed) > most:
                    raise _Reached("too-large")
        if _heads_over(seen.raw, limits["headerBytes"]):
            _drop(r)
            raise _Reached("headers")
        _settled(r, seen)
        seen.raw.clear()
        try:
            return r, _unpacked(r, bytes(packed), most)
        except _Reached:
            _drop(r)
            raise

    def close(self) -> None:
        self.client.close()


def _open_http(seconds: float) -> _HttpxTransport:
    # The adapter of `openHttp`: the transport of a client that compiled code builds.
    return _HttpxTransport(_client(seconds))


class OpenAICompatible(_g.OpenAICompatible):
    """One adapter covers Ollama / vLLM / LM Studio / llama.cpp server / OpenRouter.

    `context_window` is the window the endpoint is configured with, DECLARED by the caller and never
    sent; it lets a `prompt_tokens` equal to it be called `VOID`. `seed` is sent only when set and
    may be written per run. `client.ts` documents both.

    `max_answer_bytes` (16 MiB, headers included, as the answer comes and again unpacked),
    `max_header_bytes` (100 KiB, never more) and `deadline` (seconds for one request, first byte to
    last: 1800, or twice `timeout` where that is longer) say what an endpoint may cost; past one,
    `chat` raises `TransportError` at once. `timeout` is each step's.
    """

    def __init__(
        self,
        base_url: str,
        model: str,
        api_key: str = "none",
        timeout: float = 60.0,
        max_retries: int = 3,
        transport: httpx.BaseTransport | None = None,
        seed: int | None = None,
        context_window: int | None = None,
        max_answer_bytes: int | None = None,
        max_header_bytes: int | None = None,
        deadline: float | None = None,
    ):
        options = {
            "apiKey": api_key,
            "maxRetries": max_retries,
            "seed": seed,
            "contextWindow": context_window,
            "timeoutMs": timeout * 1000 if isinstance(timeout, (int, float)) else math.inf,
            "maxAnswerBytes": max_answer_bytes,
            "maxHeaderBytes": max_header_bytes,
            "deadlineMs": None if deadline is None else deadline * 1000,
            "http": _HttpxTransport(_client(timeout, transport)),
        }
        super().__init__(base_url, model, options)

    @property
    def _http(self) -> httpx.Client:
        return self.http.client

    @_http.setter
    def _http(self, client: httpx.Client) -> None:
        self.http.client = client

    def close(self) -> None:
        """Release the underlying HTTP connection pool. Idempotent."""
        super().close()

    def __enter__(self) -> OpenAICompatible:
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def chat(
        self,
        messages: list[Message],
        tools: list[Tool] | None = None,
        response_format: dict | None = None,
    ) -> Response:
        options = {"tools": list(tools) if tools else None, "response_format": response_format}
        try:
            return super().chat(messages, options)
        except BantamError as error:
            cause = error.__dict__.get("cause")
            if isinstance(cause, BaseException):
                raise error from cause
            raise
