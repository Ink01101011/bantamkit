//! J95-7B (#316 G7: `hookadapter.ts`, the hook dispatch): the adapter rows generating it needed.
//!
//! - `fs.writeFileSync(fd, string)`: the string's UTF-8 at the descriptor's position, looping to
//!   the end, the descriptor left open (the hook's ledger write); `fs.writeFileSync(path, string)`
//!   with no options, Node's default `'utf8'` (the usage-event prune, `writeJsonSafe`).
//! - `hash.update(string)` with no encoding (`'utf8'`, `storeFingerprint`) and
//!   `hash.update(string, 'latin1')` (`factContentDigest`): the low byte of each UTF-16 unit.
//! - (`promptChars`, the `hookio.ts` row this unit added, answered each runtime's own value by
//!   design until J103-A2 removed it (code points on both, compiled); `--suite hooks` pins it, not
//!   this probe. Its twin `mirrorRefusal` was removed by J95-F: H3 is ruled as Node, every throw
//!   out of the mirror's save is `mirror-refused`.)
//!
//! The expected line is what Node v26.13.0 printed for `tests/fixtures/j95_7b_probe.ts` (the
//! command is in its header), in `fixtures/j95_7b_probe.node.txt`. Each piece is shown red under a
//! mutation in `j95_7b_each_piece_goes_red_under_a_mutation`. POSIX only (the bed's bytes).

#![cfg(unix)]

use std::path::PathBuf;
use std::process::Command;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    if dir.exists() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn bed(work: &std::path::Path) {
    std::fs::create_dir_all(work).unwrap();
    std::fs::write(work.join("bytes.bin"), [0xFFu8, 0x00, 0x80, 0x0A, 0x41]).unwrap();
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
            "runtime-ts/src/j95_7b_probe.ts",
            include_str!("fixtures/j95_7b_probe.ts"),
        )],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
    .remove(0)
}

const NODE: &str = include_str!("fixtures/j95_7b_probe.node.txt");

/// The fixture's one JSON line under Python with these support modules.
fn answer(runtime: &str, adapters: &str, code: &str, name: &str) -> String {
    let dir = scratch(name);
    let work = dir.join("bed");
    bed(&work);
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_crabpot_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_crabpot_adapters.py"), adapters).unwrap();
    std::fs::write(package.join("j95_7b_probe.py"), code).unwrap();
    let run = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j95_7b_probe as m, _crabpot_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n")
        .arg(&dir)
        .arg(&work)
        .output()
        .expect("run python (set CRABPOT_PYTHON)");
    let _ = std::fs::remove_dir_all(&dir);
    if run.status.success() {
        String::from_utf8(run.stdout)
            .unwrap()
            .trim_end()
            .to_string()
    } else {
        let err = String::from_utf8_lossy(&run.stderr).to_string();
        format!("raised: {}", err.trim_end().lines().last().unwrap_or(""))
    }
}

#[test]
fn j95_7b_rows_answer_like_node() {
    let code = compiled().code;
    for lowered in [
        "write_file_sync(fd, ",
        "write_file_sync(plain, ",
        "\"latin1\")",
    ] {
        assert!(code.contains(lowered), "`{lowered}` missing in:\n{code}");
    }
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    assert_eq!(
        answer(crabpot::runtime_single(), &adapters, &code, "j95-7b-probe"),
        NODE.trim_end()
    );
}

/// One mutation per piece, each a plausible wrong port of it: the answer moves.
#[test]
fn j95_7b_each_piece_goes_red_under_a_mutation() {
    let want = NODE.trim_end();
    let code = compiled().code;
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    for (what, from, to) in [
        // the descriptor's string written as CPython's strict-replace encode spells a surrogate
        (
            "writeFileSync(fd) encoding",
            "        view = memoryview(_node_utf8(data))\n",
            "        view = memoryview(data.encode(\"utf-8\", \"replace\"))\n",
        ),
        // the descriptor truncated before each write (a path's `w`, not a descriptor's position)
        (
            "writeFileSync(fd) position",
            "        view = memoryview(_node_utf8(data))\n",
            "        _os.ftruncate(path, 0)\n        _os.lseek(path, 0, 0)\n        view = memoryview(_node_utf8(data))\n",
        ),
        // the no-options string written as latin-1, not Node's default utf8
        (
            "writeFileSync(path) default encoding",
            "    elif not rest and options is _JS_UNDEFINED and isinstance(data, str):\n        payload = _node_utf8(data)\n",
            "    elif not rest and options is _JS_UNDEFINED and isinstance(data, str):\n        payload = data.encode(\"latin-1\", \"replace\")\n",
        ),
        // `update(string)` with no encoding refused, as before
        (
            "update default encoding",
            "isinstance(data, str) or encoding not in (_JS_UNDEFINED, \"utf8\", \"utf-8\")",
            "isinstance(data, str) or encoding not in (\"utf8\", \"utf-8\")",
        ),
        // latin1 as UTF-8
        (
            "latin1 bytes",
            "        return text.encode(\"latin-1\")\n",
            "        return text.encode(\"utf-8\", \"surrogatepass\")\n",
        ),
        // a unit past U+00FF as '?', not its low byte
        (
            "latin1 low byte",
            "            out.append(code & 0xFF)\n",
            "            out.append(0x3F)\n",
        ),
    ] {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(crabpot::runtime_single(), &mutated, &code, "j95-7b-mutant"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
}
