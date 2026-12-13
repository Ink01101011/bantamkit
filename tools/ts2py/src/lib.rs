//! ts2py: compile a TypeScript module, in the subset `SUBSET.md` lists, into a Python module.
//!
//! The parser is `oxc_parser`; this crate only lowers its AST. Anything outside the subset is a
//! compile-time refusal with a source location, never a best-effort translation.

pub mod adapters;
pub mod cli;
pub mod host;
pub mod lower;
pub mod pyfmt;
pub mod types;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use oxc_allocator::Allocator;
use oxc_parser::Parser;
use oxc_span::{SourceType, Span};
use sha2::{Digest, Sha256};

pub use host::{Host, PythonArgs, Rebound};

/// The runtime support module, pure stdlib (`python/ts2py/runtime.py`). Inlined into the output
/// unless `runtime_module` names a module to import it from (`--emit-runtime` writes this text to
/// that module's file).
pub const RUNTIME: &str = include_str!("../python/ts2py/runtime.py");

/// J90-P2: the form of a support module `--emit-runtime` / `--emit-adapters` write (and a host
/// ships): its leading comment block and `note` (the host's `shipped_note`), then every line but
/// the full-line comments and the docstring of each function or class whose body goes on after
/// it. Nothing inside a triple-quoted string is touched, so the code is the source's statement for
/// statement (`tests/shipped.rs` holds the two to one `ast.dump`, docstrings aside), and only the
/// documentation stays behind in the source.
pub fn shipped(text: &str, note: &str) -> String {
    let lines: Vec<&str> = text.split('\n').collect();
    let mut out: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < lines.len() && lines[i].starts_with('#') {
        out.push(lines[i]);
        i += 1;
    }
    out.push(note);
    let quotes = |l: &str| l.matches("\"\"\"").count();
    let indent = |l: &str| l.len() - l.trim_start().len();
    let header = |l: &str| {
        let t = l.trim_start();
        t.starts_with("def ") || t.starts_with("async def ") || t.starts_with("class ")
    };
    let mut in_string = false;
    let mut depth: Option<i64> = None;
    while i < lines.len() {
        let line = lines[i];
        let stripped = line.trim();
        if in_string {
            out.push(line);
            if quotes(line) % 2 == 1 {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if depth.is_none() && header(line) {
            depth = Some(0);
        }
        if let Some(d) = depth {
            let open = line.chars().filter(|c| "([{".contains(*c)).count() as i64;
            let close = line.chars().filter(|c| ")]}".contains(*c)).count() as i64;
            let d = d + open - close;
            out.push(line);
            i += 1;
            if d == 0 && stripped.ends_with(':') {
                depth = None;
                if i < lines.len() {
                    let first = lines[i];
                    let body = first.trim_start();
                    if body.starts_with("\"\"\"") || body.starts_with("r\"\"\"") {
                        let opener = if body.starts_with('r') { 4 } else { 3 };
                        let end = if body[opener..].contains("\"\"\"") {
                            Some(i)
                        } else {
                            (i + 1..lines.len()).find(|&k| lines[k].contains("\"\"\""))
                        };
                        if let Some(end) = end {
                            let after =
                                (end + 1..lines.len()).find(|&k| !lines[k].trim().is_empty());
                            if after.is_some_and(|k| indent(lines[k]) >= indent(first)) {
                                i = end + 1;
                            }
                        }
                    }
                }
            } else {
                depth = Some(d);
            }
            continue;
        }
        if stripped.starts_with('#') {
            i += 1;
            continue;
        }
        out.push(line);
        if quotes(line) % 2 == 1 {
            in_string = true;
        }
        i += 1;
    }
    out.join("\n")
}

#[derive(Clone, Default)]
pub struct Options {
    /// Import the runtime helpers from this module (e.g. `._ts2py_runtime`) instead of inlining them.
    pub runtime_module: Option<String>,
    /// J86: import adapters from this module (default `._ts2py_adapters`).
    pub adapter_module: Option<String>,
    /// #337: what the project being compiled supplies (`host.rs`); empty by default.
    pub host: Arc<Host>,
}

/// One compiled module (J86).
pub struct Compiled {
    /// The TypeScript path, as printed.
    pub path: String,
    /// The Python module name (the file's stem): `<py_module>.py`.
    pub py_module: String,
    pub code: String,
}

/// Compile `source` (whose path, as printed in the header and in diagnostics, is `display_path`).
///
/// `Ok` is the whole Python module. `Err` is one line per offence:
/// `<path>:<line>:<col>: unsupported <construct>: <snippet>` (or `syntax error` for a parse error).
/// J87: rounds of the type-fact fixpoint before a module is refused as not settling.
const MAX_ROUNDS: usize = 64;
/// J91-3 (#341): rounds of the whole compile (`compile_modules`).
const MAX_COMPILE_ROUNDS: usize = 4;

pub fn compile(source: &str, display_path: &str, options: &Options) -> Result<String, Vec<String>> {
    compile_modules(&[(display_path, source)], options).map(|mut modules| modules.remove(0).code)
}

/// Compile several modules together (J86): each TypeScript module becomes one Python module, and an
/// import of one of them from another is a relative import of the generated module. An import of
/// anything else goes through the host's adapter seam (`adapters.rs`, `host.rs`) or is refused.
pub fn compile_modules(
    sources: &[(&str, &str)],
    options: &Options,
) -> Result<Vec<Compiled>, Vec<String>> {
    let allocators: Vec<Allocator> = sources.iter().map(|_| Allocator::default()).collect();
    let mut errors = Vec::new();
    let mut programs = Vec::new();
    for ((display_path, source), allocator) in sources.iter().zip(&allocators) {
        let parsed = Parser::new(allocator, source, SourceType::ts()).parse();
        if parsed.fatal_error || !parsed.diagnostics.is_empty() {
            let before = errors.len();
            for diagnostic in parsed.diagnostics.iter() {
                let offset = diagnostic.labels.first().map_or(0, |label| label.offset());
                let (line, col) = line_col(source, offset);
                errors.push(format!(
                    "{display_path}:{line}:{col}: syntax error: {}",
                    diagnostic.message
                ));
            }
            if errors.len() == before {
                errors.push(format!(
                    "{display_path}:1:1: syntax error: the parser gave up"
                ));
            }
        }
        programs.push(parsed.program);
    }
    // J103-CX (review F2): an adapter row's `promise` is held to its TypeScript export.
    check_promise_rows(&options.host, &mut errors);
    // J103-UM1: each `[[async_kept]]` / `[[async_boundary]]` row held to its module's function.
    let mut method_rows = MethodRows::default();
    let async_rows = check_async_rows(
        sources,
        &programs,
        &options.host,
        &mut method_rows,
        &mut errors,
    );
    if !errors.is_empty() {
        return Err(errors);
    }

    // What each module exports, before anything is lowered, so imports between them resolve.
    let mut ctx = lower::ModuleCtx {
        adapter_module: options
            .adapter_module
            .clone()
            .unwrap_or_else(|| "._ts2py_adapters".to_string()),
        adapters: Arc::new(options.host.adapters.clone()),
        mixed: !options.host.async_kept.is_empty(),
        ..lower::ModuleCtx::default()
    };
    ctx.class_methods
        .extend(options.host.adapters.class_methods().map(str::to_string));
    // J103-UM1: the adapter functions kept async. J103-UM5: an adapter whose module ends with the
    // row's is the row's function seen from a call that does not compile its module.
    for row in &options.host.async_kept {
        for a in &options.host.adapters.rows {
            if a.kind == adapters::AdapterKind::Function
                && a.name == row.name
                && let Some(m) = a.module.as_deref()
                && host::path_ends(m, row.module.as_str())
            {
                ctx.kept_adapters.insert((m.to_string(), a.name.clone()));
            }
        }
    }
    // J103-UM4: the kept and boundary methods, and the kept ones declared `private`.
    ctx.kept_methods = method_rows.kept;
    ctx.boundary_methods = method_rows.boundary;
    ctx.private_kept = method_rows.private;
    // J103-UM5: the kept public methods of exported classes (their body is `_js_kept_<name>`).
    ctx.public_kept = method_rows.public;
    // J103-UM3: the registration adapters' host-callback parameters.
    for row in &options.host.async_callback {
        ctx.callback_adapters
            .entry((row.module.clone(), row.name.clone()))
            .or_default()
            .insert(row.param);
    }
    // J103-CX: every adapter class's methods, an imported class's too, are sync.
    for row in &options.host.adapters.rows {
        if let adapters::AdapterKind::Class(m) | adapters::AdapterKind::ImportedClass(m) = &row.kind
        {
            ctx.sync_methods.extend(m.iter().cloned());
        }
    }
    let mut stems = Vec::new();
    // J89-5a: each module's own non-exported classes' method names (`scan_module`).
    let mut private_methods: HashMap<String, HashSet<String>> = HashMap::new();
    let mut exported_methods: HashMap<String, HashSet<String>> = HashMap::new();
    for ((display_path, _), program) in sources.iter().zip(&programs) {
        let stem = py_module_name(display_path);
        if !is_identifier(&stem) || stems.contains(&stem) {
            errors.push(format!(
                "{display_path}:1:1: unsupported module name: {stem} is not a distinct Python identifier"
            ));
        }
        stems.push(stem.clone());
        let (names, methods, private) = lower::scan_module(program);
        // J103-UM5: the exported functions kept async, each under its private Python name.
        let kept_exports: HashMap<String, String> = async_rows
            .get(*display_path)
            .map(|rows| {
                rows.public
                    .keys()
                    .filter_map(|name| {
                        let (py, _) = names.get(name)?;
                        Some((name.clone(), lower::kept_py_name(py)))
                    })
                    .collect()
            })
            .unwrap_or_default();
        // J103-U5 (row 4): the exported classes' method names, by module, for the reads.
        exported_methods.insert(display_path.to_string(), methods.clone());
        ctx.class_methods.extend(methods);
        private_methods.insert(display_path.to_string(), private);
        let decls = types::TypeDecls::read(program);
        ctx.promise_fns.extend(decls.promise_fns);
        ctx.modules.insert(
            display_path.to_string(),
            lower::ModuleExports {
                py_module: stem,
                names,
                generators: lower::generator_names(program),
                type_fields: decls.fields,
                rets: HashMap::new(),
                error_classes: HashSet::new(),
                asyncs: lower::async_names(program),
                kept: kept_exports,
                class_keys: Default::default(),
                fn_decls: HashMap::new(),
            },
        );
    }
    // J103-U5: the declared types the read and async checks use (`class_registry`).
    class_registry(&mut ctx, sources, &programs, &options.host.adapters);
    // J103-C1: what is called async in any module of the call, once every module's Promise
    // aliases are known (an interface member may be typed by another module's alias).
    for program in &programs {
        let promise_fns = &ctx.promise_fns;
        let members = lower::async_members(program, &|n| promise_fns.contains(n));
        let params = lower::promise_params(program, &|n| promise_fns.contains(n));
        ctx.async_members.extend(members);
        ctx.sync_methods.extend(lower::sync_methods(program));
        // J103-CX: a name declared twice keeps only the parameters both annotate so.
        for (name, flags) in params {
            let merged = match ctx.promise_params.get(&name) {
                Some(seen) => seen.iter().zip(&flags).map(|(a, b)| *a && *b).collect(),
                None => flags,
            };
            ctx.promise_params.insert(name, merged);
        }
    }
    // J103-UM4: the fields a class with kept methods holds a Promise-callable binding in, stored
    // by its constructor from a parameter (*held* fields), and those parameters.
    for ((display_path, _), program) in sources.iter().zip(&programs) {
        let promise_fns = &ctx.promise_fns;
        for (class, field, at) in lower::held_stores(program, &|n| promise_fns.contains(n)) {
            let key = format!("{display_path}#{class}");
            if !ctx.kept_methods.iter().any(|(k, _)| *k == key) {
                continue;
            }
            ctx.held_fields
                .entry(field)
                .or_default()
                .insert(key.clone());
            ctx.holder_params.entry(key).or_default().insert(at);
        }
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    // J94-8: close each module's Error classes over the call: a class extending `Error`, or a
    // class of its own module or one it imports from a compiled module that does.
    let bases: Vec<(String, Vec<(String, String, Option<(String, String)>)>)> = sources
        .iter()
        .zip(&programs)
        .map(|((display_path, _), program)| {
            (
                display_path.to_string(),
                lower::class_bases(program, display_path),
            )
        })
        .collect();
    loop {
        let mut grew = false;
        for (path, classes) in &bases {
            for (class, base, from) in classes {
                let is_error = match from {
                    Some((module, name)) => ctx
                        .modules
                        .get(module)
                        .is_some_and(|m| m.error_classes.contains(name)),
                    None => base == "Error" || ctx.modules[path].error_classes.contains(base),
                };
                if is_error
                    && let Some(m) = ctx.modules.get_mut(path)
                    && m.error_classes.insert(class.clone())
                {
                    grew = true;
                }
            }
        }
        if !grew {
            break;
        }
    }

    // J90-2: the import graph between the compiled modules of this call, and each module's
    // imports that lead back to it (a cycle): those are written after its body.
    let mut edges: HashMap<String, HashSet<String>> = HashMap::new();
    for ((display_path, _), program) in sources.iter().zip(&programs) {
        edges.insert(
            display_path.to_string(),
            lower::compiled_imports(program, display_path, &ctx.modules),
        );
    }
    let reaches = |from: &str, to: &str| -> bool {
        let mut seen: HashSet<&str> = HashSet::new();
        let mut stack = vec![from];
        while let Some(at) = stack.pop() {
            if at == to {
                return true;
            }
            if !seen.insert(at) {
                continue;
            }
            if let Some(next) = edges.get(at) {
                stack.extend(next.iter().map(String::as_str));
            }
        }
        false
    };

    // J103-U5 (row 4): the method names a property READ is held to, per module (J89-5a widened to
    // exported classes): the adapter classes' (as before), this module's own classes', and those
    // of the exported classes of every compiled module this one imports, directly or through
    // the call's other modules (type-only imports and re-exports too). A read elsewhere is
    // `_js_get`, which `_js_object_get` refuses at run time on an instance of such a class (an
    // instance can reach such a module only as a value handed to it), so the read answers as
    // Node does or is refused. Calls keep the whole call's `class_methods` (their dispatch).
    let mut read_methods: HashMap<String, HashSet<String>> = HashMap::new();
    {
        let mut every: HashMap<String, HashSet<String>> = HashMap::new();
        for ((display_path, _), program) in sources.iter().zip(&programs) {
            every.insert(
                display_path.to_string(),
                lower::imported_modules(program, display_path, &ctx.modules),
            );
        }
        let adapter_methods: HashSet<String> = options
            .host
            .adapters
            .class_methods()
            .map(str::to_string)
            .collect();
        for (display_path, _) in sources.iter() {
            let mut names = adapter_methods.clone();
            let mut seen: HashSet<&str> = HashSet::new();
            let mut stack = vec![*display_path];
            while let Some(at) = stack.pop() {
                if !seen.insert(at) {
                    continue;
                }
                if let Some(m) = exported_methods.get(at) {
                    names.extend(m.iter().cloned());
                }
                if let Some(next) = every.get(at) {
                    stack.extend(next.iter().map(String::as_str));
                }
            }
            if let Some(private) = private_methods.get(*display_path) {
                names.extend(private.iter().cloned());
            }
            read_methods.insert(display_path.to_string(), names);
        }
    }

    // J91-3 (#341): rounds of the whole compile. Each lowers every module with what the previous
    // round proved of the other modules' exported functions (`ModuleExports::rets`; none in the
    // first), until a round proves exactly what it was given. Every round's facts are sound: the
    // first assumes nothing of another module, and each later one only what an earlier, sound
    // round proved of the same JavaScript functions (each lowering answers what JS answers, so
    // what a function returns does not depend on how its body was lowered). A round that has not
    // settled by `MAX_COMPILE_ROUNDS` is still sound; its output is the one written.
    let rebound: Vec<&str> = options
        .host
        .rebound
        .iter()
        .map(|r| r.name.as_str())
        .collect();
    let mut settled: Vec<(lower::Lowerer<'_>, String, usize)> = Vec::new();
    for _ in 0..MAX_COMPILE_ROUNDS {
        settled.clear();
        let mut proved: HashMap<String, HashMap<String, types::Fact>> = HashMap::new();
        for ((display_path, source), program) in sources.iter().zip(&programs) {
            let cyclic_imports: HashSet<String> = edges
                .get(*display_path)
                .map(|targets| {
                    targets
                        .iter()
                        .filter(|t| reaches(t, display_path))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            let mut module_ctx = lower::ModuleCtx {
                path: display_path.to_string(),
                cyclic_imports,
                ..ctx.clone()
            };
            if let Some(private) = private_methods.get(*display_path) {
                module_ctx.class_methods.extend(private.iter().cloned());
            }
            module_ctx.read_methods = read_methods.get(*display_path).cloned();
            // G8-2 (J96-X): the names this module's `[[rebound]]` rows name.
            module_ctx.rebound = options
                .host
                .rebound
                .iter()
                .filter(|r| host::path_ends(display_path, r.module.as_str()))
                .map(|r| r.name.clone())
                .collect();
            // J103-UM1: the functions of this module kept async or crossing into one.
            if let Some(rows) = async_rows.get(*display_path) {
                module_ctx.kept_fns = rows.kept.clone();
                module_ctx.boundary_fns = rows.boundary.clone();
                module_ctx.kept_public = rows.public.clone();
            }
            // J103-U4: the classes of this module a `[[python_args]]` row names.
            module_ctx.python_args = options
                .host
                .python_args
                .iter()
                .filter(|r| host::path_ends(display_path, r.module.as_str()))
                .map(|r| (r.name.clone(), r.doc.clone()))
                .collect();
            // J87: rounds of the type-fact fixpoint (`types.rs`): each lowers the whole module
            // under the facts the last one left standing, until a round observes exactly what it
            // assumed. Every fact only shrinks and every wrapper or escape only grows, so this ends.
            let mut assume = types::Assume::default();
            let mut rounds = 0;
            let (lowerer, body) = loop {
                let mut lowerer =
                    lower::Lowerer::with_assume(source, module_ctx.clone(), assume.clone());
                let body = lowerer.program(program);
                let next = lowerer.next_assume();
                rounds += 1;
                if next == *lowerer.assumed() || rounds >= MAX_ROUNDS {
                    break (lowerer, body);
                }
                assume = next;
            };
            proved.insert(display_path.to_string(), lowerer.export_rets(&rebound));
            settled.push((lowerer, body, rounds));
        }
        let same = ctx
            .modules
            .iter()
            .all(|(path, m)| proved.get(path).cloned().unwrap_or_default() == m.rets);
        if same {
            break;
        }
        for (path, m) in ctx.modules.iter_mut() {
            m.rets = proved.remove(path).unwrap_or_default();
        }
    }

    let mut out = Vec::new();
    for ((((display_path, source), _), stem), (mut lowerer, body, rounds)) in
        sources.iter().zip(&programs).zip(stems).zip(settled)
    {
        if rounds >= MAX_ROUNDS && lowerer.next_assume() != *lowerer.assumed() {
            errors.push(format!(
                "{display_path}:1:1: unsupported module: type facts did not settle in {MAX_ROUNDS} rounds"
            ));
            continue;
        }
        if !lowerer.refusals.is_empty() {
            let mut refusals = std::mem::take(&mut lowerer.refusals);
            // A function with a typed body is lowered twice (J87): one offence, one line.
            let mut seen = std::collections::HashSet::new();
            refusals.retain(|r| seen.insert((r.span.start, r.span.end, r.construct.clone())));
            refusals.sort_by_key(|r| (r.span.start, r.span.end));
            errors.extend(refusals.iter().map(|r| {
                let (line, col) = line_col(source, r.span.start);
                format!(
                    "{display_path}:{line}:{col}: unsupported {}: {}",
                    r.construct,
                    snippet(source, r.span)
                )
            }));
            continue;
        }
        let code = emit(source, display_path, options, &lowerer, &body);
        out.push(Compiled {
            path: display_path.to_string(),
            py_module: stem,
            code,
        });
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    Ok(out)
}

fn emit(
    source: &str,
    display_path: &str,
    options: &Options,
    lowerer: &lower::Lowerer<'_>,
    body: &str,
) -> String {
    let mut exports = lowerer.exports.clone();
    exports.sort();
    let digest = Sha256::digest(source.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();

    // J90-P7: a name a hand-written shim rebinds is read at call time under mypyc too.
    let rebound: Vec<&str> = options
        .host
        .rebound
        .iter()
        .filter(|r| host::path_ends(display_path, r.module.as_str()))
        .map(|r| r.name.as_str())
        .collect();
    let mut late_defs = String::new();
    for name in &rebound {
        let def = format!("\ndef {name}(");
        if body.starts_with(&def[1..]) || body.contains(&def) {
            late_defs.push_str(name);
        }
    }
    let body_owned: String;
    let body: &str = if late_defs.is_empty() {
        body
    } else {
        let mut text = format!("\n{body}");
        for name in &rebound {
            let def = format!("\ndef {name}(");
            text = text.replacen(&def, &format!("\n@_js_late\ndef {name}("), 1);
        }
        body_owned = text[1..].to_string();
        &body_owned
    };
    // J90-P7: every module-level variable is `_JsAny`. mypy gives an unannotated one the type of
    // its first value, and mypyc then refuses (TypeError) any later value of another type, which
    // JS allows: a shim forwarding `GATE_FLOOR = 1.5` over `1`, or the module's own `let`.
    let annotated: String;
    let body: &str = {
        let mut seen: HashSet<&str> = HashSet::new();
        let mut lines: Vec<String> = Vec::new();
        let mut changed = false;
        for line in body.split('\n') {
            let name_end = line
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(line.len());
            let name = &line[..name_end];
            let is_assign = name_end > 0
                && !name.starts_with(|c: char| c.is_ascii_digit())
                && line[name_end..].starts_with(" = ")
                && name != "__all__"
                // A typed body's second name (`_f__typed = f`) is a function, never rebound.
                && !name.ends_with("__typed");
            if is_assign && seen.insert(name) {
                // A `_JS_` name is ts2py's own (a hoisted regex), never rebound: `Final`.
                let kind = if name.starts_with("_JS_") {
                    "_Final"
                } else {
                    "_JsAny"
                };
                lines.push(format!("{name}: {kind}{}", &line[name_end..]));
                changed = true;
            } else {
                lines.push(line.to_string());
            }
        }
        if changed {
            annotated = lines.join("\n");
            &annotated
        } else {
            body
        }
    };
    let mut bound_imports: Vec<&str> = Vec::new();
    // J103-UX3 (B1): a module that defines an `async def` (a kept function, method or arrow)
    // names itself to the runtime, which then tells a kept coroutine from a host's on a host's
    // event loop (`_js_is_kept`).
    let keeps = body.starts_with("async def ")
        || body.contains("\nasync def ")
        || body.contains("    async def ");

    let mut out = String::new();
    let generator = &options.host.generator;
    out.push_str(&format!(
        "# Generated by {generator} from {display_path}. DO NOT EDIT: change the TypeScript and regenerate.\n"
    ));
    out.push_str(&format!("# source-sha256: {hex}\n"));
    // Generated lines are not wrapped; and every lambda is a callback a helper calls before the
    // enclosing statement ends (SUBSET.md), so a loop variable it reads is never stale.
    // J88-2: and a TypeScript name like `l` is kept as spelled (E741).
    // J90-P6: a guarded inline expansion is always parenthesized, also as a call's sole argument
    // (UP034).
    out.push_str("# ruff: noqa: E501, B023, E741, UP034\n");
    out.push_str(&format!(
        "\"\"\"Generated from `{display_path}` by {generator}; the TypeScript source is the documentation.\"\"\"\n\n"
    ));
    match &options.runtime_module {
        None => out.push_str(RUNTIME),
        Some(module) => {
            let imported_rebound = lowerer
                .imports
                .values()
                .flatten()
                .any(|n| rebound.contains(&imported_name(n)));
            let used: Vec<&str> = runtime_names()
                .into_iter()
                .filter(|n| {
                    uses(body, n)
                        || (*n == "_JsAny" && imported_rebound)
                        || (*n == "_js_kept_module" && keeps)
                })
                .collect();
            if !used.is_empty() {
                out.push_str(&format!("from {module} import (  # noqa: F401\n"));
                for name in used {
                    out.push_str(&format!("    {name},\n"));
                }
                out.push_str(")\n");
            }
        }
    }
    // J86: imports from the other compiled modules and from the adapter module.
    for (module, names) in &lowerer.imports {
        let mut names: Vec<&str> = names.iter().map(String::as_str).collect();
        names.sort_by_key(|n| (n.to_uppercase() != *n, n.to_lowercase(), n.to_string()));
        let names: Vec<String> = names
            .into_iter()
            .map(|n| {
                // J103-U6 (B5): a renamed import's entry is `a as b`: `a` is what a row rebinds,
                // `b` the name the module reads.
                let (name, bound) = n.split_once(" as ").unwrap_or((n, n));
                if rebound.contains(&name) {
                    bound_imports.push(bound);
                    format!("{name} as _js_bound_{bound}")
                } else {
                    n.to_string()
                }
            })
            .collect();
        out.push_str(&format!("from {module} import {}\n", names.join(", ")));
    }
    // J90-P7: an imported class or function a shim rebinds is an `Any` variable, which mypyc reads
    // from the module's globals at each use (it binds an imported name to its definition).
    for name in &bound_imports {
        out.push_str(&format!("{name}: _JsAny = _js_bound_{name}\n"));
    }
    match &options.runtime_module {
        None => out.push_str("\n\n"),
        Some(_) => out.push('\n'),
    }
    out.push_str("__all__ = [");
    out.push_str(
        &exports
            .iter()
            .map(|e| pyfmt::py_str(e))
            .collect::<Vec<_>>()
            .join(", "),
    );
    out.push_str("]\n\n\n");
    if keeps {
        out.push_str("_js_kept_module(__name__)\n\n\n");
    }
    out.push_str(body);
    // J90-2: the imports of an import cycle, after every name of this module is bound (so the
    // cycle imports in either order); the body reads them only when a function runs.
    if !lowerer.late_imports.is_empty() {
        out.push_str(
            "\n\n# Imported last: these modules import this one back (an import cycle).\n",
        );
        for (module, names) in &lowerer.late_imports {
            let mut names: Vec<&str> = names.iter().map(String::as_str).collect();
            names.sort_by_key(|n| (n.to_uppercase() != *n, n.to_lowercase(), n.to_string()));
            out.push_str(&format!(
                "from {module} import {}  # noqa: E402\n",
                names.join(", ")
            ));
        }
    }
    out
}

/// J103-U6 (B5): the imported name of an import entry (`a` of a renamed import's `a as b`).
fn imported_name(entry: &str) -> &str {
    entry.split_once(" as ").map_or(entry, |(name, _)| name)
}

/// The Python module a TypeScript path compiles to: its file stem.
pub fn py_module_name(display_path: &str) -> String {
    let file = display_path.rsplit('/').next().unwrap_or(display_path);
    file.split('.').next().unwrap_or(file).to_string()
}

fn is_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !pyfmt::is_py_keyword(name)
}

/// Every module-level name the runtime defines, sorted.
pub fn runtime_names() -> Vec<&'static str> {
    let mut names = Vec::new();
    for line in RUNTIME.lines() {
        let name = if let Some(rest) = line
            .strip_prefix("def ")
            .or_else(|| line.strip_prefix("async def "))
        {
            rest.split('(').next()
        } else if let Some(rest) = line.strip_prefix("class ") {
            rest.split([':', '(']).next()
        } else if let Some(rest) = line.strip_prefix("import ") {
            rest.split(" as ").nth(1)
        } else if line.starts_with("_JS") {
            // J90-P7: `_JS_UNITS: dict = {}` binds `_JS_UNITS`.
            line.split(" = ").next().and_then(|n| n.split(':').next())
        } else if let Some(rest) = line.strip_prefix("from typing import ") {
            rest.split(" as ")
                .nth(1)
                .and_then(|n| n.split_whitespace().next())
        } else {
            None
        };
        if let Some(name) = name {
            names.push(name.trim());
        }
    }
    // J90-P7: the decorator only mypyc reads, bound in an `if TYPE_CHECKING:` block.
    if RUNTIME.contains("\n    _mypyc_attr = _js_no_mypyc_attr") {
        names.push("_mypyc_attr");
    }
    // isort's order, as ruff applies it: constants first, then the rest case-insensitively.
    names.sort_by_key(|n| (n.to_uppercase() != *n, n.to_lowercase(), n.to_string()));
    names.dedup();
    names
}

/// `name` appears in `code` as a whole identifier.
fn uses(code: &str, name: &str) -> bool {
    let ident = |c: char| c.is_ascii_alphanumeric() || c == '_';
    code.match_indices(name).any(|(at, _)| {
        let before = code[..at].chars().next_back();
        let after = code[at + name.len()..].chars().next();
        !before.is_some_and(ident) && !after.is_some_and(ident)
    })
}

/// J103-CX (review F2): each function row of the host whose module is a TypeScript file that can be
/// read (its `module` path, relative to the working directory as the inputs are) says
/// `promise = true` exactly when that module's export of the row's name is `async` or declares a
/// `Promise` return (`lower::export_answers_promise`). A row that left it out would let compiled
/// code call the adapter unawaited: Node would hold a Promise where Python holds the value. A
/// module that cannot be read (a Node builtin, a path relative to elsewhere) is not checked.
fn check_promise_rows(host: &Host, errors: &mut Vec<String>) {
    let mut modules: Vec<&str> = Vec::new();
    for row in &host.adapters.rows {
        if let Some(m) = row.module.as_deref()
            && row.kind == adapters::AdapterKind::Function
            && m.ends_with(".ts")
            && !modules.contains(&m)
        {
            modules.push(m);
        }
    }
    for module in modules {
        let Ok(source) = std::fs::read_to_string(module) else {
            continue;
        };
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::ts()).parse();
        if parsed.fatal_error {
            continue;
        }
        let aliases = types::TypeDecls::read(&parsed.program).promise_fns;
        let rows = host.adapters.rows.iter().filter(|r| {
            r.module.as_deref() == Some(module) && r.kind == adapters::AdapterKind::Function
        });
        for row in rows {
            let answer =
                lower::export_answers_promise(&parsed.program, &row.name, &|n| aliases.contains(n));
            let Some((promise, span)) = answer else {
                continue;
            };
            let construct = match (promise, row.promise) {
                (true, false) => {
                    "adapter row without promise = true, for a function answering a Promise"
                }
                (false, true) => {
                    "promise = true on an adapter row, for a function answering no Promise"
                }
                _ => continue,
            };
            let (line, col) = line_col(&source, span.start);
            let shown = snippet(&source, span);
            errors.push(format!(
                "{module}:{line}:{col}: unsupported {construct}: {shown}"
            ));
        }
    }
}

/// J103-UM1 (owner ruling 2026-12-12, mixed mode 1 and 2): each `[[async_kept]]` /
/// `[[async_boundary]]` row whose module is compiled in this call (its display path ends with the
/// row's `module`) names a top-level function of it that is `async` in TypeScript. J103-UM5 (owner
/// ruling 2026-12-13): a kept one may be exported, and then its row says what the Python public
/// name is (`public`): the kept body is private either way, so no Python public name becomes
/// async. Answers, per module, the kept and the boundary function names. A row whose module is
/// not in the call is not checked here (a host compiles its modules in several calls, as for
/// `[[rebound]]`): there the function reaches compiled code as an adapter row, which `host.rs`
/// holds to the same row.
type AsyncRows = HashMap<String, ModuleRows>;

/// J103-UM1: one module's kept and boundary functions; J103-UM5: its exported kept functions,
/// each with whether a sync wrapper keeps its Python public name (`public = "boundary"`).
#[derive(Default)]
struct ModuleRows {
    kept: HashSet<String>,
    boundary: HashSet<String>,
    public: HashMap<String, bool>,
}

/// J103-UM4: the method rows of `[[async_kept]]` / `[[async_boundary]]`, each as (class key
/// `<module>#<Class>`, method): kept (a compiled class's or an adapter class's), boundary, and
/// the kept ones declared `private`. J103-UM5: the kept public methods of exported classes, each
/// with whether a sync wrapper keeps its Python public name.
#[derive(Default)]
struct MethodRows {
    kept: HashSet<(String, String)>,
    boundary: HashSet<(String, String)>,
    private: HashSet<(String, String)>,
    public: HashMap<(String, String), bool>,
}

/// J103-UM5: the refusals of a `public` field that is missing or has nothing to decide.
const KEPT_EXPORT_NO_PUBLIC: &str = "async_kept row for an exported function with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name)";
const KEPT_METHOD_NO_PUBLIC: &str = "async_kept row for a public method of an exported class with no public field (no Python public name becomes async: public = \"boundary\" keeps the name as a sync def over the private kept body, public = \"none\" emits no public name)";
const KEPT_PRIVATE_PUBLIC: &str = "async_kept row with a public field for a function that is not exported (it has no Python public name)";
const KEPT_PRIVATE_METHOD_PUBLIC: &str = "async_kept row with a public field for a method that is private or whose class is not exported (it has no Python public name)";
const KEPT_LISTED_EXPORT: &str = "async_kept row for a function or a class exported through an export list (export it where it is declared)";

fn check_async_rows(
    sources: &[(&str, &str)],
    programs: &[oxc_ast::ast::Program<'_>],
    host: &Host,
    methods: &mut MethodRows,
    errors: &mut Vec<String>,
) -> AsyncRows {
    use host::Public;
    let mut out: AsyncRows = HashMap::new();
    // J103-UM4: an adapter class's kept method (checked by `host.rs`), keyed by the adapter
    // row's own module. J103-UM5: with `public`, a compiled class seen from another call.
    for row in &host.async_kept {
        if let Some(a) = host.adapter_method(&row.module, &row.name)
            && let Some((class, method)) = row.name.split_once('.')
        {
            let key = (
                format!("{}#{class}", a.module.as_deref().unwrap_or("")),
                method.to_string(),
            );
            if let Some(public) = row.public {
                methods
                    .public
                    .insert(key.clone(), public == Public::Boundary);
            }
            methods.kept.insert(key);
        }
    }
    let rows = host
        .async_kept
        .iter()
        .map(|r| (true, r))
        .chain(host.async_boundary.iter().map(|r| (false, r)));
    for (kept, row) in rows {
        let table = if kept { "async_kept" } else { "async_boundary" };
        // The row names an adapter too: a module of the call that does not declare the name is
        // not the row's (the adapter's module is the one compiled elsewhere).
        let adapter = host.adapters.ending(&row.module, &row.name).is_some()
            || host.adapter_method(&row.module, &row.name).is_some();
        for ((display_path, source), program) in sources.iter().zip(programs) {
            if !host::path_ends(display_path, row.module.as_str()) {
                continue;
            }
            // J103-UM4: a row naming `Class.method`: an instance method of a top-level class.
            if let Some((class, method)) = row.name.split_once('.') {
                let found = lower::top_methods(program);
                let Some(m) = found.get(&row.name) else {
                    if !adapter {
                        errors.push(format!(
                            "{display_path}:1:1: unsupported {table} row naming no method of a top-level class of the module: {}",
                            row.name
                        ));
                    }
                    continue;
                };
                let public_method = m.class_exported && !m.private;
                let construct = if !m.instance {
                    format!(
                        "{table} row for a static method, an accessor or a constructor (rows name instance methods)"
                    )
                } else if !m.is_async {
                    format!("{table} row for a method that is not async in TypeScript")
                } else if kept && lower::is_builtin_method(method) {
                    "async_kept row for a method whose name a builtin method shares (a call on a receiver the compiler cannot type may be either: rename it)".to_string()
                } else if kept && public_method && m.class_listed {
                    KEPT_LISTED_EXPORT.to_string()
                } else if kept && public_method && row.public.is_none() {
                    KEPT_METHOD_NO_PUBLIC.to_string()
                } else if kept && !public_method && row.public.is_some() {
                    KEPT_PRIVATE_METHOD_PUBLIC.to_string()
                } else {
                    let key = (format!("{display_path}#{class}"), method.to_string());
                    if kept {
                        if m.private {
                            methods.private.insert(key.clone());
                        }
                        if let Some(public) = row.public {
                            methods
                                .public
                                .insert(key.clone(), public == Public::Boundary);
                        }
                        methods.kept.insert(key);
                    } else {
                        methods.boundary.insert(key);
                    }
                    continue;
                };
                let (line, col) = line_col(source, m.span.start);
                errors.push(format!(
                    "{display_path}:{line}:{col}: unsupported {construct}: {}",
                    snippet(source, m.span)
                ));
                continue;
            }
            let functions = lower::top_functions(program);
            let Some(f) = functions.get(&row.name) else {
                if !adapter {
                    errors.push(format!(
                        "{display_path}:1:1: unsupported {table} row naming no top-level function of the module: {}",
                        row.name
                    ));
                }
                continue;
            };
            let construct = if !f.is_async {
                format!("{table} row for a function that is not async in TypeScript")
            } else if kept && f.listed {
                KEPT_LISTED_EXPORT.to_string()
            } else if kept && f.exported && row.public.is_none() {
                KEPT_EXPORT_NO_PUBLIC.to_string()
            } else if kept && !f.exported && row.public.is_some() {
                KEPT_PRIVATE_PUBLIC.to_string()
            } else {
                let entry = out.entry(display_path.to_string()).or_default();
                if kept {
                    entry.kept.insert(row.name.clone());
                    if let Some(public) = row.public {
                        entry
                            .public
                            .insert(row.name.clone(), public == Public::Boundary);
                    }
                } else {
                    entry.boundary.insert(row.name.clone());
                }
                continue;
            };
            let (line, col) = line_col(source, f.span.start);
            errors.push(format!(
                "{display_path}:{line}:{col}: unsupported {construct}: {}",
                snippet(source, f.span)
            ));
        }
    }
    out
}

/// 1-based line and column (in characters) of a byte offset.
pub fn line_col(source: &str, offset: u32) -> (usize, usize) {
    let offset = (offset as usize).min(source.len());
    let before = &source[..offset];
    let line = before.matches('\n').count() + 1;
    let start = before.rfind('\n').map_or(0, |i| i + 1);
    (line, source[start..offset].chars().count() + 1)
}

/// The offending source, first line only, at most 80 characters.
fn snippet(source: &str, span: Span) -> String {
    let text = &source[span.start as usize..span.end as usize];
    let first = text.lines().next().unwrap_or("").trim_end();
    let mut out: String = first.chars().take(80).collect();
    if first.chars().count() > 80 || text.contains('\n') {
        out.push_str(" ...");
    }
    out
}

/// J103-U5: every class of the call's compiled modules and of the modules its class adapter rows
/// name (read from disk, as `check_promise_rows` reads them), by key (`<module>#<Class>`); each
/// compiled module's class keys and its functions' declared return types; and the (class name,
/// method) pairs some class extending that name, directly or not, declares async.
fn class_registry(
    ctx: &mut lower::ModuleCtx,
    sources: &[(&str, &str)],
    programs: &[oxc_ast::ast::Program<'_>],
    adapters: &adapters::AdapterTable,
) {
    use std::collections::BTreeMap;
    let mut infos: BTreeMap<String, types::ClassInfo> = BTreeMap::new();
    let mut keyed: Vec<(String, BTreeMap<String, String>)> = Vec::new();
    for ((display_path, _), program) in sources.iter().zip(programs) {
        let decls = types::TypeDecls::read(program);
        let keys = lower::class_keys(program, display_path, &ctx.modules, adapters);
        for (name, mut info) in types::class_infos(program, &decls) {
            for (field, t) in std::mem::take(&mut info.ref_fields) {
                if keys.contains_key(&t) {
                    info.fields.insert(field);
                }
            }
            infos.insert(format!("{display_path}#{name}"), info);
        }
        keyed.push((display_path.to_string(), keys));
    }
    let mut modules: Vec<&str> = Vec::new();
    for row in &adapters.rows {
        if let Some(m) = row.module.as_deref()
            && matches!(
                row.kind,
                adapters::AdapterKind::Class(_) | adapters::AdapterKind::ImportedClass(_)
            )
            && m.ends_with(".ts")
            && !ctx.modules.contains_key(m)
            && !modules.contains(&m)
        {
            modules.push(m);
        }
    }
    for module in modules {
        let Ok(source) = std::fs::read_to_string(module) else {
            continue;
        };
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::ts()).parse();
        if parsed.fatal_error {
            continue;
        }
        let decls = types::TypeDecls::read(&parsed.program);
        let found = types::class_infos(&parsed.program, &decls);
        let own: HashSet<String> = found.keys().cloned().collect();
        for (name, mut info) in found {
            for (field, t) in std::mem::take(&mut info.ref_fields) {
                if own.contains(&t) {
                    info.fields.insert(field);
                }
            }
            infos.insert(format!("{module}#{name}"), info);
        }
    }
    // A class whose base is not a plain name may extend any class: `*` stands for all.
    let mut overrides: HashSet<(String, String)> = HashSet::new();
    for info in infos.values() {
        for method in &info.async_methods {
            let mut stack: Vec<String> = info.base.iter().cloned().collect();
            let mut seen: HashSet<String> = HashSet::new();
            while let Some(base) = stack.pop() {
                let base = if base.is_empty() {
                    "*".to_string()
                } else {
                    base
                };
                if !seen.insert(base.clone()) {
                    continue;
                }
                overrides.insert((base.clone(), method.clone()));
                for (key, other) in &infos {
                    if key.rsplit('#').next() == Some(base.as_str())
                        && let Some(b) = &other.base
                    {
                        stack.push(b.clone());
                    }
                }
            }
        }
    }
    for (((display_path, keys), (_, _)), program) in keyed.into_iter().zip(sources).zip(programs) {
        let decls = types::TypeDecls::read(program);
        let decls_of = lower::fn_decls(program, &decls, &keys, &infos);
        if let Some(m) = ctx.modules.get_mut(&display_path) {
            m.class_keys = keys;
            m.fn_decls = decls_of;
        }
    }
    // J103-UX2 (e5): each function adapter row's return type, from its TypeScript module when the
    // module is not compiled in this call and its file can be read (as `check_promise_rows`
    // reads it). A read of that answer lowers to `_js_get`, which refuses at run time a method of
    // whatever the hand-written Python answered (J103-U5 row 3's net).
    let mut fn_modules: Vec<&str> = Vec::new();
    for row in &adapters.rows {
        if let Some(m) = row.module.as_deref()
            && row.kind == adapters::AdapterKind::Function
            && m.ends_with(".ts")
            && !ctx.modules.contains_key(m)
            && !fn_modules.contains(&m)
        {
            fn_modules.push(m);
        }
    }
    for module in fn_modules {
        let Ok(source) = std::fs::read_to_string(module) else {
            continue;
        };
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &source, SourceType::ts()).parse();
        if parsed.fatal_error {
            continue;
        }
        let decls = types::TypeDecls::read(&parsed.program);
        let keys = lower::class_keys(&parsed.program, module, &ctx.modules, adapters);
        let found = lower::fn_decls(&parsed.program, &decls, &keys, &infos);
        for row in &adapters.rows {
            if row.module.as_deref() == Some(module)
                && row.kind == adapters::AdapterKind::Function
                && !row.promise
                && let Some(d) = found.get(&row.name)
            {
                ctx.adapter_fn_decls
                    .insert((module.to_string(), row.name.clone()), d.clone());
            }
        }
    }
    ctx.class_infos = infos;
    ctx.async_overrides = overrides;
}
