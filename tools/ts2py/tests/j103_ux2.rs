//! J103-UX2 (job U leftovers, row (e)): `toString(radix)` past 2**53 and of fractions (V8's digit
//! algorithm), `match` / `replace` with a `g` regex after an empty match, ToNumber of a BigInt,
//! `Array.from`, typed adapter function rows, and the BigInt operators `x ^ -1n` / a shift past
//! 2**20 bits (RULES.md, *J103-UX2*). Row (d): the one-frame construction of a `[[python_args]]`
//! error, pinned against the general steps it replaces. Row (c): `Object.hasOwn(x, 'k')` and
//! `re.test(s)` answered inline for a plain object and an ASCII string.
//!
//! Each row is pinned as J103-U6's are: the form compiles and answers what Node answers over a
//! value grid (`TS2PY_PYTHON` against Node on the same sources), and the nearest form that must
//! still be refused is refused with its sentence.
use std::path::PathBuf;
use std::process::Command;

fn options() -> ts2py::Options {
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-ux2-{name}-{}", std::process::id()));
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

// ------------------------------------------------------------------- e1: toString(radix)

/// Every radix 2..36 over integers past 2**53, fractions (tiny, denormal, carries such as
/// `0.5`/`255.99999999999997`), the largest double and their negations: V8's
/// `DoubleToRadixCString` digit for digit.
const E1: &str = r#"
const NUMS: number[] = [0, -0, 1, 35, 36, 9007199254740991, 9007199254740992, 9007199254740994, 1152921504606847232, 1e21, 1e22,
  1.7976931348623157e308, 8.98846567431158e307, 1e300, 0.5, 0.1, 1 / 3, 123.456, 1e-7, 5e-324, 2.2250738585072014e-308,
  0.999999, 1e15 + 0.3, 4503599627370495.5, 2.5, 255.99999999999997, 3.141592653589793, 1e-300, 3e-310, 0.7,
  123456789.98765433, 9.5, 0.9999999999999999, NaN, Infinity];
function radix(n: number, r: number): string {
  try {
    return show(n.toString(r));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  for (let r = 2; r <= 36; r += 1) {
    for (const n of NUMS) {
      out.push(radix(n, r));
      out.push(radix(-n, r));
    }
  }
  for (const r of [1, 37, 0, 2.9, NaN]) out.push(radix(1.5, r));
  return out.join(',');
}
"#;

#[test]
fn j103_ux2_e1_radix_answers_as_node() {
    grid_equal(E1);
}

// ------------------------------------------------------------------- e2: match / replace with g

/// An empty match moves `lastIndex` one unit on, where Python's `finditer` / `sub` would try a
/// longer match at the same position (`'a'.match(/|a/g)` is `["", ""]`).
const E2: &str = r#"
const TEXTS = ['', 'a', 'aa', 'ba', 'baac', 'abab', 'xax', 'bab', 'a\nb', 'bbb', '\u{1F600}a', 'a\u{1F600}', 'aaxaa'];
export function main(): string {
  const out: string[] = [];
  for (const s of TEXTS) {
    out.push(show(s.match(/|a/g)), show(s.match(/a*/g)), show(s.match(/b?/g)), show(s.match(/(?=a)|a/g)));
    out.push(show(s.match(/\b/g)), show(s.match(/$|x/g)), show(s.match(/a/g)));
    out.push(show(s.replace(/|a/g, 'X')), show(s.replace(/a*/g, '-')), show(s.replace(/b?/g, '.')));
    out.push(show(s.replace(/(?=a)|a/g, '_')), show(s.replace(/\b/g, '|')), show(s.replace(/a/g, 'A')));
  }
  return out.join(',');
}
"#;

#[test]
fn j103_ux2_e2_global_match_after_an_empty_match_answers_as_node() {
    grid_equal(E2);
}

// ------------------------------------------------------------------- e3: ToNumber of a BigInt

/// Every builtin that takes ToNumber / ToIntegerOrInfinity of an argument throws JS's TypeError on
/// a BigInt (it raised AttributeError, or Python's TypeError from `int()`); `slice` also takes
/// `null` and a string as their numbers.
const E3: &str = r#"
const ARGS: unknown[] = [0n, 1n, -5n, 1180591620717411303424n, -3.5, 2, '7', ' 2 ', 'x', undefined, null, true, NaN];
function op(k: number, v: unknown): unknown {
  if (k === 0) return Math.abs(v as number);
  if (k === 1) return Math.floor(v as number);
  if (k === 2) return 'abc'.charCodeAt(v as number);
  if (k === 3) return 'abcdef'.slice(v as number);
  if (k === 4) return 'abcdef'.slice(1, v as number);
  if (k === 5) return [1, 2, 3].slice(v as number);
  if (k === 6) return 'ab'.padStart(v as number, '*');
  if (k === 7) return (1.25).toFixed(v as number);
  if (k === 8) return (v as number) < 1;
  return 1 < (v as number);
}
function tryIt(k: number, v: unknown): string {
  try {
    return show(op(k, v));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  for (const v of ARGS) {
    for (let k = 0; k < 10; k += 1) out.push(tryIt(k, v));
  }
  return out.join(',');
}
"#;

#[test]
fn j103_ux2_e3_to_number_of_a_bigint_answers_as_node() {
    grid_equal(E3);
}

// ------------------------------------------------------------------- e6: x ^ -1n, the shift limit

/// The negation of a proven BigInt is one, so `x ^ -1n` takes the BigInt helper; a left shift is
/// exact up to V8's `kMaxLengthBits` (2**30) and throws V8's RangeError past it.
const E6: &str = r#"
const BIGS: bigint[] = [0n, 1n, -1n, 5n, -6n, 255n, -256n, 2147483648n, 18446744073709551616n,
  -1267650600228229401496703205383n];
const COUNTS: bigint[] = [0n, 1n, 63n, 64n, 1000n, 1048576n, 1048577n, -1n, -64n, -1048577n];
function shifted(x: bigint, c: bigint, k: number): unknown {
  const n = c | 0n;
  if (k === 0) return ((x << n) >> n) === x;
  if (k === 1) return (x >> n) % 1000n;
  if (k === 2) return (x << n) > 0n;
  return (x >> n) > 0n;
}
function tryIt(x: bigint, c: bigint, k: number): string {
  try {
    return show(shifted(x | 0n, c, k));
  } catch (e) {
    return thrown(e);
  }
}
function mixed(): string {
  try {
    return show((5n | 0n) ^ (-1 as unknown as bigint));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const out: string[] = [];
  for (const a of BIGS) {
    const x = a | 0n;
    out.push(show(x ^ -1n), show(x & -256n), show(-16n | x), show(~-x), show(-x));
    for (const c of COUNTS) out.push(tryIt(x, c, 0), tryIt(x, c, 1));
  }
  out.push(tryIt(1n, 1073741824n, 2), tryIt(3n, 1073741823n, 2), tryIt(1n, -2147483648n, 3));
  out.push(tryIt(1n, 18446744073709551616n, 2), tryIt(5n, 18446744073709551616n, 3), tryIt(0n, 1099511627776n, 2));
  out.push(mixed());
  return out.join(',');
}
export function huge(): boolean {
  const n = 1073741823n | 0n;
  return (1n << n) >> n === 1n;
}
"#;

#[test]
fn j103_ux2_e6_bigint_negation_and_shift_limit_answer_as_node() {
    let module = format!("{SHOW}{E6}");
    let (js, py) = run(&[("grid", &module)], "grid", &["huge"]);
    same_main(&js, &py);
    assert!(js.contains("huge answered boolean"), "{js}");
    assert!(py.contains("huge answered True"), "{py}");
}

/// The twins: an operand that is NOT proven a BigInt (a parameter typed `bigint`) keeps the number
/// helper, which refuses a BigInt at run time; `++` of a BigInt stays refused.
const E6_TWIN: &str = r#"
export function main(): string {
  return 'twins';
}
export function param_xor(): bigint {
  return xor(5n, 3n);
}
function xor(a: bigint, b: bigint): bigint {
  return a ^ b;
}
export function param_shl(): bigint {
  return shl(5n, 3n);
}
function shl(a: bigint, n: bigint): bigint {
  return a << n;
}
"#;

#[test]
fn j103_ux2_e6_twins_stay_refused() {
    let (js, py) = run(&[("grid", E6_TWIN)], "grid", &["param_xor", "param_shl"]);
    same_main(&js, &py);
    assert!(
        py.contains("param_xor refused ts2py: ^ on a BigInt is outside the subset"),
        "{py}"
    );
    assert!(
        py.contains("param_shl refused ts2py: << on a BigInt is outside the subset"),
        "{py}"
    );
}

// ------------------------------------------------------------------- e4: Array.from (audit B2e)

/// `Array.from` over an array, a string (by code point, an astral character one element), a
/// `Set`, a `Map`, an array-like plain object (a fractional, negative, string or missing
/// `length`; index keys present or not), a number and a boolean; with and without a mapFn
/// taking `(value, index)`; `null` / `undefined` throw JS's TypeError; a length past 2**32 - 1
/// throws V8's RangeError.
const E4: &str = r#"
function from(k: number, v: unknown): unknown {
  if (k === 0) return Array.from(v as ArrayLike<unknown>);
  if (k === 1) return Array.from(v as ArrayLike<unknown>, (x, i) => `${String(x)}@${i}`);
  return Array.from(v as ArrayLike<unknown>, (_, i) => i * 2);
}
function tryIt(k: number, v: unknown): string {
  try {
    return show(from(k, v));
  } catch (e) {
    return thrown(e);
  }
}
export function main(): string {
  const items: unknown[] = [[], [1, 'a', null], 'abc', 'a\u{1F600}b', '', new Set(['x', 'y']),
    new Map<string, number>([['k', 1], ['j', 2]]), { length: 3 }, JSON.parse('{"length":2.7,"0":"x","1":"y"}'),
    { length: -1 }, JSON.parse('{"length":"2","1":"b"}'), {}, JSON.parse('{"0":"z"}'), 5, true, null, undefined,
    { length: 4294967296 }];
  const out: string[] = [];
  for (const v of items) {
    for (let k = 0; k < 3; k += 1) out.push(tryIt(k, v));
  }
  const growing = [1, 2];
  out.push(show(Array.from(growing, (x) => (growing.length < 5 ? growing.push(9) : x))));
  out.push(show(Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join('')));
  const n = 4;
  out.push(show(Array.from({ length: n }, (_, i) => i)));
  return out.join(',');
}
"#;

#[test]
fn j103_ux2_e4_array_from_answers_as_node() {
    let module = format!("{SHOW}{E4}");
    let (js, py) = run(&[("grid", &module)], "grid", &[]);
    same_main(&js, &py);
}

#[test]
fn j103_ux2_e4_twins_stay_refused() {
    refused(&[
        (
            &[(
                "t",
                "export function f(): Uint8Array {\n  return Uint8Array.from([1, 2], (x) => x * 2);\n}\n",
            )],
            "src/t.ts:2:10: unsupported builtin call Uint8Array.from: Uint8Array.from([1, 2], (x) => x * 2)",
        ),
        (
            &[(
                "t",
                "export function f(): number[] {\n  return Array.from([1], (x) => x, null);\n}\n",
            )],
            "src/t.ts:2:10: unsupported argument count for Array.from: Array.from([1], (x) => x, null)",
        ),
        // J103-UX3 (M3): a mapFn that is no function was refused when called (the runtime's
        // "Array.from with a mapFn that is not a function"); mapFn is now a callback as `.map`'s
        // is, so a value there is refused at compile time.
        (
            &[(
                "t",
                "export function f(): number[] {\n  return Array.from([1], 5 as unknown as () => number);\n}\n",
            )],
            "src/t.ts:2:26: unsupported callback that is not an inline arrow function: 5",
        ),
    ]);
}

// ------------------------------------------------------------------- e5: typed adapter function rows

const SEAM: &str = r#"export function parseArgs(argv: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const a of argv) {
    const at = a.indexOf('=');
    if (at < 0) out[a] = true;
    else out[a.slice(0, at)] = a.slice(at + 1);
  }
  return out;
}
export function originStat(path: string): { present: boolean | null; reason: string } {
  if (path === '') return { present: null, reason: 'empty' };
  return { present: path.startsWith('/'), reason: '' };
}
export function untyped(x: string) {
  return { store: x };
}
export function lying(): Record<string, unknown> {
  return new Map<string, unknown>() as unknown as Record<string, unknown>;
}
"#;

const SEAM_PY: &str = r#"def parse_args(argv):
    out = {}
    for a in argv:
        if "=" in a:
            k, _, v = a.partition("=")
            out[k] = v
        else:
            out[a] = True
    return out


def origin_stat(path):
    if path == "":
        return {"present": None, "reason": "empty"}
    return {"present": path.startswith("/"), "reason": ""}


def untyped(x):
    return {"store": x}


class _Lying:
    def store(self):
        return 1


def lying():
    return _Lying()
"#;

/// A class of the call that declares `store`, `update`, `names` and `present` as methods, so a
/// read of those names is held to the receiver's declared type (J103-U5).
const CLASH: &str = "export class Clash {\n  store(): number {\n    return 1;\n  }\n  update(): number {\n    return 2;\n  }\n  names(): string {\n    return 'n';\n  }\n  present(): boolean {\n    return true;\n  }\n}\n";

fn seam_host(dir: &std::path::Path, seam_path: &str) -> ts2py::Options {
    std::fs::write(dir.join("adapters.py"), SEAM_PY).unwrap();
    let mut rows = String::from("adapter_source = \"adapters.py\"\n");
    for (name, py) in [
        ("parseArgs", "parse_args"),
        ("originStat", "origin_stat"),
        ("untyped", "untyped"),
        ("lying", "lying"),
    ] {
        rows.push_str(&format!(
            "[[adapter]]\nmodule = \"{seam_path}\"\nname = \"{name}\"\npy_name = \"{py}\"\nkind = \"function\"\nwhy = \"test: a function adapter\"\n"
        ));
    }
    let host = ts2py::host::Host::parse(&rows, dir).expect("the test host parses");
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: std::sync::Arc::new(host),
        ..ts2py::Options::default()
    }
}

/// Compile `user` (`src/main.ts`, beside `src/clash.ts`) against the seam's adapter rows; when it
/// compiles, print `main()` and each probe on Node (the seam's TypeScript) and in Python (the
/// adapters).
fn seam_case(user: &str, probes: &[&str]) -> Result<(String, String), Vec<String>> {
    static RUNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let id = RUNS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let dir = scratch(&format!("seam-{id}"));
    let src = dir.join("src");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("seam.ts"), SEAM).unwrap();
    let seam_path = src.join("seam.ts").to_string_lossy().to_string();
    let options = seam_host(&dir, &seam_path);
    let clash = src.join("clash.ts").to_string_lossy().to_string();
    let main = src.join("main.ts").to_string_lossy().to_string();
    let compiled =
        ts2py::compile_modules(&[(clash.as_str(), CLASH), (main.as_str(), user)], &options);
    let compiled = match compiled {
        Ok(c) => c,
        Err(lines) => {
            std::fs::remove_dir_all(&dir).unwrap();
            return Err(lines);
        }
    };
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = &options.host;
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
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nprint(m.main())\nfor p in [{probe_list}]:\n    try:\n        print(p, 'answered', getattr(m, p)())\n    except TypeError as e:\n        print(p, 'refused', e)\n"
    );
    let python = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .arg("-c")
        .arg(driver)
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    for (name, text) in [("main", user), ("clash", CLASH), ("seam", SEAM)] {
        let text = text
            .replace("'./seam.js'", "'./seam.ts'")
            .replace("'./clash.js'", "'./clash.ts'");
        std::fs::write(src.join(format!("{name}.ts")), text).unwrap();
    }
    std::fs::write(
        src.join("run.mjs"),
        format!(
            "const m = await import(new URL('./main.ts', import.meta.url));\nconsole.log(m.main());\nfor (const p of [{probe_list}]) {{ try {{ console.log(p, 'answered', typeof m[p]()); }} catch (e) {{ console.log(p, 'threw', e.message); }} }}\n"
        ),
    )
    .unwrap();
    let node = Command::new("node")
        .arg(src.join("run.mjs"))
        .current_dir(&src)
        .output()
        .expect("Node is required to check JS semantics");
    let out = (stdout(node, "node"), stdout(python, "python"));
    std::fs::remove_dir_all(&dir).unwrap();
    Ok(out)
}

const E5_USER: &str = r#"import { Clash } from './clash.js';
import { originStat, parseArgs } from './seam.js';
export function main(): string {
  const values = parseArgs(['store=a', 'update', 'names=x,y', '=e']);
  const out: string[] = [String(values['store']), String(values['update']), String(values['names'])];
  out.push(String(values['other']), String(values['']), String(new Clash().store()));
  for (const p of ['', '/x', 'y']) {
    out.push(String(originStat(p).present), originStat(p).reason);
    const st = originStat(p);
    out.push(String(st.present !== false));
  }
  return out.join('|');
}
"#;

#[test]
fn j103_ux2_e5_an_adapter_answer_carries_its_declared_type() {
    let (js, py) = seam_case(E5_USER, &[]).unwrap_or_else(|l| panic!("refused:\n{}", l.join("\n")));
    same_main(&js, &py);
    assert!(
        js.starts_with("a|true|x,y|undefined|e|1|null|empty|true|true||true"),
        "{js}"
    );
}

/// The twins: an adapter function with no declared return type, a cast, and a type the row's
/// module does not declare stay refused at compile time; an adapter whose Python answers an
/// object with the method is refused at run time (`_js_get`'s net), where Node reads `undefined`
/// from a `Map` (a cast lies there).
#[test]
fn j103_ux2_e5_twins_stay_refused() {
    let untyped = "import { Clash } from './clash.js';\nimport { untyped } from './seam.js';\nexport function main(): string {\n  return String(untyped('a').store) + String(new Clash().store());\n}\n";
    let lines = seam_case(untyped, &[]).expect_err("an untyped adapter answer stays refused");
    assert!(
        lines.iter().any(|l| l.ends_with(
            "unsupported method .store read as a value (a method may only be called directly): untyped('a').store"
        )),
        "{lines:?}"
    );
    let cast = "import { Clash } from './clash.js';\nimport { parseArgs } from './seam.js';\nexport function main(): string {\n  return String((parseArgs([]) as unknown as Clash).store) + String(new Clash().store());\n}\n";
    let lines = seam_case(cast, &[]).expect_err("a cast stays refused");
    assert!(
        lines
            .iter()
            .any(|l| l.contains("unsupported method .store read as a value")),
        "{lines:?}"
    );
    let lying = "import { Clash } from './clash.js';\nimport { lying } from './seam.js';\nexport function main(): string {\n  return String(new Clash().store());\n}\nexport function read(): string {\n  return String(lying()['store']);\n}\n";
    let (js, py) =
        seam_case(lying, &["read"]).unwrap_or_else(|l| panic!("refused:\n{}", l.join("\n")));
    same_main(&js, &py);
    assert!(js.contains("read answered string"), "{js}");
    assert!(py.contains("read refused ts2py:"), "{py}");
}

// ------------------------------------------------------------------- row d: [[python_args]] construction

const D_TS: &str = "export class AppError extends Error {\n  constructor(message: string) {\n    super(message);\n    this.name = new.target.name;\n  }\n}\n\nexport class NotFound extends AppError {}\n\nexport class Spare extends AppError {}\n\nexport class Lit extends Error {\n  constructor(message: string) {\n    super(message);\n    this.name = 'LitName';\n  }\n}\n\nexport class Echo extends Error {\n  constructor(m: string) {\n    super(m);\n    this.name = 'Echo:' + m;\n  }\n}\n\nexport function face(e: Error): string {\n  return e.name + '|' + e.message + '|' + String(e);\n}\n";

const D_ROWS: &str = "[[python_args]]\nmodule = \"t.ts\"\nname = \"AppError\"\nwhy = \"Python is the reference.\"\n[[python_args]]\nmodule = \"t.ts\"\nname = \"Lit\"\nwhy = \"Python is the reference.\"\n[[python_args]]\nmodule = \"t.ts\"\nname = \"Echo\"\nwhy = \"Python is the reference.\"\n";

/// The fast path a constructor whose body only writes `new.target.name` / a string takes.
const D_FAST: &str = "    def __init__(self, *_js_args):\n        _js_d = self.__dict__\n        _js_t = type(self)\n        _js_n = _JS_PY_ARGS_NAMES.get(_js_t)\n        if _js_n is None:\n            _js_n = _js_py_args_plain(_js_t, (\"message\", \"name\",))\n        if _js_n is not None and not _js_d and self.args == _js_args:\n            if _js_args:\n                _js_m = _js_args[0]\n                if type(_js_m) is not str:\n                    _js_m = _js_py_args_message(_js_m)\n                if _js_m is not None:\n                    _js_d[\"message\"] = _js_m\n            _js_d[\"name\"] = VALUE\n            return\n        _JsPyArgsError.__init__(self, *_js_args)\n";

/// Builds every shape on two modules: the generated one (`fast`), and the same text with each
/// one-frame path cut out (`slow`: the general steps alone, the lowering before J103-UX2), and
/// prints one line a (shape, arguments) for each. The two outputs must be the same text.
const D_DRIVER: &str = r#"
import copy, re, sys, types
text = open(sys.argv[1] + "/pa.py").read()
slow_text, cut = re.subn(r"        _js_d = self\.__dict__\n(?:.*\n)*?            return\n", "", text)
assert cut == 2, cut
def load(name, source):
    mod = types.ModuleType(name)
    sys.modules[name] = mod
    exec(compile(source, name + ".py", "exec"), mod.__dict__)
    return mod
class Odd:
    def __repr__(self):
        return "<odd>"
    def __str__(self):
        return "odd!"
def shapes(m):
    A, N, L = m.AppError, m.NotFound, m.Lit
    class Hand(A): pass
    class HandN(N): pass
    class HandL(L): pass
    class Deep(Hand): pass
    class NameAttr(A): name = "own"
    class MsgAttr(A): message = "own"
    class DeepAttr(NameAttr): pass
    class NameProp(A):
        @property
        def name(self): return "prop"
    class MsgProp(A):
        @property
        def message(self): return "prop"
    class MsgPropSet(A):
        @property
        def message(self): return self.__dict__.get("_m", "unset")
        @message.setter
        def message(self, v): self.__dict__["_m"] = v
    class Slot(A): __slots__ = ("name",)
    class Mix(A, ValueError): pass
    class Spoof(A):
        _js_name = "Spoofed"
        name = "class-name"
    class Before(A):
        def __init__(self, *a):
            self.name = "before"
            super().__init__(*a)
    class MsgBefore(A):
        def __init__(self, *a):
            self.message = "before"
            super().__init__(*a)
    class After(A):
        def __init__(self, *a):
            super().__init__(*a)
            self.name = "after"
    class Other(A):
        def __init__(self, *a):
            super().__init__("other", *a)
    class NoArgs(A):
        def __init__(self, *a):
            super().__init__()
    class Extra(A):
        def __init__(self, *a):
            self.extra = 1
            super().__init__(*a)
    class Late(A): pass
    class LateMsg(HandN): pass
    out = [(c.__name__, c) for c in (A, N, L, Hand, HandN, HandL, Deep, NameAttr, MsgAttr, DeepAttr,
           NameProp, MsgProp, MsgPropSet, Slot, Mix, Spoof, Before, MsgBefore, After, Other, NoArgs, Extra)]
    def again(cls):
        def make(*a):
            e = cls(*a)
            e.__init__("again", "x")
            return e
        return make
    def renew(cls):
        def make(*a):
            e = cls.__new__(cls, "from-new")
            e.__init__(*a)
            return e
        return make
    def late(cls, key):
        def make(*a):
            first = cls(*a)
            setattr(cls, key, "late")
            try:
                return cls(*a), first
            finally:
                delattr(cls, key)
        return make
    for c in (A, N, Hand):
        out.append(("again " + c.__name__, again(c)))
        out.append(("renew " + c.__name__, renew(c)))
    out.append(("late name", late(Late, "name")))
    out.append(("late message", late(LateMsg, "message")))
    out.append(("late name on a compiled class", late(m.Spare, "name")))
    return out
ARGS = [("boom",), (), (None,), (5,), (2.5,), (True,), ("a", "b"), ("",), ("café",), ([1, "x"],), (Odd(),), ("m", None, 3)]
def one(m, e):
    U = m._JS_UNDEFINED
    def js(v):
        return "undefined" if v is U else repr(v)
    c = copy.copy(e)
    return " ; ".join([type(e).__name__, repr(e.args), repr(str(e)), repr(e), repr(list(vars(e).items())),
        repr(getattr(e, "name", "-")), repr(getattr(e, "message", "-")), js(m._js_get(e, "name")),
        js(m._js_get(e, "message")), m.face(e), repr(list(vars(c).items())), repr(c.args)])
def run(m):
    lines = []
    for label, make in shapes(m):
        for args in ARGS:
            try:
                made = make(*args)
                made = made if isinstance(made, tuple) else (made,)
                lines.append(label + " " + repr(args) + " => " + " || ".join(one(m, e) for e in made))
            except Exception as x:
                lines.append(label + " " + repr(args) + " => RAISE " + type(x).__name__ + ": " + str(x))
    return lines
fast, slow = run(load("pa_fast", text)), run(load("pa_slow", slow_text))
differ = [(a, b) for a, b in zip(fast, slow) if a != b]
for a, b in differ[:5]:
    print("DIFFER fast " + a + "\n       slow " + b)
print("lines", len(fast), len(slow), "differ", len(differ))
for wanted in ["AppError ('boom',) => ", "Hand (None,) => ", "NameAttr ('boom',) => ", "late name ('boom',) => "]:
    print([line for line in fast if line.startswith(wanted)][0])
"#;

/// Row (d): a `[[python_args]]` constructor whose body only writes `new.target.name` or a string
/// takes one frame for a plain construction; every shape answers what the general steps answer
/// (the same module with the path cut out): 31 shapes x 12 argument tuples.
#[test]
fn j103_ux2_d_python_args_one_frame_construction_equals_the_general_steps() {
    let host = ts2py::host::Host::parse(D_ROWS, std::path::Path::new(".")).unwrap();
    let options = ts2py::Options {
        host: std::sync::Arc::new(host),
        ..ts2py::Options::default()
    };
    let module = ts2py::compile(D_TS, "t.ts", &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    assert!(
        module.contains(&format!(
            "class AppError(_JsPyArgsError):\n    _js_name: _ClassVar[str] = \"AppError\"\n    _js_own: _ClassVar[frozenset[str]] = frozenset()\n    _js_own_methods: _ClassVar[frozenset[str]] = frozenset()\n\n{}        _js_init_own(self, \"name\", _js_new_target_name(self))\n",
            D_FAST.replace("VALUE", "_js_n")
        )),
        "{module}"
    );
    assert!(
        module.contains(&format!(
            "{}        _js_init_own(self, \"name\", \"LitName\")\n",
            D_FAST.replace("VALUE", "\"LitName\"")
        )),
        "{module}"
    );
    // The twin: a body that computes its value keeps the general steps alone.
    assert!(
        module.contains(
            "    def __init__(self, *_js_args):\n        _JsPyArgsError.__init__(self, *_js_args)\n        m = _js_args[0] if len(_js_args) > 0 else _JS_UNDEFINED\n        _js_init_own(self, \"name\", "
        ),
        "{module}"
    );
    assert_eq!(
        module.matches("_js_d = self.__dict__").count(),
        2,
        "{module}"
    );
    let dir = scratch("d");
    std::fs::write(dir.join("pa.py"), &module).unwrap();
    let run = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .args(["-I", "-c", D_DRIVER])
        .arg(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    std::fs::remove_dir_all(&dir).unwrap();
    let out = stdout(run, "python");
    assert!(out.contains("lines 372 372 differ 0"), "{out}");
    for expected in [
        "AppError ('boom',) => AppError ; ('boom',) ; 'boom' ; AppError('boom') ; [('message', 'boom'), ('name', 'AppError')] ; 'AppError' ; 'boom' ; 'AppError' ; 'boom' ; AppError|boom|AppError: boom ; [('message', 'boom'), ('name', 'AppError')] ; ('boom',)",
        "Hand (None,) => Hand ; (None,) ; 'None' ; Hand(None) ; [('message', 'null'), ('name', 'Hand')] ; 'Hand' ; 'null' ; 'Hand' ; 'null' ; Hand|null|Hand: null ; [('message', 'null'), ('name', 'Hand')] ; (None,)",
        "NameAttr ('boom',) => NameAttr ; ('boom',) ; 'boom' ; NameAttr('boom') ; [('message', 'boom')] ; 'own' ; 'boom' ; 'own' ; 'boom' ; own|boom|own: boom ; [('message', 'boom')] ; ('boom',)",
        // Built while the class held `name = "late"` (no own `name` written), read after it was
        // deleted again (so the name is `Error`'s); the instance built before it has its own.
        "late name ('boom',) => Late ; ('boom',) ; 'boom' ; Late('boom') ; [('message', 'boom')] ; 'Error' ;",
    ] {
        assert!(out.contains(expected), "missing {expected:?} in\n{out}");
    }
}

// ------------------------------------------------------------------- c: inline first answers

/// `Object.hasOwn(x, 'k')` over every kind of receiver (a name, an element read, a call) and
/// `re.test(s)` over ASCII, BMP and astral strings.
const C: &str = r#"
const OBJECTS: unknown[] = [{ a: 1 }, {}, { length: 2 }, { b: 'z' }, { a: null }, { toString: 1 }, { a: undefined },
  [7], [], [1, 2, 3], 'ab', '', 'a', 5, -0, NaN, true, false, 10n, null, undefined];
const TEXTS: string[] = ['', 'a', 'ab', '\n', 'é', '\u{1F600}', 'a\u{1F600}', '\uD83D', '\uDE00x', 'x'.repeat(40) + '\u{1F600}'];
const ONE = /^.$/;
const HIGH = /\uD83D/;
const TWO = /^..$/;
function pick(v: unknown): unknown {
  return v;
}
function owns(x: unknown, pair: unknown[]): string {
  const out: string[] = [];
  try {
    out.push(String(Object.hasOwn(x as object, 'a')));
    out.push(String(Object.hasOwn(x as object, 'length')));
    out.push(String(Object.hasOwn(x as object, '0')));
    out.push(String(Object.hasOwn(x as object, 'toString')));
    out.push(String(Object.hasOwn(x as object, '__proto__')));
    out.push(String(Object.hasOwn(pair[0] as object, 'a')));
    out.push(String(Object.hasOwn(pick(x) as object, 'a')));
    const k: string = 'a';
    out.push(String(Object.hasOwn(x as object, k)));
  } catch (e) {
    out.push(thrown(e));
  }
  return out.join(',');
}
function tests(s: unknown): string {
  if (typeof s !== 'string') return 'not a string';
  return [ONE.test(s), HIGH.test(s), TWO.test(s), ONE.test(s + ''), /a/.test(s)].join(',');
}
export function main(): string {
  const out: string[] = [];
  OBJECTS.forEach((x, i) => out.push(`#${i} => ${owns(x, [x])}`));
  for (const s of TEXTS) out.push(`${JSON.stringify(s)} => ${tests(s)}`);
  return out.join(' ; ');
}
"#;

#[test]
fn j103_ux2_c_has_own_and_regex_test_inline_answer_as_node() {
    let module = format!("{SHOW}{C}");
    let (js, py) = run(&[("c", &module)], "c", &[]);
    same_main(&js, &py);
    assert_eq!(js.matches(" => ").count(), 31, "{js}");
    // Every answer is on the line: an own key, a missing one, the nullish receivers' TypeError.
    assert!(
        js.contains("#0 => true,false,false,false,false,true,true,true ;"),
        "{js}"
    );
    assert!(
        js.contains("#19 => throw TypeError: Cannot convert undefined or null to object ;"),
        "{js}"
    );
    assert!(
        js.contains("\"\u{1F600}\" => false,true,true,false,false"),
        "{js}"
    );
    // The lowering: the inline form for a name with a literal key, and for a
    // regex test of a proven `str` that is a name.
    let code = ts2py::compile(&module, "src/c.ts", &options()).unwrap();
    for inline in [
        "(\"a\" in x if type(x) is dict else _js_object_has_own(x, \"a\"))",
        "(\"__proto__\" in x if type(x) is dict else _js_object_has_own(x, \"__proto__\"))",
        "_ONE.search((s if s.isascii() else _js_code_units(s))) is not None",
        "_HIGH.search((s if s.isascii() else _js_code_units(s))) is not None",
    ] {
        assert!(code.contains(inline), "{inline}\n{code}");
    }
    assert_eq!(
        code.matches(" if type(x) is dict else ").count(),
        5,
        "{code}"
    );
    assert_eq!(
        code.matches(".isascii() else _js_code_units(").count(),
        4,
        "{code}"
    );
    // The twins: a receiver that is a call or an element read, a key that is not a literal and a
    // regex test of an expression keep the helper call.
    for general in [
        "_js_object_has_own(_pick(x), \"a\")",
        "_js_object_has_own(_js_list_at(pair, 0), \"a\")",
        "_js_object_has_own(x, k)",
        "_ONE.search(_js_code_units(",
    ] {
        assert!(code.contains(general), "{general}\n{code}");
    }
}
