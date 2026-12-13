//! J103-UM1 (owner rulings 2026-12-12, mixed mode 1-6): the mixed sync/async mode, part 1 (SUBSET.md,
//! *Async functions*; RULES.md, *J103-U*, UM1-1..UM1-4).
//!
//! Async erasure (R1) stays the default. A top-level `async function` an `[[async_kept]]` host row
//! names is KEPT: Python `async def`, its `await` of a kept function kept, its `await` of anything
//! else erased. A top-level `async function` an `[[async_boundary]]` row names stays erased, and
//! each `await` of a kept function in it is `_js_run_sync(...)` (the runtime's one crossing:
//! `asyncio.Runner` when no loop runs in the thread, a private loop on a worker thread when one
//! does). Every other reach into a kept function is a named refusal, and so is every row the
//! TypeScript does not bear out.
//!
//! `mixed_mode_answers_like_node` runs `tests/fixtures/async_mixed/main.ts` on Node and the
//! generated Python (kept adapters `pause` / `failSoon`: `io.ts` on Node, `adapters.py`'s
//! `async def`s on Python) and compares what both printed: values, the order of every effect,
//! errors crossing a boundary (type, message, `instanceof`), a crossing made from inside a kept
//! function (the worker-thread path), nested and re-entrant crossings. `checks.py` adds what Node
//! has no counterpart for: the same probe under a running loop, the exception object itself,
//! context variables, and `KeyboardInterrupt` leaving no thread behind. With `TS2PY_MYPYC` set,
//! both run again on a mypyc build of the runtime and the module.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const MAIN: &str = include_str!("fixtures/async_mixed/main.ts");
const IO: &str = include_str!("fixtures/async_mixed/io.ts");

const ADAPTERS: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "pause"
py_name = "pause"
kind = "function"
promise = true
why = "test: the probe's kept adapter (io.ts on Node, adapters.py's async def on Python)"
[[adapter]]
module = "src/io.ts"
name = "failSoon"
py_name = "fail_soon"
kind = "function"
promise = true
why = "test: the probe's kept adapter that rejects"
[[adapter]]
module = "src/io.ts"
name = "hang"
py_name = "hang"
kind = "function"
promise = true
why = "test: the probe's kept adapter that waits until cancelled (Python-only checks)"
"#;

const KEPT_ADAPTERS: [&str; 3] = ["pause", "failSoon", "hang"];
const KEPT: [&str; 5] = ["leaf", "middle", "outer", "stepDown", "waitLong"];
const BOUNDARIES: [&str; 6] = ["run", "runFails", "escape", "nested", "countdown", "hold"];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_mixed")
}

/// The host text: the adapters, an `[[async_kept]]` row per kept adapter and per `kept` name of
/// `src/main.ts`, an `[[async_boundary]]` row per `boundary` name.
fn host_text(kept: &[&str], boundary: &[&str]) -> String {
    let mut text = ADAPTERS.to_string();
    for name in KEPT_ADAPTERS {
        text.push_str(&format!(
            "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\nwhy = \"test: an async def adapter\"\n"
        ));
    }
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

/// The probe's package under `dir/pkg`: the runtime, the adapters and the compiled module.
fn package(dir: &Path) {
    let modules = compile(MAIN, &KEPT, &BOUNDARIES)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options(&KEPT, &BOUNDARIES).host;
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
    for m in &modules {
        std::fs::write(package.join(format!("{}.py", m.py_module)), &m.code).unwrap();
    }
}

const PY_DRIVER: &str = concat!(
    "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\n",
    "print(m.run(2)); print('log', m.log_line())\n",
    "print(m.run(3)); print('log', m.log_line())\n",
    "print(m.run_fails()); print('log', m.log_line())\n",
    "try:\n    m.escape()\nexcept Exception as e:\n",
    "    print('escaped', type(e).__name__, e.message, str(isinstance(e, m.FixtureError)).lower())\n",
    "print('log', m.log_line())\n",
    "print(m.nested(1)); print('log', m.log_line())\n",
    "print(m.countdown(3)); print('log', m.log_line())\n",
);

const NODE_DRIVER: &str = concat!(
    "const m = await import(new URL('./main.ts', import.meta.url));\n",
    "console.log(await m.run(2)); console.log('log', m.logLine());\n",
    "console.log(await m.run(3)); console.log('log', m.logLine());\n",
    "console.log(await m.runFails()); console.log('log', m.logLine());\n",
    "try { await m.escape(); } catch (e) {\n",
    "  console.log('escaped', e.constructor.name, e.message, e instanceof m.FixtureError);\n}\n",
    "console.log('log', m.logLine());\n",
    "console.log(await m.nested(1)); console.log('log', m.logLine());\n",
    "console.log(await m.countdown(3)); console.log('log', m.logLine());\n",
);

/// What `checks.py` prints, on the pure and on the compiled build.
const CHECKS: &str = "loop path equal True 12
same object True True
context (True, 'inner', 'caller') (True, 'inner', 'caller')
reentrant 10 down 4,down 3,down 2,down 1 ['MainThread']
interrupt no loop ('KeyboardInterrupt', True) ['MainThread']
interrupt in loop ('KeyboardInterrupt', True) ['MainThread']
events ['hang main', 'cancelled main', 'hang worker', 'cancelled worker']
";

fn run_python(dir: &Path, script: &str) -> String {
    let out = Command::new(python())
        .arg("-c")
        .arg(script)
        .arg(dir)
        .current_dir(dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    stdout(out, "python")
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

fn run_node(dir: &Path) -> String {
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(
        node_dir.join("main.ts"),
        MAIN.replace("'./io.js'", "'./io.ts'"),
    )
    .unwrap();
    std::fs::write(node_dir.join("io.ts"), IO).unwrap();
    std::fs::write(node_dir.join("run.mjs"), NODE_DRIVER).unwrap();
    let out = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    stdout(out, "node")
}

#[test]
fn mixed_mode_answers_like_node() {
    let dir = scratch("async-mixed");
    package(&dir);
    let py = run_python(&dir, PY_DRIVER);
    let js = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(js.contains("escaped FixtureError negative -5 true"), "{js}");
    assert!(js.contains("middle caught soon three"), "{js}");
    assert!(js.contains("outer:unset/run 127"), "{js}");
    assert!(js.contains("log down 3,down 2,down 1"), "{js}");
    assert_eq!(py, js, "the generated Python differs from Node");
}

#[test]
fn crossings_hold_on_python_alone() {
    let dir = scratch("async-mixed-checks");
    package(&dir);
    let got = run_checks(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(got, CHECKS);
}

/// With `TS2PY_MYPYC` set (a `mypyc` whose Python is `TS2PY_PYTHON`'s version): the runtime and
/// the probe compiled, answering as Node and as the pure build.
#[test]
fn mixed_mode_answers_like_node_compiled() {
    let Ok(mypyc) = std::env::var("TS2PY_MYPYC") else {
        eprintln!("TS2PY_MYPYC not set: the compiled leg is skipped");
        return;
    };
    let dir = scratch("async-mixed-mypyc");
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
    let where_ = run_python(
        &dir,
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import _ts2py_runtime as r, main as m\nprint(r.__file__.endswith('.py'), m.__file__.endswith('.py'))\n",
    );
    assert_eq!(where_, "False False\n", "the build is not the one imported");
    let py = run_python(&dir, PY_DRIVER);
    let checks = run_checks(&dir);
    let js = run_node(&dir);
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(py, js, "the compiled Python differs from Node");
    assert_eq!(checks, CHECKS);
}

/// The emitted forms: a kept function is an `async def` with one body; its `await` of a kept
/// function is `await`, of an erased one a plain call; a boundary's `await` of a kept function is
/// `_js_run_sync(...)`, and a kept function's call of a boundary a plain call.
#[test]
fn kept_and_boundary_emission() {
    let modules = compile(MAIN, &KEPT, &BOUNDARIES)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let code = &modules[0].code;
    for line in [
        "async def _leaf(x):",
        "    label = (await pause(\"p\" + _js_str(x)))",
        "async def _middle(x):",
        "    return _js_add(total, _erased(x))",
        "def run(x):",
        "    v = _js_run_sync(_middle(x))",
        "    b = run(x)",
        "    return _js_run_sync(_wait_long(label))",
        "    _js_run_sync,",
    ] {
        assert!(code.lines().any(|l| l == line), "missing `{line}`:\n{code}");
    }
    assert!(
        !code.contains("_leaf__typed"),
        "a kept function has one body:\n{code}"
    );
    assert!(
        !code.contains("async def run"),
        "a boundary stays a def:\n{code}"
    );
}

/// Without a row nothing changes: the same module with no `[[async_kept]]` / `[[async_boundary]]`
/// row for its own functions is refused where it awaits a kept adapter, and with neither the
/// adapters' kept rows it compiles by erasure alone (no `async def`, no `_js_run_sync`).
/// J103-UM5: by erasure alone means over SYNC adapters. The fixture's adapters are `async def`s,
/// and a host file that gives one no `[[async_kept]]` row is refused (an erased call would hold its
/// coroutine and never await it; before UM5 that host parsed and this test compiled over it), so
/// the erasure leg runs over the same adapter module with each `async def` a `def`.
#[test]
fn without_rows_erasure_is_unchanged() {
    let lines = refused(MAIN, &[], &[]);
    assert!(
        lines.iter().all(|l| l.contains(KEPT_IN_ERASED)),
        "{}",
        lines.join("\n")
    );
    assert_eq!(
        ts2py::host::Host::parse(ADAPTERS, &fixtures())
            .err()
            .as_deref(),
        Some(
            "adapter pause of src/io.ts: the adapter module defines async def pause(...) and no async_kept row names it (an erased call would drop its coroutine: give it the row, or for a kept export compiled in another call the exporter's row)"
        )
    );
    let dir = scratch("async-mixed-sync-adapters");
    let source = std::fs::read_to_string(fixtures().join("adapters.py"))
        .unwrap()
        .replace("\nasync def ", "\ndef ");
    std::fs::write(dir.join("adapters.py"), source).unwrap();
    let host = ts2py::host::Host::parse(ADAPTERS, &dir);
    std::fs::remove_dir_all(&dir).unwrap();
    let host = host.unwrap();
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    };
    let modules = ts2py::compile_modules(&[("src/main.ts", MAIN)], &options)
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    assert!(!modules[0].code.contains("async def"));
    assert!(!modules[0].code.contains("_js_run_sync"));
    assert!(!modules[0].code.contains("await"));
}

const KEPT_IN_ERASED: &str = "unsupported await of a kept async function in an erased function (give the caller an async_kept or an async_boundary row)";
const UNAWAITED: &str = "unsupported call of a kept async function anywhere but as the operand of await in a kept or boundary function";

/// Each refused shape, with its sentence. `k` is kept in every case (it awaits the kept adapter
/// `pause`, so it needs a loop).
#[test]
fn refused_shapes_are_named() {
    const K: &str = "import { pause } from './io.js';\nasync function k(): Promise<string> {\n  return await pause('a');\n}\n";
    let cases: &[(&str, &[&str], &[&str], String)] = &[
        // Sync code calls a kept function: from a sync function, held, returned.
        (
            "export function f(): void {\n  k();\n}\n",
            &["k"],
            &[],
            format!("src/main.ts:6:3: {UNAWAITED}: k()"),
        ),
        (
            "export async function f(): Promise<string> {\n  const p = k();\n  return 'x';\n}\n",
            &["k"],
            &["f"],
            format!("src/main.ts:6:13: {UNAWAITED}: k()"),
        ),
        (
            "async function g(): Promise<string> {\n  await k();\n  return k();\n}\n",
            &["k", "g"],
            &[],
            format!("src/main.ts:7:10: {UNAWAITED}: k()"),
        ),
        // A function that awaits a kept function and has no row (the kept function not marked).
        (
            "export async function f(): Promise<string> {\n  return await k();\n}\n",
            &["k"],
            &[],
            format!("src/main.ts:6:10: {KEPT_IN_ERASED}: await k()"),
        ),
        // A kept function read as a value (R1's sentence holds for it).
        (
            "export function f(): unknown {\n  const g = k;\n  return g;\n}\n",
            &["k"],
            &[],
            "src/main.ts:6:13: unsupported async function used as a value (it may only be called, as the operand of await): k".to_string(),
        ),
        // An `await` of a kept function where the lowering writes a lambda.
        (
            "async function g(c: boolean): Promise<unknown> {\n  return c && (await k());\n}\nexport async function f(): Promise<unknown> {\n  return await g(true);\n}\n",
            &["k", "g"],
            &["f"],
            "src/main.ts:6:16: unsupported await of a kept async function inside &&, || or ?? (await it in its own statement): await k()".to_string(),
        ),
        // A row on a function that is not async in TypeScript.
        (
            "function g(): number {\n  return 1;\n}\n",
            &["k", "g"],
            &[],
            "src/main.ts:5:1: unsupported async_kept row for a function that is not async in TypeScript: function g(): number { ...".to_string(),
        ),
        (
            "export async function f(): Promise<string> {\n  return 'x';\n}\nfunction g(): number {\n  return 1;\n}\n",
            &["k"],
            &["g"],
            "src/main.ts:8:1: unsupported async_boundary row for a function that is not async in TypeScript: function g(): number { ...".to_string(),
        ),
        // A kept function that would be a Python public name (exported, or in an export list).
        // J103-UM5 (owner ruling 2026-12-13): an exported function may be kept when its row says
        // what the public name is (`public`); these rows say nothing, so both stay refused, each
        // with UM5's sentence (`tests/j103_um5.rs` holds the accepted twins).
        (
            "export async function g(): Promise<string> {\n  return await k();\n}\n",
            &["k", "g"],
            &[],
            "src/main.ts:5:8: unsupported async_kept row for an exported function with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name): async function g(): Promise<string> { ...".to_string(),
        ),
        (
            "export { k };\n",
            &["k"],
            &[],
            "src/main.ts:2:1: unsupported async_kept row for a function or a class exported through an export list (export it where it is declared): async function k(): Promise<string> { ...".to_string(),
        ),
        // A kept row on a function that needs no event loop.
        (
            "async function g(): Promise<number> {\n  return 1;\n}\n",
            &["k", "g"],
            &[],
            "src/main.ts:5:1: unsupported async_kept row for a function that needs no event loop: async function g(): Promise<number> { ...".to_string(),
        ),
        // A boundary that crosses into no kept function.
        (
            "export async function f(): Promise<number> {\n  return 1;\n}\n",
            &["k"],
            &["f"],
            "src/main.ts:5:8: unsupported async_boundary row for a function that awaits no kept function: async function f(): Promise<number> { ...".to_string(),
        ),
        // A row naming no top-level function.
        (
            "",
            &["k", "nope"],
            &[],
            "src/main.ts:1:1: unsupported async_kept row naming no top-level function of the module: nope".to_string(),
        ),
    ];
    for (body, kept, boundary, want) in cases {
        let source = format!("{K}{body}");
        let lines = refused(&source, kept, boundary);
        assert!(
            lines.contains(want),
            "for\n{source}\nwant {want}\ngot:\n{}",
            lines.join("\n")
        );
    }
}

/// The host file's own checks on the two tables.
#[test]
fn host_rows_are_checked() {
    let base = host_text(&[], &[]);
    let cases: &[(&str, &str)] = &[
        (
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"k\"\nwhy = \" \"\n",
            "async_kept k of src/main.ts: no why",
        ),
        (
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"k\"\nwhy = \"w\"\n[[async_boundary]]\nmodule = \"src/main.ts\"\nname = \"k\"\nwhy = \"w\"\n",
            "async_boundary k of src/main.ts: declared twice (a function is kept or a boundary, not both)",
        ),
        (
            "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"pause\"\nwhy = \"again\"\n",
            "async_kept pause of src/io.ts: declared twice (a function is kept or a boundary, not both)",
        ),
        (
            "[[async_boundary]]\nmodule = \"src/io.ts\"\nname = \"other\"\nwhy = \"w\"\n[[adapter]]\nmodule = \"src/io.ts\"\nname = \"other\"\npy_name = \"pause\"\nkind = \"function\"\npromise = true\nwhy = \"w\"\n",
            "async_boundary other of src/io.ts: an adapter cannot be a boundary",
        ),
        (
            "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"other\"\nwhy = \"w\"\n[[adapter]]\nmodule = \"src/io.ts\"\nname = \"other\"\npy_name = \"pause\"\nkind = \"function\"\nwhy = \"w\"\n",
            "async_kept other of src/io.ts: its adapter row needs kind function and promise = true",
        ),
        (
            "[[async_kept]]\nmodule = \"src/io.ts\"\nname = \"other\"\nwhy = \"w\"\n[[adapter]]\nmodule = \"src/io.ts\"\nname = \"other\"\npy_name = \"CTX\"\nkind = \"function\"\npromise = true\nwhy = \"w\"\n",
            "async_kept other of src/io.ts: the adapter module defines no top-level async def CTX(...)",
        ),
        (
            "[[async_kept]]\nmodule = \"src/main.ts\"\nname = \"k\"\n",
            "missing field `why`",
        ),
    ];
    for (extra, want) in cases {
        let text = format!("{base}{extra}");
        let got = ts2py::host::Host::parse(&text, &fixtures()).expect_err(extra);
        assert!(got.contains(want), "for\n{extra}\nwant {want}\ngot {got}");
    }
}
