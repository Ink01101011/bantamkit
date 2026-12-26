#!/usr/bin/env python3
"""Write `_generated/` from the TypeScript sources with the pinned crabpot, or check it.

    python3 tools/crabpot/regen.py [--check] [--out DIR] [--config FILE]

The calls and their sources are `modules.json`, the pin is `pin.json`. The compiler is `$CRABPOT_BIN`,
else `cargo run --release --locked` in the host crate (the folder of the host file), with the cargo
`$CRABPOT_CARGO` names or the one on PATH. Everything is
compiled into a temporary folder first: a failed call changes nothing.

A call writes one module (`output`), or one flat module per source, or, with `package_root`, a
folder per folder below that root. Such a call may also have `packages`, the import names it maps:
`{"NAME": "DIR", "NAME/SUB": "DIR/..."}`, both paths inside the source tree of NAME, which
`pin.json` pins under `packages`; its source `NAME/x.ts` is the file `DIR/x.ts` there. The trees are
in `$CRABPOT_SOURCES`, else `~/.cache/bantamkit-offline/sources`, put there by `provision.sh`.

The `*.crabpot-src.json` sidecars are written without the function texts (`slim_sidecar`): each
function keeps its name, line and length, and `String()` of a compiled function raises `TypeError`.

Exit 0: written, or equal. 1: `--check` found a difference. 2: nothing was compiled or compared.
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DEFAULT_CONFIG = ROOT / "tools" / "crabpot-bantamkit" / "crabpot.toml"
# What a build or an import leaves in the folder; never compared, never removed.
BUILT = {".pyc", ".pyd", ".so"}


class Stop(Exception):
    pass


def run(command):
    done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=False)
    if done.returncode:
        said = " ".join(command)
        said = said if len(said) <= 600 else f"{said[:300]} ... {said[-300:]}"
        raise Stop(f"{done.stderr.rstrip()}\nexit {done.returncode} from: {said}")
    return done


def compiler(config, pin):
    """The command that runs the compiler, checked for the pinned version."""
    if os.environ.get("CRABPOT_BIN"):
        command = [str(Path(os.environ["CRABPOT_BIN"]).resolve())]
    else:
        lock = config.parent / "Cargo.lock"
        if not lock.is_file() or f"#{pin['rev']}\"" not in lock.read_text(encoding="utf-8"):
            raise Stop(f"{lock} does not lock the pinned commit {pin['rev']}")
        cargo = os.environ.get("CRABPOT_CARGO") or shutil.which("cargo") or str(Path.home() / ".cargo" / "bin" / "cargo")
        manifest = str(config.parent / "Cargo.toml")
        command = [cargo, "run", "--release", "--locked", "--quiet", "--manifest-path", manifest, "--"]
    said = run([*command, "--version"]).stdout.strip()
    if said != f"crabpot {pin['version']}":
        raise Stop(f"the compiler says {said!r}, pin.json wants 'crabpot {pin['version']}'")
    return command


def tree_sha256(folder):
    """The content hash of a source tree: the sha256 of its `<sha256>  <path>` lines, sorted by path."""
    lines = []
    for path in folder.rglob("*"):
        if path.is_symlink():
            raise Stop(f"{path} is a link; a pinned source tree holds files only")
        if path.is_file():
            name = path.relative_to(folder).as_posix()
            lines.append((name, f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {name}\n"))
    return hashlib.sha256("".join(line for _, line in sorted(lines)).encode()).hexdigest()


def package_tree(name, pin):
    """The folder of a pinned package's sources, checked for the pinned content."""
    if name not in pin.get("packages", {}):
        raise Stop(f"pin.json does not pin the package {name}")
    want = pin["packages"][name]
    store = os.environ.get("CRABPOT_SOURCES") or Path.home() / ".cache" / "bantamkit-offline" / "sources"
    folder = Path(store).resolve() / f"{name}-{want['rev']}"
    if not folder.is_dir():
        raise Stop(f"no sources of {name} at {folder}; run tools/crabpot/provision.sh --source {name}=<its clone>")
    got = tree_sha256(folder)
    if got != want["sha256"]:
        raise Stop(f"{folder} has the content hash {got}, pin.json has {want['sha256']}")
    return folder


def package_call(call, pin):
    """The sources of a call as paths, and its `--package-root` and `--package` arguments."""
    if "package_root" not in call:
        if "packages" in call:
            raise Stop("modules.json: a call with `packages` needs a `package_root`")
        return call["sources"], []
    mapped = call.get("packages", {})
    trees = {name: package_tree(name, pin) for name in mapped if "/" not in name}
    arguments = ["--package-root", call["package_root"]]
    for entry, folder in sorted(mapped.items()):  # a package before its own sub-paths
        name = entry.split("/")[0]
        if name not in trees:
            raise Stop(f"modules.json maps {entry} but not {name}")
        arguments += ["--package", f"{entry}={trees[name] / folder}"]
    sources = []
    for source in call["sources"]:
        name, _, rest = source.partition("/")
        sources.append(str(trees[name] / mapped[name] / rest) if name in trees else source)
    return sources, arguments


def compile_all(command, config, modules, pin, tmp):
    """`{relative path: bytes}` of everything the calls write."""
    base = [*command, "--config", str(config)]
    runtime = ["--runtime-module", modules["runtime_module"]]
    adapter = modules["adapter_module"]
    made = {}
    for number, call in enumerate(modules["calls"]):
        out = tmp / str(number)
        out.mkdir()
        sources, package = package_call(call, pin)
        to = ["-o", str(out / call["output"])] if "output" in call else ["--out-dir", str(out)]
        done = run([*base, *sources, *to, *package, *runtime, "--adapter-module", adapter])
        sys.stderr.write(done.stderr)
        part = files(out, set())
        if made.keys() & part.keys():
            raise Stop(f"two calls write {', '.join(sorted(made.keys() & part.keys()))}")
        made |= part
    adapters = f"{adapter.lstrip('.')}.py"
    run([*base, "--emit-adapters", str(tmp / adapters), *runtime])
    return made | {adapters: (tmp / adapters).read_bytes()}


def check_runtime(made, pin):
    """A compiler of the right version but another runtime would write another hash into the modules."""
    checks = [name for name, data in made.items() if name.endswith(".py") and b"RUNTIME_SHA256" in data]
    wrong = [name for name in checks if pin["runtime_sha256"].encode() not in made[name]]
    if wrong or not checks:
        raise Stop(f"the output does not carry pin.json's runtime_sha256: {', '.join(wrong) or 'no module checks it'}")


def slim_sidecar(data):
    """A sidecar as it is committed: `text` null, compact, one function on a line.

    crabpot_runtime answers a compiled function's `name` and `length` from the other keys. The text
    serves `String()` of a function, and `new`, `instanceof` and `prototype` of one the compiler did
    not register as a constructor; without it each of these raises `TypeError`. No compiled source
    does any of them with a compiled function, and the texts were a quarter of the installed package.
    """
    sidecar = json.loads(data)
    compact = {"ensure_ascii": False, "separators": (",", ":")}
    functions = [json.dumps(item | {"text": None}, **compact) for item in sidecar.pop("functions")]
    head = json.dumps(sidecar, **compact)[:-1]
    return (head + ',"functions":[\n' + ",\n".join(functions) + "\n]}\n").encode()


def files(folder, kept):
    """`{relative path: bytes}` of what the folder holds, without the hand-written and the built files."""
    found = {}
    for path in sorted(folder.rglob("*")):
        name = path.relative_to(folder).as_posix()
        if path.is_file() and name not in kept and path.suffix not in BUILT and "__pycache__" not in path.parts:
            found[name] = path.read_bytes()
    return found


def generated(data):
    """Whether a file says that a compiler wrote it: only such a file is removed as stale."""
    head = data[:400]
    return head.startswith((b"# Generated by ", b"# crabpot adapters", b"# ts2py adapters", b"# ts2py runtime")) or (
        head.startswith(b"{") and b'"crabpot' in head
    )


def write(made, target, kept):
    target.mkdir(parents=True, exist_ok=True)
    for name, data in files(target, kept).items():
        if name in made:
            continue
        if generated(data):
            (target / name).unlink()
            for folder in (target / name).parents:
                if folder == target or any(folder.iterdir()):
                    break
                folder.rmdir()
            print(f"removed (no longer generated): {name}")
        else:
            print(f"left in place (not generated): {name}")
    for name, data in made.items():
        (target / name).parent.mkdir(parents=True, exist_ok=True)
        (target / name).write_bytes(data)
    print(f"wrote {len(made)} files to {target}")


def check(made, target, kept):
    have = files(target, kept)
    report = (
        [f"differs: {name}" for name in sorted(made.keys() & have.keys()) if made[name] != have[name]]
        + [f"missing: {name}" for name in sorted(made.keys() - have.keys())]
        + [f"extra: {name}" for name in sorted(have.keys() - made.keys())]
    )
    for line in report:
        print(line)
    print(f"{len(report)} differences from {target}" if report else f"{len(made)} files equal in {target}")
    return 1 if report else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="compare with the folder, write nothing")
    parser.add_argument("--out", type=Path, help="the folder (default: modules.json's out_dir)")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="the host file")
    args = parser.parse_args(argv)
    try:
        pin = json.loads((HERE / "pin.json").read_text(encoding="utf-8"))
        modules = json.loads((HERE / "modules.json").read_text(encoding="utf-8"))
        config = args.config.resolve()
        if not config.is_file():
            raise Stop(f"no host file at {config}")
        target = args.out.resolve() if args.out else ROOT / modules["out_dir"]
        kept = set(modules["kept"])
        with tempfile.TemporaryDirectory(prefix="crabpot-regen-") as tmp:
            made = compile_all(compiler(config, pin), config, modules, pin, Path(tmp))
        check_runtime(made, pin)
        for name in made:
            if name.endswith(".crabpot-src.json"):
                made[name] = slim_sidecar(made[name])
        if args.check:
            return check(made, target, kept)
        write(made, target, kept)
        return 0
    except (Stop, OSError) as error:
        print(f"regen: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
