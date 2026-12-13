//! What the project being compiled supplies (#337): everything the compiler would otherwise have
//! to know about one particular host. The compiler holds no host's names: no module path, no
//! adapter row, no output location. A host hands them over in one TOML file (`--config`):
//!
//! ```toml
//! generator = "ts2py"                 # the name the generated headers print
//! shipped_note = "# Shipped form ..." # the line `shipped` writes after a support module's header
//! adapter_source = "adapters.py"      # the hand-written adapter module, relative to this file
//!
//! [[rebound]]                          # a module-level name hand-written Python rebinds
//! module = "src/app.ts"
//! name = "Store"
//! why = "app.py rebinds `_g.Store`."
//!
//! [[adapter]]                          # one name the adapter module provides
//! module = "node:fs"                   # omitted for a global
//! name = "existsSync"
//! py_name = "exists_sync"
//! kind = "function"                    # function | class | error-class | constant | imported-class
//! # methods = ["decode"]               # class and imported-class only
//! # contract = "compare-codepoints"    # optional, see `adapters::Contract` ("str", "bool" too)
//! # promise = true                     # function only: TS's answer is a Promise (`Adapter::promise`;
//! #                                    held to the module's export when it can be read, J103-CX)
//! why = "Node builtin: ... measured on ..."
//!
//! [[python_args]]                      # J103-U4: an Error class constructed as CPython constructs
//! module = "src/errors.ts"             # an exception (`args`, `str()`, `repr()`, pickling), with
//! name = "AppError"                    # JS's `message` / `name` for compiled code
//! doc = "Base for all app errors."     # optional: the class's Python docstring
//! why = "Python is the reference: ..."
//!
//! [[async_kept]]                       # J103-UM1: a top-level `async function`, a method
//! module = "src/app.ts"                # (`Class.method`), or a `promise = true` adapter function
//! name = "sample"                      # whose Python is `async def`: kept async (`async def`,
//! # public = "boundary"                # `await` kept). J103-UM5: an EXPORTED function, or a public
//! #                                    # method of an exported class, says what its Python public
//! #                                    # name is: "boundary" (a sync `def` crossing into the private
//! #                                    # kept body `_js_kept_<name>`) or "none" (no public name)
//! why = "its TS runs work at once: ..."
//!
//! [[async_boundary]]                   # J103-UM1: a top-level `async function`, erased, whose
//! module = "src/app.ts"                # `await` of a kept function is `_js_run_sync(...)`
//! name = "render"
//! why = "the sync API's entry into the kept path"
//!
//! [[async_callback]]                   # J103-UM3: a registration adapter (a `function` row, not
//! module = "src/io.ts"                 # `promise = true`) whose parameter `param` (0-based) takes
//! name = "onRequest"                   # a host callback: an async arrow or a kept function the
//! param = 2                            # host awaits on its own loop (`async def` in Python)
//! why = "the host awaits the handler on its own loop while it serves other requests"
//! ```
//!
//! Without a file the host is empty: no adapter, so every import of a module that is not compiled
//! in the same call is refused.

use std::collections::HashSet;
use std::path::Path;

use serde::Deserialize;

use crate::adapters::{Adapter, AdapterKind, AdapterTable, Contract};

/// The generator name the headers print when the host names none.
pub const DEFAULT_GENERATOR: &str = "ts2py";

/// The line `shipped` writes when the host names none.
pub const DEFAULT_SHIPPED_NOTE: &str =
    "# Shipped form: its comments and docstrings are in the ts2py sources.";

/// J90-P7: a module-level name of a generated module that hand-written Python rebinds
/// (`_g.Store = _Core`) or a test patches. Interpreted, every global is read at call time;
/// mypyc binds a module's own functions and the functions and classes it imports to their
/// definitions, so a rebinding would not reach compiled code. Each row is read at call time there
/// too: a function the module defines is decorated (`@_js_late`, the identity: mypyc calls a
/// decorated function through the module's globals), an imported one becomes an `Any` variable.
/// Constants need no row: mypyc reads a module-level variable that is not `Final` from the globals.
#[derive(Clone, Debug, PartialEq)]
pub struct Rebound {
    /// The end of the module's display path (`memory/app.ts`).
    pub module: String,
    pub name: String,
    pub why: String,
}

/// J103-U4: a compiled class that `extends Error` itself and that Python callers construct as
/// CPython constructs an exception: its `__init__` takes any arguments and keeps them as `args`
/// (`str()`, `repr()` and pickling are `Exception`'s), while compiled code reads JS's face
/// (`message`, the first argument as `String()`; `name`). Its compiled subclasses inherit it.
#[derive(Clone, Debug, PartialEq)]
pub struct PythonArgs {
    /// The end of the module's display path (`src/errors.ts`).
    pub module: String,
    pub name: String,
    /// The class's Python docstring.
    pub doc: Option<String>,
    pub why: String,
}

/// J103-UM1 (owner ruling 2026-12-12, mixed mode 1): an `[[async_kept]]` or `[[async_boundary]]`
/// row. A kept function is `async def` in Python and its `await` of a kept function stays `await`;
/// a boundary function stays erased (a `def`) and reaches a kept function only through
/// `_js_run_sync` (SUBSET.md, *Async functions*). The compiler checks each row against the
/// TypeScript (`lib.rs`, `check_async_rows`; `lower.rs`, the colouring checks).
#[derive(Clone, Debug, PartialEq)]
pub struct AsyncRow {
    /// The end of the module's display path (`src/app.ts`); an adapter row whose `module` ends so
    /// is the same function seen from a compile call that does not hold the module (J103-UM5).
    pub module: String,
    pub name: String,
    /// J103-UM5 (owner ruling 2026-12-13): an `[[async_kept]]` row's `public` field.
    pub public: Option<Public>,
    pub why: String,
}

/// J103-UM5 (owner ruling 2026-12-13): what the Python PUBLIC name of a kept export is. The kept
/// body itself is private (`_js_kept_<name>`): no Python public name is async.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Public {
    /// `public = "boundary"`: the public name is a sync `def` that crosses into the private kept
    /// body through `_js_run_sync`, generated beside it.
    Boundary,
    /// `public = "none"`: no public name is emitted.
    None,
}

/// J103-UM3: an `[[async_callback]]` row: parameter `param` of the registration adapter `name` of
/// `module` takes a host callback (SUBSET.md, *Host callbacks*): an async arrow, an async arrow a
/// `const` holds, or a kept function, which the host awaits on its own loop. In Python it is an
/// `async def` whose `await`s are real ones on the caller's loop (no `_js_run_sync`, no worker
/// thread); it is no module export, so no Python public name becomes async.
#[derive(Clone, Debug, PartialEq)]
pub struct CallbackRow {
    /// The adapter row's `module`.
    pub module: String,
    pub name: String,
    pub param: usize,
    pub why: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Host {
    pub generator: String,
    pub shipped_note: String,
    /// The adapter module's text; `__RUNTIME__` stands for the runtime module.
    pub adapter_source: Option<String>,
    pub adapters: AdapterTable,
    pub rebound: Vec<Rebound>,
    pub python_args: Vec<PythonArgs>,
    /// J103-UM1: the functions kept async (`[[async_kept]]`).
    pub async_kept: Vec<AsyncRow>,
    /// J103-UM1: the erased functions that cross into a kept one (`[[async_boundary]]`).
    pub async_boundary: Vec<AsyncRow>,
    /// J103-UM3: the registration adapters' callback parameters (`[[async_callback]]`).
    pub async_callback: Vec<CallbackRow>,
}

impl Default for Host {
    fn default() -> Self {
        Host {
            generator: DEFAULT_GENERATOR.to_string(),
            shipped_note: DEFAULT_SHIPPED_NOTE.to_string(),
            adapter_source: None,
            adapters: AdapterTable::default(),
            rebound: Vec::new(),
            python_args: Vec::new(),
            async_kept: Vec::new(),
            async_boundary: Vec::new(),
            async_callback: Vec::new(),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileHost {
    generator: Option<String>,
    shipped_note: Option<String>,
    adapter_source: Option<String>,
    #[serde(default)]
    rebound: Vec<FileRebound>,
    #[serde(default)]
    adapter: Vec<FileAdapter>,
    #[serde(default)]
    python_args: Vec<FilePythonArgs>,
    #[serde(default)]
    async_kept: Vec<FileAsyncRow>,
    #[serde(default)]
    async_boundary: Vec<FileAsyncRow>,
    #[serde(default)]
    async_callback: Vec<FileCallbackRow>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileCallbackRow {
    module: String,
    name: String,
    param: usize,
    why: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileAsyncRow {
    module: String,
    name: String,
    public: Option<String>,
    why: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FilePythonArgs {
    module: String,
    name: String,
    doc: Option<String>,
    why: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileRebound {
    module: String,
    name: String,
    why: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileAdapter {
    module: Option<String>,
    name: String,
    py_name: String,
    kind: String,
    methods: Option<Vec<String>>,
    contract: Option<String>,
    promise: Option<bool>,
    why: String,
}

impl Host {
    /// Read a host file. Relative paths in it are relative to the file's directory.
    pub fn load(path: &Path) -> Result<Host, String> {
        let shown = path.display();
        let text =
            std::fs::read_to_string(path).map_err(|e| format!("cannot read {shown}: {e}"))?;
        let base = path.parent().unwrap_or(Path::new("."));
        Host::parse(&text, base).map_err(|e| format!("{shown}: {e}"))
    }

    /// Parse a host file's text; `base` is the directory its relative paths start from.
    pub fn parse(text: &str, base: &Path) -> Result<Host, String> {
        let file: FileHost = toml::from_str(text).map_err(|e| e.to_string().trim().to_string())?;
        let mut host = Host::default();
        if let Some(generator) = file.generator {
            host.generator = generator;
        }
        if let Some(note) = file.shipped_note {
            if !note.starts_with('#') || note.contains('\n') {
                return Err("shipped_note must be one comment line (starting with #)".to_string());
            }
            host.shipped_note = note;
        }
        if let Some(source) = &file.adapter_source {
            let at = base.join(source);
            host.adapter_source = Some(
                std::fs::read_to_string(&at)
                    .map_err(|e| format!("cannot read adapter_source {}: {e}", at.display()))?,
            );
        }
        for r in file.rebound {
            if r.why.trim().is_empty() {
                return Err(format!("rebound {} of {}: no why", r.name, r.module));
            }
            host.rebound.push(Rebound {
                module: r.module,
                name: r.name,
                why: r.why,
            });
        }
        let mut classes: HashSet<(String, String)> = HashSet::new();
        for r in file.python_args {
            let label = format!("python_args {} of {}", r.name, r.module);
            if r.why.trim().is_empty() {
                return Err(format!("{label}: no why"));
            }
            if !classes.insert((r.module.clone(), r.name.clone())) {
                return Err(format!("{label}: declared twice"));
            }
            host.python_args.push(PythonArgs {
                module: r.module,
                name: r.name,
                doc: r.doc,
                why: r.why,
            });
        }
        let mut seen: HashSet<(Option<String>, String)> = HashSet::new();
        for a in file.adapter {
            let label = match &a.module {
                Some(m) => format!("adapter {} of {m}", a.name),
                None => format!("adapter {} (a global)", a.name),
            };
            if a.why.trim().is_empty() {
                return Err(format!(
                    "{label}: no why; every row says why it is faithful"
                ));
            }
            if !seen.insert((a.module.clone(), a.name.clone())) {
                return Err(format!("{label}: declared twice"));
            }
            let methods = a.methods;
            let kind = match (a.kind.as_str(), methods) {
                ("function", None) => AdapterKind::Function,
                ("error-class", None) => AdapterKind::ErrorClass,
                ("constant", None) => AdapterKind::Constant,
                ("class", Some(m)) => AdapterKind::Class(m),
                ("imported-class", Some(m)) => AdapterKind::ImportedClass(m),
                ("class" | "imported-class", None) => {
                    return Err(format!("{label}: kind {} needs methods", a.kind));
                }
                ("function" | "error-class" | "constant", Some(_)) => {
                    return Err(format!("{label}: kind {} takes no methods", a.kind));
                }
                (other, _) => return Err(format!("{label}: unknown kind {other}")),
            };
            let contract = match a.contract.as_deref() {
                None => None,
                Some("compare-codepoints") if kind == AdapterKind::Function => {
                    Some(Contract::CompareCodepoints)
                }
                Some("str") if kind == AdapterKind::Function => Some(Contract::Str),
                Some("bool") if kind == AdapterKind::Function => Some(Contract::Bool),
                Some(other) => return Err(format!("{label}: unknown contract {other}")),
            };
            // J103-C1: only a function answers a Promise its caller awaits.
            let promise = a.promise.unwrap_or(false);
            if promise && kind != AdapterKind::Function {
                return Err(format!("{label}: promise = true needs kind function"));
            }
            host.adapters.rows.push(Adapter {
                module: a.module,
                name: a.name,
                py_name: a.py_name,
                kind,
                contract,
                promise,
                why: a.why,
            });
        }
        if !host.adapters.rows.is_empty() && host.adapter_source.is_none() {
            return Err("adapter rows need an adapter_source".to_string());
        }
        host.async_rows(file.async_kept, file.async_boundary)?;
        host.callback_rows(file.async_callback)?;
        Ok(host)
    }

    /// J103-UM1: read the `[[async_kept]]` and `[[async_boundary]]` rows. Each says why; a function
    /// is named once; a row naming an adapter needs a `promise = true` function row whose Python
    /// (the adapter module) is an `async def`, and only a kept row may name one.
    fn async_rows(
        &mut self,
        kept: Vec<FileAsyncRow>,
        boundary: Vec<FileAsyncRow>,
    ) -> Result<(), String> {
        let mut seen: HashSet<(String, String)> = HashSet::new();
        for (table, rows) in [("async_kept", kept), ("async_boundary", boundary)] {
            for r in rows {
                let label = format!("{table} {} of {}", r.name, r.module);
                if r.why.trim().is_empty() {
                    return Err(format!("{label}: no why"));
                }
                if !seen.insert((r.module.clone(), r.name.clone())) {
                    return Err(format!(
                        "{label}: declared twice (a function is kept or a boundary, not both)"
                    ));
                }
                // J103-UM5: `public` is an `[[async_kept]]` row's, one of two words.
                let public = match (table, r.public.as_deref()) {
                    (_, None) => None,
                    ("async_kept", Some("boundary")) => Some(Public::Boundary),
                    ("async_kept", Some("none")) => Some(Public::None),
                    ("async_kept", Some(other)) => {
                        return Err(format!(
                            "{label}: public must be \"boundary\" or \"none\", not \"{other}\""
                        ));
                    }
                    _ => {
                        return Err(format!(
                            "{label}: public is a field of async_kept rows (a boundary is the public sync name itself)"
                        ));
                    }
                };
                // J103-UM4: `Class.method` of an adapter class row: kept only, a method the row
                // lists, an `async def` inside the class in the adapter module. J103-UM5: with
                // `public`, the class is a compiled one seen from another compile call: its kept
                // body is the generated `_js_kept_<method>`, which the adapter module's text need
                // not spell.
                if let Some((class, method)) = r.name.split_once('.')
                    && let Some(a) = self.adapters.ending(&r.module, class)
                    && let AdapterKind::Class(methods) | AdapterKind::ImportedClass(methods) =
                        &a.kind
                {
                    if table == "async_boundary" {
                        return Err(format!("{label}: an adapter cannot be a boundary"));
                    }
                    if !methods.iter().any(|m| m == method) {
                        return Err(format!(
                            "{label}: its adapter class row lists no method {method}"
                        ));
                    }
                    let source = self.adapter_source.as_deref().unwrap_or("");
                    if public.is_none() && !class_defines_async(source, &a.py_name, method) {
                        return Err(format!(
                            "{label}: the adapter module's class {} defines no async def {method}(...)",
                            a.py_name
                        ));
                    }
                }
                if let Some(a) = self.adapters.ending(&r.module, &r.name) {
                    if table == "async_boundary" {
                        return Err(format!("{label}: an adapter cannot be a boundary"));
                    }
                    if a.kind != AdapterKind::Function || !a.promise {
                        return Err(format!(
                            "{label}: its adapter row needs kind function and promise = true"
                        ));
                    }
                    let source = self.adapter_source.as_deref().unwrap_or("");
                    if !defines_async(source, &a.py_name) {
                        return Err(format!(
                            "{label}: the adapter module defines no top-level async def {}(...)",
                            a.py_name
                        ));
                    }
                }
                let row = AsyncRow {
                    module: r.module,
                    name: r.name,
                    public,
                    why: r.why,
                };
                if table == "async_kept" {
                    self.async_kept.push(row);
                } else {
                    self.async_boundary.push(row);
                }
            }
        }
        // J103-UM5: a function adapter whose Python is an `async def` answers a coroutine: only a
        // kept row makes compiled code await it. Without one (the exporter's row out of sight of
        // this host file, say) an erased call would drop the coroutine: refused, not guessed.
        let source = self.adapter_source.as_deref().unwrap_or("");
        for a in &self.adapters.rows {
            let Some(module) = a.module.as_deref() else {
                continue;
            };
            if a.kind == AdapterKind::Function
                && defines_async(source, &a.py_name)
                && !self.kept_adapter(Some(module), &a.name)
            {
                return Err(format!(
                    "adapter {} of {module}: the adapter module defines async def {}(...) and no async_kept row names it (an erased call would drop its coroutine: give it the row, or for a kept export compiled in another call the exporter's row)",
                    a.name, a.py_name
                ));
            }
        }
        Ok(())
    }

    /// J103-UM3: read the `[[async_callback]]` rows. Each says why and names a parameter of a
    /// `function` adapter row that answers no promise (the host awaits the callback; nothing
    /// awaits the registration), once.
    fn callback_rows(&mut self, rows: Vec<FileCallbackRow>) -> Result<(), String> {
        let mut seen: HashSet<(String, String, usize)> = HashSet::new();
        for r in rows {
            let label = format!(
                "async_callback {} of {} (param {})",
                r.name, r.module, r.param
            );
            if r.why.trim().is_empty() {
                return Err(format!("{label}: no why"));
            }
            if !seen.insert((r.module.clone(), r.name.clone(), r.param)) {
                return Err(format!("{label}: declared twice"));
            }
            match self.adapters.import(&r.module, &r.name) {
                Some(a) if a.kind == AdapterKind::Function && !a.promise => {}
                Some(a) if a.kind == AdapterKind::Function => {
                    return Err(format!(
                        "{label}: a registration adapter answers no promise (its row says promise = true)"
                    ));
                }
                _ => {
                    return Err(format!(
                        "{label}: names no adapter row of kind function (a registration adapter is a function the host provides)"
                    ));
                }
            }
            self.async_callback.push(CallbackRow {
                module: r.module,
                name: r.name,
                param: r.param,
                why: r.why,
            });
        }
        Ok(())
    }

    /// J103-UM4: the adapter class row a row naming `name` (`Class.method`) of `module` names,
    /// when that row lists the method (J103-UM5: its module ends with `module`).
    pub fn adapter_method(&self, module: &str, name: &str) -> Option<Adapter> {
        let (class, method) = name.split_once('.')?;
        self.adapters.ending(module, class).filter(|a| {
            matches!(&a.kind, AdapterKind::Class(m) | AdapterKind::ImportedClass(m)
                    if m.iter().any(|x| x == method))
        })
    }

    /// J103-UM1: whether an `[[async_kept]]` row names the adapter `name` of `module` (J103-UM5:
    /// `module` ends with the row's, as a compiled module's display path does).
    pub fn kept_adapter(&self, module: Option<&str>, name: &str) -> bool {
        module.is_some_and(|m| {
            self.async_kept
                .iter()
                .any(|r| path_ends(m, r.module.as_str()) && r.name == name)
        })
    }

    /// The adapter module's text, importing the runtime from `runtime_module`.
    pub fn adapters_module(&self, runtime_module: &str) -> Option<String> {
        self.adapter_source
            .as_ref()
            .map(|text| text.replace("__RUNTIME__", runtime_module))
    }

    /// `crate::shipped` with this host's note.
    pub fn shipped(&self, text: &str) -> String {
        crate::shipped(text, &self.shipped_note)
    }
}

/// J103-UM1: the adapter module `source` defines a top-level `async def <py_name>(`.
fn defines_async(source: &str, py_name: &str) -> bool {
    let def = format!("async def {py_name}(");
    source.lines().any(|l| l.starts_with(&def))
}

/// J103-UM4: the adapter module `source` defines `async def <method>(` in the body of the
/// top-level class `class_py` (its lines indented by four spaces).
fn class_defines_async(source: &str, class_py: &str, method: &str) -> bool {
    let head = format!("class {class_py}");
    let def = format!("    async def {method}(");
    let mut inside = false;
    for line in source.lines() {
        if line.starts_with(&head) && line[head.len()..].starts_with(['(', ':']) {
            inside = true;
            continue;
        }
        if inside && !line.is_empty() && !line.starts_with(' ') && !line.starts_with('#') {
            inside = false;
        }
        if inside && line.starts_with(&def) {
            return true;
        }
    }
    false
}

/// J103-UX3 (review 2, minor): `path` (a compiled module's display path, an adapter row's module)
/// is the module a host row names: the same path, or one that ends with it at a path component
/// (`src/io.ts` is `io.ts`; `src/radio.ts` is not: a bare suffix matched it).
pub fn path_ends(path: &str, module: &str) -> bool {
    match path.strip_suffix(module) {
        Some("") => true,
        Some(before) => before.ends_with('/') || module.starts_with('/'),
        None => false,
    }
}
