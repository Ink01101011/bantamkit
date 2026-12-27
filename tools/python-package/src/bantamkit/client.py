"""The wire types, the `ModelClient` protocol and the OpenAI-compatible adapter.

#316 J105-PT30: every decision (what is sent, what is retried, when `response_format` is dropped,
what an answer means, each sentence) is `runtime-ts/src/client.ts`, compiled by crabpot
(`_generated/client.py`). This module is its Python surface: the wire types are the generated
classes with the dataclass protocol, and `OpenAICompatible` takes Python's arguments. One request is
httpx: `_httpx_transport`.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

from ._generated import client as _g
from ._generated.errors import BantamError

if TYPE_CHECKING:
    import httpx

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

_compiled_init = APIError.__init__


def _api_error_init(self, status_code, body, *_):
    # In Python, so that a wrong call is refused in Python's words: code compiled with mypyc has
    # its own.
    _compiled_init(self, status_code, body)


_api_error_init.__name__ = "__init__"
_api_error_init.__qualname__ = "APIError.__init__"
_api_error_init.__module__ = _g.__name__
APIError.__init__ = _api_error_init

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


def _open_http(seconds: float, transport: httpx.BaseTransport | None = None) -> Any:
    # The adapter of `openHttp` too: the transport of a client that compiled code builds. Imported
    # here: most of what loads this module sends no request.
    from ._httpx_transport import open_http

    return open_http(seconds, transport)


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
            "http": _open_http(timeout, transport),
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
