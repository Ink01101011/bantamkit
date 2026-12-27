//! What several test files read of generated code: which name a module imports and what it calls it,
//! so that a pin names an adapter row and its arguments and not the compiler's own spelling of the
//! import (`mkdtemp_sync as _jsh_mkdtemp_sync`).

// Each test file is a crate of its own and uses a part of this module.
#![allow(dead_code)]

use std::collections::HashMap;
use std::path::PathBuf;

pub const ADAPTERS: &str = "._crabpot_adapters";

/// `(name, local name)` of everything `code` imports from `module`, in the order written.
fn imports<'c>(code: &'c str, module: &str) -> Vec<(&'c str, &'c str)> {
    let head = format!("from {module} import ");
    let line = code
        .lines()
        .find_map(|line| line.strip_prefix(&head))
        .unwrap_or_else(|| panic!("no `{head}` in:\n{code}"));
    line.split(", ")
        .map(|item| item.split_once(" as ").unwrap_or((item, item)))
        .collect()
}

/// The names `code` imports from `module`, each as `module` spells it, in the order written.
pub fn imported<'c>(code: &'c str, module: &str) -> Vec<&'c str> {
    imports(code, module)
        .into_iter()
        .map(|(name, _)| name)
        .collect()
}

/// What `code` calls `name` of `module`.
pub fn imports_as<'c>(code: &'c str, module: &str, name: &str) -> &'c str {
    imports(code, module)
        .into_iter()
        .find_map(|(theirs, local)| (theirs == name).then_some(local))
        .unwrap_or_else(|| panic!("{name} of {module} is not imported in:\n{code}"))
}

/// What `code` calls the adapter row `row`.
pub fn local<'c>(code: &'c str, row: &str) -> &'c str {
    imports_as(code, ADAPTERS, row)
}

/// `code` with every imported adapter written by its row's name, whatever the module calls it. To
/// read, not to run: a pin compares whole calls in it. A property of the same name stays.
pub fn by_row_name(code: &str) -> String {
    let rows: HashMap<&str, &str> = imports(code, ADAPTERS)
        .into_iter()
        .map(|(name, local)| (local, name))
        .collect();
    let mut out = String::with_capacity(code.len());
    let mut rest = code;
    while let Some(first) = rest.chars().next() {
        let in_word = |c: char| c.is_alphanumeric() || c == '_';
        let word = in_word(first);
        let end = rest
            .find(|c: char| in_word(c) != word)
            .unwrap_or(rest.len());
        let (token, tail) = rest.split_at(end);
        let row = rows.get(token).filter(|_| !out.ends_with('.'));
        out.push_str(row.unwrap_or(&token));
        rest = tail;
    }
    out
}

/// `runtime-py/src`, the Python package the build writes from the TypeScript (not in git).
pub fn built_package() -> PathBuf {
    let src = crabpot_bantamkit::repo_root().join("runtime-py/src");
    assert!(
        src.join("bantamkit/_generated").is_dir(),
        "{} is not built; {BUILD}",
        src.display()
    );
    src
}

/// What to do about a `runtime-py/` that is missing or older than the TypeScript.
pub const BUILD: &str = "run `python3 tools/crabpot/build-python.py` at the repository root, with CRABPOT_BIN and CRABPOT_SOURCES set";
