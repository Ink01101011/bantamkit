//! J94-5 (#316 G6: `skillaudit.ts` and `skillhost.ts`, the catalogue audit and its host facts):
//! what generating them needed.
//!
//! - The emitter rule G6-11: `ns.f.g(...)` of a namespace-imported Node module is the module's
//!   adapter row named `f.g` (`fs.realpathSync.native(p)`); no row is a refusal.
//! - The `node:fs` rows `realpathSync` (Node v26's JS walk, ported) and `realpathSync.native`
//!   (realpath(3)), and `readdirSync(p, {withFileTypes: true})`'s `Dirent`.
//! - The runtime's Buffer search widened: `indexOf` / `includes` of a non-empty Buffer, and
//!   `lastIndexOf` of a byte with an offset, on a Buffer and on a `subarray` (a `memoryview`).
//!
//! Every expected value is what Node v26.13.0 printed for `tests/fixtures/j94_5_probe.ts` (the
//! command is in its header), in `fixtures/j94_5_probe.node.txt`. Each piece is shown red under a
//! mutation in `j94_5_each_piece_goes_red_under_a_mutation` (`includes` of a Buffer in crabpot's own
//! `tests/j94_5p.rs`). POSIX only (the bed holds symlinks
//! and FIFOs). A name that is not UTF-8 is not in the bed: APFS refuses one (EILSEQ).

#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::process::Command;

mod common;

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

fn fifo(at: &Path) {
    let made = Command::new("mkfifo").arg(at).status().expect("mkfifo");
    assert!(made.success(), "mkfifo {}", at.display());
}

/// The tree the probe expects (its header): made here because crabpot has no `symlinkSync` row.
fn bed(dir: &Path) {
    use std::os::unix::fs::symlink;
    std::fs::create_dir_all(dir.join("real/dir")).unwrap();
    std::fs::write(dir.join("file2"), "file2").unwrap();
    std::fs::write(dir.join("real/file2"), "real/file2").unwrap();
    fifo(&dir.join("fifo"));
    symlink("real", dir.join("link")).unwrap();
    symlink(dir.join("real"), dir.join("abs")).unwrap();
    symlink("real/dir", dir.join("deep")).unwrap();
    symlink("deep/..", dir.join("cross")).unwrap();
    symlink("missing", dir.join("dangling")).unwrap();
    symlink("loop2", dir.join("loop1")).unwrap();
    symlink("loop1", dir.join("loop2")).unwrap();
    symlink("fifo", dir.join("tofifo")).unwrap();
    let list = dir.join("list");
    std::fs::create_dir_all(list.join("d")).unwrap();
    std::fs::write(list.join("f"), "f").unwrap();
    symlink("f", list.join("lf")).unwrap();
    symlink("d", list.join("ld")).unwrap();
    symlink("nowhere", list.join("gone")).unwrap();
    fifo(&list.join("p"));
    std::fs::write(list.join("\u{e9}"), "e").unwrap();
    std::fs::write(list.join("\u{1F600}"), "smile").unwrap();
}

fn package(dir: &Path, runtime: &str, adapters: &str, code: &str) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_crabpot_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_crabpot_adapters.py"), adapters).unwrap();
    std::fs::write(package.join("j94_5_probe.py"), code).unwrap();
}

fn options() -> crabpot::Options {
    crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    }
}

fn compiled() -> crabpot::Compiled {
    crabpot::compile_modules(
        &[(
            "runtime-ts/src/j94_5_probe.ts",
            include_str!("fixtures/j94_5_probe.ts"),
        )],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
    .remove(0)
}

const NODE: &str = include_str!("fixtures/j94_5_probe.node.txt");

/// `JSON.stringify(probe(bed))` under Python, with these support modules and this module code.
fn answer(runtime: &str, adapters: &str, code: &str, name: &str) -> String {
    let dir = scratch(name);
    let work = dir.join("bed");
    std::fs::create_dir_all(&work).unwrap();
    bed(&work);
    package(&dir, runtime, adapters, code);
    let out = run_python(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j94_5_probe as m, _crabpot_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n",
        &[&dir, &work],
    );
    std::fs::remove_dir_all(&dir).unwrap();
    out.trim_end().to_string()
}

#[test]
fn j94_5_rules_answer_like_node() {
    let code = compiled().code;
    let calls = common::by_row_name(&code);
    for lowered in [
        "realpath_sync_native(path_join(dir, p))",
        "realpath_sync(path_join(dir, p))",
        "readdir_sync(path_join(dir, \"list\"), {\"withFileTypes\": True})",
    ] {
        assert!(calls.contains(lowered), "`{lowered}` missing in:\n{code}");
    }
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    assert_eq!(
        answer(crabpot::runtime_single(), &adapters, &code, "j94-5-probe"),
        NODE.trim_end()
    );
}

/// `ns.f.g(...)` with no row named `f.g` keeps a refusal, and a local `ns` is not a module.
#[test]
fn j94_5_only_a_declared_row_answers_ns_f_g() {
    for (source, refusal) in [
        (
            "import * as fs from 'node:fs';\nexport function g(p: string): unknown { return fs.promises.readFile(p); }\n",
            "node:fs function promises.readFile: no declared adapter",
        ),
        (
            "import * as fs from 'node:fs';\nexport function g(p: string): unknown { return fs.realpathSync.other(p); }\n",
            "node:fs function realpathSync.other: no declared adapter",
        ),
    ] {
        let refused = crabpot::compile_modules(&[("runtime-ts/src/t.ts", source)], &options())
            .err()
            .unwrap_or_else(|| panic!("compiled:\n{source}"));
        assert!(refused.iter().any(|l| l.contains(refusal)), "{refused:?}");
    }
}

/// One mutation per piece, each a plausible wrong port of it: the answer moves.
#[test]
fn j94_5_each_piece_goes_red_under_a_mutation() {
    let want = NODE.trim_end();
    let code = compiled().code;
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    // The rule bound to the JS walk instead of realpath(3) (`cross` answers differently).
    let join = common::local(&code, "path_join");
    let call = |row: &str| format!("{}({join}(dir, p))", common::local(&code, row));
    let walked = code.replace(&call("realpath_sync_native"), &call("realpath_sync"));
    assert_ne!(walked, code, "ns.f.g: the mutation site moved");
    let got = answer(
        crabpot::runtime_single(),
        &adapters,
        &walked,
        "j94-5-mutant-rule",
    );
    assert!(!got.starts_with("raised: "), "ns.f.g: the mutant {got}");
    assert_ne!(
        got, want,
        "ns.f.g bound to the JS walk: the mutant answered as Node does"
    );
    for (what, from, to) in [
        // the JS walk as CPython's strict realpath (`..` after the links, not before)
        (
            "realpathSync as os.path.realpath",
            "    p = path_resolve(text)\n    seen_links = {}",
            "    return _os.path.realpath(text, strict=True)\n    p = path_resolve(text)\n    seen_links = {}",
        ),
        // the walk not stopping after a link to a pipe
        (
            "realpathSync pipe stop",
            "            if reached_pipe_or_socket:\n                break\n",
            "            if False:\n                break\n",
        ),
        // realpath.native as the non-strict realpath (a dangling link answered, not refused)
        (
            "realpathSync.native non-strict",
            "    return _realpath_native(_node_path(path, \"fs.realpathSync.native\"))",
            "    return _os.path.realpath(_node_path(path, \"fs.realpathSync.native\"))",
        ),
        // a Dirent typed by what a link names (the directory test following it, first)
        (
            "Dirent follows links",
            "    if entry.is_symlink():\n        return \"link\"\n",
            "    if entry.is_dir():\n        return \"dir\"\n    if entry.is_symlink():\n        return \"link\"\n",
        ),
        // a Dirent with no link type at all
        (
            "Dirent link test",
            "    if entry.is_symlink():\n        return \"link\"\n",
            "    if False:\n        return \"link\"\n",
        ),
    ] {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(
                crabpot::runtime_single(),
                &mutated,
                &code,
                "j94-5-mutant-adapter"
            ),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
    for (what, from, to) in [
        // `lastIndexOf` searching strictly before the offset (J94-5P: the whole-offset fast path
        // answers the probe's searches; crabpot's `tests/j94_5p.rs` holds it equal to the
        // general path, whose own lines that check turns red)
        (
            "Buffer.lastIndexOf bound",
            "        end = size if offset is _JS_UNDEFINED or offset >= size else offset + 1\n",
            "        end = size if offset is _JS_UNDEFINED or offset >= size else offset\n",
        ),
        // a Buffer needle searched from 0 whatever the offset
        (
            "Buffer.indexOf offset",
            "            return buffer.find(search, at)\n",
            "            return buffer.find(search)\n",
        ),
    ] {
        assert!(
            crabpot::runtime_single().contains(from),
            "{what}: the mutation site moved"
        );
        let runtime = crabpot::runtime_single().replacen(from, to, 1);
        assert_ne!(
            answer(&runtime, &adapters, &code, "j94-5-mutant-runtime"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
}
