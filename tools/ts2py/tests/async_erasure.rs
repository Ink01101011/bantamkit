//! J103-C1 (R1, owner 2026-12-11): `async` / `await` lowered by erasure (SUBSET.md, *Async
//! functions*; RULES.md, *J103-C1*).
//!
//! An `async function` / async method is a plain `def`, `await e` is `e`, and the generated Python
//! is synchronous. That answers what Node answers only because every async call is the operand of
//! an `await`, in its own module and across modules: the callee then runs to its end (effects and
//! throw) before anything after the `await` runs, on both sides. Every other way to hold or start
//! an async call is a named refusal.
//!
//! `accepted_forms_answer_like_node` runs `tests/fixtures/async_erasure/main.ts` (with `lib.ts`,
//! compiled in the same call, and the `fetchValue` Promise adapter) on Node and the generated
//! Python under `TS2PY_PYTHON`, and compares what both printed: results, the order of every
//! effect (the shared log) and the exception that escapes.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

const LIB: &str = include_str!("fixtures/async_erasure/lib.ts");
const MAIN: &str = include_str!("fixtures/async_erasure/main.ts");
const IO: &str = include_str!("fixtures/async_erasure/io.ts");

const HOST: &str = r#"adapter_source = "adapters.py"
[[adapter]]
module = "src/io.ts"
name = "fetchValue"
py_name = "fetch_value"
kind = "function"
promise = true
why = "test: the probe's Promise adapter (io.ts on Node, adapters.py on Python)"
"#;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/async_erasure")
}

fn options() -> ts2py::Options {
    let host = ts2py::host::Host::parse(HOST, &fixtures()).expect("the test host parses");
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: Arc::new(host),
        ..ts2py::Options::default()
    }
}

fn compile(main: &str) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    ts2py::compile_modules(&[("src/lib.ts", LIB), ("src/main.ts", main)], &options())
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
        "{who} failed:\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn accepted_forms_answer_like_node() {
    let modules = compile(MAIN).unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let dir = scratch("async-erasure");

    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options().host;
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
    let python = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .arg("-c")
        .arg(concat!(
            "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import main as m\n",
            "print(m.probe())\n",
            "print(m.ask_both(m.EchoAsker(), lambda q: 'S:' + q))\n",
            "try:\n    m.escape()\nexcept Exception as e:\n    print('escaped', e)\n",
            "print('log', m.log_line())\n",
        ))
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");

    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    let to_ts = |s: &str| {
        s.replace("'./lib.js'", "'./lib.ts'")
            .replace("'./io.js'", "'./io.ts'")
    };
    std::fs::write(node_dir.join("lib.ts"), to_ts(LIB)).unwrap();
    std::fs::write(node_dir.join("main.ts"), to_ts(MAIN)).unwrap();
    std::fs::write(node_dir.join("io.ts"), IO).unwrap();
    std::fs::write(
        node_dir.join("run.mjs"),
        concat!(
            "const m = await import(new URL('./main.ts', import.meta.url));\n",
            "console.log(await m.probe());\n",
            "console.log(await m.askBoth(new m.EchoAsker(), async (q) => 'S:' + q));\n",
            "try { await m.escape(); } catch (e) { console.log('escaped', e.message); }\n",
            "console.log('log', m.logLine());\n",
        ),
    )
    .unwrap();
    let node = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");

    let py = stdout(python, "python");
    let js = stdout(node, "node");
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(js.contains("escaped failed: escaping"), "{js}");
    assert!(js.contains("chat end 3 6"), "{js}");
    assert!(js.contains("|param S:q5|set|maybe S:q6/no sender"), "{js}");
    assert_eq!(py, js, "the generated Python differs from Node");
}

/// The refused forms, each with its sentence. `src/lib.ts` is compiled in the same call, so its
/// `work`, `fail` and `Svc` are another module's async function and class.
#[test]
fn refused_forms_are_named() {
    let cases: &[(&str, &str)] = &[
        // The cross-module probe of the spike: an imported async function and an imported class's
        // async method, called and not awaited.
        (
            "import { Svc, work } from './lib.js';\nexport async function f(): Promise<void> {\n  work(1);\n  new Svc().chat(2);\n  await work(3);\n}\n",
            "src/main.ts:3:3: unsupported async call anywhere but as the operand of await: work(1)",
        ),
        (
            "import { Svc, work } from './lib.js';\nexport async function f(): Promise<void> {\n  work(1);\n  new Svc().chat(2);\n  await work(3);\n}\n",
            "src/main.ts:4:3: unsupported async call anywhere but as the operand of await: new Svc().chat(2)",
        ),
        // The module's own async function, from a sync function.
        (
            "async function g(): Promise<number> {\n  return 1;\n}\nexport function f(): void {\n  g();\n}\n",
            "src/main.ts:5:3: unsupported async call anywhere but as the operand of await: g()",
        ),
        // Held, to be awaited later.
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<number> {\n  const p = work(1);\n  return await p;\n}\n",
            "src/main.ts:3:13: unsupported async call anywhere but as the operand of await: work(1)",
        ),
        // `return f()` from an async function (a rejection would escape its try).
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<number> {\n  return work(1);\n}\n",
            "src/main.ts:3:10: unsupported async call anywhere but as the operand of await: work(1)",
        ),
        // An operand of `await` that is not itself the call.
        (
            "import { work } from './lib.js';\nexport async function f(c: boolean): Promise<number> {\n  return await (c ? work(1) : work(2));\n}\n",
            "src/main.ts:3:21: unsupported async call anywhere but as the operand of await: work(1)",
        ),
        // A Promise adapter.
        (
            "import { fetchValue } from './io.js';\nexport async function f(): Promise<void> {\n  fetchValue(1);\n}\n",
            "src/main.ts:3:3: unsupported async call anywhere but as the operand of await: fetchValue(1)",
        ),
        // A binding typed as a function answering a Promise.
        (
            "export async function f(s: (q: string) => Promise<string>): Promise<void> {\n  s('q');\n}\n",
            "src/main.ts:2:3: unsupported async call anywhere but as the operand of await: s('q')",
        ),
        // ... through an alias of that type.
        (
            "type Sampler = (q: string) => Promise<string>;\nexport async function f(s: Sampler | null): Promise<void> {\n  if (s !== null) {\n    s('q');\n  }\n}\n",
            "src/main.ts:4:5: unsupported async call anywhere but as the operand of await: s('q')",
        ),
        // An interface method answering a Promise.
        (
            "interface Asker {\n  ask(q: string): Promise<string>;\n}\nexport async function f(a: Asker): Promise<void> {\n  a.ask('q');\n}\n",
            "src/main.ts:5:3: unsupported async call anywhere but as the operand of await: a.ask('q')",
        ),
        // An async method of this module's class, on `this`.
        (
            "export class A {\n  async m(): Promise<number> {\n    return 1;\n  }\n  async n(): Promise<void> {\n    this.m();\n  }\n}\n",
            "src/main.ts:6:5: unsupported async call anywhere but as the operand of await: this.m()",
        ),
        // An async function named as a value.
        (
            "import { work } from './lib.js';\nexport function f(): unknown {\n  const g = work;\n  return g;\n}\n",
            "src/main.ts:3:13: unsupported async function used as a value (it may only be called, as the operand of await): work",
        ),
        (
            "async function g(): Promise<number> {\n  return 1;\n}\nexport const h = g;\n",
            "src/main.ts:4:18: unsupported async function used as a value (it may only be called, as the operand of await): g",
        ),
        // An async member taken as a value: read, or destructured.
        (
            "import { Svc } from './lib.js';\nexport function f(s: Svc): unknown {\n  const c = s.chat;\n  return c;\n}\n",
            "src/main.ts:3:13: unsupported async member read as a value (it may only be called, as the operand of await): s.chat",
        ),
        (
            "import { Svc } from './lib.js';\nexport async function f(): Promise<void> {\n  const { chat } = new Svc();\n  chat(1);\n}\n",
            "src/main.ts:3:11: unsupported async member read as a value (it may only be called, as the operand of await): chat",
        ),
        (
            "export class A {\n  send: (q: string) => Promise<string>;\n  constructor(send: (q: string) => Promise<string>) {\n    this.send = send;\n  }\n  f(): unknown {\n    return this.send;\n  }\n}\n",
            "src/main.ts:7:12: unsupported async member read as a value (it may only be called, as the operand of await): this.send",
        ),
        // Promise itself.
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<unknown> {\n  return await Promise.all([work(1), work(2)]);\n}\n",
            "src/main.ts:3:16: unsupported Promise (each async call is awaited where it is made); to run work at once, give f and the async functions it starts async_kept rows: Promise.all([work(1), work(2)])",
        ),
        (
            "export async function f(): Promise<unknown> {\n  return await new Promise((r) => r(1));\n}\n",
            "src/main.ts:2:16: unsupported Promise (each async call is awaited where it is made): new Promise((r) => r(1))",
        ),
        (
            "export function f(): unknown {\n  const P = Promise;\n  return P;\n}\n",
            "src/main.ts:2:13: unsupported Promise (each async call is awaited where it is made): Promise",
        ),
        // The promise methods.
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<unknown> {\n  return await work(1).then((v) => v + 1);\n}\n",
            "src/main.ts:3:16: unsupported promise method .then (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: work(1).then((v) => v + 1)",
        ),
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<unknown> {\n  return await work(1).catch(() => 0);\n}\n",
            "src/main.ts:3:16: unsupported promise method .catch (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: work(1).catch(() => 0)",
        ),
        (
            "import { work } from './lib.js';\nexport async function f(): Promise<unknown> {\n  return await work(1).finally(() => 0);\n}\n",
            "src/main.ts:3:16: unsupported promise method .finally (await the async call instead); to run work at once, give f and the async functions it starts async_kept rows: work(1).finally(() => 0)",
        ),
        // A Promise-typed binding.
        (
            "export async function f(p: Promise<number>): Promise<number> {\n  return await p;\n}\n",
            "src/main.ts:1:26: unsupported Promise-typed binding (an async call is awaited where it is made): : Promise<number>",
        ),
        // `for await`.
        (
            "export async function f(xs: number[]): Promise<number> {\n  let t = 0;\n  for await (const x of xs) {\n    t = t + x;\n  }\n  return t;\n}\n",
            "src/main.ts:3:3: unsupported for await; to run work at once, give f and the async functions it starts async_kept rows: for await (const x of xs) { ...",
        ),
        // Async arrows: a module const, a callback, a local.
        (
            "export const f = async (): Promise<number> => 1;\n",
            "src/main.ts:1:18: unsupported async arrow function (declare an async function instead): async (): Promise<number> => 1",
        ),
        (
            "export function f(xs: number[]): unknown {\n  return xs.map(async (x) => x);\n}\n",
            "src/main.ts:2:17: unsupported async arrow function (declare an async function instead): async (x) => x",
        ),
        // An async generator.
        (
            "export async function* f(): AsyncGenerator<number> {\n  yield 1;\n}\n",
            "src/main.ts:1:8: unsupported async generator function: async function* f(): AsyncGenerator<number> { ...",
        ),
        // `await` at module level.
        (
            "import { work } from './lib.js';\nexport const x = await work(1);\n",
            "src/main.ts:2:18: unsupported await outside an async function: await work(1)",
        ),
        // J103-CX (review F1): a Promise-callable binding read as a value, aliased (`const`,
        // `let`), stored in an array, or handed to a parameter not annotated Promise-callable.
        (
            "export async function go(fn: (x: number) => Promise<number>): Promise<void> {\n  const g = fn;\n  g(1);\n}\n",
            "src/main.ts:2:13: unsupported Promise-callable binding read as a value (it may only be called, as the operand of await): fn",
        ),
        (
            "export async function go(fn: (x: number) => Promise<number>): Promise<void> {\n  let g = fn;\n  g(1);\n}\n",
            "src/main.ts:2:11: unsupported Promise-callable binding read as a value (it may only be called, as the operand of await): fn",
        ),
        (
            "export async function go(fn: (x: number) => Promise<number>): Promise<void> {\n  const fns = [fn];\n  for (const f of fns) {\n    f(1);\n  }\n}\n",
            "src/main.ts:2:16: unsupported Promise-callable binding read as a value (it may only be called, as the operand of await): fn",
        ),
        (
            "function call(cb: (x: number) => unknown): void {\n  cb(1);\n}\nexport async function go(fn: (x: number) => Promise<number>): Promise<void> {\n  call(fn);\n}\n",
            "src/main.ts:5:8: unsupported Promise-callable binding read as a value (it may only be called, as the operand of await): fn",
        ),
        // ... a generic alias of a Promise-answering function type, on a binding or a member.
        (
            "type AF<T> = (x: T) => Promise<T>;\nexport async function go(fn: AF<number>): Promise<void> {\n  fn(1);\n}\n",
            "src/main.ts:3:3: unsupported async call anywhere but as the operand of await: fn(1)",
        ),
        (
            "type Fn<T> = () => Promise<T>;\ninterface Runner {\n  start: Fn<void>;\n}\nclass K {\n  start(): number {\n    return 1;\n  }\n}\nexport async function go(o: Runner): Promise<number> {\n  o.start();\n  return new K().start();\n}\n",
            "src/main.ts:11:3: unsupported async call anywhere but as the operand of await: o.start()",
        ),
        // ... a member of an object type written inline, at any depth of a module-level
        // declaration (`K` declares the same name sync, so the base compiler took the call).
        (
            "class K {\n  start(): number {\n    return 1;\n  }\n}\nexport async function go(o: { start(): Promise<void> }): Promise<number> {\n  o.start();\n  return new K().start();\n}\n",
            "src/main.ts:7:3: unsupported async call anywhere but as the operand of await: o.start()",
        ),
        (
            "class K {\n  start(): number {\n    return 1;\n  }\n}\nexport async function go(o: { inner: { start: () => Promise<void> }[] }): Promise<number> {\n  o.inner[0].start();\n  return new K().start();\n}\n",
            "src/main.ts:7:3: unsupported async call anywhere but as the operand of await: o.inner[0].start()",
        ),
        // ... written only inside a body, which only `unknown`, `any` or a cast reaches: refused
        // where it annotates a binding or a cast.
        (
            "class K {\n  begin(): number {\n    return 1;\n  }\n}\nexport async function go(x: unknown): Promise<number> {\n  const o: { begin(): Promise<void> } = x as never;\n  o.begin();\n  return new K().begin();\n}\n",
            "src/main.ts:7:10: unsupported async member of an object type written inside a function (declare the type at module level): : { begin(): Promise<void> }",
        ),
        (
            "class K {\n  begin(): number {\n    return 1;\n  }\n}\nexport async function go(x: unknown): Promise<number> {\n  const o = x as { begin(): Promise<void> };\n  o.begin();\n  return new K().begin();\n}\n",
            "src/main.ts:7:13: unsupported async member of an object type written inside a function (declare the type at module level): x as { begin(): Promise<void> }",
        ),
    ];
    let mut missing = Vec::new();
    for (source, expected) in cases {
        match compile(source) {
            Ok(_) => missing.push(format!("{expected}\n    (compiled)")),
            Err(lines) => {
                if !lines.iter().any(|l| l == expected) {
                    missing.push(format!(
                        "{expected}\n    got: {}",
                        lines.join("\n         ")
                    ));
                }
            }
        }
    }
    assert!(
        missing.is_empty(),
        "missing refusals:\n  {}",
        missing.join("\n  ")
    );
}

/// An adapter row's `promise = true` belongs to a function only.
#[test]
fn a_promise_row_needs_a_function() {
    let text = "adapter_source = \"adapters.py\"\n[[adapter]]\nname = \"C\"\npy_name = \"C\"\nkind = \"constant\"\npromise = true\nwhy = \"w\"\n";
    let err = ts2py::host::Host::parse(text, &fixtures()).expect_err("refused");
    assert_eq!(
        err,
        "adapter C (a global): promise = true needs kind function"
    );
}

/// J103-CX (review F2): a function row's `promise` is held to its TypeScript export, read from the
/// row's module path (relative to the working directory, as the inputs are). Left out for an
/// `async` export, compiled code would call the adapter unawaited (Node: `[object Promise]`,
/// Python: the value); set for a sync export, it would be wrong the other way.
#[test]
fn a_function_row_says_promise_exactly_when_its_export_answers_one() {
    let dir = scratch("async-rows");
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(
        dir.join("src/io.ts"),
        "export async function fetchNoRow(v: number): Promise<number> {\n  return v + 2;\n}\nexport function syncRow(v: number): number {\n  return v;\n}\nexport const later = (v: number): Promise<number> => Promise.resolve(v);\n",
    )
    .unwrap();
    std::fs::write(
        dir.join("adapters.py"),
        "def fetch_no_row(v):\n    return v + 2\n",
    )
    .unwrap();
    std::fs::write(
        dir.join("src/main.ts"),
        "import { fetchNoRow } from './io.js';\nexport async function run(): Promise<string> {\n  const v = fetchNoRow(1);\n  return `${v}`;\n}\n",
    )
    .unwrap();
    let row = |name: &str, py: &str, promise: &str| {
        format!(
            "[[adapter]]\nmodule = \"src/io.ts\"\nname = \"{name}\"\npy_name = \"{py}\"\nkind = \"function\"\n{promise}why = \"test\"\n"
        )
    };
    std::fs::write(
        dir.join("host.toml"),
        format!(
            "adapter_source = \"adapters.py\"\n{}{}{}",
            row("fetchNoRow", "fetch_no_row", ""),
            row("syncRow", "sync_row", "promise = true\n"),
            row("later", "later", "promise = true\n"),
        ),
    )
    .unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_ts2py"))
        .args(["src/main.ts", "--out-dir", "pkg", "--config", "host.toml"])
        .current_dir(&dir)
        .output()
        .unwrap();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(out.status.code(), Some(1), "{stderr}");
    let lines: Vec<&str> = stderr.lines().collect();
    assert_eq!(
        lines,
        [
            "src/io.ts:1:23: unsupported adapter row without promise = true, for a function answering a Promise: fetchNoRow",
            "src/io.ts:4:17: unsupported promise = true on an adapter row, for a function answering no Promise: syncRow",
        ],
        "{stderr}"
    );
}

/// J103-H1 (CX-8, review F6): a member that the receiver's declared type makes a property holding a
/// function answering a primitive is no async member, though another module of the call declares
/// an async member of the same name (`hostinstall.ts`'s `options.ask ?? null` beside the
/// drafters' async `ask`). `opts.ts` reads the sync property; `asker.ts` declares and awaits the
/// async one; both are compiled in one call and run on Node and the generated Python.
const ASKER: &str = "export interface Drafter {\n  readonly label: string;\n  ask(q: string): Promise<string>;\n}\nexport class Echo implements Drafter {\n  readonly label = 'echo';\n  async ask(q: string): Promise<string> {\n    return `E:${q}`;\n  }\n}\nexport async function walk(chain: readonly Drafter[], q: string): Promise<string> {\n  const out: string[] = [];\n  for (const d of chain) out.push(`${d.label}=${await d.ask(q)}`);\n  return out.join(',');\n}\n";
const OPTS: &str = "import { Echo, walk } from './asker.js';\nexport interface Opts {\n  readonly ask?: (() => boolean) | null;\n  readonly yes?: boolean;\n}\nexport function decide(options: Opts): string {\n  const ask = options.ask ?? null;\n  if (ask === null) return 'no terminal';\n  return ask() ? 'yes' : 'no';\n}\nexport async function both(flag: boolean | null): Promise<string> {\n  const o: Opts = flag === null ? {} : { ask: () => flag };\n  return `${decide(o)}|${await walk([new Echo()], 'q')}`;\n}\n";

#[test]
fn a_declared_sync_property_beside_an_async_member_answers_like_node() {
    let modules = ts2py::compile_modules(
        &[("src/asker.ts", ASKER), ("src/opts.ts", OPTS)],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let dir = scratch("async-receiver");
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    let host = options().host;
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
    let python = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .arg("-c")
        .arg(concat!(
            "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import opts as m\n",
            "for f in (True, False, None):\n    print(m.both(f))\n",
        ))
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(node_dir.join("asker.ts"), ASKER).unwrap();
    std::fs::write(
        node_dir.join("opts.ts"),
        OPTS.replace("'./asker.js'", "'./asker.ts'"),
    )
    .unwrap();
    std::fs::write(
        node_dir.join("run.mjs"),
        "const m = await import(new URL('./opts.ts', import.meta.url));\nfor (const f of [true, false, null]) console.log(await m.both(f));\n",
    )
    .unwrap();
    let node = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    let py = stdout(python, "python");
    let js = stdout(node, "node");
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(
        js, "yes|echo=E:q\nno|echo=E:q\nno terminal|echo=E:q\n",
        "{js}"
    );
    assert_eq!(py, js, "the generated Python differs from Node");
}

/// ... and the by-name check still bites where the receiver's declared type does not make the
/// member a sync-function property: no declared type, a type answering no primitive, or a member
/// a compiled class declares async.
#[test]
fn an_undeclared_receiver_is_still_held_to_the_async_member_set() {
    let cases: &[(&str, &str)] = &[
        (
            "export function f(options: Record<string, unknown>): unknown {\n  return options.ask ?? null;\n}\n",
            "src/opts.ts:2:10: unsupported async member read as a value (it may only be called, as the operand of await): options.ask",
        ),
        (
            "interface Loose {\n  readonly ask?: (() => unknown) | null;\n}\nexport function f(options: Loose): unknown {\n  return options.ask ?? null;\n}\n",
            "src/opts.ts:5:10: unsupported async member read as a value (it may only be called, as the operand of await): options.ask",
        ),
        (
            "import { Echo } from './asker.js';\nexport function f(e: Echo): unknown {\n  return e.ask;\n}\n",
            "src/opts.ts:3:10: unsupported async member read as a value (it may only be called, as the operand of await): e.ask",
        ),
    ];
    let mut missing = Vec::new();
    for (source, expected) in cases {
        match ts2py::compile_modules(
            &[("src/asker.ts", ASKER), ("src/opts.ts", source)],
            &options(),
        ) {
            Ok(_) => missing.push(format!("{expected}\n    (compiled)")),
            Err(lines) => {
                if !lines.iter().any(|l| l == expected) {
                    missing.push(format!(
                        "{expected}\n    got: {}",
                        lines.join("\n         ")
                    ));
                }
            }
        }
    }
    assert!(
        missing.is_empty(),
        "missing refusals:\n  {}",
        missing.join("\n  ")
    );
}
