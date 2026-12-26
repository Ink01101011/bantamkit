//! bantamkit's host input to crabpot (#337), for the tests in `tests/`: `crabpot.toml` beside this
//! crate is the file the regenerate commands pass as `--config` (docs/porting.md, *Generated
//! modules*), loaded once. The compiler itself is crabpot and holds no bantamkit name.

use std::path::Path;
use std::sync::{Arc, OnceLock};

/// The host file every bantamkit compile passes as `--config`.
pub const CONFIG: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/crabpot.toml");

/// The repository root (the TypeScript paths the tests compile are relative to it).
pub fn repo_root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("tools/crabpot-bantamkit sits two levels below the repository root")
}

/// bantamkit's host, read from `CONFIG` once.
pub fn host() -> Arc<crabpot::Host> {
    static HOST: OnceLock<Arc<crabpot::Host>> = OnceLock::new();
    HOST.get_or_init(|| {
        Arc::new(crabpot::Host::load(Path::new(CONFIG)).unwrap_or_else(|e| panic!("{e}")))
    })
    .clone()
}

/// `crabpot::Options` with bantamkit's host and nothing else set.
pub fn options() -> crabpot::Options {
    crabpot::Options {
        host: host(),
        ..crabpot::Options::default()
    }
}

/// bantamkit's adapter module importing the runtime from `runtime_module`.
pub fn adapters_module(runtime_module: &str) -> String {
    host()
        .adapters_module(runtime_module)
        .expect("crabpot.toml names an adapter_source")
}

/// `crabpot::shipped` with bantamkit's note.
pub fn shipped(text: &str) -> String {
    host().shipped(text)
}

/// The note `shipped` writes (bantamkit's `shipped_note`).
pub fn shipped_note() -> String {
    host().shipped_note.clone()
}
