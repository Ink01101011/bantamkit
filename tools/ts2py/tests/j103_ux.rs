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
