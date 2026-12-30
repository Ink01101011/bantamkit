//! J94-7 (#316 G6: `skilldraftcore.ts`, the synchronous half of the skill drafter): what
//! generating it needed.
//!
//! - The `node:os` row `tmpdir` (Node v26's lib/os.js on POSIX: TMPDIR, TMP, TEMP, `/tmp`, one
//!   trailing `/` cut; no writability test, no fallback).
//! - The `node:fs` row `mkdtempSync` (libuv's mkdtemp(3): `prefix` + six of `[A-Za-z0-9]`, mode
//!   0o700, the mkdir(2) errno raised).
//!
//! Every expected line is what Node v26.13.0 printed for `tests/fixtures/j94_7_probe.ts` (the
//! command is in its header) under the environment `ENVS` names, in order, in
//! `fixtures/j94_7_probe.node.txt`. Each row is shown red under a mutation in
//! `j94_7_each_row_goes_red_under_a_mutation`. POSIX only (a mode-0o500 directory; the EACCES line
//! needs a caller that is not root).

#![cfg(unix)]

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

mod common;

fn python() -> String {
    std::env::var("CRABPOT_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

/// The twelve environments of the fixture, in its line order: (TMPDIR, TMP, TEMP), None unset.
const ENVS: [(Option<&str>, Option<&str>, Option<&str>); 12] = [
    (None, None, None),
    (Some("/x/"), None, None),
    (Some("/"), None, None),
    (Some("//"), None, None),
    (Some("/x//"), None, None),
    (Some(""), None, None),
    (None, Some("/t"), None),
    (None, None, Some("/e")),
    (None, Some("/t"), Some("/e")),
    (Some(""), Some("/t"), None),
    (Some("rel/"), None, None),
    (Some("/a/./b/../c"), None, None),
];

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("crabpot-{name}-{}", std::process::id()));
    if dir.exists() {
        let _ =
            std::fs::set_permissions(dir.join("bed/ro"), std::fs::Permissions::from_mode(0o700));
        let _ = std::fs::remove_dir_all(&dir);
    }
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn bed(dir: &Path) {
    std::fs::create_dir_all(dir.join("w")).unwrap();
    std::fs::create_dir_all(dir.join("ro")).unwrap();
    std::fs::write(dir.join("f"), "f").unwrap();
    std::fs::set_permissions(dir.join("ro"), std::fs::Permissions::from_mode(0o500)).unwrap();
}

fn options() -> crabpot::Options {
    crabpot::Options {
        runtime_module: Some("._crabpot_runtime".to_string()),
        ..crabpot_bantamkit::options()
    }
}

fn compiled() -> crabpot::Compiled {
    crabpot::compile_modules(
        &[(
            "runtime-ts/src/j94_7_probe.ts",
            include_str!("fixtures/j94_7_probe.ts"),
        )],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
    .remove(0)
}

const NODE: &str = include_str!("fixtures/j94_7_probe.node.txt");

/// One JSON line per environment of `ENVS`, joined, under Python with these support modules; then
/// the mode of every directory `mkdtempSync` made (each must be 0o700).
fn answer(runtime: &str, adapters: &str, code: &str, name: &str) -> String {
    let dir = scratch(name);
    let work = dir.join("bed");
    bed(&work);
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_crabpot_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_crabpot_adapters.py"), adapters).unwrap();
    std::fs::write(package.join("j94_7_probe.py"), code).unwrap();
    let mut lines = Vec::new();
    for (tmpdir, tmp, temp) in ENVS {
        let mut cmd = Command::new(python());
        cmd.arg("-c")
            .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j94_7_probe as m, _crabpot_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n")
            .arg(&dir)
            .arg(&work)
            .env_remove("TMPDIR")
            .env_remove("TMP")
            .env_remove("TEMP");
        for (key, value) in [("TMPDIR", tmpdir), ("TMP", tmp), ("TEMP", temp)] {
            if let Some(v) = value {
                cmd.env(key, v);
            }
        }
        let run = cmd.output().expect("run python (set CRABPOT_PYTHON)");
        if run.status.success() {
            lines.push(
                String::from_utf8(run.stdout)
                    .unwrap()
                    .trim_end()
                    .to_string(),
            );
        } else {
            let err = String::from_utf8_lossy(&run.stderr).to_string();
            lines.push(format!(
                "raised: {}",
                err.trim_end().lines().last().unwrap_or("")
            ));
        }
    }
    let mut modes: Vec<String> = std::fs::read_dir(work.join("w"))
        .unwrap()
        .map(|e| {
            format!(
                "{:o}",
                e.unwrap().metadata().unwrap().permissions().mode() & 0o777
            )
        })
        .collect();
    modes.dedup();
    std::fs::set_permissions(work.join("ro"), std::fs::Permissions::from_mode(0o700)).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    format!("{}\nmodes {}", lines.join("\n"), modes.join(","))
}

fn want() -> String {
    format!("{}\nmodes 700", NODE.trim_end())
}

#[test]
fn j94_7_rows_answer_like_node() {
    let code = compiled().code;
    let calls = common::by_row_name(&code);
    for lowered in ["tmpdir()", "mkdtemp_sync(path_join(dir, \"w\", \"p-\"))"] {
        assert!(calls.contains(lowered), "`{lowered}` missing in:\n{code}");
    }
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    assert_eq!(
        answer(crabpot::runtime_single(), &adapters, &code, "j94-7-probe"),
        want()
    );
}

/// One mutation per row, each a plausible wrong port of it: the answer moves.
#[test]
fn j94_7_each_row_goes_red_under_a_mutation() {
    let want = want();
    let code = compiled().code;
    let adapters = crabpot_bantamkit::adapters_module("._crabpot_runtime");
    for (what, from, to) in [
        // CPython's lookup order (TEMP before TMP)
        (
            "tmpdir order",
            "    path = env.get(\"TMPDIR\") or env.get(\"TMP\") or env.get(\"TEMP\") or \"/tmp\"\n",
            "    path = env.get(\"TMPDIR\") or env.get(\"TEMP\") or env.get(\"TMP\") or \"/tmp\"\n",
        ),
        // every trailing slash cut (Node cuts one)
        (
            "tmpdir trailing slash",
            "    if len(path) > 1 and path.endswith(\"/\"):\n        path = path[:-1]\n    return path\n",
            "    if len(path) > 1:\n        path = path.rstrip(\"/\") or \"/\"\n    return path\n",
        ),
        // tempfile's gettempdir (tests and falls back; normalises)
        (
            "tmpdir as gettempdir",
            "    env = _os.environ\n    if _os.name == \"nt\":",
            "    import tempfile\n    return tempfile.gettempdir()\n    env = _os.environ\n    if _os.name == \"nt\":",
        ),
        // the directory made with the default mode
        (
            "mkdtemp mode",
            "            _os.mkdir(path, 0o700)\n",
            "            _os.mkdir(path)\n",
        ),
        // tempfile's eight-character names
        (
            "mkdtemp name",
            "for _ in range(6))\n",
            "for _ in range(8))\n",
        ),
        // a failure swallowed into a fallback directory, as `tempfile.mkdtemp` under gettempdir
        (
            "mkdtemp fallback",
            "        except OSError as error:\n            raise OSError(error.errno, error.strerror, base + \"XXXXXX\") from None\n",
            "        except OSError:\n            import tempfile\n            return tempfile.mkdtemp(prefix=\"p-\")\n",
        ),
    ] {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(crabpot::runtime_single(), &mutated, &code, "j94-7-mutant"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
}
