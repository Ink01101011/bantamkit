//! J94-4 (#316 G6: `skillfile.ts`, the skill file): what generating it needed.
//!
//! - A call `o.f(...)` where `o` is a module `const` bound to an object literal of module
//!   functions (`{ write: writeSeam }`, a seam table) and `f` one of its keys: `o["f"](...)`, the
//!   function the key holds when the call runs (a test replaces it, on either side).
//! - `new Date(ms).getUTCMilliseconds()` (`_js_date_utc(ms, "Milliseconds")`), beside the six
//!   fields J93-3 lowered: the millisecond of TimeClip(ms), counted back before 1970, NaN for an
//!   invalid Date.
//! - The `node:fs` rows widened: `mkdirSync(p)` with no options (mkdir(2): EEXIST, ENOENT),
//!   `rmSync(p, {recursive: true, force: true})` (Node v26's `std::filesystem::remove_all`: a
//!   symlink removed, never followed; a missing path nothing to do), `writeSync(fd, buf, offset,
//!   length)` (one write of the slice), `fsyncSync(fd)`, and a NUL in a path as Node's TypeError
//!   with Node's sentence naming the argument (`path`, `oldPath`, `newPath`).
//!
//! Every expected value is what Node v26.13.0 printed for `tests/fixtures/j94_4_probe.ts` (the
//! command is in its header), in `fixtures/j94_4_probe.node.txt`. The seam table and each
//! adapter are shown red under a mutation in `j94_4_each_rule_goes_red_under_a_mutation`; the
//! runtime's millisecond is crabpot's own row (`dictionary/proofs/method.getUTCMilliseconds.jsonl`
//! there). POSIX only (the bed holds symlinks).

#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

/// What the script printed, or (a mutant that crashed) `raised:` and the last line of its stderr.
fn run_python(script: &str, args: &[&Path]) -> String {
    let python = python();
    let run = Command::new(&python)
        .arg("-c")
        .arg(script)
        .args(args)
        .output()
        .unwrap_or_else(|err| {
            panic!("cannot run {python}: {err}; this test runs generated code under Python (set CRABPOT_PYTHON)")
        });
    if !run.status.success() {
        let err = String::from_utf8_lossy(&run.stderr).to_string();
        return format!("raised: {}", err.trim_end().lines().last().unwrap_or(""));
    }
    String::from_utf8(run.stdout).unwrap()
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The tree the probe expects (its header): made here because crabpot has no `symlinkSync` row.
fn bed(dir: &Path) {
    std::fs::create_dir_all(dir.join("keep/inside")).unwrap();
    std::fs::create_dir_all(dir.join("t/x/y")).unwrap();
    std::fs::write(dir.join("keep/inside/k"), "k").unwrap();
    std::fs::write(dir.join("t/x/y/z"), "z").unwrap();
    std::fs::write(dir.join("t/w"), "w").unwrap();
    std::os::unix::fs::symlink("../keep", dir.join("t/link")).unwrap();
    std::os::unix::fs::symlink("keep", dir.join("l")).unwrap();
}

fn package(dir: &Path, runtime: &str, adapters: &str, code: &str) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_crabpot_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_crabpot_adapters.py"), adapters).unwrap();
    std::fs::write(package.join("j94_4_probe.py"), code).unwrap();
}

fn compiled() -> crabpot::Compiled {
    let options = crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    };
    crabpot::compile_modules(
        &[(
            "runtime-ts/src/j94_4_probe.ts",
            include_str!("fixtures/j94_4_probe.ts"),
        )],
        &options,
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
    .remove(0)
}

const NODE: &str = include_str!("fixtures/j94_4_probe.node.txt");

/// `JSON.stringify(probe(bed))` under Python, with these support modules and this module code.
fn answer(runtime: &str, adapters: &str, code: &str, name: &str) -> String {
    let dir = scratch(name);
    let work = dir.join("bed");
    std::fs::create_dir_all(&work).unwrap();
    bed(&work);
    package(&dir, runtime, adapters, code);
    let out = run_python(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j94_4_probe as m, _crabpot_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n",
        &[&dir, &work],
    );
    std::fs::remove_dir_all(&dir).unwrap();
    out.trim_end().to_string()
}

#[test]
fn j94_4_rules_answer_like_node() {
    let code = compiled().code;
    for lowered in [
        // the seam table: each call reads the key when it runs
        "seams[\"twice\"](5)",
        "seams[\"loud\"](\"a\")",
        "return _js_add(seams[\"twice\"](x), 1)",
        "_js_date_utc(ms, \"Milliseconds\")",
        "fsync_sync(",
    ] {
        assert!(code.contains(lowered), "`{lowered}` missing in:\n{code}");
    }
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    assert_eq!(
        answer(crabpot::runtime_single(), &adapters, &code, "j94-4-probe"),
        NODE.trim_end()
    );
}

/// One mutation per rule, each a plausible wrong port of it: the answer moves.
#[test]
fn j94_4_each_rule_goes_red_under_a_mutation() {
    let want = NODE.trim_end();
    let code = compiled().code;
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    // The seam table read once, at import (the function the key held then), not per call.
    let early = code.replace(
        "return _js_add(seams[\"twice\"](x), 1)",
        "return _js_add(_double(x), 1)",
    );
    assert_ne!(early, code, "seam table: the mutation site moved");
    assert_ne!(
        answer(
            crabpot::runtime_single(),
            &adapters,
            &early,
            "j94-4-mutant-seam"
        ),
        want,
        "seam table read once: the mutant answered as Node does"
    );
    for (what, from, to) in [
        // remove_all following a symlink into the directory it names
        (
            "rmSync follows a symlink",
            "    flags = _os.O_RDONLY | _os.O_DIRECTORY | _os.O_NOFOLLOW | getattr(_os, \"O_CLOEXEC\", 0)\n",
            "    flags = _os.O_RDONLY | _os.O_DIRECTORY | getattr(_os, \"O_CLOEXEC\", 0)\n",
        ),
        // writeSync writing from the start of the buffer, not from `offset`
        (
            "writeSync offset",
            "            return _os.write(fd, memoryview(data)[offset : offset + length])",
            "            return _os.write(fd, memoryview(data)[:length])",
        ),
        // the NUL sentence naming `path` whatever the argument
        (
            "NUL argument name",
            "f\"The argument '{arg}' must be a string, Uint8Array, or URL without null bytes.\"",
            "\"The argument 'path' must be a string, Uint8Array, or URL without null bytes.\"",
        ),
        // mkdirSync with no options as makedirs (no ENOENT under a missing parent)
        (
            "mkdirSync without options",
            "        _os.mkdir(_node_path(path, \"fs.mkdirSync\"), 0o777)\n        return _JS_UNDEFINED",
            "        _os.makedirs(_node_path(path, \"fs.mkdirSync\"), 0o777)\n        return _JS_UNDEFINED",
        ),
    ] {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(
                crabpot::runtime_single(),
                &mutated,
                &code,
                "j94-4-mutant-adapter"
            ),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
}
