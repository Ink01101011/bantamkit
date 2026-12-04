//! G7-4 (J95-4, #316 G7), RULES.md *J95-4*.
//!
//! `s.normalize('NFC')` and `s.normalize()` are `_js_m_normalize`: CPython's
//! `unicodedata.normalize('NFC', s)`, with Node's answer where CPython's Unicode tables are older
//! than Node v26.13.0's (ICU, Unicode 17.0): the 20 canonical pairs Unicode 16.0 made composable
//! and the 56 marks Unicode 15.1-17.0 gave a combining class CPython 3.11 calls 0 (both measured
//! over every code point; RULES.md J95-4). Any other form is refused at run time. touch/repo.ts's
//! `relPath` answers NFC (owner ruling 2026-12-04 Q1).
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/g7_4_probe.ts` (eleven examples
//! and a digest of 4,000 seeded strings over those code points, Hangul, a lone surrogate)
//! against what Node printed (`fixtures/g7_4_probe.node.txt`). Red: the runtime with Node's
//! tables switched off (CPython's own NFC) on a CPython older than Unicode 17.0.

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/g7_4_probe.node.txt");

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn compiled() -> ts2py::Compiled {
    let source = include_str!("fixtures/g7_4_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/g7_4_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
}

/// `probe()` as JSON under Python with the shipped runtime (`runtime` rewrites it first), or the
/// last line of the error it raised.
fn answer(dir: &Path, code: &str, runtime: impl Fn(String) -> String) -> String {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        runtime(ts2py::shipped(
            ts2py::RUNTIME,
            ts2py::host::DEFAULT_SHIPPED_NOTE,
        )),
    )
    .unwrap();
    std::fs::write(package.join("g7_4_probe.py"), code).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import g7_4_probe as m, _ts2py_runtime as r\nprint(r._js_json_stringify(m.probe()))\n")
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("run python (set TS2PY_PYTHON)");
    if out.status.success() {
        String::from_utf8(out.stdout)
            .unwrap()
            .trim_end()
            .to_string()
    } else {
        let err = String::from_utf8_lossy(&out.stderr).to_string();
        format!("raised: {}", err.trim_end().lines().last().unwrap_or(""))
    }
}

#[test]
fn g7_4_answers_like_node() {
    let code = compiled().code;
    assert!(
        code.contains("_js_m_normalize(s, \"NFC\")") && code.contains("_js_m_normalize(s)"),
        "`normalize` is not the runtime helper:\n{code}"
    );
    let dir = scratch("g7-4-probe");
    assert_eq!(answer(&dir, &code, |r| r), NODE_PROBE.trim_end());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn g7_4_goes_red_without_the_node_tables() {
    // CPython's own NFC: the runtime never sends a string through Node's tables.
    let mutant = |r: String| {
        let marker = "    if _JS_NFC_TOUCHED and not _JS_NFC_TOUCHED.isdisjoint(map(ord, text)):\n";
        assert!(
            r.contains(marker),
            "the runtime has no `_JS_NFC_TOUCHED` test"
        );
        r.replace(marker, "    if False:\n")
    };
    let dir = scratch("g7-4-mutant");
    let got = answer(&dir, &compiled().code, mutant);
    let _ = std::fs::remove_dir_all(&dir);
    assert_ne!(
        got,
        NODE_PROBE.trim_end(),
        "the mutant still answers as Node"
    );
}

#[test]
fn g7_4_another_form_is_refused_at_run_time() {
    let source = "export function probe(): unknown {\n  return 'e\\u0301'.normalize('NFD');\n}\n";
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    let code = ts2py::compile_modules(&[("src/g7_4_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
        .code;
    let dir = scratch("g7-4-nfd");
    let got = answer(&dir, &code, |r| r);
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        got.contains(
            "TypeError: ts2py: .normalize() with a form other than 'NFC' is outside the subset"
        ),
        "{got}"
    );
}
