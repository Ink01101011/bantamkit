"""#316 J105-PT55: `filegraph`, compiled from `runtime-ts/src/filegraph.ts`: the Python surface."""

from __future__ import annotations

import dataclasses
import pickle

import pytest

from bantamkit.agent import Agent, ToolDef
from bantamkit.client import Tool
from bantamkit.filegraph import FileAccessGraph, FileRead, ReadAccounting


def reader(name, text):
    tool = Tool(name=name, description="d", parameters={"type": "object"})
    return ToolDef(tool=tool, handler=lambda **_: text)


def test_records_are_dataclasses():
    record = FileRead("a", "t", "d")
    assert repr(record) == "FileRead(path='a', tool='t', digest='d', count=1, changed=False)"
    assert dataclasses.replace(record, count=2) != record == pickle.loads(pickle.dumps(record))
    counted = ReadAccounting(reader_calls=3, unrecorded_reader_calls=1, query_setup_bytes=5)
    assert (counted.recorded_reader_calls, counted.query_bytes) == (2, 5)
    assert dataclasses.asdict(counted)["reader_calls"] == 3
    assert pickle.loads(pickle.dumps(counted)) == counted


def test_saved_bytes(tmp_path):
    graph = FileAccessGraph({"r": "path"}, query=False)
    agent = Agent(client=None, tools=[reader("r", "x")])
    agent.use(graph)
    agent.tools[0].handler(path="./ก")
    graph.save(tmp_path / "ledger.json")
    assert (tmp_path / "ledger.json").read_bytes() == (
        b'[{"path": "\\u0e01", "tool": "r", "digest": "2d711642b726b04401627ca9fbac32f5c8530fb1903'
        b'cc4db02258717921a4881", "count": 1, "changed": false}]'
    )


@pytest.mark.parametrize(
    ("text", "error", "kept"),
    [
        ("[1]", "bantamkit.filegraph.FileRead() argument after ** must be a mapping, not int", []),
        (
            '[{"path": "b", "tool": "r", "digest": "d"}, {"path": "c"}]',
            "FileRead.__init__() missing 2 required positional arguments: 'tool' and 'digest'",
            ["b"],
        ),
    ],
)
def test_a_damaged_ledger(tmp_path, text, error, kept):
    (tmp_path / "ledger.json").write_text(text, encoding="utf-8")
    graph = FileAccessGraph()
    with pytest.raises(TypeError) as caught:
        graph.load(tmp_path / "ledger.json")
    assert str(caught.value) == error
    assert list(graph.reads) == kept
