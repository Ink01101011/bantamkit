//! J103-UM4 (owner rulings 2026-12-12, mixed mode 1-6; the orchestrator's option (a) of
//! J103-UM3's report, 2026-12-13): kept METHODS, calls through an interface, and a Promise-callable
//! binding held through a constructor (SUBSET.md, *Kept methods*; RULES.md, *J103-U*,
//! UM4-1..UM4-6).
//!
//! An `[[async_kept]]` row may name `Class.method`, an instance method of a top-level class of
//! the module (or of an adapter class row, whose Python method is an `async def`): it is an `async
//! def` in Python whose every `await` is a real one. A call `x.m(...)` is a kept call when every
//! implementation that may answer it is kept: on `this`, the class's and its subclasses'; on a
//! receiver declared a nominal class, those classes'; on any other receiver (an interface, a union,
//! anything undeclared: TypeScript is structural) every class of the call that declares `m`. Mixed
//! implementations are refused. A kept body may hand a Promise-callable binding to a constructor
//! that stores it in a field only the class's kept methods read (a *held* field). An
//! `[[async_boundary]]` row may name a method too: a `def` that crosses into a kept one.
//!
//! `methods_answer_like_node` runs `tests/fixtures/async_methods/main.ts` (a server whose prompt
//! handler builds a walk of links, one of them holding the client's sampler, and calls each
//! through an interface) on Node and the generated Python, each against its own host, and compares
//! the log line by line. With `TS2PY_MYPYC` set the same runs on a mypyc build. `checks.py` adds
//! what Node has no counterpart for.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const MAIN: &str = include_str!("fixtures/async_methods/main.ts");
const IO: &str = include_str!("fixtures/async_methods/io.ts");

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
[[async_callback]]
module = "src/io.ts"
name = "onRequest"
param = 2
why = "test: the host awaits the handler on its own loop while it serves other requests"
"#;

/// The adapter class's kept method.
const CLIENT: &str = "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"Client.complete\"\nwhy = \"test: an async def method\"\n";

/// The fixture's kept functions and methods.
const KEPT: [&str; 10] = [
    "draft",
    "render",
    "count",
    "status",
    "tick",
    "probe",
    "SamplingLink.askNow",
    "EndpointLink.askNow",
    "LoudProbe.level",
    "Counter.spin",
];

/// The fixture's boundary methods: the sync API.
const BOUNDARY: [&str; 2] = ["SamplingDrafter.ask", "Counter.run"];

/// The host's scenarios (`io.ts` / `adapters.py`, `serve`), each against a fresh host.
const SCENARIOS: [&str; 10] = [
    "sampling",
    "empty",
    "refused",
    "fallback",
    "boom",
    "undeclared",
    "direct",
    "unknown",
    "probe",
    "interleave",
];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_methods")
}

fn host_text(extra: &str, kept: &[&str], boundary: &[&str]) -> String {
    let mut text = format!("{ROWS}{extra}");
    for name in kept {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    for name in boundary {
        text.push_str(&format!(
            "[[async_boundary]]\nmodule = \"src/main.ts\"\nname = \"{name}\"\nwhy = \"test\"\n"
        ));
    }
    text
}

fn options(extra: &str, kept: &[&str], boundary: &[&str]) -> ts2py::Options {
    let host = ts2py::host::Host::parse(&host_text(extra, kept, boundary), &fixtures())
        .unwrap_or_else(|e| panic!("the test host parses: {e}"));
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(
    main: &str,
    extra: &str,
    kept: &[&str],
    boundary: &[&str],
) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    ts2py::compile_modules(&[("src/main.ts", main)], &options(extra, kept, boundary))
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
    let modules = compile(MAIN, CLIENT, &KEPT, &BOUNDARY)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    modules[0].code.clone()
}

/// The probe's package under `dir/pkg`: the runtime, the host's adapters and the compiled module.
fn package(dir: &Path) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options(CLIENT, &KEPT, &BOUNDARY).host;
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

/// One line per scenario: what `buildServer` answered, then the whole log; then the sync API's
/// boundary methods. A host that waits more than 20 s fails instead of hanging.
fn py_driver() -> String {
    format!(
        "import asyncio, sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m, _ts2py_adapters as a\nfor name in [{}]:\n    host = a.make_host(name != 'undeclared', m.note)\n    n = m.build_server(host)\n    asyncio.run(asyncio.wait_for(a.serve(host, name, m.FixtureError), 20))\n    print(name, n, '|', m.log_line())\nv = m.SamplingDrafter(lambda system, user: 'sync ' + user).ask('s', 'notes')\nprint('drafter', v, '|', m.log_line())\ntry:\n    m.SamplingDrafter(None).ask('s', 'notes')\nexcept m.Unreachable as e:\n    print('drafter error', e.message, isinstance(e, m.Unreachable), '|', m.log_line())\nprint('counter', m.Counter('c').run(3), '|', m.log_line())\n",
        scenario_list()
    )
}

fn node_driver() -> String {
    format!(
        "const m = await import(new URL('./main.ts', import.meta.url));\nconst io = await import(new URL('./io.ts', import.meta.url));\nconst py = (b) => (b ? 'True' : 'False');\nfor (const name of [{}]) {{\n  const host = io.makeHost(name !== 'undeclared', (s) => m.note(s));\n  const n = m.buildServer(host);\n  await io.serve(host, name, m.FixtureError);\n  console.log(name, n, '|', m.logLine());\n}}\nconst v = await new m.SamplingDrafter(async (system, user) => 'sync ' + user).ask('s', 'notes');\nconsole.log('drafter', v, '|', m.logLine());\ntry {{\n  await new m.SamplingDrafter(null).ask('s', 'notes');\n}} catch (e) {{\n  console.log('drafter error', e.message, py(e instanceof m.Unreachable), '|', m.logLine());\n}}\nconsole.log('counter', await new m.Counter('c').run(3), '|', m.logLine());\n",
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
    assert_eq!(js.lines().count(), SCENARIOS.len() + 3, "{js}");
    for (p, j) in py.lines().zip(js.lines()) {
        assert_eq!(p, j, "the generated Python differs from Node");
    }
    assert_eq!(py, js);
}

/// What Node answers, pinned.
const NODE: &str = r#"sampling 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, render p1, sampling ask notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, drafted by sampling, render end p1, handler done p1, host answer p1: proposed: sampling: a skill
empty 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, render p1, sampling ask notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, unreachable sampling: sampling gave no text, handoff after [sampling], render end p1, handler done p1, host answer p1: proposed: handed off
refused 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, render p1, sampling ask notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, render end p1, host error p1: client refused false
fallback 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, render p1, sampling ask notes, sample notes, createMessage draft one skill | notes, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, unreachable sampling: sampling gave no text, endpoint ask notes, drafted by endpoint m1, render end p1, handler done p1, host answer p1: proposed: endpoint m1: m1 says notes
boom 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, render p1, sampling ask boom, sample boom, createMessage draft one skill | boom, host request s2, s2 turn 0, s2 turn 1, host answer s2: status 1, host replies, unreachable sampling: sampling gave no text, endpoint ask boom, render end p1, host error p1: endpoint down false
undeclared 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p0, render p0, handoff after [], render end p0, handler done p0, host answer p0: proposed: handed off
direct 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request p1, sampling ask notes, sample notes, createMessage draft one skill | notes, host replies, host answer p1: a skill
unknown 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request bad, host error bad: unknown prompt bad true
probe 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request q, loud level quiet, host answer q: level 2 true true
interleave 5 | registered propose, registered direct, registered status, registered tick, registered probe, host request t, t0, host request a, a turn 0, host request b, b turn 0, t1, t2, t3, t4, a turn 1, b turn 1, t5, t6, t7, t8, a turn 2, t9, host answer b: status 1, t10, t11, t12, t13, host answer a: status 3, t14, t15, host answer t: ticked 16
drafter sync notes | sampling ask notes
drafter error the client did not declare sampling True | sampling ask notes
counter 3 | c spin 0, c spin 1, c spin 2
"#;

#[test]
fn methods_answer_like_node() {
    let dir = scratch("j103-um4-host");
    package(&dir);
    let (py, py_err) = run_python(&dir, &py_driver());
    let (js, js_err) = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM4_OUT") {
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
const CHECKS: &str = r#"host loop sampling [(True, 'MainThread')]
host loop direct [(True, 'MainThread')]
cancel propose ('cancelled', True, []) registered propose, registered direct, registered status, registered tick, registered probe, host request c1, render c1, sampling ask notes, sample notes, createMessage draft one skill | notes, render end c1
cancel direct ('cancelled', True, []) registered propose, registered direct, registered status, registered tick, registered probe, host request c1, sampling ask notes, sample notes, createMessage draft one skill | notes
error undeclared ('Unreachable', 'the client did not declare sampling', True, None) registered propose, registered direct, registered status, registered tick, registered probe, sampling ask notes
error boom ('_JsError', 'endpoint down', False) registered propose, registered direct, registered status, registered tick, registered probe, render e2, sampling ask boom, sample boom, createMessage draft one skill | boom, unreachable sampling: sampling gave no text, endpoint ask boom, render end e2
async public names [] [] False False
private kept True 1 z spin 0, z spin 1
boundary sync x async y ('async x', 1) sampling ask x, sampling ask y, sampling ask x, l spin 0, l spin 1
left behind ['MainThread'] [] []
"#;

#[test]
fn checks_hold_on_python_alone() {
    let dir = scratch("j103-um4-checks");
    package(&dir);
    let got = run_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    if let Ok(out) = std::env::var("J103_UM4_OUT") {
        std::fs::write(Path::new(&out).join("checks.txt"), &got).unwrap();
    }
    assert_eq!(got, CHECKS);
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version): the runtime and
/// the probe compiled, answering as Node and as the pure build. The classes stay
/// `native_class=False` (every class ts2py emits is), so a kept method is a compiled coroutine
/// method of a non-native class, an override of an erased base's `def` included (`LoudProbe.level`
/// over `Probe.level`).
#[test]
fn methods_answer_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("j103-um4-mypyc");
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
        "import sys, inspect\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r, main as m\nprint(r.__file__.endswith('.py'), m.__file__.endswith('.py'), type(m._LoudProbe.__dict__['level']).__name__, type(m._SamplingLink.__dict__['askNow']).__name__)\n",
    );
    if let Ok(out) = std::env::var("J103_UM4_OUT") {
        std::fs::write(Path::new(&out).join("mypyc.where.txt"), &where_).unwrap();
    }
    assert!(
        where_.starts_with("False False "),
        "the build is not the one imported: {where_}"
    );
    let (py, py_err) = run_python(&dir, &py_driver());
    let checks = run_checks(&dir);
    let (js, _) = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(!py_err.contains("never retrieved"), "{py_err}");
    compare(&py, &js);
    assert_eq!(checks, CHECKS);
}

/// The emitted forms: a kept method is an `async def` whose awaits are real ones; the held sampler
/// is awaited through `_js_started`; the walk's interface call and the adapter class's method are
/// started as tasks; a private kept method is `_js_kept_<name>`; the public methods are `def`s
/// crossing at `_js_run_sync`, the only crossings in the module.
#[test]
fn kept_method_emission() {
    let code = the_module();
    if std::env::var("J103_UM4_DUMP").is_ok() {
        println!("{code}");
    }
    for line in [
        "    async def askNow(self, system, user):",
        "        answer = (await _js_await(_js_started(self.sampler(system, user))))",
        "        answer = (await _js_await(_js_start(_js_invoke(self.client, \"complete\", system, user))))",
        "            answer = (await _js_await(_js_start(_js_invoke(d, \"askNow\", _SYSTEM, text))))",
        "        chain.append(_SamplingLink(sampler))",
        "    def level(self):",
        "    async def level(self):",
        "    level = (await _js_await(_js_start(_js_invoke(p, \"level\"))))",
        "def build_server(host):",
        "    def ask(self, system, user):",
        "        return _js_run_sync(_js_invoke(_SamplingLink(self.send), \"askNow\", system, user))",
        "    def run(self, turns):",
        "        return _js_run_sync(self._js_kept_spin(turns))",
        "    async def _js_kept_spin(self, turns):",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
    assert_eq!(code.matches("_js_run_sync(").count(), 2, "{code}");
}

/// `J103_UM4_PACKAGE=<dir>` writes the probe's package there (for a reader, or a hand build).
#[test]
fn dump_package() {
    if let Ok(dir) = std::env::var("J103_UM4_PACKAGE") {
        package(Path::new(&dir));
    }
}

/// The module every refusal case is appended to: `Asker` an interface, `A` a class keeping its
/// `askNow`, `k` a kept function.
const BASE: &str = "import { Client, pause } from './io.js';\ntype Sampler = (system: string, user: string) => Promise<string | null>;\ninterface Asker {\n  askNow(s: string): Promise<string>;\n}\nclass A implements Asker {\n  async askNow(s: string): Promise<string> {\n    return `${await pause(1)} ${s}`;\n  }\n}\nasync function k(): Promise<number> {\n  return await pause(1);\n}\n";

/// Each case: a body after `BASE`, the kept rows beyond `k` and `A.askNow`, the boundary rows,
/// and the line it is refused with.
type Case = (
    &'static str,
    &'static [&'static str],
    &'static [&'static str],
    &'static str,
);

const REFUSALS: &[Case] = &[
    (
        "class B implements Asker {\n  async askNow(s: string): Promise<string> {\n    await null;\n    return s;\n  }\n}\nasync function run(x: Asker): Promise<string> {\n  return await x.askNow('a');\n}\n",
        &["run"],
        &[],
        "src/main.ts:21:16: unsupported call of async method .askNow that some classes keep and others do not (any of them may be the receiver here: give every implementation an async_kept row, or none): x.askNow('a')",
    ),
    (
        "class C {\n  async complete(a: string, b: string): Promise<string> {\n    await pause(1);\n    return a + b;\n  }\n}\nasync function run(x: { complete(a: string, b: string): Promise<string> }): Promise<string> {\n  return await x.complete('a', 'b');\n}\n",
        &["run", "C.complete"],
        &[],
        "src/main.ts:21:16: unsupported call of method .complete that an adapter class answers with no async_kept row while another class keeps it (its Python method is a def: give it the row, and an async def in the adapter module): x.complete('a', 'b')",
    ),
    (
        "class H {\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n  async go(): Promise<string> {\n    return `${await this.s('a', 'b')}`;\n  }\n  peek(): Sampler {\n    return this.s;\n  }\n}\nasync function run(s: Sampler): Promise<string> {\n  return await new H(s).go();\n}\n",
        &["run", "H.go"],
        &[],
        "src/main.ts:23:12: unsupported member holding a Promise-callable binding for a class's kept methods read anywhere but in those kept methods (elsewhere it would be called without awaiting the coroutine): this.s",
    ),
    (
        "class H {\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n  async go(): Promise<string> {\n    const t = this.s;\n    return `${await t('a', 'b')}`;\n  }\n}\nasync function run(s: Sampler): Promise<string> {\n  return await new H(s).go();\n}\n",
        &["run", "H.go"],
        &[],
        "src/main.ts:20:15: unsupported async member read as a value (it may only be called, as the operand of await): this.s",
    ),
    (
        "class H {\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n  async go(): Promise<string> {\n    return `${await this.s('a', 'b')}`;\n  }\n}\nasync function run(s: Sampler): Promise<string> {\n  const h = new H(s);\n  await h.go();\n  return `${h.s}`;\n}\n",
        &["run", "H.go"],
        &[],
        "src/main.ts:26:13: unsupported member holding a Promise-callable binding for a class's kept methods read anywhere but in those kept methods (elsewhere it would be called without awaiting the coroutine): h.s",
    ),
    (
        "class P {\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n}\nasync function run(s: Sampler): Promise<string> {\n  await pause(1);\n  return `${new P(s)}`;\n}\n",
        &["run"],
        &[],
        "src/main.ts:22:19: unsupported Promise-callable binding handed on from a kept function to anything but a kept call (an erased callee would call it without awaiting the coroutine): s",
    ),
    (
        "class S {\n  static async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        &["S.go"],
        &[],
        "src/main.ts:15:3: unsupported async_kept row for a static method, an accessor or a constructor (rows name instance methods): static async go(): Promise<number> { ...",
    ),
    (
        "class N {\n  go(): number {\n    return 1;\n  }\n}\n",
        &["N.go"],
        &[],
        "src/main.ts:15:3: unsupported async_kept row for a method that is not async in TypeScript: go(): number { ...",
    ),
    (
        "",
        &["A.nothing"],
        &[],
        "src/main.ts:1:1: unsupported async_kept row naming no method of a top-level class of the module: A.nothing",
    ),
    (
        "class G {\n  async get(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        &["G.get"],
        &[],
        "src/main.ts:15:3: unsupported async_kept row for a method whose name a builtin method shares (a call on a receiver the compiler cannot type may be either: rename it): async get(): Promise<number> { ...",
    ),
    (
        "export class E {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
        &["E.go"],
        &[],
        // J103-UM5 (owner ruling 2026-12-13): a public method of an exported class may be kept
        // when its row says what the public name is (`public`); this row says nothing, so it
        // stays refused, with UM5's sentence (`tests/j103_um5.rs` holds the accepted twin).
        "src/main.ts:15:3: unsupported async_kept row for a public method of an exported class with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async go(): Promise<number> { ...",
    ),
    (
        "class Q {\n  async go(): Promise<number> {\n    return 1;\n  }\n}\n",
        &["Q.go"],
        &[],
        "src/main.ts:15:3: unsupported async_kept row for a method that needs no event loop: async go(): Promise<number> { ...",
    ),
    (
        "export class Q {\n  async go(): Promise<number> {\n    return 1;\n  }\n}\n",
        &[],
        &["Q.go"],
        "src/main.ts:15:3: unsupported async_boundary row for a method that awaits no kept function or method: async go(): Promise<number> { ...",
    ),
    (
        "export async function e(): Promise<string> {\n  return await new A().askNow('x');\n}\n",
        &[],
        &[],
        "src/main.ts:15:10: unsupported await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row): await new A().askNow('x')",
    ),
];

fn refusal_lines(body: &str, kept: &[&str], boundary: &[&str], extra: &str) -> Vec<String> {
    let mut rows = vec!["k", "A.askNow"];
    rows.extend_from_slice(kept);
    match compile(&format!("{BASE}{body}"), extra, &rows, boundary) {
        Ok(_) => vec!["COMPILED".to_string()],
        Err(lines) => lines,
    }
}

#[test]
fn refused_forms_are_named() {
    for (body, kept, boundary, want) in REFUSALS {
        let lines = refusal_lines(body, kept, boundary, "");
        if std::env::var("J103_UM4_PROBE").is_ok() {
            println!(
                "CASE {kept:?} {boundary:?}\n{body}\n=> {}\n",
                lines.join("\n=> ")
            );
            continue;
        }
        assert!(
            lines.iter().any(|l| l == want),
            "for\n{body}\nwant {want}\ngot:\n{}",
            lines.join("\n")
        );
    }
}

/// What the refusals leave open: every implementation kept; the adapter class's method kept by its
/// row; a held field read only in the kept methods; a builtin-shared name renamed; the exported
/// class's private kept method called from a boundary; an exported async function crossing at a
/// boundary row.
#[test]
fn accepted_twins_compile() {
    let cases: &[(&str, &[&str], &[&str], &str)] = &[
        (REFUSALS[0].0, &["run", "B.askNow"], &[], ""),
        (REFUSALS[1].0, &["run", "C.complete"], &[], CLIENT),
        (
            "class H {\n  readonly s: Sampler;\n  constructor(s: Sampler) {\n    this.s = s;\n  }\n  async go(): Promise<string> {\n    return `${await this.s('a', 'b')}`;\n  }\n}\nasync function run(s: Sampler): Promise<string> {\n  return await new H(s).go();\n}\n",
            &["run", "H.go"],
            &[],
            "",
        ),
        (
            "class G {\n  async fetchOne(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
            &["G.fetchOne"],
            &[],
            "",
        ),
        (
            "export class E {\n  async go(): Promise<number> {\n    return await this.spin();\n  }\n  private async spin(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
            &["E.spin"],
            &["E.go"],
            "",
        ),
        (
            "class Q {\n  async go(): Promise<number> {\n    return await pause(1);\n  }\n}\n",
            &["Q.go"],
            &[],
            "",
        ),
        (REFUSALS[13].0, &[], &["e"], ""),
    ];
    for (body, kept, boundary, extra) in cases {
        let lines = refusal_lines(body, kept, boundary, extra);
        assert_eq!(lines, vec!["COMPILED".to_string()], "for\n{body}");
    }
}

/// The host file's method rows on an adapter class: kept only, a method its row lists, an `async
/// def` in the adapter module.
#[test]
fn adapter_method_rows_are_checked() {
    let dir = scratch("j103-um4-rows");
    // The fixture's adapter module with `Client.complete` a `def`.
    let source = std::fs::read_to_string(fixtures().join("adapters.py"))
        .unwrap()
        .replace("    async def complete(", "    def complete(");
    std::fs::write(dir.join("adapters.py"), source).unwrap();
    let row = |table: &str, name: &str| {
        format!("[[{table}]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\nwhy = \"t\"\n")
    };
    let cases = [
        (
            row("async_boundary", "Client.complete"),
            "async_boundary Client.complete of src/io.ts: an adapter cannot be a boundary",
        ),
        (
            row("async_kept", "Client.other"),
            "async_kept Client.other of src/io.ts: its adapter class row lists no method other",
        ),
        (
            row("async_kept", "Client.complete"),
            "async_kept Client.complete of src/io.ts: the adapter module's class Client defines no async def complete(...)",
        ),
    ];
    let mut got = Vec::new();
    for (rows, want) in cases {
        let line = ts2py::host::Host::parse(&format!("{ROWS}{rows}"), &dir)
            .err()
            .unwrap_or_else(|| "parsed".to_string());
        got.push((line, want));
    }
    std::fs::remove_dir_all(&dir).unwrap();
    for (line, want) in got {
        assert_eq!(line, want);
    }
    // The fixture's own adapter module defines the `async def`: the row parses.
    assert!(ts2py::host::Host::parse(&format!("{ROWS}{CLIENT}"), &fixtures()).is_ok());
}
