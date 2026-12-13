//! J103-U4 (audit cause E1): a constructor in a class that extends Error, and the `[[python_args]]`
//! host row (owner ruling 2026-12-12, design B: a host's base error keeps CPython's construction).
//!
//! Row 1: `constructor(p...) { super(m); <body> }`, `super(...)` its first statement and its only
//! `super`, lowers to `def __init__(self, p..., *_): <Base>.__init__(self, m)`, then the class's
//! fields, then the rest of the body (ES2022 order). `new.target.name` in a constructor is the
//! constructing class's name. Refused: a `super` that is not first, a second or nested `super`,
//! `this` before `super`, a `return` of a value, and `new.target` anywhere else.
//!
//! Row 2: a class a `[[python_args]]` row names is built on `_JsPyArgsError`: Python callers get
//! CPython's `args`, `str()`, `repr()` and pickling for any arguments; compiled code reads JS's
//! `message` and `name`; compiled subclasses inherit it.

use std::process::Command;
use std::sync::Arc;

const PROBE: &str = include_str!("fixtures/j103_u4_probe.ts");

fn compile_with(source: &str, name: &str, options: &ts2py::Options) -> String {
    ts2py::compile(source, name, options)
        .unwrap_or_else(|lines| panic!("{name} refused:\n{}", lines.join("\n")))
}

fn refusals_with(source: &str, options: &ts2py::Options) -> Vec<String> {
    match ts2py::compile(source, "t.ts", options) {
        Ok(module) => panic!("expected a refusal, got a module:\n{module}"),
        Err(lines) => lines,
    }
}

fn assert_refused_with(source: &str, expected: &str, options: &ts2py::Options) {
    let lines = refusals_with(source, options);
    assert!(
        lines.iter().any(|line| line == expected),
        "expected the line\n  {expected}\nin\n  {}",
        lines.join("\n  ")
    );
}

fn assert_refused(source: &str, expected: &str) {
    assert_refused_with(source, expected, &ts2py::Options::default());
}

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u4-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

const PROBE_DRIVER: &str = r#"
import importlib.util, sys
spec = importlib.util.spec_from_file_location("probe", sys.argv[1] + "/probe.py")
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print("\n".join(m.probe()))
"#;

const NODE_DRIVER: &str = r#"
const m = await import(process.argv[1]);
console.log(m.probe().join('\n'));
"#;

/// Every accepted shape answers on the compiled Python what Node answers: message, name, own
/// fields (set after the base constructor, before the body), `String(e)`, `instanceof`, and a
/// `catch` that tells the classes apart.
#[test]
fn j103_u4_error_constructors_answer_as_node() {
    let module = compile_with(PROBE, "j103_u4_probe.ts", &ts2py::Options::default());
    let dir = scratch("probe");
    std::fs::write(dir.join("probe.ts"), PROBE).unwrap();
    let py = {
        std::fs::write(dir.join("probe.py"), &module).unwrap();
        let run = Command::new(python())
            .args(["-I", "-c", PROBE_DRIVER])
            .arg(&dir)
            .output()
            .expect("TS2PY_PYTHON must name a working Python interpreter");
        assert!(
            run.status.success(),
            "{}",
            String::from_utf8_lossy(&run.stderr)
        );
        String::from_utf8(run.stdout).unwrap()
    };
    let node = Command::new("node")
        .args(["--input-type=module", "-e", NODE_DRIVER])
        .arg(dir.join("probe.ts"))
        .output()
        .expect("Node is required to check JS semantics");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        node.status.success(),
        "{}",
        String::from_utf8_lossy(&node.stderr)
    );
    let node = String::from_utf8(node.stdout).unwrap();
    assert_eq!(py.lines().count(), 14, "{py}");
    assert_eq!(py, node);
    assert!(py.contains("Late | message=late 3 | name=Late! | String=Late!: late 3"));
    assert!(py.contains("code=7,tag=field,seen=field before the body"));
}

/// The lowering: the base's `__init__` first, then the fields, then the rest of the body; a
/// constructor's `return;` ends `__init__`.
#[test]
fn j103_u4_the_base_runs_first_then_the_fields_then_the_body() {
    let module = compile_with(PROBE, "j103_u4_probe.ts", &ts2py::Options::default());
    for expected in [
        "    def __init__(self, message, *_):\n        _JsError.__init__(self, message)\n        self.name = _js_new_target_name(self)\n",
        "    def __init__(self, code, detail, *_):\n        _JsError.__init__(self, _js_add(_js_add(_js_add(\"code \", code), \": \"), detail))\n        self.code = _JS_UNDEFINED\n        self.tag = \"field\"\n        self.seen = _JS_UNDEFINED\n        self.code = code\n",
        "    def __init__(self, *_):\n        _JsError.__init__(self)\n",
        "    def __init__(self, n, *_):\n        Base.__init__(self, _js_add(\"late \", n))\n        self.name = \"Late!\"\n",
        "        if _js_truthy(stop):\n            return\n",
    ] {
        assert!(
            module.contains(expected),
            "missing\n{expected}\nin\n{module}"
        );
    }
}

/// What stays refused, each by its own sentence.
#[test]
fn j103_u4_refusals() {
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    const x = m;\n    super(x);\n  }\n}\n",
        "t.ts:2:3: unsupported constructor in a class that extends Error whose first statement is not super(...): constructor(m: string) { ...",
    );
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    const x = m;\n    super(x);\n  }\n}\n",
        "t.ts:4:5: unsupported super(...) anywhere but as the first statement of a constructor: super(x)",
    );
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    super(m);\n    super(m);\n  }\n}\n",
        "t.ts:4:5: unsupported super(...) anywhere but as the first statement of a constructor: super(m)",
    );
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    if (m) {\n      super(m);\n    } else {\n      super('x');\n    }\n  }\n}\n",
        "t.ts:6:7: unsupported super(...) anywhere but as the first statement of a constructor: super('x')",
    );
    assert_refused(
        "export class E extends Error {\n  constructor() {\n    super(this.message);\n  }\n}\n",
        "t.ts:3:11: unsupported this before super(...): this",
    );
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    super(m);\n    return {};\n  }\n}\n",
        "t.ts:4:5: unsupported return of a value in a constructor: return {};",
    );
    assert_refused(
        "export class E extends Error {\n  constructor(m: string) {\n    super(super(m));\n  }\n}\n",
        "t.ts:3:11: unsupported super(...) anywhere but as the first statement of a constructor: super(m)",
    );
    assert_refused(
        "export class E extends Error {\n  m(): string {\n    return new.target.name;\n  }\n}\n",
        "t.ts:3:12: unsupported new.target other than new.target.name in a constructor: new.target.name",
    );
    assert_refused(
        "export class C {\n  constructor() {\n    super();\n  }\n}\n",
        "t.ts:3:5: unsupported super(...) anywhere but as the first statement of a constructor: super()",
    );
}

const ERRORS_TS: &str = "export class AppError extends Error {\n  constructor(message: string) {\n    super(message);\n    this.name = new.target.name;\n  }\n}\n\nexport class NotFound extends AppError {}\n\nexport function make(m: string): AppError {\n  return new NotFound(m);\n}\n\nexport function face(e: AppError): string {\n  return e.name + '|' + e.message + '|' + String(e) + '|' + (e instanceof AppError) + '|' + (e instanceof NotFound);\n}\n";

fn host(toml: &str) -> ts2py::Options {
    let host = ts2py::Host::parse(toml, std::path::Path::new(".")).unwrap();
    ts2py::Options {
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

const ROW: &str = "[[python_args]]\nmodule = \"t.ts\"\nname = \"AppError\"\ndoc = \"Base for all app errors.\"\nwhy = \"Python is the reference.\"\n";

const ARGS_DRIVER: &str = r#"
import importlib.util, pickle, sys
spec = importlib.util.spec_from_file_location("pa", sys.argv[1] + "/pa.py")
m = importlib.util.module_from_spec(spec); sys.modules["pa"] = m; spec.loader.exec_module(m)
U = m._JS_UNDEFINED
class Hand(m.AppError):
    pass
print("doc", repr(m.AppError.__doc__), repr(m.NotFound.__doc__))
for cls in (m.AppError, m.NotFound, Hand):
    for args in [("boom",), (), (None,), (5,), ("a", "b"), ("café ไทย",), ("",)]:
        e = cls(*args)
        ref = Exception(*args)
        back = pickle.loads(pickle.dumps(e))
        same = (e.args == ref.args and str(e) == str(ref)
                and repr(e) == cls.__name__ + repr(ref)[len("Exception"):]
                and type(back) is cls and back.args == e.args and str(back) == str(e))
        js = m._js_get(e, "message")
        print(cls.__name__, repr(args), "cpython" if same else "MOVED", repr(e.name),
              "undefined" if js is U else repr(js))
print("compiled", m.face(m.make("x")))
print("compiled", m.face(Hand("y")))
"#;

/// Row 2: Python's construction is CPython's for every argument shape, on the class, its compiled
/// subclass and a hand-written subclass; compiled code reads JS's `message` and `name`; pickling
/// round-trips; the row's docstring is the class's `__doc__`.
#[test]
fn j103_u4_python_args_construct_as_cpython_and_read_as_js() {
    let options = host(ROW);
    let module = compile_with(ERRORS_TS, "t.ts", &options);
    assert!(
        module.contains("class AppError(_JsPyArgsError):\n    _js_name")
            && module.contains("\n\n\n_js_class_doc(AppError, \"Base for all app errors.\")\n"),
        "{module}"
    );
    assert!(
        module.contains(
            // J103-UX (review F2): a `[[python_args]]` constructor's `this.k = v` is
            // `_js_init_own`, so a Python subclass's own `name` stays its own. J103-UX2 (row d):
            // these general steps now follow a one-frame path for a plain construction
            // (`tests/j103_ux2.rs`, row d), so the pin starts at that path's `return`.
            "            return\n        _JsPyArgsError.__init__(self, *_js_args)\n        _js_init_own(self, \"name\", _js_new_target_name(self))\n"
        ),
        "{module}"
    );
    assert!(module.contains("class NotFound(AppError):"), "{module}");
    let dir = scratch("args");
    std::fs::write(dir.join("pa.py"), &module).unwrap();
    let run = Command::new(python())
        .args(["-I", "-c", ARGS_DRIVER])
        .arg(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let out = String::from_utf8(run.stdout).unwrap();
    assert!(!out.contains("MOVED"), "{out}");
    assert_eq!(
        out.lines().filter(|l| l.contains(" cpython ")).count(),
        21,
        "{out}"
    );
    for expected in [
        "doc 'Base for all app errors.' None",
        "AppError ('boom',) cpython 'AppError' 'boom'",
        "AppError () cpython 'AppError' ''",
        "AppError (None,) cpython 'AppError' 'null'",
        "NotFound (5,) cpython 'NotFound' '5'",
        "NotFound ('a', 'b') cpython 'NotFound' 'a'",
        "Hand ('a', 'b') cpython 'Hand' 'a'",
        "compiled NotFound|x|NotFound: x|true|true",
        "compiled Hand|y|Hand: y|true|false",
    ] {
        assert!(out.contains(expected), "missing {expected:?} in\n{out}");
    }
}

/// Row 2's refusals, and the host file's own checks.
#[test]
fn j103_u4_python_args_refusals_and_host_checks() {
    let options = host(ROW);
    assert_refused_with(
        "export class Other extends Error {}\nexport class AppError extends Other {}\n",
        "t.ts:2:14: unsupported [[python_args]] class that does not extend Error itself: AppError",
        &options,
    );
    assert_refused_with(
        "export class AppError extends Error {\n  constructor(message: string) {\n    super('app: ' + message);\n  }\n}\n",
        "t.ts:2:3: unsupported super(...) in a [[python_args]] class that does not pass the constructor's parameters on unchanged: constructor(message: string) { ...",
        &options,
    );
    let no_why = "[[python_args]]\nmodule = \"t.ts\"\nname = \"AppError\"\nwhy = \" \"\n";
    assert_eq!(
        ts2py::Host::parse(no_why, std::path::Path::new(".")).unwrap_err(),
        "python_args AppError of t.ts: no why"
    );
    let twice = format!("{ROW}{ROW}");
    assert_eq!(
        ts2py::Host::parse(&twice, std::path::Path::new(".")).unwrap_err(),
        "python_args AppError of t.ts: declared twice"
    );
    let parsed = ts2py::Host::parse(ROW, std::path::Path::new(".")).unwrap();
    assert_eq!(
        parsed.python_args,
        vec![ts2py::PythonArgs {
            module: "t.ts".to_string(),
            name: "AppError".to_string(),
            doc: Some("Base for all app errors.".to_string()),
            why: "Python is the reference.".to_string(),
        }]
    );
}

/// Row 2: a forwarding constructor whose body reads a parameter binds it from the arguments
/// (`undefined` when not passed, as JS's missing argument); one it does not read is not bound.
#[test]
fn j103_u4_python_args_binds_the_parameters_the_body_reads() {
    let row =
        "[[python_args]]\nmodule = \"t.ts\"\nname = \"Echo\"\nwhy = \"Python is the reference.\"\n";
    let source = "export class Echo extends Error {\n  constructor(m: string, unused: string) {\n    super(m, unused);\n    this.name = 'Echo:' + m;\n  }\n}\n";
    let module = compile_with(source, "t.ts", &host(row));
    assert!(
        module.contains(
            // J103-UX (review F2): `_js_init_own` (see above).
            "        _JsPyArgsError.__init__(self, *_js_args)\n        m = _js_args[0] if len(_js_args) > 0 else _JS_UNDEFINED\n        _js_init_own(self, \"name\", "
        ),
        "{module}"
    );
    assert!(!module.contains("unused = _js_args"), "{module}");
    assert!(!module.contains("\n_js_class_doc(Echo"), "{module}");
    let dir = scratch("echo");
    std::fs::write(dir.join("echo.py"), &module).unwrap();
    let driver = "import importlib.util, sys\nspec = importlib.util.spec_from_file_location('echo', sys.argv[1] + '/echo.py')\nm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\nfor args in [('x',), (), ('x', 'y', 'z')]:\n    e = m.Echo(*args)\n    print(repr(e.name), repr(e.args))\n";
    let run = Command::new(python())
        .args(["-I", "-c", driver])
        .arg(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    assert_eq!(
        String::from_utf8(run.stdout).unwrap(),
        "'Echo:x' ('x',)\n'Echo:undefined' ()\n'Echo:x' ('x', 'y', 'z')\n"
    );
}
