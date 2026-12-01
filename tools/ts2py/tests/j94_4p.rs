//! J94-4P (#316 G6): the fast forms that won back the skill file's speed (`skillfile.ts`), each a
//! shape J94-5..J94-9's sources spell too (RULES.md, *J94-4P rules*).
//!
//! 1. `s.split(sep)` of two proven `str`s is a fresh list of exact `str`s (`own`, `elem` a `str`),
//!    so a for-of over it binds `str`s (and `line.replace(re, lit)` is `_js_re_replace`).
//! 2. `s.split(sep).length` is `_js_split_len(s, sep)`: `str.count` of the units, plus one.
//! 3. `s.replace(/^[C]+/, '')` / `s.replace(/[C]+$/, '')` of a proven `str`, `C` ASCII characters
//!    listed one by one, is `s.lstrip(C)` / `s.rstrip(C)`.
//! 4. `t += r` of a local `t` and two proven `str`s is an in-place append; where `arith` wrote
//!    `_js_cat(t, r)` and `r` is a name or a literal, `_js_cat`'s own test picks its join or the
//!    append (`r` itself when it is a for-of code point).
//! 5. `C[k]` of a module `const` bound to a plain object literal, `k` a name proven a `str`: the
//!    dict's `get`, `_js_get` for an `Object.prototype` name (none for a for-of code point).
//! 6. `n.toString(R)` of a proven index and a literal 2, 8, 10 or 16 is `format(n, spec)`.
//! 7. `Object.keys(o).sort(cmp)`, `cmp` a code-point-order adapter: `_js_sorted_keys(o, cmp)`.
//! 8. `[...s].length` of a proven `str` is `len(s)` (the list is not built).
//!
//! Runtime (no emitter rule): `_js_m_split` / `_js_split_len` by a non-empty ASCII separator
//! split / count the `str` itself (the split only when it holds no surrogate), checked against
//! the UTF-16 units split in `j94_4p_fast_forms_answer_as_the_general_path`.
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/j94_4p_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/j94_4p_probe.node.txt`), pure and (with `TS2PY_MYPYC`) compiled; each
//! fast form beside an `opaque` twin the compiler proves nothing of. Pinned EQUAL TO THE GENERAL
//! PATH in Python, over seeded values JS code cannot build (a surrogate pair held as two Python code
//! points, non-`str` keys): `j94_4p_fast_forms_answer_as_the_general_path`.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const NODE_PROBE: &str = include_str!("fixtures/j94_4p_probe.node.txt");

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
    let source = include_str!("fixtures/j94_4p_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j94_4p_probe.ts", source)], &options)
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
    std::fs::write(package.join("j94_4p_probe.py"), &module.code).unwrap();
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
from pkg import j94_4p_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()))
print(m.__file__.endswith(".py"))
"#;

/// Python only: each fast form against the general path it stands in for.
const GENERAL: &str = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import j94_4p_probe as m, _ts2py_runtime as r

def answer(f, *args):
    try:
        return ("ok", f(*args))
    except Exception as e:
        return ("raise", type(e).__name__, str(e))

rnd = random.Random(944)
pool = ["", "a", " ", "\t", ".", "\n", ",", "\u0e01", "\ud83d", "\ude00", "\U0001F600", "\ud800",
        "\udfff", "toString", "constructor", "__proto__", "\"", "b", "aa"]
def text(n=6):
    return "".join(rnd.choice(pool) for _ in range(rnd.randrange(n)))
bad = checked = 0
def same(label, got, want):
    global bad, checked
    checked += 1
    if got != want:
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(got), repr(want))
for _ in range(4000):
    s, t = text(), text(3)
    same("lines", answer(m.lines, s), answer(m.lines_opaque, s))
    same("parts", answer(m.parts, s, t), answer(m.parts_opaque, s, t))
    same("split_len", answer(r._js_split_len, s, t), answer(lambda a, b: len(r._js_m_split(a, b)), s, t))
    # Both against the units themselves (the J86 split the ASCII fast paths stand in for).
    if t:
        units = [r._js_from_units(p) for p in r._js_code_units(s).split(r._js_code_units(t))]
        same("split_units", r._js_m_split(s, t), units)
        same("split_len_units", r._js_split_len(s, t), len(units))
    same("append", answer(m.append, s, t), answer(m.append_opaque, s, t))
    same("table_key", answer(m.table_key, s), answer(m.table_key_opaque, s))
    same("table", answer(m._table__typed, s), answer(lambda v: [r._js_coalesce_value(r._js_get(m._TABLE, ch), "-" + ch) for ch in v], s))
    same("lacks", r._js_lacks_surrogate(s), r._JS_SURROGATE.search(s) is None)
# Not `str`s: the guarded entries and the helper take the general path (its exception).
for v in [None, 5, ["a"], ("a",), r._JS_UNDEFINED]:
    same("split_len?", answer(r._js_split_len, v, ","), answer(lambda a, b: len(r._js_m_split(a, b)), v, ","))
    same("split_len?2", answer(r._js_split_len, "a,b", v), answer(lambda a, b: len(r._js_m_split(a, b)), "a,b", v))
    same("table_key?", answer(m.table_key, v), answer(m.table_key_opaque, v))
# Every index form against the helper, past 2**52 on the helper's side too.
for i in list(range(5000)) + [2**52, 2**52 - 1]:
    for radix, spec in ((2, "b"), (8, "o"), (10, "d"), (16, "x")):
        same("radix", format(i, spec), r._js_m_toString(i, radix))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j94_4p_fast_forms_are_written_where_their_facts_hold() {
    let code = compiled().code;
    for taken in [
        // 5: a plain module object by a for-of code point (no prototype test), by a proven key.
        "out.append(_js_coalesce(_TABLE.get(ch, _JS_UNDEFINED), lambda: \"-\" + ch))",
        "_TABLE.get(k, _JS_UNDEFINED) if k not in _JS_OBJECT_PROTO_NAMES else _js_get(_TABLE, k)",
        // 1 and 3: the split's elements are `str`s.
        "out.extend((_js_re_replace(line, _JS_RE_0, \"|\"), line.lstrip(\" \\t.\"), line.rstrip(\" \\t\"),))",
        // 2.
        "    return _js_split_len(s, sep)\n",
        // 4: the guarded append (a code point, a name) and the plain one (a safe end).
        "        if _JS_TRAIL_MIN <= ch <= _JS_TRAIL_MAX and _JS_LEAD_MIN <= out[-1:] <= _JS_LEAD_MAX:\n            out = _js_cat(out, ch)\n        else:\n            out += ch\n",
        "    if _JS_TRAIL_MIN <= tail[:1] <= _JS_TRAIL_MAX and _JS_LEAD_MIN <= joined[-1:] <= _JS_LEAD_MAX:\n        joined = _js_cat(joined, tail)\n    else:\n        joined += tail\n",
        "    safe += \"x\"\n    safe += \"<\" + tail + \">\"\n",
        // 6: four bases; base 36 is the helper.
        "format(i, \"b\"), format(i, \"o\"), format(i, \"d\"), format(i, \"x\"), _js_m_toString(i, 36)",
        // 8.
        "def _cp_len__typed(s):\n    return len(s)\n",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
    for general in [
        // The opaque twins and the guarded entries keep the general forms.
        "_js_coalesce_value(_js_get(_TABLE, _opaque(k)), \"none\")",
        "out.extend((_js_m_replace(line, _JS_RE_0, \"|\"), _js_m_replace(line, _JS_RE_1, \"\"), _js_m_replace(line, _JS_RE_0, \"\"),))",
        "    return _js_len(_opaque(_js_m_split(s, sep)))\n",
        "joined = _opaque(_js_add(joined, tail))",
        "    return _js_len(_opaque([*s]))\n",
        "    return len([*s])\n",
    ] {
        assert!(code.contains(general), "`{general}` missing in:\n{code}");
    }
}

#[test]
fn j94_4p_probe_answers_like_node_interpreted() {
    let dir = scratch("j94-4p-py");
    package(&dir, &compiled());
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE}True\n"));
}

#[test]
fn j94_4p_fast_forms_answer_as_the_general_path() {
    let dir = scratch("j94-4p-general");
    package(&dir, &compiled());
    assert_eq!(run(GENERAL, &dir), "checked 53221 bad 0\n");
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the same package
/// compiled: the probe module and the runtime are extension modules, and answer as interpreted.
#[test]
fn j94_4p_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j94-4p-mypyc");
    package(&dir, &compiled());
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j94_4p_probe.py"])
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

const SORT_APP: &str = r#"import { cmpCodepoint, cmpLength } from './helpers.js';

export function sortedKeys(o: Record<string, unknown>): string[] {
  return Object.keys(o).sort(cmpCodepoint);
}

export function arrowCmp(o: Record<string, unknown>): string[] {
  return Object.keys(o).sort((a, b) => cmpCodepoint(a, b));
}

function byLength(a: string, b: string): number {
  return a.length - b.length;
}

export function lengthSorted(o: Record<string, unknown>): string[] {
  return Object.keys(o).sort(byLength);
}

export function adapterSorted(o: Record<string, unknown>): string[] {
  return Object.keys(o).sort(cmpLength);
}
"#;

const SORT_HOST: &str = r##"generator = "ts2py (j94_4p host)"
shipped_note = "# Shipped form: tests/j94_4p.rs."
adapter_source = "adapters.py"

[[adapter]]
module = "src/helpers.ts"
name = "cmpCodepoint"
py_name = "cmp_codepoint"
kind = "function"
contract = "compare-codepoints"
why = "Python is the reference: code-point order, CPython's `sorted()` order on `str`."

[[adapter]]
module = "src/helpers.ts"
name = "cmpLength"
py_name = "cmp_length"
kind = "function"
why = "Python is the reference: shorter first; no contract, so not code-point order."
"##;

const SORT_ADAPTERS: &str = r#"# The j94_4p host's adapters (tests/j94_4p.rs).
from __RUNTIME__ import _js_num  # noqa: F401


def cmp_codepoint(a, b, *_):
    return -1 if a < b else 1 if a > b else 0


cmp_codepoint._js_codepoint_order = True


def cmp_length(a, b, *_):
    return len(a) - len(b)
"#;

#[test]
fn j94_4p_keys_sorted_by_code_point_are_sorted() {
    let dir = scratch("j94-4p-sort");
    std::fs::write(dir.join("ts2py.toml"), SORT_HOST).unwrap();
    std::fs::write(dir.join("adapters.py"), SORT_ADAPTERS).unwrap();
    let host =
        Arc::new(ts2py::Host::load(&dir.join("ts2py.toml")).unwrap_or_else(|e| panic!("{e}")));
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: host.clone(),
        ..ts2py::Options::default()
    };
    let code = ts2py::compile(SORT_APP, "src/app.ts", &options).unwrap();
    assert!(
        code.contains("    return _js_sorted_keys(o, cmp_codepoint)\n"),
        "{code}"
    );
    // An arrow is not the row's promise (only the adapter itself is): the general sort.
    assert!(!code.contains("_js_sorted_keys(o, lambda"), "{code}");
    assert!(code.contains("_js_sort_lex(_js_object_keys(o), "), "{code}");
    // A module function is not the row's promise either: the general sort.
    assert!(!code.contains("_js_sorted_keys(o, _by_length)"), "{code}");
    // An adapter whose row promises no code-point order: the general sort.
    assert!(
        code.contains("_js_m_sort(_js_object_keys(o), cmp_length)"),
        "{code}"
    );
    let pkg = dir.join("pkg");
    std::fs::create_dir_all(&pkg).unwrap();
    std::fs::write(pkg.join("__init__.py"), "").unwrap();
    std::fs::write(pkg.join("_ts2py_runtime.py"), host.shipped(ts2py::RUNTIME)).unwrap();
    let adapters = host.adapters_module("._ts2py_runtime").unwrap();
    std::fs::write(pkg.join("_ts2py_adapters.py"), host.shipped(&adapters)).unwrap();
    std::fs::write(pkg.join("app.py"), code).unwrap();
    // Every value the helper meets, against the general lowering: index-like keys (which
    // `Object.keys` puts first), astral and lone-surrogate keys, an empty dict, non-dicts (a list's
    // indices, a string's, an int key held by a Python dict, `None`'s TypeError).
    let script = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import app, _ts2py_runtime as r, _ts2py_adapters as a
def answer(f, v):
    try:
        return ("ok", f(v))
    except Exception as e:
        return ("raise", type(e).__name__, str(e))
general = lambda v: r._js_m_sort(r._js_object_keys(v), a.cmp_codepoint)
rnd = random.Random(9447)
pool = ["0", "1", "10", "2", "01", "a", "B", "\u0e01", "\U0001F600", "\ud83d", "\ude00", "__proto__", ""]
values = [{}, [1, 2, 3], "abc", None, {1: "x", "a": 1}, {"b": 1, "a": 2}]
for _ in range(3000):
    values.append({rnd.choice(pool) + rnd.choice(pool): i for i in range(rnd.randrange(6))})
bad = 0
for v in values:
    if answer(app.adapter_sorted, v) != answer(lambda w: r._js_m_sort(r._js_object_keys(w), a.cmp_length), v):
        bad += 1
        print("DIFF adapter", repr(v))
    if answer(app.length_sorted, v) != answer(lambda w: r._js_m_sort(r._js_object_keys(w), app._by_length), v):
        bad += 1
        print("DIFF length", repr(v))
    if answer(app.sorted_keys, v) != answer(general, v):
        bad += 1
        print("DIFF", repr(v))
print("checked", len(values), "bad", bad)
"#;
    assert_eq!(run(script, &dir), "checked 3006 bad 0\n");
}
