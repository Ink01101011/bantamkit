//! J94-9P (#316 G6): the emitter rule and the two runtime fast paths that won back the skill
//! audit report's speed (`skillreport.ts`; RULES.md, *J94-9P rules*).
//!
//! 1. G6-18: a template literal of five parts or more whose every junction is safe (no
//!    `_js_cat`) is one `"".join((p1, ..., pn))` of its parts, in order. Four parts or fewer keep
//!    the `+` chain; a junction where a lead surrogate may meet a trail surrogate keeps `_js_cat`.
//! 2. `_js_neg`: a nonzero int in the exact range is negated at once (`-value`).
//! 3. `_js_every_string`: a list of fewer than eight items is walked; all `str` answers True.
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/j94_9p_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/j94_9p_probe.node.txt`), pure and (with `TS2PY_MYPYC`) compiled.
//! Pinned EQUAL TO THE GENERAL PATH: the shipped runtime against the same runtime with the two
//! fast paths taken out (`general()`), answer and type, raise and message, over seeded and edge
//! values; each fast path mutated goes red in `j94_9p_each_fast_path_goes_red`.

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/j94_9p_probe.node.txt");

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
    let source = include_str!("fixtures/j94_9p_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j94_9p_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
}

/// Each runtime fast path as shipped, and the text that takes it out.
const FAST: [(&str, &str, &str); 2] = [
    (
        "neg",
        "    if type(value) is int and value and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n",
        "    if False:\n",
    ),
    (
        "every_string",
        "    if len(items) < 8:\n",
        "    if False:\n",
    ),
];

fn general(runtime: &str) -> String {
    let mut text = runtime.to_string();
    for (label, from, to) in FAST {
        assert_eq!(
            text.matches(from).count(),
            1,
            "{label}: the fast path is not in the runtime once"
        );
        text = text.replacen(from, to, 1);
    }
    text
}

fn package(dir: &Path, runtime: &str, module: Option<&ts2py::Compiled>) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        ts2py::shipped(runtime, ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
    std::fs::write(
        package.join("_general.py"),
        ts2py::shipped(&general(ts2py::RUNTIME), ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
    if let Some(module) = module {
        std::fs::write(package.join("j94_9p_probe.py"), &module.code).unwrap();
    }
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
from pkg import j94_9p_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()))
print(m.__file__.endswith(".py"))
"#;

/// The shipped helpers against the general ones, answer and type (and the sign of a zero).
const CHECK: &str = r#"
import math, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_runtime as r, _general as g

def to_g(x):
    if x is r._JS_UNDEFINED:
        return g._JS_UNDEFINED
    if isinstance(x, r._JsBigInt):
        return g._JsBigInt(x.value)
    if type(x) is list:
        return [to_g(y) for y in x]
    return x

def answer(f, *args):
    if f.__module__ == g.__name__:
        args = tuple(to_g(a) for a in args)
    try:
        v = f(*args)
    except Exception as e:
        return ("raise", type(e).__name__, str(e))
    if isinstance(v, (r._JsBigInt, g._JsBigInt)):
        return ("ok", "bigint", v.value)
    if type(v) is float and v == 0:
        return ("ok", "float", math.copysign(1.0, v))
    return ("ok", type(v).__name__, repr(v))

bad = checked = 0
def same(label, got, want, args):
    global bad, checked
    checked += 1
    if got != want:
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(args)[:120], repr(got)[:120], repr(want)[:120])

S = 2**53
rnd = random.Random(949)
values = [0, 1, -1, 2, -2, 7, S, -S, S - 1, -S + 1, S + 1, -S - 1, S + 2, 2**60, -(2**60), 10**30,
          0.0, -0.0, 0.5, -1.5, 2.0, math.inf, -math.inf, math.nan, 5e-324, float(S),
          True, False, None, r._JS_UNDEFINED, "", "3", " -4 ", "x", "0x10", r._JsBigInt(3), r._JsBigInt(0), [], [2], {}]
values += [rnd.randrange(-S - 9, S + 9) for _ in range(20000)] + [rnd.randrange(-9, 10) for _ in range(500)]
for v in values:
    same("neg", answer(r._js_neg, v), answer(g._js_neg, v), (v,))
pool = ["a", "", "\ud83d", "\U0001F600", 1, 0, 1.5, None, r._JS_UNDEFINED, True, [], ["a"], {}, r._JsBigInt(1)]
lists = [[], ["a"], [1], [None]] + [[rnd.choice(pool) for _ in range(rnd.randrange(12))] for _ in range(6000)]
lists += [["s"] * n for n in range(12)] + [["s"] * n + [1] for n in range(12)] + [[1] + ["s"] * n for n in range(12)]
for xs in lists:
    same("every_string", answer(r._js_every_string, xs), answer(g._js_every_string, xs), (xs,))
for bad_receiver in ["abc", None, r._JS_UNDEFINED, 3, {"a": 1}]:
    same("every_string receiver", answer(r._js_every_string, bad_receiver), answer(g._js_every_string, bad_receiver), (bad_receiver,))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j94_9p_join_is_written_where_every_junction_is_safe() {
    let code = compiled().code;
    for taken in [
        // Seven parts with a literal at every junction, eight with two unproven parts, five.
        "\"\".join((\"<\", a, \">-<\", b, \">-<\", a, \">\"))",
        "\"\".join((\"- \", a, \" \", b, \": \", _js_str(n), \" \u{2014} \", _js_str(x)))",
        "\"\".join((\"[\", a, \"|\", b, \"]\"))",
        "\"\".join((_js_str(_opaque(a)), \" and \", _js_str(_opaque(b)), \" or \", _js_str(x), \".\"))",
        // Three parts keep the chain; no literal between parts keeps `_js_cat` at each junction.
        "a + \":\" + b",
        "_js_cat(_js_cat(_js_cat(_js_cat(a, b), a), b), a)",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
    // A lead surrogate ending a literal and a trail starting one: those junctions are `_js_cat`,
    // so the template is no join (not in the probe: mypyc refuses a surrogate in a literal).
    let source = "export function f(a: string, b: string): string {\n  return `x\\ud83d${a}|${b}\\ude00y`;\n}\n";
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    let code = ts2py::compile_modules(&[("src/j94_9p_lead.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
        .code;
    assert!(
        code.contains("_js_cat(_js_cat(\"x\\ud83d\", a) + \"|\" + b, \"\\ude00y\")"),
        "{code}"
    );
    assert!(!code.contains("\"\".join(("), "{code}");
}

#[test]
fn j94_9p_probe_answers_like_node_interpreted() {
    let dir = scratch("j94-9p-py");
    package(&dir, ts2py::RUNTIME, Some(&compiled()));
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE}True\n"));
}

#[test]
fn j94_9p_fast_paths_answer_as_the_general_path() {
    let dir = scratch("j94-9p-general");
    package(&dir, ts2py::RUNTIME, None);
    assert_eq!(run(CHECK, &dir), "checked 26585 bad 0\n");
}

/// Each runtime fast path mutated in the shipped text goes red in the general check.
#[test]
fn j94_9p_each_fast_path_goes_red() {
    for (label, from, to) in [
        (
            "neg: zero negated as an int",
            "    if type(value) is int and value and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n",
            "    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n",
        ),
        (
            "neg: an int past the exact range taken",
            "    if type(value) is int and value and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n",
            "    if type(value) is int and value:\n",
        ),
        (
            "neg: the negation answered as a float",
            "        return -value\n",
            "        return -float(value)\n",
        ),
        (
            "every_string: the first item decides",
            "            if type(item) is not str:\n                break\n        else:\n            return True\n",
            "            if type(item) is not str:\n                break\n            return True\n",
        ),
        (
            "every_string: a str subclass or any item taken",
            "            if type(item) is not str:\n                break\n",
            "            if item is None:\n                break\n",
        ),
    ] {
        assert_eq!(
            ts2py::RUNTIME.matches(from).count(),
            1,
            "{label}: the unmutated text is not in the runtime once"
        );
        let mutant = ts2py::RUNTIME.replacen(from, to, 1);
        let dir = scratch(&format!("j94-9p-red-{}", label.len()));
        package(&dir, &mutant, None);
        let got = run(CHECK, &dir);
        assert!(
            !got.ends_with(" bad 0\n"),
            "{label}: the mutant stayed green: {got}"
        );
    }
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the probe compiled:
/// the probe module and the runtime are extension modules, and answer as interpreted.
#[test]
fn j94_9p_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j94-9p-mypyc");
    package(&dir, ts2py::RUNTIME, Some(&compiled()));
    std::fs::remove_file(dir.join("pkg").join("_general.py")).unwrap();
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j94_9p_probe.py"])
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
