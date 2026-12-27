"""Build-output contract: inputs survive, failures do not promote stale files."""
import importlib.util
import json
from pathlib import Path
from subprocess import CalledProcessError

import pytest

REPO = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "build_python", REPO / "tools/crabpot/build-python.py",
)
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)


@pytest.mark.parametrize(("npm", "pep"), [
    ("1.2.3", "1.2.3"), ("1.2.3-beta.2", "1.2.3b2"),
    ("1.2.3-alpha.1", "1.2.3a1"), ("1.2.3-rc.3", "1.2.3rc3"),
])
def test_version_mapping(npm, pep):
    assert builder.python_version(npm) == pep


def test_invalid_version_refused():
    with pytest.raises(ValueError):
        builder.python_version("1.2.3-unknown.4")


def test_package_promotion(tmp_path, monkeypatch):
    monkeypatch.setattr(builder, "ROOT", tmp_path)
    template = tmp_path / "tools/python-package/src/bantamkit"
    template.mkdir(parents=True)
    (template / "__init__.py").write_text('__version__ = "0.0.0"\n', encoding="utf-8")
    tests = tmp_path / "tests/python"
    tests.mkdir(parents=True)
    (tests / "test_example.py").write_text("# example\n", encoding="utf-8")
    ts = tmp_path / "runtime-ts"
    ts.mkdir()
    (ts / "package.json").write_text(json.dumps({"version": "1.2.3-beta.2"}), encoding="utf-8")
    out = tmp_path / "runtime-py"
    out.mkdir()
    (out / "previous").write_text("old", encoding="utf-8")

    def fail(*args, **kwargs):
        raise CalledProcessError(1, args[0])

    monkeypatch.setattr(builder.subprocess, "run", fail)
    with pytest.raises(CalledProcessError):
        builder.build()
    assert (out / "previous").read_text(encoding="utf-8") == "old"

    def compile_stub(args, **kwargs):
        generated = Path(args[-1])
        generated.mkdir()
        (generated / "example.py").write_text("# generated\n", encoding="utf-8")

    monkeypatch.setattr(builder.subprocess, "run", compile_stub)
    builder.build()
    assert not (out / "previous").exists()
    assert (out / "tests/test_example.py").exists()
    assert (out / "src/bantamkit/_generated/example.py").exists()
    assert '1.2.3b2' in (out / "src/bantamkit/__init__.py").read_text(encoding="utf-8")
    assert '0.0.0' in (template / "__init__.py").read_text(encoding="utf-8")
