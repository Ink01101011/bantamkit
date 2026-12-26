import dataclasses
import errno
import gzip
import json
import pickle
import socket
import ssl
import sys
import threading
import time
import traceback
from base64 import b64encode
from unittest import mock

import httpx
import pytest

from bantamkit.client import (
    ADDRESS_REFUSAL,
    PROXY_REFUSALS,
    APIError,
    BantamError,
    Message,
    OpenAICompatible,
    Response,
    Tool,
    ToolCall,
    TransportError,
    Usage,
)


def test_user_message_wire_format():
    assert Message(role="user", content="hi").to_wire() == {"role": "user", "content": "hi"}


def test_assistant_tool_call_wire_format():
    msg = Message(
        role="assistant",
        content=None,
        tool_calls=[ToolCall(id="c1", name="lookup", arguments={"item": "widget"})],
    )
    wire = msg.to_wire()
    assert wire["tool_calls"] == [
        {
            "id": "c1",
            "type": "function",
            "function": {"name": "lookup", "arguments": '{"item": "widget"}'},
        }
    ]


def test_tool_result_wire_format():
    wire = Message(role="tool", content="42", tool_call_id="c1").to_wire()
    assert wire == {"role": "tool", "content": "42", "tool_call_id": "c1"}


def test_tool_wire_format():
    tool = Tool(name="lookup", description="d", parameters={"type": "object"})
    assert tool.to_wire() == {
        "type": "function",
        "function": {"name": "lookup", "description": "d", "parameters": {"type": "object"}},
    }


def test_usage_addition():
    total = Usage(10, 5) + Usage(3, 2)
    assert (total.prompt_tokens, total.completion_tokens) == (13, 7)


def test_response_holds_message_and_usage():
    r = Response(message=Message(role="assistant", content="ok"), usage=Usage())
    assert r.message.content == "ok" and r.usage.prompt_tokens == 0


# ---- OpenAICompatible lifecycle + retry backoff ----

OK_BODY = {"choices": [{"message": {"content": "hi"}}], "usage": {"prompt_tokens": 1}}


def ok_transport():
    return httpx.MockTransport(lambda request: httpx.Response(200, json=OK_BODY))


def make_client(transport, **kwargs):
    return OpenAICompatible(base_url="http://endpoint/v1", model="m", transport=transport, **kwargs)


def test_close_closes_the_underlying_http_client():
    client = make_client(ok_transport())
    assert client.chat([Message(role="user", content="x")]).message.content == "hi"
    client.close()
    assert client._http.is_closed


def test_close_is_idempotent():
    client = make_client(ok_transport())
    client.close()
    client.close()
    assert client._http.is_closed


def test_context_manager_yields_client_and_closes_on_exit():
    with make_client(ok_transport()) as client:
        assert isinstance(client, OpenAICompatible)
        assert client.chat([Message(role="user", content="x")]).message.content == "hi"
        assert not client._http.is_closed
    assert client._http.is_closed


def test_context_manager_closes_even_when_the_body_raises():
    client = make_client(ok_transport())
    with pytest.raises(ZeroDivisionError), client:
        raise ZeroDivisionError("boom")
    assert client._http.is_closed


def test_no_backoff_sleep_after_the_final_failed_attempt(monkeypatch):
    """Each retry waits, but the attempt that gives up must not sleep before raising."""
    sleeps: list[float] = []
    monkeypatch.setattr("bantamkit.client.time.sleep", sleeps.append)
    requests: list[httpx.Request] = []

    def handler(request):
        requests.append(request)
        return httpx.Response(503, text="down")

    client = make_client(httpx.MockTransport(handler), max_retries=3)
    with pytest.raises(TransportError):
        client.chat([Message(role="user", content="x")])

    assert len(requests) == 3
    assert sleeps == [0.5, 1.0]  # one fewer sleep than attempts


def test_backoff_sleeps_between_a_failure_and_a_later_success(monkeypatch):
    sleeps: list[float] = []
    monkeypatch.setattr("bantamkit.client.time.sleep", sleeps.append)
    responses = [httpx.Response(503, text="down"), httpx.Response(200, json=OK_BODY)]

    client = make_client(httpx.MockTransport(lambda request: responses.pop(0)), max_retries=3)
    assert client.chat([Message(role="user", content="x")]).message.content == "hi"
    assert sleeps == [0.5]


# ---- seed passthrough ----


def capturing_transport(bodies):
    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json=OK_BODY)

    return httpx.MockTransport(handler)


def test_seed_is_absent_from_the_payload_by_default():
    bodies = []
    client = make_client(capturing_transport(bodies))
    client.chat([Message(role="user", content="x")])
    assert "seed" not in bodies[0]


def test_seed_is_sent_when_set_on_the_client():
    bodies = []
    client = make_client(capturing_transport(bodies), seed=1234567890)
    client.chat([Message(role="user", content="x")])
    assert bodies[0]["seed"] == 1234567890


def test_seed_assigned_after_construction_reaches_the_next_request():
    """The eval harness pins one seed per run on an already-built client."""
    bodies = []
    client = make_client(capturing_transport(bodies))
    client.seed = 7
    client.chat([Message(role="user", content="x")])
    client.seed = None
    client.chat([Message(role="user", content="y")])
    assert bodies[0]["seed"] == 7
    assert "seed" not in bodies[1]


def test_seed_does_not_disturb_the_rest_of_the_payload():
    bodies = []
    client = make_client(capturing_transport(bodies), seed=42)
    tool = Tool(name="lookup", description="d", parameters={"type": "object"})
    client.chat([Message(role="user", content="x")], tools=[tool])
    assert bodies[0]["model"] == "m"
    assert bodies[0]["messages"] == [{"role": "user", "content": "x"}]
    assert bodies[0]["tools"] == [tool.to_wire()]


# ---- P2: response_format passthrough + 400-fallback memo ----

RF = {"type": "json_schema", "json_schema": {"name": "output", "schema": {"type": "object"}}}


def test_response_format_is_absent_from_the_payload_by_default():
    bodies = []
    client = make_client(capturing_transport(bodies))
    client.chat([Message(role="user", content="x")])
    assert "response_format" not in bodies[0]
    assert client._response_format_unsupported is False


def test_response_format_is_sent_verbatim_when_given():
    bodies = []
    client = make_client(capturing_transport(bodies))
    client.chat([Message(role="user", content="x")], response_format=RF)
    assert bodies[0]["response_format"] == RF


def test_four_hundred_retries_once_without_response_format_and_memoizes(monkeypatch):
    """The single 400-retry is the capability detection: no probe, no allowlist."""
    sleeps: list[float] = []
    monkeypatch.setattr("bantamkit.client.time.sleep", sleeps.append)
    bodies = []

    def handler(request):
        body = json.loads(request.content)
        bodies.append(body)
        if "response_format" in body:
            return httpx.Response(400, text="unsupported parameter")
        return httpx.Response(200, json=OK_BODY)

    client = make_client(httpx.MockTransport(handler))
    assert client.chat([Message(role="user", content="x")], response_format=RF).message.content
    assert len(bodies) == 2
    assert "response_format" in bodies[0] and "response_format" not in bodies[1]
    assert client._response_format_unsupported is True
    assert sleeps == []  # the fallback is not a transport retry


def test_four_hundred_fallback_does_not_consume_the_retry_budget():
    bodies = []

    def handler(request):
        body = json.loads(request.content)
        bodies.append(body)
        if "response_format" in body:
            return httpx.Response(400, text="unsupported parameter")
        return httpx.Response(200, json=OK_BODY)

    client = make_client(httpx.MockTransport(handler), max_retries=1)
    assert client.chat([Message(role="user", content="x")], response_format=RF).message.content
    assert len(bodies) == 2


def test_four_hundred_without_response_format_still_raises_api_error():
    client = make_client(httpx.MockTransport(lambda request: httpx.Response(400, text="bad")))
    with pytest.raises(APIError) as excinfo:
        client.chat([Message(role="user", content="x")])
    assert excinfo.value.status_code == 400
    assert client._response_format_unsupported is False


def test_four_hundred_surviving_the_fallback_raises_api_error():
    """A 400 that is not about response_format must still be a real error."""
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(400, text="bad request")

    client = make_client(httpx.MockTransport(handler))
    with pytest.raises(APIError):
        client.chat([Message(role="user", content="x")], response_format=RF)
    assert len(bodies) == 2
    assert client._response_format_unsupported is True


def test_response_format_does_not_disturb_the_rest_of_the_payload():
    bodies = []
    client = make_client(capturing_transport(bodies), seed=42)
    tool = Tool(name="lookup", description="d", parameters={"type": "object"})
    client.chat([Message(role="user", content="x")], tools=[tool], response_format=RF)
    assert bodies[0]["model"] == "m" and bodies[0]["seed"] == 42
    assert bodies[0]["tools"] == [tool.to_wire()]
    assert bodies[0]["messages"] == [{"role": "user", "content": "x"}]


def test_single_attempt_client_never_sleeps(monkeypatch):
    sleeps: list[float] = []
    monkeypatch.setattr("bantamkit.client.time.sleep", sleeps.append)

    client = make_client(
        httpx.MockTransport(lambda request: httpx.Response(500, text="boom")), max_retries=1
    )
    with pytest.raises(TransportError):
        client.chat([Message(role="user", content="x")])
    assert sleeps == []


# ---- RB-P53 site S4: a cut generation and a clamped prompt are visible ----
#
# These guard the CLASSIFIER's logic and nothing else. RB-P28: the suite is not evidence,
# and the evidence that this repository is fixed is
# `docs/eval-data/2026-08-19-truncation-visibility-field-measurement.py`, run outside
# pytest. No node here asserts a fact about this repository or about any endpoint.


def _completion(finish_reason, prompt_tokens):
    return {
        "choices": [
            {"finish_reason": finish_reason, "message": {"content": "hi"}},
        ],
        "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": 3},
    }


def _usage_for(finish_reason="stop", prompt_tokens=10, **kwargs):
    transport = httpx.MockTransport(
        lambda request: httpx.Response(200, json=_completion(finish_reason, prompt_tokens))
    )
    with make_client(transport, **kwargs) as client:
        return client.chat([Message(role="user", content="x")]).usage


def test_the_endpoints_finish_reason_is_carried_back():
    assert _usage_for(finish_reason="length").finish_reason == "length"
    assert _usage_for(finish_reason="length").truncated is True


def test_a_finished_generation_is_not_reported_as_cut():
    assert _usage_for(finish_reason="stop").finish_reason == "stop"
    assert _usage_for(finish_reason="stop").truncated is False


def test_a_reply_that_states_no_finish_reason_carries_none():
    """An endpoint that omits the field says nothing, and `None` is not `"stop"`."""
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=OK_BODY))
    with make_client(transport) as client:
        usage = client.chat([Message(role="user", content="x")]).usage
    assert usage.finish_reason is None and usage.truncated is False


def test_prompt_tokens_at_the_declared_window_are_void():
    assert _usage_for(prompt_tokens=4096, context_window=4096).prompt_tokens_verdict == "VOID"


def test_prompt_tokens_below_the_declared_window_are_measured():
    assert _usage_for(prompt_tokens=4095, context_window=4096).prompt_tokens_verdict == "MEASURED"


def test_an_undeclared_window_leaves_prompt_tokens_unchecked_not_measured():
    """RB-P51: unmeasured is a verdict, and it is a different one from MEASURED."""
    assert _usage_for(prompt_tokens=4096).prompt_tokens_verdict == "UNCHECKED"


def _usage_for_body(body, **kwargs):
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=body))
    with make_client(transport, **kwargs) as client:
        return client.chat([Message(role="user", content="x")]).usage


@pytest.mark.parametrize(
    "usage_field",
    [
        pytest.param({}, id="no-usage-key-at-all"),
        pytest.param({"usage": None}, id="usage-is-null"),
        pytest.param({"usage": {}}, id="usage-is-empty"),
        pytest.param({"usage": {"completion_tokens": 3}}, id="usage-omits-prompt-tokens"),
        pytest.param({"usage": {"prompt_tokens": None}}, id="prompt-tokens-is-null"),
    ],
)
def test_a_reply_that_reports_no_prompt_tokens_is_unreported_and_never_measured(usage_field):
    """RB-P51 inside the code written to honour RB-P51.

    Before this state existed the classifier read `usage.get("prompt_tokens", 0)`, so the
    emptiest possible response produced 0, compared unequal to any declared window, and
    fell to the `else` arm as `MEASURED` -- while the module says MEASURED is the only
    verdict that licenses arithmetic. The zero is this module's default, not a number any
    endpoint sent, and a total built from it is short by an unknown amount.
    """
    body = {"choices": [{"message": {"content": "hi"}}]}
    body.update(usage_field)
    usage = _usage_for_body(body, context_window=4096)
    assert usage.prompt_tokens_verdict == "UNREPORTED"
    assert usage.prompt_tokens == 0


def test_a_reported_zero_is_not_the_same_as_an_unreported_one():
    """The null control on the same field: 0 is a measurement when the endpoint sent it."""
    body = {"choices": [{"message": {"content": "hi"}}], "usage": {"prompt_tokens": 0}}
    assert _usage_for_body(body, context_window=4096).prompt_tokens_verdict == "MEASURED"


def test_an_unreported_call_outranks_every_other_verdict_in_a_sum():
    measured = _usage_for(prompt_tokens=10, context_window=4096)
    void = _usage_for(prompt_tokens=4096, context_window=4096)
    unchecked = _usage_for(prompt_tokens=10)
    unreported = _usage_for_body(
        {"choices": [{"message": {"content": "hi"}}]}, context_window=4096
    )
    assert (measured + unreported).prompt_tokens_verdict == "UNREPORTED"
    assert (unreported + measured).prompt_tokens_verdict == "UNREPORTED"
    assert (void + unreported).prompt_tokens_verdict == "UNREPORTED"
    assert (unchecked + unreported).prompt_tokens_verdict == "UNREPORTED"


def test_a_void_call_poisons_the_sum_it_is_added_to():
    measured = _usage_for(prompt_tokens=10, context_window=4096)
    void = _usage_for(prompt_tokens=4096, context_window=4096)
    assert (measured + void).prompt_tokens_verdict == "VOID"
    assert (void + measured).prompt_tokens_verdict == "VOID"


def test_an_unchecked_call_poisons_a_measured_sum_but_a_void_one_outranks_it():
    measured = _usage_for(prompt_tokens=10, context_window=4096)
    unchecked = _usage_for(prompt_tokens=10)
    void = _usage_for(prompt_tokens=4096, context_window=4096)
    assert (measured + unchecked).prompt_tokens_verdict == "UNCHECKED"
    assert (unchecked + void).prompt_tokens_verdict == "VOID"


def test_the_zero_usage_accumulator_seed_makes_no_claim_and_poisons_nothing():
    """`Usage()` is the fold seed in the agent loop; it must be the identity here."""
    measured = _usage_for(prompt_tokens=10, context_window=4096)
    assert Usage().prompt_tokens_verdict is None
    assert (Usage() + measured).prompt_tokens_verdict == "MEASURED"
    assert (measured + Usage()).prompt_tokens_verdict == "MEASURED"


def test_a_cut_call_anywhere_in_a_sum_survives_it():
    cut = _usage_for(finish_reason="length")
    fine = _usage_for(finish_reason="stop")
    assert (fine + cut).finish_reason == "length"
    assert (cut + fine).finish_reason == "length"
    assert (fine + fine).finish_reason == "stop"


def test_two_different_uncut_reasons_collapse_to_no_single_reason():
    stopped = _usage_for(finish_reason="stop")
    tooled = _usage_for(finish_reason="tool_calls")
    assert (stopped + tooled).finish_reason is None


# L11 (#316 J103-A3, a security fix): an API key no header can carry is refused before the
# first attempt, in one sentence that never quotes it. Until J103-A3 such a key reached httpx,
# whose `Illegal header value b'Bearer <key>'` put the key itself into the TransportError.
_L11_MARK = "L11SECRETMARK"
_L11_KEYS = [
    "",
    f"{_L11_MARK}\n",
    f"{_L11_MARK}\r",
    f"{_L11_MARK}\x00x",
    f"{_L11_MARK}\x7f",
    f"{_L11_MARK}\x1f",
    f"{_L11_MARK}é",
    f"{_L11_MARK}中",
    f"{_L11_MARK}\udc80",
    f"{_L11_MARK} ",
    f"{_L11_MARK}\t",
]


@pytest.mark.parametrize("key", _L11_KEYS)
def test_an_api_key_a_header_cannot_carry_is_refused_unquoted_and_unsent(key, monkeypatch):
    from bantamkit.client import API_KEY_REFUSAL, BantamError

    sleeps: list[float] = []
    monkeypatch.setattr("bantamkit.client.time.sleep", sleeps.append)
    requests: list[httpx.Request] = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, json=OK_BODY)

    client = make_client(httpx.MockTransport(handler), api_key=key, max_retries=3)
    with pytest.raises(BantamError) as caught:
        client.chat([Message(role="user", content="x")])
    assert str(caught.value) == API_KEY_REFUSAL
    assert type(caught.value) is BantamError
    assert _L11_MARK not in str(caught.value) and _L11_MARK not in repr(caught.value)
    assert caught.value.__cause__ is None and caught.value.__context__ is None
    assert requests == [] and sleeps == []


@pytest.mark.parametrize("key", ["sk a\tb", " sk-lead", "sk-~!", "x"])
def test_an_api_key_a_header_can_carry_is_sent_as_it_is(key):
    seen: list[httpx.Request] = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=OK_BODY)

    client = make_client(httpx.MockTransport(handler), api_key=key)
    client.chat([Message(role="user", content="x")])
    assert seen[0].headers["authorization"] == f"Bearer {key}"


# F13 (#316 J105-PT30): the words after the attempts are the library's own, by the kind of failure.
# httpx's sentence and the platform's errno are on `__cause__`, never in the message.
def _over(cls, under):
    error = cls("httpx's words")
    error.__cause__ = under
    return error


HUNG_UP = "Server disconnected without sending a response."


@pytest.mark.parametrize(
    ("raised", "words"),
    [
        (_over(httpx.ConnectError, ConnectionRefusedError(61, "no")), "connection refused"),
        (_over(httpx.ConnectError, socket.gaierror(8, "no")), "unknown host"),
        (httpx.ConnectTimeout("x"), "timed out"),
        (httpx.ReadTimeout("x"), "timed out"),
        (_over(httpx.ConnectError, OSError(errno.EINPROGRESS, "no")), "timed out"),
        (_over(httpx.ReadError, ConnectionResetError(54, "no")), "connection lost"),
        (httpx.RemoteProtocolError(HUNG_UP), "connection lost"),
        (_over(httpx.ConnectError, ssl.SSLError(1, "bad certificate")), "TLS failure"),
        (_over(httpx.ReadError, ssl.SSLEOFError(8, "eof")), "connection lost"),
        (httpx.RemoteProtocolError("illegal status line"), "the connection failed"),
        (_over(httpx.ConnectError, OSError(65, "No route")), "the connection failed"),
    ],
    ids=lambda v: v if isinstance(v, str) else type(v).__name__,
)
def test_a_transport_failure_is_worded_by_kind_and_keeps_httpxs_error_as_its_cause(raised, words):
    def handler(request):
        raise raised

    client = make_client(httpx.MockTransport(handler), max_retries=1)
    with pytest.raises(TransportError) as caught:
        client.chat([Message(role="user", content="x")])
    assert str(caught.value) == f"chat failed after 1 attempts: {words}"
    assert caught.value.__cause__ is raised


def test_a_server_error_after_retries_is_one_line_and_has_no_cause():
    transport = httpx.MockTransport(lambda r: httpx.Response(500, text="bo\x1b[2Jom\r\n\u202eend"))
    with pytest.raises(TransportError, match=r"server error 500: bo \[2Jom end$") as caught:
        make_client(transport, max_retries=1).chat([Message(role="user", content="x")])
    assert caught.value.__cause__ is None


@pytest.mark.parametrize("base", ["", "localhost:11434/v1", "ftp://127.0.0.1", " http://127.0.0.1"])
def test_a_base_url_that_is_not_http_is_refused_before_any_attempt(base, monkeypatch):
    waits = []
    monkeypatch.setattr("bantamkit.client.time.sleep", waits.append)
    sent = []
    transport = httpx.MockTransport(lambda r: sent.append(r))
    with pytest.raises(BantamError) as caught:
        OpenAICompatible(base, "m", transport=transport).chat([Message(role="user", content="x")])
    assert type(caught.value) is BantamError
    assert str(caught.value) == "the model endpoint URL must start with http:// or https://"
    assert (sent, waits) == ([], [])


def _tool_call_reply(arguments):
    call = {"id": "c1", "function": {"name": "look", "arguments": arguments}}
    body = {"choices": [{"message": {"content": None, "tool_calls": [call]}}]}
    return httpx.MockTransport(lambda r: httpx.Response(200, json=body))


def test_tool_call_arguments_are_read_to_512_levels():
    user = [Message(role="user", content="x")]
    ok = make_client(_tool_call_reply("[" * 512 + "]" * 512)).chat(user)
    assert ok.message.tool_calls[0].name == "look"
    with pytest.raises(BantamError) as caught:
        make_client(_tool_call_reply("[" * 513 + "]" * 513)).chat(user)
    assert str(caught.value) == (
        "tool call 'look' is nested too deeply (more than 512 levels), so this refuses to read it"
    )


# The wire types are the generated classes themselves; what a dataclass gave a caller stays.
def test_the_wire_types_are_dataclasses_and_what_chat_answers():
    assert Message("user") == Message(role="user", content=None, tool_calls=[], tool_call_id=None)
    assert Message("user") != Message("tool")
    assert repr(ToolCall("c1", "look", {})) == "ToolCall(id='c1', name='look', arguments={})"
    assert dataclasses.replace(Usage(1, 2), finish_reason="length").truncated is True
    first, second = Message("user"), Message("user")
    first.tool_calls.append(ToolCall("c1", "look", {}))
    assert second.tool_calls == []
    assert pickle.loads(pickle.dumps(first)) == first
    answer = make_client(_tool_call_reply('{"a": 1}')).chat([first])
    assert answer.message == Message("assistant", None, [ToolCall("c1", "look", {"a": 1})])
    assert {type(answer.message), type(answer.usage)} == {Message, Usage}


def test_a_callers_own_message_and_tool_need_only_to_wire():
    class Mine:
        def __init__(self, wire):
            self.to_wire = lambda: wire

    bodies = []
    client = make_client(capturing_transport(bodies))
    client.chat((Mine({"role": "user", "content": "x"}),), tools=(Mine({"type": "function"}),))
    assert bodies[0]["messages"] == [{"role": "user", "content": "x"}]
    assert bodies[0]["tools"] == [{"type": "function"}]


# L7 (J105-PT99): a connection is kept for the next chat, and one the server closed meanwhile is no
# failed chat.
_OK = json.dumps(_completion("stop", 1)).encode()
_RAW_OK = b"HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s" % (len(_OK), _OK)


def _chats(answer, count):
    """The requests each connection carried; `answer(n)` is what the n-th of one is sent, and
    whether the connection stays."""
    counts = []
    server = socket.create_server(("127.0.0.1", 0))

    def serve():
        while True:
            try:
                peer, _ = server.accept()
            except OSError:
                return
            counts.append(0)
            with peer:
                while data := peer.recv(65536):
                    if not data.endswith(b"}]}"):  # the head, sent before the body
                        continue
                    counts[-1] += 1
                    raw, stays = answer(counts[-1])
                    peer.sendall(raw)
                    if not stays:
                        break

    threading.Thread(target=serve, daemon=True).start()
    try:
        with OpenAICompatible(
            f"http://127.0.0.1:{server.getsockname()[1]}", "m", max_retries=1, timeout=5
        ) as client:
            for _ in range(count):
                client.chat([Message(role="user", content="x")])
                time.sleep(0.02)
    finally:
        server.close()
    return counts


def test_the_chats_of_a_client_share_one_connection():
    assert _chats(lambda n: (_RAW_OK, True), 3) == [3]


def test_a_connection_the_server_closed_between_two_chats_costs_no_attempt():
    assert _chats(lambda n: (_RAW_OK, False), 3) == [1, 1, 1]


def test_a_kept_connection_closed_as_the_next_request_arrives_costs_no_attempt():
    assert _chats(lambda n: (_RAW_OK, True) if n == 1 else (b"", False), 3) == [2, 2, 1]


def test_an_answer_that_breaks_off_on_a_kept_connection_is_lost():
    with pytest.raises(TransportError, match="after 1 attempts: connection lost"):
        _chats(lambda n: (_RAW_OK, True) if n == 1 else (_RAW_OK[:-5], False), 2)


# J105-PT110, findings 4 to 8 of J105-PT84. Every plan of a peer, TCP and TLS, and every address is
# a case of `tools/conformance/lib/clientpeers.mjs`, on both runtimes; here is one of each kind.
@pytest.mark.parametrize("begun", [b"H", b"HTTP/1.1 100 Continue\r\n\r\n", _RAW_OK[:30]])
def test_a_request_is_not_sent_again_once_a_byte_of_an_answer_came(begun):
    sent = []

    def answer(n):
        sent.append(n)
        return (_RAW_OK, True) if n == 1 else (begun, False)

    with pytest.raises(TransportError, match="after 1 attempts: connection lost$"):
        _chats(answer, 2)
    assert sent == [1, 2]


_CHUNKED = b"Transfer-Encoding: chunked\r\n\r\n%x\r\n%b\r\n0\r\n\r\n" % (len(_OK), _OK)


@pytest.mark.parametrize(
    "answered",
    [
        _RAW_OK + b"JUNK",
        _RAW_OK + _RAW_OK,
        b"HTTP/1.1 200 OK\r\n" + _CHUNKED + _RAW_OK,
        b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n" + _CHUNKED,
    ],
)
def test_a_connection_that_may_hold_nobodys_answer_is_not_used_again(answered):
    assert _chats(lambda n: (answered, True), 3) == [1, 1, 1]


def test_large_headers_are_read_to_one_limit():
    def padded(size):
        head, body = _RAW_OK.split(b"\r\n\r\n")
        return b"%b\r\nX: %b\r\n\r\n%b" % (head, b"a" * (size - len(head) - 9), body)

    limit = 100 * 1024
    assert _chats(lambda n: (padded(limit), True), 2) == [2]
    over = f"^chat failed: the headers of the answer take more than {limit} bytes$"
    with pytest.raises(TransportError, match=over):
        _chats(lambda n: (padded(limit + 1), True), 1)


def _everything_said(error, caplog):
    said = [caplog.text, "".join(traceback.format_exception(error))]
    while error is not None:
        said += [repr(error), repr(vars(error)), repr(getattr(error, "_request", None))]
        error = error.__cause__ or error.__context__
    return "\n".join(said)


@pytest.mark.parametrize(
    "rest",
    [
        "MARK@127.0.0.1:65536",
        "MARK@bad host",
        "MARK@",
        "MARK/x@127.0.0.1:1",
        "MARK?x@127.0.0.1:1",
        "MARK#x@127.0.0.1:1",
        "1#MARK@127.0.0.1:1",
        "MARK@[::1",
        "MARK@127.0.0.1:1\n",
    ],
)
def test_an_address_no_request_can_be_sent_to_is_refused_unquoted(rest, caplog):
    caplog.set_level("DEBUG")
    with OpenAICompatible(f"http://u:{rest}", "m") as client, pytest.raises(BantamError) as refused:
        client.chat([Message(role="user", content="x")])
    assert type(refused.value) is BantamError
    assert str(refused.value) == ADDRESS_REFUSAL
    assert "MARK" not in _everything_said(refused.value, caplog)


def test_a_password_travels_as_a_header_and_is_in_no_log_and_no_error(caplog):
    caplog.set_level("DEBUG")
    seen = []

    def handler(request):
        seen.append(request)
        if len(seen) == 2:
            raise httpx.ConnectError("no", request=request)
        return httpx.Response(200, json=OK_BODY)

    client = OpenAICompatible(
        "http://u:MARK%2F\\@h.test/v1", "m", max_retries=1, transport=httpx.MockTransport(handler)
    )
    client.chat([Message(role="user", content="x")])
    assert seen[0].headers["authorization"] == "Basic " + b64encode(b"u:MARK/\\").decode()
    assert str(seen[0].url) == "http://h.test/v1/chat/completions"
    with pytest.raises(TransportError) as failed:
        client.chat([Message(role="user", content="x")])
    assert "MARK" not in _everything_said(failed.value, caplog)


def test_the_headers_of_a_request_are_these_and_no_others():
    seen = []

    def handler(request):
        seen.append(sorted(request.headers))
        return httpx.Response(200, json=OK_BODY)

    make_client(httpx.MockTransport(handler)).chat([Message(role="user", content="x")])
    assert seen == [["authorization", "connection", "content-length", "content-type", "host"]]


def test_a_callers_own_httpx_client_can_take_the_place_of_the_transport():
    client = make_client(httpx.MockTransport(lambda request: httpx.Response(500)))
    client._http = httpx.Client(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, json=OK_BODY))
    )
    assert client.chat([Message(role="user", content="x")]).message.content == "hi"


def test_a_body_that_is_not_the_gzip_it_says_is_a_transport_error():
    bodies = [b"{}", gzip.compress(_OK)]
    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200, headers={"Content-Encoding": "gzip"}, stream=httpx.ByteStream(bodies.pop(0))
        )
    )
    client = make_client(transport, max_retries=1)
    with pytest.raises(TransportError) as raised:
        client.chat([Message(role="user", content="x")])
    assert str(raised.value) == (
        "chat failed after 1 attempts: the answer could not be decompressed"
    )
    assert isinstance(raised.value.__cause__, httpx.DecodingError)
    client.chat([Message(role="user", content="x")])


@pytest.mark.parametrize(
    "value, kind",
    [
        ("socks5://u:MARK@127.0.0.1:1", "socks"),
        ("http://u:MARK/x@127.0.0.1:1", "address"),
        ("http://u:MARK@127.0.0.1:65536", "address"),
        ("http://u:MARK@", "address"),
    ],
)
def test_a_proxy_variable_no_client_can_use_is_refused_unquoted(value, kind, monkeypatch):
    if kind == "socks":
        monkeypatch.setitem(sys.modules, "socksio", None)
    monkeypatch.setenv("HTTPS_PROXY", value)
    with pytest.raises(BantamError) as raised:
        OpenAICompatible("http://127.0.0.1:9", "m")
    assert type(raised.value) is BantamError
    assert str(raised.value) == PROXY_REFUSALS[kind]
    assert raised.value.__context__ is None
    assert "MARK" not in "".join(traceback.format_exception(raised.value))


# J105-PT113.
_KEY = "sk-KEYMARK-1234"


def _quoting(status, wrap="%s", lead=183):
    """A server that answers `status` with the `Authorization` header it was sent, placed so that a
    cut at 200 falls inside the key."""

    def handler(request):
        return httpx.Response(status, text=wrap % ("." * lead + request.headers["authorization"]))

    return httpx.MockTransport(handler)


_CALL = (
    '{"choices": [{"message": {"tool_calls": '
    '[{"id": "1", "function": {"name": "t", "arguments": "%s"}}]}}]}'
)


@pytest.mark.parametrize(
    "transport",
    [_quoting(401), _quoting(500), _quoting(200, '{"error": "%s"}', 175), _quoting(200, _CALL)],
)
def test_an_error_that_quotes_the_server_holds_no_api_key(transport):
    client = make_client(transport, api_key=_KEY, max_retries=1)
    with pytest.raises(BantamError) as raised:
        client.chat([Message(role="user", content="x")])
    assert "Bearer" in str(raised.value)
    assert "sk-" not in "".join(traceback.format_exception(raised.value))
    assert "sk-" not in getattr(raised.value, "body", "")


def test_a_short_key_is_taken_out_only_after_bearer():
    def handler(request):
        return httpx.Response(400, text="none found: " + request.headers["authorization"])

    with pytest.raises(APIError) as raised:
        make_client(httpx.MockTransport(handler)).chat([Message(role="user", content="x")])
    assert raised.value.body == "none found: Bearer [API key]"


def test_a_malformed_answer_that_holds_the_key_is_not_quoted_by_the_cause():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)

        def answer():
            peer, _ = listener.accept()
            with peer:
                peer.recv(65536)
                peer.sendall(f"HTTP/1.1 200 OK\r\n{_KEY} no header\r\n\r\n".encode())

        server = threading.Thread(target=answer)
        server.start()
        base = f"http://127.0.0.1:{listener.getsockname()[1]}"
        with pytest.raises(TransportError) as raised:
            OpenAICompatible(base, "m", api_key=_KEY, max_retries=1).chat([Message("user", "x")])
        server.join()
    assert isinstance(raised.value.__cause__, httpx.RemoteProtocolError)
    assert _KEY not in "".join(traceback.format_exception(raised.value))


@pytest.mark.parametrize(
    "usage, want",
    [
        ('{"prompt_tokens": -9, "completion_tokens": 2}', (0, 2, "UNREPORTED")),
        ('{"prompt_tokens": 5, "completion_tokens": -1000}', (5, 0, "UNCHECKED")),
        ('{"prompt_tokens": 5, "completion_tokens": NaN}', (5, 0, "UNCHECKED")),
        ('{"prompt_tokens": 5, "completion_tokens": -Infinity}', (5, 0, "UNCHECKED")),
        ('{"prompt_tokens": 5, "completion_tokens": 1e999}', (5, float("inf"), "UNCHECKED")),
        (f'{{"prompt_tokens": {2**70}, "completion_tokens": 0}}', (2**70, 0, "UNCHECKED")),
    ],
)
def test_a_count_a_server_cannot_mean_is_0_and_a_huge_one_stays(usage, want):
    body = f'{{"choices": [{{"message": {{"content": "x"}}}}], "usage": {usage}}}'
    client = make_client(httpx.MockTransport(lambda request: httpx.Response(200, text=body)))
    got = client.chat([Message(role="user", content="x")]).usage
    assert (got.prompt_tokens, got.completion_tokens, got.prompt_tokens_verdict) == want


def test_the_key_and_the_url_are_ordinary_attributes():
    client = make_client(ok_transport(), api_key=_KEY)
    with mock.patch.object(client, "api_key", "other"):
        assert client.api_key == "other"
    assert (client.api_key, vars(client)["base_url"]) == (_KEY, "http://endpoint/v1")
    assert _KEY not in repr(client)


# Every limit, on both runtimes and over TLS, is a case of `tools/conformance/lib/clientpeers.mjs`;
# here are the ones only a caller's own `httpx` transport can reach.
def test_an_answer_of_a_callers_own_transport_is_held_to_the_same_size():
    asked = []

    def answer(request):
        asked.append(request)
        body = json.dumps(_completion("stop", 1)).encode()
        return httpx.Response(200, content=body + b" " * (2000 - len(body) + len(asked) - 1))

    with OpenAICompatible(
        "http://stub", "m", transport=httpx.MockTransport(answer), max_answer_bytes=2000
    ) as client:
        client.chat([Message(role="user", content="x")])
        with pytest.raises(TransportError, match="more than 2000 bytes, as it came or unpacked$"):
            client.chat([Message(role="user", content="x")])
    assert len(asked) == 2
