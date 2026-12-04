//! J93-PF (#316 G5): a lambda ts2py writes inside a generator expression binds the generator's
//! variables it reads as defaults (`lambda u=u: reviewed(u)`), because mypyc 2.4.1 compiles the
//! unbound form to raise `UnboundLocalError: local variable "u"` (RULES.md, *J90-P7 rules*, the
//! J93-PF item).
//! `tests/fixtures/j93pf_probe.ts` holds each shape: `&&` in `some`, `||` in `every`, `??` in
//! `some`, a thunk in a thunk, a generator inside a callback, and the list-comprehension forms
//! (`filter`, `map`) mypyc compiled correctly unbound. Its answer, with the log of which right
//! sides ran (the short-circuit), is pinned against what Node v26.13.0 printed, in pure Python
//! and, when `TS2PY_MYPYC` names a `mypyc`, compiled.

use std::path::{Path, PathBuf};
use std::process::Command;

/// `JSON.stringify(probe())` as Node v26.13.0 printed it. Each answer is followed by the right
/// sides that ran: `r1`, `r3` and never `r0` / `r2` (`&&` skips a falsy left), and so on.
const NODE_PROBE: &str = r#"[true,["r1","r3"],false,["l0"],true,["k0","f0","k1","f1","k2"],true,["r1","l1","r3"],[false,false,true,true,true,true],[],[3,5],["r1","r3","r5"],[-1,-1,7,-1,-1,-1],["k0","k1","k2","k3","k4","k5"]]"#;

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
    let source = include_str!("fixtures/j93pf_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j93pf_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
}

fn package(dir: &Path, module: &ts2py::Compiled) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        ts2py::shipped(ts2py::RUNTIME, ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
    std::fs::write(package.join("j93pf_probe.py"), &module.code).unwrap();
}

const DRIVER: &str = r#"
import sys
sys.path.insert(0, sys.argv[1])
from pkg import j93pf_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()), m.__file__.endswith(".py"))
"#;

fn run(dir: &Path) -> String {
    let out = Command::new(python())
        .arg("-c")
        .arg(DRIVER)
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("python");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn j93pf_thunks_in_a_generator_bind_its_variable() {
    let code = compiled().code;
    for taken in [
        "any(_js_truthy(_js_and(done(u), lambda u=u: reviewed(u))) for u in units)",
        "all(_js_truthy(_js_or(done(u), lambda u=u: late(u))) for u in units)",
        "any(_js_gt(_js_coalesce(lookup(u), lambda u=u: fallback(u)), 6) for u in units)",
        // Each lambda made in the generator binds what it reads, the inner one from the outer's.
        "lambda u=u: _js_or(reviewed(u), lambda u=u: late(u))",
        // Only the generator's variable: `u` is the enclosing callback's parameter.
        "_js_m_map(units, lambda u, *_: any(_js_truthy(_js_and(done(v), lambda v=v: _js_gt(_js_add(v, u), 6))) for v in units))",
        // A list comprehension's thunk is left as it was.
        "[u for u in units if _js_truthy(_js_and(done(u), lambda: reviewed(u)))]",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
}

#[test]
fn j93pf_probe_answers_like_node_interpreted() {
    let dir = scratch("j93pf-py");
    package(&dir, &compiled());
    assert_eq!(run(&dir), format!("{NODE_PROBE} True\n"));
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the same package
/// compiled: the probe module and the runtime are extension modules, and answer as interpreted.
/// Unbound (ts2py before J93-PF) the probe raised `UnboundLocalError: local variable "u"`.
#[test]
fn j93pf_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j93pf-mypyc");
    package(&dir, &compiled());
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j93pf_probe.py"])
        .current_dir(&dir)
        .output()
        .expect("mypyc");
    assert!(
        build.status.success(),
        "mypyc failed:\n{}{}",
        String::from_utf8_lossy(&build.stdout),
        String::from_utf8_lossy(&build.stderr)
    );
    assert_eq!(run(&dir), format!("{NODE_PROBE} False\n"));
}
