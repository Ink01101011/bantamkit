"""The asset loaders take a BARE name (job66/#145).

`runtime-ts/test/assets.test.mjs` holds the twin of this test; the two sentences are compared
across runtimes by `node tools/conformance/run.mjs --suite validate` (`asset-load/*`).
"""

from __future__ import annotations

import pickle

import pytest

from bantamkit.assets import AssetNotFound, load_schema, load_skill, load_tool, load_tool_asset

NOT_BARE = ["../outside", "../../outside", "..\\outside", "a/b", "..", "C:outside", "x\0"]


@pytest.fixture
def pack(tmp_path, monkeypatch):
    root = tmp_path / "pack"
    for d in ("tools", "schemas", "skills"):
        (root / d).mkdir(parents=True)
    (root / "tools" / "x.json").write_text(
        '{"name": "x", "description": "d", "parameters": {}}', encoding="utf-8"
    )
    (root / "schemas" / "x.json").write_text('{"type": "object"}', encoding="utf-8")
    (root / "skills" / "x.md").write_text("x\n", encoding="utf-8")
    for d in (root, tmp_path):
        (d / "outside.json").write_text('{"leaked": true}', encoding="utf-8")
        (d / "outside.md").write_text("secret notes\n", encoding="utf-8")
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(root))
    return root


@pytest.mark.parametrize(
    ("kind", "load"), [("tool", load_tool), ("schema", load_schema), ("skill", load_skill)]
)
def test_every_loader_refuses_a_name_that_is_not_bare(pack, kind, load):
    load("x")  # a bare name still loads
    for name in NOT_BARE:
        with pytest.raises(AssetNotFound) as caught:
            load(name)
        assert str(caught.value) == f"{kind} asset name is not a bare name: {name}"


def test_a_tool_name_cannot_reach_another_kind_of_asset(pack):
    # Before #145 this read the SCHEMA as a tool asset.
    with pytest.raises(AssetNotFound) as caught:
        load_tool_asset("../schemas/x")
    assert str(caught.value) == "tool asset name is not a bare name: ../schemas/x"


# J103-D3 (#316 G11): the module is generated from runtime-ts/src/assets.ts; its Python surface
# keeps the types and the CPython errors the hand-written loaders had.


def test_assets_root_is_a_path_read_as_pathlib_reads_the_override(monkeypatch):
    from pathlib import Path

    from bantamkit.assets import assets_root

    cases = [("/x//y/", "/x/y"), ("/x/y/.", "/x/y"), ("/x/y/../z", "/x/y/../z"), ("//x", "//x")]
    for env, root in cases:
        monkeypatch.setenv("BANTAMKIT_ASSETS", env)
        assert isinstance(assets_root(), Path)
        assert str(assets_root()) == root


def test_a_json_asset_is_the_value_json_loads_builds(tmp_path, monkeypatch):
    import json
    import math

    (tmp_path / "tools").mkdir()
    text = (
        '{"name": "n", "description": "d", "parameters": {"a": 1.0, "b": NaN, '
        '"c": 12345678901234567890, "d": [9007199254740993, -0.0], "__proto__": {"x": 1}}}'
    )
    (tmp_path / "tools" / "t.json").write_text(text, encoding="utf-8")
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    got = load_tool_asset("t")
    want = json.loads(text)
    assert repr(got) == repr(want)
    assert type(got["parameters"]["a"]) is float and type(got["parameters"]["c"]) is int
    assert math.isnan(got["parameters"]["b"])
    assert load_tool("t").parameters["d"][0] == 9007199254740993


def test_a_malformed_asset_raises_the_cpython_class(tmp_path, monkeypatch):
    import json

    for d in ("tools", "schemas"):
        (tmp_path / d).mkdir()
    (tmp_path / "tools" / "bom.json").write_text('\ufeff{"name": "b"}', encoding="utf-8")
    (tmp_path / "schemas" / "trailing.json").write_text('{"a": 1} x', encoding="utf-8")
    (tmp_path / "schemas" / "latin1.json").write_bytes(b'{"t": "caf\xe9"}')
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    with pytest.raises(json.JSONDecodeError) as caught:
        load_tool_asset("bom")
    bom = "Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)"
    assert str(caught.value) == bom
    with pytest.raises(json.JSONDecodeError) as caught:
        load_schema("trailing")
    assert str(caught.value) == "Extra data: line 1 column 10 (char 9)"
    with pytest.raises(UnicodeDecodeError):
        load_schema("latin1")


@pytest.mark.parametrize(
    ("text", "error", "message"),
    [
        ('{"description": "d", "parameters": {}}', KeyError, "'name'"),
        ('{"name": "n", "description": "d"}', KeyError, "'parameters'"),
        ("[1, 2]", TypeError, "list indices must be integers or slices, not str"),
        ('"s"', TypeError, "string indices must be integers, not 'str'"),
        ("null", TypeError, "'NoneType' object is not subscriptable"),
        ("2.0", TypeError, "'float' object is not subscriptable"),
    ],
)
def test_load_tool_raises_as_data_name_does(tmp_path, monkeypatch, text, error, message):
    (tmp_path / "tools").mkdir()
    (tmp_path / "tools" / "t.json").write_text(text, encoding="utf-8")
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    with pytest.raises(error) as caught:
        load_tool("t")
    assert str(caught.value) == message
    # J103-DX (F2): the error pickles as the builtin it stands for, as 0.40's builtin did.
    back = pickle.loads(pickle.dumps(caught.value))
    assert (type(back), back.args, str(back), repr(back)) == (
        error,
        caught.value.args,
        message,
        repr(caught.value),
    )


def test_a_json_asset_nested_past_the_one_depth_is_refused_by_every_loader(tmp_path, monkeypatch):
    """#316 G11 A3 (J103-DM): one limit (`PARSE_JSON_DEPTH`, 512) and one sentence for every JSON
    loader, as J103-AY refused a tool manifest; past CPython's own depth `json.loads` raised
    RecursionError (the npm package's parser RangeError). 512 levels are still read."""
    for d in ("tools", "schemas"):
        (tmp_path / d).mkdir()
    for depth in (513, 100_000):
        deep = "[" * (depth - 1) + "]" * (depth - 1)
        (tmp_path / "tools" / "deep.json").write_text(
            f'{{"name": "n", "description": "d", "parameters": {deep}}}', encoding="utf-8"
        )
        (tmp_path / "schemas" / "deep.json").write_text(f'{{"a": {deep}}}', encoding="utf-8")
        monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
        for kind, load in (("tool", load_tool_asset), ("tool", load_tool), ("schema", load_schema)):
            with pytest.raises(ValueError) as caught:
                load("deep")
            assert type(caught.value).__name__ == "ValueError"
            path = tmp_path / f"{kind}s" / "deep.json"
            assert str(caught.value) == (
                f"{kind} asset {path} is nested too deeply (more than 512 levels), "
                "so this refuses to read it"
            )
    ok = "[" * 511 + "]" * 511
    (tmp_path / "schemas" / "ok.json").write_text(f'{{"a": {ok}}}', encoding="utf-8")
    assert list(load_schema("ok")) == ["a"]
