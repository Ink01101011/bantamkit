//! J94-5P (#316 G6): the forms that won back the skill audit's and the host facts' speed
//! (`skillaudit.ts`, `skillhost.ts`), each a shape J94-6..J94-9's sources spell too (RULES.md,
//! *J94-5P rules*).
//!
//! 1. G6-12: `Object.hasOwn(o, k) ? o[k] : undefined`, `o` a name and `k` the same name or string
//!    literal in the test and the read: `_js_own_get(o, k)` (`dict.get` for a plain object and a
//!    `str` key; else the test and the read as the general lowering writes them).
//! 2. G6-13: `xs.slice(a, b)` of a proven list is a fresh list of the receiver's elements, so
//!    `.join(sep)` of it is `_js_list_join`.
//!
//! Runtime (no emitter rule): `_js_buffer_index_of` answers a non-empty `bytes` needle or a byte
//! 0..255 with no offset or a whole offset >= 0 at once, and `_js_buffer_last_index_of` a byte
//! 0..255 so; each checked against the general path (the same search with the offset, or the byte,
//! as a float, or the needle as a `bytearray`) in `j94_5p_fast_forms_answer_as_the_general_path`.
//!
//! Pinned ANSWERING as Node does: `probe()` of `tests/fixtures/j94_5p_probe.ts` against what Node
//! v26.13.0 printed (`fixtures/j94_5p_probe.node.txt`), pure and (with `TS2PY_MYPYC`) compiled; each
//! form beside an `opaque` twin. Pinned EQUAL TO THE GENERAL PATH in Python over seeded values, and
//! shown red under a mutation of each runtime piece in `j94_5p_each_runtime_piece_goes_red`.

use std::path::{Path, PathBuf};
use std::process::Command;

const NODE_PROBE: &str = include_str!("fixtures/j94_5p_probe.node.txt");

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
    let source = include_str!("fixtures/j94_5p_probe.ts");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    ts2py::compile_modules(&[("src/j94_5p_probe.ts", source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
        .remove(0)
}

fn package(dir: &Path, runtime: &str, module: &ts2py::Compiled) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        ts2py::shipped(runtime, ts2py::host::DEFAULT_SHIPPED_NOTE),
    )
    .unwrap();
    std::fs::write(package.join("j94_5p_probe.py"), &module.code).unwrap();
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
from pkg import j94_5p_probe as m, _ts2py_runtime as r
print(r._js_json_stringify(m.probe()))
print(m.__file__.endswith(".py"))
"#;

/// Python only: each fast form against the general path it stands in for.
const GENERAL: &str = r#"
import random, sys
sys.path.insert(0, sys.argv[1])
from pkg import j94_5p_probe as m, _ts2py_runtime as r

def answer(f, *args):
    try:
        return ("ok", f(*args))
    except Exception as e:
        return ("raise", type(e).__name__, str(e))

bad = checked = 0
def same(label, got, want):
    global bad, checked
    checked += 1
    if got != want or type(got[1] if got[0] == "ok" else got) is not type(want[1] if want[0] == "ok" else want):
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(got), repr(want))

rnd = random.Random(945)
U = r._JS_UNDEFINED
general_own = lambda o, k: r._js_get(o, k) if r._js_object_has_own(o, k) else U
keys = ["a", "b", "", "__proto__", "toString", "constructor", "hasOwnProperty", "length", "0", "1", "10",
        0, 1, 2, -1, 1.5, True, None, U, r._JsBigInt(1), ["a"], {"a": 1}, "\ud83d", "\U0001F600"]
holders = [{}, {"a": 1, "__proto__": "own", "toString": None, "0": U}, {"length": 3, "1": "x"},
           ["x", "y"], [], "abc", "", "\U0001F600z", 5, 0.5, True, None, U, r._JsBigInt(3),
           r._JsMap([["a", 1]]), r._JsSet(["a"])]
for o in holders:
    for k in keys:
        same("own_get", answer(r._js_own_get, o, k), answer(general_own, o, k))
        if isinstance(o, dict) and isinstance(k, str):
            same("own_of", answer(m.own_of, o, k), answer(m.own_opaque, o, k))

pool = ["", "a", ",", "\ud83d", "\ude00", "\U0001F600", "ก", "b"]
for _ in range(3000):
    s = "".join(rnd.choice(pool) for _ in range(rnd.randrange(8)))
    n = rnd.randrange(-2, 7)
    same("head", answer(m.head, s, n), answer(m.head_opaque, s, n))
    parts = r._js_m_split(s, ",")
    lo, hi = rnd.randrange(-3, 4), rnd.randrange(-3, 5)
    for sep in ("", "+", "\ude00"):
        same("join", answer(r._js_list_join, r._js_m_slice(parts, lo, hi), sep),
             answer(r._js_m_join, r._js_m_slice(parts, lo, hi), sep))

def views(raw):
    yield raw
    yield bytearray(raw)
    whole = b"\n" + raw + b"zz"
    yield memoryview(whole)[1 : 1 + len(raw)]
for _ in range(1500):
    raw = bytes(rnd.choice(b"ab\n\x00\xff") for _ in range(rnd.randrange(12)))
    needle = bytes(rnd.choice(b"ab\n\x00\xff") for _ in range(rnd.randrange(1, 4)))
    byte = rnd.choice([0, 10, 97, 98, 255])
    for b in views(raw):
        for off in [U] + list(range(0, len(raw) + 3)):
            slow = 0.0 if off is U else float(off)
            same("index_of_bytes", answer(r._js_buffer_index_of, b, needle, off),
                 answer(r._js_buffer_index_of, b, bytearray(needle), off))
            same("index_of_bytes_f", answer(r._js_buffer_index_of, b, needle, off),
                 answer(r._js_buffer_index_of, b, needle, slow))
            same("index_of_byte", answer(r._js_buffer_index_of, b, byte, off),
                 answer(r._js_buffer_index_of, b, float(byte), off))
            same("index_of_byte_f", answer(r._js_buffer_index_of, b, byte, off),
                 answer(r._js_buffer_index_of, b, byte, slow))
            last = float(len(raw)) if off is U else float(off)
            same("last_index_of", answer(r._js_buffer_last_index_of, b, byte, off),
                 answer(r._js_buffer_last_index_of, b, float(byte), off))
            same("last_index_of_f", answer(r._js_buffer_last_index_of, b, byte, off),
                 answer(r._js_buffer_last_index_of, b, byte, last))
        same("includes", answer(r._js_m_includes, b, needle),
             ("ok", r._js_buffer_index_of(b, bytearray(needle), U) != -1))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j94_5p_forms_are_written_where_their_facts_hold() {
    let code = compiled().code;
    for taken in [
        // G6-12: by a name and by a literal.
        "    return _js_own_get(o, k)\n",
        "    return _js_own_get(o, \"toString\")\n",
        // G6-13: a code-point list and a split list, sliced, then joined.
        "    return _js_list_join(_js_m_slice([*s], 0, n), \"\")\n",
        "    return _js_list_join(_js_m_slice(_js_m_split(s, \",\"), 1, -1), \"+\")\n",
        "    return _js_list_join(_js_m_slice(_js_m_split(s, \",\"), 0, 2), \"\")\n",
    ] {
        assert!(code.contains(taken), "`{taken}` missing in:\n{code}");
    }
    for general in [
        // The opaque twins keep the general forms.
        "    return _js_get(o, k) if _js_object_has_own(_opaque(o), k) else _JS_UNDEFINED\n",
        "    return _js_m_join(_js_m_slice(_opaque([*s]), 0, n), \"\")\n",
        // A read by another key than the test's is not G6-12.
        "    return _js_get(o, j) if _js_object_has_own(o, k) else _JS_UNDEFINED\n",
    ] {
        assert!(code.contains(general), "`{general}` missing in:\n{code}");
    }
}

#[test]
fn j94_5p_probe_answers_like_node_interpreted() {
    let dir = scratch("j94-5p-py");
    package(&dir, ts2py::RUNTIME, &compiled());
    assert_eq!(run(DRIVER, &dir), format!("{NODE_PROBE}True\n"));
}

#[test]
fn j94_5p_fast_forms_answer_as_the_general_path() {
    let dir = scratch("j94-5p-general");
    package(&dir, ts2py::RUNTIME, &compiled());
    assert_eq!(run(GENERAL, &dir), "checked 272073 bad 0\n");
}

/// Each runtime piece mutated in the shipped text goes red in the general check.
#[test]
fn j94_5p_each_runtime_piece_goes_red() {
    for (label, from, to) in [
        (
            "own_get answers None for a missing key",
            "        return obj.get(key, _JS_UNDEFINED)\n    return _js_get(obj, key) if _js_object_has_own(obj, key)",
            "        return obj.get(key)\n    return _js_get(obj, key) if _js_object_has_own(obj, key)",
        ),
        (
            "index_of ignores the offset",
            "            return buffer.find(search, at)\n",
            "            return buffer.find(search)\n",
        ),
        (
            "index_of searches a subarray's whole buffer",
            "        return bytes(buffer).find(search, at)\n",
            "        return bytes(buffer.obj).find(search, at)\n",
        ),
        // The general path the fast forms stand beside (J94-5's own mutants of it).
        (
            "the general lastIndexOf searches strictly before the offset",
            "        return buffer.rfind(byte, 0, int(start) + 1)\n",
            "        return buffer.rfind(byte, 0, int(start))\n",
        ),
        (
            "the general indexOf searches from 0",
            "        return buffer.find(needle, int(start))\n",
            "        return buffer.find(needle)\n",
        ),
        (
            "last_index_of is off by one",
            "        end = size if offset is _JS_UNDEFINED or offset >= size else offset + 1\n",
            "        end = size if offset is _JS_UNDEFINED or offset >= size else offset\n",
        ),
    ] {
        assert_eq!(
            ts2py::RUNTIME.matches(from).count(),
            1,
            "{label}: the unmutated text is not in the runtime once"
        );
        let mutant = ts2py::RUNTIME.replacen(from, to, 1);
        let dir = scratch(&format!("j94-5p-red-{}", label.len()));
        package(&dir, &mutant, &compiled());
        let got = run(GENERAL, &dir);
        assert!(
            !got.ends_with(" bad 0\n"),
            "{label}: the mutant stayed green: {got}"
        );
    }
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version), the same package
/// compiled: the probe module and the runtime are extension modules, and answer as interpreted.
#[test]
fn j94_5p_probe_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j94-5p-mypyc");
    package(&dir, ts2py::RUNTIME, &compiled());
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/j94_5p_probe.py"])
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
