"""Reference side of J99-1's specs (`tools/conformance/lib/g11_j99.mjs`, #316 G11 prep).

Two protocols, one JSON request on stdin and one JSON answer on stdout.

DIRECT CALLS (the `validate` suite): the hand-written `bantamkit.contract`, `bantamkit.assets`,
`bantamkit.experiment` and `bantamkit.client` error classes, called with the spec's arguments.

    {"calls": [{"fn": str, "args": [...], "assets": str | null}, ...]}
        -> {"results": [{"ok": value} | {"threw": "<class name>", "message": str}, ...]}

`assets` is the pack `BANTAMKIT_ASSETS` names for that one call (None: the variable is unset).

CLIENT CALLS (the `llm-client` suite): `client.OpenAICompatible(base, model, **kw).chat(messages,
response_format=rf)`, the backoff wait made a no-op (the stub counts the attempts).

    {"client": [{"base": str, "model": str, "kw": {...}, "messages": [...], "rf": ...}, ...]}
        -> {"results": [...same shape...]}

A raise is DATA (its class name and message), never this script's failure: `run.mjs` stops the
whole harness on a reference script's non-zero exit. Values that JSON cannot carry are tagged
the way the Node side tags its own (`tag` below): a non-finite float `nonfinite:inf`, a negative
zero `negzero`, an int past 2**53 `bigint:<digits>`, a date `date:<iso>`. The checkout's own
`runtime-py/src` goes first on `sys.path` (RB-P55: a worktree has no install of its own).
"""

from __future__ import annotations

import datetime
import json
import math
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "runtime-py" / "src"))

from bantamkit import assets, client, contract, experiment
from bantamkit._generated import contractdoc


def tag(v):
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, int):
        return v if abs(v) <= 2**53 else f"bigint:{v}"
    if isinstance(v, float):
        if not math.isfinite(v):
            return f"nonfinite:{'nan' if math.isnan(v) else ('inf' if v > 0 else '-inf')}"
        if v == 0 and math.copysign(1.0, v) < 0:
            return "negzero"
        return v
    if isinstance(v, (datetime.date, datetime.datetime)):
        return f"date:{v.isoformat()}"
    if isinstance(v, (list, tuple)):
        return [tag(x) for x in v]
    if isinstance(v, dict):
        return {str(k) if not isinstance(k, str) else k: tag(x) for k, x in v.items()}
    if isinstance(v, client.Tool):
        return {"name": tag(v.name), "description": tag(v.description), "parameters": tag(v.parameters)}
    return f"repr:{v!r}"


def contract_delta(data) -> dict:
    """What a loaded contract holds beyond (or instead of) the shipped one, key by key."""
    saved = os.environ.pop("BANTAMKIT_ASSETS", None)
    try:
        shipped = contract.load_contract()
    finally:
        if saved is not None:
            os.environ["BANTAMKIT_ASSETS"] = saved
    if not isinstance(data, dict):
        return {"type": type(data).__name__}
    delta = {}
    for k, v in data.items():
        if not isinstance(k, str) or k not in shipped or shipped[k] != v:
            delta[str(k) if not isinstance(k, str) else k] = v
    missing = [k for k in shipped if k not in data]
    return {"n": len(data), "delta": delta, "missing": missing}


def direct(fn: str, args: list):
    if fn == "load_contract":
        return contract_delta(contract.load_contract(*args))
    if fn == "required_keys":
        return list(contract.REQUIRED_KEYS)
    if fn == "py_add":
        # J103-DX (F5): `pyAdd`'s Python half is CPython's `+` itself.
        return args[0] + args[1]
    if fn == "parse_contract_document":
        # J103-DX (F1): the generated reader (npm's public `parseContractDocument`).
        return dict(contractdoc.parse_contract_document(*args))
    if fn in (
        "schema_instruction",
        "critique_feedback",
        "json_answer_retry",
        "loop_note",
        "loop_warn",
        "document_unknown",
        "document_paste",
        "tool_arguments",
        "tool_argument_types",
        "schema_retry_feedback",
        "parse_error_message",
        "validation_error_message",
        "document_manifest",
        "document_page",
        "document_offset_past_end",
        "bantamkit_read_unknown_part",
        "document_error",
        "tool_failed",
        "schema_error",
    ):
        return getattr(contract, fn)(*args)
    if fn == "extract_json":
        return repr(contract.extract_json(*args))
    if fn == "assets_root":
        return str(assets.assets_root())
    if fn == "assets_root_type":
        # J103-D3 (Q3b, ruled): the TYPE, a language difference (JS has no path type).
        return type(assets.assets_root()).__name__
    if fn in ("load_tool", "load_tool_asset", "load_schema", "load_skill", "load_lang"):
        return getattr(assets, fn)(*args)
    if fn in ("full_sha", "score_value", "rank", "spent"):
        return getattr(experiment, fn)(*args)
    if fn == "candidate_dimensions":
        return list(experiment.CANDIDATE_DIMENSIONS)
    if fn == "error":
        name, *rest = args
        cls = {
            "BantamError": client.BantamError,
            "TransportError": client.TransportError,
            "APIError": client.APIError,
            "AssetNotFound": assets.AssetNotFound,
        }[name]
        e = cls(*rest)
        out = {"name": type(e).__name__, "message": str(e), "bantam": isinstance(e, client.BantamError)}
        if isinstance(e, client.APIError):
            out["status"] = e.status_code
            out["body"] = e.body
        return out
    if fn == "client_constants":
        return {
            "BODY_SNIPPET": client.BODY_SNIPPET,
            "MEASURED": client.MEASURED,
            "UNREPORTED": client.UNREPORTED,
            "UNCHECKED": client.UNCHECKED,
        }
    if fn == "client_fields":
        base, model, kw = args
        c = client.OpenAICompatible(base, model, **kw)
        try:
            return {
                "baseUrl": c.base_url,
                "model": c.model,
                "apiKey": c.api_key,
                "maxRetries": c.max_retries,
                "timeoutMs": c._http.timeout.read * 1000 if c._http.timeout.read is not None else None,
                "seed": c.seed,
                "responseFormatUnsupported": c._response_format_unsupported,
            }
        finally:
            c.close()
    raise SystemExit(f"g11_j99_ref: unknown fn {fn!r}")


def run_direct(call: dict) -> dict:
    pack = call.get("assets")
    if pack is None:
        os.environ.pop("BANTAMKIT_ASSETS", None)
    else:
        os.environ["BANTAMKIT_ASSETS"] = pack
    try:
        return {"ok": tag(direct(call["fn"], call["args"]))}
    except SystemExit:
        raise
    except BaseException as e:  # noqa: BLE001 - every escape is part of the surface compared
        return {"threw": type(e).__name__, "message": str(e)}
    finally:
        os.environ.pop("BANTAMKIT_ASSETS", None)


def run_client(case: dict) -> dict:
    client.time.sleep = lambda _s: None  # the stub counts attempts; the waits are llm-client's own
    try:
        c = client.OpenAICompatible(case["base"], case.get("model", "m"), **case.get("kw", {}))
    except Exception as e:  # noqa: BLE001
        return {"threw": type(e).__name__, "message": str(e)}
    messages = [client.Message(role=m["role"], content=m["content"]) for m in case["messages"]]
    try:
        r = c.chat(messages, response_format=case.get("rf"))
    except Exception as e:  # noqa: BLE001
        out = {"threw": type(e).__name__, "message": str(e)}
        if isinstance(e, client.APIError):
            out["status"] = e.status_code
            out["body"] = e.body
        return out
    finally:
        c.close()
    return {
        "ok": tag(
            {
                "role": r.message.role,
                "content": r.message.content,
                "promptTokens": r.usage.prompt_tokens,
                "completionTokens": r.usage.completion_tokens,
                "finishReason": r.usage.finish_reason,
                "verdict": r.usage.prompt_tokens_verdict,
                "memo": c._response_format_unsupported,
            }
        )
    }


def main() -> None:
    request = json.loads(sys.stdin.buffer.read().decode("utf-8", "surrogatepass"))
    if "client" in request:
        results = [run_client(case) for case in request["client"]]
    else:
        results = [run_direct(call) for call in request["calls"]]
    sys.stdout.buffer.write(json.dumps({"results": results}).encode("utf-8", "surrogatepass"))


if __name__ == "__main__":
    main()
