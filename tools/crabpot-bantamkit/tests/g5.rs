//! J93-3 (#316 G5: `shiftworkcore.ts`, the pure half of shiftwork): what generating it needed.
//!
//! - `Array.prototype.flatMap` (`_js_m_flatMap`): a callback's array result spread one level deep,
//!   any other kept as one element, over the indexes below the length read at the start that are
//!   still present (a callback that pushes or pops is the probe's).
//! - `new Date(ms).getUTC<Field>()` for the six calendar and clock fields (`_js_date_utc`): the
//!   field of TimeClip(ms), NaN for an invalid Date (not finite, or past 8.64e15 in magnitude), a
//!   boolean / null / undefined read through ToNumber, a time before 1970 counted back.
//! - `Array.prototype.indexOf(x, from)` (`_js_m_indexOf` on a list): `===`, so NaN is never found
//!   and `1` is not `true`; `from` as ToIntegerOrInfinity, negative from the end, +Infinity none.
//! - the adapter rows `fromJs`, `reprValue` (pyjson.ts) and `pyTruthy` (pysem.ts), the tag
//!   boundary the compiled module reads and writes through.
//!
//! Every expected value is what Node v26.13.0 printed for `tests/fixtures/g5_probe.ts` (types
//! stripped, its imports `runtime-ts/dist`'s), in `fixtures/g5_probe.node.txt`: `probe()` on the
//! first line, `fuzz(50000)` on the second (50,000 seeded values each of the four kinds folded into
//! four digests). Each adapter row is shown red under a mutation in
//! `j93_3_each_rule_goes_red_under_a_mutation`.

use std::path::{Path, PathBuf};
use std::process::Command;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn run_python(script: &str, args: &[&Path]) -> String {
    let python = python();
    let run = Command::new(&python)
        .arg("-c")
        .arg(script)
        .args(args)
        .output()
        .unwrap_or_else(|err| {
            panic!("cannot run {python}: {err}; this test runs generated code under Python (set CRABPOT_PYTHON)")
        });
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    String::from_utf8(run.stdout).unwrap()
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn package(dir: &Path, runtime: &str, adapters: &str, modules: &[crabpot::Compiled]) {
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_crabpot_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_crabpot_adapters.py"), adapters).unwrap();
    for module in modules {
        std::fs::write(
            package.join(format!("{}.py", module.py_module)),
            &module.code,
        )
        .unwrap();
    }
}

fn compiled() -> Vec<crabpot::Compiled> {
    let options = crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    };
    crabpot::compile_modules(
        &[(
            "runtime-ts/src/g5_probe.ts",
            include_str!("fixtures/g5_probe.ts"),
        )],
        &options,
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
}

const NODE: &str = include_str!("fixtures/g5_probe.node.txt");

/// `probe()` and `fuzz(50000)` under Python, with `runtime` and `adapters` as the support modules.
fn answers(runtime: &str, adapters: &str, name: &str) -> (String, String) {
    let modules = compiled();
    let dir = scratch(name);
    package(&dir, runtime, adapters, &modules);
    let out = run_python(
        "import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import g5_probe as m\nprint(m.probe())\nprint(m.fuzz(50000))\n",
        &[&dir],
    );
    std::fs::remove_dir_all(&dir).unwrap();
    let mut lines = out.lines();
    (
        lines.next().unwrap().to_string(),
        lines.next().unwrap().to_string(),
    )
}

#[test]
fn j93_3_rules_answer_like_node() {
    let modules = compiled();
    let code = &modules[0].code;
    for lowered in [
        "_js_m_flatMap(",
        "_js_date_utc(",
        "_js_m_indexOf(",
        "from_js(",
        "repr_value(",
        "pysem_truthy(",
    ] {
        assert!(code.contains(lowered), "{lowered} missing in:\n{code}");
    }
    let mut node = NODE.lines();
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    let (probe, fuzz) = answers(crabpot::runtime_single(), &adapters, "g5-probe");
    assert_eq!(probe, node.next().unwrap());
    assert_eq!(fuzz, node.next().unwrap());
}

/// One mutation per adapter rule, each a plausible wrong port of it: the digest or the probe moves.
/// (The mutations of the runtime's own sites are crabpot's to hold since J105-S24.)
#[test]
fn j93_3_each_rule_goes_red_under_a_mutation() {
    let mut node = NODE.lines();
    let (want_probe, want_fuzz) = (node.next().unwrap(), node.next().unwrap());
    for (what, from, to) in [
        // fromJs taking 2**53 itself for a safe integer.
        (
            "fromJs safe range",
            "_SAFE_INTEGER = 2**53 - 1",
            "_SAFE_INTEGER = 2**53",
        ),
        // reprValue as `str()` of the value rather than `repr()`.
        (
            "reprValue repr",
            "    return repr(_untagged(value))",
            "    return str(_untagged(value))",
        ),
        // pyTruthy reading NaN as false, as JS truthiness would.
        (
            "pyTruthy NaN",
            "    return bool(value[\"v\"])",
            "    return bool(value[\"v\"]) and value[\"v\"] == value[\"v\"]",
        ),
    ] {
        let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        let (probe, fuzz) = answers(crabpot::runtime_single(), &mutated, "g5-mutant-adapter");
        assert!(
            probe != want_probe || fuzz != want_fuzz,
            "{what}: the mutant answered as Node does"
        );
    }
}
