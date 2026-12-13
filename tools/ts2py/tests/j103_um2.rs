//! J103-UM2 (owner rulings 2026-12-12, mixed mode 1-6): the mixed sync/async mode, part 2: the
//! concurrent forms inside kept functions (SUBSET.md, *Kept async functions and boundaries*;
//! RULES.md, *J103-U*, UM2-1..UM2-6).
//!
//! In a kept function, a kept call that is not awaited at once is an EAGER task (`_js_start`: JS
//! runs an async function up to its first `await` at the call); `Promise.all` / `allSettled` /
//! `race`, `.then` / `.catch` / `.finally`, async arrows (a `const`, a handler, a combinator's
//! `.map` callback) and `for await` lower to the runtime's promise helpers, which take the
//! microtask turns Node takes. A kept function that runs work at once, or shares a task with one
//! that does (`Assume::concurrent`), awaits every operand for real (`_js_await`: one turn after it
//! settles). In an erased function every form stays refused, with a hint naming the row.
//!
//! `grid_answers_like_node` runs `tests/fixtures/async_concurrent/main.ts` on Node and the
//! generated Python, every scenario beside a ticker that logs one line per microtask turn, and
//! compares the whole log: the order of every effect turn by turn, values, errors (message and
//! `instanceof`), the members a rejected `Promise.all` leaves running. With `TS2PY_MYPYC` set the
//! same runs on a mypyc build. `checks.py` adds what Node has no counterpart for: no task, thread
//! or "never retrieved" report left behind, and an interruption mid-`Promise.all`.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const MAIN: &str = include_str!("fixtures/async_concurrent/main.ts");
const IO: &str = include_str!("fixtures/async_concurrent/io.ts");

const ADAPTERS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "wait"
py_name = "wait"
kind = "function"
promise = true
why = "test: the probe's kept adapter that settles after a real timer"
[[adapter]]
module = "src/io.ts"
name = "src"
py_name = "src"
kind = "function"
why = "test: the probe's async iterator (io.ts on Node, adapters.py's _Src on Python)"
[[async_kept]]
module = "src/io.ts"
name = "wait"
why = "test: an async def adapter"
"#;

/// The fixture's kept functions (every async function of `main.ts` but `run`).
const KEPT: [&str; 19] = [
    "leaf",
    "tick",
    "eager",
    "allOk",
    "allFails",
    "settled",
    "race",
    "chains",
    "arrows",
    "forAwaits",
    "iterables",
    "timed",
    "timers",
    "leftover",
    "hangs",
    "notIterable",
    "syncIterable",
    "scenario",
    "ticked",
];

/// The scenarios, each run beside a ticker of 60 turns and with none.
const SCENARIOS: [&str; 11] = [
    "eager",
    "allOk",
    "allFails",
    "settled",
    "race",
    "chains",
    "arrows",
    "forAwaits",
    "iterables",
    "notIterable",
    "timers",
];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_concurrent")
}

fn host_text(kept: &[&str], boundary: &[&str]) -> String {
    let mut text = ADAPTERS.to_string();
    for (table, names) in [("async_kept", kept), ("async_boundary", boundary)] {
        for name in names {
            text.push_str(&format!(
                "[[{table}]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
            ));
        }
    }
    text
}

fn options(kept: &[&str], boundary: &[&str]) -> ts2py::Options {
    let host = ts2py::host::Host::parse(&host_text(kept, boundary), &fixtures())
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(
    main: &str,
    kept: &[&str],
    boundary: &[&str],
) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    ts2py::compile_modules(&[("src/main.ts", main)], &options(kept, boundary))
}

fn refused(main: &str, kept: &[&str], boundary: &[&str]) -> Vec<String> {
    match compile(main, kept, boundary) {
        Ok(_) => panic!("compiled, not refused:\n{main}"),
        Err(lines) => lines,
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn stdout(out: std::process::Output, who: &str) -> String {
    assert!(
        out.status.success(),
        "{who} failed:\n{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into())
}

fn the_module() -> String {
    let modules = compile(MAIN, &KEPT, &["run"])
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    modules[0].code.clone()
}

/// The probe's package under `dir/pkg`: the runtime, the adapters and the compiled module.
fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options(&KEPT, &["run"]).host;
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    std::fs::write(
        package.join("_ts2py_adapters.py"),
        host.adapters_module("._ts2py_runtime").unwrap(),
    )
    .unwrap();
    std::fs::write(package.join("main.py"), the_module()).unwrap();
}

fn scenario_list() -> String {
    SCENARIOS
        .iter()
        .map(|s| format!("'{s}'"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// One line per scenario and ticker length: the answer, then the whole log.
fn py_driver() -> String {
    format!(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nfor turns in (60, 0):\n    for name in [{}]:\n        v = m.run(name, turns)\n        print(name, turns, '=>', v, '|', m.log_line())\n",
        scenario_list()
    )
}

fn node_driver() -> String {
    format!(
        "const m = await import(new URL('./main.ts', import.meta.url));\nfor (const turns of [60, 0]) {{\n  for (const name of [{}]) {{\n    const v = await m.run(name, turns);\n    console.log(name, turns, '=>', v, '|', m.logLine());\n  }}\n}}\n",
        scenario_list()
    )
}

fn run_python(dir: &Path, script: &str) -> (String, String) {
    let out = Command::new(python())
        .arg("-c")
        .arg(script)
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    (stdout(out, "python"), err)
}

fn run_node(dir: &Path) -> (String, String) {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        MAIN.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), IO).unwrap();
    std::fs::write(node_dir.join("run.mjs"), node_driver()).unwrap();
    let out = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    (stdout(out, "node"), err)
}

/// Every scenario's log, Node against Python, entry by entry; the grid's size in the message.
fn compare(py: &str, js: &str) {
    let entries: usize = js.lines().map(|l| l.split(',').count()).sum();
    assert_eq!(js.lines().count(), 2 * SCENARIOS.len(), "{js}");
    for (p, j) in py.lines().zip(js.lines()) {
        assert_eq!(
            p, j,
            "the generated Python differs from Node ({entries} entries)"
        );
    }
    assert_eq!(py, js);
}

#[test]
fn grid_answers_like_node() {
    let dir = scratch("j103-um2-grid");
    package(&dir);
    let (py, py_err) = run_python(&dir, &py_driver());
    let (js, js_err) = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    // `J103_UM2_OUT=<dir>` keeps both logs for a reader.
    if let Ok(out) = std::env::var("J103_UM2_OUT") {
        std::fs::write(Path::new(&out).join("grid.py.txt"), &py).unwrap();
        std::fs::write(Path::new(&out).join("grid.node.txt"), &js).unwrap();
    }
    // A rejection nobody observes: Node prints it, asyncio reports "never retrieved". None here.
    assert!(!py_err.contains("never retrieved"), "{py_err}");
    assert!(!js_err.contains("Unhandled"), "{js_err}");
    assert!(js.contains("allFails 60 => caught neg -3 true"), "{js}");
    compare(&py, &js);
}

fn run_checks(dir: &Path) -> String {
    let out = Command::new(python())
        .arg(fixtures().join("checks.py"))
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    stdout(out, "checks.py")
}

#[test]
fn checks_hold_on_python_alone() {
    let dir = scratch("j103-um2-checks");
    package(&dir);
    let got = run_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM2_OUT") {
        std::fs::write(Path::new(&out).join("checks.txt"), &got).unwrap();
    }
    assert_eq!(got, CHECKS);
}

/// What `checks.py` prints, on the pure and on the compiled build.
const CHECKS: &str = "loop path equal True 11
left behind ['MainThread'] []
leftover refused TypeError s-1,e-1,s2,left neg -1 true ['MainThread'] []
leftover in loop refused TypeError s-1,e-1,s2,left neg -1 true ['MainThread']
interrupt no loop ('KeyboardInterrupt', True, 's1,e1') ['MainThread']
interrupt in loop ('KeyboardInterrupt', True, 's1,e1') ['MainThread']
events ['cancelled a', 'cancelled a', 'cancelled b', 'cancelled b', 'hang a', 'hang a', 'hang b', 'hang b'] []
sync iterable TypeError ts2py: for await over str is outside the subset ['MainThread']
";

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version): the runtime and
/// the probe compiled, answering as Node and as the pure build.
#[test]
fn grid_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-um2-mypyc");
    package(&dir);
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/main.py"])
        .current_dir(&dir)
        .output()
        .expect("mypyc");
    assert!(
        build.status.success(),
        "mypyc failed:\n{}{}",
        String::from_utf8_lossy(&build.stdout),
        String::from_utf8_lossy(&build.stderr)
    );
    let (where_, _) = run_python(
        &dir,
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r, main as m\nprint(r.__file__.endswith('.py'), m.__file__.endswith('.py'))\n",
    );
    assert_eq!(where_, "False False\n", "the build is not the one imported");
    let (py, py_err) = run_python(&dir, &py_driver());
    let checks = run_checks(&dir);
    let (js, _) = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(!py_err.contains("never retrieved"), "{py_err}");
    compare(&py, &js);
    assert_eq!(checks, CHECKS);
}

/// The emitted forms: an eager task where a kept call is held, combined or chained; the
/// combinators, `.then` / `.catch` / `.finally`, an async arrow (`async def`, started through a
/// lambda where it is a handler or a `.map` callback), `for await`; every `await` a real one.
/// J103-UX (F3): a block holding a promise `const` now sits in a `try` that checks its live list
/// (`_js_live0`), so its lines are indented one level more and an observation reads `_js_seen`.
#[test]
fn concurrent_emission() {
    let code = the_module();
    for line in [
        "        p1 = _js_start(_leaf(1, 2))",
        "        all_ = (await _js_await(_js_promise_all_settled([_js_seen(_js_live0, p1), _js_seen(_js_live0, p2), _js_seen(_js_live0, p3)])))",
        "        (await _js_await(None))",
        "    (await _js_await(_js_start(_leaf(9, 8))))",
        "        held = _js_then(_js_start(_leaf(8, 2)), lambda x, *_: _js_add(x, 1), None)",
        "        async def twice(x, *_js_extra):",
        "        p = _js_start(twice(2))",
        "        all_ = (await _js_await(_js_promise_all(_js_m_map([3, 4], lambda *_js_a: _js_start(_js_fn10(*_js_a))))))",
        "        z = (await _js_await(_js_then(_js_start(_leaf(-6, 0)), None, lambda e, *_: \"caught \" + _why(e))))",
        "    a = (await _js_await(_js_promise_race([_js_start(_leaf(1, 2)), 5, _js_start(_leaf(-2, 0))])))",
        "    async with _JsForAwait([_js_start(_leaf(1, 2)), 7, _js_start(_leaf(2, 0))], None) as _js_l13:",
        "            v = await _js_l13.next()",
        "            if v is _JS_DONE:",
        "def run(name, turns):",
        "    return _js_run_sync(_ticked(name, turns))",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
}

/// The module every refusal case is appended to: `k` kept (it awaits the kept adapter), `g` an
/// erased async function that awaits, `h` one that does not.
const BASE: &str = "import { wait, src } from './io.js';\nasync function k(x: number): Promise<number> {\n  await wait('a', x);\n  return x;\n}\nasync function g(): Promise<number> {\n  await null;\n  return 1;\n}\nasync function h(): Promise<number> {\n  return 2;\n}\n";

/// Each case: a body after `BASE`, the kept rows beyond `k`, the boundary rows, and the line
/// it is refused with.
const REFUSALS: &[(&str, &[&str], &[&str], &str)] = &[
    (
        "export async function f(): Promise<number> {\n  const v = await Promise.all([g(), h()]);\n  return v[0];\n}",
        &[],
        &[],
        "src/main.ts:14:19: unsupported Promise (each async call is awaited where it is made); to run work at once, give f and the async functions it starts async_kept rows: Promise.all([g(), h()])",
    ),
    (
        "export async function f(): Promise<string> {\n  const v = await Promise.allSettled([g(), h()]);\n  return v[0].status;\n}",
        &[],
        &[],
        "src/main.ts:14:19: unsupported Promise (each async call is awaited where it is made); to run work at once, give f and the async functions it starts async_kept rows: Promise.allSettled([g(), h()])",
    ),
    (
        "export async function f(): Promise<number> {\n  return await Promise.race([g(), h()]);\n}",
        &[],
        &[],
        "src/main.ts:14:16: unsupported Promise (each async call is awaited where it is made); to run work at once, give f and the async functions it starts async_kept rows: Promise.race([g(), h()])",
    ),
    (
        "export async function f(): Promise<number> {\n  return await g().then((x) => x + 1);\n}",
        &[],
        &[],
        "src/main.ts:14:16: unsupported promise method .then (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: g().then((x) => x + 1)",
    ),
    (
        "export async function f(): Promise<number> {\n  return await g().catch(() => 0);\n}",
        &[],
        &[],
        "src/main.ts:14:16: unsupported promise method .catch (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: g().catch(() => 0)",
    ),
    (
        "export async function f(): Promise<number> {\n  return await g().finally(() => {});\n}",
        &[],
        &[],
        "src/main.ts:14:16: unsupported promise method .finally (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: g().finally(() => {})",
    ),
    (
        "export async function f(): Promise<number> {\n  const t = async (x: number): Promise<number> => x;\n  return await t(1);\n}",
        &[],
        &[],
        "src/main.ts:14:13: unsupported async arrow function (declare an async function instead); to run work at once, give f and the async functions it starts async_kept rows: async (x: number): Promise<number> => x",
    ),
    (
        "export async function f(): Promise<number> {\n  let n = 0;\n  for await (const v of [g(), h()]) {\n    n += v;\n  }\n  return n;\n}",
        &[],
        &[],
        "src/main.ts:15:3: unsupported for await; to run work at once, give f and the async functions it starts async_kept rows: for await (const v of [g(), h()]) { ...",
    ),
    (
        "export async function f(): Promise<number> {\n  let n = 0;\n  for await (const v of src(2, -1, () => 0)) {\n    n += v;\n  }\n  return n;\n}",
        &[],
        &[],
        "src/main.ts:15:3: unsupported for await; to run work at once, give f and the async functions it starts async_kept rows: for await (const v of src(2, -1, () => 0)) { ...",
    ),
    (
        "export async function f(): Promise<number> {\n  const p = g();\n  return await p;\n}",
        &[],
        &[],
        "src/main.ts:14:13: unsupported async call anywhere but as the operand of await: g()",
    ),
    (
        "async function r(): Promise<number> {\n  return await Promise.any([k(1), k(2)]);\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:14:16: unsupported Promise.any (AggregateError is not in the subset): Promise.any([k(1), k(2)])",
    ),
    (
        "async function r(): Promise<number> {\n  return await Promise.race([]);\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:14:16: unsupported Promise.race over anything but a non-empty array literal (an empty one never settles): Promise.race([])",
    ),
    (
        "async function r(xs: Promise<number>[]): Promise<number> {\n  await k(1);\n  return await Promise.race(xs);\n}\nexport async function run(): Promise<number> {\n  return await r([]);\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:16: unsupported Promise.race over anything but a non-empty array literal (an empty one never settles): Promise.race(xs)",
    ),
    (
        "async function r(xs: Promise<number>[]): Promise<number[]> {\n  await k(1);\n  return await Promise.all(xs);\n}\nexport async function run(): Promise<number> {\n  return (await r([]))[0];\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:16: unsupported Promise.all over anything but an array literal or the .map of one with an inline arrow: Promise.all(xs)",
    ),
    (
        "async function r(): Promise<number> {\n  return await k(1).then((x) => x, () => 0, 3);\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:14:16: unsupported promise method .then with 3 arguments: k(1).then((x) => x, () => 0, 3)",
    ),
    (
        "function plus(x: number): number {\n  return x + 1;\n}\nasync function r(): Promise<number> {\n  return await k(1).then(plus);\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:17:26: unsupported promise method .then handler that is not an inline arrow: plus",
    ),
    (
        "async function r(): Promise<number> {\n  Promise.all([k(1), k(2)]);\n  return 1;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:14:3: unsupported promise that is not awaited, combined, chained or held in a const (Node reports a rejection nobody observes, Python does not): Promise.all([k(1), k(2)])",
    ),
    (
        "async function r(): Promise<number> {\n  const p = k(1);\n  const q = [p];\n  await p;\n  return q.length;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:14: unsupported promise held in a const read anywhere but where it is awaited, combined or chained: p",
    ),
    (
        "async function r(): Promise<number> {\n  const p = k(1);\n  await k(2);\n  return await p;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:3: unsupported promise held in a const and not awaited, combined or chained in its own block before the function waits or leaves (an await, return, throw, break or continue, or its end): a rejection there would go unobserved: await k(2)",
    ),
    (
        "async function r(): Promise<number> {\n  const p = k(1);\n  if (p !== null) {\n    return 0;\n  }\n  return await p;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:16:5: unsupported promise held in a const and not awaited, combined or chained in its own block before the function waits or leaves (an await, return, throw, break or continue, or its end): a rejection there would go unobserved: return 0;",
    ),
    (
        "function call(f: () => Promise<number>): Promise<number> {\n  return f();\n}\nasync function r(): Promise<number> {\n  return await call(async () => 1);\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:17:21: unsupported async arrow function anywhere but a const, a promise handler or the .map callback of a combinator in a kept function: async () => 1",
    ),
    (
        "async function r(): Promise<number> {\n  const v = await Promise.all([k(1), k(2)]);\n  return v[0] + (await g());\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:18: unsupported await of an erased async call in a kept function that runs work at once (Python finishes it before any other task moves, Node interleaves its awaits: give it an async_kept row): await g()",
    ),
    (
        "async function r(c: boolean): Promise<number> {\n  const v = await Promise.all([k(1), k(2)]);\n  return c && (await k(3)) ? v[0] : 0;\n}\nexport async function run(): Promise<number> {\n  return await r(true);\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:16: unsupported await inside &&, || or ?? in a kept function that runs work at once (await it in its own statement): await k(3)",
    ),
    (
        "async function r(): Promise<number> {\n  let n = 0;\n  for await (let v of [k(1), k(2)]) {\n    n += v;\n  }\n  return n;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}",
        &["r"],
        &["run"],
        "src/main.ts:15:14: unsupported for await over anything but a const name: let v",
    ),
    (
        "async function r(xs: number[]): Promise<number> {\n  let n = 0;\n  await k(1);\n  for await (const v of xs) {\n    n += v;\n  }\n  return n;\n}\nexport async function run(): Promise<number> {\n  return await r([1]);\n}",
        &["r"],
        &["run"],
        "src/main.ts:16:25: unsupported for await over anything but an array literal or a call: xs",
    ),
    (
        "async function r(): Promise<void> {\n  await k(2);\n  const p = k(1);\n}\nexport async function run(): Promise<void> {\n  await r();\n}\n",
        &["r"],
        &["run"],
        "src/main.ts:15:9: unsupported promise held in a const and not awaited, combined or chained in its own block before the function waits or leaves (an await, return, throw, break or continue, or its end): a rejection there would go unobserved: p = k(1)",
    ),
];

fn refusal_lines(body: &str, kept: &[&str], boundary: &[&str]) -> Vec<String> {
    let mut rows = vec!["k"];
    rows.extend_from_slice(kept);
    refused(&format!("{BASE}{body}"), &rows, boundary)
}

#[test]
fn refused_forms_are_named() {
    if let Ok(cases) = std::env::var("J103_UM2_PROBE") {
        for body in cases.split("\n----\n") {
            let (rows, body) = body.split_once('\n').unwrap();
            let (kept, boundary) = rows.split_once('|').unwrap();
            let kept: Vec<&str> = kept.split_whitespace().collect();
            let boundary: Vec<&str> = boundary.split_whitespace().collect();
            let got = match compile(
                &format!("{BASE}{body}"),
                &[&["k"][..], &kept].concat(),
                &boundary,
            ) {
                Ok(_) => vec!["COMPILED".to_string()],
                Err(lines) => lines,
            };
            println!("CASE {rows}\n{body}\n=> {}\n", got.join("\n=> "));
        }
        return;
    }
    for (body, kept, boundary, want) in REFUSALS {
        let lines = refusal_lines(body, kept, boundary);
        assert!(
            lines.iter().any(|l| l == want),
            "for\n{body}\nwant {want}\ngot:\n{}",
            lines.join("\n")
        );
    }
}

/// What the refusals leave open: `for await` in a kept function, and the `await` of an erased
/// async function that never waits (it runs to its end at the call on both runtimes).
#[test]
fn accepted_twins_compile() {
    for body in [
        "async function r(): Promise<number> {\n  let n = 0;\n  for await (const v of [k(1), k(2)]) {\n    n += v;\n  }\n  return n;\n}\nexport async function run(): Promise<number> {\n  return await r();\n}\n",
        "async function r(): Promise<number> {\n  const v = await Promise.all([k(1), k(2)]);\n  return v[0] + (await h());\n}\nexport async function run(): Promise<number> {\n  return await r();\n}\n",
    ] {
        if let Err(lines) = compile(&format!("{BASE}{body}"), &["k", "r"], &["run"]) {
            panic!("refused:\n{body}\n{}", lines.join("\n"));
        }
    }
}

/// `J103_UM2_PACKAGE=<dir>` writes the probe's package there (for a reader, or a hand build).
#[test]
fn dump_module() {
    if std::env::var("J103_UM2_DUMP").is_ok() {
        println!("{}", the_module());
    }
    if let Ok(dir) = std::env::var("J103_UM2_PACKAGE") {
        package(Path::new(&dir));
    }
}
