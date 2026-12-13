//! J103-UM3 (owner rulings 2026-12-12, mixed mode 1-6; "finish the compiler", 2026-12-12): host
//! callbacks, the third crossing beside `[[async_kept]]` and `[[async_boundary]]` (SUBSET.md,
//! *Host callbacks*; RULES.md, *J103-U*, UM3-1..UM3-5).
//!
//! A host callback is an async arrow (or an async arrow a `const` holds, or a kept function)
//! handed, from sync code, to a parameter of a registration adapter an `[[async_callback]]` row
//! names; the host awaits it on its own loop. In Python it is an `async def` handed over
//! unstarted, and inside it every `await` of a kept function, of a kept adapter or of a
//! Promise-callable binding is a real one on that loop: no `_js_run_sync`, no worker thread. A
//! kept chain may carry an async arrow down to the await that calls it (a renderer, its drafter,
//! the sampler).
//!
//! `host_answers_like_node` runs `tests/fixtures/async_callback/main.ts` (a server that registers
//! a prompt handler and samples its client) on Node and the generated Python, each against its own
//! host (`io.ts`, `adapters.py`), and compares the log line by line: the order of every
//! effect, the second request served while the first waits on its sampling request, the answers,
//! errors crossing the callback (message and `instanceof`). With `TS2PY_MYPYC` set the same runs on
//! a mypyc build. `checks.py` adds what Node has no counterpart for: the host cancelling a handler
//! mid-await, the loop and thread the host's call ran on, nothing left running, no async public
//! name.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const MAIN: &str = include_str!("fixtures/async_callback/main.ts");
const IO: &str = include_str!("fixtures/async_callback/io.ts");

const ROWS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "onRequest"
py_name = "on_request"
kind = "function"
why = "test: the host's registration adapter (the SDK's setRequestHandler shape)"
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
why = "test: a request to the client, answered on the host's own loop"
[[adapter]]
module = "src/io.ts"
name = "pause"
py_name = "pause"
kind = "function"
promise = true
why = "test: a kept adapter of one turn"
[[async_kept]]
module = "src/io.ts"
name = "createMessage"
why = "test: it needs the host's loop"
[[async_kept]]
module = "src/io.ts"
name = "pause"
why = "test: an async def adapter"
"#;

const CALLBACK: &str = r#"[[async_callback]]
module = "src/io.ts"
name = "onRequest"
param = 2
why = "test: the host awaits the handler on its own loop while it serves other requests"
"#;

/// The fixture's kept functions.
const KEPT: [&str; 6] = ["draft", "render", "count", "status", "tick", "ask"];

/// The fixture's boundary: the sync entry into `ask`.
const BOUNDARY: &str =
    "[[async_boundary]]\nmodule = \"src/main.ts\"\nname = \"proposeSync\"\nwhy = \"test\"\n";

/// The host's scenarios (`io.ts` / `adapters.py`, `serve`), each against a fresh host.
const SCENARIOS: [&str; 6] = [
    "sampling",
    "empty",
    "refused",
    "undeclared",
    "unknown",
    "interleave",
];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_callback")
}

fn host_text(callback: &str, kept: &[&str]) -> String {
    let mut text = format!("{ROWS}{callback}");
    for name in kept {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    text
}

fn options(callback: &str, kept: &[&str]) -> ts2py::Options {
    let host = ts2py::host::Host::parse(&host_text(callback, kept), &fixtures())
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(main: &str, callback: &str, kept: &[&str]) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    ts2py::compile_modules(&[("src/main.ts", main)], &options(callback, kept))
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
    let modules = compile(MAIN, &format!("{CALLBACK}{BOUNDARY}"), &KEPT)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    modules[0].code.clone()
}

/// The probe's package under `dir/pkg`: the runtime, the host's adapters and the compiled module.
fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options(&format!("{CALLBACK}{BOUNDARY}"), &KEPT).host;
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

/// One line per scenario: what `buildServer` answered, then the whole log. A host that waits
/// more than 20 s (a handler that never reaches it) fails instead of hanging.
fn py_driver() -> String {
    format!(
        "import asyncio, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m, _ts2py_adapters as a\nfor name in [{}]:\n    host = a.make_host(name != 'undeclared', m.note)\n    n = m.build_server(host)\n    asyncio.run(asyncio.wait_for(a.serve(host, name, m.FixtureError), 20))\n    print(name, n, '|', m.log_line())\nv = m.propose_sync('notes', lambda system, user: 'sync ' + user)\nprint('boundary', v, '|', m.log_line())\n",
        scenario_list()
    )
}

fn node_driver() -> String {
    format!(
        "const m = await import(new URL('./main.ts', import.meta.url));\nconst io = await import(new URL('./io.ts', import.meta.url));\nfor (const name of [{}]) {{\n  const host = io.makeHost(name !== 'undeclared', (s) => m.note(s));\n  const n = m.buildServer(host);\n  await io.serve(host, name, m.FixtureError);\n  console.log(name, n, '|', m.logLine());\n}}\nconst v = await m.proposeSync('notes', async (system, user) => 'sync ' + user);\nconsole.log('boundary', v, '|', m.logLine());\n",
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

fn compare(py: &str, js: &str) {
    assert_eq!(js.lines().count(), SCENARIOS.len() + 1, "{js}");
    for (p, j) in py.lines().zip(js.lines()) {
        assert_eq!(p, j, "the generated Python differs from Node");
    }
    assert_eq!(py, js);
}

/// What Node answers, pinned: the second request (`s2`) is served while the first (`p1`) waits
/// on its sampling request, and `p1` then ends; errors cross the callback with their message and
/// class; two requests served at once interleave turn by turn.
const NODE: &str = "sampling 3 | registered propose, registered status, registered tick, host request p1, render p1, draft notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, drafted a skill, render end p1, handler done p1, host answer p1: proposed: a skill
empty 3 | registered propose, registered status, registered tick, host request p1, render p1, draft notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, drafted null, caught sampling gave no text, render end p1, host error p1: sampling gave no text true
refused 3 | registered propose, registered status, registered tick, host request p1, render p1, draft notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, caught client refused, render end p1, host error p1: client refused false
undeclared 3 | registered propose, registered status, registered tick, host request p0, render p0, draft notes, render end p0, handler done p0, host answer p0: proposed: no sampling
unknown 3 | registered propose, registered status, registered tick, host request bad, host error bad: unknown prompt bad true
interleave 3 | registered propose, registered status, registered tick, host request t, t0, host request a, a turn 0, host request b, b turn 0, t1, t2, t3, t4, a turn 1, b turn 1, t5, t6, t7, t8, a turn 2, t9, host answer b: status 1, t10, t11, t12, t13, host answer a: status 3, t14, t15, host answer t: ticked 16
boundary asked: sync notes | ask notes
";

#[test]
fn host_answers_like_node() {
    let dir = scratch("j103-um3-host");
    package(&dir);
    let (py, py_err) = run_python(&dir, &py_driver());
    let (js, js_err) = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM3_OUT") {
        std::fs::write(Path::new(&out).join("host.py.txt"), &py).unwrap();
        std::fs::write(Path::new(&out).join("host.node.txt"), &js).unwrap();
    }
    assert!(!py_err.contains("never retrieved"), "{py_err}");
    assert!(!py_err.contains("was never awaited"), "{py_err}");
    assert!(!js_err.contains("Unhandled"), "{js_err}");
    assert_eq!(js, NODE, "Node's answer moved");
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

/// What `checks.py` prints, on the pure and on the compiled build.
const CHECKS: &str = "host loop [(True, 'MainThread')]
cancel ('cancelled', True, []) registered propose, registered status, registered tick, host request c1, render c1, draft notes, sample notes, createMessage draft one skill | notes, render end c1
error (True, 'unknown prompt bad', None) registered propose, registered status, registered tick
build in loop 3 registered propose, registered status, registered tick
async public names [] False
boundary asked: sync notes asked: async notes asked: async notes ask notes, ask notes, ask notes
left behind ['MainThread'] [] []
";

#[test]
fn checks_hold_on_python_alone() {
    let dir = scratch("j103-um3-checks");
    package(&dir);
    let got = run_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM3_OUT") {
        std::fs::write(Path::new(&out).join("checks.txt"), &got).unwrap();
    }
    assert_eq!(got, CHECKS);
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version): the runtime and
/// the probe compiled, answering as Node and as the pure build.
#[test]
fn host_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-um3-mypyc");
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

/// The emitted forms: `buildServer` stays a `def`; the held arrow and the handler are nested
/// `async def`s, the handler handed over unstarted; every `await` in them and in the kept chain is
/// a real one on the caller's loop; the sampler is awaited through `_js_started`; the only
/// `_js_run_sync` is the boundary's.
#[test]
fn host_callback_emission() {
    let code = the_module();
    if std::env::var("J103_UM3_DUMP").is_ok() {
        println!("{code}");
    }
    for line in [
        "async def _draft(text, sampler):",
        "        answer = (await _js_await(_js_started(sampler(_SYSTEM, text))))",
        "        text = (await _js_await(_js_start(_draft(_js_get(req, \"text\"), sampler))))",
        "    (await _js_await(None))",
        "def build_server(host):",
        "    async def sample(system, user, *_js_extra):",
        "        result = (await _js_await(_js_start(create_message(host, system, user))))",
        "    async def _js_fn1(req=_JS_UNDEFINED, *_js_extra):",
        "        text = (await _js_await(_js_start(_render(req, sample if _js_truthy(declared(host)) else None))))",
        "    on_request(host, \"propose\", _js_fn1)",
        "    on_request(host, \"status\", _status)",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
    // The only crossing is the boundary's: none in the host callbacks or the kept chain.
    assert_eq!(code.matches("_js_run_sync(").count(), 1, "{code}");
    assert!(
        code.lines()
            .any(|l| l == "    return _js_run_sync(_ask(text, sampler))"),
        "{code}"
    );
}

/// `J103_UM3_PACKAGE=<dir>` writes the probe's package there (for a reader, or a hand build).
#[test]
fn dump_package() {
    if let Ok(dir) = std::env::var("J103_UM3_PACKAGE") {
        package(Path::new(&dir));
    }
}

/// The module every refusal case is appended to: `k` kept (it awaits the kept adapter `pause`),
/// `g` an erased async function that awaits.
const BASE: &str = "import { createMessage, declared, onRequest, pause } from './io.js';\ninterface Req {\n  name: string;\n}\ntype Sampler = (system: string, user: string) => Promise<string | null>;\nasync function k(r: Req): Promise<string> {\n  return `${r.name} ${await pause(1)}`;\n}\nasync function g(): Promise<number> {\n  await null;\n  return 1;\n}\n";

/// Each case: a body after `BASE`, the kept rows beyond `k`, and the line it is refused with.
const REFUSALS: &[(&str, &[&str], &str)] = &[
    (
        "export function f(host: unknown): void {\n  onRequest(host, async (r: Req) => r.name, k);\n}",
        &[],
        "src/main.ts:14:19: unsupported async arrow function handed to a registration adapter at a parameter no async_callback row names: async (r: Req) => r.name",
    ),
    (
        "export function f(host: unknown): void {\n  ['x'].map((n) => onRequest(host, n, async (r: Req) => r.name));\n}",
        &[],
        "src/main.ts:14:39: unsupported host callback inside a callback argument or outside a function (register it in a function body): async (r: Req) => r.name",
    ),
    (
        "onRequest(null, 'x', async (r: Req) => r.name);",
        &[],
        "src/main.ts:13:1: unsupported top-level statement: onRequest(null, 'x', async (r: Req) => r.name);",
    ),
    (
        "export function f(host: unknown): void {\n  onRequest(host, 'x', (r: Req) => r.name);\n}",
        &[],
        "src/main.ts:14:24: unsupported host callback that is not an async arrow, an async arrow held in a const or a kept async function (the host awaits what it is handed): (r: Req) => r.name",
    ),
    (
        "export function f(host: unknown): void {\n  onRequest(host, 'x', g);\n}",
        &[],
        "src/main.ts:14:24: unsupported host callback that is not an async arrow, an async arrow held in a const or a kept async function (the host awaits what it is handed): g",
    ),
    (
        "export function f(host: unknown): void {\n  const s = async (r: Req): Promise<string> => r.name;\n  const t = s;\n  onRequest(host, 'x', t);\n}",
        &[],
        "src/main.ts:15:13: unsupported async arrow held for a host callback read anywhere but as a host callback, the callee of await or a Promise-callable argument of a kept call in a kept body: s",
    ),
    (
        "export function f(host: unknown): void {\n  const s = async (r: Req): Promise<string> => r.name;\n  onRequest(host, 'x', s);\n  log(s);\n}\nfunction log(x: unknown): void {}",
        &[],
        "src/main.ts:16:7: unsupported async arrow held for a host callback read anywhere but as a host callback, the callee of await or a Promise-callable argument of a kept call in a kept body: s",
    ),
    (
        "function hold(s: Sampler | null): number {\n  return s === null ? 0 : 1;\n}\nasync function d(s: Sampler | null): Promise<string> {\n  await pause(1);\n  return `${hold(s)}`;\n}\nexport function f(host: unknown): void {\n  onRequest(host, 'x', async (r: Req) => await d(null));\n}",
        &["d"],
        "src/main.ts:18:18: unsupported Promise-callable binding handed on from a kept function to anything but a kept call (an erased callee would call it without awaiting the coroutine): s",
    ),
    (
        "async function d(s: Sampler | null): Promise<string> {\n  if (s === null) {\n    return 'none';\n  }\n  const v = await s('a', 'b');\n  return `${v}`;\n}\nexport function f(host: unknown): void {\n  const sample = async (a: string, b: string): Promise<string | null> => await createMessage(host, a, b);\n  onRequest(host, 'x', async (r: Req) => await d(declared(host) ? sample : null));\n}",
        &[],
        "src/main.ts:22:42: unsupported await of an erased async call in a kept function that runs work at once (Python finishes it before any other task moves, Node interleaves its awaits: give it an async_kept row): await d(declared(host) ? sample : null)",
    ),
    (
        "interface Box {\n  send: Sampler | null;\n}\nasync function d(s: Sampler | null, box: Box): Promise<string> {\n  await pause(1);\n  box.send = s;\n  return 'stored';\n}\nexport function f(host: unknown): void {\n  onRequest(host, 'x', async (r: Req) => await d(null, { send: null }));\n}",
        &["d"],
        "src/main.ts:18:14: unsupported Promise-callable binding handed on from a kept function to anything but a kept call (an erased callee would call it without awaiting the coroutine): s",
    ),
    (
        "export async function e(host: unknown): Promise<string> {\n  return await createMessage(host, 'a', 'b');\n}",
        &[],
        "src/main.ts:14:10: unsupported await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row): await createMessage(host, 'a', 'b')",
    ),
];

fn refusal_lines(body: &str, kept: &[&str]) -> Vec<String> {
    let mut rows = vec!["k"];
    rows.extend_from_slice(kept);
    match compile(&format!("{BASE}{body}"), CALLBACK, &rows) {
        Ok(_) => vec!["COMPILED".to_string()],
        Err(lines) => lines,
    }
}

#[test]
fn refused_forms_are_named() {
    for (body, kept, want) in REFUSALS {
        let lines = refusal_lines(body, kept);
        if std::env::var("J103_UM3_PROBE").is_ok() {
            println!("CASE {kept:?}\n{body}\n=> {}\n", lines.join("\n=> "));
            continue;
        }
        assert!(
            lines.iter().any(|l| l == want),
            "for\n{body}\nwant {want}\ngot:\n{}",
            lines.join("\n")
        );
    }
}

/// What the refusals leave open: the chain marked kept; an async arrow a `const` holds handed over
/// as the callback; a kept function handing its sampler on, through a conditional, to a kept call;
/// a registration made inside a kept function.
#[test]
fn accepted_twins_compile() {
    for (body, kept) in [
        (
            "async function d(s: Sampler | null): Promise<string> {\n  if (s === null) {\n    return 'none';\n  }\n  const v = await s('a', 'b');\n  return `${v}`;\n}\nexport function f(host: unknown): void {\n  const sample = async (a: string, b: string): Promise<string | null> => await createMessage(host, a, b);\n  onRequest(host, 'x', async (r: Req) => await d(declared(host) ? sample : null));\n}\n",
            &["d"][..],
        ),
        (
            "export function f(host: unknown): void {\n  const s = async (r: Req): Promise<string> => await k(r);\n  onRequest(host, 'x', s);\n}\n",
            &[],
        ),
        (
            "async function d(s: Sampler | null): Promise<string> {\n  if (s === null) {\n    return 'none';\n  }\n  return `${await s('a', 'b')}`;\n}\nasync function e(s: Sampler | null, c: boolean): Promise<string> {\n  return await d(c ? s : null);\n}\nexport function f(host: unknown): void {\n  onRequest(host, 'x', async (r: Req) => await e(null, true));\n}\n",
            &["d", "e"][..],
        ),
        (
            "async function reg(host: unknown): Promise<string> {\n  onRequest(host, 'x', async (r: Req) => await k(r));\n  return await k({ name: 'y' });\n}\n",
            &["reg"][..],
        ),
    ] {
        let mut rows = vec!["k"];
        rows.extend_from_slice(kept);
        if let Err(lines) = compile(&format!("{BASE}{body}"), CALLBACK, &rows) {
            panic!("refused:\n{body}\n{}", lines.join("\n"));
        }
    }
}

/// A registration adapter reached through a namespace import (the subset takes `node:` namespaces only).
#[test]
fn namespace_registration_compiles() {
    let sdk = concat!(
        "[[adapter]]\nmodule = \"node:hostsdk\"\nname = \"onRequest\"\npy_name = \"on_request\"\n",
        "kind = \"function\"\nwhy = \"test\"\n[[async_callback]]\nmodule = \"node:hostsdk\"\n",
        "name = \"onRequest\"\nparam = 2\nwhy = \"test\"\n",
    );
    let body = "import * as sdk from 'node:hostsdk';\nexport function f(host: unknown): void {\n  sdk.onRequest(host, 'x', async (r: Req) => await k(r));\n  sdk.onRequest(host, 'y', k);\n}\n";
    let code = match compile(
        &format!("{BASE}{body}"),
        &format!("{CALLBACK}{sdk}"),
        &["k"],
    ) {
        Ok(modules) => modules[0].code.clone(),
        Err(lines) => panic!("refused:\n{}", lines.join("\n")),
    };
    for line in [
        "    async def _js_fn0(r=_JS_UNDEFINED, *_js_extra):",
        "    on_request(host, \"x\", _js_fn0)",
        "    on_request(host, \"y\", _k)",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
}

/// The host file's `[[async_callback]]` rows: each says why, names a parameter of a `function`
/// adapter row that answers no promise, once.
#[test]
fn callback_rows_are_checked() {
    let row = |name: &str, param: usize, why: &str| {
        format!(
            "[[async_callback]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\nparam = {param}\nwhy = \"{why}\"\n"
        )
    };
    for (rows, want) in [
        (
            row("onRequest", 2, " "),
            "async_callback onRequest of src/io.ts (param 2): no why",
        ),
        (
            format!("{}{}", row("onRequest", 2, "w"), row("onRequest", 2, "w")),
            "async_callback onRequest of src/io.ts (param 2): declared twice",
        ),
        (
            row("createMessage", 0, "w"),
            "async_callback createMessage of src/io.ts (param 0): a registration adapter answers no promise (its row says promise = true)",
        ),
        (
            row("serve", 1, "w"),
            "async_callback serve of src/io.ts (param 1): names no adapter row of kind function (a registration adapter is a function the host provides)",
        ),
    ] {
        let got = ts2py::host::Host::parse(&format!("{ROWS}{rows}"), &fixtures())
            .err()
            .unwrap_or_else(|| "parsed".to_string());
        assert_eq!(got, want);
    }
}
