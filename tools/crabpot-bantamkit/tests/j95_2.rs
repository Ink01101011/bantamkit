//! J95-2 (#316 G7: `statusline.ts`): what generating it needed.
//!
//! - The global row `Buffer.allocUnsafe` (a `bytearray` of the size; Node's contents are
//!   unspecified and the one caller keeps only what `readSync` filled), in statusline's tail read:
//!   `openSync` / `fstatSync` / `readSync` at a position / `subarray`, the bytes the size `fstat`
//!   reported and no more, a partial first line dropped.
//! - (`resolveEventLogPath`, the other row, calls the hand-written `bantamkit.mcpreport`; it is
//!   compared by `--suite statusline` and `--suite mcp-report`, not here.)
//!
//! The expected line is what Node v26.13.0 printed for `tests/fixtures/j95_2_probe.ts` (the
//! command is in its header), in `fixtures/j95_2_probe.node.txt`. Each piece is shown red under a
//! mutation in `j95_2_each_piece_goes_red_under_a_mutation`. POSIX only (EISDIR on a read).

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
    std::fs::create_dir_all(work.join("sub")).unwrap();
    std::fs::write(work.join("empty"), "").unwrap();
    std::fs::write(work.join("small"), "ab\ncd").unwrap();
    std::fs::write(work.join("long"), "xyz\n0123456789\nlast").unwrap();
    std::fs::write(work.join("nonl"), "aaaaaaaaaaaaa").unwrap();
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
            "runtime-ts/src/j95_2_probe.ts",
            include_str!("fixtures/j95_2_probe.ts"),
        )],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
    .remove(0)
}

const NODE: &str = include_str!("fixtures/j95_2_probe.node.txt");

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
    std::fs::write(package.join("j95_2_probe.py"), code).unwrap();
    let run = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j95_2_probe as m, _crabpot_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n")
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
fn j95_2_tail_read_answers_like_node() {
    let code = compiled().code;
    assert!(
        code.contains("buffer_alloc_unsafe(length)"),
        "`buffer_alloc_unsafe(length)` missing in:\n{code}"
    );
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    assert_eq!(
        answer(crabpot::runtime_single(), &adapters, &code, "j95-2-probe"),
        NODE.trim_end()
    );
}

/// One mutation per piece, each a plausible wrong port of it: the answer moves.
#[test]
fn j95_2_each_piece_goes_red_under_a_mutation() {
    let want = NODE.trim_end();
    let code = compiled().code;
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    for (what, from, to) in [
        // a buffer one byte short of the size asked for
        (
            "allocUnsafe size",
            "        raise TypeError(\"crabpot: Buffer.allocUnsafe of anything but a count is outside the subset\")\n    return bytearray(size)\n",
            "        raise TypeError(\"crabpot: Buffer.allocUnsafe of anything but a count is outside the subset\")\n    return bytearray(max(size - 1, 0))\n",
        ),
        // the read ignoring its position (the file's own offset, 0 after the open)
        (
            "readSync position",
            "    if isinstance(position, (int, float)) and not isinstance(position, bool) and position >= 0:\n",
            "    if False:\n",
        ),
    ] {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(crabpot::runtime_single(), &mutated, &code, "j95-2-mutant"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
}
