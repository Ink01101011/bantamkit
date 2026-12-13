//! J103-UM5 (owner ruling 2026-12-13): kept EXPORTS under a private Python name, kept calls
//! across modules, and the generated sync public wrappers (SUBSET.md, *Kept exports*; RULES.md,
//! *J103-U*, UM5-1..UM5-7).
//!
//! An `[[async_kept]]` row may name an EXPORTED top-level function, or a public method of an
//! exported class, when it says what the Python public name is: `public = "boundary"` (a sync
//! `def` under the public name, generated beside the kept body, crossing into it through
//! `_js_run_sync`) or `public = "none"` (no public name). The kept body is `_js_kept_<name>`,
//! never in `__all__`: no Python public name is async. Another module of the call imports the
//! private name and awaits it for real from a kept function, a kept method or a host callback;
//! an erased caller is refused, naming the module. A module compiled in another call reaches it
//! through an adapter row, and the kept row there is the exporter's own: an `async def` adapter
//! with no kept row is a host-file error, not a guess.
//!
//! `chain_answers_like_node` runs `tests/fixtures/async_exports/` (the MCP GetPrompt chain's
//! shape across its three modules: `server.ts` -> `render.ts` -> `drafter.ts`) on Node and the
//! generated Python, each against its own host, and compares the log line by line. With
//! `TS2PY_MYPYC` set the same runs on a mypyc build. `checks.py` adds what Node has no
//! counterpart for.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const SERVER: &str = include_str!("fixtures/async_exports/server.ts");
const RENDER: &str = include_str!("fixtures/async_exports/render.ts");
const DRAFTER: &str = include_str!("fixtures/async_exports/drafter.ts");
const IO: &str = include_str!("fixtures/async_exports/io.ts");
const PY_DRIVER: &str = include_str!("fixtures/async_exports/driver.py");
const NODE_DRIVER: &str = include_str!("fixtures/async_exports/driver.mjs");
/// What Node answers, pinned.
const NODE: &str = include_str!("fixtures/async_exports/expected.node.txt");
/// What `checks.py` prints, on the pure and on the compiled build.
const CHECKS: &str = include_str!("fixtures/async_exports/expected.checks.txt");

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
why = "test: the host awaits the handler on its own loop while it serves other requests"
"#;

/// The fixture's kept rows: module, name, `public`.
const KEPT: [(&str, &str, &str); 10] = [
    ("drafter", "SamplingDrafter.ask", "boundary"),
    ("drafter", "EndpointDrafter.ask", "boundary"),
    ("drafter", "draft", "boundary"),
    ("drafter", "improve", "boundary"),
    ("drafter", "count", "none"),
    ("render", "approveProposal", ""),
    ("render", "approveTune", ""),
    ("render", "render", "boundary"),
    ("render", "status", "none"),
    ("server", "tick", ""),
];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_exports")
}

/// One row: `table` of `src/<module>.ts`, `public` when not empty.
fn row(table: &str, module: &str, name: &str, public: &str) -> String {
    let public = if public.is_empty() {
        String::new()
    } else {
        format!("public = \"{public}\"\n")
    };
    format!(
        "[[{table}]]\nmodule = \"src/{module}.ts\"\nname = \"{name}\"\n{public}why = \"test\"\n"
    )
}

fn kept(module: &str, name: &str, public: &str) -> String {
    row("async_kept", module, name, public)
}

fn fixture_rows() -> String {
    KEPT.iter().map(|(m, n, p)| kept(m, n, p)).collect()
}

fn host(rows: &str, dir: &Path) -> Result<ts2py::host::Host, String> {
    ts2py::host::Host::parse(&format!("{ROWS}{rows}"), dir)
}

fn options(rows: &str) -> ts2py::Options {
    let host = host(rows, &fixtures()).unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(modules: &[(&str, &str)], rows: &str) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    let sources: Vec<(String, &str)> = modules
        .iter()
        .map(|(name, text)| (format!("src/{name}.ts"), *text))
        .collect();
    let sources: Vec<(&str, &str)> = sources.iter().map(|(p, t)| (p.as_str(), *t)).collect();
    ts2py::compile_modules(&sources, &options(rows))
}

/// The lines a compile is refused with, or `COMPILED`.
fn lines(modules: &[(&str, &str)], rows: &str) -> Vec<String> {
    match compile(modules, rows) {
        Ok(_) => vec!["COMPILED".to_string()],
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

/// The fixture's three modules, compiled in one call: `server`, `render`, `drafter`.
fn the_modules() -> Vec<(String, String)> {
    let modules = compile(
        &[("server", SERVER), ("render", RENDER), ("drafter", DRAFTER)],
        &fixture_rows(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    ["server", "render", "drafter"]
        .iter()
        .zip(modules)
        .map(|(name, m)| (name.to_string(), m.code))
        .collect()
}

/// A package under `dir/pkg`: the runtime, the host's adapters (`adapters`, the adapter module's
/// text) and the compiled `modules`.
fn write_package(dir: &Path, rows: &str, source: &Path, modules: &[(String, String)]) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = host(rows, source).unwrap_or_else(|e| panic!("the test host parses: {e}"));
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
    for (name, code) in modules {
        std::fs::write(package.join(format!("{name}.py")), code).unwrap();
    }
}

fn package(dir: &Path) {
    write_package(dir, &fixture_rows(), &fixtures(), &the_modules());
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

/// Node runs the TypeScript itself: `files` under `dir/node`, each `./x.js` import read as
/// `./x.ts`, then `driver`.
fn run_node(dir: &Path, files: &[(&str, &str)], driver: &str) -> (String, String) {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    for (name, text) in files {
        let mut text = text.to_string();
        for (other, _) in files {
            text = text.replace(&format!("'./{other}.js'"), &format!("'./{other}.ts'"));
        }
        std::fs::write(node_dir.join(format!("{name}.ts")), text).unwrap();
    }
    std::fs::write(node_dir.join("run.mjs"), driver).unwrap();
    let out = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    (stdout(out, "node"), err)
}

fn run_fixture_node(dir: &Path) -> (String, String) {
    run_node(
        dir,
        &[
            ("server", SERVER),
            ("render", RENDER),
            ("drafter", DRAFTER),
            ("io", IO),
        ],
        NODE_DRIVER,
    )
}

fn compare(py: &str, js: &str) {
    assert_eq!(js.lines().count(), 20, "{js}");
    for (p, j) in py.lines().zip(js.lines()) {
        assert_eq!(p, j, "the generated Python differs from Node");
    }
    assert_eq!(py, js);
}

#[test]
fn chain_answers_like_node() {
    let dir = scratch("j103-um5-host");
    package(&dir);
    let (py, py_err) = run_python(&dir, PY_DRIVER);
    let (js, js_err) = run_fixture_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM5_OUT") {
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

#[test]
fn checks_hold_on_python_alone() {
    let dir = scratch("j103-um5-checks");
    package(&dir);
    let got = run_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM5_OUT") {
        std::fs::write(Path::new(&out).join("checks.txt"), &got).unwrap();
    }
    assert_eq!(got, CHECKS);
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version): the runtime and
/// the three modules compiled, answering as Node and as the pure build. A kept export is a
/// compiled coroutine function under its private name, imported by another compiled module.
#[test]
fn chain_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-um5-mypyc");
    package(&dir);
    std::fs::write(
        dir.join("mypy.ini"),
        "[mypy]\nignore_missing_imports = True\nfollow_imports = silent\n",
    )
    .unwrap();
    let build = Command::new(&mypyc)
        .args([
            "pkg/_ts2py_runtime.py",
            "pkg/server.py",
            "pkg/render.py",
            "pkg/drafter.py",
        ])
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
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as rt, server as m, render as r, drafter as d\nprint([x.__file__.endswith('.py') for x in (rt, m, r, d)], type(d._js_kept_draft).__name__, type(d.SamplingDrafter.__dict__['_js_kept_ask']).__name__)\n",
    );
    if let Ok(out) = std::env::var("J103_UM5_OUT") {
        std::fs::write(Path::new(&out).join("mypyc.where.txt"), &where_).unwrap();
    }
    assert!(
        where_.starts_with("[False, False, False, False] "),
        "the build is not the one imported: {where_}"
    );
    let (py, py_err) = run_python(&dir, PY_DRIVER);
    let checks = run_checks(&dir);
    let (js, _) = run_fixture_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM5_OUT") {
        std::fs::write(Path::new(&out).join("host.mypyc.txt"), &py).unwrap();
        std::fs::write(Path::new(&out).join("checks.mypyc.txt"), &checks).unwrap();
    }
    assert!(!py_err.contains("never retrieved"), "{py_err}");
    compare(&py, &js);
    assert_eq!(checks, CHECKS);
}

/// The names a module's text defines at its top level, or as methods of its classes, with
/// `async def`: `name` or `Class.name`.
fn async_defs(code: &str) -> Vec<String> {
    let mut class = String::new();
    let mut found = Vec::new();
    for line in code.lines() {
        if let Some(rest) = line.strip_prefix("class ") {
            class = rest.split(['(', ':']).next().unwrap().to_string();
        } else if let Some(rest) = line.strip_prefix("async def ") {
            class.clear();
            found.push(rest.split('(').next().unwrap().to_string());
        } else if line.starts_with("def ") {
            // An `async def` inside a function is a local, no name of the module.
            class.clear();
        } else if let Some(rest) = line.strip_prefix("    async def ")
            && !class.is_empty()
        {
            found.push(format!("{class}.{}", rest.split('(').next().unwrap()));
        }
    }
    found
}

/// The emitted forms. A kept export's body is `async def _js_kept_<name>`; its public name, when
/// the row says `boundary`, a `def` that crosses at `_js_run_sync`; an importer imports the
/// private name (a renamed import under `_js_kept_<local>`) and awaits it for real; a call through
/// the interface goes through `_js_invoke_kept`, which finds the private kept body. `__all__`
/// holds no private name, and no `async def` of any module has a public name.
#[test]
fn kept_export_emission() {
    let modules = the_modules();
    if std::env::var("J103_UM5_DUMP").is_ok() {
        for (name, code) in &modules {
            println!("# {name}\n{code}");
        }
    }
    let wanted: [(&str, &[&str]); 3] = [
        (
            "server",
            &[
                "from .render import _js_kept_render as _js_kept_render_skill_propose, _js_kept_status",
                "__all__ = [\"FixtureError\", \"build_server\"]",
                "        text = (await _js_await(_js_start(_js_kept_render_skill_propose(_js_get(req, \"action\"), _js_get(req, \"text\"), _js_get(req, \"endpoint\"), sample if _js_truthy(declared(host)) else None))))",
                "        return (await _js_await(_js_start(_js_kept_status(_js_get(req, \"name\"), _js_get(req, \"turns\")))))",
                "def build_server(host):",
            ],
        ),
        (
            "render",
            &[
                "from .drafter import _js_kept_count, _js_kept_draft, _js_kept_improve, EndpointDrafter, HostAgentDrafter, note, SamplingDrafter",
                "__all__ = [\"render\"]",
                "async def _approve_proposal(target, endpoint, sampler):",
                "        chain.append(SamplingDrafter(sampler))",
                "    out = (await _js_await(_js_start(_js_kept_draft(target, chain))))",
                "    out = (await _js_await(_js_start(_js_kept_improve([\"narrow\", \"widen\"], target, chain))))",
                "async def _js_kept_render(action_in, target_in, endpoint, sampler=_JS_UNDEFINED):",
                "def render(action_in, target_in, endpoint, sampler=_JS_UNDEFINED):",
                "    return _js_run_sync(_js_kept_render(action_in, target_in, endpoint, sampler))",
                "async def _js_kept_status(name, turns):",
                "        n = _js_add(n, (await _js_await(_js_start(_js_kept_count(name, i)))))",
            ],
        ),
        (
            "drafter",
            &[
                "__all__ = [\"DRAFT_SYSTEM\", \"EndpointDrafter\", \"HostAgentDrafter\", \"IMPROVE_SYSTEM\", \"SamplingDrafter\", \"Unreachable\", \"default_chain\", \"draft\", \"improve\", \"log_line\", \"note\"]",
                "    _js_held: _ClassVar[frozenset[str]] = frozenset({\"send\"})",
                "    async def _js_kept_ask(self, system, user):",
                "        answer = (await _js_await(_js_started(self.send(system, user))))",
                "    def ask(self, system, user):",
                "        return _js_run_sync(self._js_kept_ask(system, user))",
                "        answer = (await _js_await(_js_start(_js_invoke(self.client, \"complete\", system, user))))",
                "def default_chain(send=_JS_UNDEFINED, endpoint=_JS_UNDEFINED, host_agent=_JS_UNDEFINED):",
                "async def _js_kept_draft(text, chain):",
                "            answer = (await _js_await(_js_start(_js_invoke_kept(d, \"ask\", DRAFT_SYSTEM, text))))",
                "def draft(text, chain):",
                "    return _js_run_sync(_js_kept_draft(text, chain))",
                "async def _js_kept_improve(kinds, text, chain):",
                "def improve(kinds, text, chain):",
                "    return _js_run_sync(_js_kept_improve(kinds, text, chain))",
                "async def _js_kept_count(name, i):",
            ],
        ),
    ];
    let mut public_async = Vec::new();
    let mut crossings = Vec::new();
    for ((name, code), (wanted_name, wanted_lines)) in modules.iter().zip(wanted) {
        assert_eq!(name, wanted_name);
        for line in wanted_lines {
            assert!(
                code.lines().any(|l| l == *line),
                "missing `{line}`:\n{code}"
            );
        }
        for def in async_defs(code) {
            if !def.split('.').next_back().unwrap().starts_with('_') {
                public_async.push(format!("{name}.{def}"));
            }
        }
        crossings.push(code.matches("_js_run_sync(").count());
        let all = code.lines().find(|l| l.starts_with("__all__")).unwrap();
        assert!(!all.contains("_js_kept"), "{all}");
    }
    // No Python public name is async: every `async def` of the three modules has a private name.
    assert_eq!(public_async, Vec::<String>::new());
    // The crossings are the generated wrappers alone: `render`; `draft`, `improve`, two `ask`s.
    assert_eq!(crossings, vec![0, 1, 4]);
    // `public = "none"`: `count` and `status` have no public `def`.
    for (name, code) in &modules {
        for def in ["def count(", "def status("] {
            assert!(!code.lines().any(|l| l.starts_with(def)), "{name}: {def}");
        }
    }
}

/// `J103_UM5_PACKAGE=<dir>` writes the fixture's package there (for a reader, or a hand build).
#[test]
fn dump_package() {
    if let Ok(dir) = std::env::var("J103_UM5_PACKAGE") {
        package(Path::new(&dir));
    }
}

/// Module `a` of the refusal cases: an exported kept function.
const A: &str = "import { pause } from './io.js';\nexport async function k(n: number): Promise<number> {\n  return await pause(n);\n}\n";
/// An exported class with a public kept method.
const E: &str = "import { pause } from './io.js';\nexport class E {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n";
/// Module `b`: an exported async function awaiting `a`'s kept export.
const B: &str = "import { k } from './a.js';\nexport async function e(): Promise<number> {\n  return await k(1);\n}\n";

/// Each case: the modules after `io`, the rows, the line it is refused with; then the rows (or
/// the modules) of its accepted twin.
struct Case {
    modules: &'static [(&'static str, &'static str)],
    rows: &'static [(&'static str, &'static str, &'static str, &'static str)],
    want: &'static str,
    twin_modules: &'static [(&'static str, &'static str)],
    twin_rows: &'static [(&'static str, &'static str, &'static str, &'static str)],
}

const AK: (&str, &str, &str, &str) = ("async_kept", "a", "k", "boundary");

const CASES: &[Case] = &[
    // UM5-1: an exported kept function says what its public name is.
    Case {
        modules: &[("a", A)],
        rows: &[("async_kept", "a", "k", "")],
        want: "src/a.ts:2:8: unsupported async_kept row for an exported function with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async function k(n: number): Promise<number> { ...",
        twin_modules: &[("a", A)],
        twin_rows: &[AK],
    },
    Case {
        modules: &[("a", A)],
        rows: &[("async_kept", "a", "k", "")],
        want: "src/a.ts:2:8: unsupported async_kept row for an exported function with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async function k(n: number): Promise<number> { ...",
        twin_modules: &[("a", A)],
        twin_rows: &[("async_kept", "a", "k", "none")],
    },
    // UM5-1: so does a public method of an exported class.
    Case {
        modules: &[("a", E)],
        rows: &[("async_kept", "a", "E.go", "")],
        want: "src/a.ts:3:3: unsupported async_kept row for a public method of an exported class with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async go(): Promise<number> { ...",
        twin_modules: &[("a", E)],
        twin_rows: &[("async_kept", "a", "E.go", "boundary")],
    },
    Case {
        modules: &[("a", E)],
        rows: &[("async_kept", "a", "E.go", "")],
        want: "src/a.ts:3:3: unsupported async_kept row for a public method of an exported class with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async go(): Promise<number> { ...",
        twin_modules: &[("a", E)],
        twin_rows: &[("async_kept", "a", "E.go", "none")],
    },
    // UM5-1: `public` says nothing of a name Python never had.
    Case {
        modules: &[(
            "a",
            "import { pause } from './io.js';\nasync function k(n: number): Promise<number> {\n  return await pause(n);\n}\n",
        )],
        rows: &[AK],
        want: "src/a.ts:2:1: unsupported async_kept row with a public field for a function that is not exported (it has no Python public name): async function k(n: number): Promise<number> { ...",
        twin_modules: &[(
            "a",
            "import { pause } from './io.js';\nasync function k(n: number): Promise<number> {\n  return await pause(n);\n}\n",
        )],
        twin_rows: &[("async_kept", "a", "k", "")],
    },
    Case {
        modules: &[(
            "a",
            "import { pause } from './io.js';\nexport class E {\n  private async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        )],
        rows: &[("async_kept", "a", "E.go", "boundary")],
        want: "src/a.ts:3:3: unsupported async_kept row with a public field for a method that is private or whose class is not exported (it has no Python public name): private async go(): Promise<number> { ...",
        twin_modules: &[(
            "a",
            "import { pause } from './io.js';\nexport class E {\n  private async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        )],
        twin_rows: &[("async_kept", "a", "E.go", "")],
    },
    Case {
        modules: &[(
            "a",
            "import { pause } from './io.js';\nclass E {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        )],
        rows: &[("async_kept", "a", "E.go", "none")],
        want: "src/a.ts:3:3: unsupported async_kept row with a public field for a method that is private or whose class is not exported (it has no Python public name): async go(): Promise<number> { ...",
        twin_modules: &[(
            "a",
            "import { pause } from './io.js';\nclass E {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        )],
        twin_rows: &[("async_kept", "a", "E.go", "")],
    },
    // UM5-1: exported where it is declared, where the row's wrapper is generated.
    Case {
        modules: &[(
            "a",
            "import { pause } from './io.js';\nasync function k(n: number): Promise<number> {\n  return await pause(n);\n}\nexport { k };\n",
        )],
        rows: &[AK],
        want: "src/a.ts:2:1: unsupported async_kept row for a function or a class exported through an export list (export it where it is declared): async function k(n: number): Promise<number> { ...",
        twin_modules: &[("a", A)],
        twin_rows: &[AK],
    },
    Case {
        modules: &[(
            "a",
            "import { pause } from './io.js';\nclass E {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\nexport { E };\n",
        )],
        rows: &[("async_kept", "a", "E.go", "boundary")],
        want: "src/a.ts:3:3: unsupported async_kept row for a function or a class exported through an export list (export it where it is declared): async go(): Promise<number> { ...",
        twin_modules: &[("a", E)],
        twin_rows: &[("async_kept", "a", "E.go", "boundary")],
    },
    // UM5-2: an erased function awaiting another module's kept export: UM1's sentence, naming
    // the module. The caller kept, or a boundary, is the twin.
    Case {
        modules: &[("a", A), ("b", B)],
        rows: &[AK],
        want: "src/b.ts:3:10: unsupported await of a kept async function of src/a.ts in an erased function (give the caller an async_kept or an async_boundary row): await k(1)",
        twin_modules: &[("a", A), ("b", B)],
        twin_rows: &[AK, ("async_boundary", "b", "e", "")],
    },
    Case {
        modules: &[("a", A), ("b", B)],
        rows: &[AK],
        want: "src/b.ts:3:10: unsupported await of a kept async function of src/a.ts in an erased function (give the caller an async_kept or an async_boundary row): await k(1)",
        twin_modules: &[("a", A), ("b", B)],
        twin_rows: &[AK, ("async_kept", "b", "e", "boundary")],
    },
    // UM5-2: a plain call (no await) of an imported kept export, from an erased function and
    // from a kept one.
    Case {
        modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nexport function e(): number {\n  k(1);\n  return 1;\n}\n",
            ),
        ],
        rows: &[AK],
        want: "src/b.ts:3:3: unsupported call of a kept async function anywhere but as the operand of await in a kept or boundary function: k(1)",
        twin_modules: &[("a", A), ("b", B)],
        twin_rows: &[AK, ("async_boundary", "b", "e", "")],
    },
    Case {
        modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nasync function e(): Promise<number> {\n  await k(1);\n  return k(2);\n}\n",
            ),
        ],
        rows: &[AK, ("async_kept", "b", "e", "")],
        want: "src/b.ts:4:10: unsupported call of a kept async function anywhere but as the operand of await in a kept or boundary function: k(2)",
        twin_modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nasync function e(): Promise<number> {\n  await k(1);\n  return await k(2);\n}\n",
            ),
        ],
        twin_rows: &[AK, ("async_kept", "b", "e", "")],
    },
    // UM5-2: a kept export is imported from the module that declares it: no re-export, by
    // `export ... from` or by an export list (either would publish the private kept body).
    Case {
        modules: &[("a", A), ("b", "export { k } from './a.js';\n")],
        rows: &[AK],
        want: "src/b.ts:1:10: unsupported re-export of a kept async function (a module that awaits it imports it from the module that declares it): k",
        twin_modules: &[
            (
                "a",
                "export function k(n: number): number {\n  return n;\n}\n",
            ),
            ("b", "export { k } from './a.js';\n"),
        ],
        twin_rows: &[],
    },
    Case {
        modules: &[
            ("a", A),
            ("b", "import { k } from './a.js';\nexport { k };\n"),
        ],
        rows: &[AK],
        want: "src/b.ts:2:10: unsupported re-export of a kept async function (a module that awaits it imports it from the module that declares it): k",
        twin_modules: &[
            (
                "a",
                "export function k(n: number): number {\n  return n;\n}\n",
            ),
            ("b", "import { k } from './a.js';\nexport { k };\n"),
        ],
        twin_rows: &[],
    },
    // UM5-2: an imported kept export read as a value (it would be the coroutine function), and
    // handed to a host as its callback.
    Case {
        modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nasync function e(): Promise<number> {\n  const f = k;\n  return (await k(1)) + (await f(2));\n}\n",
            ),
        ],
        rows: &[AK, ("async_kept", "b", "e", "")],
        want: "src/b.ts:3:13: unsupported async function used as a value (it may only be called, as the operand of await): k",
        twin_modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nasync function e(): Promise<number> {\n  return (await k(1)) + (await k(2));\n}\n",
            ),
        ],
        twin_rows: &[AK, ("async_kept", "b", "e", "")],
    },
    Case {
        modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nimport { onRequest } from './io.js';\nexport function reg(h: unknown): void {\n  onRequest(h, 'x', k);\n}\n",
            ),
        ],
        rows: &[AK],
        want: "src/b.ts:4:21: unsupported host callback that is not an async arrow, an async arrow held in a const or a kept async function (the host awaits what it is handed): k",
        twin_modules: &[
            ("a", A),
            (
                "b",
                "import { k } from './a.js';\nimport { onRequest } from './io.js';\nexport function reg(h: unknown): void {\n  onRequest(h, 'x', async (n: number) => await k(n));\n}\n",
            ),
        ],
        twin_rows: &[AK],
    },
    // UM5-2: a method of another module's exported class, awaited from an erased function.
    Case {
        modules: &[
            ("a", E),
            (
                "b",
                "import { E } from './a.js';\nexport async function run(): Promise<number> {\n  return await new E().go();\n}\n",
            ),
        ],
        rows: &[("async_kept", "a", "E.go", "boundary")],
        want: "src/b.ts:3:10: unsupported await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row): await new E().go()",
        twin_modules: &[
            ("a", E),
            (
                "b",
                "import { E } from './a.js';\nexport async function run(): Promise<number> {\n  return await new E().go();\n}\n",
            ),
        ],
        twin_rows: &[
            ("async_kept", "a", "E.go", "boundary"),
            ("async_boundary", "b", "run", ""),
        ],
    },
];

fn rows_of(rows: &[(&str, &str, &str, &str)]) -> String {
    rows.iter().map(|(t, m, n, p)| row(t, m, n, p)).collect()
}

#[test]
fn refused_forms_are_named() {
    for case in CASES {
        let got = lines(case.modules, &rows_of(case.rows));
        if std::env::var("J103_UM5_PROBE").is_ok() {
            println!("CASE {:?}\n=> {}\n", case.rows, got.join("\n=> "));
            continue;
        }
        assert!(
            got.iter().any(|l| l == case.want),
            "for {:?}\nwant {}\ngot:\n{}",
            case.modules,
            case.want,
            got.join("\n")
        );
    }
}

#[test]
fn accepted_twins_compile() {
    for case in CASES {
        let got = lines(case.twin_modules, &rows_of(case.twin_rows));
        assert_eq!(
            got,
            vec!["COMPILED".to_string()],
            "for {:?} {:?}",
            case.twin_modules,
            case.twin_rows
        );
    }
}

/// The host file's `public` field: one of two words, on `[[async_kept]]` rows alone.
#[test]
fn public_field_is_checked() {
    let cases = [
        (
            kept("a", "k", "sync"),
            "async_kept k of src/a.ts: public must be \"boundary\" or \"none\", not \"sync\"",
        ),
        (
            row("async_boundary", "a", "k", "boundary"),
            "async_boundary k of src/a.ts: public is a field of async_kept rows (a boundary is the public sync name itself)",
        ),
    ];
    for (rows, want) in cases {
        let line = host(&rows, &fixtures())
            .err()
            .unwrap_or_else(|| "parsed".to_string());
        assert_eq!(line, want);
    }
    for public in ["boundary", "none", ""] {
        assert!(
            host(&kept("a", "k", public), &fixtures()).is_ok(),
            "{public}"
        );
    }
}

/// The exporter, compiled in a call of its own.
const FIRST: &str = "import { pause } from './io.js';\nexport async function twice(n: number): Promise<number> {\n  return (await pause(n)) * 2;\n}\nexport class Twicer {\n  async go(n: number): Promise<number> {\n    return (await pause(n)) * 2;\n  }\n}\n";
/// The importer, compiled in another call: `./first.js` is no module of that call, so `twice`
/// reaches it through an adapter row.
const SECOND: &str = "import { Twicer, twice } from './first.js';\nimport { pause } from './io.js';\nasync function go(n: number): Promise<number> {\n  return (await twice(n)) + (await pause(1));\n}\nexport async function run(n: number): Promise<number> {\n  return await go(n);\n}\nasync function goMethod(t: Twicer, n: number): Promise<number> {\n  return (await t.go(n)) + (await pause(1));\n}\nexport async function runMethod(n: number): Promise<number> {\n  return await goMethod(new Twicer(), n);\n}\n";
/// The adapter the second call reaches `twice` through: the exporter's private kept body.
const TWICE_ADAPTER: &str = "\n\nasync def twice(n):\n    from .first import _js_kept_twice\n\n    return await _js_kept_twice(n)\n\n\ndef __getattr__(name):\n    if name == \"Twicer\":\n        from .first import Twicer\n\n        return Twicer\n    raise AttributeError(name)\n";
const TWICE_ROW: &str = "[[adapter]]\nmodule = \"src/first.ts\"\nname = \"twice\"\npy_name = \"twice\"\nkind = \"function\"\npromise = true\nwhy = \"test: the kept export of another compile call\"\n[[adapter]]\nmodule = \"src/first.ts\"\nname = \"Twicer\"\npy_name = \"Twicer\"\nkind = \"class\"\nmethods = [\"go\"]\nwhy = \"test: the exported class of another compile call\"\n";

/// The adapter module of the two-call cases: the fixture's, and `twice` as `text` defines it.
fn two_call_source(name: &str, text: &str) -> PathBuf {
    let dir = scratch(name);
    let source = std::fs::read_to_string(fixtures().join("adapters.py")).unwrap();
    std::fs::write(dir.join("adapters.py"), format!("{source}{text}")).unwrap();
    dir
}

fn compile_with(
    modules: &[(&str, &str)],
    rows: &str,
    source: &Path,
) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    let host = host(rows, source).map_err(|e| vec![e])?;
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    };
    let sources: Vec<(String, &str)> = modules
        .iter()
        .map(|(name, text)| (format!("src/{name}.ts"), *text))
        .collect();
    let sources: Vec<(&str, &str)> = sources.iter().map(|(p, t)| (p.as_str(), *t)).collect();
    ts2py::compile_modules(&sources, &options)
}

/// UM5-2, across compile calls. ONE host file serves both calls: the exporter's kept row (with
/// its `public`) is the row the importing call reads, through the adapter row of the same module.
/// The importer awaits the adapter for real; both calls' modules run together as Node runs the
/// TypeScript.
#[test]
fn kept_export_of_another_compile_call() {
    let source = two_call_source("j103-um5-calls-src", TWICE_ADAPTER);
    let rows = format!(
        "{TWICE_ROW}{}{}{}{}{}{}",
        kept("first", "twice", "boundary"),
        kept("first", "Twicer.go", "boundary"),
        kept("second", "go", ""),
        row("async_boundary", "second", "run", ""),
        kept("second", "goMethod", ""),
        row("async_boundary", "second", "runMethod", "")
    );
    let first = compile_with(&[("first", FIRST)], &rows, &source)
        .unwrap_or_else(|l| panic!("the exporter's call: {}", l.join("\n")));
    let second = compile_with(&[("second", SECOND)], &rows, &source)
        .unwrap_or_else(|l| panic!("the importer's call: {}", l.join("\n")));
    for line in [
        "from ._ts2py_adapters import pause, twice, Twicer",
        "    return _js_add((await _js_await(_js_start(_js_invoke_kept(t, \"go\", n)))), (await _js_await(_js_start(pause(1)))))",
        "    return _js_add((await twice(n)), (await pause(1)))",
        "def run(n):",
    ] {
        assert!(
            second[0].code.lines().any(|l| l == line),
            "missing `{line}`:\n{}",
            second[0].code
        );
    }
    // A kept row's `module` is the END of a path: the exporter's row (`src/first.ts`) serves a
    // call whose paths are longer (`deep/src/second.ts`, its adapter rows naming `deep/src/...`).
    let deep_rows = format!("{ROWS}{rows}")
        .replace("\"src/io.ts\"", "\"deep/src/io.ts\"")
        .replace(
            "module = \"src/first.ts\"\nname = \"twice\"\npy_name",
            "module = \"deep/src/first.ts\"\nname = \"twice\"\npy_name",
        )
        .replace(
            "module = \"src/first.ts\"\nname = \"Twicer\"\npy_name",
            "module = \"deep/src/first.ts\"\nname = \"Twicer\"\npy_name",
        );
    assert!(deep_rows.contains("module = \"src/first.ts\"\nname = \"twice\"\npublic"));
    assert!(deep_rows.contains("module = \"src/first.ts\"\nname = \"Twicer.go\"\npublic"));
    let deep_host =
        ts2py::host::Host::parse(&deep_rows, &source).unwrap_or_else(|e| panic!("deep rows: {e}"));
    let deep = ts2py::compile_modules(
        &[("deep/src/second.ts", SECOND)],
        &ts2py::Options {
            runtime_module: Some("._ts2py_runtime".to_string()),
            host: Arc::new(deep_host),
            ..ts2py::Options::default()
        },
    )
    .unwrap_or_else(|l| panic!("the deep call: {}", l.join("\n")));
    assert_eq!(
        deep[0].code.lines().skip(2).collect::<Vec<_>>(),
        second[0]
            .code
            .replace("`src/second.ts`", "`deep/src/second.ts`")
            .lines()
            .skip(2)
            .collect::<Vec<_>>()
    );
    // A call whose host file holds no row for the class's method reaches the PUBLIC name, the
    // sync wrapper, by an erased call: the right answer either way.
    let third_text = "import { Twicer } from './first.js';\nexport async function plain(n: number): Promise<number> {\n  return await new Twicer().go(n);\n}\n";
    let third = compile_with(
        &[("third", third_text)],
        &format!("{TWICE_ROW}{}", kept("first", "twice", "boundary")),
        &source,
    )
    .unwrap_or_else(|l| panic!("the rowless call: {}", l.join("\n")));
    assert!(
        third[0]
            .code
            .lines()
            .any(|l| l == "    return _js_invoke(Twicer(), \"go\", n)"),
        "{}",
        third[0].code
    );
    let dir = scratch("j103-um5-calls");
    write_package(
        &dir,
        &rows,
        &source,
        &[
            ("first".to_string(), first[0].code.clone()),
            ("second".to_string(), second[0].code.clone()),
            ("third".to_string(), third[0].code.clone()),
        ],
    );
    let (py, py_err) = run_python(
        &dir,
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import first, second, third\nprint(second.run(3), first.twice(4), second.run_method(5), first.Twicer().go(6), third.plain(7))\n",
    );
    let (js, _) = run_node(
        &dir,
        &[
            ("first", FIRST),
            ("second", SECOND),
            ("third", third_text),
            ("io", IO),
        ],
        "const first = await import(new URL('./first.ts', import.meta.url));\nconst second = await import(new URL('./second.ts', import.meta.url));\nconst third = await import(new URL('./third.ts', import.meta.url));\nconsole.log(await second.run(3), await first.twice(4), await second.runMethod(5), await new first.Twicer().go(6), await third.plain(7));\n",
    );
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_dir_all(&source).unwrap();
    assert!(!py_err.contains("was never awaited"), "{py_err}");
    assert_eq!(js, "7 8 11 12 14\n");
    assert_eq!(py, js);
}

/// UM5-2: a compile call that cannot see the exporter's row is refused, not guessed. The adapter
/// module's `async def` with no `[[async_kept]]` row is a host-file error (an erased call would
/// drop its coroutine); so is the row over a `def`. A `def` adapter with no row stays what it
/// was: an erased call.
#[test]
fn unseen_exporter_row_is_refused() {
    let source = two_call_source("j103-um5-unseen-src", TWICE_ADAPTER);
    let no_row = format!(
        "{TWICE_ROW}{}{}",
        kept("second", "go", ""),
        row("async_boundary", "second", "run", "")
    );
    let got = compile_with(&[("second", SECOND)], &no_row, &source).err();
    let sync_source = two_call_source(
        "j103-um5-unseen-sync",
        "\n\ndef twice(n):\n    return n * 2\n",
    );
    let over_def = compile_with(
        &[("second", SECOND)],
        &format!("{no_row}{}", kept("first", "twice", "boundary")),
        &sync_source,
    )
    .err();
    let erased = compile_with(
        &[(
            "second",
            "import { twice } from './first.js';\nexport async function run(n: number): Promise<number> {\n  return await twice(n);\n}\n",
        )],
        TWICE_ROW,
        &sync_source,
    );
    std::fs::remove_dir_all(&source).unwrap();
    std::fs::remove_dir_all(&sync_source).unwrap();
    assert_eq!(
        got,
        Some(vec!["adapter twice of src/first.ts: the adapter module defines async def twice(...) and no async_kept row names it (an erased call would drop its coroutine: give it the row, or for a kept export compiled in another call the exporter's row)".to_string()])
    );
    assert_eq!(
        over_def,
        Some(vec![
            "async_kept twice of src/first.ts: the adapter module defines no top-level async def twice(...)"
                .to_string()
        ])
    );
    let erased = erased.unwrap_or_else(|l| panic!("the erased twin: {}", l.join("\n")));
    assert!(
        erased[0].code.lines().any(|l| l == "    return twice(n)"),
        "{}",
        erased[0].code
    );
}

/// UM5-3: a wrapper hands on every parameter by position, a default or an optional one as the
/// caller left it (`undefined` when omitted, so the kept body's own default applies), for a
/// function and for a method; and a kept export across a cyclic import is imported late, as any
/// name is.
#[test]
fn wrappers_hand_on_parameters() {
    let a = "import { pause } from './io.js';\nimport { two } from './b.js';\nexport async function k(a: number, b: number = 2, c?: string): Promise<string> {\n  return `${(await pause(a)) + b + two()} ${c}`;\n}\nexport async function k0(): Promise<number> {\n  return await pause(4);\n}\nexport class E {\n  async go(a: number, b: string = 'x,y', c?: string): Promise<string> {\n    return `${await pause(a)} ${b} ${c}`;\n  }\n  async g0(): Promise<number> {\n    return await pause(4);\n  }\n  async gn(): Promise<number> {\n    return await pause(6);\n  }\n}\nexport async function viaNone(): Promise<number> {\n  return await new E().gn();\n}\n";
    let b = "import { k } from './a.js';\nexport function two(): number {\n  return 2;\n}\nexport async function e(): Promise<string> {\n  return await k(1);\n}\n";
    let rows = format!(
        "{}{}{}{}{}{}{}",
        kept("a", "k", "boundary"),
        kept("a", "k0", "boundary"),
        kept("a", "E.go", "boundary"),
        kept("a", "E.g0", "boundary"),
        kept("a", "E.gn", "none"),
        kept("a", "viaNone", "boundary"),
        kept("b", "e", "boundary")
    );
    let modules = compile(&[("a", a), ("b", b)], &rows)
        .unwrap_or_else(|l| panic!("refused:\n{}", l.join("\n")));
    for line in [
        "def k(a, b=_JS_UNDEFINED, c=_JS_UNDEFINED):",
        "    return _js_run_sync(_js_kept_k(a, b, c))",
        "def k0():",
        "    return _js_run_sync(_js_kept_k0())",
        "    def go(self, a, b=_JS_UNDEFINED, c=_JS_UNDEFINED):",
        "        return _js_run_sync(self._js_kept_go(a, b, c))",
        "    def g0(self):",
        "        return _js_run_sync(self._js_kept_g0())",
        "    async def _js_kept_gn(self):",
        "    return (await _js_await(_js_start(_js_invoke_kept(E(), \"gn\"))))",
    ] {
        assert!(
            modules[0].code.lines().any(|l| l == line),
            "missing `{line}`:\n{}",
            modules[0].code
        );
    }
    // `public = "none"` on a method: no `def gn` beside the private kept body.
    assert!(
        !modules[0]
            .code
            .lines()
            .any(|l| l.starts_with("    def gn(")),
        "{}",
        modules[0].code
    );
    assert!(
        modules[1]
            .code
            .lines()
            .any(|l| l == "from .a import _js_kept_k  # noqa: E402"),
        "{}",
        modules[1].code
    );
    let dir = scratch("j103-um5-params");
    write_package(
        &dir,
        &rows,
        &fixtures(),
        &[
            ("a".to_string(), modules[0].code.clone()),
            ("b".to_string(), modules[1].code.clone()),
        ],
    );
    let (py, _) = run_python(
        &dir,
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import b, a\nprint(a.k(1), '|', a.k(1, 5), '|', a.k(1, 5, 'z'), '|', a.k0(), '|', a.E().go(1), '|', a.E().go(1, 'q', 'r'), '|', a.E().g0(), '|', b.e(), '|', a.via_none())\n",
    );
    let (js, _) = run_node(
        &dir,
        &[("a", a), ("b", b), ("io", IO)],
        "const a = await import(new URL('./a.ts', import.meta.url));\nconst b = await import(new URL('./b.ts', import.meta.url));\nconsole.log(await a.k(1), '|', await a.k(1, 5), '|', await a.k(1, 5, 'z'), '|', await a.k0(), '|', await new a.E().go(1), '|', await new a.E().go(1, 'q', 'r'), '|', await new a.E().g0(), '|', await b.e(), '|', await a.viaNone());\n",
    );
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(
        js,
        "5 undefined | 8 undefined | 8 z | 4 | 1 x,y undefined | 1 q r | 4 | 5 undefined | 6\n"
    );
    assert_eq!(py, js);
}

/// The head of every escape case: `probe.ts` beside the fixture's `drafter.ts`, with the two
/// untyped doors a value may leave through.
const PROBE_HEAD: &str = "import { SamplingDrafter, draft } from './drafter.js';\nimport type { Sampler } from './drafter.js';\nfunction grab(o: unknown, key: string): unknown {\n  return (o as Record<string, unknown>)[key];\n}\nfunction call(f: unknown): string {\n  return typeof f;\n}\n";
const PROBE_TAIL: &str =
    "export async function run(s: Sampler): Promise<string> {\n  return await go(s);\n}\n";

/// What an escape case must do: be refused at compile time with a line, raise in Python with a
/// message, or answer as Node.
enum Escape {
    Refused(&'static str),
    Raises(&'static str),
    Same(&'static str),
}

/// The reviewer's escape class (J103-UR F1), probed across the module boundary: a coroutine
/// function, a held Promise-callable binding or a private kept body of ANOTHER module's export
/// reaching erased code or an untyped read. Each body is `go`, a kept function of `probe.ts`.
const ESCAPES: &[(&str, Escape)] = &[
    // The held sampler of another module's class, read through an untyped door.
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('w', 'w');\n  const f = grab(d, 'send') as Sampler;\n  return `${await f('a', 'b')}`;\n",
        Escape::Raises(
            "ts2py: reading 'send' of SamplingDrafter, a member holding a Promise-callable binding for its kept methods, anywhere but in those kept methods is outside the subset",
        ),
    ),
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('w', 'w');\n  const f = (d as unknown as Record<string, Sampler>)['send'];\n  return `${await f('a', 'b')}`;\n",
        Escape::Raises(
            "ts2py: reading 'send' of SamplingDrafter, a member holding a Promise-callable binding for its kept methods, anywhere but in those kept methods is outside the subset",
        ),
    ),
    // The same, read by its name from another module's kept body.
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('w', 'w');\n  const { send } = d;\n  return `${await send!('a', 'b')}`;\n",
        Escape::Refused(
            "src/probe.ts:12:11: unsupported async member read as a value (it may only be called, as the operand of await): send",
        ),
    ),
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('w', 'w');\n  return JSON.stringify(d);\n",
        Escape::Raises("ts2py: JSON.stringify of SamplingDrafter is outside the subset"),
    ),
    // The kept method read as a value through an untyped door.
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('w', 'w');\n  const m = grab(d, 'ask');\n  return typeof m;\n",
        Escape::Raises("ts2py: reading the method 'ask' as a value is outside the subset"),
    ),
    // The imported kept export as a value: bound, or handed to an erased function.
    (
        "  await new SamplingDrafter(s).ask('w', 'w');\n  const f = draft;\n  const out = await f('n', [new SamplingDrafter(s)]);\n  return `${out.text}`;\n",
        Escape::Refused(
            "src/probe.ts:11:13: unsupported async function used as a value (it may only be called, as the operand of await): draft",
        ),
    ),
    (
        "  await new SamplingDrafter(s).ask('a', 'b');\n  return call(draft);\n",
        Escape::Refused(
            "src/probe.ts:11:15: unsupported async function used as a value (it may only be called, as the operand of await): draft",
        ),
    ),
    // The private kept body's Python name is no property of the object, as on Node.
    (
        "  const d = new SamplingDrafter(s);\n  await d.ask('a', 'b');\n  return `${grab(d, '_js_kept_ask')}`;\n",
        Escape::Same("undefined"),
    ),
    // A kept call of another module's export bound, then awaited: a task, as Node's promise.
    (
        "  const d = new SamplingDrafter(s);\n  const out = draft('n', [d]);\n  return `${(await out).text}`;\n",
        Escape::Same("n!"),
    ),
    (
        "  const d = new SamplingDrafter(s);\n  const p = d.ask('a', 'b');\n  return `${await p}`;\n",
        Escape::Same("b!"),
    ),
    (
        "  const d = new SamplingDrafter(s);\n  const [x, y] = await Promise.all([d.ask('a', 'b'), draft('n', [d])]);\n  return `${x} ${y.text}`;\n",
        Escape::Same("b! n!"),
    ),
];

#[test]
fn escapes_across_the_module_boundary() {
    let rows = format!(
        "{}{}{}",
        fixture_rows(),
        kept("probe", "go", ""),
        row("async_boundary", "probe", "run", "")
    );
    let dir = scratch("j103-um5-escapes");
    let mut got = Vec::new();
    for (at, (body, _)) in ESCAPES.iter().enumerate() {
        let probe = format!(
            "{PROBE_HEAD}async function go(s: Sampler): Promise<string> {{\n{body}}}\n{PROBE_TAIL}"
        );
        let modules = match compile(&[("probe", &probe), ("drafter", DRAFTER)], &rows) {
            Ok(modules) => modules,
            Err(lines) => {
                got.push(format!("refused {}", lines.join(" ## ")));
                continue;
            }
        };
        let case = dir.join(format!("c{at}"));
        write_package(
            &case,
            &rows,
            &fixtures(),
            &[
                ("probe".to_string(), modules[0].code.clone()),
                ("drafter".to_string(), modules[1].code.clone()),
            ],
        );
        let (py, py_err) = run_python(
            &case,
            "import asyncio, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import probe as p\nasync def s(system, user):\n    await asyncio.sleep(0)\n    return user + '!'\ntry:\n    print('same', p.run(s))\nexcept Exception as e:\n    print('raises', e)\n",
        );
        let (js, _) = run_node(
            &case,
            &[("probe", &probe), ("drafter", DRAFTER), ("io", IO)],
            "const p = await import(new URL('./probe.ts', import.meta.url));\nconsole.log('same', await p.run(async (system, user) => { await null; return user + '!'; }));\n",
        );
        assert!(!py_err.contains("was never awaited"), "case {at}: {py_err}");
        got.push(format!("{}|{}", py.trim_end(), js.trim_end()));
    }
    std::fs::remove_dir_all(&dir).unwrap();
    for ((body, want), got) in ESCAPES.iter().zip(got) {
        match want {
            Escape::Refused(line) => assert!(
                got.starts_with("refused ") && got.contains(line),
                "for\n{body}\nwant refused {line}\ngot {got}"
            ),
            Escape::Raises(message) => assert!(
                got.starts_with(&format!("raises {message}|same ")),
                "for\n{body}\nwant raises {message}\ngot {got}"
            ),
            Escape::Same(answer) => {
                assert_eq!(got, format!("same {answer}|same {answer}"), "for\n{body}")
            }
        }
    }
}

/// A kept row that names an adapter is the adapter's: a module of the call whose path happens to
/// end like the row's `module` and declares no such name is not the row's (the adapter's module
/// is the one compiled elsewhere), so the row is no error there. With no adapter of that name the
/// same row is one.
#[test]
fn an_adapter_row_does_not_bind_a_module_of_the_same_ending() {
    let text = "export function one(): number {\n  return 1;\n}\n";
    let options = options("");
    let got = ts2py::compile_modules(&[("deep/src/io.ts", text)], &options);
    assert!(got.is_ok(), "{:?}", got.err());
    let got = lines(&[("a", text)], &kept("a", "nothing", ""));
    assert_eq!(
        got,
        vec![
            "src/a.ts:1:1: unsupported async_kept row naming no top-level function of the module: nothing"
                .to_string()
        ]
    );
    let got = lines(&[("a", text)], &kept("a", "Nothing.go", ""));
    assert_eq!(
        got,
        vec![
            "src/a.ts:1:1: unsupported async_kept row naming no method of a top-level class of the module: Nothing.go"
                .to_string()
        ]
    );
}

/// UM5-4: a kept body whose only await is of another module's kept export runs work at once (the
/// export may: UM2's model), so the await is a real one of a task started at the call, as an
/// await of a local kept function that runs work at once is.
#[test]
fn a_kept_body_awaiting_an_import_runs_work_at_once() {
    let b = "import { k } from './a.js';\nasync function e(): Promise<number> {\n  return await k(1);\n}\nexport async function run(): Promise<number> {\n  return await e();\n}\n";
    let rows = format!(
        "{}{}{}",
        kept("a", "k", "boundary"),
        kept("b", "e", ""),
        row("async_boundary", "b", "run", "")
    );
    let modules = compile(&[("a", A), ("b", b)], &rows)
        .unwrap_or_else(|l| panic!("refused:\n{}", l.join("\n")));
    for line in [
        "from .a import _js_kept_k",
        "async def _e():",
        "    return (await _js_await(_js_start(_js_kept_k(1))))",
        "    return _js_run_sync(_e())",
    ] {
        assert!(
            modules[1].code.lines().any(|l| l == line),
            "missing `{line}`:\n{}",
            modules[1].code
        );
    }
}
