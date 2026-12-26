//! J93-P (#316 G5): the recursive fast paths of the `parseJson` / `dumpJson` tag boundary in
//! adapters.py. `_tagged` (a `json.loads` value as a tagged `PyValue`) and `_untagged` (its
//! inverse) first try one recursive pass over exact types (`_tagged_fast`, `_untagged_fast`);
//! anything that pass does not take (`_NotFast`), and a value nested past the interpreter's stack
//! (`RecursionError`), is converted by the iterative general path (`_tagged_general`,
//! `_untagged_general`, the J93-3 code unchanged) from the start. The fast passes only read, so
//! starting over cannot change an answer.
//!
//! Pinned EQUAL to the general path: 20,000 seeded values (nested lists and dicts, keys `''`,
//! `'01'`, `'__proto__'`, lone surrogates, astral text, `-0.0`, NaN, infinities, `1e21`, `5.0`,
//! `2**53` and past it, `2**64`, booleans beside `0` / `1`) through both, compared as typed trees
//! (the Map's `_keys`, each BigInt's value, a float's `repr` and sign, each wrapper's own keys), the
//! fast path TAKEN on every one of them. Pinned REFUSED to the general path, with the general
//! path's answer or exception: a tuple, a set, a dict or list subclass, a value 50,000 deep, a
//! value converted from a stack within a few frames of the limit; for `_untagged` a Map with a
//! `true` key (`_keys` set), a `_JsMap` subclass, a dict tag over a list of pairs, a list tag over
//! a tuple, an int tag over a plain int, a missing, unknown or non-string tag, a non-dict node.

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn run_python(script: &str, args: &[&str]) -> String {
    let python = python();
    let run = Command::new(&python)
        .arg("-c")
        .arg(script)
        .args(args)
        .output()
        .unwrap_or_else(|err| {
            panic!("cannot run {python}: {err}; this test runs generated code under Python (set CRABPOT_PYTHON)")
        });
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    String::from_utf8(run.stdout).unwrap()
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(
        package.join("_crabpot_runtime.py"),
        crabpot::runtime_single(),
    )
    .unwrap();
    std::fs::write(
        package.join("_crabpot_adapters.py"),
        crabpot_bantamkit::adapters_module("._crabpot_runtime"),
    )
    .unwrap();
}

const SCRIPT: &str = r#"
import math, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _crabpot_adapters as A
from pkg import _crabpot_runtime as R
seed, count = int(sys.argv[2]), int(sys.argv[3])

def canon(x):
    # The tree as a typed value, iteratively (a 50,000-deep tree must not recurse here).
    out = []
    work = [x]
    while work:
        y = work.pop()
        k = type(y)
        if k is dict:
            out.append(("dict", tuple(y)))
            work.extend(reversed(list(y.values())))
        elif k is list:
            out.append(("list", len(y)))
            work.extend(reversed(y))
        elif isinstance(y, R._JsMap):
            out.append((k.__name__, repr(y._keys), tuple(map(repr, y._entries))))
            work.extend(reversed(list(y._entries.values())))
        elif k is R._JsBigInt:
            out.append(("big", y.value))
        elif k is float:
            out.append(("float", repr(y), math.copysign(1.0, y)))
        else:
            out.append((k.__name__, repr(y)))
    return out

KEYS = ["", "a", "b", "01", "1", "0", "__proto__", "\ud800", "x\udfff", "\U0001F600", "ก", "true"]
FLOATS = [0.0, -0.0, 5.0, 1e21, 0.1, float("nan"), float("inf"), float("-inf"), 2.0**53, -1.5]
INTS = [0, 1, -1, 2**53 - 1, 2**53, 2**53 + 1, -(2**63), 2**64, 7]
def gen(rnd, depth):
    r = rnd.random()
    if depth > 5 or r < 0.45:
        c = rnd.randrange(6)
        if c == 0: return rnd.choice(INTS)
        if c == 1: return rnd.choice(FLOATS)
        if c == 2: return rnd.choice([True, False, None])
        return rnd.choice(KEYS) + str(rnd.randrange(10))
    if r < 0.7:
        return [gen(rnd, depth + 1) for _ in range(rnd.randrange(5))]
    return {rnd.choice(KEYS) + rnd.choice(["", "1", "k"]): gen(rnd, depth + 1) for _ in range(rnd.randrange(5))}

def outcome(f, v):
    try:
        return ("ok", canon(f(v)))
    except Exception as e:
        return ("raise", type(e).__name__, str(e))

rnd = random.Random(seed)
bad = untaken = 0
for _ in range(count):
    v = gen(rnd, 0)
    try:
        A._tagged_fast(v)
    except A._NotFast:
        untaken += 1
    t = A._tagged_general(v)
    if canon(A._tagged(v)) != canon(t):
        bad += 1
    try:
        A._untagged_fast(t)
    except A._NotFast:
        untaken += 1
    if outcome(A._untagged, t) != outcome(A._untagged_general, t):
        bad += 1
print("fuzz bad", bad)
print("fuzz untaken", untaken)

def deep(n):
    v = []
    for _ in range(n):
        v = [v, {"k": 1}]
    return v

def near_limit(f, v):
    # `f(v)` from a stack a few frames short of the recursion limit.
    def down(n):
        return f(v) if n == 0 else down(n - 1)
    depth = 0
    frame = sys._getframe()
    while frame is not None:
        depth += 1
        frame = frame.f_back
    return down(sys.getrecursionlimit() - depth - 8)

class D(dict): pass
class L(list): pass
class M(R._JsMap): pass
truthy = R._JsMap(); truthy.set(True, {"t": "null"}); truthy.set("s", {"t": "str", "v": "x"})
sub = M(); sub._entries = {"a": {"t": "null"}}
TAG_CASES = {
    "tuple": (1, 2),
    "set": {1, 2},
    "dict subclass": D(a=1),
    "list subclass": L([1, 2]),
    "50,000 deep": deep(50000),
}
UNTAG_CASES = {
    "a Map with a true key": {"t": "dict", "v": truthy},
    "a _JsMap subclass": {"t": "dict", "v": sub},
    "a dict tag over pairs": {"t": "dict", "v": [["a", {"t": "null"}]]},
    "a list tag over a tuple": {"t": "list", "v": ({"t": "null"},)},
    "an int tag over an int": {"t": "int", "v": 3},
    "no tag": {"v": 1},
    "an unknown tag": {"t": "set", "v": 1},
    "a tag that is not a string": {"t": 1, "v": 1},
    "a node that is not a dict": {"t": "list", "v": ["x"]},
    "50,000 deep": A._tagged_general(deep(50000)),
}
for name, v in TAG_CASES.items():
    taken = True
    try:
        A._tagged_fast(v)
    except (A._NotFast, RecursionError):
        taken = False
    same = outcome(A._tagged, v) == outcome(A._tagged_general, v)
    print("tag", name, "taken" if taken else "refused", "same" if same else "DIFFERENT")
for name, v in UNTAG_CASES.items():
    taken = True
    try:
        A._untagged_fast(v)
    except (A._NotFast, RecursionError):
        taken = False
    except Exception:
        taken = "raised"
    same = outcome(A._untagged, v) == outcome(A._untagged_general, v)
    print("untag", name, "taken" if taken is True else "refused" if taken is False else taken, "same" if same else "DIFFERENT")
doc = {"a": [deep(60), {"b": 2**64, "c": -0.0}]}
print("near the limit, tag", "same" if canon(near_limit(A._tagged, doc)) == canon(A._tagged_general(doc)) else "DIFFERENT")
tdoc = A._tagged_general(doc)
print("near the limit, untag", "same" if canon(near_limit(A._untagged, tdoc)) == canon(A._untagged_general(tdoc)) else "DIFFERENT")
"#;

#[test]
fn tag_fast_paths_equal_the_general_paths() {
    let dir = scratch("j93p-tag");
    package(&dir);
    let out = run_python(SCRIPT, &[dir.to_str().unwrap(), "93016", "20000"]);
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(out.contains("fuzz bad 0\n"), "{out}");
    assert!(out.contains("fuzz untaken 0\n"), "{out}");
    assert!(!out.contains("DIFFERENT"), "{out}");
    for line in [
        "tag tuple refused same",
        "tag set refused same",
        "tag dict subclass refused same",
        "tag list subclass refused same",
        "tag 50,000 deep refused same",
        "untag a Map with a true key refused same",
        "untag a _JsMap subclass refused same",
        "untag a dict tag over pairs refused same",
        "untag a list tag over a tuple refused same",
        "untag an int tag over an int refused same",
        "untag no tag refused same",
        "untag an unknown tag refused same",
        "untag a tag that is not a string refused same",
        "untag a node that is not a dict refused same",
        "untag 50,000 deep refused same",
        "near the limit, tag same",
        "near the limit, untag same",
    ] {
        assert!(
            out.contains(&format!("{line}\n")),
            "missing {line:?} in:\n{out}"
        );
    }
}
