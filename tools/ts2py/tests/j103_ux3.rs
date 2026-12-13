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

const HOST_KEPT: [&str; 14] = [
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

const SCENARIOS: [&str; 7] = [
    "race",
    "direct",
    "twoTimers",
    "same",
    "failing",
    "io",
    "turns",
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
