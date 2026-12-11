"""Reference side of the fact-file codec conformance suite.

Runs under the repo venv and answers with what `runtime-py` would actually do. It imports
NOTHING from `bantamkit` on purpose: the expression below is copied from `_write_fact` and
`_facts`, so if someone edits the store, this file stops agreeing with it and the suite goes
red — which is the alarm you want. Importing the store instead would make the harness track
the store silently and prove only that the port matches whatever the store has become.

Protocol: a JSON request on stdin, a JSON response on stdout. Payload strings that must
survive byte-exactly travel as base64, because the point of the exercise is bytes.

    {"op": "emit",  "facts": [{name, description, type, body, links, last_recalled, created}]}
      -> {"emitted_b64": [...]}                  # exactly what `_write_fact` would write

    {"op": "parse", "texts_b64": [...]}
      -> {"parsed": [{"meta": ..., "body": ...} | {"error": "..."}]}

    {"op": "read_file", "paths": [...]}          # goes through Path.read_text, so the
      -> {"parsed": [...]}                       # universal-newline translation is real

    {"op": "reemit", "texts_b64": [...]}         # parse, then write the Fact back: the
      -> {"reemitted": [{"b64": ...} | {"error": "..."}]}   # bytes a `_stamp` would leave (#120)

    {"op": "today", "ts": [unix seconds]}        # date.today() is LOCAL; run me with $TZ
      -> {"dates": ["YYYY-MM-DD", ...]}

    {"op": "windows_write", "facts": [...]}      # the SAME facts, written the way `newline=
      -> {"written_b64": [...]}                  # None` writes them where os.linesep is CRLF

    {"op": "native_write", "facts": [...]}       # Path.write_text with the default newline,
      -> {"written_b64": [...]}                  # i.e. what THIS platform actually writes

    {"op": "nested_edges"}                       # the two nested shapes node refuses (J86-4):
      -> {"shared": "...", "index_key": "..."}   # what safe_dump writes for each

    {"op": "runtime_parse", "texts_b64": [...]}  # J103-B1: runtime-py AS IT SHIPS
      -> {"parsed": [...]}                       # (`bantamkit`'s own read and write); a
                                                 # refusal also says whether it is a FactParseError
    {"op": "runtime_parse_split", "texts_b64": [...]}  # J103-BX: the generated parse_fact_text
      -> {"parsed": [{"meta": ..., "body": ...} | {"error": "..."}]}
    {"op": "runtime_nested_edges"}
      -> {"shared": {...}, "index_key": {...}}   # {"wrote": ...} or {"refused": "<Name>: ..."}

THE TWO `runtime_` OPS ARE THE ONE EXCEPTION to "imports nothing from bantamkit", and they import
it only when called. Owner ruling R5 (2026-12-11): runtime-py dropped the PyYAML fallback (#315)
for the shapes its codec refuses, so PyYAML's answer -- what the copy above computes -- no longer
stands for runtime-py's on exactly those shapes (#120's eight, #315's two). The suite compares
Node with what runtime-py now does there; every other op is still the bantamkit-free copy.
"""

from __future__ import annotations

import base64
import datetime
import json
import sys
import tempfile
from pathlib import Path

import yaml


def write_fact(fact: dict) -> str:
    """`store.MemoryStore._write_fact`, verbatim from the expression it writes."""
    meta = {
        "name": fact["name"],
        "description": fact["description"],
        "type": fact["type"],
        "created": fact.get("created"),
        "last_recalled": fact.get("last_recalled"),
        "links": list(fact.get("links") or []),
    }
    # `_fact_text`'s hand-written keys, after the owned ones, in order (#199 Task 6). A value
    # may nest (#315, J86-4): JSON objects arrive as dicts in key order, lists as lists.
    for key, value in fact.get("extra") or []:
        if key not in meta:
            meta[key] = value
    return (
        "---\n"
        + yaml.safe_dump(meta, sort_keys=False, allow_unicode=True)
        + "---\n\n"
        + fact["body"].strip()
        + "\n"
    )


def jsonable(value):
    """Make a `safe_load` result comparable with a JSON parse from Node.

    A `datetime.date` is exactly the thing the single-quoting of `created` exists to
    prevent, so it is rendered as a TAGGED marker rather than silently as its ISO string —
    a Node parse that returned the plain string must not look equal to it.
    """
    if isinstance(value, dict):
        return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [jsonable(v) for v in value]
    if isinstance(value, (datetime.date, datetime.datetime)):
        return f"<python {type(value).__name__} {value.isoformat()}>"
    if isinstance(value, bool):
        return f"<python bool {value}>"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return f"<python {type(value).__name__} {value}>"
    return value


def parse_text(text: str) -> dict:
    """The frontmatter half of `_facts`, on text that has already been read."""
    try:
        _, front, body = text.split("---\n", 2)
        meta = yaml.safe_load(front)
        if not isinstance(meta, dict):
            return {"error": "frontmatter is not a mapping"}
        return {"meta": jsonable(meta), "body": body.strip()}
    except (ValueError, KeyError, yaml.YAMLError) as e:
        return {"error": f"{type(e).__name__}: {e}"}


def _runtime_error(e: BaseException) -> str:
    # A generated `_JsError` carries the JS `name` (`FactParseError`, `Error`), as Node prints it.
    name = getattr(e, "name", None)
    return f"{name if isinstance(name, str) else type(e).__name__}: {e}"


def runtime_parse(text: str) -> dict:
    """`parse_text`, through runtime-py's own reader (`store.load_frontmatter`), J103-B1."""
    from bantamkit.memory.store import load_frontmatter

    try:
        _, front, body = text.split("---\n", 2)
        meta = load_frontmatter(front)
        if not isinstance(meta, dict):
            return {"error": "frontmatter is not a mapping"}
        return {"meta": jsonable(meta), "body": body.strip()}
    except Exception as e:  # noqa: BLE001 -- the refusal IS the answer under test
        from bantamkit._generated.factfile import FactParseError

        return {"error": _runtime_error(e), "named": isinstance(e, FactParseError)}


def runtime_nested_edges() -> dict:
    """The two nested shapes `nested_edges` writes, through runtime-py's own writer, J103-B1."""
    from bantamkit.memory.factcodec import fact_text
    from bantamkit.memory.store import Fact

    shared = ["x"]
    out = {}
    for label, extra in (("shared", {"a": shared, "b": shared}),
                         ("index_key", {"m": {"b": "y", "1": "x"}})):
        fact = Fact(name="edge", description="d", type="project", body="b", links=[],
                    last_recalled=None, created="2026-10-13", extra=extra)
        try:
            out[label] = {"wrote": fact_text(fact)}
        except Exception as e:  # noqa: BLE001 -- the refusal IS the answer under test
            out[label] = {"refused": _runtime_error(e)}
    return out


def runtime_roundtrip(facts: list) -> list:
    """J103-B6: each fact written by runtime-py's own writer, then read by its own store reader.

    `fact_text(Fact(...))`, then the frontmatter split as the store splits it
    (`split_fact_text`) and read by `store.load_frontmatter`. The answer is the bytes written and
    the values read (`jsonable`), or the refusal of either half.
    """
    from bantamkit._generated.factfile import split_fact_text
    from bantamkit.memory.factcodec import fact_text
    from bantamkit.memory.store import Fact, load_frontmatter

    out = []
    for f in facts:
        fact = Fact(name=f["name"], description=f["description"], type="project", body="b",
                    links=f.get("links", []), last_recalled=None, created="2026-10-13",
                    keywords=f.get("keywords", []), extra=dict(f.get("extra", [])))
        try:
            text = fact_text(fact)
        except Exception as e:  # noqa: BLE001 -- the refusal IS the answer under test
            out.append({"wrote": None, "refused": _runtime_error(e)})
            continue
        try:
            _, front, _body = split_fact_text(text)
            out.append({"wrote": text, "read": jsonable(load_frontmatter(front))})
        except Exception as e:  # noqa: BLE001
            out.append({"wrote": text, "refused": _runtime_error(e)})
    return out


def reemit_text(text: str) -> dict:
    """Parse a fact text as `_facts` does, then write it back as `_write_fact` does.

    This is the half of `_stamp` that matters to the codec (#120): a hand-edited block scalar
    or flow sequence is READ, and the next recall writes PyYAML's spelling of the same value
    back. The port has to land on the same bytes, or a recall from Node rewrites a file into
    something Python would not have written.
    """
    try:
        _, front, body = text.split("---\n", 2)
        meta = yaml.safe_load(front)
        if not isinstance(meta, dict):
            return {"error": "frontmatter is not a mapping"}
        fact = {
            "name": meta["name"],
            "description": meta["description"],
            "type": meta["type"],
            "created": meta.get("created"),
            "last_recalled": meta.get("last_recalled"),
            "links": list(meta.get("links") or []),
            "body": body.strip(),
        }
        return {"b64": base64.b64encode(write_fact(fact).encode("utf-8")).decode("ascii")}
    except (ValueError, KeyError, yaml.YAMLError) as e:
        return {"error": f"{type(e).__name__}: {e}"}


def main() -> None:
    # STDIN IS A BYTE PROTOCOL, SO DECODE IT AS ONE.
    #
    # `json.load(sys.stdin)` decodes through the text wrapper, whose encoding is
    # `locale.getpreferredencoding(False)` -- utf-8 on Linux and macOS, and the ANSI
    # CODE PAGE on Windows. MEASURED on windows-latest, run 32643739343: 26 of the codec
    # suite's 206 cases differed, every one of them mojibake, `an em dash \u00e2\u20ac\u201d`
    # for `an em dash \u2014` and whole Thai descriptions turned into Latin-1 rubble with
    # lone surrogates in them. Nothing was wrong with either runtime; the HARNESS's own
    # transport had re-decoded the question before either side saw it.
    #
    # This is not the masking that `ci.yml` refuses. `PYTHONUTF8` and `-X utf8` are barred
    # there because they change how the CODE UNDER TEST opens files, hiding the very
    # encoding defects the gate exists to find. This line changes nothing about the code
    # under test: it names the encoding of a pipe this harness owns at both ends, and the
    # Node side has always written utf-8 into it.
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    op = request["op"]
    if op == "emit":
        out = [
            base64.b64encode(write_fact(f).encode("utf-8")).decode("ascii")
            for f in request["facts"]
        ]
        json.dump({"emitted_b64": out}, sys.stdout)
    elif op == "parse":
        texts = [base64.b64decode(b).decode("utf-8") for b in request["texts_b64"]]
        json.dump({"parsed": [parse_text(t) for t in texts]}, sys.stdout)
    elif op == "nested_edges":
        # A list that appears twice (an alias, after `safe_load` of `&a` / `*a`), and an
        # integer-like key in a nested mapping (`1: x`, which `safe_load` keys by the int).
        shared = ["x"]
        dump = lambda d: yaml.safe_dump(d, sort_keys=False, allow_unicode=True)  # noqa: E731
        json.dump(
            {
                "shared": dump({"a": shared, "b": shared}),
                "index_key": dump({"m": {"b": "y", "1": "x"}}),
            },
            sys.stdout,
        )
    elif op == "runtime_parse":
        texts = [base64.b64decode(b).decode("utf-8") for b in request["texts_b64"]]
        json.dump({"parsed": [runtime_parse(t) for t in texts]}, sys.stdout)
    elif op == "runtime_parse_split":
        # J103-BX: the generated `parse_fact_text` (`splitFactText`, then the codec), as Node's.
        from bantamkit._generated.factfile import parse_fact_text

        def one(text: str) -> dict:
            try:
                return jsonable(dict(parse_fact_text(text)))
            except Exception as e:  # noqa: BLE001 -- the refusal IS the answer under test
                return {"error": _runtime_error(e)}

        texts = [base64.b64decode(b).decode("utf-8") for b in request["texts_b64"]]
        json.dump({"parsed": [one(t) for t in texts]}, sys.stdout)
    elif op == "runtime_roundtrip":
        json.dump({"results": runtime_roundtrip(request["facts"])}, sys.stdout)
    elif op == "runtime_nested_edges":
        json.dump(runtime_nested_edges(), sys.stdout)
    elif op == "reemit":
        texts = [base64.b64decode(b).decode("utf-8") for b in request["texts_b64"]]
        json.dump({"reemitted": [reemit_text(t) for t in texts]}, sys.stdout)
    elif op == "read_file":
        # `Path.read_text` opens in TEXT mode, so this arm is where universal-newline
        # translation actually happens rather than being simulated.
        json.dump(
            {"parsed": [parse_text(Path(p).read_text(encoding="utf-8")) for p in request["paths"]]},
            sys.stdout,
        )
    elif op == "windows_write":
        # THE CRLF RULING'S REFERENCE SIDE, produced by CPython rather than simulated in JS.
        #
        # `Path.write_text(..., encoding="utf-8")` passes `newline=None`, which translates
        # every "\n" to `os.linesep` on the way out — CRLF on Windows, a no-op here. CPython
        # gates that on `#ifdef MS_WINDOWS`, so this platform cannot construct it directly;
        # `newline="\r\n"` asks the SAME TextIOWrapper for the SAME translation with the
        # target explicitly named, which is as close as a macOS runner gets to the Windows
        # write without pretending. It matters that this goes through the io stack and not
        # through `str.replace`: if CPython's translation ever changed, this moves and the
        # ruling that depends on it is re-read instead of trusted.
        written = []
        with tempfile.TemporaryDirectory() as tmp:
            for i, fact in enumerate(request["facts"]):
                path = Path(tmp) / f"{i}.md"
                with path.open("w", encoding="utf-8", newline="\r\n") as handle:
                    handle.write(write_fact(fact))
                written.append(base64.b64encode(path.read_bytes()).decode("ascii"))
        json.dump({"written_b64": written}, sys.stdout)
    elif op == "native_write":
        # `Path.write_text` with the DEFAULT newline, on whatever platform this is. Where
        # `windows_write` names the target translation explicitly so a POSIX runner can see
        # it at all, this one asks for no translation in particular and reports what the
        # running CPython actually put on the disk. That is the byte the port has to match.
        written = []
        with tempfile.TemporaryDirectory() as tmp:
            for i, fact in enumerate(request["facts"]):
                path = Path(tmp) / f"{i}.md"
                path.write_text(write_fact(fact), encoding="utf-8")
                written.append(base64.b64encode(path.read_bytes()).decode("ascii"))
        json.dump({"written_b64": written}, sys.stdout)
    elif op == "today":
        # `date.today()` is `date.fromtimestamp(time.time())` — LOCAL, honouring $TZ. The
        # caller pins TZ so the two runtimes are asked the same question.
        json.dump(
            # The suppression below is deliberate: DTZ012 wants a tz-aware call, and a
            # tz-aware call would answer a DIFFERENT question. `store._today` is
            # `date.today()`, naive-local, and this file reproduces it rather than
            # improving it.
            {
                "dates": [
                    datetime.date.fromtimestamp(ts).isoformat()  # noqa: DTZ012
                    for ts in request["ts"]
                ]
            },
            sys.stdout,
        )
    else:
        raise SystemExit(f"unknown op {op!r}")


if __name__ == "__main__":
    main()
