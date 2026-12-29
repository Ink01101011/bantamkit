//! J89-2 (#316 G3 U1): the constructs `memory/usage.ts` needed and those J89-2 lowered for
//! `memory/retrieval.ts` (generated since J89-3, `g3_numeric.rs`) (`x++` /
//! `--x` as a loop update, `.charCodeAt`, `.match`, `.toFixed`, a module-level `let` assigned by a
//! module function, an array element write, `buf.indexOf(byte)`, `in` on a Map or Set, a parameter
//! named as a Python builtin), the `node:crypto` hash, and the six #316 modules compiled together. Every expected value is what Node v26.13.0 printed for the
//! same TypeScript (`tests/fixtures/j89_g3_probe.ts`; the fuzz generator is spelled in both
//! languages, and Node's digests are the literals).

use std::path::{Path, PathBuf};
use std::process::Command;

mod common;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn run_python(script: &str, args: &[&Path]) -> String {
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

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap()
        .to_path_buf()
}

fn package(dir: &Path, modules: &[crabpot::Compiled]) {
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
    for module in modules {
        std::fs::write(
            package.join(format!("{}.py", module.py_module)),
            &module.code,
        )
        .unwrap();
    }
}

fn compile_package(sources: &[(&str, &str)]) -> Vec<crabpot::Compiled> {
    let options = crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    };
    crabpot::compile_modules(sources, &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
}

/// `JSON.stringify(value)` with every code unit at or above 0x7F written `\uXXXX`.
const PRINT: &str = r#"
def node_json(m, value):
    out = m._js_json_stringify(value)
    return "".join(c if ord(c) < 0x7F else "\\u%04x" % ord(c) for c in m._js_code_units(out))
"#;

#[test]
fn g3_constructs_answer_like_node() {
    let source = include_str!("fixtures/j89_g3_probe.ts");
    let modules = compile_package(&[("j89_g3_probe.ts", source)]);
    let code = &modules[0].code;
    // The lowerings themselves.
    assert!(code.contains("COUNTER: _JsAny = 0\n"), "{code}");
    assert!(code.contains("    global COUNTER\n"), "{code}");
    assert!(code.contains("def named(type_, len_):"), "{code}");
    // `x++` under a bound stays exact, so it is Python's own `+`; `--x` keeps the double test.
    assert!(code.contains("        i = i + 1\n"), "{code}");
    assert!(code.contains("        i = _js_num(i - 1)\n"), "{code}");
    assert!(
        code.contains("_js_m_charCodeAt(")
            && code.contains("_js_m_match(")
            && code.contains("_js_m_toFixed(")
    );
    let dir = scratch("j89-probe");
    package(&dir, &modules);
    let out = run_python(
        &format!(
            "{PRINT}\nimport sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _crabpot_runtime as rt, j89_g3_probe as m\nprint(node_json(rt, m.probe()))\n"
        ),
        &[&dir],
    );
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(
        out.trim_end(),
        r###"[0,[2,2.5,2.5],"t:3",[0,1,2,3,2,1,[0,1,2,1]],["NaN",97,233,55357,56832,55296,122,"NaN",97,97,233,"NaN"],[["release","lessons","0","35","9"],null,["","xx","",""],null,["x1"],["a1","a","1"],null],["0.000000000","0","0.00","0","0.000000000","0","0.00","0","1.000000000","1","1.00","1","-1.000000000","-1","-1.00","-1","0.500000000","1","0.50","1","1.500000000","2","1.50","2","2.500000000","3","2.50","3","-2.500000000","-3","-2.50","-3","1.005000000","1","1.00","1","0.000976563","0","0.00","0","0.000000000","0","0.00","0","123.456000000","123","123.46","123","100000000000000000000.000000000","100000000000000000000","100000000000000000000.00","100000000000000000000","1e+21","1e+21","1e+21","1e+21","1.5e+21","1.5e+21","1.5e+21","1.5e+21","-1e+21","-1e+21","-1e+21","-1e+21","NaN","NaN","NaN","NaN","Infinity","Infinity","Infinity","Infinity","-Infinity","-Infinity","-Infinity","-Infinity","0.300000000","0","0.30","0","0.333333333","0","0.33","0","0.000000000","0","0.00","0","4.350000000","4","4.35","4","1.450000000","1","1.45","1","8.345000000","8","8.35","8","0.50000000000000000000","102"],["RangeError","RangeError"],[[9,2,3,4],[0,0.5,1,1.5]],[1,3,5,1,1,-1,1,4,"\u00c3\u00a9\n\u00f0\u009f\u0098\u0080\n\n",3,["a\u00e9","b"]],[false,true,true,true,false,true],["e3b0c44298fc1c14","3c48591d8d098a45","28e66175821bf0ad","dcb278505dc15deb"]]"###
    );
}

/// `toFixed` (`_js_m_toFixed`) over 40,000 seeded doubles: tiny to huge, dyadic ties, raw bit
/// patterns, both signs, 0..20 digits. The digest is Node's for the same generator
/// (`x.toFixed(f)`), so one differing answer reddens it.
const FUZZ: &str = r#"import hashlib, struct, sys
sys.path.insert(0, sys.argv[1])
from pkg._crabpot_runtime import _js_m_toFixed
seed = 0x89
M = (1 << 64) - 1
def nxt():
    global seed
    seed = (seed * 6364136223846793005 + 1442695040888963407) & M
    return seed
N = 40000
fixed = []
for i in range(N):
    r = nxt(); kind = r % 4
    if kind == 0:
        x = (nxt() >> 11) / 2**53 * 10.0 ** ((nxt() % 30) - 12)
    elif kind == 1:
        x = (nxt() % 100000) / 2 ** (nxt() % 40)
    elif kind == 2:
        x = struct.unpack(">d", nxt().to_bytes(8, "big"))[0]
        if x != x or x in (float("inf"), float("-inf")): x = 0.5
    else:
        x = (nxt() % 2000000) / 1024
    if nxt() % 3 == 0: x = -x
    f = nxt() % 21
    fixed.append(_js_m_toFixed(x, f))
h = lambda a: hashlib.sha256("\n".join(a).encode()).hexdigest()
print(N, h(fixed))
"#;

#[test]
fn g3_to_fixed_fuzz_like_node() {
    let dir = scratch("j89-fuzz");
    package(&dir, &[]);
    let out = run_python(FUZZ, &[&dir]);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(
        out.trim_end(),
        "40000 b509ff8529e26285b6926b67db67e2cf2a829ea25213e60a1b353a8bb96cd82f"
    );
}

/// The eight #316 modules in one crabpot call (G1, G2, G3's usage ledger, retrieval and, since J89-4b,
/// the store): usage imports the compiled log segment, the event log the compiled store's
/// `.bantamkit` helpers, and pysem / pyfs / node:crypto come through the seam.
#[test]
fn g3_modules_compile_together() {
    let root = repo_root();
    let paths = [
        "runtime-ts/src/pricing.ts",
        "runtime-ts/src/storage/logsegment.ts",
        "runtime-ts/src/eventlog.ts",
        "runtime-ts/src/tokenledger.ts",
        "runtime-ts/src/memory/usage.ts",
        "runtime-ts/src/memory/retrieval.ts",
        // J105-PT24: the store imports the compiled atomic write.
        "runtime-ts/src/memory/atomicwrite.ts",
        // J105-PT82: the codec is in the main call; the store imports it directly.
        "runtime-ts/src/memory/pyyaml.ts",
        "runtime-ts/src/memory/factfile.ts",
        "runtime-ts/src/memory/store.ts",
        // The ranking of a pooled recall.
        "runtime-ts/src/memory/sparserank.ts",
        // `sparserank` calls the sides through a structural type; their class decides how.
        "runtime-ts/src/memory/queries.ts",
        "runtime-ts/src/memory/queryrows.ts",
        // The facts one store has parsed, held between two reads.
        "runtime-ts/src/memory/factmemo.ts",
        // J90-2 (#316 G4): the store imports the compiled lock and hot index; J90-3 the cold index.
        "runtime-ts/src/storage/lock.ts",
        "runtime-ts/src/storage/hotindex.ts",
        // What the files of the hot index share.
        "runtime-ts/src/storage/indexdoc.ts",
        // The hot index as rows: its class, its head, its postings parts, its patch.
        "runtime-ts/src/storage/rowindex.ts",
        "runtime-ts/src/storage/indexhead.ts",
        "runtime-ts/src/storage/rowparts.ts",
        "runtime-ts/src/storage/rowpatch.ts",
        // J103-B1: the hot index imports the compiled native-fact reader (adapter 63 retired).
        "runtime-ts/src/storage/nativefact.ts",
        "runtime-ts/src/storage/coldindex.ts",
        // J95-1C (#316 G7): the hot index imports the compiled touch refs (no adapter row since).
        "runtime-ts/src/touch/refs.ts",
        // J103-D3 (#316 G11): `assets` is compiled; its adapter rows are retired.
        "runtime-ts/src/assets.ts",
        // J103-DM: `assets` imports the compiled JSON depth (J103-AY's tool-asset refusal).
        "runtime-ts/src/jsondepth.ts",
        // J103-U4: `BantamError` is the compiled `errors` module's class.
        "runtime-ts/src/errors.ts",
        // The store writes one line through `oneLine`; the indexes replace a file through
        // `replaceFile`.
        "runtime-ts/src/textutil.ts",
        "runtime-ts/src/storage/tempfile.ts",
        // `rowpatch` calls a `parse` through a structural type; the class with a longer one decides how.
        "runtime-ts/src/pdflex.ts",
    ];
    let sources: Vec<String> = paths
        .iter()
        .map(|p| std::fs::read_to_string(root.join(p)).unwrap())
        .collect();
    let pairs: Vec<(&str, &str)> = paths
        .iter()
        .zip(&sources)
        .map(|(p, s)| (*p, s.as_str()))
        .collect();
    // The runtime module of the regenerate command (`tools/crabpot/modules.json`).
    let options = crabpot::Options {
        runtime_module: Some("crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    };
    let modules = crabpot::compile_modules(&pairs, &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let code = |stem: &str| -> &str { &modules.iter().find(|m| m.py_module == stem).unwrap().code };
    assert!(code("usage").contains("from .logsegment import ROTATE_BYTES, KeptRows, LogSegment\n"));
    // J90-P2: `createHash(..).update(.., 'utf8').digest('hex')` is one adapter call.
    // The helpers of the hot index hash that way; the usage ledger hashes a store's real path.
    assert!(common::by_row_name(code("indexdoc")).contains("hash_hex(\"sha256\", "));
    assert!(
        common::by_row_name(code("usage")).contains("py_path_sha256(py_realpath(store_root))"),
        "{}",
        code("usage")
    );
    assert!(code("usage").contains("py_pow(0.5, "));
    let generated = common::built_package().join("bantamkit/_generated");
    for module in &modules {
        let built = generated.join(format!("{}.py", module.py_module));
        assert_eq!(
            std::fs::read_to_string(&built).unwrap_or_else(|err| panic!(
                "{}: {err}; {}",
                built.display(),
                common::BUILD
            )),
            module.code,
            "{} is not what this compile writes; if it is older than the TypeScript, {}",
            built.display(),
            common::BUILD
        );
    }
}

/// J89-2's numeric fast paths (`_js_add` / `_js_mul` / `_js_div` / `_js_mod` on floats and exact
/// ints, `_js_floor`, `_js_number` of a digit string, two-operand `_js_max` / `_js_min`,
/// `_js_typeof`, `_js_double_out`) against the general path they shortcut. A subclass of
/// `float` / `int` / `str` / `dict` skips every fast path (each tests `type(x) is ...`) and is the
/// same JS value, so the helper called on it IS the general path; the two answers must be the same JS
/// value (`Object.is`: the sign of a zero counts, and an integral double within 2**53 is that int:
/// crabpot's int-when-exact) over 40,000 random operand pairs (an int past 2**53 is passed as it is:
/// both calls take the general path for it). J105-S24: a `dict` subclass stands for the object only
/// in `typeof`; crabpot 1.0.0's `_js_to_primitive` recurses without end on one (reported).
const FAST_PATHS: &str = r#"
import math, random, sys
sys.path.insert(0, sys.argv[1])
from pkg import _crabpot_runtime as rt

class F(float): pass
class I(int): pass
class S(str): pass
class D(dict): pass

def slow(v):
    if type(v) is float: return F(v)
    # An int past 2**53 takes the general path either way; `_js_num` rounds only a plain `int`, so
    # wrapping one would not be the general path's own answer.
    if type(v) is int and -(2**53) <= v <= 2**53: return I(v)
    if type(v) is str: return S(v)
    return v

def key(v):
    if isinstance(v, float):
        if v.is_integer() and abs(v) <= 2**53 and (v or math.copysign(1.0, v) > 0):
            return ("int", int(v))
        return ("float", "nan" if v != v else repr(float(v)), math.copysign(1.0, v) if v == 0 else 0)
    if isinstance(v, bool) or v is None or v is rt._JS_UNDEFINED:
        return (repr(v),)
    if isinstance(v, int):
        return ("int", int(v))
    return (type(v).__name__, repr(v))

def answer(f, *args):
    try:
        return key(f(*args))
    except Exception as e:
        return ("raised", type(e).__name__)

rnd = random.Random(892)
def value():
    k = rnd.randrange(12)
    if k == 0: return rnd.randint(-50, 50)
    if k == 1: return rnd.choice([0, 1, -1, 2**53, -(2**53), 2**53 + 1, 2**60, 400, 4, 100])
    if k == 2: return rnd.uniform(-1e3, 1e3)
    if k == 3: return float(rnd.randint(-40, 40))
    if k == 4: return rnd.choice([0.0, -0.0, math.inf, -math.inf, math.nan, 0.5, -0.5, 1e300, 5e-324, 2.0**53, 2.0**54])
    if k == 5: return rnd.choice(["12", "0", "007", "123456789012345", "1234567890123456", "1e3", " 4", "", "x", "-3"])
    if k == 6: return rnd.choice([True, False, None, rt._JS_UNDEFINED])
    if k == 7: return rnd.uniform(-1, 1) * 10.0 ** rnd.randint(-20, 20)
    if k == 8: return rnd.choice([{}, {"a": 1}])
    return rnd.randint(-10**6, 10**6)

calls = diffs = 0
shown = []
for _ in range(40000):
    a, b = value(), value()
    for name, f, args, sargs in [
        ("add", rt._js_add, (a, b), (slow(a), slow(b))),
        ("mul", rt._js_mul, (a, b), (slow(a), slow(b))),
        ("div", rt._js_div, (a, b), (slow(a), slow(b))),
        ("mod", rt._js_mod, (a, b), (slow(a), slow(b))),
        ("floor", rt._js_floor, (a,), (slow(a),)),
        ("number", rt._js_number, (a,), (slow(a),)),
        ("max", rt._js_max, (a, b), (slow(a), slow(b))),
        ("min", rt._js_min, (a, b), (slow(a), slow(b))),
        ("typeof", rt._js_typeof, (a,), (D(a) if type(a) is dict else slow(a),)),
    ]:
        calls += 1
        if answer(f, *args) != answer(f, *sargs):
            diffs += 1
            if len(shown) < 5:
                shown.append((name, args, answer(f, *args), answer(f, *sargs)))
    if isinstance(a, float):
        calls += 1
        if key(rt._js_double_out(a)) != key(rt._js_double_out(F(a))):
            diffs += 1
print("calls", calls, "diffs", diffs, shown)
"#;

#[test]
fn g3_numeric_fast_paths_answer_as_the_general_path() {
    let dir = scratch("j89-fast");
    package(&dir, &[]);
    let out = run_python(FAST_PATHS, &[&dir]);
    std::fs::remove_dir_all(&dir).unwrap();
    let out = out.trim_end();
    assert!(
        out.starts_with("calls ") && out.ends_with(" diffs 0 []"),
        "{out}"
    );
}
