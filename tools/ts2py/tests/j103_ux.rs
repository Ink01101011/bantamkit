//! J103-UX: the fixes for the review of job U (J103-UR's findings).
//!
//! F1 (blocker): a Promise-callable binding a class holds for its kept methods (J103-UM4's held
//! field) escaped through a read the compiler cannot see: a helper's `(o as Record<string,
//! unknown>)[key]`, `Object.entries` or a spread over the instance. The kept method then awaited
//! the `async def`'s coroutine through `_js_await`, which answered the coroutine object itself
//! (Node answers the value). Two layers now hold: `_js_await` (and a combinator's member) starts a
//! coroutine it is handed, as it is the promise JS's call answers; and a holder class lists its
//! held fields (`_js_held`), so `_js_object_get` refuses a read of one at run time.
//!
//! `held_member_escapes_are_refused_or_equal` runs each escape route on Node and on the generated
//! Python (one process each) against the UM4 fixture's host (`fixtures/async_methods`), and pins
//! both: every route answers as Node or is refused loudly, never a coroutine. With `TS2PY_MYPYC`
//! the same runs on a mypyc build.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const IO: &str = include_str!("fixtures/async_methods/io.ts");

const ROWS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "onRequest"
py_name = "on_request"
kind = "function"
why = "test: the host's registration adapter"
[[adapter]]
module = "src/io.ts"
name = "declared"
py_name = "declared"
kind = "function"
why = "test: whether the client declared sampling"
[[adapter]]
module = "src/io.ts"
name = "createMessage"
py_name = "create_message"
kind = "function"
promise = true
why = "test: a request to the client"
[[adapter]]
module = "src/io.ts"
name = "pause"
py_name = "pause"
kind = "function"
promise = true
why = "test: a kept adapter of one turn"
[[adapter]]
module = "src/io.ts"
name = "Client"
py_name = "Client"
kind = "class"
methods = ["complete"]
why = "test: an endpoint client"
[[async_kept]]
module = "src/io.ts"
name = "createMessage"
why = "test: it needs the host's loop"
[[async_kept]]
module = "src/io.ts"
name = "pause"
why = "test: an async def adapter"
[[async_kept]]
module = "src/io.ts"
name = "Client.complete"
why = "test: an async def method"
[[async_callback]]
module = "src/io.ts"
name = "onRequest"
param = 2
why = "test: the host awaits the handler"
"#;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_methods")
}

fn options() -> ts2py::Options {
    let mut text = ROWS.to_string();
    for module in MODULES.iter().map(|(name, _, _)| name) {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/{module}.ts\"\nname = \"H.go\"\nwhy = \"test\"\n[[async_boundary]]\nmodule = \"src/{module}.ts\"\nname = \"Outer.ask\"\nwhy = \"test\"\n"
        ));
    }
    let host = ts2py::host::Host::parse(&text, &fixtures())
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

/// A module holding the sampler in `H.s` (a held field: `H.go` is kept), with helpers that read
/// a property by a key the compiler cannot see. `BODY` is `H.go`'s body.
const HEAD: &str = "import { pause } from './io.js';\ntype Sampler = (x: string) => Promise<string>;\nfunction grab(o: unknown, key: string): unknown {\n  return (o as Record<string, unknown>)[key];\n}\nfunction callIt(o: unknown): unknown {\n  const f = (o as Record<string, unknown>)['s'] as (x: string) => unknown;\n  return f('a');\n}\nfunction ents(o: unknown): unknown[][] {\n  return Object.entries(o as Record<string, unknown>);\n}\nfunction cp(o: unknown): Record<string, unknown> {\n  return { ...(o as Record<string, unknown>) };\n}\nclass H {\n  readonly tag: string = 't';\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n  async go(): Promise<string> {\nBODY\n  }\n}\nexport class Outer {\n  readonly send: Sampler;\n  constructor(send: Sampler) {\n    this.send = send;\n  }\n  async ask(): Promise<string> {\n    return await new H(this.send).go();\n  }\n}\n";

/// The same shape with the sampler in a field typed `unknown` (not a held field): the kept method
/// casts it and awaits its call, so `_js_await` is handed the `async def`'s coroutine.
const UNKNOWN: &str = "import { pause } from './io.js';\ntype Sampler = (x: string) => Promise<string>;\nclass H {\n  readonly bag: unknown;\n  constructor(bag: unknown) {\n    this.bag = bag;\n  }\n  async go(): Promise<string> {\nBODY\n  }\n}\nexport class Outer {\n  readonly send: unknown;\n  constructor(send: unknown) {\n    this.send = send;\n  }\n  async ask(): Promise<string> {\n    return await new H(this.send).go();\n  }\n}\n";

/// The held-field sentence, as `_js_held_read` words it for `H.s`.
const HELD: &str = "THROW TypeError: ts2py: reading 's' of H, a member holding a Promise-callable binding for its kept methods, anywhere but in those kept methods is outside the subset";

/// Each route: its module name, its source, and what Python answers where it does not answer as
/// Node (`None`: it answers as Node).
const MODULES: [(&str, &str, Option<&str>); 14] = [
    ("direct", "    return await this.s('a');", None),
    (
        "keys",
        "    const a = await this.s('z');\n    return a + Object.keys(this).join(',');",
        None,
    ),
    (
        "grablit",
        "    const f = grab(this, 's') as Sampler;\n    return await f('a');",
        Some(HELD),
    ),
    (
        "grabkey",
        "    const f = grab(this, 's' + '') as Sampler;\n    return await f('a');",
        Some(HELD),
    ),
    (
        "grabheld",
        "    const f = grab(this, 's') as Sampler;\n    const p = f('a');\n    return await p;",
        Some(HELD),
    ),
    (
        "graball",
        "    const f = grab(this, 's') as Sampler;\n    const r = await Promise.all([f('a'), f('b')]);\n    return r.join(',');",
        Some(HELD),
    ),
    (
        "grabrace",
        "    const f = grab(this, 's') as Sampler;\n    return await Promise.race([f('a')]);",
        Some(HELD),
    ),
    (
        "erasedcall",
        "    const a = await this.s('z');\n    return a + String(callIt(this));",
        Some(HELD),
    ),
    (
        "entries",
        "    const a = await this.s('z');\n    const e = Object.entries(this);\n    return a + `${e.length}`;",
        Some(HELD),
    ),
    (
        "entrieshelper",
        "    const f = ents(this)[1][1] as Sampler;\n    return await f('a');",
        Some(HELD),
    ),
    (
        "spreadhelper",
        "    const f = cp(this)['s'] as Sampler;\n    return await f('a');",
        Some(HELD),
    ),
    (
        "grabmethod",
        "    const a = await this.s('z');\n    return a + typeof grab(this, 'go');",
        Some("THROW TypeError: ts2py: reading the method 'go' as a value is outside the subset"),
    ),
    (
        "unknownfield",
        "U    const f = this.bag as Sampler;\n    const a = await pause(1);\n    return `${a}` + await f('a');",
        None,
    ),
    (
        "unknownall",
        "U    const f = this.bag as Sampler;\n    const a = await pause(1);\n    const r = await Promise.all([f('a'), f('b')]);\n    return `${a}` + r.join(',');",
        None,
    ),
];

/// What Node answers, one line per route, in `MODULES`' order.
const NODE: &str = r#"direct => "a!"
keys => "z!tag,s"
grablit => "a!"
grabkey => "a!"
grabheld => "a!"
graball => "a!,b!"
grabrace => "a!"
erasedcall => "z![object Promise]"
entries => "z!2"
entrieshelper => "a!"
spreadhelper => "a!"
grabmethod => "z!function"
unknownfield => "1a!"
unknownall => "1a!,b!"
"#;

fn source(body: &str) -> String {
    match body.strip_prefix('U') {
        Some(body) => UNKNOWN.replace("BODY", body),
        None => HEAD.replace("BODY", body),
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

/// Every route compiled into `dir/pkg` (one module each), with the runtime and the host.
fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = options();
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
    for (name, body, _) in MODULES {
        let path = format!("src/{name}.ts");
        let code = source(body);
        let modules = ts2py::compile_modules(&[(path.as_str(), code.as_str())], &options)
            .unwrap_or_else(|lines| panic!("{name} refused:\n{}", lines.join("\n")));
        std::fs::write(package.join(format!("{name}.py")), &modules[0].code).unwrap();
    }
}

fn names() -> String {
    MODULES
        .iter()
        .map(|(name, _, _)| format!("'{name}'"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Each route's `Outer(sampler).ask()`, the sampler an `async def`, as `<name> => <answer>`.
fn py_driver() -> String {
    format!(
        "import asyncio, gc, importlib, json, sys, warnings\nwarnings.simplefilter('always')\nsys.path.insert(0, sys.argv[1])\nasync def smp(x):\n    await asyncio.sleep(0)\n    return f'{{x}}!'\nfor name in [{}]:\n    m = importlib.import_module('pkg.' + name)\n    try:\n        r = m.Outer(smp).ask()\n        print(name, '=> ' + (json.dumps(r) if isinstance(r, str) else repr(r)))\n    except Exception as e:\n        print(name, 'THROW ' + type(e).__name__ + ': ' + str(e))\n    gc.collect()\n",
        names()
    )
}

fn node_driver() -> String {
    format!(
        "for (const name of [{}]) {{\n  const m = await import(new URL(`./${{name}}.ts`, import.meta.url));\n  const o = new m.Outer(async (x) => {{ await null; return `${{x}}!`; }});\n  try {{\n    console.log(name, '=> ' + JSON.stringify(await o.ask()));\n  }} catch (e) {{\n    console.log(name, 'THROW ' + e.constructor.name + ': ' + e.message);\n  }}\n}}\n",
        names()
    )
}

fn run_python(dir: &Path) -> (String, String) {
    let out = Command::new(python())
        .arg("-c")
        .arg(py_driver())
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    (stdout(out, "python"), err)
}

fn run_node(dir: &Path) -> String {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(node_dir.join("io.ts"), IO).unwrap();
    for (name, body, _) in MODULES {
        std::fs::write(
            node_dir.join(format!("{name}.ts")),
            source(body).replace("'./io.js'", "'./io.ts'"),
        )
        .unwrap();
    }
    std::fs::write(node_dir.join("run.mjs"), node_driver()).unwrap();
    let out = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    stdout(out, "node")
}

/// Python's line per route: Node's, or the pinned refusal.
fn expected_python(node: &str) -> String {
    let mut out = String::new();
    for ((name, _, refused), line) in MODULES.iter().zip(node.lines()) {
        match refused {
            Some(sentence) => out.push_str(&format!("{name} {sentence}\n")),
            None => {
                out.push_str(line);
                out.push('\n');
            }
        }
    }
    out
}

fn check(py: &str, py_err: &str, js: &str) {
    assert!(!py_err.contains("never awaited"), "{py_err}");
    assert!(!py.contains("coroutine"), "{py}");
    assert_eq!(js, NODE, "Node's answer moved");
    assert_eq!(py, expected_python(js));
}

#[test]
fn held_member_escapes_are_refused_or_equal() {
    let dir = scratch("j103-ux-f1");
    package(&dir);
    let (py, py_err) = run_python(&dir);
    let js = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    check(&py, &py_err, &js);
}

/// The holder class lists its held field; a class with none writes no list.
#[test]
fn holder_class_lists_its_held_fields() {
    let code = source(MODULES[0].1);
    let modules = ts2py::compile_modules(&[("src/direct.ts", code.as_str())], &options())
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let code = &modules[0].code;
    assert!(
        code.lines()
            .any(|l| l == "    _js_held: _ClassVar[frozenset[str]] = frozenset({\"s\"})"),
        "{code}"
    );
    assert_eq!(code.matches("_js_held:").count(), 1, "{code}");
}

/// The runtime alone: `_js_await` and a combinator's member start a coroutine they are handed.
#[test]
fn await_starts_a_coroutine() {
    let dir = scratch("j103-ux-f1-await");
    std::fs::write(dir.join("rt.py"), options().host.shipped(ts2py::RUNTIME)).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg("import asyncio, sys, warnings\nwarnings.simplefilter('error')\nsys.path.insert(0, sys.argv[1])\nimport rt\nasync def smp(x):\n    await asyncio.sleep(0)\n    return x + '!'\nasync def main():\n    a = await rt._js_await(smp('a'))\n    b = await rt._js_await(rt._js_promise_all([smp('b'), smp('c')]))\n    c = await rt._js_await(rt._js_promise_race([smp('d')]))\n    return a, b, c\nprint(asyncio.run(main()))\n")
        .arg(&dir)
        .output()
        .unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(stdout(out, "python"), "('a!', ['b!', 'c!'], 'd!')\n");
}

/// With `TS2PY_MYPYC` set: the routes on a mypyc build of the runtime and every route's module.
#[test]
fn held_member_escapes_are_refused_or_equal_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux-f1-mypyc");
    package(&dir);
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let mut args = vec!["pkg/_ts2py_runtime.py".to_string()];
    args.extend(MODULES.iter().map(|(name, _, _)| format!("pkg/{name}.py")));
    let build = Command::new(&mypyc)
        .args(&args)
        .current_dir(&dir)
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
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r, grablit as m\nprint(r.__file__.endswith('.py'), m.__file__.endswith('.py'))\n")
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .unwrap();
    assert_eq!(
        stdout(where_, "python"),
        "False False\n",
        "the build is not the one imported"
    );
    let (py, py_err) = run_python(&dir);
    let js = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    check(&py, &py_err, &js);
}

// F3 (major): the three residuals J103-UM2 documented, each an accepted program answering
// differently. `fixtures/async_residuals/main.ts` runs each on Node (one process per scenario, so
// Node's exit on an unhandled rejection is seen) and on the generated Python, against the UM2
// fixture's host (`fixtures/async_residuals/io.ts`: a timer, an I/O event, a threadpool call).
// (1) a timer due while microtask work runs: the boundary's loop runs JS jobs first: equal.
// (2) a task left running past the boundary: refused (`_JS_LEFT_RUNNING`).
// (3) a throw leaving a promise `const` unobserved: refused when it is rejected (Node exits 1
//     on its rejection), equal when it is fulfilled; one still pending is watched (J103-UX3, M4).

const RESIDUALS: &str = include_str!("fixtures/async_residuals/main.ts");
const RESIDUAL_IO: &str = include_str!("fixtures/async_residuals/io.ts");

const RESIDUAL_ROWS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "wait"
py_name = "wait"
kind = "function"
promise = true
why = "test: a kept adapter that settles after a real timer"
[[adapter]]
module = "src/io.ts"
name = "readOne"
py_name = "read_one"
kind = "function"
promise = true
why = "test: a kept adapter that settles after an I/O event"
[[adapter]]
module = "src/io.ts"
name = "fromThread"
py_name = "from_thread"
kind = "function"
promise = true
why = "test: a kept adapter that settles after a threadpool call"
[[async_kept]]
module = "src/io.ts"
name = "wait"
why = "test: an async def adapter"
[[async_kept]]
module = "src/io.ts"
name = "readOne"
why = "test: an async def adapter"
[[async_kept]]
module = "src/io.ts"
name = "fromThread"
why = "test: an async def adapter"
"#;

const RESIDUAL_KEPT: [&str; 12] = [
    "leaf",
    "kept",
    "unobserved",
    "inside",
    "spin",
    "timedLeaf",
    "racer",
    "timedLog",
    "twoTimers",
    "readLeaf",
    "threadLeaf",
    "ioRacer",
];

const RESIDUAL_BOUNDARY: [&str; 6] = ["outer", "outer2", "outer3", "outer4", "outer5", "outer6"];

fn residual_options() -> ts2py::Options {
    let mut text = RESIDUAL_ROWS.to_string();
    for name in RESIDUAL_KEPT {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    for name in RESIDUAL_BOUNDARY {
        text.push_str(&format!(
            "[[async_boundary]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_residuals");
    let host = ts2py::host::Host::parse(&text, &dir)
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn residual_module() -> String {
    let modules = ts2py::compile_modules(&[("src/main.ts", RESIDUALS)], &residual_options())
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    modules[0].code.clone()
}

fn residual_package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let options = residual_options();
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
    std::fs::write(package.join("main.py"), residual_module()).unwrap();
}

/// Each scenario: its label, the exported function (Python spelling second) and its arguments.
const CASES: [(&str, &str, &str, &str); 9] = [
    ("leftover", "leftover", "leftover", ""),
    (
        "observed",
        "unobservedRun",
        "unobserved_run",
        "false, -7, 1",
    ),
    ("pending", "unobservedRun", "unobserved_run", "true, -7, 1"),
    ("fulfilled", "unobservedRun", "unobserved_run", "true, 7, 0"),
    ("rejected", "unobservedRun", "unobserved_run", "true, -8, 0"),
    ("inside", "insideRun", "inside_run", ""),
    ("timer", "timerRun", "timer_run", ""),
    ("twoTimers", "twoTimersRun", "two_timers_run", ""),
    ("io", "ioRun", "io_run", ""),
];

/// Node: each scenario's answer, and the process's exit code (1 after an unhandled rejection).
const RESIDUAL_NODE: &str = r#"leftover => "s-1,e-1,s2,after caught,main caught" | exit 0
observed => "caught neg -7 | s-7,e-7" | exit 0
pending => "caught sync | s-7,e-7" | exit 1
fulfilled => "caught sync | s7,e7" | exit 0
rejected => "caught sync | s-8,e-8" | exit 1
inside => "caught sync | s-9,e-9,s3,e3" | exit 1
timer => "8999994 | s?,woke" | exit 0
twoTimers => "a,b,59997 | s?,woke a,after a,then a,woke b,after b,then b" | exit 0
io => "8999994 8999994 | s?,read,s?,thread" | exit 0
"#;

const LEFT: &str = "THROW TypeError: ts2py: a kept call that leaves work running when its boundary answers is outside the subset (Node runs that work on after the caller resumes; a synchronous caller cannot)";
const UNOBSERVED: &str = "THROW TypeError: ts2py: a throw that leaves a promise held in a const rejected with nobody observing it is outside the subset (Node reports a rejection nobody observes and exits)";

/// Python: Node's answer, or the refusal where Node answers and then exits 1 (or runs work on
/// past the boundary).
fn residual_python() -> String {
    let mut out = String::new();
    for (line, (label, ..)) in RESIDUAL_NODE.lines().zip(CASES) {
        let answer = line.rsplit_once(" | exit ").unwrap().0;
        let refused = match label {
            // J103-UX3 (M4): `pending` (a promise still running when the kept call settles) was
            // refused at the throw with the unobserved-rejection sentence, which is not true of
            // a promise that may yet fulfil; it is now refused as work left running.
            "leftover" | "pending" => Some(LEFT),
            "rejected" | "inside" => Some(UNOBSERVED),
            _ => None,
        };
        match refused {
            Some(r) => out.push_str(&format!("{label} {r}\n")),
            None => out.push_str(&format!("{answer}\n")),
        }
    }
    out
}

fn residual_py_driver() -> String {
    let calls: Vec<String> = CASES
        .iter()
        .map(|(label, _, py, args)| {
            let args = args.replace("false", "False").replace("true", "True");
            let comma = if args.is_empty() { "" } else { "," };
            format!("('{label}', m.{py}, ({args}{comma}))")
        })
        .collect();
    format!(
        "import json, sys, warnings\nwarnings.simplefilter('always')\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\nfor label, f, args in [{}]:\n    try:\n        print(label, '=> ' + json.dumps(f(*args)))\n    except Exception as e:\n        print(label, 'THROW ' + type(e).__name__ + ': ' + str(e))\n",
        calls.join(", ")
    )
}

fn residual_node(dir: &Path) -> String {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        RESIDUALS.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), RESIDUAL_IO).unwrap();
    let mut out = String::new();
    for (label, js, _, args) in CASES {
        let script = format!(
            "const m = await import(new URL('./main.ts', import.meta.url));\nconsole.log('{label} => ' + JSON.stringify(await m.{js}({args})));\n"
        );
        std::fs::write(node_dir.join("run.mjs"), script).unwrap();
        let run = Command::new("node")
            .arg(node_dir.join("run.mjs"))
            .current_dir(&node_dir)
            .output()
            .expect("Node is required to check JS semantics");
        let line = String::from_utf8(run.stdout).unwrap();
        out.push_str(&format!(
            "{} | exit {}\n",
            line.trim_end(),
            run.status.code().unwrap_or(-1)
        ));
    }
    out
}

/// `twoTimers`' spin logs `spun` at a turn that depends on nothing timed; the line is compared
/// with it masked (`s?`): Node's `spun` falls before both timers.
fn mask_spun(text: &str) -> String {
    text.replace("spun,", "s?,")
}

fn residual_check(dir: &Path) {
    let out = Command::new(python())
        .arg("-c")
        .arg(residual_py_driver())
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    let py = stdout(out, "python");
    let js = residual_node(dir);
    assert_eq!(mask_spun(&js), RESIDUAL_NODE, "Node's answer moved");
    assert_eq!(mask_spun(&py), residual_python());
    assert!(!err.contains("never retrieved"), "{err}");
    assert!(!err.contains("never awaited"), "{err}");
}

#[test]
fn async_residuals_answer_as_node_or_refuse() {
    let dir = scratch("j103-ux-f3");
    residual_package(&dir);
    residual_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The emitted guard: a block holding a promise `const` keeps a live list and checks it when a
/// throw leaves; the observation takes the promise out.
#[test]
fn unobserved_guard_emission() {
    let code = residual_module();
    if std::env::var("J103_UX_DUMP").is_ok() {
        println!("{code}");
    }
    for line in [
        "    _js_live0 = []",
        "    try:",
        "        p = _js_start(_leaf(x, n))",
        "        _js_live0.append(p)",
        "        v = (await _js_await(_js_seen(_js_live0, p)))",
        "    except Exception:",
        "        _js_unobserved(_js_live0)",
        "        raise",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
}

/// With `TS2PY_MYPYC` set: the same on a mypyc build of the runtime and the module.
#[test]
fn async_residuals_answer_as_node_or_refuse_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-ux-f3-mypyc");
    residual_package(&dir);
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
    residual_check(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
}

// F3 (1) on a host's own loop (a host callback, J103-UM3): `fixtures/async_residuals/host.ts`.

const HOST_MAIN: &str = include_str!("fixtures/async_residuals/host.ts");
const HOST_IO: &str = include_str!("fixtures/async_residuals/hostio.ts");

const HOST_ROWS: &str = r#"adapter_source = "hostadapters.py"
[[adapter]]
module = "src/hostio.ts"
name = "onRequest"
py_name = "on_request"
kind = "function"
why = "test: the host's registration adapter"
[[adapter]]
module = "src/hostio.ts"
name = "wait"
py_name = "wait"
kind = "function"
promise = true
why = "test: a kept adapter that settles after a real timer"
[[async_kept]]
module = "src/hostio.ts"
name = "wait"
why = "test: an async def adapter"
[[async_callback]]
module = "src/hostio.ts"
name = "onRequest"
param = 2
why = "test: the host awaits the handler on its own loop"
[[async_kept]]
module = "src/host.ts"
name = "spin"
why = "test"
[[async_kept]]
module = "src/host.ts"
name = "timedLeaf"
why = "test"
[[async_kept]]
module = "src/host.ts"
name = "racer"
why = "test"
"#;

fn host_options() -> ts2py::Options {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_residuals");
    let host = ts2py::host::Host::parse(HOST_ROWS, &dir)
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

/// What Node logs: the spin (microtask work) ends before the timer's continuation.
const HOST_NODE: &str = "host request race, spun, woke, host answer race: race 8999994\n";

/// J103-UX3 (B1): the host's loop is no longer made to run JS jobs first (the test's name is
/// J103-UX's); the kept side waits for its own jobs instead (`tests/j103_ux3.rs`).
#[test]
fn host_loop_runs_jobs_first() {
    let dir = scratch("j103-ux-f3-host");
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
    let modules = ts2py::compile_modules(&[("src/host.ts", HOST_MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("host.py"), &modules[0].code).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg("import asyncio, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import host as m, _ts2py_adapters as a\nh = a.make_host(m.note)\nm.build_server(h)\nasyncio.run(a.serve(h, 'race'))\nprint(m.log_line())\n")
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .unwrap();
    let py = stdout(out, "python");
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("host.ts"),
        HOST_MAIN.replace("'./hostio.js'", "'./hostio.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("hostio.ts"), HOST_IO).unwrap();
    std::fs::write(
        node_dir.join("run.mjs"),
        "const m = await import(new URL('./host.ts', import.meta.url));\nconst io = await import(new URL('./hostio.ts', import.meta.url));\nconst h = io.makeHost((s) => m.note(s));\nm.buildServer(h);\nawait io.serve(h, 'race');\nconsole.log(m.logLine());\n",
    )
    .unwrap();
    let js = stdout(
        Command::new("node")
            .arg(node_dir.join("run.mjs"))
            .current_dir(&node_dir)
            .output()
            .unwrap(),
        "node",
    );
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(js, HOST_NODE, "Node's answer moved");
    assert_eq!(py, js);
}

/// A descriptor that stays ready while its callback waits behind JS jobs is queued once, not at
/// every poll (a pending set per loop): the loop's ready queue stays short.
#[test]
fn io_event_waits_queued_once() {
    let dir = scratch("j103-ux-f3-io-once");
    std::fs::create_dir_all(dir.join("pkg")).unwrap();
    std::fs::write(dir.join("pkg/__init__.py"), "").unwrap();
    std::fs::write(dir.join("pkg/_ts2py_runtime.py"), ts2py::RUNTIME).unwrap();
    let out = Command::new(python())
        .arg("-c")
        .arg(
            "import asyncio, socket, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r\nasync def main():\n    loop = asyncio.get_running_loop()\n    a, b = socket.socketpair()\n    calls = []\n    def ready():\n        calls.append(1)\n        loop.remove_reader(b)\n    loop.add_reader(b, ready)\n    a.send(b'x')\n    most = 0\n    for _ in range(400):\n        await asyncio.sleep(0)\n        most = max(most, len(loop._ready))\n    await asyncio.sleep(0.01)\n    a.close()\n    b.close()\n    print(len(calls), most)\nwith asyncio.Runner() as runner:\n    r._js_jobs_first(runner.get_loop())\n    runner.run(main())\n",
        )
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .unwrap();
    let got = stdout(out, "python");
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(got, "1 1\n");
}

// F4: a property JS answers on a function or a regular expression.

const PROPS: &str = "function foo(a: number, b: number): number {\n  return a + b;\n}\nfunction readOf(x: unknown, k: string): string {\n  const r = x as Record<string, unknown>;\n  return String(r[k]);\n}\nexport function fnName(): string {\n  return readOf(foo, 'name');\n}\nexport function fnLength(): string {\n  return readOf(foo, 'length');\n}\nexport function arrowName(): string {\n  const g = (s: string): string => s;\n  return readOf(g, 'name');\n}\nexport function fnOther(): string {\n  return readOf(foo, 'zzz');\n}\nexport function directName(): string {\n  return foo.name;\n}\nexport function directLength(): number {\n  return foo.length;\n}\nexport function reSource(): string {\n  return readOf(/ab/g, 'source');\n}\nexport function reFlags(): string {\n  return readOf(/ab/g, 'flags');\n}\nexport function reGlobal(): string {\n  return readOf(/ab/g, 'global');\n}\nexport function reOther(): string {\n  return readOf(/ab/g, 'zzz');\n}\nexport function reDirect(): string {\n  const r = /ab/g;\n  return r.source + r.flags + String(r.global);\n}\nexport function mapSize(): string {\n  return readOf(new Map([['a', 1]]), 'size');\n}\nexport function numProp(): string {\n  return readOf(5, 'x') + readOf(true, 'y');\n}\n";

/// Each case: the exported function (Node), its Python name, and Python's answer where it does
/// not answer as Node.
const PROP_CASES: [(&str, &str, Option<&str>); 13] = [
    ("fnName", "fn_name", Some(FN_NAME)),
    ("fnLength", "fn_length", Some(FN_LENGTH)),
    ("arrowName", "arrow_name", Some(FN_NAME)),
    ("fnOther", "fn_other", None),
    ("directName", "direct_name", Some(FN_NAME)),
    ("directLength", "direct_length", Some(FN_LENGTH)),
    ("reSource", "re_source", Some(RE_SOURCE)),
    (
        "reFlags",
        "re_flags",
        Some(
            "THROW TypeError: ts2py: reading 'flags' of a regular expression is outside the subset",
        ),
    ),
    (
        "reGlobal",
        "re_global",
        Some(
            "THROW TypeError: ts2py: reading 'global' of a regular expression is outside the subset",
        ),
    ),
    ("reOther", "re_other", None),
    ("reDirect", "re_direct", Some(RE_SOURCE)),
    ("mapSize", "map_size", None),
    ("numProp", "num_prop", None),
];
const FN_NAME: &str = "THROW TypeError: ts2py: reading 'name' of a function is outside the subset";
const FN_LENGTH: &str =
    "THROW TypeError: ts2py: reading 'length' of a function is outside the subset";
const RE_SOURCE: &str =
    "THROW TypeError: ts2py: reading 'source' of a regular expression is outside the subset";

const PROP_NODE: &str = r#"fnName => "foo"
fnLength => "2"
arrowName => "g"
fnOther => "undefined"
directName => "foo"
directLength => 2
reSource => "ab"
reFlags => "g"
reGlobal => "true"
reOther => "undefined"
reDirect => "abgtrue"
mapSize => "1"
numProp => "undefinedundefined"
"#;

#[test]
fn function_and_regexp_properties_answer_as_node_or_refuse() {
    let dir = scratch("j103-ux-f4");
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_ts2py_runtime.py"), ts2py::RUNTIME).unwrap();
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    };
    let modules = ts2py::compile_modules(&[("src/props.ts", PROPS)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    std::fs::write(package.join("props.py"), &modules[0].code).unwrap();
    let calls: Vec<String> = PROP_CASES
        .iter()
        .map(|(js, py, _)| format!("({js:?}, {py:?})"))
        .collect();
    let out = Command::new(python())
        .arg("-c")
        .arg(format!(
            "import json, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import props as m\nfor js, py in [{}]:\n    try:\n        print(js, '=>', json.dumps(getattr(m, py)()))\n    except Exception as e:\n        print(js, 'THROW', type(e).__name__ + ':', e)\n",
            calls.join(", ")
        ))
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .unwrap();
    let py = stdout(out, "python");
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(node_dir.join("props.ts"), PROPS).unwrap();
    let names: Vec<String> = PROP_CASES
        .iter()
        .map(|(js, _, _)| format!("{js:?}"))
        .collect();
    std::fs::write(
        node_dir.join("run.mjs"),
        format!(
            "const m = await import(new URL('./props.ts', import.meta.url));\nfor (const k of [{}]) console.log(k, '=>', JSON.stringify(m[k]()));\n",
            names.join(", ")
        ),
    )
    .unwrap();
    let js = stdout(
        Command::new("node")
            .arg(node_dir.join("run.mjs"))
            .current_dir(&node_dir)
            .output()
            .unwrap(),
        "node",
    );
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(js, PROP_NODE, "Node's answer moved");
    let expected: String = PROP_NODE
        .lines()
        .zip(PROP_CASES.iter())
        .map(|(line, (js, _, refused))| match refused {
            Some(r) => format!("{js} {r}\n"),
            None => format!("{line}\n"),
        })
        .collect();
    assert_eq!(py, expected);
}
