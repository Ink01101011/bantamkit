//! G7-1 (J95-3, #316 G7): an arrow callback with a parameter spelled `_` catches the extra
//! arguments in `*_js_extra`, not `*_` (RULES.md, *G7 rules*). touch/log.ts's `age` maps and
//! filters with `(_, i) => ...`; `lambda _, i, *_: i` repeats a parameter name, which Python
//! refuses when it compiles the module, so the generated touch log would not even import.
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/g7_1_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/g7_1_probe.node.txt`). Pinned NOT MOVING the other callbacks: a
//! callback with no `_` parameter keeps `*_`, so no committed module changes bytes. Red: the
//! module written with `*_` in place of `*_js_extra` does not import. J95-X extends the rule to a
//! class constructor's parameter spelled `_` (`def __init__(self, _, b, *_)` did not import).

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/g7_1_probe.node.txt");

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
    let source = include_str!("fixtures/g7_1_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/g7_1_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
}

/// `probe()` as JSON under Python, or the last line of the error it raised.
fn answer(dir: &Path, code: &str) -> String {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        ts2py::shipped(ts2py::RUNTIME, ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
    std::fs::write(package.join("g7_1_probe.py"), code).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import g7_1_probe as m, _ts2py_runtime as r\nprint(r._js_json_stringify(m.probe()))\n")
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
fn g7_1_underscore_parameter_answers_like_node() {
    let code = compiled().code;
    for want in [
        "lambda _, i, *_js_extra: i",
        "lambda a, _, *_js_extra:",
        "[_js_len(_) for _ in xs]",
        "lambda a, x, *_: ",
        "def __init__(self, _, b, *_js_extra):",
        "def __init__(self, a, b, *_):",
    ] {
        assert!(code.contains(want), "`{want}` missing in:\n{code}");
    }
    assert!(
        !code.contains("lambda _, i, *_:"),
        "a repeated `_` is still written:\n{code}"
    );
    let dir = scratch("g7-1-probe");
    assert_eq!(answer(&dir, &code), NODE_PROBE.trim_end());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn g7_1_goes_red_with_the_repeated_name() {
    let code = compiled().code.replace("*_js_extra", "*_");
    let dir = scratch("g7-1-mutant");
    let got = answer(&dir, &code);
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        got.starts_with("raised: SyntaxError: duplicate argument '_'"),
        "the mutant imported: {got}"
    );
}
