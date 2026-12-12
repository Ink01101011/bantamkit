//! J103-U3 (J103-D9 designs (c) and (d)): dict-proven property reads, and the finiteness fact.
//!
//! (c) `o.k` (or `o["k"]`) where `o` is proven `type(o) is dict` lowers to
//! `(o["k"] if "k" in o else _JS_UNDEFINED)`, never for a name `Object.prototype` holds
//! (`_JS_OBJECT_PROTO_NAMES`: `_js_get` raises for such a name the dict does not hold). Two proofs:
//! a guard `typeof x === 'object' && x !== null && !Array.isArray(x)` splits on `type(x) is dict`
//! (as J103-U2 splits a number), and an object literal is a `dict` wherever its value flows a proven
//! fact (a `.map` callback's return, the list `.map` answers, its elements in a callback).
//! (d) `if (!Number.isFinite(x)) return` proves `x` finite after it; `BigInt(Math.trunc(x))` of a
//! finite exact `float` is `_JsBigInt(int(x))`.
//!
//! Proof: every form in `fixtures/j103_u3_probe.ts` beside a twin the compiler lowers as before
//! (its guard a call, its object through `id`), run over J103-D9's 26-value grid, the objects JS
//! and Python both hold (plain objects with an integer-like, a `__proto__` and a `constructor` key,
//! a `Map`, a class instance), and the values only Python holds (an int and a float subclass, an
//! `IntEnum` member, a `dict` subclass, a mapping that is not a `dict`, an adapter-shaped object, a
//! dict with a non-string key): each split function answers what its twin answers for every pair,
//! answer and type, raise and message; and Node answers what Python answers on what both hold.

use std::process::Command;

const PROBE: &str = include_str!("fixtures/j103_u3_probe.ts");

fn compile(source: &str, name: &str) -> String {
    ts2py::compile(source, name, &ts2py::Options::default())
        .unwrap_or_else(|lines| panic!("{name} refused:\n{}", lines.join("\n")))
}

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

/// The text of one top-level `def` in a generated module.
fn def_of<'m>(module: &'m str, name: &str) -> &'m str {
    let head = format!("\ndef {name}(");
    let start = module
        .find(&head)
        .unwrap_or_else(|| panic!("no def {name} in:\n{module}"))
        + 1;
    let rest = &module[start..];
    let end = rest[1..].find("\n\n\n").map_or(rest.len(), |at| at + 1);
    &rest[..end]
}

fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u3-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// (split, general twin), by their Python names.
const PAIRS: &[(&str, &str)] = &[
    ("read_split", "read_general"),
    ("rest_split", "rest_general"),
    ("loop_split", "loop_general"),
    ("proto_split", "proto_general"),
    ("fresh_split", "fresh_general"),
    ("finite_split", "finite_general"),
    ("total_split", "total_general"),
    ("mixed_split", "mixed_general"),
    ("held_split", "held_general"),
    ("inf_split", "inf_general"),
];

/// What Node is not asked: `__proto__` read off an object that does not hold it is
/// `Object.prototype` in JS and an error in Python, before J103-U3 as after (only the twins agree).
const PYTHON_ONLY: &[&str] = &["proto_split", "proto_general"];

/// The values both runtimes hold: the 26-value grid, then 15 objects (`NODE_GRID`'s order).
const SHARED: usize = 41;

const DRIVER: &str = r#"
import enum, importlib.util, math, sys, types
spec = importlib.util.spec_from_file_location("probe", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
B = m._JsBigInt
U = m._JS_UNDEFINED
GRID = [0, 1, -1, 2**53, -(2**53), 2**53 + 1, 0.0, -0.0, 0.5, -0.5, 2.5, 2.0, 2.0**53, 1e300,
        -1e300, sys.float_info.max, 5e-324, math.inf, -math.inf, math.nan, True, False, None, "3",
        B(5), B(-5)]
assert len(GRID) == 26
OBJECTS = [{}, {"a": 1, "b": "s"}, {"a": 2.5, "1": "one"}, {"a": None, "b": U},
           {"__proto__": 5, "a": 3}, {"constructor": "c", "a": -1}, {"a": math.inf},
           {"a": math.nan}, {"a": -0.0}, {"a": 1e300}, {"a": B(5)}, [], [{"a": 1}],
           m.make_pt(), m.make_map()]
SHARED = GRID + OBJECTS
assert len(SHARED) == int(sys.argv[3])
class I(int):
    def __lt__(self, o): return "sub"
    __le__ = __gt__ = __ge__ = __lt__
    def __eq__(self, o): return "sub"
    __hash__ = int.__hash__
class F(float):
    def __lt__(self, o): return "sub"
    __le__ = __gt__ = __ge__ = __lt__
    def __eq__(self, o): return "sub"
    __hash__ = float.__hash__
class E(enum.IntEnum):
    THREE = 3
class D(dict):
    def __contains__(self, k): return True
    def __getitem__(self, k): return "sub"
VALUES = SHARED + [I(3), F(2.5), E.THREE, D({"a": 1}), types.MappingProxyType({"a": 1}),
                   types.SimpleNamespace(a=1, b=2), {1: "x", "a": 1}, {"a": I(3)}, {"a": F(2.5)}]

def strict(v):
    if isinstance(v, list):
        return "[" + ",".join(strict(x) for x in v) + "]"
    if type(v) is dict:
        return "{" + ",".join(repr(k) + ":" + strict(x) for k, x in v.items()) + "}"
    return type(v).__name__ + ":" + repr(v)

def js(v):
    if isinstance(v, list):
        return "[" + ",".join(js(x) for x in v) + "]"
    if type(v) is dict:
        return "{" + ",".join(k + ":" + js(v[k]) for k in sorted(v)) + "}"
    if v is None: return "null"
    if v is U: return "undef"
    if isinstance(v, bool): return "bool:" + ("true" if v else "false")
    if isinstance(v, (int, float)):
        if v == 0 and math.copysign(1.0, v) < 0: return "num:-0"
        return "num:" + m._js_str(v)
    if isinstance(v, B): return "big:" + str(v.value)
    if isinstance(v, str): return "str:" + v
    if isinstance(v, m._JsMap): return "Map"
    if isinstance(v, m._JsObject): return type(v).__name__
    return "?" + repr(v)

def call(f, x, y, show):
    try:
        return show(f(x, y))
    except Exception as e:
        name = type(e).__name__
        return "raise:" + (name[3:] if show is js and name.startswith("_Js") else name) + ":" + str(e)

for split, general in [p.split(":") for p in sys.argv[2].split(",")]:
    fs, fg = getattr(m, split), getattr(m, general)
    n = bad = 0
    for i, x in enumerate(VALUES):
        for j, y in enumerate(VALUES):
            n += 1
            a, b = call(fs, x, y, strict), call(fg, x, y, strict)
            if a != b:
                bad += 1
                print("DIFF", split, i, j, a, "|", b)
    print("PAIRS", split, n, bad)
    for f in (split, general):
        for i, x in enumerate(SHARED):
            for j, y in enumerate(SHARED):
                print("JS", f, i, j, call(getattr(m, f), x, y, js))
"#;

const NODE: &str = r#"
const m = await import(process.argv[1]);
const GRID = [0, 1, -1, 2 ** 53, -(2 ** 53), 2 ** 53 + 1, 0, -0, 0.5, -0.5, 2.5, 2, 2 ** 53, 1e300,
  -1e300, Number.MAX_VALUE, 5e-324, Infinity, -Infinity, NaN, true, false, null, '3', 5n, -5n,
  {}, { a: 1, b: 's' }, { a: 2.5, 1: 'one' }, { a: null, b: undefined },
  JSON.parse('{"__proto__": 5, "a": 3}'), { constructor: 'c', a: -1 }, { a: Infinity },
  { a: NaN }, { a: -0 }, { a: 1e300 }, { a: 5n }, [], [{ a: 1 }], m.makePt(), m.makeMap()];
if (GRID.length !== Number(process.argv[3])) throw new Error('grid length');
const js = (v) => {
  if (Array.isArray(v)) return '[' + v.map(js).join(',') + ']';
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'boolean') return 'bool:' + v;
  if (typeof v === 'number') return Object.is(v, -0) ? 'num:-0' : 'num:' + String(v);
  if (typeof v === 'bigint') return 'big:' + String(v);
  if (typeof v === 'string') return 'str:' + v;
  if (v instanceof Map) return 'Map';
  if (Object.getPrototypeOf(v) === Object.prototype) {
    return '{' + Object.keys(v).sort().map((k) => k + ':' + js(v[k])).join(',') + '}';
  }
  return v.constructor.name;
};
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const out = [];
for (const f of process.argv[2].split(',')) {
  for (let i = 0; i < GRID.length; i++) for (let j = 0; j < GRID.length; j++) {
    let shown;
    try { shown = js(m[camel(f)](GRID[i], GRID[j])); } catch (e) { shown = 'raise:' + e.name + ':' + e.message; }
    out.push(`JS ${f} ${i} ${j} ${shown}`);
  }
}
console.log(out.join('\n'));
"#;

#[test]
fn j103_u3_each_proven_form_answers_as_its_general_twin_and_as_node() {
    let module = compile(PROBE, "j103_u3_probe.ts");
    let dir = scratch("grid");
    let path = dir.join("probe.py");
    std::fs::write(&path, &module).unwrap();
    std::fs::write(dir.join("probe.ts"), PROBE).unwrap();
    let pairs: Vec<String> = PAIRS.iter().map(|(s, g)| format!("{s}:{g}")).collect();
    let run = Command::new(python())
        .args(["-I", "-c", DRIVER])
        .arg(&path)
        .arg(pairs.join(","))
        .arg(SHARED.to_string())
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let out = String::from_utf8(run.stdout).unwrap();
    let diffs: Vec<&str> = out
        .lines()
        .filter(|l| l.starts_with("DIFF"))
        .take(20)
        .collect();
    assert!(
        diffs.is_empty(),
        "a proven form answers otherwise than its twin:\n{}",
        diffs.join("\n")
    );
    let counted: Vec<&str> = out.lines().filter(|l| l.starts_with("PAIRS")).collect();
    assert_eq!(counted.len(), PAIRS.len(), "{out}");
    let all = SHARED + 9;
    for line in &counted {
        assert!(line.ends_with(&format!(" {} 0", all * all)), "{line}");
    }
    let names: Vec<&str> = PAIRS
        .iter()
        .flat_map(|(s, g)| [*s, *g])
        .filter(|n| !PYTHON_ONLY.contains(n))
        .collect();
    let node = Command::new("node")
        .arg("--input-type=module")
        .arg("-e")
        .arg(NODE)
        .arg(dir.join("probe.ts"))
        .arg(names.join(","))
        .arg(SHARED.to_string())
        .output()
        .expect("Node is required to check JS semantics");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let node_out = String::from_utf8(node.stdout).unwrap();
    let mut py_js: Vec<&str> = out
        .lines()
        .filter(|l| {
            l.starts_with("JS ")
                && !PYTHON_ONLY
                    .iter()
                    .any(|n| l[3..].starts_with(&format!("{n} ")))
        })
        .collect();
    let mut node_js: Vec<&str> = node_out.lines().collect();
    py_js.sort_unstable();
    node_js.sort_unstable();
    assert_eq!(py_js.len(), names.len() * SHARED * SHARED);
    let differ: Vec<String> = py_js
        .iter()
        .zip(&node_js)
        .filter(|(a, b)| a != b)
        .take(10)
        .map(|(a, b)| format!("python {a}\nnode   {b}"))
        .collect();
    assert!(
        differ.is_empty() && py_js.len() == node_js.len(),
        "Python and Node answer otherwise:\n{}",
        differ.join("\n")
    );
}

const READ_A: &str = r#"(r["a"] if "a" in r else _JS_UNDEFINED)"#;

#[test]
fn j103_u3_the_proofs_and_their_fast_reads_are_taken_and_the_twins_keep_the_general_lowering() {
    let module = compile(PROBE, "j103_u3_probe.ts");
    for (split, general) in PAIRS {
        let s = def_of(&module, split);
        let g = def_of(&module, general);
        let x = match *split {
            "loop_split" | "total_split" => Some("line"),
            "read_split" | "rest_split" | "proto_split" => Some("x"),
            _ => None,
        };
        if let Some(x) = x {
            assert!(s.contains(&format!("if type({x}) is dict:")), "{s}");
        }
        assert!(!g.contains(" is dict"), "the twin split:\n{g}");
        assert!(
            !g.contains(" else _JS_UNDEFINED)"),
            "the twin read fast:\n{g}"
        );
        assert!(!g.contains("(int("), "the twin truncated fast:\n{g}");
    }
    for name in ["read_split", "rest_split", "proto_split"] {
        let s = def_of(&module, name);
        assert!(s.contains(READ_A), "{s}");
        // The general copy, after the dict copy, reads as before.
        assert!(s.contains(r#"_js_get(r, "a")"#), "{s}");
    }
    let read = def_of(&module, "read_split");
    assert!(
        read.contains(r#"(r["1"] if "1" in r else _JS_UNDEFINED)"#),
        "{read}"
    );
    let proto = def_of(&module, "proto_split");
    assert!(!proto.contains(r#"if "__proto__" in"#), "{proto}");
    assert_eq!(
        proto.matches(r#"_js_get(r, "__proto__")"#).count(),
        2,
        "{proto}"
    );
    let fresh = def_of(&module, "fresh_split");
    assert!(
        fresh.contains(r#"out = [(p["k"] if "k" in p else _JS_UNDEFINED) for p in keyed]"#),
        "{fresh}"
    );
    assert!(
        fresh.contains(
            r#"if all(isinstance((p["k"] if "k" in p else _JS_UNDEFINED), str) for p in keyed):"#
        ),
        "{fresh}"
    );
    assert!(
        fresh.contains(r#"_js_lt((a["k"] if "k" in a else _JS_UNDEFINED)"#),
        "{fresh}"
    );
    let finite = def_of(&module, "finite_split");
    // The exact-float copy: finite after the return, so `int`; the general copy keeps the helpers.
    assert_eq!(finite.matches("_JsBigInt(int(x))").count(), 2, "{finite}");
    assert!(finite.contains("_js_bigint(_js_trunc(x))"), "{finite}");
    // Not proven: a callback that may return its argument, a sorted list held and changed, and a
    // number `Number.isFinite` was false of.
    let mixed = def_of(&module, "mixed_split");
    assert!(
        mixed.contains(r#"return [_js_get(p, "k") for p in keyed]"#),
        "{mixed}"
    );
    let held = def_of(&module, "held_split");
    assert!(
        held.contains(r#"return [_js_get(p, "k") for p in keyed]"#),
        "{held}"
    );
    let inf = def_of(&module, "inf_split");
    assert!(!inf.contains("(int(x))"), "{inf}");
    let total = def_of(&module, "total_split");
    assert!(
        total.contains(r#"value = (line["a"] if "a" in line else _JS_UNDEFINED)"#),
        "{total}"
    );
    assert!(
        total.contains("sum = _JsBigInt(sum.value + int(value))"),
        "{total}"
    );
}

fn rest(n: usize) -> String {
    let body: String = (0..n).map(|k| format!("  out.push(r.a, {k});\n")).collect();
    format!(
        "export function probe(x: unknown): unknown[] {{\n  const out: unknown[] = [];\n  if (typeof x !== 'object' || x === null || Array.isArray(x)) return out;\n  const r = x as Record<string, unknown>;\n{body}  return out;\n}}\n"
    )
}

#[test]
fn j103_u3_the_code_size_guard_and_the_forms_that_do_not_split() {
    // The rest of the block is the alias, 38 pushes and the return: 40 statements, split; 41 not.
    let split = compile(&rest(38), "size.ts");
    let split = def_of(&split, "probe");
    assert!(split.contains("if type(x) is dict:"), "{split}");
    let kept = compile(&rest(39), "size.ts");
    let kept = def_of(&kept, "probe");
    assert!(!kept.contains(" is dict"), "{kept}");
    assert!(!kept.contains(" else _JS_UNDEFINED)"), "{kept}");
    for source in [
        // A copy that would read nothing by name: no split at all.
        "export function probe(x: unknown): unknown { if (typeof x === 'object' && x !== null && !Array.isArray(x)) { return 1; } return 0; }",
        // A binding something assigns.
        "export function probe(v: unknown): unknown { let x = v; if (typeof x === 'object' && x !== null && !Array.isArray(x)) { x = {}; return (x as any).a; } return 0; }",
        // A guard in an expression.
        "export function probe(x: unknown): unknown { return typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as any).a : 0; }",
    ] {
        let module = compile(source, "kept.ts");
        let probe = def_of(&module, "probe");
        assert!(!probe.contains(" is dict:"), "{source}\n{probe}");
    }
    // A guard that leaves `null` or an array in still decides a `dict`: `typeof` of one is
    // 'object', so the `dict` copy takes the branch and the general copy keeps the guard.
    for source in [
        "export function probe(x: unknown): unknown { if (typeof x === 'object') { return (x as any).a; } return 0; }",
        "export function probe(x: unknown): unknown { if (typeof x === 'object' && x !== null) { return (x as any).a; } return 0; }",
    ] {
        let module = compile(source, "wide.ts");
        let probe = def_of(&module, "probe");
        assert!(probe.contains("if type(x) is dict:"), "{source}\n{probe}");
        assert!(probe.contains(r#"_js_get(x, "a")"#), "{source}\n{probe}");
    }
    // `Number.isFinite` true of what is not proven a number proves nothing; nor does a finite
    // number that is not an exact float (`Math.trunc` of an int past 2**53 is not `int(x)`).
    for source in [
        "export function probe(x: any): unknown { if (!Number.isFinite(x)) return null; return BigInt(Math.trunc(x)); }",
        "export function probe(x: number): unknown { if (!Number.isFinite(x)) return null; return BigInt(Math.trunc(x)); }",
    ] {
        let module = compile(source, "finite.ts");
        let probe = def_of(&module, "probe");
        assert!(!probe.contains("(int(x))"), "{source}\n{probe}");
    }
}
