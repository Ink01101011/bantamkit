//! J94-8P (#316 G6): the runtime fast paths that won back the installer's, the miner's and the
//! promotion's speed (`skillinstallcore.ts`, `skillminecore.ts`; RULES.md, *J94-8P rules*). No
//! emitter rule: each is a first test inside a runtime helper, answering at once what the
//! helper's general path answers for the same arguments.
//!
//! 1. `_js_mul`: two ints in the exact range with a zero factor: `-0.0` when the other factor is
//!    negative, else `0` (before: the general path's `_js_double_out(float(l) * float(r))`).
//! 2. `_js_div`: two ints in the exact range, the divisor positive and dividing the dividend: the
//!    quotient `left // right`.
//! 3. `_js_abs`: a float, or an int in the exact range: `abs(value)`.
//! 4. `_js_m_slice`: a plain `list` with an int start and an int or absent end: the list slice.
//!
//! Pinned EQUAL TO THE GENERAL PATH over seeded and edge values: the shipped runtime against the
//! same runtime with the four fast paths taken out (`general()`), answer and type, raise and
//! message; shown red under a mutation of each fast path in `j94_8p_each_fast_path_goes_red`.

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Each fast path as shipped, and the text that takes it out.
const FAST: [(&str, &str, &str); 4] = [
    (
        "mul",
        "        if left and right:\n            return _js_num(left * right)\n        # J94-8P: a zero factor is the general path's `_js_double_out(float(left) * float(right))`:\n        # -0.0 when the other factor is negative, else 0.\n        return -0.0 if left < 0 or right < 0 else 0\n",
        "        if left and right:\n            return _js_num(left * right)\n",
    ),
    (
        "div",
        "        and left % right == 0\n    ):\n        return left // right\n",
        "        and False\n    ):\n        return left // right\n",
    ),
    (
        "abs",
        "    if kind is float or (kind is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX):\n        return abs(value)\n",
        "    if False:\n        return abs(value)\n",
    ),
    (
        "slice",
        "    if type(receiver) is list and type(start) is int and (end is _JS_UNDEFINED or type(end) is int):\n",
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

fn package(dir: &Path, runtime: &str) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    for (name, text) in [
        ("_ts2py_runtime.py", runtime.to_string()),
        ("_general.py", general(ts2py::RUNTIME)),
    ] {
        std::fs::write(
            package.join(name),
            ts2py::shipped(&text, ts2py::host::DEFAULT_SHIPPED_NOTE),
        )
        .unwrap();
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

/// The shipped helpers against the general ones, answer and type (and the sign of a zero).
const CHECK: &str = r#"
import math, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_runtime as r, _general as g

def to_g(x):
    # the general module's own sentinels and classes for a value built from the shipped one's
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
    if isinstance(v, list):
        return ("ok", "list", [(type(x).__name__, repr(x)) for x in v], v is args[0])
    if isinstance(v, (r._JsBigInt, g._JsBigInt)):
        return ("ok", "bigint", v.value)
    return ("ok", type(v).__name__, repr(v))

bad = checked = 0
def same(label, got, want, args):
    global bad, checked
    checked += 1
    if got != want:
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(args)[:120], repr(got)[:120], repr(want)[:120])

S = 2**53 - 1
edge_ints = [0, 1, -1, 2, -2, 3, 7, -7, 10, 1000, -1000, S, -S, S - 1, S + 1, -S - 1, 2**60, -(2**60), 2**53, 6, -6, 12]
edge_floats = [0.0, -0.0, 0.5, -0.5, 2.0, -3.0, math.inf, -math.inf, math.nan, 1e308, 5e-324, float(S)]
others = [True, False, None, r._JS_UNDEFINED, "", "3", "-0", "x", r._JsBigInt(3), r._JsBigInt(0), [], [2]]
rnd = random.Random(948)
nums = edge_ints + edge_floats + others
pairs = [(a, b) for a in nums for b in nums]
for _ in range(20000):
    a = rnd.choice([rnd.randrange(-50, 51), rnd.randrange(-S, S), rnd.choice(edge_ints)])
    b = rnd.choice([rnd.randrange(-12, 13), rnd.randrange(1, 9) * rnd.randrange(-9, 10), rnd.choice(edge_ints)])
    pairs.append((a, b))
    pairs.append((a * (b or 1), b))
for a, b in pairs:
    same("mul", answer(r._js_mul, a, b), answer(g._js_mul, a, b), (a, b))
    same("div", answer(r._js_div, a, b), answer(g._js_div, a, b), (a, b))
for a in nums + [rnd.randrange(-2**60, 2**60) for _ in range(5000)]:
    same("abs", answer(r._js_abs, a), answer(g._js_abs, a), (a,))

U = r._JS_UNDEFINED
bounds = [U, None, 0, 1, 2, 3, 5, 9, -1, -2, -3, -9, 2**60, -(2**60), 1.5, -0.5, -0.0, math.nan, math.inf, -math.inf, True, "1", r._JsBigInt(1)]
lists = [[], ["a"], ["a", "b", "c"], [1, 2.5, None, U, "x"], list(range(7)), r._js_m_split("a,b,,c", ",")]
for xs in lists:
    for lo in bounds:
        for hi in bounds:
            same("slice", answer(r._js_m_slice, xs, lo, hi), answer(g._js_m_slice, xs, lo, hi), (xs, lo, hi))
        same("slice1", answer(r._js_m_slice, xs, lo), answer(g._js_m_slice, xs, lo), (xs, lo))
    same("slice0", answer(r._js_m_slice, xs), answer(g._js_m_slice, xs), (xs,))
for _ in range(5000):
    xs = [rnd.randrange(9) for _ in range(rnd.randrange(9))]
    lo, hi = rnd.randrange(-12, 12), rnd.choice([U, rnd.randrange(-12, 12)])
    same("slice_r", answer(r._js_m_slice, xs, lo, hi), answer(g._js_m_slice, xs, lo, hi), (xs, lo, hi))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j94_8p_fast_paths_answer_as_the_general_path() {
    let dir = scratch("j94-8p-general");
    package(&dir, ts2py::RUNTIME);
    let got = run(CHECK, &dir);
    assert_eq!(got, "checked 97596 bad 0\n");
}

/// Each fast path mutated in the shipped text goes red in the general check.
#[test]
fn j94_8p_each_fast_path_goes_red() {
    for (label, from, to) in [
        (
            "mul: a zero product without its sign",
            "        return -0.0 if left < 0 or right < 0 else 0\n",
            "        return 0\n",
        ),
        (
            "div: an inexact quotient floored",
            "        and left % right == 0\n    ):\n        return left // right\n",
            "    ):\n        return left // right\n",
        ),
        (
            "div: a negative divisor taken",
            "        and 0 < right <= _JS_SAFE_MAX\n        and _JS_SAFE_MIN <= left",
            "        and right and -_JS_SAFE_MAX <= right <= _JS_SAFE_MAX\n        and _JS_SAFE_MIN <= left",
        ),
        (
            "abs: an int past the exact range taken",
            "    if kind is float or (kind is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX):\n",
            "    if kind is float or kind is int:\n",
        ),
        (
            "slice: the end ignored",
            "        return receiver[start:] if end is _JS_UNDEFINED else receiver[start:end]\n",
            "        return receiver[start:]\n",
        ),
        (
            "slice: the receiver itself answered",
            "        return receiver[start:] if end is _JS_UNDEFINED else receiver[start:end]\n",
            "        return receiver if start == 0 and end is _JS_UNDEFINED else receiver[start:end] if end is not _JS_UNDEFINED else receiver[start:]\n",
        ),
        (
            "slice: a negative start read as 0",
            "        return receiver[start:] if end is _JS_UNDEFINED else receiver[start:end]\n",
            "        return receiver[max(start, 0):] if end is _JS_UNDEFINED else receiver[max(start, 0):end]\n",
        ),
    ] {
        assert_eq!(
            ts2py::RUNTIME.matches(from).count(),
            1,
            "{label}: the unmutated text is not in the runtime once"
        );
        let mutant = ts2py::RUNTIME.replacen(from, to, 1);
        let dir = scratch(&format!("j94-8p-red-{}", label.len()));
        package(&dir, &mutant);
        let got = run(CHECK, &dir);
        assert!(
            !got.ends_with(" bad 0\n"),
            "{label}: the mutant stayed green: {got}"
        );
    }
}
