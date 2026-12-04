//! G7-2 and G7-3 (J95-1C, #316 G7), RULES.md *G7 rules*.
//!
//! G7-2: `x instanceof Map`, the builtin Map (not a compiled class or a local of that name), is
//! `_js_instanceof(x, _JsMap)`: every Map the subset makes is a `_JsMap` and nothing else is one.
//! touch/refs.ts's `resolveRef` takes its renames as a Map or a plain object and reads the one it
//! was given; before this rule ts2py refused the test.
//!
//! G7-3 (no emitter change; a check): a quantifier over a class in a regex WITHOUT the `u` flag
//! counts UTF-16 code units, as JS does, because ts2py matches every regex over the subject's code
//! units (`_js_code_units`): `'[^'\n]{2,}'` takes a single astral character, which is two units.
//! A regex with `u` stays refused ("regex flags other than g"). replynative.ts's quote rule (owner
//! ruling 2026-12-04 Q9, code points) is spelled without `u` on that footing.
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/g7_2_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/g7_2_probe.node.txt`). Red: the Map test written against `_JsSet`
//! (G7-2), and the regex matched over the code points of the subject instead of its units (G7-3).

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/g7_2_probe.node.txt");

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
    let source = include_str!("fixtures/g7_2_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/g7_2_probe.ts", source)], &options)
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
    std::fs::write(package.join("g7_2_probe.py"), code).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import g7_2_probe as m, _ts2py_runtime as r\nprint(r._js_json_stringify(m.probe()))\n")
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
fn g7_2_and_g7_3_answer_like_node() {
    let code = compiled().code;
    assert!(
        code.contains("_js_instanceof(v, _JsMap)")
            && code.contains("_js_instanceof(renames, _JsMap)"),
        "`instanceof Map` is not the `_JsMap` test:\n{code}"
    );
    let dir = scratch("g7-2-probe");
    assert_eq!(answer(&dir, &code, |r| r), NODE_PROBE.trim_end());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn g7_2_goes_red_against_another_class() {
    let code = compiled().code.replace(", _JsMap)", ", _JsSet)");
    let dir = scratch("g7-2-mutant");
    let got = answer(&dir, &code, |r| r);
    let _ = std::fs::remove_dir_all(&dir);
    assert_ne!(
        got,
        NODE_PROBE.trim_end(),
        "the mutant still answers as Node"
    );
}

#[test]
fn g7_3_goes_red_over_code_points() {
    // The runtime's code-unit view of a string made the identity: the regex then sees code points.
    let mutant = |r: String| {
        let marker = "def _js_code_units(text):\n";
        assert!(r.contains(marker), "the runtime has no `_js_code_units`");
        r.replace(marker, &format!("{marker}    return text\n"))
    };
    let dir = scratch("g7-3-mutant");
    let got = answer(&dir, &compiled().code, mutant);
    let _ = std::fs::remove_dir_all(&dir);
    assert_ne!(
        got,
        NODE_PROBE.trim_end(),
        "the mutant still answers as Node"
    );
}

#[test]
fn g7_3_a_u_flag_stays_refused() {
    let source = "export const R = /'[^'\\n]{2,}'/u;\n";
    let options = ts2py::Options::default();
    let refused = ts2py::compile_modules(&[("src/g7_3_u.ts", source)], &options)
        .err()
        .expect("a `u` regex compiled");
    assert!(
        refused
            .iter()
            .any(|l| l.contains("regex flags other than g")),
        "{refused:?}"
    );
}
