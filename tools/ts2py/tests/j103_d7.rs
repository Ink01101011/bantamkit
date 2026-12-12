//! J103-D7 (#316 G11): the runtime fast paths that won back the generated `experiment`,
//! `contract` and `contractrender` modules' speed (RULES.md, *J103-D7*). No emitter rule: each is a
//! first test inside a runtime helper, answering at once what the helper's general path answers for
//! the same arguments.
//!
//! 1. `_js_truthy`: a float: `value == value and value != 0`.
//! 2. `_js_is_number`: an exact `int` or `float`: True.
//! 3. `_js_add`: two BigInts: their sum.
//! 4. `_js_less`: a float against a float or a safe int, either order: `left < right`, None on NaN.
//! 5. `_js_ge`: the same pairs: `left >= right` (false on NaN).
//! 6. `_js_m_indexOf`: an ASCII `str` receiver and a `str` needle, the position absent or an int:
//!    `str.find` from the position clamped into [0, length].
//! 7. `_js_mul`: a float and a safe int, either order: the double product, an integral one through
//!    `_js_double_out`.
//! 8. `_js_number`: a non-empty ASCII string of `[0-9.eE+-]` that `float()` reads: that float
//!    through `_js_double_out`.
//! 9. `_js_bigint`: a safe int: the BigInt of it.
//! 10. `_js_number_is_finite`: a float (`math.isfinite`) or a safe int (True).
//! 11. `_js_trunc`: a safe int is itself; a float skips `_js_math_arg`.
//!
//! Pinned EQUAL TO THE GENERAL PATH over seeded and edge values: the shipped runtime against the
//! same runtime with the eleven fast paths taken out (`general()`), answer and type, raise and
//! message; shown red under a mutation of each fast path in `j103_d7_each_fast_path_goes_red`.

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
const FAST: [(&str, &str, &str); 11] = [
    (
        "truthy",
        "    if kind is float:\n        return value == value and value != 0\n",
        "",
    ),
    (
        "is_number",
        "    kind = type(value)\n    if kind is int or kind is float:\n        return True\n    return isinstance(value, (int, float)) and not isinstance(value, bool)\n",
        "    return isinstance(value, (int, float)) and not isinstance(value, bool)\n",
    ),
    (
        "add",
        "    if type(left) is _JsBigInt and type(right) is _JsBigInt:\n        return _JsBigInt(left.value + right.value)\n",
        "",
    ),
    (
        "less",
        "    ):\n        if left != left or right != right:\n            return None\n        return left < right\n",
        "    ) and False:\n        if left != left or right != right:\n            return None\n        return left < right\n",
    ),
    (
        "ge",
        "    ):\n        return left >= right\n    return _js_less(left, right) is False\n",
        "    ) and False:\n        return left >= right\n    return _js_less(left, right) is False\n",
    ),
    (
        "indexOf",
        "    if type(receiver) is str and type(search) is str and receiver.isascii():\n",
        "    if False:\n",
    ),
    (
        "mul",
        "        kind_r is float and (kind is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX)\n    ):\n",
        "        kind_r is float and (kind is int and _JS_SAFE_MIN <= left <= _JS_SAFE_MAX)\n    ) and False:\n",
    ),
    (
        "number",
        "    if type(value) is str and value and value.isascii() and not value.strip(\"0123456789.eE+-\"):\n",
        "    if False:\n",
    ),
    (
        "bigint",
        "    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return _JsBigInt(value)\n",
        "",
    ),
    (
        "is_finite",
        "    if type(value) is float:\n        return _js_math.isfinite(value)\n    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return True\n    if not _js_is_number(value):\n",
        "    if not _js_is_number(value):\n",
    ),
    (
        "trunc",
        "    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return value\n    if type(value) is not float:\n        value = _js_math_arg(value)\n",
        "    value = _js_math_arg(value)\n",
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
    if isinstance(v, (r._JsBigInt, g._JsBigInt)):
        return ("ok", "bigint", v.value)
    if v is r._JS_UNDEFINED or v is g._JS_UNDEFINED:
        return ("ok", "undefined")
    return ("ok", type(v).__name__, repr(v))

bad = checked = 0
def same(label, name, *args):
    global bad, checked
    checked += 1
    got, want = answer(getattr(r, name), *args), answer(getattr(g, name), *args)
    if got != want:
        bad += 1
        if bad < 8:
            print("DIFF", label, repr(args)[:120], repr(got)[:120], repr(want)[:120])

S = 2**53 - 1
edge_ints = [0, 1, -1, 2, -2, 3, 7, -7, 1000, -1000, S, -S, S + 1, S + 2, -S - 1, -S - 2, 2**60, -(2**60), 2**1100, -(2**1100)]
edge_floats = [0.0, -0.0, 0.5, -0.5, 1.5, -2.5, 2.0, -3.0, math.inf, -math.inf, math.nan, 1e308, -1e308, 5e-324, float(S), float(2**53), 1e300]
others = [True, False, None, r._JS_UNDEFINED, "", "3", "-0", "x", " 1", r._JsBigInt(3), r._JsBigInt(0), r._JsBigInt(-5), r._JsBigInt(2**70), [], [2]]
rnd = random.Random(1037)
nums = edge_ints + edge_floats + others
for _ in range(3000):
    nums.append(rnd.choice([rnd.uniform(-1e6, 1e6), rnd.randrange(-S, S), rnd.randrange(-100, 100) / 4]))
for a in nums:
    for name in ("_js_truthy", "_js_is_number", "_js_bigint", "_js_number_is_finite", "_js_trunc", "_js_number"):
        same(name, name, a)
pairs = [(a, b) for a in nums[:60] for b in nums[:60]]
for _ in range(20000):
    pairs.append((rnd.choice(nums), rnd.choice(nums)))
for a, b in pairs:
    for name in ("_js_add", "_js_less", "_js_ge", "_js_mul"):
        same(name, name, a, b)
big = [r._JsBigInt(v) for v in (0, 1, -1, S, S + 2, 2**70, -(2**70))]
for a in big:
    for b in big:
        same("_js_add", "_js_add", a, b)

texts = ["0", "-0", "0.5", ".5", "5.", "1e5", "1E+5", "-1e-5", "1e999", "-1e999", "1e", "e1", "1-2",
         "--1", "+1", "+.5", ".", "1.2.3", "00", "0x10", "0b1", "0o7", "1_0", "12.333333333333334",
         "9007199254740993", "1" * 400, "-", "+", "1e+", "0e0", "-0.0", "Infinity", "-Infinity",
         " 1", "1 ", "\t2", "1 ", "١", "", "1e5000", "-.e1"]
for _ in range(20000):
    texts.append("".join(rnd.choice("0123456789.eE+-") for _ in range(rnd.randrange(1, 9))))
for t in texts:
    same("_js_number", "_js_number", t)

U = r._JS_UNDEFINED
hay = ["", "a", "abcabc", "```json\n{}\n```", "x```y```", "café cafe", "\U0001f600ab", "aaaa"]
needles = ["", "a", "b", "abc", "```", "é", "\U0001f600", "c", "zz", "aa"]
positions = [U, 0, 1, 2, 3, 5, 100, -1, -5, 2**60, -(2**60), 1.5, -0.0, math.nan, math.inf, -math.inf, True, None, "2", r._JsBigInt(1)]
for h in hay:
    for n in needles:
        for p in positions:
            if p is U:
                same("indexOf", "_js_m_indexOf", h, n)
            else:
                same("indexOf", "_js_m_indexOf", h, n, p)
for _ in range(5000):
    h = "".join(rnd.choice("ab`c") for _ in range(rnd.randrange(12)))
    n = "".join(rnd.choice("ab`") for _ in range(rnd.randrange(4)))
    same("indexOf_r", "_js_m_indexOf", h, n, rnd.randrange(-15, 15))
print("checked", checked, "bad", bad)
"#;

#[test]
fn j103_d7_fast_paths_answer_as_the_general_path() {
    let dir = scratch("j103-d7-general");
    package(&dir, ts2py::RUNTIME);
    let got = run(CHECK, &dir);
    assert_eq!(got, "checked 139402 bad 0\n");
}

/// Each fast path mutated in the shipped text goes red in the general check.
#[test]
fn j103_d7_each_fast_path_goes_red() {
    for (label, from, to) in [
        (
            "truthy: NaN read as true",
            "    if kind is float:\n        return value == value and value != 0\n",
            "    if kind is float:\n        return value != 0\n",
        ),
        (
            "is_number: a bool taken as a number",
            "    if kind is int or kind is float:\n        return True\n    return isinstance",
            "    if kind is int or kind is float or kind is bool:\n        return True\n    return isinstance",
        ),
        (
            "add: two BigInts subtracted",
            "        return _JsBigInt(left.value + right.value)\n",
            "        return _JsBigInt(left.value - right.value)\n",
        ),
        (
            "less: NaN answered False",
            "        if left != left or right != right:\n            return None\n        return left < right\n",
            "        return left < right\n",
        ),
        (
            "ge: equal answered false",
            "    ):\n        return left >= right\n    return _js_less(left, right) is False\n",
            "    ):\n        return left > right\n    return _js_less(left, right) is False\n",
        ),
        (
            "indexOf: a negative position from the end",
            "            return receiver.find(search, min(max(position, 0), len(receiver)))\n",
            "            return receiver.find(search, position)\n",
        ),
        (
            "mul: an integral product left a float",
            "        product = float(left) * float(right)\n        if not product.is_integer():\n            return product\n        return _js_double_out(product)\n    left, right = _js_to_numeric(left), _js_to_numeric(right)\n",
            "        return float(left) * float(right)\n    left, right = _js_to_numeric(left), _js_to_numeric(right)\n",
        ),
        (
            "number: an underscore read",
            "not value.strip(\"0123456789.eE+-\"):\n",
            "not value.strip(\"0123456789.eE+-_\"):\n",
        ),
        (
            "bigint: an int past the exact range kept exact",
            "    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return _JsBigInt(value)\n",
            "    if type(value) is int:\n        return _JsBigInt(value)\n",
        ),
        (
            "is_finite: an int past the double range finite",
            "        return _js_math.isfinite(value)\n    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return True\n",
            "        return _js_math.isfinite(value)\n    if type(value) is int:\n        return True\n",
        ),
        (
            "trunc: an int past the exact range kept",
            "    if type(value) is int and _JS_SAFE_MIN <= value <= _JS_SAFE_MAX:\n        return value\n    if type(value) is not float:\n",
            "    if type(value) is int:\n        return value\n    if type(value) is not float:\n",
        ),
    ] {
        assert_eq!(
            ts2py::RUNTIME.matches(from).count(),
            1,
            "{label}: the unmutated text is not in the runtime once"
        );
        let mutant = ts2py::RUNTIME.replacen(from, to, 1);
        let dir = scratch(&format!("j103-d7-red-{}", label.len()));
        package(&dir, &mutant);
        let got = run(CHECK, &dir);
        assert!(
            !got.ends_with(" bad 0\n"),
            "{label}: the mutant stayed green: {got}"
        );
    }
}
