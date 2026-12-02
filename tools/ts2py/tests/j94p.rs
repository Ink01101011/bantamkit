//! J94-3P (#316 G6): two fast forms the miner's label tokenizer (`skilllabel.ts`) runs on every
//! character, and `skillfile.ts`, `statusline.ts`, `docread.ts`, `memory/pyyaml.ts` and
//! `memory/dreamre.ts` spell the same way (RULES.md, *J94-3P rules*).
//!
//! 1. `ch.codePointAt(0)` where `ch` is the `const` of a for-of over a proven `str` is `ord(ch)`, an
//!    index: Python iterates a `str` by code point, as a JS for-of iterates a string, so `ch` is
//!    one code point, the number `codePointAt(0)` answers (an astral `ch` is two units in JS, a
//!    lone surrogate one). On any other proven `str` held in a name it is
//!    `(ord(s) if len(s) == 1 else _js_m_codePointAt(s, 0))`; on anything else the helper, as before.
//! 2. An adapter row's `contract = "bool"`: the adapter answers an exact `bool` or raises, so a call
//!    is a proven `bool` (`if f(x):`, `f(x) and y`, no `_js_truthy`, no `_js_and` thunk).
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/j94p_probe.ts`, what Node v26.13.0
//! printed, in pure Python and, when `TS2PY_MYPYC` names a `mypyc`, compiled. Pinned EQUAL TO THE
//! GENERAL PATH, in Python: `ord(ch)` against `_js_m_codePointAt(ch, 0)` for every code point the
//! interpreter can hold (lone surrogates included), and the named form against the helper on
//! strings JS code cannot build (a surrogate pair held as two Python code points); a bool-contract
//! row's code against the same row without its contract.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

/// `JSON.stringify(probe())` as Node v26.13.0 printed it.
const NODE_PROBE: &str = r#"[[[],[97],[3585,3656,3635],[128512,120],[55296],[56320,55296],[101,769],[1114111],[128512]],["",".","TTT","A.","S","SS","..","A","A"],[null,97,3585,128512,55296,56320,101,1114111,128512],[null,97,3585,128512,55296,56320,101,1114111,128512]]"#;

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
    let source = include_str!("fixtures/j94p_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j94p_probe.ts", source)], &options)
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
    std::fs::write(package.join("j94p_probe.py"), &module.code).unwrap();
}

const DRIVER: &str = r#"
import sys
sys.path.insert(0, sys.argv[1])
from pkg import j94p_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()), m.__file__.endswith(".py"))
"#;

/// Python only: each fast form against the helper it stands in for.
const GENERAL: &str = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import j94p_probe as m, _ts2py_runtime as r
bad = checked = 0
# Every code point the interpreter holds, through the for-of form (`ord`) and the helper.
for c in range(0x110000):
    ch = chr(c)
    checked += 1
    if m._for_of__typed(ch) != [r._js_m_codePointAt(ch, 0)]:
        bad += 1
        if bad < 5: print("DIFF for-of", hex(c))
# The named form on short strings, a surrogate pair held as two code points among them (JS code
# cannot build one: a pair in a JS string is one astral character).
pool = ["", "a", "\u0e01", "\ud83d", "\ude00", "\U0001F600", "\ud800", "\udfff", "\u0301"]
rnd = random.Random(94)
for _ in range(20000):
    s = "".join(rnd.choice(pool) for _ in range(rnd.randrange(4)))
    checked += 1
    if m._named__typed(s) != r._js_m_codePointAt(s, 0):
        bad += 1
        if bad < 5: print("DIFF named", repr(s))
# Not a `str`: the guarded entry takes the general path (the same exception as the helper).
for v in [["a"], ("a",), None, 5]:
    for f in (m.for_of, m.named):
        try:
            got = ("ok", f(v))
        except Exception as e:
            got = ("raise", type(e).__name__)
        checked += 1
        if f is m.named:
            try:
                want = ("ok", r._js_m_codePointAt(v, 0))
            except Exception as e:
                want = ("raise", type(e).__name__)
            if got != want:
                bad += 1
                print("DIFF guard", f.__name__, repr(v), got, want)
print("checked", checked, "bad", bad)
"#;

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

#[test]
fn j94p_code_point_of_a_for_of_element_is_ord() {
    let code = compiled().code;
    for taken in [
        // The typed body: a for-of over a proven `str`.
        "    for ch in s:\n        out.append(ord(ch))\n",
        // `ord` is an index, so the comparisons on it are Python's own.
        "        cp = ord(ch)\n        out = _js_cat(out, \"T\" if cp >= 3584 and cp <= 3711",
        // A proven `str` in a name: one code point, else the helper.
        "    return (ord(s) if len(s) == 1 else _js_m_codePointAt(s, 0))\n",
        // Not proven: the guarded entry's for-of, the array's elements.
        "    for ch in s:\n        out.append(_js_m_codePointAt(ch, 0))\n",
        "    for x in xs:\n        out.append(_js_m_codePointAt(x, 0))\n",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
}

#[test]
fn j94p_probe_answers_like_node_interpreted() {
    let dir = scratch("j94p-py");
    package(&dir, &compiled());
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE} True\n"));
}

#[test]
fn j94p_fast_forms_answer_as_the_helper() {
    let dir = scratch("j94p-general");
    package(&dir, &compiled());
    assert_eq!(run(GENERAL, &dir), "checked 1134120 bad 0\n");
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the same package
/// compiled: the probe module and the runtime are extension modules, and answer as interpreted.
#[test]
fn j94p_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j94p-mypyc");
    package(&dir, &compiled());
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j94p_probe.py"])
        .current_dir(&dir)
        .output()
        .expect("mypyc");
    assert!(
        build.status.success(),
        "mypyc failed:\n{}{}",
        String::from_utf8_lossy(&build.stdout),
        String::from_utf8_lossy(&build.stderr)
    );
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE} False\n"));
}

const BOOL_APP: &str = r#"import { isMark } from './helpers.js';

export function marks(s: string): number {
  let n = 0;
  for (const ch of s) if (isMark(ch) && ch !== '\u0301') n += 1;
  return n;
}

export function either(s: string): boolean {
  return isMark(s) || s === '_';
}
"#;

const BOOL_HOST: &str = r##"generator = "ts2py (j94p host)"
shipped_note = "# Shipped form: tests/j94p.rs."
adapter_source = "adapters.py"

[[adapter]]
module = "src/helpers.ts"
name = "isMark"
py_name = "is_mark"
kind = "function"
contract = "bool"
why = "Python is the reference: `unicodedata.category(ch) in ('Mn', 'Mc')`, an exact bool."
"##;

const BOOL_ADAPTERS: &str = r#"# The j94p host's adapters (tests/j94p.rs).
import unicodedata

from __RUNTIME__ import _js_num  # noqa: F401


def is_mark(ch, *_):
    return unicodedata.category(ch) in ("Mn", "Mc")
"#;

#[test]
fn j94p_a_bool_contract_is_a_proven_bool() {
    let dir = scratch("j94p-bool");
    std::fs::write(dir.join("ts2py.toml"), BOOL_HOST).unwrap();
    std::fs::write(dir.join("adapters.py"), BOOL_ADAPTERS).unwrap();
    let host =
        Arc::new(ts2py::Host::load(&dir.join("ts2py.toml")).unwrap_or_else(|e| panic!("{e}")));
    let options = |host: Arc<ts2py::Host>| ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host,
        ..ts2py::Options::default()
    };
    let code = ts2py::compile(BOOL_APP, "src/app.ts", &options(host.clone())).unwrap();
    assert!(
        code.contains("        if is_mark(ch) and ch != \"\u{301}\":\n"),
        "{code}"
    );
    assert!(
        code.contains("    return is_mark(s) or s == \"_\"\n"),
        "{code}"
    );
    assert!(
        !code.contains("_js_truthy(is_mark") && !code.contains("lambda"),
        "{code}"
    );
    // The same row without its contract: the general forms.
    let mut plain = (*host).clone();
    plain.adapters.rows[0].contract = None;
    let code_plain = ts2py::compile(BOOL_APP, "src/app.ts", &options(Arc::new(plain))).unwrap();
    assert!(
        code_plain.contains("_js_truthy(_js_and(is_mark(ch), lambda"),
        "{code_plain}"
    );
    assert!(
        code_plain.contains("_js_or(is_mark(s), lambda"),
        "{code_plain}"
    );
    for (name, code) in [("bool", &code), ("plain", &code_plain)] {
        let run_dir = dir.join(name);
        let pkg = run_dir.join("pkg");
        std::fs::create_dir_all(&pkg).unwrap();
        std::fs::write(pkg.join("__init__.py"), "").unwrap();
        std::fs::write(pkg.join("_ts2py_runtime.py"), host.shipped(ts2py::RUNTIME)).unwrap();
        let adapters = host.adapters_module("._ts2py_runtime").unwrap();
        std::fs::write(pkg.join("_ts2py_adapters.py"), host.shipped(&adapters)).unwrap();
        std::fs::write(pkg.join("app.py"), code).unwrap();
        let script = "import sys; sys.path.insert(0, sys.argv[1]); from pkg import app\n\
            print(app.marks('\\u0e01\\u0e48\\u0e49e\\u0301\\u0903'), [app.either(x) for x in ['_', 'a', '\\u0301', '\\u0903']])\n\
            try:\n    app.either('ab')\nexcept TypeError as e:\n    print('TypeError')\n";
        let out = run(script, &run_dir);
        assert_eq!(out, "3 [True, False, True, True]\nTypeError\n", "{name}");
    }
}
