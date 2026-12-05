//! J94-7P (#316 G6): the two emitter rules that won back the skill drafter's `unfence`
//! (`skilldraftcore.ts`; RULES.md, *J94-7P rules*).
//!
//! 1. G6-16: `s.replace(/^[C]+|[C]+$/g, '')` of a proven `str`, the same class `C` (G6-5's ASCII
//!    characters listed one by one) on both sides, is `s.strip(C)`; and the pattern of every G6-5 /
//!    G6-16 form may be read through a module `const` bound to the literal (not exported).
//!    Two classes, a one-sided `g`, the alternation without `g`, an exported pattern, another
//!    replacement and an opaque receiver keep the general path.
//! 2. G6-17: a `replace` a compiled class also declares is dispatched (`_js_dispatch`); under an
//!    operand the type-fact round has not proven yet, its answer stays optimistic (as the builtin
//!    call's does), so the binding it initialises is proven a `str` once the operand is. Before,
//!    the first round pinned "nothing proven" on that binding for good (facts only shrink).
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/j94_7p_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/j94_7p_probe.node.txt`), pure and (with `TS2PY_MYPYC`) compiled.
//! Pinned EQUAL TO THE GENERAL PATH in Python over seeded strings (lone surrogates, astral text,
//! every ASCII control, U+2028/U+2029, NBSP): `j94_7p_fast_forms_answer_as_the_general_path`.

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/j94_7p_probe.node.txt");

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
    let source = include_str!("fixtures/j94_7p_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j94_7p_probe.ts", source)], &options)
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
    std::fs::write(package.join("j94_7p_probe.py"), &module.code).unwrap();
}

fn run(script: &str, dir: &Path) -> String {
    let out = Command::new(python())
        .arg("-c")
        .arg(script)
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

const DRIVER: &str = r#"
import sys
sys.path.insert(0, sys.argv[1])
from pkg import j94_7p_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()))
print(m.__file__.endswith(".py"))
"#;

/// Python only: each fast form against the general path it stands in for, over canonical strings
/// (what a JS string is in Python: `_js_from_units` of its units).
const GENERAL: &str = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import j94_7p_probe as m, _ts2py_runtime as r

rnd = random.Random(9477)
pool = [" ", "\t", "\r", "\n", "\x0b", "\x0c", "\xa0", "\u2028", "\u2029", "a", "`", "\u0e01",
        "\ud83d", "\ude00", "\U0001F600", "\ud800", "\udfff"] + [chr(c) for c in range(32)]
def text():
    return r._js_from_units("".join(rnd.choice(pool) for _ in range(rnd.randrange(9))))
def bound_general(s):
    text = r._js_m_replace(s, m._EDGE, "")
    if r._js_m_endsWith(text, "`"):
        text = r._js_m_replace(r._js_m_slice(text, 1, r._js_len(text) - 1), m._EDGE, "")
    return [text, r._js_str(r._js_len(text))]
bad = checked = 0
def same(label, got, want):
    global bad, checked
    checked += 1
    if got != want or type(got) is not type(want):
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(got), repr(want))
for _ in range(20000):
    s = text()
    fast = m._edges__typed(s)
    same("edge", fast[0], r._js_m_replace(s, m._EDGE, ""))
    same("edge literal", fast[1], r._js_m_replace(s, m._EDGE, ""))
    same("left", fast[2], r._js_m_replace(s, m._LEFT, ""))
    same("bound", m._bound__typed(s), bound_general(s))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j94_7p_fast_forms_are_written_where_their_facts_hold() {
    let code = compiled().code;
    for taken in [
        // G6-16 through the module `const`, through the literal, and G6-5 through a `const`; the
        // two classes, the one-sided `g`, the exported pattern, another replacement and the
        // opaque receiver dispatched; the alternation without `g` the one-match `_js_re_replace`.
        "    return [s.strip(\" \\t\\r\\n\"), s.strip(\" \\t\\r\\n\"), s.lstrip(\" \\t\"), \
         _js_dispatch(s, \"replace\", _js_m_replace, _MIXED, \"\"), \
         _js_dispatch(s, \"replace\", _js_m_replace, _ONE_G, \"\"), _js_re_replace(s, _NO_G, \"\"), \
         _js_dispatch(s, \"replace\", _js_m_replace, SHARED, \"\"), \
         _js_dispatch(s, \"replace\", _js_m_replace, _EDGE, \"-\"), \
         _js_dispatch(_opaque(s), \"replace\", _js_m_replace, _EDGE, \"\")]\n",
        // G6-17: `text` is proven a `str`, so `endsWith`, `slice` and `length` are its own.
        "def _bound__typed(s):\n    text = s.strip(\" \\t\\r\\n\")\n    if text.endswith(\"`\"):\n        \
         text = _js_str_slice(text, 1, _js_str_len(text) - 1).strip(\" \\t\\r\\n\")\n    \
         return [text, _js_str(_js_str_len(text))]\n",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
    // The guarded entry keeps the general path for a receiver that is not a `str`.
    assert!(
        code.contains("    text = _js_dispatch(s, \"replace\", _js_m_replace, _EDGE, \"\")\n"),
        "{code}"
    );
}

#[test]
fn j94_7p_probe_answers_like_node_interpreted() {
    let dir = scratch("j94-7p-py");
    package(&dir, &compiled());
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE}True\n"));
}

#[test]
fn j94_7p_fast_forms_answer_as_the_general_path() {
    let dir = scratch("j94-7p-general");
    package(&dir, &compiled());
    assert_eq!(run(GENERAL, &dir), "checked 80000 bad 0\n");
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the same package
/// compiled: the probe module and the runtime are extension modules, and answer as interpreted.
#[test]
fn j94_7p_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j94-7p-mypyc");
    package(&dir, &compiled());
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j94_7p_probe.py"])
        .current_dir(&dir)
        .output()
        .expect("mypyc");
    assert!(
        build.status.success(),
        "mypyc failed:\n{}{}",
        String::from_utf8_lossy(&build.stdout),
        String::from_utf8_lossy(&build.stderr)
    );
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE}False\n"));
}
