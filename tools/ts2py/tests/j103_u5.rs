//! J103-U5 (job U, audit rows N1 and A1): the names matched across the whole call (the method-name
//! set a property read is held to, and the async-member set a call is held to) refined by what the
//! receiver is (RULES.md, *J103-U5*; SUBSET.md, *A method read as a value*).
//!
//! Each row is pinned twice: the form it newly accepts compiles and answers what Node answers
//! (`TS2PY_PYTHON` against Node on the same sources), and the forms it must still refuse are
//! refused with their sentence. Rows 1-4 only lift a compile-time refusal: the read they allow is
//! `_js_get`, which still refuses at run time a method of the value's actual JS type, and the
//! `*_reaches_*` tests show that refusal where an instance does arrive. Row 5 moves a call out of
//! the async-member set, so its proof is the receiver's declared nominal class.

use std::path::PathBuf;
use std::process::Command;

fn options() -> ts2py::Options {
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py::Options::default()
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-j103-u5-{name}-{}", std::process::id()));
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

/// Compile `modules` (`src/<name>.ts`) in one call, then print `main()` of `entry` on Node and in
/// the generated Python, and each of `probes` (a function of `entry` taking no argument): Node
/// prints `typeof` of what it answers, Python the message of what it raises. Returns (node,
/// python).
fn run(modules: &[(&str, &str)], entry: &str, probes: &[&str]) -> (String, String) {
    static RUNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let run_id = RUNS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let named: Vec<(String, &str)> = modules
        .iter()
        .map(|(n, s)| (format!("src/{n}.ts"), *s))
        .collect();
    let sources: Vec<(&str, &str)> = named.iter().map(|(n, s)| (n.as_str(), *s)).collect();
    let compiled = ts2py::compile_modules(&sources, &options())
        .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")));
    let dir = scratch(&format!("{entry}-{run_id}"));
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
        host.adapters_module("._ts2py_runtime").unwrap_or_default(),
    )
    .unwrap();
    for m in &compiled {
        std::fs::write(package.join(format!("{}.py", m.py_module)), &m.code).unwrap();
    }
    let probe_list = probes
        .iter()
        .map(|p| format!("'{p}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let driver = format!(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import {entry} as m\nprint(m.main())\nfor p in [{probe_list}]:\n    try:\n        print(p, 'answered', getattr(m, p)())\n    except TypeError as e:\n        print(p, 'refused', e)\n"
    );
    let python = Command::new(std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".into()))
        .arg("-c")
        .arg(driver)
        .arg(&dir)
        .current_dir(&dir)
        .output()
        .expect("TS2PY_PYTHON must name a working Python interpreter");
    let node_dir = dir.join("node");
    std::fs::create_dir_all(&node_dir).unwrap();
    for (name, source) in modules {
        let mut text = source.to_string();
        for (other, _) in modules {
            text = text.replace(&format!("'./{other}.js'"), &format!("'./{other}.ts'"));
        }
        std::fs::write(node_dir.join(format!("{name}.ts")), text).unwrap();
    }
    std::fs::write(
        node_dir.join("run.mjs"),
        format!(
            "const m = await import(new URL('./{entry}.ts', import.meta.url));\nconsole.log(m.main());\nfor (const p of [{probe_list}]) console.log(p, 'answered', typeof m[p]());\n"
        ),
    )
    .unwrap();
    let node = Command::new("node")
        .arg(node_dir.join("run.mjs"))
        .current_dir(&node_dir)
        .output()
        .expect("Node is required to check JS semantics");
    let js = stdout(node, "node");
    let py = stdout(python, "python");
    std::fs::remove_dir_all(&dir).unwrap();
    (js, py)
}

/// The first line of `main()`'s output on both runtimes must agree; each probe line is checked by
/// the caller.
fn same_main(js: &str, py: &str) {
    assert_eq!(
        js.lines().next(),
        py.lines().next(),
        "main() differs:\nnode:\n{js}\npython:\n{py}"
    );
}

/// Each source (the modules of one call, the last one the module under test) is refused with the
/// expected line.
fn refused(cases: &[(&[(&str, &str)], &str)]) {
    let mut missing = Vec::new();
    for (modules, expected) in cases {
        let named: Vec<(String, &str)> = modules
            .iter()
            .map(|(n, s)| (format!("src/{n}.ts"), *s))
            .collect();
        let sources: Vec<(&str, &str)> = named.iter().map(|(n, s)| (n.as_str(), *s)).collect();
        match ts2py::compile_modules(&sources, &options()) {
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

// ------------------------------------------------------------------- row 1: match arrays

/// `index` is a method name of the call (a class declares one), yet `m.index` of what `exec`
/// answered is the match's position (UTF-16 units) and `m.input` the searched string.
const MATCHES: &str = r#"export class Store {
  index(): number {
    return 1;
  }
}
const RE = /b(c)/;
export function main(): string {
  const out: string[] = [];
  for (const s of ['abc', 'xbcbc', '\u{1F600}bc', 'none', '']) {
    const m = RE.exec(s);
    if (m === null) {
      out.push('null');
      continue;
    }
    out.push(`${m.index}:${m.input}:${m[0]}:${m[1]}`);
  }
  const found = RE.exec('aabc');
  if (found) out.push(String(found.index + 1));
  out.push(String(new Store().index()));
  return out.join(',');
}
export function fromNull(): unknown {
  const m = RE.exec('zz');
  return m!.index;
}
"#;

#[test]
fn j103_u5_row1_a_match_arrays_index_and_input_answer_as_node() {
    let (js, py) = run(&[("matches", MATCHES)], "matches", &[]);
    assert_eq!(
        js.lines().next(),
        Some("1:abc:bc:c,1:xbcbc:bc:c,2:\u{1F600}bc:bc:c,null,null,3,1"),
        "{js}"
    );
    same_main(&js, &py);
}

#[test]
fn j103_u5_row1_reading_index_of_null_throws_on_both() {
    let source = MATCHES.replace(
        "export function fromNull(): unknown {\n  const m = RE.exec('zz');\n  return m!.index;\n}\n",
        "export function fromNull(): string {\n  const m = RE.exec('zz');\n  try {\n    return String(m!.index);\n  } catch (e) {\n    return 'threw';\n  }\n}\n",
    ).replace("  return out.join(',');\n}", "  out.push(fromNull());\n  return out.join(',');\n}");
    let (js, py) = run(&[("matches", &source)], "matches", &[]);
    assert!(js.lines().next().unwrap().ends_with(",threw"), "{js}");
    same_main(&js, &py);
}

#[test]
fn j103_u5_row1_twins_not_proven_a_match_stay_refused() {
    let store = "export class Store {\n  index(): number {\n    return 1;\n  }\n}\n";
    refused(&[
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import { Store } from './store.js';\nexport function f(m: RegExpExecArray | null, s: Store): number {\n  return m === null ? s.index() : m.index;\n}\n",
                ),
            ],
            "src/probe.ts:3:35: unsupported method .index read as a value (a method may only be called directly): m.index",
        ),
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import { Store } from './store.js';\nconst RE = /a/;\nexport function f(s: Store): unknown {\n  const m = RE.exec('a');\n  return m === null ? s.index() : m.map;\n}\n",
                ),
            ],
            "src/probe.ts:5:35: unsupported method .map read as a value (a method may only be called directly): m.map",
        ),
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import { Store } from './store.js';\nexport function f(xs: string[], s: Store): unknown {\n  return xs.length === 0 ? s.index() : (xs as unknown as RegExpExecArray).index;\n}\n",
                ),
            ],
            "src/probe.ts:3:40: unsupported method .index read as a value (a method may only be called directly): (xs as unknown as RegExpExecArray).index",
        ),
    ]);
}

// ------------------------------------------------------- row 2: string-keyed records

const RECORDS: &str = r#"export class Box {
  store(): number {
    return 1;
  }
  link(): number {
    return 2;
  }
}
type Rec = Record<string, unknown>;
interface Table {
  [key: string]: number;
}
export function pick(values: Record<string, unknown>): unknown {
  return values['store'] ?? 'none';
}
function viaAlias(entry: Rec): string {
  return entry['link'] === true ? 'linked' : 'not';
}
function viaIndex(t: Table, u: { [k: string]: string } | null): string {
  return `${t['store'] ?? -1}/${u === null ? '-' : u['link'] ?? '?'}`;
}
export function main(): string {
  const out: unknown[] = [pick({ store: 'x' }), pick({}), pick({ store: 0 }), pick({ store: null })];
  out.push(viaAlias({ link: true }), viaAlias({}), viaIndex({ store: 3 }, { link: 'l' }), viaIndex({}, null));
  out.push(new Box().store() + new Box().link());
  return out.map((v) => String(v)).join(',');
}
export function instance(): unknown {
  return pick(new Box() as unknown as Record<string, unknown>);
}
"#;

#[test]
fn j103_u5_row2_a_string_keyed_record_read_by_literal_answers_as_node() {
    let (js, py) = run(&[("records", RECORDS)], "records", &["instance"]);
    assert_eq!(
        js.lines().next(),
        Some("x,none,0,none,linked,not,3/l,-1/-,3"),
        "{js}"
    );
    same_main(&js, &py);
}

#[test]
fn j103_u5_row2_reaches_a_class_instance_and_is_refused_at_run_time() {
    let (js, py) = run(&[("records", RECORDS)], "records", &["instance"]);
    assert!(js.contains("instance answered function"), "{js}");
    assert!(
        py.contains(
            "instance refused ts2py: reading the method 'store' as a value is outside the subset"
        ),
        "{py}"
    );
}

#[test]
fn j103_u5_row2_twins_stay_refused() {
    let boxed = "export class Box {\n  store(): number {\n    return 1;\n  }\n}\n";
    refused(&[
        // A cast declares nothing.
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "import type { Box } from './box.js';\ntype Rec = Record<string, unknown>;\nexport function f(v: unknown, b: Box): unknown {\n  return (v as Rec)['store'] ?? b;\n}\n",
                ),
            ],
            "src/probe.ts:4:10: unsupported method .store read as a value (a method may only be called directly): (v as Rec)['store']",
        ),
        // No declared type.
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "import type { Box } from './box.js';\nexport function f(v: any, b: Box): unknown {\n  return v['store'] ?? b;\n}\n",
                ),
            ],
            "src/probe.ts:3:10: unsupported method .store read as a value (a method may only be called directly): v['store']",
        ),
        // A name a plain object inherits, or a function's, even on a record.
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "export function f(v: Record<string, unknown>): unknown {\n  return v['toString'];\n}\n",
                ),
            ],
            "src/probe.ts:2:10: unsupported method .toString read as a value (a method may only be called directly): v['toString']",
        ),
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "export function f(v: Record<string, unknown>): unknown {\n  return v['call'];\n}\n",
                ),
            ],
            "src/probe.ts:2:10: unsupported method .call read as a value (a method may only be called directly): v['call']",
        ),
        // A binding typed as the class.
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "import { Box } from './box.js';\nexport function f(v: Box): unknown {\n  return v['store'];\n}\n",
                ),
            ],
            "src/probe.ts:3:10: unsupported method .store read as a value (a method may only be called directly): v['store']",
        ),
        // A record with a property beside its index signature is not only a record.
        (
            &[
                ("box", boxed),
                (
                    "probe",
                    "import type { Box } from './box.js';\nexport function f(v: { [k: string]: unknown; size: () => number }, b: Box): unknown {\n  return v['store'] ?? b;\n}\n",
                ),
            ],
            "src/probe.ts:3:10: unsupported method .store read as a value (a method may only be called directly): v['store']",
        ),
    ]);
}

// ---------------------------------------------------------- row 3: declared data members

const SHAPES: &str = r#"export class Store {
  store(): string {
    return 'method';
  }
  present(): boolean {
    return true;
  }
  digest(): string {
    return 'm';
  }
}
export class Memory {
  readonly store: Store;
  readonly limit = 5;
  constructor(store: Store) {
    this.store = store;
  }
}
interface Options {
  readonly store: string | null;
  readonly start: number;
}
function parse(flag: boolean): Options {
  return { store: flag ? 'path' : null, start: 2 };
}
function stat(path: string): { present: boolean | null; reason: string } {
  return { present: path === '' ? null : path.length > 2, reason: 'r' };
}
function fingerprint(): { digest: string; files: number } {
  return { digest: 'abc', files: 3 };
}
export function main(): string {
  const memory = new Memory(new Store());
  const out: unknown[] = [memory.store.store(), memory.limit];
  const options = parse(true);
  const other = parse(false);
  out.push(options.store, other.store, options.start);
  out.push(stat('').present, stat('abcd').present, stat('ab').present);
  const code = fingerprint();
  out.push(code.digest, code.files);
  const typed: Memory = memory;
  out.push(typed.store === memory.store);
  return out.map((v) => String(v)).join(',');
}
"#;

#[test]
fn j103_u5_row3_declared_data_members_answer_as_node() {
    let (js, py) = run(&[("shapes", SHAPES)], "shapes", &[]);
    assert_eq!(
        js.lines().next(),
        Some("method,5,path,null,2,null,true,false,abc,3,true"),
        "{js}"
    );
    same_main(&js, &py);
}

#[test]
fn j103_u5_row3_twins_stay_refused() {
    let store = "export class Store {\n  store(): string {\n    return 'm';\n  }\n}\n";
    refused(&[
        // The member is the class's method.
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import { Store } from './store.js';\nexport function f(s: Store): unknown {\n  return s.store;\n}\n",
                ),
            ],
            "src/probe.ts:3:10: unsupported method .store read as a value (a method may only be called directly): s.store",
        ),
        // A field typed by a function alias is no data field.
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import type { Store } from './store.js';\ntype Fn = () => string;\nexport class K {\n  store: Fn | null = null;\n}\nexport function f(k: K, s: Store): unknown {\n  return k.store ?? s;\n}\n",
                ),
            ],
            "src/probe.ts:7:10: unsupported method .store read as a value (a method may only be called directly): k.store",
        ),
        // A function with no declared return type declares nothing.
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import type { Store } from './store.js';\nfunction make() {\n  return { store: 1 };\n}\nexport function f(s: Store): unknown {\n  const o = make();\n  return o.store ?? s;\n}\n",
                ),
            ],
            "src/probe.ts:7:10: unsupported method .store read as a value (a method may only be called directly): o.store",
        ),
        // A cast declares nothing.
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import type { Store } from './store.js';\ninterface O {\n  readonly store: number;\n}\nexport function f(v: unknown, s: Store): unknown {\n  return (v as O).store ?? s;\n}\n",
                ),
            ],
            "src/probe.ts:6:10: unsupported method .store read as a value (a method may only be called directly): (v as O).store",
        ),
        // A union with a member that does not declare it.
        (
            &[
                ("store", store),
                (
                    "probe",
                    "import { Store } from './store.js';\ninterface O {\n  readonly store: number;\n}\nexport function f(v: O | Store): unknown {\n  return v.store;\n}\n",
                ),
            ],
            "src/probe.ts:6:10: unsupported method .store read as a value (a method may only be called directly): v.store",
        ),
    ]);
}

// ------------------------------------------- row 4: method names scoped by the import graph

/// `tree.ts` exports a class with a `first` method; `ledger.ts` does not import it and reads
/// `row.first` of plain rows; `main.ts` imports both.
const TREE: &str = "export class Tree {\n  first(): string {\n    return 'child';\n  }\n}\nexport function make(): Tree {\n  return new Tree();\n}\n";
const LEDGER: &str =
    "export function firstOf(row: any): unknown {\n  return row.first ?? 'none';\n}\n";
const ENTRY: &str = "import { make } from './tree.js';\nimport { firstOf } from './ledger.js';\nexport function main(): string {\n  return [firstOf({ first: 7 }), firstOf({}), firstOf({ first: 'x' }), make().first()].map((v) => String(v)).join(',');\n}\nexport function instance(): unknown {\n  return firstOf(make());\n}\n";

#[test]
fn j103_u5_row4_a_module_that_cannot_import_the_class_reads_the_name_as_data() {
    let (js, py) = run(
        &[("tree", TREE), ("ledger", LEDGER), ("main", ENTRY)],
        "main",
        &["instance"],
    );
    assert_eq!(js.lines().next(), Some("7,none,x,child"), "{js}");
    same_main(&js, &py);
}

#[test]
fn j103_u5_row4_reaches_an_instance_returned_to_it_and_is_refused_at_run_time() {
    let (js, py) = run(
        &[("tree", TREE), ("ledger", LEDGER), ("main", ENTRY)],
        "main",
        &["instance"],
    );
    assert!(js.contains("instance answered function"), "{js}");
    assert!(
        py.contains(
            "instance refused ts2py: reading the method 'first' as a value is outside the subset"
        ),
        "{py}"
    );
}

#[test]
fn j103_u5_row4_twins_modules_that_import_the_class_stay_refused() {
    let reader = |import: &str| {
        format!(
            "{import}\nexport function firstOf(row: any): unknown {{\n  return row.first;\n}}\n"
        )
    };
    let direct = reader(
        "import { make } from './tree.js';\nexport function g(): unknown {\n  return make();\n}",
    );
    let typed = reader(
        "import type { Tree } from './tree.js';\nexport function g(t: Tree): string {\n  return t.first();\n}",
    );
    let through = reader(
        "import { mid } from './mid.js';\nexport function g(): unknown {\n  return mid();\n}",
    );
    let mid = "import { make } from './tree.js';\nexport function mid(): unknown {\n  return make();\n}\n";
    refused(&[
        (
            &[("tree", TREE), ("probe", &direct)],
            "src/probe.ts:6:10: unsupported method .first read as a value (a method may only be called directly): row.first",
        ),
        (
            &[("tree", TREE), ("probe", &typed)],
            "src/probe.ts:6:10: unsupported method .first read as a value (a method may only be called directly): row.first",
        ),
        (
            &[("tree", TREE), ("mid", mid), ("probe", &through)],
            "src/probe.ts:6:10: unsupported method .first read as a value (a method may only be called directly): row.first",
        ),
        // A builtin prototype's name stays a method name everywhere.
        (
            &[
                ("tree", TREE),
                (
                    "probe",
                    "export function f(row: any): unknown {\n  return row.map;\n}\n",
                ),
            ],
            "src/probe.ts:2:10: unsupported method .map read as a value (a method may only be called directly): row.map",
        ),
    ]);
}

// ------------------------------------------------- row 5: a sync receiver of an async name

/// `transport.ts` declares an async `close`; `zip.ts` a NOMINAL class (a private field) with a
/// sync `close`; `docs.ts` calls `close()` un-awaited on receivers declared that class: by an
/// annotation (with `| null`), by `?? openZip()`, by a declared tuple, by `new`. The shared log
/// shows every effect in order on both runtimes.
const TRANSPORT: &str = "import { log } from './zip.js';\nexport class Transport {\n  async close(): Promise<void> {\n    log.push('transport closed');\n  }\n}\n";
const ZIP: &str = "export const log: string[] = [];\nexport class Zip {\n  private readonly name: string;\n  constructor(name: string) {\n    this.name = name;\n  }\n  close(): void {\n    log.push(`closed ${this.name}`);\n  }\n}\nexport function openZip(name: string): Zip {\n  return new Zip(name);\n}\n";
const DOCS: &str = r#"import { Transport } from './transport.js';
import { Zip, log, openZip } from './zip.js';
function sniff(name: string): [string, Zip | null] {
  return [name, name === '' ? null : new Zip(name)];
}
function read(path: string, opened: Zip | null = null): string {
  const zf = opened ?? openZip(path);
  log.push(`read ${path}`);
  if (opened === null) zf.close();
  log.push(`after ${path}`);
  return path;
}
export function main(): string {
  let zf: Zip | null = openZip('a');
  zf.close();
  log.push('after a');
  read('b');
  read('c', new Zip('c2'));
  const [kind, opened] = sniff('d');
  if (opened !== null) opened.close();
  log.push(`after ${kind}`);
  new Zip('e').close();
  log.push('end');
  return log.join(',');
}
"#;

#[test]
fn j103_u5_row5_a_nominal_sync_receiver_beside_an_async_close_answers_as_node() {
    let (js, py) = run(
        &[("zip", ZIP), ("transport", TRANSPORT), ("docs", DOCS)],
        "docs",
        &[],
    );
    assert_eq!(
        js.lines().next(),
        Some(
            "closed a,after a,read b,closed b,after b,read c,after c,closed d,after d,closed e,end"
        ),
        "{js}"
    );
    same_main(&js, &py);
}

#[test]
fn j103_u5_row5_twins_stay_held_to_the_async_member_set() {
    let plain = "export class Plain {\n  close(): void {}\n}\n";
    let sub = "import { Zip } from './zip.js';\nexport class Slow extends Zip {\n  async close(): Promise<void> {}\n}\n";
    refused(&[
        // Not nominal: an object with an async close may stand for it.
        (
            &[
                ("transport", TRANSPORT_PLAIN),
                ("plain", plain),
                (
                    "probe",
                    "import { Plain } from './plain.js';\nexport function f(p: Plain): void {\n  p.close();\n}\n",
                ),
            ],
            "src/probe.ts:3:3: unsupported async call anywhere but as the operand of await: p.close()",
        ),
        // A subclass of the call declares close async.
        (
            &[
                ("transport", TRANSPORT),
                ("zip", ZIP),
                ("slow", sub),
                (
                    "probe",
                    "import { Zip } from './zip.js';\nexport function f(z: Zip): void {\n  z.close();\n}\n",
                ),
            ],
            "src/probe.ts:3:3: unsupported async call anywhere but as the operand of await: z.close()",
        ),
        // No declared type.
        (
            &[
                ("transport", TRANSPORT),
                ("zip", ZIP),
                (
                    "probe",
                    "export function f(z: any): void {\n  z.close();\n}\n",
                ),
            ],
            "src/probe.ts:2:3: unsupported async call anywhere but as the operand of await: z.close()",
        ),
        // A cast declares nothing.
        (
            &[
                ("transport", TRANSPORT),
                ("zip", ZIP),
                (
                    "probe",
                    "import { Zip } from './zip.js';\nexport function f(z: unknown): void {\n  (z as Zip).close();\n}\n",
                ),
            ],
            "src/probe.ts:3:3: unsupported async call anywhere but as the operand of await: (z as Zip).close()",
        ),
        // A union with the class whose close is async.
        (
            &[
                ("transport", TRANSPORT),
                ("zip", ZIP),
                (
                    "probe",
                    "import { Zip } from './zip.js';\nimport { Transport } from './transport.js';\nexport function f(z: Zip | Transport): void {\n  z.close();\n}\n",
                ),
            ],
            "src/probe.ts:4:3: unsupported async call anywhere but as the operand of await: z.close()",
        ),
        // The class whose close is async.
        (
            &[
                ("transport", TRANSPORT),
                ("zip", ZIP),
                (
                    "probe",
                    "import { Transport } from './transport.js';\nexport function f(t: Transport): void {\n  t.close();\n}\n",
                ),
            ],
            "src/probe.ts:3:3: unsupported async call anywhere but as the operand of await: t.close()",
        ),
    ]);
}

const TRANSPORT_PLAIN: &str = "export class Transport {\n  async close(): Promise<void> {}\n}\n";

/// The adapter half: a class adapter row's class, read from its TypeScript module.
fn adapter_case(seam: &str, user: &str) -> Result<Vec<ts2py::Compiled>, Vec<String>> {
    let dir = scratch(&format!("seam-{}", seam.len()));
    let src = dir.join("src");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("seam.ts"), seam).unwrap();
    let seam_path = src.join("seam.ts").to_string_lossy().to_string();
    std::fs::write(dir.join("adapters.py"), "class DocZipReader:\n    pass\n").unwrap();
    let host = format!(
        "adapter_source = \"adapters.py\"\n[[adapter]]\nmodule = \"{seam_path}\"\nname = \"ZipReader\"\npy_name = \"DocZipReader\"\nkind = \"imported-class\"\nmethods = [\"close\", \"read\"]\nwhy = \"test: an imported class adapter\"\n"
    );
    let host = ts2py::host::Host::parse(&host, &dir).expect("the test host parses");
    let options = ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        host: std::sync::Arc::new(host),
        ..ts2py::Options::default()
    };
    let transport = src.join("transport.ts").to_string_lossy().to_string();
    let main = src.join("main.ts").to_string_lossy().to_string();
    let out = ts2py::compile_modules(
        &[(transport.as_str(), TRANSPORT_PLAIN), (main.as_str(), user)],
        &options,
    );
    std::fs::remove_dir_all(&dir).unwrap();
    out
}

#[test]
fn j103_u5_row5_an_adapter_class_read_from_its_module() {
    let user = "import { ZipReader } from './seam.js';\nexport function f(z: ZipReader | null): void {\n  if (z !== null) z.close();\n}\n";
    let nominal = "export class ZipReader {\n  private readonly data: number[] = [];\n  close(): void {}\n  read(): number {\n    return 0;\n  }\n}\n";
    assert!(
        adapter_case(nominal, user).is_ok(),
        "{:?}",
        adapter_case(nominal, user).err()
    );
    let structural =
        "export class ZipReader {\n  close(): void {}\n  read(): number {\n    return 0;\n  }\n}\n";
    let lines = adapter_case(structural, user)
        .err()
        .expect("a structural class proves nothing");
    assert!(
        lines.iter().any(|l| l
            .ends_with("unsupported async call anywhere but as the operand of await: z.close()")),
        "{lines:?}"
    );
    let subclassed = format!(
        "{nominal}export class Lazy extends ZipReader {{\n  async close(): Promise<void> {{}}\n}}\n"
    );
    let lines = adapter_case(&subclassed, user)
        .err()
        .expect("an async override proves nothing");
    assert!(
        lines.iter().any(|l| l
            .ends_with("unsupported async call anywhere but as the operand of await: z.close()")),
        "{lines:?}"
    );
}
