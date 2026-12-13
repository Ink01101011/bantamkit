//! J103-UX3: the fixes for the second review of job U (J103-UR2's findings).
//!
//! B1 (blocker): J103-UX made the loop a kept body runs on run JS jobs first by replacing three
//! of its methods, and did so to a HOST's loop at the first kept step on it, for good: unrelated
//! host work starved or hung behind any ready callback. Now only the loop `_js_run_sync` makes is
//! changed (nothing else runs on it). A host's loop is never touched; on it the kept step that
//! waited on the host resumes only once no kept JS job is ready (`_JsHostLoop`), which is what
//! Node's "every microtask before the next macrotask" means for the kept code.
//!
//! `host_loop_answers_as_node` serves each handler of `fixtures/host_loop/main.ts` on a host loop
//! (Node, then the generated Python, one process each) and compares the logs line by line;
//! `host_loop_is_left_alone` runs `fixtures/host_loop/checks.py`: the host's own work while kept
//! work runs and after it, the loop object's attributes, a cancelled step, the state's lifetime.
//! With `TS2PY_MYPYC` set the same runs on a mypyc build.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const HOST_MAIN: &str = include_str!("fixtures/host_loop/main.ts");
const HOST_IO: &str = include_str!("fixtures/host_loop/io.ts");
const HOST_CHECKS: &str = include_str!("fixtures/host_loop/checks.py");

const HOST_ADAPTERS: [(&str, &str, bool); 7] = [
    ("onRequest", "on_request", false),
    ("wait", "wait", true),
    ("waitFail", "wait_fail", true),
    ("pause", "pause", true),
    ("readOne", "read_one", true),
    ("fromThread", "from_thread", true),
    ("makeHost", "make_host", false),
];

const HOST_KEPT: [&str; 17] = [
    "spin",
    "timedLeaf",
    "racer",
    "direct",
    "timedLog",
    "twoTimers",
    "same",
    "failLeaf",
    "failing",
    "readLeaf",
    "threadLeaf",
    "ioRacer",
    "ticker",
    "stepper",
    "waiter",
    "getter",
    "nested",
];

fn host_rows() -> String {
    let mut text = "adapter_source = \"adapters.py\"\n".to_string();
    for (name, py_name, promise) in HOST_ADAPTERS {
        text.push_str(&format!(
            "[[adapter]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\npy_name = \"{py_name}\"\nkind = \"function\"\n{}why = \"test: the host\"\n",
            if promise { "promise = true\n" } else { "" }
        ));
        if promise {
            text.push_str(&format!(
                "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\nwhy = \"test: an async def adapter\"\n"
            ));
        }
    }
    text.push_str("[[async_callback]]\nmodule = \"src/io.ts\"\nname = \"onRequest\"\nparam = 2\nwhy = \"test: the host awaits the handler on its own loop\"\n");
    for name in HOST_KEPT.iter().chain(["turns"].iter()) {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    text
}

fn host_options() -> ts2py::Options {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/host_loop");
    let host = ts2py::host::Host::parse(&host_rows(), &dir)
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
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

fn host_package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = host_options();
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        options.host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    std::fs::write(
        package.join("_ts2py_adapters.py"),
        options.host.adapters_module("._ts2py_runtime").unwrap(),
    )
    .unwrap();
    let modules = ts2py::compile_modules(&[("src/main.ts", HOST_MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("main.py"), &modules[0].code).unwrap();
}

fn mypyc_build(dir: &Path, mypyc: &str) {
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(mypyc)
        .args(["pkg/_ts2py_runtime.py", "pkg/main.py"])
        .current_dir(dir)
        .output()
        .expect("mypyc");
    assert!(
        build.status.success(),
        "mypyc failed:\n{}{}",
        String::from_utf8_lossy(&build.stdout),
        String::from_utf8_lossy(&build.stderr)
    );
    let where_ = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r, main as m\nprint(r.__file__.endswith('.py'), m.__file__.endswith('.py'))\n")
        .arg(dir)
        .current_dir(dir)
        .output()
        .unwrap();
    assert_eq!(
        stdout(where_, "python"),
        "False False\n",
        "the build is not the one imported"
    );
}

const SCENARIOS: [&str; 8] = [
    "race",
    "direct",
    "twoTimers",
    "same",
    "failing",
    "io",
    "turns",
    "nested",
];

/// What Node logs, one process per scenario. `twoTimers` and `same`: the spin's `spun` falls at a
/// turn that depends on nothing timed, before both timers.
const HOST_NODE: &str = r#"host request race, spun, woke, host answer race: race 8999994
host request direct, spun, host answer direct: direct 8999994
host request twoTimers, spun, woke a, after a, then a, woke b, after b, then b, host answer twoTimers: twoTimers a,b,59997
host request same, spun, a p, b p, host answer same: same a,b,59997
host request failing, spun, caught host failed, host answer failing: failing caught host failed
host request io, spun, read, spun, thread, host answer io: io 8999994 8999994
host request turns, t0, t1, p0, t2, t3, p1, t4, t5, p2, t6, t7, host answer turns: turns ticked,stepped
host request nested, t0, t0, t0, t1, t1, t2, t3, got w, t4, t5, t6, t7, host answer nested: nested w,ticked
"#;

fn host_python(dir: &Path) -> (String, String) {
    let mut out = String::new();
    let mut err = String::new();
    for name in SCENARIOS {
        let run = Command::new(python())
            .arg("-c")
            .arg("import asyncio, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m, _ts2py_adapters as a\nasync def main():\n    loop = asyncio.get_running_loop()\n    before = sorted(vars(loop))\n    h = a.make_host(m.note)\n    m.build_server(h)\n    await a.serve(h, sys.argv[2])\n    assert sorted(vars(loop)) == before, sorted(set(vars(loop)) ^ set(before))\nasyncio.run(main())\nprint(m.log_line())\n")
            .arg(dir)
            .arg(name)
            .current_dir(dir)
            .output()
            .unwrap();
        err.push_str(&String::from_utf8_lossy(&run.stderr));
        out.push_str(&stdout(run, "python"));
    }
    (out, err)
}

fn host_node(dir: &Path) -> String {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        HOST_MAIN.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), HOST_IO).unwrap();
    std::fs::write(
        node_dir.join("run.mjs"),
        "const m = await import(new URL('./main.ts', import.meta.url));\nconst io = await import(new URL('./io.ts', import.meta.url));\nconst h = io.makeHost((s) => m.note(s));\nm.buildServer(h);\nawait io.serve(h, process.argv[2]);\nconsole.log(m.logLine());\n",
    )
    .unwrap();
    let mut out = String::new();
    for name in SCENARIOS {
        out.push_str(&stdout(
            Command::new("node")
                .arg(node_dir.join("run.mjs"))
                .arg(name)
                .current_dir(&node_dir)
                .output()
                .expect("Node is required to check JS semantics"),
            "node",
        ));
    }
    out
}

fn host_check(dir: &Path) {
    let (py, err) = host_python(dir);
    let js = host_node(dir);
    assert_eq!(js, HOST_NODE, "Node's answer moved");
    assert_eq!(py, js);
    assert!(!err.contains("never retrieved"), "{err}");
    assert!(!err.contains("never awaited"), "{err}");
}

#[test]
fn host_loop_answers_as_node() {
    let dir = scratch("j103-ux3-b1");
    host_package(&dir);
    host_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn host_loop_answers_as_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-b1-mypyc");
    host_package(&dir);
    mypyc_build(&dir, &mypyc);
    host_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// `checks.py`'s lines.
const HOST_CHECK_LINES: &str = r#"before timer: True
before reader: True
before thread: True
before executor: True
before deadline: True
before signals: 3
before context: 1
during timer: True (kept work still running: True)
during reader: True (kept work still running: True)
during thread: True (kept work still running: True)
during executor: True (kept work still running: True)
during deadline: True (kept work still running: True)
during signals: 3 (kept work still running: True)
during context: 1 (kept work still running: True)
kept work still running after the host's: True
kept: host request race, spun, woke, host answer race: race 8999994
after timer: True
after reader: True
after thread: True
after executor: True
after deadline: True
after signals: 3
after context: 1
loop attributes: [] []
cancelled in queue: queued 2, cancelled True, next second, left 0 0 0
state at rest: 0 0 0
states left: 0
foreign loop: ts2py: a kept body on an event loop that is not asyncio's own (a BaseEventLoop) is outside the subset (the turns its tasks take are not known to be asyncio's, so JS job order is not known to hold on it)
"#;

fn host_checks(dir: &Path) {
    std::fs::write(dir.join("checks.py"), HOST_CHECKS).unwrap();
    let out = Command::new(python())
        .arg("checks.py")
        .arg(dir)
        .current_dir(dir)
        .output()
        .unwrap();
    assert_eq!(stdout(out, "python"), HOST_CHECK_LINES);
}

#[test]
fn host_loop_is_left_alone() {
    let dir = scratch("j103-ux3-b1-checks");
    host_package(&dir);
    host_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn host_loop_is_left_alone_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-b1-checks-mypyc");
    host_package(&dir);
    mypyc_build(&dir, &mypyc);
    host_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

// ---- M2 ----
// A boundary that awaits a Promise-callable it also hands to a kept chain: the caller's
// `async def` answered a coroutine the erased `await` passed on as the value (`'1a! diff'`, a
// coroutine object returned, "never awaited"). In a host file that keeps functions, an erased
// `await` of a call through a value now crosses in a boundary (`_js_cross`) and refuses anywhere
// else (`_js_erased`).

const CROSS_MAIN: &str = r#"import { pause } from './io.js';
type Sampler = (x: string) => Promise<string>;
async function kept(f: Sampler): Promise<string> {
  const r = await pause(1);
  return `${r}` + (await f('a'));
}
export async function ask(send: Sampler): Promise<string> {
  const r = await kept(send);
  const b = await send('b');
  return b === 'b!' ? r + ' same' : r + ' diff';
}
export async function ask2(send: Sampler): Promise<string> {
  const r = await kept(send);
  if (r === '') {
    return r;
  }
  return await send('b');
}
export async function lost(send: Sampler): Promise<string> {
  const b = await send('b');
  return b === 'b!' ? 'same' : 'diff';
}
"#;

const CROSS_ROWS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "pause"
py_name = "pause"
kind = "function"
promise = true
why = "test: the host"
[[async_kept]]
module = "src/io.ts"
name = "pause"
why = "test: an async def adapter"
[[async_kept]]
module = "src/main.ts"
name = "kept"
why = "test"
[[async_boundary]]
module = "src/main.ts"
name = "ask"
why = "test"
[[async_boundary]]
module = "src/main.ts"
name = "ask2"
why = "test"
"#;

const CROSS_NODE: &str = "ask => 1a! same\nask2 => b!\nlost => same\n";

/// The caller hands an `async def`, then a plain `def` (the erased protocol).
const CROSS_PYTHON: &str = "ask async def => 1a! same\nask2 async def => b!\nlost async def THROW TypeError: ts2py: awaiting what an async def answers in a function no host row keeps is outside the subset (an erased function cannot wait: name it in an [[async_kept]] row, or its caller in an [[async_boundary]] row)\nask plain def => 1a! same\nask2 plain def => b!\nlost plain def => same\n";

fn cross_options(rows: &str) -> ts2py::Options {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/host_loop");
    let host = ts2py::host::Host::parse(rows, &dir)
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn cross_package(dir: &Path) -> String {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = cross_options(CROSS_ROWS);
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        options.host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    std::fs::write(
        package.join("_ts2py_adapters.py"),
        options.host.adapters_module("._ts2py_runtime").unwrap(),
    )
    .unwrap();
    let modules = ts2py::compile_modules(&[("src/main.ts", CROSS_MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("main.py"), &modules[0].code).unwrap();
    modules[0].code.clone()
}

fn cross_check(dir: &Path) {
    let run = Command::new(python())
        .args(["-W", "always", "-c"])
        .arg("import asyncio, gc, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nasync def smp(x):\n    await asyncio.sleep(0)\n    return f'{x}!'\ndef plain(x):\n    return f'{x}!'\nfor label, f in (('async def', smp), ('plain def', plain)):\n    for n in ('ask', 'ask2', 'lost'):\n        try:\n            print(n, label, '=>', getattr(m, n)(f))\n        except TypeError as e:\n            print(n, label, 'THROW TypeError:', e)\ngc.collect()\n")
        .arg(dir)
        .current_dir(dir)
        .output()
        .unwrap();
    let err = String::from_utf8_lossy(&run.stderr).to_string();
    assert_eq!(stdout(run, "python"), CROSS_PYTHON);
    assert!(!err.contains("never awaited"), "{err}");
}

#[test]
fn boundary_awaits_the_callable_it_hands_on() {
    let dir = scratch("j103-ux3-m2");
    let code = cross_package(&dir);
    assert!(code.contains("    b = _js_cross(send(\"b\"))\n"), "{code}");
    assert!(
        code.contains("    return _js_cross(send(\"b\"))\n"),
        "{code}"
    );
    assert!(code.contains("    b = _js_erased(send(\"b\"))\n"), "{code}");
    cross_check(&dir);
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        CROSS_MAIN.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), HOST_IO).unwrap();
    std::fs::write(
        node_dir.join("run.mjs"),
        "const m = await import(new URL('./main.ts', import.meta.url));\nconst s = async (x) => { await null; return `${x}!`; };\nfor (const n of ['ask', 'ask2', 'lost']) console.log(n + ' => ' + (await m[n](s)));\nprocess.exit(0);\n",
    )
    .unwrap();
    let js = stdout(
        Command::new("node")
            .arg(node_dir.join("run.mjs"))
            .current_dir(&node_dir)
            .output()
            .expect("Node is required to check JS semantics"),
        "node",
    );
    assert_eq!(js, CROSS_NODE);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn boundary_awaits_the_callable_it_hands_on_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-m2-mypyc");
    cross_package(&dir);
    mypyc_build(&dir, &mypyc);
    cross_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A host file that keeps nothing emits the erased `await` as before: no guard, no cost.
#[test]
fn erased_await_is_unguarded_where_nothing_is_kept() {
    let options = cross_options("");
    let modules = ts2py::compile_modules(
        &[(
            "src/main.ts",
            "type Sampler = (x: string) => Promise<string>;\nexport async function lost(send: Sampler): Promise<string> {\n  const b = await send('b');\n  return b;\n}\n",
        )],
        &options,
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    assert!(
        modules[0].code.contains("    b = send(\"b\")\n"),
        "{}",
        modules[0].code
    );
}
// ---- end M2 ----

// ---- M3 ----
// `Array.from(items, mapFn)` called `mapFn(value, index)` whatever it declared: a module function
// of one parameter raised Python's TypeError. mapFn is now a callback as `.map`'s is.

const FROM_MAIN: &str = include_str!("fixtures/array_from/main.ts");
/// What Node answers (`node` on the fixture, checked by the test).
const FROM_NODE: &str = include_str!("fixtures/array_from/node.out");
const FROM_CASES: &str = "[['viaFrom',[['a','b']]],['viaMap',[['a','b']]],['guarded',[['a','b']]],['f2',[['a','b']]],['f0',[['a','b']]],['f3',[['a','b']]],['fd',[['a','b']]],['a1',[['a','b']]],['a2',[['a','b']]],['a0',[['a','b']]],['ab',[['a','b']]],['st',['hé😀']],['se',[['a','b','a']]],['mp',[['a','b']]],['al',[3]]]";

fn from_package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = cross_options("");
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        options.host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    let modules = ts2py::compile_modules(&[("src/main.ts", FROM_MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("main.py"), &modules[0].code).unwrap();
}

fn from_check(dir: &Path) {
    let run = Command::new(python())
        .arg("-c")
        .arg(format!("import json, re, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nfor js, args in {FROM_CASES}:\n    py = re.sub('[A-Z]', lambda c: '_' + c.group().lower(), js)\n    print(js, '=>', json.dumps(getattr(m, py)(*args), ensure_ascii=False, separators=(',', ':')))\n"))
        .arg(dir)
        .current_dir(dir)
        .output()
        .unwrap();
    assert_eq!(stdout(run, "python"), FROM_NODE);
}

#[test]
fn array_from_calls_its_map_fn_as_js_does() {
    let dir = scratch("j103-ux3-m3");
    from_package(&dir);
    from_check(&dir);
    std::fs::write(dir.join("main.ts"), FROM_MAIN).unwrap();
    std::fs::write(
        dir.join("run.mjs"),
        format!("const m = await import(new URL('./main.ts', import.meta.url));\nfor (const [n, a] of {FROM_CASES}) console.log(n + ' => ' + JSON.stringify(m[n](...a)));\n"),
    )
    .unwrap();
    let js = stdout(
        Command::new("node")
            .arg(dir.join("run.mjs"))
            .current_dir(&dir)
            .output()
            .expect("Node is required to check JS semantics"),
        "node",
    );
    assert_eq!(js, FROM_NODE, "Node's answer moved");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn array_from_calls_its_map_fn_as_js_does_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-m3-mypyc");
    from_package(&dir);
    mypyc_build(&dir, &mypyc);
    from_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The refused twin: a mapFn the compiler cannot see the parameters of (a value).
#[test]
fn array_from_refuses_a_map_fn_that_is_a_value() {
    let lines = ts2py::compile_modules(
        &[(
            "src/main.ts",
            "export function f(x: string[], g: (v: string) => string): string[] {\n  return Array.from(x, g);\n}\n",
        )],
        &cross_options(""),
    )
    .map(|_| ())
    .unwrap_err();
    assert_eq!(
        lines,
        ["src/main.ts:2:24: unsupported callback that is not an inline arrow function: g"]
    );
}
// ---- end M3 ----

// ---- M4 ----
// J103-UX refused every kept call that left a task running and every throw that left a promise
// `const` pending. Two of those programs Node accepts: the timeout idiom (the race's loser is a
// host timer nothing waits on) and a pending promise that later fulfils. Both answer as Node
// again; what can differ stays refused, each with a sentence that is true of it.

const LEFT_MAIN: &str = include_str!("fixtures/left_running/main.ts");

const LEFT_KEPT: [&str; 15] = [
    "leaf", "slow", "kA", "kB", "kB2", "kG", "kG2", "kH", "kC", "kC2", "kD2", "kE", "kF", "kI",
    "kJ",
];
const LEFT_BOUNDARY: [&str; 10] = ["oA", "oB", "oG", "oH", "oC", "oD", "oE", "oF", "oI", "oJ"];

/// (function, arguments, Python name).
const LEFT_CASES: [(&str, &str, &str); 11] = [
    ("raceTimeout", "", "race_timeout"),
    ("allTimer", "", "all_timer"),
    ("pendingFulfils", "", "pending_fulfils"),
    ("pendingRejects", "", "pending_rejects"),
    ("pendingLeft", "", "pending_left"),
    ("raceKept", "", "race_kept"),
    ("raceThen", "", "race_then"),
    ("raceLeaf", "", "race_leaf"),
    ("thenHeld", "true", "then_held"),
    ("thenHeld", "false", "then_held"),
    ("settled", "", "settled"),
];

/// Node, one process per case, 80 ms left for what the call left running.
const LEFT_NODE: &str = r#"raceTimeout() => "1 | s1,e1" | exit 0
allTimer() => "caught neg -1 | s-1,e-1" | exit 0
pendingFulfils() => "caught sync | s5,s6,e5,e6" | exit 0
pendingRejects() => "caught sync | s-5,s6,e-5,e6" | exit 1
pendingLeft() => "caught sync | s5,e5" | exit 0
raceKept() => "1 | s1,e1" | exit 0
raceThen() => "1 | s1,e1" | exit 0
raceLeaf() => "1 | s1,s2,e1" | exit 0
thenHeld(true) => "caught sync | s-7,e-7,s11,e11" | exit 1
thenHeld(false) => "caught neg -7 | s-7,e-7,s11,e11" | exit 0
settled() => "rejected,fulfilled | s-1,e-1,woke h" | exit 0
"#;

const LEFT_RUNNING: &str = "THROW TypeError: ts2py: a kept call that leaves work running when its boundary answers is outside the subset (Node runs that work on after the caller resumes; a synchronous caller cannot)";
const LEFT_REJECTED: &str = "THROW TypeError: ts2py: a throw that leaves a promise held in a const rejected with nobody observing it is outside the subset (Node reports a rejection nobody observes and exits)";

/// Python: Node's line, or the refusal: a rejection Node exits on (`pendingRejects`,
/// `thenHeld(true)`), generated code that would run after the caller resumed (`pendingLeft`: Node
/// logs `e5` before the caller reads the log; `raceKept`, `raceThen`, `raceLeaf`: Node logs after it).
fn left_python() -> String {
    let mut out = String::new();
    for (line, (name, args, _)) in LEFT_NODE.lines().zip(LEFT_CASES) {
        let refusal = match (name, args) {
            ("pendingRejects", _) | ("thenHeld", "true") => Some(LEFT_REJECTED),
            ("pendingLeft" | "raceKept" | "raceThen" | "raceLeaf", _) => Some(LEFT_RUNNING),
            _ => None,
        };
        match refusal {
            Some(r) => out.push_str(&format!("{name}({args}) {r}\n")),
            None => out.push_str(&format!("{}\n", line.rsplit_once(" | exit ").unwrap().0)),
        }
    }
    out
}

fn left_package(dir: &Path) {
    let mut rows = "adapter_source = \"adapters.py\"\n[[adapter]]\nmodule = \"src/io.ts\"\nname = \"wait\"\npy_name = \"wait\"\nkind = \"function\"\npromise = true\nwhy = \"test: the host\"\n[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"wait\"\nwhy = \"test: an async def adapter\"\n".to_string();
    for name in LEFT_KEPT {
        rows.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    for name in LEFT_BOUNDARY {
        rows.push_str(&format!(
            "[[async_boundary]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = cross_options(&rows);
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        options.host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    std::fs::write(
        package.join("_ts2py_adapters.py"),
        options.host.adapters_module("._ts2py_runtime").unwrap(),
    )
    .unwrap();
    let modules = ts2py::compile_modules(&[("src/main.ts", LEFT_MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("main.py"), &modules[0].code).unwrap();
}

fn left_check(dir: &Path) {
    let mut out = String::new();
    let mut err = String::new();
    for (name, args, py) in LEFT_CASES {
        let py_args = args.replace("true", "True").replace("false", "False");
        let run = Command::new(python())
            .args(["-W", "always", "-c"])
            .arg(format!("import gc, json, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\ntry:\n    print('{name}({args}) => ' + json.dumps(m.{py}({py_args})))\nexcept TypeError as e:\n    print('{name}({args}) THROW TypeError: ' + str(e))\ngc.collect()\n"))
            .arg(dir)
            .current_dir(dir)
            .output()
            .unwrap();
        err.push_str(&String::from_utf8_lossy(&run.stderr));
        out.push_str(&stdout(run, "python"));
    }
    assert_eq!(out, left_python());
    assert!(!err.contains("never retrieved"), "{err}");
    assert!(!err.contains("never awaited"), "{err}");
}

#[test]
fn left_running_answers_as_node_or_refuses_truly() {
    let dir = scratch("j103-ux3-m4");
    left_package(&dir);
    left_check(&dir);
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        LEFT_MAIN.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), HOST_IO).unwrap();
    let mut js = String::new();
    for (name, args, _) in LEFT_CASES {
        std::fs::write(
            node_dir.join("run.mjs"),
            format!("const m = await import(new URL('./main.ts', import.meta.url));\nconsole.log('{name}({args}) => ' + JSON.stringify(await m.{name}({args})));\nawait new Promise((r) => setTimeout(r, 80));\n"),
        )
        .unwrap();
        let run = Command::new("node")
            .arg(node_dir.join("run.mjs"))
            .current_dir(&node_dir)
            .output()
            .expect("Node is required to check JS semantics");
        js.push_str(&format!(
            "{} | exit {}\n",
            String::from_utf8_lossy(&run.stdout).trim_end(),
            run.status.code().unwrap_or(-1)
        ));
    }
    assert_eq!(js, LEFT_NODE, "Node's answer moved");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn left_running_answers_as_node_or_refuses_truly_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-m4-mypyc");
    left_package(&dir);
    mypyc_build(&dir, &mypyc);
    left_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}
// ---- end M4 ----

// ---- M5 ----
// A repeated group whose iteration can match the empty string: JS gives such an iteration up
// (RepeatMatcher's empty check) and tries the group's next way to match; Python's `re` keeps it
// and stops (`'abcd'.replace(/(a*|b)+/, '<>')`: Node `<>cd`, Python `<>bcd`). And JS clears the
// captures inside a repeated group at each iteration; `re` keeps them. Both shapes are refused at
// compile time, in a literal and in a `new RegExp` template alike.

const RE_EMPTY: &str = "regex group under a quantifier that can match the empty string before something longer (JS gives up an iteration that matched nothing and tries the group's next alternative; Python's re keeps it and stops)";
const RE_EMPTY_CAPTURE: &str = "regex capture group in a repeat that can match the empty string (JS gives up an iteration that matched nothing, so the group keeps what it captured before; Python's re records the empty match)";
const RE_CAPTURE: &str = "regex capture group inside a repeated group (JS clears it at each iteration; Python's re keeps what an earlier iteration captured)";

/// The shapes that stay accepted: the two engines agree on them (checked on Node below).
const RE_ACCEPTED: [&str; 12] = [
    r"(?:a?)*b",
    r"(?:a*)?b",
    r"(a*){2}",
    r"(a)+",
    r"(a|b)*c",
    r"(?:ab|a)*",
    r"(?:x(a)?)?",
    r"((a)b){1}",
    r"(?:^|,)a",
    r"([a-z]+)(?:\.([a-z]+))?",
    r"(?:[a-z]+\.)*([a-z]+)",
    // The one product literal a repeat of which can be empty (`memory/factfile.ts`).
    r"^(?: *(?:#[^\n]*)?(?:\n|$))*",
];

const RE_SUBJECTS: &str = "['', 'a', 'aa', 'b', 'ab', 'aab', 'abc', 'xa', 'x', ',a', 'ab.cd', 'a.b.c', ' # x\\n\\n y', '\\n', 'abcd', 'bc']";

#[test]
fn regex_empty_iterations_and_repeated_captures_are_refused() {
    let refused = |pattern: &str, why: &str| {
        let source = format!(
            "export function f(s: string): string {{\n  return s.replace(/{pattern}/, '<>');\n}}\n"
        );
        let lines = ts2py::compile_modules(&[("src/t.ts", &source)], &cross_options(""))
            .map(|_| ())
            .unwrap_err();
        assert_eq!(
            lines,
            [format!("src/t.ts:2:20: unsupported {why}: /{pattern}/")],
            "{pattern}"
        );
    };
    for pattern in [
        "(a*|b)+",
        "(a*)?",
        "(a*)+",
        "(a|b*)*c",
        "((?:a*|b))+",
        "(a?){0,2}",
        "(a*?)+",
    ] {
        refused(pattern, RE_EMPTY_CAPTURE);
    }
    for pattern in [
        "(?:a*|b)+",
        "(?:a*|b)*",
        "(?:a*|b){2,3}",
        r"(?:\s*|,)+",
        "(?:^|,)*x",
        "(?:a??)*",
        "(?:(?:a*|b))*",
        "(?:(?=a)|b)+",
    ] {
        refused(pattern, RE_EMPTY);
    }
    for pattern in [
        "(?:(a)|b)+",
        "(?:x(a)?)+",
        "((a)|b)*",
        "((a)b){2}",
        "(?:(a)b){1,}",
    ] {
        refused(pattern, RE_CAPTURE);
    }
    // `new RegExp` takes a template checked by the same grammar; a `${n}` count is exact.
    let template = |pattern: &str| {
        let source = format!(
            "export function f(s: string, n: number): boolean {{\n  return new RegExp(`{pattern}`).test(s);\n}}\n"
        );
        ts2py::compile_modules(&[("src/t.ts", &source)], &cross_options("")).map(|_| ())
    };
    template("(?:a*|b){${n}}").unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let lines = template("(?:(a)|b){${n}}").unwrap_err();
    assert!(lines[0].contains(RE_CAPTURE), "{lines:?}");
    let lines = template("(?:a*|b)+x{${n}}").unwrap_err();
    assert!(lines[0].contains(RE_EMPTY), "{lines:?}");
}

#[test]
fn regex_repeats_that_stay_accepted_answer_as_node() {
    let mut source = String::new();
    for (k, pattern) in RE_ACCEPTED.iter().enumerate() {
        source.push_str(&format!("export function f{k}(s: string): string {{\n  return [s.replace(/{pattern}/, '<>'), JSON.stringify(s.match(/{pattern}/)), s.replace(/{pattern}/g, '<>'), JSON.stringify(s.split(/{pattern}/))].join(' || ');\n}}\n"));
    }
    let dir = scratch("j103-ux3-m5");
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = cross_options("");
    std::fs::write(
        package.join("_ts2py_runtime.py"),
        options.host.shipped(ts2py::RUNTIME),
    )
    .unwrap();
    let modules = ts2py::compile_modules(&[("src/main.ts", &source)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("main.py"), &modules[0].code).unwrap();
    let count = RE_ACCEPTED.len();
    let py = stdout(
        Command::new(python())
            .arg("-c")
            .arg(format!("import json, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nfor k in range({count}):\n    for s in {RE_SUBJECTS}:\n        print(k, json.dumps(s), json.dumps(getattr(m, f'f{{k}}')(s)))\n"))
            .arg(&dir)
            .current_dir(&dir)
            .output()
            .unwrap(),
        "python",
    );
    std::fs::write(dir.join("main.ts"), &source).unwrap();
    std::fs::write(
        dir.join("run.mjs"),
        format!("const m = await import(new URL('./main.ts', import.meta.url));\nfor (let k = 0; k < {count}; k += 1) for (const s of {RE_SUBJECTS}) console.log(k + ' ' + JSON.stringify(s) + ' ' + JSON.stringify(m['f' + k](s)));\n"),
    )
    .unwrap();
    let js = stdout(
        Command::new("node")
            .arg(dir.join("run.mjs"))
            .current_dir(&dir)
            .output()
            .expect("Node is required to check JS semantics"),
        "node",
    );
    assert_eq!(js.lines().count(), count * 16);
    assert_eq!(py, js);
    std::fs::remove_dir_all(&dir).unwrap();
}
// ---- end M5 ----

// ---- minor: a boundary stalled on its caller's loop ----
// A sync wrapper called on a running loop's thread runs its kept body on a worker thread and
// blocks. A body that hands work to the blocked loop (`run_coroutine_threadsafe`) waited for
// ever; it is now refused after `_JS_RUN_SYNC_STALL` seconds. A body waiting on its own executor
// job, or on a timer, is not stalled, whatever else is handed to the host loop meanwhile.

const STALL_DRIVER: &str = r#"import asyncio, sys, threading, time
sys.path.insert(0, sys.argv[1])
from pkg import main as m, _ts2py_runtime as r
r._JS_RUN_SYNC_STALL[0] = 0.5

async def main():
    host = asyncio.get_running_loop()

    async def on_host():
        return "from-host!"

    async def needs_host(x):
        return await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(on_host(), host))

    async def own_thread(x):
        # an unrelated thread hands the blocked host loop a callback meanwhile
        threading.Thread(target=host.call_soon_threadsafe, args=(lambda: None,)).start()
        await asyncio.to_thread(time.sleep, 1.2)
        return x + "!"

    async def timer(x):
        threading.Thread(target=host.call_soon_threadsafe, args=(lambda: None,)).start()
        await asyncio.sleep(1.2)
        return x + "!"

    for label, sampler in (("needs_host", needs_host), ("own_thread", own_thread), ("timer", timer)):
        t0 = time.monotonic()
        try:
            answer = "=> " + m.ask2(sampler)
        except TypeError as e:
            answer = "THROW TypeError: " + str(e)
        took = time.monotonic() - t0
        print(label, answer, "bounded" if took < 5 else "late %.1f" % took)
    await asyncio.sleep(0)
    print("threads", [t.name for t in threading.enumerate()])

asyncio.run(main())
"#;

const STALL_LINES: &str = "needs_host THROW TypeError: ts2py: a sync wrapper called on the thread of a running event loop, whose kept body waits on work handed to that loop, is outside the subset (the loop cannot run until the wrapper answers: call the wrapper from another thread, as asyncio.to_thread does) bounded\nown_thread => b! bounded\ntimer => b! bounded\nthreads ['MainThread']\n";

fn stall_check(dir: &Path) {
    std::fs::write(dir.join("stall.py"), STALL_DRIVER).unwrap();
    let run = Command::new(python())
        .arg("stall.py")
        .arg(dir)
        .current_dir(dir)
        .output()
        .unwrap();
    assert_eq!(stdout(run, "python"), STALL_LINES);
}

#[test]
fn boundary_stalled_on_its_callers_loop_is_refused_in_bounded_time() {
    let dir = scratch("j103-ux3-stall");
    cross_package(&dir);
    stall_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn boundary_stalled_on_its_callers_loop_is_refused_in_bounded_time_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux3-stall-mypyc");
    cross_package(&dir);
    mypyc_build(&dir, &mypyc);
    stall_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}
// ---- end minor: stall ----

// ---- minor: a row's module matches by path component ----
// A host row's `module` matched any display path it was a suffix of: a row for `io.ts` named
// `src/radio.ts`'s functions too.

#[test]
fn row_module_matches_a_path_component() {
    for (path, module, same) in [
        ("src/io.ts", "io.ts", true),
        ("src/io.ts", "src/io.ts", true),
        ("io.ts", "io.ts", true),
        ("runtime-ts/src/memory/io.ts", "memory/io.ts", true),
        ("src/radio.ts", "io.ts", false),
        ("src/memory/io.ts", "y/io.ts", false),
        ("src/io.ts", "o.ts", false),
        ("io.ts", "src/io.ts", false),
    ] {
        assert_eq!(
            ts2py::host::path_ends(path, module),
            same,
            "{path} {module}"
        );
    }
    let source = "async function tune(n: number): Promise<number> {\n  return n + 1;\n}\nexport async function play(n: number): Promise<number> {\n  return await tune(n);\n}\n";
    let rows = |module: &str| {
        format!("[[async_kept]]\nmodule = \"{module}\"\nname = \"tune\"\nwhy = \"test\"\n")
    };
    // The row is another module's: `src/radio.ts` compiles as if it were not there.
    let modules =
        ts2py::compile_modules(&[("src/radio.ts", source)], &cross_options(&rows("io.ts")))
            .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    assert!(
        modules[0].code.contains("\ndef _tune(n):\n"),
        "{}",
        modules[0].code
    );
    // The row is this module's: held to its function (which needs no event loop: refused).
    for module in ["radio.ts", "src/radio.ts"] {
        let lines =
            ts2py::compile_modules(&[("src/radio.ts", source)], &cross_options(&rows(module)))
                .map(|_| ())
                .unwrap_err();
        assert!(
            lines[0].starts_with("src/radio.ts:1:1: unsupported async_kept row for a function that needs no event loop"),
            "{lines:?}"
        );
    }
}
// ---- end minor: module ----
