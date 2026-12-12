//! J103-U1: a hand-written Python object that reaches compiled code unconverted is refused.
//!
//! `_js_get`'s last branch answered `undefined` for every attribute of a Python object that is not
//! a value of the subset (a dataclass field, a class or instance attribute, a `@property`), where
//! JS reads the property: a silent mis-answer. The runtime now raises
//! `ts2py: reading 'k' of a <type> (a Python object that is not a value of the subset) is outside
//! the subset` there, and `k in o` raises the same family instead of JS's primitive-receiver
//! TypeError (which a `catch` could take). Every value the branch is meant for still answers
//! `undefined`, as Node answers for the same JS value (checked here against Node).

use std::process::Command;

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

const PROBE: &str = r#"
import dataclasses, importlib.util, re, sys
spec = importlib.util.spec_from_file_location("rt", sys.argv[1])
rt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rt)

@dataclasses.dataclass
class Message:
    role: str
    tool_calls: list

class Plain:
    kind = "c"
    def __init__(self):
        self.x = 1
    @property
    def p(self):
        return 2
    def method(self):
        return 3

for obj in (Message("user", []), Plain()):
    for key in ("role", "tool_calls", "kind", "x", "p"):
        try:
            print("ANSWERED", rt._js_str(rt._js_get(obj, key)))
        except Exception as e:
            print(type(e).__name__, e)
            try:
                rt._js_catch(e)
                print("CAUGHT")
            except Exception:
                print("NOT CAUGHT")
    try:
        print("ANSWERED", rt._js_in("role", obj))
    except Exception as e:
        print(type(e).__name__, e)

LEAVES = (
    ("number", 5), ("float", 1.5), ("boolean", True), ("bigint", rt._JsBigInt(5)),
    ("regex", re.compile("x")), ("global regex", rt._JsGlobalRegExp(re.compile("x"))),
    ("map", rt._JsMap()), ("set", rt._JsSet()), ("prototype", rt._JS_OBJECT_PROTOTYPE),
    ("builtin", len), ("arrow", lambda: 1), ("class", Plain), ("bound method", Plain().method),
)
for label, value in LEAVES:
    print("LEAF", label, rt._js_str(rt._js_get(value, "role")))
"#;

const NODE: &str = r#"
const leaves = [['number', 5], ['float', 1.5], ['boolean', true], ['bigint', 5n], ['regex', /x/],
  ['global regex', /x/g], ['map', new Map()], ['set', new Set()], ['prototype', Object.prototype],
  ['builtin', Math.max], ['arrow', () => 1], ['class', class Plain {}], ['bound method', (function () {}).bind(null)]];
for (const [label, value] of leaves) console.log('LEAF', label, String(value.role));
"#;

#[test]
fn a_python_object_read_by_compiled_code_is_refused_and_every_leaf_still_answers_undefined() {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u1-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let rt = dir.join("rt.py");
    std::fs::write(&rt, ts2py::RUNTIME).unwrap();
    let run = Command::new(python())
        .args(["-I", "-c", PROBE])
        .arg(&rt)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let node = Command::new("node")
        .args(["-e", NODE])
        .output()
        .expect("Node is required to check JS semantics");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let out = String::from_utf8(run.stdout).unwrap();
    let lines: Vec<&str> = out.lines().collect();
    for (owner, keys) in [
        ("Message", ["role", "tool_calls", "kind", "x", "p"]),
        ("Plain", ["role", "tool_calls", "kind", "x", "p"]),
    ] {
        for key in keys {
            let refusal = format!(
                "TypeError ts2py: reading '{key}' of a {owner} (a Python object that is not a value of the subset) is outside the subset"
            );
            let at = lines
                .iter()
                .position(|l| *l == refusal)
                .unwrap_or_else(|| panic!("no refusal for {owner}.{key}:\n{out}"));
            assert_eq!(
                lines[at + 1],
                "NOT CAUGHT",
                "a generated catch must not take it:\n{out}"
            );
        }
        let in_refusal = format!(
            "TypeError ts2py: 'role' in a {owner} (a Python object that is not a value of the subset) is outside the subset"
        );
        assert!(
            lines.contains(&in_refusal.as_str()),
            "no `in` refusal for {owner}:\n{out}"
        );
    }
    assert!(
        !out.contains("ANSWERED"),
        "a Python object was answered:\n{out}"
    );
    let leaves: Vec<&str> = lines
        .iter()
        .copied()
        .filter(|l| l.starts_with("LEAF "))
        .collect();
    let node_out = String::from_utf8(node.stdout).unwrap();
    let node_leaves: Vec<&str> = node_out.lines().collect();
    assert_eq!(leaves.len(), 13, "{out}");
    assert_eq!(
        leaves, node_leaves,
        "the allow-listed values answer as Node does"
    );
    assert!(leaves.iter().all(|l| l.ends_with(" undefined")), "{out}");
}
