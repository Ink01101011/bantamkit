//! The crabpot command line, built in this crate so its tests can run it (`CARGO_BIN_EXE_*` names
//! only a package's own binaries). It is `crabpot::cli::run`, the same function `crabpot` runs.

fn main() -> std::process::ExitCode {
    crabpot::cli::run(std::env::args().skip(1).collect())
}
