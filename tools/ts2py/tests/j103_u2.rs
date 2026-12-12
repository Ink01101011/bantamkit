//! J103-U2 (J103-D9 designs (a) and (b)): `typeof x === 'number'` split on the exact type of `x`,
//! and the exact BigInt accumulator fact.
//!
//! `if (typeof x === 'number') N` lowers `N` three times: under `type(x) is int` within +-2**53
//! (`x` a safe int), under `type(x) is float`, and under `_js_is_number(x)` as before (an int past
//! 2**53, an int or float subclass). Each copy may take only the fast paths its test proves
//! (RULES.md, *J103-U2*). A BigInt literal, `BigInt(<number>)` and `+` of two BigInts are an exact
//! `_JsBigInt`, so `+` of two of them is `_JsBigInt(a.value + b.value)`.
//!
//! Proof: every split form in `fixtures/j103_u2_probe.ts` beside a twin whose guard is a call
//! (`isNum(x)`, lowered as before J103-U2), run over J103-D9's 26-value grid plus three Python-only
//! values (an int subclass and a float subclass whose comparisons answer otherwise, an `IntEnum`
//! member): each split function answers what its twin answers for every pair, answer and type,
//! raise and message; and Node answers what Python answers over the 26-value grid.

use std::process::Command;

const PROBE: &str = include_str!("fixtures/j103_u2_probe.ts");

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
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u2-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// (split, general twin), by their Python names.
const PAIRS: &[(&str, &str)] = &[
    ("pos_split", "pos_general"),
    ("continue_split", "continue_general"),
    ("return_split", "return_general"),
    ("else_split", "else_general"),
    ("sum_split", "sum_general"),
    ("elif_split", "elif_general"),
];

const DRIVER: &str = r#"
import enum, importlib.util, math, sys
spec = importlib.util.spec_from_file_location("probe", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
B = m._JsBigInt
GRID = [0, 1, -1, 2**53, -(2**53), 2**53 + 1, 0.0, -0.0, 0.5, -0.5, 2.5, 2.0, 2.0**53, 1e300,
        -1e300, sys.float_info.max, 5e-324, math.inf, -math.inf, math.nan, True, False, None, "3",
        B(5), B(-5)]
assert len(GRID) == 26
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
VALUES = GRID + [I(3), F(2.5), E.THREE]

def strict(v):
    if isinstance(v, list):
        return "[" + ",".join(strict(x) for x in v) + "]"
    return type(v).__name__ + ":" + repr(v)

def js(v):
    if isinstance(v, list):
        return "[" + ",".join(js(x) for x in v) + "]"
    if v is None: return "null"
    if v is m._JS_UNDEFINED: return "undef"
    if isinstance(v, bool): return "bool:" + ("true" if v else "false")
    if isinstance(v, (int, float)):
        if v == 0 and math.copysign(1.0, v) < 0: return "num:-0"
        return "num:" + m._js_str(v)
    if isinstance(v, B): return "big:" + str(v.value)
    if isinstance(v, str): return "str:" + v
    return "?" + repr(v)

def call(f, x, y, show):
    try:
        return show(f(x, y))
    except Exception as e:
        return "raise:" + type(e).__name__ + ":" + str(e)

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
        for i, x in enumerate(GRID):
            for j, y in enumerate(GRID):
                print("JS", f, i, j, call(getattr(m, f), x, y, js))
"#;

const NODE: &str = r#"
const m = await import(process.argv[1]);
const GRID = [0, 1, -1, 2 ** 53, -(2 ** 53), 2 ** 53 + 1, 0, -0, 0.5, -0.5, 2.5, 2, 2 ** 53, 1e300,
  -1e300, Number.MAX_VALUE, 5e-324, Infinity, -Infinity, NaN, true, false, null, '3', 5n, -5n];
const js = (v) => {
  if (Array.isArray(v)) return '[' + v.map(js).join(',') + ']';
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'boolean') return 'bool:' + v;
  if (typeof v === 'number') return Object.is(v, -0) ? 'num:-0' : 'num:' + String(v);
  if (typeof v === 'bigint') return 'big:' + String(v);
  if (typeof v === 'string') return 'str:' + v;
  return '?' + String(v);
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
fn j103_u2_each_split_form_answers_as_its_general_twin_and_as_node() {
    let module = compile(PROBE, "j103_u2_probe.ts");
    let dir = scratch("grid");
    let path = dir.join("probe.py");
    std::fs::write(&path, &module).unwrap();
    std::fs::write(dir.join("probe.ts"), PROBE).unwrap();
    let pairs: Vec<String> = PAIRS
        .iter()
        .chain(&[("mixed_add", "mixed_add")])
        .map(|(s, g)| format!("{s}:{g}"))
        .collect();
    let run = Command::new(python())
        .args(["-I", "-c", DRIVER])
        .arg(&path)
        .arg(pairs.join(","))
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let out = String::from_utf8(run.stdout).unwrap();
    let diffs: Vec<&str> = out.lines().filter(|l| l.starts_with("DIFF")).collect();
    assert!(
        diffs.is_empty(),
        "a split form answers otherwise than its twin:\n{}",
        diffs.join("\n")
    );
    let counted: Vec<&str> = out.lines().filter(|l| l.starts_with("PAIRS")).collect();
    assert_eq!(counted.len(), PAIRS.len() + 1, "{out}");
    for line in &counted {
        assert!(line.ends_with(" 841 0"), "{line}");
    }
    let names: Vec<&str> = PAIRS
        .iter()
        .flat_map(|(s, g)| [*s, *g])
        .chain(["mixed_add"])
        .collect();
    let node = Command::new("node")
        .arg("--input-type=module")
        .arg("-e")
        .arg(NODE)
        .arg(dir.join("probe.ts"))
        .arg(names.join(","))
        .output()
        .expect("Node is required to check JS semantics");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let node_out = String::from_utf8(node.stdout).unwrap();
    let mut py_js: Vec<&str> = out.lines().filter(|l| l.starts_with("JS ")).collect();
    py_js.dedup();
    let mut node_js: Vec<&str> = node_out.lines().collect();
    py_js.sort_unstable();
    py_js.dedup();
    node_js.sort_unstable();
    assert_eq!(py_js.len(), names.len() * 676);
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

#[test]
fn j103_u2_the_split_and_its_fast_paths_are_taken_and_the_twins_keep_the_general_lowering() {
    let module = compile(PROBE, "j103_u2_probe.ts");
    let int_test =
        |x: &str| format!("type({x}) is int and -9007199254740992 <= {x} <= 9007199254740992:");
    for (split, general) in PAIRS {
        let s = def_of(&module, split);
        let g = def_of(&module, general);
        let x = match *split {
            "continue_split" => "v",
            "sum_split" => "value",
            _ => "x",
        };
        for needle in [
            int_test(x),
            format!("elif type({x}) is float:"),
            format!("elif _js_is_number({x}):"),
        ] {
            assert!(s.contains(&needle), "expected `{needle}` in:\n{s}");
        }
        assert!(!g.contains("-9007199254740992 <="), "the twin split:\n{g}");
        assert!(!g.contains("is float:"), "the twin split:\n{g}");
    }
    let pos = def_of(&module, "pos_split");
    // int_: finite, integral, its own Math.trunc, BigInt inline; f64: isfinite, helpers kept.
    assert!(
        pos.contains("out.extend((True, True, x, x == 1, x == 0.5,))"),
        "{pos}"
    );
    assert!(pos.contains("out.append(_JsBigInt(x))"), "{pos}");
    assert!(pos.contains("out.extend((_js_math.isfinite(x), (type(x) is int and -2**53 <= x <= 2**53 or _js_number_is_integer(x)), _js_trunc(x), x == 1, x == 0.5,))"), "{pos}");
    assert!(pos.contains("out.append(_js_bigint(x))"), "{pos}");
    assert!(
        pos.contains("out.extend((x < y, x <= y, x > y, x >= y, x == y, y, True,))"),
        "{pos}"
    );
    let sum = def_of(&module, "sum_split");
    assert!(sum.contains("sum = _JsBigInt(sum.value + value)"), "{sum}");
    assert!(
        sum.contains("sum = _JsBigInt(sum.value + _js_bigint(_js_trunc(value)).value)"),
        "{sum}"
    );
    // The `bigint` branch: `value` may be a subclass, so `_js_add`, while `sum` stays exact.
    assert!(sum.contains("sum = _js_add(sum, value)"), "{sum}");
    let general = def_of(&module, "sum_general");
    assert!(
        general.contains("sum = _JsBigInt(sum.value + _js_bigint(_js_trunc(value)).value)"),
        "{general}"
    );
    // `+` of an exact BigInt and a value not proven one: `_js_add` (a string concatenates).
    // The `else if` consequent: `x` a `str` there (`len`), and not in the final `else`.
    let elif = def_of(&module, "elif_split");
    assert!(
        elif.contains("return [_js_str_len(x), _js_str_slice(x, 1), y]"),
        "{elif}"
    );
    assert!(elif.contains("return [_js_len(x)]"), "{elif}");
    let mixed = def_of(&module, "mixed_add");
    assert!(mixed.contains("return _js_add(start, y)"), "{mixed}");
}

fn region(n: usize) -> String {
    let body: String = (0..n).map(|k| format!("  out.push(x + {k});\n")).collect();
    format!(
        "export function probe(x: unknown): unknown[] {{\n  const out: unknown[] = [];\n  if (typeof x !== 'number') return out;\n{body}  return out;\n}}\n"
    )
}

#[test]
fn j103_u2_the_code_size_guard_and_the_guards_that_do_not_split() {
    // The rest of the block is 39 pushes and the return: 40 statements, split; 41 are not.
    let split = compile(&region(39), "size.ts");
    let split = def_of(&split, "probe");
    assert!(split.contains("elif type(x) is float:"), "{split}");
    let kept = compile(&region(40), "size.ts");
    let kept = def_of(&kept, "probe");
    assert!(!kept.contains("is float:"), "{kept}");
    assert!(kept.contains("if not _js_is_number(x):"), "{kept}");
    // A binding something assigns, a guard inside `&&`, a guard in an expression: not split.
    for source in [
        "export function probe(v: unknown): unknown { let x = v; if (typeof x === 'number') { x = 1; } return x; }",
        "export function probe(x: unknown): unknown { if (typeof x === 'number' && x > 1) return Math.trunc(x); return 0; }",
        "export function probe(x: unknown): unknown { return typeof x === 'number' ? Math.trunc(x) : 0; }",
    ] {
        let module = compile(source, "kept.ts");
        let probe = def_of(&module, "probe");
        assert!(!probe.contains("is float:"), "{probe}");
        assert!(probe.contains("_js_is_number(x)"), "{probe}");
    }
}
