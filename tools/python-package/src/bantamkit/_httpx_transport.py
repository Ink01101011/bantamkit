"""One request of `client.ts` over httpx: the `HttpTransport` of `clienthttp.ts` on Python.

`client` imports this when a client is built, so that what only reads the wire types does not load
an HTTP library.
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
from typing import Any
from urllib.request import getproxies

import httpx

from ._generated.client import PROXY_REFUSALS, _JsObject
from ._generated.clientaddress import usable_address as _usable_address
from ._generated.errors import BantamError

__all__ = ["HttpxTransport", "open_http"]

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


class HttpxTransport(_JsObject):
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


def open_http(seconds: float, transport: httpx.BaseTransport | None = None) -> HttpxTransport:
    """The transport of one client; `transport` is a caller's own, under httpx."""
    return HttpxTransport(_client(seconds, transport))
