//! J103-U6 (job U, audit causes B1-B6): the builtins, the bitwise operators, the renamed import and
//! the ASCII `/i` regex the later lanes need (RULES.md, *J103-U6*; SUBSET.md, *Builtins*).
//!
//! Each row is pinned twice: the form it newly accepts compiles and answers what Node answers over a
//! value grid (`TS2PY_PYTHON` against Node on the same sources: the answer, its JS type, and a thrown
//! error's name and message), and the nearest form it must still refuse is refused with its sentence
//! (at compile time, or at run time naming the subset). The grids are each test's `main()`.

use std::path::PathBuf;
use std::process::Command;

fn options() -> ts2py::Options {
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u6-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn stdout(out: std::process::Output, who: &str) -> String {
    assert!(
        out.status.success(),
        "{who} failed:\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

/// Compile `modules` (`src/<name>.ts`) in one call, then print `main()` of `entry` on Node and in
/// the generated Python, and each of `probes` (a function of `entry` taking no argument): Node
/// prints `typeof` of what it answers, Python the message of what it raises. Returns (node,
/// python).
fn run(modules: &[(&str, &str)], entry: &str, probes: &[&str]) -> (String, String) {
    static RUNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let run_id = RUNS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let named: Vec<(String, &str)> = modules
        .iter()
        .map(|(n, s)| (format!("src/{n}.ts"), *s))
        .collect();
    let sources: Vec<(&str, &str)> = named.iter().map(|(n, s)| (n.as_str(), *s)).collect();
    let compiled = ts2py::compile_modules(&sources, &options())
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let dir = scratch(&format!("{entry}-{run_id}"));
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options().host;
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    std::fs::write(
        package.join("_ts2py_adapters.py"),
        host.adapters_module("._ts2py_runtime").unwrap_or_default(),
    )
    .unwrap();
    for m in &compiled {
        std::fs::write(package.join(format!("{}.py", m.py_module)), &m.code).unwrap();
    }
    let probe_list = probes
        .iter()
        .map(|p| format!("'{p}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let driver = format!(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import {entry} as m\nprint(m.main())\nfor p in [{probe_list}]:\n    try:\n        print(p, 'answered', getattr(m, p)())\n    except TypeError as e:\n        print(p, 'refused', e)\n"
    );
    let python = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .arg("-c")
        .arg(driver)
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    for (name, source) in modules {
        let mut text = source.to_string();
        for (other, _) in modules {
            text = text.replace(&format!("'./{other}.js'"), &format!("'./{other}.ts'"));
        }
        std::fs::write(node_dir.join(format!("{name}.ts")), text).unwrap();
    }
    std::fs::write(
        node_dir.join("run.mjs"),
        format!(
            "const m = await import(new URL('./{entry}.ts', import.meta.url));\nconsole.log(m.main());\nfor (const p of [{probe_list}]) console.log(p, 'answered', typeof m[p]());\n"
        ),
    )
    .unwrap();
    let node = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    let js = stdout(node, "node");
    let py = stdout(python, "python");
    std::fs::remove_dir_all(&dir).unwrap();
    (js, py)
}

/// The first line of `main()`'s output on both runtimes must agree; each probe line is checked by
/// the caller.
fn same_main(js: &str, py: &str) {
    assert_eq!(
        js.lines().next(),
        py.lines().next(),
        "main() differs:\nnode:\n{js}\npython:\n{py}"
    );
}

/// Each source (the modules of one call, the last one the module under test) is refused with the
/// expected line.
fn refused(cases: &[(&[(&str, &str)], &str)]) {
    let mut missing = Vec::new();
    for (modules, expected) in cases {
        let named: Vec<(String, &str)> = modules
            .iter()
            .map(|(n, s)| (format!("src/{n}.ts"), *s))
            .collect();
        let sources: Vec<(&str, &str)> = named.iter().map(|(n, s)| (n.as_str(), *s)).collect();
        match ts2py::compile_modules(&sources, &options()) {
            Ok(_) => missing.push(format!("{expected}\n    (compiled)")),
            Err(lines) => {
                if !lines.iter().any(|l| l == expected) {
                    missing.push(format!(
                        "{expected}\n    got: {}",
                        lines.join("\n         ")
                    ));
                }
            }
        }
    }
    assert!(
        missing.is_empty(),
        "missing refusals:\n  {}",
        missing.join("\n  ")
    );
}


const SHOW: &str = r#"function show(v: unknown): string {
  if (typeof v === 'number') return Object.is(v, -0) ? 'num:-0' : `num:${String(v)}`;
  if (typeof v === 'string') return `str:${JSON.stringify(v)}`;
  if (typeof v === 'bigint') return `big:${String(v)}`;
  if (Array.isArray(v)) return `arr:${JSON.stringify(v)}`;
  return `${typeof v}:${String(v)}`;
}
function thrown(e: unknown): string {
  const err = e as Error;
  return `throw ${err.name}: ${err.message}`;
}
"#;

/// The grid's values: the edges ToInt32 / ToUint32 / ToUint16 / ToIntegerOrInfinity meet (zeros,
/// 2**31, 2**32, 2**53, fractions, NaN, the infinities) and the non-numbers ToNumber takes.
const VALUES: &str = r#"const VALUES: unknown[] = [0, -0, 1, -1, 31, 32, 33, 2147483647, 2147483648, 2147483649, -2147483648,
  -2147483649, 4294967295, 4294967296, 4294967297, -4294967296, 9007199254740991, 9007199254740993,
  18446744073709551616, 0.5, -0.5, 1.5, -1.5, 4294967295.9, -2147483648.5, 1e21, 1e300, -1e300, NaN,
  Infinity, -Infinity, 5e-324, 65535, 65536, 65537, 55357, 56832, '3', ' 0x10 ', '', 'abc', null, undefined,
  true, false, [], [7]];
"#;

fn grid(source: &str) -> (String, String) {
    let module = format!("{SHOW}{VALUES}{source}");
    run(&[("grid", &module)], "grid", &[])
}

fn grid_equal(source: &str) {
    let (js, py) = grid(source);
    same_main(&js, &py);
    assert!(js.len() > 40, "the grid printed nothing: {js}");
}

// ------------------------------------------------------------------- B1a: startsWith / endsWith with a position

/// A position (an end) as JS takes it: ToIntegerOrInfinity, clamped to [0, length] in UTF-16 units,
/// over strings with an astral character, a lone surrogate and non-ASCII text.
const B1A: &str = r#"
const TEXTS = ['', 'abc', '<!--x', 'x<!--', '\u{1F600}<!--', '\u00e9<!--', '\u{1F600}', 'a\ud83d', '\ude00a'];
const NEEDLES = ['', 'a', '<!--', '\u{1F600}', '\ud83d', '\ude00', 'bc', '\u00e9'];
function starts(s: string, p: string, i: unknown): string {
  try {
    return show(s.startsWith(p, i as number));
  } catch (e) {
    return thrown(e);
  }
}
function ends(s: string, p: string, i: unknown): string {
  try {
    return show(s.endsWith(p, i as number));
  } catch (e) {
    return thrown(e);
  }
}
function comment(s: string, i: unknown): string {
  try {
    return show(s.startsWith('<!--', i as number));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  for (const s of TEXTS) {
    for (const p of NEEDLES) {
      for (const i of VALUES) {
        out.push(starts(s, p, i));
        out.push(ends(s, p, i));
      }
    }
    for (const i of VALUES) out.push(comment(s, i));
    out.push(comment(s, 1n));
  }
  return out.join(',');
}
"#;

#[test]
fn j103_u6_b1a_a_position_answers_as_node() {
    grid_equal(B1A);
}

#[test]
fn j103_u6_b1a_twins_stay_refused() {
    refused(&[
        (
            &[(
                "t",
                "export function f(s: string): boolean {\n  return s.startsWith('a', 1, 2);\n}\n",
            )],
            "src/t.ts:2:10: unsupported argument count for .startsWith: s.startsWith('a', 1, 2)",
        ),
        (
            &[(
                "t",
                "export function f(s: string): boolean {\n  return s.endsWith('a', 1, 2);\n}\n",
            )],
            "src/t.ts:2:10: unsupported argument count for .endsWith: s.endsWith('a', 1, 2)",
        ),
    ]);
}

// ------------------------------------------------------------------- B1b / B1c: join() and toString(radix)

/// Both were accepted before this unit; pinned here over their grids. `toString(radix)`: a radix
/// outside 2..36 throws V8's sentence; a fraction, and an integer past 2**53 in a radix that is not
/// a power of two (V8 writes zeros for its low digits), are refused at run time.
const B1BC: &str = r#"
function radix(n: number, r: number): string {
  try {
    return show(n.toString(r));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  out.push(show([1, [2, 3], null, undefined, 'a', -0, NaN].join()));
  out.push(show([].join()));
  for (const n of [0, 255, -255, 35, 4294967296, 9007199254740991, 9007199254740993, 1e21, NaN, Infinity, -0]) {
    for (const r of [2, 8, 10, 16, 32, 36, 1, 37, 0, 2.9, NaN, -0]) {
      if (Math.abs(n) > 9007199254740992 && r !== 2 && r !== 8 && r !== 16 && r !== 32 && r !== 10 && r !== 1 && r !== 37 && r !== 0) continue;
      out.push(radix(n, r));
    }
  }
  return out.join(',');
}
export function fraction(): string {
  return (2.5).toString(2);
}
export function past_safe(): string {
  return (1e21).toString(36);
}
"#;

#[test]
fn j103_u6_b1bc_join_and_radix_answer_as_node() {
    let module = format!("{SHOW}{VALUES}{B1BC}");
    let (js, py) = run(&[("grid", &module)], "grid", &["fraction", "past_safe"]);
    same_main(&js, &py);
    assert!(
        py.contains("fraction refused ts2py: .toString(radix) of a fraction is outside the subset"),
        "{py}"
    );
    assert!(
        py.contains(
            "past_safe refused ts2py: .toString(radix) of an integer past 2^53 in this radix is outside the subset"
        ),
        "{py}"
    );
}

// ------------------------------------------------------------------- B2: builtin functions

const B2: &str = r#"
function fromCode(a: unknown): string {
  try {
    return show(String.fromCharCode(a as number));
  } catch (e) {
    return thrown(e);
  }
}
function fround(a: unknown): string {
  try {
    return show(Math.fround(a as number));
  } catch (e) {
    return thrown(e);
  }
}
function parse(s: string, r: number): string {
  try {
    return show(Number.parseInt(s, r));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  for (const a of VALUES) {
    out.push(fromCode(a));
    out.push(show(Number.isSafeInteger(a)));
    out.push(fround(a));
    for (const b of VALUES) out.push(show(Object.is(a, b)));
  }
  for (const v of [16777217, 16777219, 0.1, -1.401298464324817e-45, 7e-46, 7.006492321624085e-46,
    3.4028234663852886e38, 3.4028235677973362e38, 3.4028235677973366e38, 1.1754942106924411e-38]) {
    out.push(fround(v));
  }
  out.push(show(String.fromCharCode()));
  out.push(show(String.fromCharCode(0xd83d, 0xde00, 0xd83d, 97, -1, 65536 + 98, 0.9)));
  out.push(fromCode(1n));
  out.push(fround(1n));
  out.push(show(Number.isSafeInteger(1n)));
  out.push(show(Object.is(1n, 1n)));
  for (const s of ['42', '  42', '\u00a0\ufeff42', '\u2028-17', '-0', '0x1F', '1e3', '12px', '', '-', 'z', '0.9',
    '\u0660', 'ff', ' \t\n\v\f\r 7']) {
    out.push(show(Number.parseInt(s)));
    for (const r of [10, 16, 2, 36, 0, 1, 37, -1, NaN, 16.9, 4294967312]) out.push(parse(s, r));
  }
  return out.join(',');
}
"#;

#[test]
fn j103_u6_b2_builtin_functions_answer_as_node() {
    grid_equal(B2);
}

#[test]
fn j103_u6_b2_twins_stay_refused() {
    refused(&[
        (
            &[(
                "t",
                "export function f(a: unknown): boolean {\n  return Object.is(a);\n}\n",
            )],
            "src/t.ts:2:10: unsupported argument count for Object.is: Object.is(a)",
        ),
        (
            &[(
                "t",
                "export function f(s: string): number {\n  return Number.parseFloat(s);\n}\n",
            )],
            "src/t.ts:2:10: unsupported builtin call Number.parseFloat: Number.parseFloat(s)",
        ),
        (
            &[(
                "t",
                "export function f(x: number): number {\n  return Math.log(x);\n}\n",
            )],
            "src/t.ts:2:10: unsupported builtin call Math.log: Math.log(x)",
        ),
        (
            &[(
                "t",
                "export function f(xs: number[]): unknown {\n  return Array.from(xs);\n}\n",
            )],
            "src/t.ts:2:10: unsupported builtin call Array.from: Array.from(xs)",
        ),
    ]);
}

// ------------------------------------------------------------------- B3: builtin methods

const B3: &str = r#"
export function main(): string {
  const out: string[] = [];
  const xs: unknown[] = [1, 2];
  out.push(show(xs.unshift('a', 'b')));
  out.push(show(xs.unshift()));
  out.push(show(xs));
  const m = new Map<string, number>();
  m.set('a', 1);
  m.set('b', 2);
  m.set('c', 3);
  let seen = '';
  for (const [k] of m) {
    seen += k;
    m.clear();
  }
  m.set('d', 4);
  out.push(`${seen}:${m.size}:${show(m.clear())}:${m.size}`);
  const set = new Set<string>(['x', 'y']);
  set.clear();
  out.push(String(set.size));
  for (const s of ['', 'X', 'aXbXy', 'XyXy', '\u{1F600}X\u{1F600}Xy', 'XXX']) {
    const found: string[] = [];
    for (const g of s.matchAll(/X(y)?/g)) found.push(`${g[0]}@${g.index}:${g[1] ?? '-'}`);
    out.push(found.join('|'));
    out.push([...s.matchAll(/|X/g)].map((g) => g.index).join('|'));
  }
  for (const [s, a, b] of [['abc', '', '-'], ['abc', 'b', 'x'], ['aaaa', 'aa', 'b'], ['a.b.c', '.', '_'],
    ['\u{1F600}\u{1F600}', '', '|'], ['\u{1F600}', '\ude00', 'x'], ['x\\y\\z', '\\', '/'], ['', '', 'q'],
    ['aé', 'é', 'e'], ['ab', 'b', '\ud83d'], ['a\ude00', 'a', '\ud83d']]) {
    out.push(show(s.replaceAll(a, b)));
  }
  for (const x of [0, -0, 1, -1, 1.5, 123.456, 1e21, 1e-7, 9.999999999999999e20, 5e-324, 2.2250738585072014e-308,
    1.7976931348623157e308, 6.02214076e23, 123e-20, 9007199254740993, NaN, Infinity, -Infinity, 0.1, -0.000123]) {
    out.push(show(x.toExponential()));
  }
  return out.join(',');
}
export function dollar(): string {
  return 'abc'.replaceAll('b', '$&');
}
export function regex_all(): string {
  return 'abc'.replaceAll(/b/g as unknown as string, 'x');
}
export function non_global(): number {
  return [...'abc'.matchAll(/b/)].length;
}
"#;

#[test]
fn j103_u6_b3_builtin_methods_answer_as_node() {
    let module = format!("{SHOW}{VALUES}{B3}");
    let (js, py) = run(&[("grid", &module)], "grid", &["dollar", "regex_all"]);
    same_main(&js, &py);
    assert!(
        py.contains(
            "dollar refused ts2py: .replaceAll() with a $ pattern in the replacement is outside the subset"
        ),
        "{py}"
    );
    assert!(
        py.contains("regex_all refused ts2py: .replaceAll() of a regex is outside the subset"),
        "{py}"
    );
}

#[test]
fn j103_u6_b3_twins_stay_refused() {
    refused(&[
        (
            &[(
                "t",
                "export function f(s: string): unknown {\n  const it = s.matchAll(/a/g);\n  return it;\n}\n",
            )],
            "src/t.ts:2:14: unsupported matchAll anywhere but as a for-of's iterable or an array spread: s.matchAll(/a/g)",
        ),
        (
            &[(
                "t",
                "export function f(x: number): string {\n  return x.toExponential(2);\n}\n",
            )],
            "src/t.ts:2:10: unsupported argument count for .toExponential: x.toExponential(2)",
        ),
        (
            &[(
                "t",
                "export function f(xs: number[]): unknown {\n  return xs.shift();\n}\n",
            )],
            "src/t.ts:2:10: unsupported builtin method .shift: xs.shift()",
        ),
        (
            &[(
                "t",
                "export function f(m: Map<string, number>): void {\n  m.clear(1);\n}\n",
            )],
            "src/t.ts:2:3: unsupported argument count for .clear: m.clear(1)",
        ),
    ]);
}

// ------------------------------------------------------------------- B4: bitwise operators

const B4: &str = r#"
const COUNTS: unknown[] = [0, 1, -1, 31, 32, 33, -1.5, NaN, 2147483648, 4294967295, -0, '2', null, undefined];
function big(v: bigint): string {
  const out: string[] = [];
  out.push(show(v & 0xfffffffffffffn));
  out.push(show((v >> 52n) & 0x7ffn));
  out.push(show(v | (1n << 52n)));
  out.push(show(v ^ 5n));
  out.push(show(~(v | 0n)));
  out.push(show(v << 3n));
  out.push(show(v >> 3n));
  out.push(show(v >> 100n));
  out.push(show(1n << 3n));
  try {
    out.push(show((v | 0n) & (1 as unknown as bigint)));
  } catch (e) {
    out.push(thrown(e));
  }
  try {
    out.push(show((v | 0n) >>> 1n));
  } catch (e) {
    out.push(thrown(e));
  }
  return out.join(' ');
}
export function main(): string {
  const out: string[] = [];
  for (const a of VALUES) {
    const x = a as number;
    out.push(show(~x));
    for (const b of COUNTS) {
      const y = b as number;
      out.push(`${show(x & y)} ${show(x | y)} ${show(x ^ y)} ${show(x >>> y)}`);
    }
  }
  out.push(String(4 | 32 | 256));
  out.push(String(0x7fffffff & 0x0f0f0f0f));
  out.push(String(((0xd83d - 0xd800) << 10) | (0xde00 - 0xdc00)));
  for (const v of [0n, 1n, 18446744073709551621n, 2047n, 9223372036854775808n]) out.push(big(v));
  return out.join(',');
}
const BOXED: unknown[] = [1n];
/// A BigInt the compiler cannot prove one: the number helper refuses it (JS throws its TypeError).
export function mixed(): unknown {
  const x = BOXED[0] as number;
  try {
    return x & 1;
  } catch (e) {
    return thrown(e);
  }
}
"#;

#[test]
fn j103_u6_b4_bitwise_operators_answer_as_node() {
    let module = format!("{SHOW}{VALUES}{B4}");
    let (js, py) = run(&[("grid", &module)], "grid", &["mixed"]);
    same_main(&js, &py);
    assert!(
        py.contains("mixed refused ts2py: & on a BigInt is outside the subset"),
        "{py}"
    );
    // A proven BigInt beside a number throws JS's own TypeError on both.
    assert!(
        js.contains("TypeError: Cannot mix BigInt and other types, use explicit conversions"),
        "{js}"
    );
}

#[test]
fn j103_u6_b4_twins_stay_refused() {
    refused(&[(
        &[(
            "t",
            "export function f(a: number): number {\n  let b = a;\n  b >>>= 1;\n  return b;\n}\n",
        )],
        "src/t.ts:3:3: unsupported compound assignment operator: b >>>= 1",
    )]);
}

// ------------------------------------------------------------------- B5: renamed imports

const B5_A: &str = r#"export function statusLine(): string {
  return 'a';
}
export const KEY = 'ka';
"#;
const B5_B: &str = r#"export function statusLine(): string {
  return 'b';
}
export class Box {
  v: number;
  constructor(v: number) {
    this.v = v;
  }
}
export class Fault extends Error {}
"#;
const B5_MAIN: &str = r#"import { statusLine as aLine, KEY as A_KEY } from './b5a.js';
import { statusLine as bLine, statusLine, Box as Crate, Fault as Oops } from './b5b.js';
import type { Box as BoxType } from './b5b.js';
export function main(): string {
  const c: BoxType = new Crate(3);
  let caught = '';
  try {
    throw new Oops('no');
  } catch (e) {
    caught = `${e instanceof Oops}:${(e as Error).message}`;
  }
  return `${aLine()}${bLine()}${statusLine()}${A_KEY}${c.v}${c instanceof Crate}:${caught}`;
}
"#;

#[test]
fn j103_u6_b5_a_renamed_import_answers_as_node() {
    let (js, py) = run(
        &[("b5a", B5_A), ("b5b", B5_B), ("b5main", B5_MAIN)],
        "b5main",
        &[],
    );
    same_main(&js, &py);
    assert_eq!(js.lines().next(), Some("abbka3true:true:no"), "{js}");
}

#[test]
fn j103_u6_b5_twins_stay_refused() {
    refused(&[
        (
            &[
                ("b5a", B5_A),
                ("t", "export { statusLine as line } from './b5a.js';\n"),
            ],
            "src/t.ts:1:10: unsupported renamed re-export: statusLine as line",
        ),
        (
            &[
                ("b5a", B5_A),
                (
                    "t",
                    "import { missing as gone } from './b5a.js';\nexport const x = gone;\n",
                ),
            ],
            "src/t.ts:1:10: unsupported import of missing from ./b5a.js, which that module does not export: missing as gone",
        ),
        (
            &[
                ("b5a", B5_A),
                (
                    "t",
                    "import { statusLine as fooBar } from './b5a.js';\nexport const foo_bar = 1;\nexport function g(): string {\n  return fooBar();\n}\n",
                ),
            ],
            "src/t.ts:2:14: unsupported name collision (fooBar and foo_bar both lower to foo_bar): foo_bar",
        ),
    ]);
}

// ------------------------------------------------------------------- B6: `/i` on an ASCII pattern

/// Every code point 0..0x2FFF alone, the BMP characters whose case maps reach ASCII (U+0130,
/// U+0131, U+017F, U+212A) inside words, and the astral planes' first characters, against
/// patterns that are ASCII throughout.
const B6: &str = r#"
const PATTERNS = [/^https?:\/\//i, /k/i, /s/i, /i/i, /[a-z]/i, /[^a-z]/i, /\w/i, /\W/i, /\s/i, /\S/i, /[Z-a]/i,
  /./i, /[\x41-\x5a]/i, /\u006b/i, /\bkelvin\b/i];
export function main(): string {
  const out: string[] = [];
  for (const re of PATTERNS) {
    let cp = 0;
    let hits = '';
    while (cp <= 0x2fff) {
      if (re.test(String.fromCharCode(cp))) hits += `${cp.toString(16)} `;
      cp += 1;
    }
    out.push(hits);
  }
  for (const s of ['HTTPS://x', 'hTtP://', 'http\u017f://', 'h\u0130ttp://', '\u212attp://', ' http://',
    '\u{10400}', 'KELVIN', '\u212aelvin', 'Ke\u0131vin']) {
    out.push(PATTERNS.slice(0, 14).map((re) => String(re.test(s))).join(''));
  }
  out.push('a KELVIN kelvin \u212aelvin'.replace(/\bkelvin\b/gi, '#'));
  return out.join('\n');
}
"#;

#[test]
fn j103_u6_b6_an_ascii_pattern_under_i_answers_as_node() {
    let module = format!("{SHOW}{VALUES}{B6}");
    let (js, py) = run(&[("grid", &module)], "grid", &[]);
    assert_eq!(js, py, "node:\n{js}\npython:\n{py}");
}

#[test]
fn j103_u6_b6_twins_stay_refused() {
    refused(&[
        (
            &[("t", "export const R = /\u{17f}/i;\n")],
            "src/t.ts:1:18: unsupported regex flag i on a pattern that is not all ASCII: /\u{17f}/i",
        ),
        (
            &[("t", "export const R = /\\u212a/i;\n")],
            "src/t.ts:1:18: unsupported regex flag i on a pattern that is not all ASCII: /\\u212a/i",
        ),
        (
            &[("t", "export const R = /[\\u0100-\\u017f]/i;\n")],
            "src/t.ts:1:18: unsupported regex flag i on a pattern that is not all ASCII: /[\\u0100-\\u017f]/i",
        ),
        (
            &[("t", "export const R = /\\xe9/i;\n")],
            "src/t.ts:1:18: unsupported regex flag i on a pattern that is not all ASCII: /\\xe9/i",
        ),
        (
            &[("t", "export const R = /a/m;\n")],
            "src/t.ts:1:18: unsupported regex flags other than g: /a/m",
        ),
        (
            &[("t", "export const R = /a/iu;\n")],
            "src/t.ts:1:18: unsupported regex flags other than g: /a/iu",
        ),
    ]);
}
