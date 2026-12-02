//! J94-8 (#316 G6: `skillinstallcore.ts`, `skillminecore.ts` and `skillpromote.ts`, one call):
//! what generating them needed.
//!
//! - G6-14: `delete o[k]` / `delete o.k` (`_js_delete`): a plain object's own key removed, `true`
//!   there or not; written again, the key comes last.
//! - G6-15: a class extending an Error class a compiled module of the same call exports (directly
//!   or through another), as `InstallError extends SkillFileError` across `skillinstallcore` and
//!   `skillfile`.
//! - The rows `path.isAbsolute`, `fs.symlinkSync`, `fs.readlinkSync`, `isOsError`, `assignOwn`,
//!   and the widened `Buffer.from(buffer)` and `fs.writeFileSync(path, buffer)`.
//! - `fs.rmSync(p, {recursive: true, force: true})` as libc++'s `remove_all` (J94-4's port
//!   stopped at the first failure; libc++ goes on and answers the top directory's failure).
//!
//! The expected line is what Node v26.13.0 printed for `tests/fixtures/j94_8_probe.ts` (the
//! command is in its header), in `fixtures/j94_8_probe.node.txt`. Each piece is shown red under a
//! mutation in `j94_8_each_piece_goes_red_under_a_mutation`. POSIX only (symlinks).

#![cfg(unix)]

use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Command;

fn python() -> String {
    std::env::var("TS2PY_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ts2py-{name}-{}", std::process::id()));
    if dir.exists() {
        unbed(&dir.join("bed"));
        let _ = std::fs::remove_dir_all(&dir);
    }
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The two trees `rmSync` cannot wholly remove: `one/references` read-only, `two/a` unreadable.
fn bed(work: &std::path::Path) {
    for (shape, ro, mode) in [("one", "references", 0o555), ("two", "a", 0o000)] {
        let top = work.join(shape);
        std::fs::create_dir_all(top.join(ro)).unwrap();
        std::fs::create_dir_all(top.join("b")).unwrap();
        std::fs::write(top.join("SKILL.md"), "x").unwrap();
        std::fs::write(top.join(ro).join("e.md"), "e").unwrap();
        std::fs::write(top.join("b").join("g"), "g").unwrap();
        std::fs::write(top.join("z"), "z").unwrap();
        std::fs::set_permissions(top.join(ro), std::fs::Permissions::from_mode(mode)).unwrap();
    }
}

fn unbed(work: &std::path::Path) {
    for (shape, ro) in [("one", "references"), ("two", "a")] {
        let _ = std::fs::set_permissions(
            work.join(shape).join(ro),
            std::fs::Permissions::from_mode(0o755),
        );
    }
}

fn options() -> ts2py::Options {
    ts2py::Options {
        runtime_module: Some("._ts2py_runtime".to_string()),
        ..ts2py_bantamkit::options()
    }
}

fn compiled() -> Vec<ts2py::Compiled> {
    ts2py::compile_modules(
        &[
            (
                "runtime-ts/src/j94_8_base.ts",
                include_str!("fixtures/j94_8_base.ts"),
            ),
            (
                "runtime-ts/src/j94_8_probe.ts",
                include_str!("fixtures/j94_8_probe.ts"),
            ),
        ],
        &options(),
    )
    .unwrap_or_else(|lines| panic!("refused:\n{}", lines.join("\n")))
}

const NODE: &str = include_str!("fixtures/j94_8_probe.node.txt");

/// The probe's JSON line under Python with these support modules (the last line of the error on
/// a raise).
fn answer(runtime: &str, adapters: &str, base: &str, probe: &str, name: &str) -> String {
    let dir = scratch(name);
    let work = dir.join("bed");
    bed(&work);
    let package = dir.join("pkg");
    std::fs::create_dir_all(&package).unwrap();
    std::fs::write(package.join("__init__.py"), "").unwrap();
    std::fs::write(package.join("_ts2py_runtime.py"), runtime).unwrap();
    std::fs::write(package.join("_ts2py_adapters.py"), adapters).unwrap();
    std::fs::write(package.join("j94_8_base.py"), base).unwrap();
    std::fs::write(package.join("j94_8_probe.py"), probe).unwrap();
    let run = Command::new(python())
        .arg("-c")
        .arg("import sys\nsys.path.insert(0, sys.argv[1])\nfrom pkg import j94_8_probe as m, _ts2py_runtime as r\nprint(r._js_json_stringify(m.probe(sys.argv[2])))\n")
        .arg(&dir)
        .arg(&work)
        .output()
        .expect("run python (set TS2PY_PYTHON)");
    unbed(&work);
    std::fs::remove_dir_all(&dir).unwrap();
    if run.status.success() {
        String::from_utf8(run.stdout)
            .unwrap()
            .trim_end()
            .to_string()
    } else {
        let err = String::from_utf8_lossy(&run.stderr).to_string();
        format!("raised: {}", err.trim_end().lines().last().unwrap_or(""))
    }
}

#[test]
fn j94_8_constructs_answer_like_node() {
    let modules = compiled();
    let (base, probe) = (&modules[0].code, &modules[1].code);
    for lowered in [
        "_js_delete(o, \"b\")",
        "_js_delete(inner, \"x\")",
        "class LeafError(MidError)",
        "path_is_absolute(p)",
        "symlink_sync(",
        "readlink_sync(",
        "assign_own(target, ",
    ] {
        assert!(probe.contains(lowered), "`{lowered}` missing in:\n{probe}");
    }
    assert!(base.contains("class MidError(BaseError)"), "{base}");
    let adapters = ts2py_bantamkit::adapters_module("._ts2py_runtime");
    assert_eq!(
        answer(ts2py::RUNTIME, &adapters, base, probe, "j94-8-probe"),
        NODE.trim_end()
    );
}

/// G6-15 is a closure over the call: a class extending an imported class that is no Error class
/// (nor extends one) is still refused, and so is one extending an Error class of a module outside
/// the call.
#[test]
fn j94_8_only_an_imported_error_class_is_extended() {
    let plain = "export class Plain {}\n";
    let child = "import { Plain } from './j94_8_plain.js';\nexport class Child extends Plain {}\n";
    let refused = ts2py::compile_modules(
        &[
            ("runtime-ts/src/j94_8_plain.ts", plain),
            ("runtime-ts/src/j94_8_child.ts", child),
        ],
        &options(),
    )
    .err()
    .expect("a class extending a non-Error class compiled");
    assert!(
        refused
            .iter()
            .any(|l| l.contains("extends anything but an Error class")),
        "{refused:?}"
    );
    let outside =
        "import { BaseError } from './j94_8_base.js';\nexport class Child extends BaseError {}\n";
    let refused = ts2py::compile_modules(&[("runtime-ts/src/j94_8_child.ts", outside)], &options())
        .err()
        .expect("a class extending a class of a module outside the call compiled");
    assert!(!refused.is_empty());
}

/// One mutation per piece, each a plausible wrong port of it: the answer moves.
#[test]
fn j94_8_each_piece_goes_red_under_a_mutation() {
    let want = NODE.trim_end().to_string();
    let modules = compiled();
    let (base, probe) = (modules[0].code.clone(), modules[1].code.clone());
    let adapters = ts2py_bantamkit::adapters_module("._ts2py_runtime");
    let runtime = ts2py::RUNTIME.to_string();
    let site_runtime = [
        // `delete` that leaves the key (a JS `o[k] = undefined`)
        (
            "delete leaves the key",
            "        obj.pop(key if isinstance(key, str) else _js_str(key), None)\n",
            "        obj[key if isinstance(key, str) else _js_str(key)] = _JS_UNDEFINED\n",
        ),
        // `delete` of a key not there answers false
        (
            "delete of a missing key",
            "        obj.pop(key if isinstance(key, str) else _js_str(key), None)\n        return True\n",
            "        return obj.pop(key if isinstance(key, str) else _js_str(key), _JS_ABSENT) is not _JS_ABSENT\n",
        ),
    ];
    for (what, from, to) in site_runtime {
        assert!(runtime.contains(from), "{what}: the mutation site moved");
        let mutated = runtime.replacen(from, to, 1);
        assert_ne!(
            answer(&mutated, &adapters, &base, &probe, "j94-8-mutant"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
    let site_adapters = [
        // `isAbsolute` as `ntpath.isabs` would answer on POSIX text (a drive or a backslash)
        (
            "isAbsolute",
            "        return p[:1] == \"/\"\n",
            "        return p[:1] in (\"/\", \"\\\\\") or p[1:2] == \":\"\n",
        ),
        // `readlinkSync` decoding by the filesystem encoding (surrogateescape)
        (
            "readlinkSync",
            "    return _os.readlink(_os.fsencode(p)).decode(\"utf-8\", \"replace\")\n",
            "    return _os.readlink(p).upper()\n",
        ),
        // `isOsError` true only for a JS Error
        (
            "isOsError",
            "    if isinstance(e, OSError):\n        return True\n",
            "    if isinstance(e, OSError):\n        return False\n",
        ),
        // `assignOwn` as `Object.assign` (a `__proto__` key dropped)
        (
            "assignOwn",
            "    target.update(source)\n",
            "    target.update({k: v for k, v in source.items() if k != \"__proto__\"})\n",
        ),
        // J94-4's walk: the first failure stops it (SKILL.md and the rest left behind)
        (
            "rmSync stops at the first failure",
            "    for name in names:\n        _remove_all(_os.path.join(path, name))\n",
            "    for name in names:\n        failed = _remove_all(_os.path.join(path, name))\n        if failed is not None:\n            return failed\n",
        ),
        // `Buffer.from(buffer)` refused as before
        (
            "Buffer.from(buffer)",
            "    if encoding is _JS_UNDEFINED and isinstance(value, (bytes, bytearray, memoryview)):\n        return bytes(value)\n",
            "",
        ),
    ];
    for (what, from, to) in site_adapters {
        assert!(adapters.contains(from), "{what}: the mutation site moved");
        let mutated = adapters.replacen(from, to, 1);
        assert_ne!(
            answer(&runtime, &mutated, &base, &probe, "j94-8-mutant"),
            want,
            "{what}: the mutant answered as Node does"
        );
    }
    // G6-15: the base class's own name as the subclass's (the field not inherited per class)
    let mutated = base.replacen("class MidError(BaseError)", "class MidError(_JsError)", 1);
    assert_ne!(mutated, base, "G6-15: the mutation site moved");
    assert_ne!(
        answer(&runtime, &adapters, &mutated, &probe, "j94-8-mutant"),
        want,
        "G6-15: the mutant answered as Node does"
    );
}
