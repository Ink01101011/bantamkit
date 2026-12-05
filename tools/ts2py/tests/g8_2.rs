//! G8-2 (#316 G8, J96-X): a call of a `[[rebound]]` name from its own module runs the name, read
//! from the module's globals at call time, and never the typed body behind it. Before G8-2 a call
//! whose arguments were proven called `_f__typed(...)` directly, so a shim that rebound `f`
//! (`bantamkit/repomap.py`'s `scan_definitions`) was not reached from inside the module.

use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;

const SOURCE: &str = r#"
export function scale(n: number): number {
  return n * 3;
}

function shout(s: string): string {
  return s.toUpperCase();
}

export function both(): string {
  return `${scale(2)} ${shout('a')}`;
}
"#;

fn options(rebound: &[&str]) -> ts2py::Options {
    let mut host = ts2py::Host::default();
    for name in rebound {
        host.rebound.push(ts2py::Rebound {
            module: "src/g82.ts".to_string(),
            name: (*name).to_string(),
            why: "the test rebinds it".to_string(),
        });
    }
    ts2py::Options {
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(rebound: &[&str]) -> String {
    ts2py::compile(SOURCE, "src/g82.ts", &options(rebound))
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
}

#[test]
fn a_rebound_name_is_called_by_its_name_from_its_own_module() {
    let plain = compile(&[]);
    // Without a row the proven call runs the typed body.
    assert!(plain.contains("_scale__typed(2)"), "{plain}");

    let late = compile(&["scale", "_shout"]);
    assert!(!late.contains("_scale__typed(2)"), "{late}");
    assert!(late.contains("_js_str(scale(2))"), "{late}");
    assert!(late.contains("_shout(\"a\")"), "{late}");
    // Each is read at call time under mypyc.
    assert!(late.contains("\n@_js_late\ndef scale(n):\n"), "{late}");
    assert!(late.contains("\n@_js_late\ndef _shout(s):\n"), "{late}");
}

#[test]
fn a_rebinding_of_the_name_reaches_the_module_s_own_caller() {
    let dir: PathBuf = std::env::temp_dir().join(format!("ts2py-g82-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("g82.py"), compile(&["scale", "_shout"])).unwrap();
    let python = std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string());
    let out = Command::new(python)
        .arg("-c")
        .arg(
            "import g82\nprint(g82.both())\ng82.scale = lambda n: 'S'\ng82._shout = lambda s: 'X'\nprint(g82.both())",
        )
        .current_dir(&dir)
        .output()
        .expect("python");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(String::from_utf8(out.stdout).unwrap(), "6 A\nS X\n");
}
